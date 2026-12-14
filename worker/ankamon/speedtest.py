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
import time
from concurrent.futures import ThreadPoolExecutor

STATE = "/tmp/ankamon-speedtest.json"   # PHP (nobody) başlatır ve okur; /run/ankamon yalnız root yazar
MEB_CA = "/opt/ankamon/certs/meb-ca.crt"
SYSTEM_CA = "/etc/ssl/certs/ca-certificates.crt"
HOST = "speed.cloudflare.com"
DOWN_URL = f"https://{HOST}/__down?bytes=50000000"
UP_URL = f"https://{HOST}/__up"
PING_URL = f"https://{HOST}/__down?bytes=0"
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


def latency(name: str, cacert: str | None) -> dict:
    """Sunucuya 3 TCP bağlantısının en kısası (ms); hiçbiri kurulamazsa None."""
    best = None
    for _ in range(3):
        cmd = ["curl", "-s", "-o", "/dev/null", "--interface", name, "-m", "6", "-w", "%{time_connect}"]
        cmd += ["--cacert", cacert] if cacert else []
        out = subprocess.run(cmd + [PING_URL], capture_output=True, text=True).stdout.strip()
        try:
            ms = float(out) * 1000
        except ValueError:
            continue
        if ms > 0 and (best is None or ms < best):
            best = ms
    return {"ping_ms": round(best, 1) if best is not None else None}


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


def throughput(name: str, upload: str | None, cacert: str | None) -> tuple[float | None, str | None]:
    """Paralel akışların toplamı → Mb/s. Hiç veri akmadıysa (None, hata metni)."""
    url = UP_URL if upload else DOWN_URL
    t0 = time.monotonic()
    with ThreadPoolExecutor(STREAMS) as pool:
        results = list(pool.map(lambda _: curl_stream(name, url, upload, cacert), range(STREAMS)))
    wall = max(time.monotonic() - t0, 0.001)
    total = sum(r[0] for r in results)
    if total <= 0:
        code = results[0][2]
        return None, CURL_ERRORS.get(code, f"curl hatası {code}")
    return round(total * 8 / wall / 1e6, 1), None


def measure(info: dict, upload: str, cacert: str | None, progress) -> dict:
    result = dict(info, ip=ipv4_of(info["name"]), ping_ms=None, down_mbps=None, up_mbps=None, error=None)
    if not result["up"]:
        result["error"] = "Arabirim kapalı"
    elif not result["carrier"]:
        result["error"] = "Bağlantı yok (kablo takılı değil / Wi-Fi bağlı değil)"
    elif not result["ip"]:
        result["error"] = "IPv4 adresi yok"
    if result["error"]:
        return result
    progress(result, "Gecikme ölçülüyor")
    result.update(latency(info["name"], cacert))
    if result["ping_ms"] is None:
        result["error"] = "İnternete ulaşılamıyor (sunucuya bağlanılamadı)"
        return result
    progress(result, "İndirme ölçülüyor")
    result["down_mbps"], err = throughput(info["name"], None, cacert)
    if err:
        result["error"] = "İndirme: " + err
        return result
    progress(result, "Yükleme ölçülüyor")
    result["up_mbps"], err = throughput(info["name"], upload, cacert)
    if err:
        result["error"] = "Yükleme: " + err
    return result


def write_state(state: dict) -> None:
    """Yarım dosya okunmasın diye geçici dosyaya yazıp yer değiştirilir."""
    os.makedirs(os.path.dirname(STATE), exist_ok=True)
    tmp = STATE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False)
    os.replace(tmp, STATE)


def main() -> int:
    started = int(time.time())
    names = interfaces()
    done: list[dict] = []
    state = {"state": "running", "started": started, "pid": os.getpid(), "total": len(names), "current": None, "phase": "", "results": done}
    write_state(state)

    def progress(partial: dict, phase: str) -> None:
        state.update(current=partial["name"], phase=phase)
        write_state(state)

    with tempfile.TemporaryDirectory(prefix="ankamon-speedtest-") as tmp:
        upload = os.path.join(tmp, "up.bin")
        with open(upload, "wb") as f:
            f.truncate(UPLOAD_BYTES)
        cacert = ca_bundle(tmp)
        for name in names:
            info = link_info(name)
            progress(info, "Başlıyor")
            try:
                done.append(measure(info, upload, cacert, progress))
            except Exception as e:  # tek arabirimin hatası öbürlerini engellemesin
                done.append(dict(info, ip="", ping_ms=None, down_mbps=None, up_mbps=None, error=f"Ölçüm hatası: {e}"))
            write_state(state)
    state.update(state="done", current=None, phase="", finished=int(time.time()))
    write_state(state)
    return 0


if __name__ == "__main__":
    sys.exit(main())
