# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Ağ ▸ Varlıklar ▸ Ağlar ▸ Hız testi (kullanıcı isteği 2026-12-14): sunucunun bütün ağ arabirimlerinin internet hızı.

Her arabirim için sırayla (aynı anda değil: testler birbirinin ölçümünü bozmasın):
  * L2: bağlantı hızı/dupleks (/sys/class/net/<ad>/speed, duplex; Wi-Fi'de `iw dev <ad> link` bit hızı) — internet ölçümüyle
    kıyaslanıp «bağlantının yüzde kaçı kullanılabiliyor» gösterilir;
  * gecikme: aynı sunucuya 3 TCP bağlantısının en kısası (MEB filtresi ICMP'yi düşürdüğü için ping kullanılmaz);
  * indirme/yükleme: `curl --interface <ad>` (SO_BINDTODEVICE; kartlar arası yönlendirme engeli olsa da paket o karttan çıkar)
    ile speed.cloudflare.com'a paralel akışlar.
İlerleme ve sonuç tek JSON dosyasına yazılır (PHP Api\\SpeedTestApi okur); betik arka planda çalışır. MEB filtresi HTTPS'i kestiği için
sistem köklerine EK olarak MEB kökü güvenilir sayılır (bkz. meb_tls).
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor

STATE = "/tmp/ankamon-speedtest.json"   # root servis yazar, PHP (nobody) okur ve «recorded» işaretler (dosya 0666)
REQUEST = "/tmp/ankamon-speedtest.req"  # PHP «Testi başlat»ta oluşturur; serve() görünce ölçümü başlatır
MEB_CA = "/opt/ankamon/certs/meb-ca.crt"
SYSTEM_CA = "/etc/ssl/certs/ca-certificates.crt"
HOST = "speed.cloudflare.com"
DOWN_URL = f"https://{HOST}/__down?bytes=50000000"
UP_URL = f"https://{HOST}/__up"
PING_URL = f"https://{HOST}/__down?bytes=0"
TARGET_NAME = "Cloudflare Speed Test"
STEPS_PER_IFACE = 3   # gecikme + indirme + yükleme (ilerleme çubuğu bu adımlarla ilerler)
ACTIVITY_WINDOW = 5.0  # sn; paralel ağ etkinliği ölçümünün pencere süresi (her pencere bir örnek; ortalama bunlardan)
SAMPLE_EVERY = 0.25   # sn; canlı kadran için arabirim sayacı örnekleme aralığı
STREAMS = 4          # paralel akış: tek akış gecikmeli hatlarda hattı doldurmaz
SECONDS = 8          # her yönün üst süresi (curl -m)
UPLOAD_BYTES = 30_000_000
SKIP = re.compile(r"^(lo|docker|br-|veth|virbr|tun|tap)")

CURL_ERRORS = {6: "ad çözülemedi (DNS)", 7: "bağlanılamadı", 28: "zaman aşımı", 35: "TLS bağlantısı kurulamadı",
               51: "sertifika doğrulanamadı", 56: "bağlantı koptu", 60: "sertifika doğrulanamadı"}


def read(path: str) -> str:
    try:
        with open(path, encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


def interfaces() -> list[str]:
    try:
        names = sorted(os.listdir("/sys/class/net"))
    except OSError:
        return []
    return [n for n in names if not SKIP.match(n)]


def ipv4_of(name: str) -> str:
    out = subprocess.run(["ip", "-4", "-o", "addr", "show", "dev", name], capture_output=True, text=True).stdout
    m = re.search(r"inet (\d+\.\d+\.\d+\.\d+)", out)
    return m.group(1) if m else ""


def wifi_bitrate(name: str) -> float | None:
    """`iw dev <ad> link` çıktısındaki «rx bitrate / tx bitrate: 270.0 MBit/s» (Mb/s); yoksa None."""
    out = subprocess.run(["iw", "dev", name, "link"], capture_output=True, text=True).stdout if os.path.exists("/usr/sbin/iw") else ""
    rates = [float(x) for x in re.findall(r"bitrate:\s*([\d.]+) MBit/s", out)]
    return min(rates) if rates else None


def link_info(name: str) -> dict:
    """Arabirimin L2 durumu: tür, MAC, bağlı mı, bağlantı hızı (Mb/s), dupleks."""
    sys_path = f"/sys/class/net/{name}"
    wireless = os.path.isdir(f"{sys_path}/wireless") or os.path.islink(f"{sys_path}/phy80211")
    kind = "wireless" if wireless else ("wired" if os.path.exists(f"{sys_path}/device") else "virtual")
    flags = read(f"{sys_path}/flags")
    up = bool(int(flags, 16) & 1) if flags else False
    carrier = up and read(f"{sys_path}/carrier") == "1"
    speed = None
    if carrier:
        if kind == "wireless":
            speed = wifi_bitrate(name)
        else:
            raw = read(f"{sys_path}/speed")
            speed = float(raw) if raw.lstrip("-").isdigit() and int(raw) > 0 else None
    duplex = read(f"{sys_path}/duplex") if carrier and kind == "wired" else ""
    return {"name": name, "kind": kind, "mac": read(f"{sys_path}/address"), "up": up, "carrier": carrier,
            "link_mbps": speed, "duplex": duplex or None, "mtu": int(read(f"{sys_path}/mtu") or 0) or None}


def latency(name: str, cacert: str | None, on_sample=None) -> dict:
    """Sunucuya 3 TCP bağlantısının en kısası (ms) ve ulaşılan sunucu adresi; hiçbiri kurulamazsa ping_ms None."""
    best = None
    remote = ""
    for _ in range(3):
        cmd = ["curl", "-s", "-o", "/dev/null", "--interface", name, "-m", "6", "-w", "%{time_connect} %{remote_ip}"]
        cmd += ["--cacert", cacert] if cacert else []
        out = subprocess.run(cmd + [PING_URL], capture_output=True, text=True).stdout.split()
        try:
            ms = float(out[0]) * 1000
        except (ValueError, IndexError):
            continue
        if ms > 0:
            remote = out[1] if len(out) > 1 else remote
            if best is None or ms < best:
                best = ms
            if on_sample:
                on_sample(round(best, 1), remote)
    return {"ping_ms": round(best, 1) if best is not None else None, "remote_ip": remote}


def ca_bundle(tmp: str) -> str | None:
    """Sistem kökleri + MEB kökü (varsa); MEB kökü yoksa curl'ün kendi varsayılanı."""
    if not os.path.exists(MEB_CA):
        return None
    path = os.path.join(tmp, "ca.pem")
    with open(path, "w", encoding="utf-8") as out:
        out.write(read(SYSTEM_CA) + "\n" + read(MEB_CA) + "\n")
    return path


def curl_stream(name: str, url: str, upload: str | None, cacert: str | None) -> tuple[int, float, int]:
    """Tek akış → (aktarılan bayt, süre sn, curl çıkış kodu). -m dolunca curl keser ama -w yine yazılır."""
    cmd = ["curl", "-s", "-o", "/dev/null", "--interface", name, "-m", str(SECONDS), "--connect-timeout", "5",
           "-w", "%{size_download} %{size_upload} %{time_total}"]
    if cacert:
        cmd += ["--cacert", cacert]
    cmd += ["-X", "POST", "--data-binary", f"@{upload}"] if upload else []
    cmd.append(url)
    proc = subprocess.run(cmd, capture_output=True, text=True)
    parts = proc.stdout.split()
    if len(parts) != 3:
        return 0, 0.0, proc.returncode or 1
    down, up, took = int(float(parts[0])), int(float(parts[1])), float(parts[2])
    return (up if upload else down), took, proc.returncode


def counter(name: str, upload: bool) -> int:
    """Arabirimin alma (indirme testi) ya da gönderme (yükleme testi) bayt sayacı."""
    try:
        return int(read(f"/sys/class/net/{name}/statistics/{'tx' if upload else 'rx'}_bytes") or 0)
    except ValueError:
        return 0


def sample_live(name: str, upload: bool, stop: threading.Event, on_rate) -> None:
    """Test sürerken kadrana, testin başından beri arabirim sayacından ölçülen ORTALAMA hızı (Mb/s) bildirir: TCP'nin yavaş
    başlangıcı yüzünden değer sıfırdan artarak oturur ve test sonunda sonuca yaklaşır. Yalnız görsel — sonuç curl'den hesaplanır."""
    base_bytes, t0 = counter(name, upload), time.monotonic()
    while not stop.wait(SAMPLE_EVERY):
        now_bytes, now_t = counter(name, upload), time.monotonic()
        if now_t > t0 and now_bytes >= base_bytes:
            on_rate(round((now_bytes - base_bytes) * 8 / (now_t - t0) / 1e6, 1))


def throughput(name: str, upload: str | None, cacert: str | None, on_rate=None) -> tuple[float | None, str | None]:
    """Paralel akışların toplamı → Mb/s. Hiç veri akmadıysa (None, hata metni)."""
    url = UP_URL if upload else DOWN_URL
    stop = threading.Event()
    sampler = None
    if on_rate:
        sampler = threading.Thread(target=sample_live, args=(name, bool(upload), stop, on_rate), daemon=True)
        sampler.start()
    t0 = time.monotonic()
    try:
        with ThreadPoolExecutor(STREAMS) as pool:
            results = list(pool.map(lambda _: curl_stream(name, url, upload, cacert), range(STREAMS)))
    finally:
        stop.set()
        if sampler:
            sampler.join(1)
    wall = max(time.monotonic() - t0, 0.001)
    total = sum(r[0] for r in results)
    if total <= 0:
        code = results[0][2]
        return None, CURL_ERRORS.get(code, f"curl hatası {code}")
    return round(total * 8 / wall / 1e6, 1), None


def measure(info: dict, upload: str, cacert: str | None, progress) -> dict:
    """progress(partial, phase, **extra): phase "start" | "ping" | "down" | "up" | "end" (her faz bitince/başlayınca çağrılır)."""
    result = dict(info, ip=ipv4_of(info["name"]), ping_ms=None, down_mbps=None, up_mbps=None, remote_ip="", error=None)
    if not result["up"]:
        result["error"] = "Arabirim kapalı"
    elif not result["carrier"]:
        result["error"] = "Bağlantı yok (kablo/Wi-Fi bağlı değil)"
    elif not result["ip"]:
        result["error"] = "IPv4 adresi yok"
    if result["error"]:
        result["skipped"] = True   # ölçülemedi (kapalı/bağlantısız/IP'siz): arayüz bu arabirimi listelemez
        return result
    progress(result, "ping", live=None)
    result.update(latency(info["name"], cacert, lambda ms, ip: progress(result, "ping", live=ms, remote_ip=ip)))
    if result["ping_ms"] is None:
        result["error"] = "İnternete ulaşılamıyor (sunucuya bağlanılamadı)"
        return result
    progress(result, "down", live=0.0, remote_ip=result["remote_ip"], settled="ping")
    result["down_mbps"], err = throughput(info["name"], None, cacert, lambda mbps: progress(result, "down", live=mbps))
    if err:
        result["error"] = "İndirme: " + err
        return result
    progress(result, "up", live=0.0, settled="down")
    result["up_mbps"], err = throughput(info["name"], upload, cacert, lambda mbps: progress(result, "up", live=mbps))
    if err:
        result["error"] = "Yükleme: " + err
    return result


def write_state(state: dict) -> None:
    """Yarım dosya okunmasın diye geçici dosyaya yazıp yer değiştirilir."""
    os.makedirs(os.path.dirname(STATE), exist_ok=True)
    tmp = STATE + ".tmp"
    with WRITE_LOCK:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False)
        os.chmod(tmp, 0o666)   # PHP (nobody) geçmişe aldığını dosyaya işaretler
        os.replace(tmp, STATE)


def activity_loop(stop: threading.Event, publish) -> None:
    """Hız testiyle PARALEL ağ etkinliği ölçümü (kullanıcı isteği 2026-12-15): taraması açık cihaz ağlarında ACTIVITY_WINDOW sn'lik
    pencerelerle pasif yakalama (netscan/flows.observe, root ister). Her cihazın pencere başına kbit/sn'si toplanır; ortalama =
    toplam / pencere sayısı (görülmediği pencere 0 sayılır), en yüksek ortalama = 100. Sunucunun kendi trafiği (kaynak ya da hedef
    sunucu — hız testi dahil) sayılmaz. publish(rows, windows, note) her pencere sonunda çağrılır."""
    try:
        from . import db
        from .netscan import flows, ifaces, store
        with db.connect() as conn:
            nets = ifaces.networks()
            cap = [n["iface"] for n in store.scannable(conn, [dict(n) for n in nets])]
            own = {mac for n in nets for (mac, _name) in n["local_macs"].values()}
            devices = {r["mac"]: (r["id"], r["name"]) for r in conn.execute(
                "SELECT id, mac::text AS mac, coalesce(nullif(label, ''), nullif(hostname, ''), host(ip), mac::text) AS name"
                " FROM net_devices").fetchall()}
    except Exception as e:  # veritabanı/yetki yoksa hız testi yine sürer
        publish([], 0, f"Ağ etkinliği ölçülemedi: {e}")
        return
    if not cap:
        publish([], 0, "Taraması açık cihaz ağı yok: ağ etkinliği ölçülmedi")
        return
    sums: dict[str, float] = {}
    windows = 0
    while not stop.is_set():
        seen = flows.observe(cap, own, ACTIVITY_WINDOW, exclude_dst=own)
        windows += 1
        for mac, f in seen.items():
            if mac in devices:
                sums[mac] = sums.get(mac, 0.0) + f["kbps"]
        top = max(sums.values(), default=0.0)
        rows = sorted(({"id": devices[m][0], "name": devices[m][1], "score": round(100 * v / top) if top > 0 else 0}
                       for m, v in sums.items()), key=lambda r: (-r["score"], r["name"]))
        publish(rows[:300], windows, "")


PHASES = {"start": "Hazırlanıyor", "ping": "Gecikme ölçülüyor", "down": "İndirme ölçülüyor", "up": "Yükleme ölçülüyor"}
PHASE_STEP = {"start": 0, "ping": 0, "down": 1, "up": 2}   # arabirim içinde tamamlanmış adım sayısı
PHASE_SECONDS = {"start": 0, "ping": 2, "down": SECONDS, "up": SECONDS}   # arayüzün adım içi ilerlemeyi yaklaşık göstermesi için
WRITE_LOCK = threading.Lock()


def main() -> int:
    started = int(time.time())
    names = interfaces()
    done: list[dict] = []
    state = {"state": "running", "started": started, "pid": os.getpid(), "total": len(names),
             "steps_total": len(names) * STEPS_PER_IFACE, "step": 0, "interfaces": names, "partial": None, "current": None, "current_ip": "", "phase": "start",
             "phase_label": PHASES["start"], "live": None, "target": {"name": TARGET_NAME, "host": HOST, "ip": ""},
             "results": done, "activity": [], "activity_windows": 0, "activity_note": ""}
    write_state(state)
    stop_activity = threading.Event()

    def publish_activity(rows: list, windows: int, note: str) -> None:
        state.update(activity=rows, activity_windows=windows, activity_note=note)
        write_state(state)

    activity = threading.Thread(target=activity_loop, args=(stop_activity, publish_activity), daemon=True)
    activity.start()
    last_write = [0.0]
    phase_key = [None]

    def progress(partial: dict, phase: str, live=None, remote_ip: str = "", settled: str = "") -> None:
        state.update(current=partial["name"], current_ip=partial.get("ip", ""), phase=phase, phase_label=PHASES[phase],
                     live=live, step=len(done) * STEPS_PER_IFACE + PHASE_STEP[phase], partial=partial)
        if remote_ip:
            state["target"]["ip"] = remote_ip
        if phase_key[0] != (partial["name"], phase):
            phase_key[0] = (partial["name"], phase)
            state.update(phase_started=round(time.time(), 2), phase_seconds=PHASE_SECONDS[phase])
        now = time.monotonic()
        # Canlı örnekler sık gelir; dosyayı en çok ~5 kez/sn yaz (faz değişimi hemen yazılır).
        if settled or live in (None, 0.0) or now - last_write[0] >= 0.2:
            last_write[0] = now
            write_state(state)

    with tempfile.TemporaryDirectory(prefix="ankamon-speedtest-") as tmp:
        upload = os.path.join(tmp, "up.bin")
        with open(upload, "wb") as f:
            f.truncate(UPLOAD_BYTES)
        cacert = ca_bundle(tmp)
        for name in names:
            info = link_info(name)
            progress(info, "start")
            try:
                done.append(measure(info, upload, cacert, progress))
            except Exception as e:  # tek arabirimin hatası öbürlerini engellemesin
                done.append(dict(info, ip="", ping_ms=None, down_mbps=None, up_mbps=None, remote_ip="", error=f"Ölçüm hatası: {e}"))
            state.update(step=len(done) * STEPS_PER_IFACE, live=None, partial=None)
            write_state(state)
    stop_activity.set()
    activity.join(ACTIVITY_WINDOW + 2)   # süren son pencere de sayılsın
    state.update(state="done", current=None, current_ip="", phase="", phase_label="", live=None, partial=None, step=state["steps_total"],
                 finished=int(time.time()))
    write_state(state)
    return 0


def serve() -> None:
    """Root servis (supervisord «speedtest»): PHP'nin bıraktığı istek dosyasını bekler, görünce ölçümü yapar. Root gerekir:
    paralel ağ etkinliği ölçümü ham paket yakalar (AF_PACKET); PHP (nobody) bunu yapamaz."""
    while True:
        if os.path.exists(REQUEST):
            try:
                os.remove(REQUEST)
            except OSError:
                pass
            try:
                main()
            except Exception as e:  # servis ayakta kalsın
                print(f"hız testi hatası: {e}", file=sys.stderr, flush=True)
        time.sleep(0.5)


if __name__ == "__main__":
    if "--serve" in sys.argv:
        serve()
    sys.exit(main())
