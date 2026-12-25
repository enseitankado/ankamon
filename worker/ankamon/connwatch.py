# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
# Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com>
# https://github.com/enseitankado/ankamon
#
# Bu program özgür yazılımdır: Free Software Foundation tarafından yayımlanan
# GNU Affero Genel Kamu Lisansı'nın 3. sürümü ya da (tercihinize bağlı olarak)
# daha sonraki herhangi bir sürümü koşulları altında yeniden dağıtabilir ve/veya
# değiştirebilirsiniz.
#
# Bu program yararlı olması umuduyla dağıtılmaktadır, ancak HİÇBİR GARANTİSİ
# YOKTUR; satılabilirlik veya belirli bir amaca uygunluk garantisi dahi
# verilmez. Ayrıntılar için GNU Affero Genel Kamu Lisansı'na bakınız.
#
# Bu programla birlikte GNU Affero Genel Kamu Lisansı'nın bir kopyasını (LICENSE
# dosyası) almış olmalısınız. Almadıysanız <https://www.gnu.org/licenses/>
# adresine bakınız.
#
# Bu dosyadan (sınıf, işlev ya da işlev içi kod bloğu dahil) alınan her türlü
# parça da AGPL-3.0-or-later ile lisanslıdır: parçayı kullanan türev eser aynı
# lisansla yayımlanmalı, bu telif/atıf bildirimi ve değişiklik notu
# korunmalıdır; değiştirilmiş sürüm ağ üzerinden hizmet olarak sunulursa
# kullanıcılarına kaynak kodu sunulmalıdır (AGPLv3 madde 4, 5, 7(b) ve 13).

"""Bağlantı izleyici (kullanıcı isteği 2026-11-11: SSH etkinliği penceresi ▸ Ankamon'un bütün istekleri ve anlık trafik).

Ankamon süreçlerinin (konteyner) açık TCP bağlantılarını `ss -tnpiHO` ile okur; bağlantı başına bayt sayaçlarının
iki örnek arasındaki farkından anlık hızı hesaplar ve /run/ankamon/ssh-activity/conns.json'a yazar. Kaynak servis süreç
zincirinden bulunur (ssh → sshpass [SSH etkinliği kaydındaki pid] → python3 -m ankamon.screen …).

Yalnız pencere açıkken çalışır: API (backend SshActivityApi::connections) her istekte `want` dosyasına dokunur; dosya
WANT_SECONDS'dan eskiyse örnek alınmaz (boşta neredeyse sıfır maliyet). Konteyner host ağında: ana makinenin öteki
süreçlerinin soketleri de görünür ama süreç bilgisi (users:) yalnız konteyner süreçleri için çözülür — yalnız onlar
alınır. Döngü (loopback) bağlantıları (iç servisler arası: postgres, php-fpm, websocket köprüleri) alınmaz.

Pencerenin Trafik sekmesi (kullanıcı isteği 2026-12-26) açıkken içerik yakalayan süreç de (trafficwatch.py) buradan başlatılır;
sekme kapanınca o süreç kendi çıkar.
"""

import json
import logging
import os
import re
import subprocess
import sys
import time

from . import serversensors, serverusage

DIR = "/run/ankamon/ssh-activity"
WANT = os.path.join(DIR, "want")
OUT = os.path.join(DIR, "conns.json")
INTERVAL = 2.0
WANT_SECONDS = 20

log = logging.getLogger("ankamon.connwatch")

_LINE = re.compile(r"^\S+\s+\S+\s+(\S+)\s+(\S+)\s+(.*)$")
_USERS = re.compile(r'users:\(\("([^"]+)",pid=(\d+)')
_NUM = {k: re.compile(r"\b" + k + r":(\d+)") for k in ("bytes_acked", "bytes_sent", "bytes_received")}

# Süreç adı / komut satırı → okunur servis adı.
_NAMES = {
    "telegraf": "Sensör toplama (Telegraf)", "rsyslogd": "Log alma (rsyslog)", "nginx": "Web sunucusu (nginx)",
    "php-fpm84": "API (PHP)", "grafana": "Grafana", "mediamtx": "Ekran yansıtma (MediaMTX)", "wssh": "Web terminal",
    "sshfs": "Dosya yöneticisi (sshfs)", "fping": "Ping", "nmap": "Ağ taraması (nmap)", "smbclient": "Paylaşım taraması",
    "curl": "curl", "x11vnc": "Ekran (x11vnc)", "postgres": "Veritabanı",
}
_SERVICES = {
    "worker": "Worker", "runner": "Görev çalıştırıcı", "screen": "Ekran/canlı akış", "files": "Dosya işlemleri",
    "filemanager": "Dosya yöneticisi", "netscan": "Ağ taraması", "logwatch": "Ankamon logs", "connwatch": "Bağlantı izleyici",
}


def _cmdline(pid: int) -> str:
    try:
        with open(f"/proc/{pid}/cmdline", "rb") as f:
            return f.read().replace(b"\0", b" ").decode("utf-8", "replace").strip()
    except OSError:
        return ""


def _ppid(pid: int) -> int:
    try:
        with open(f"/proc/{pid}/stat") as f:
            return int(f.read().rsplit(")", 1)[1].split()[1])
    except (OSError, ValueError, IndexError):
        return 0


def _service(cmd: str) -> str | None:
    m = re.search(r"-m ankamon(?:\.(\w+))?", cmd)
    if m:
        return _SERVICES.get(m.group(1) or "worker", m.group(1) or "Worker")
    if "ansible" in cmd:
        return "Ansible"
    base = os.path.basename(cmd.split(" ", 1)[0]) if cmd else ""
    if base in ("python3", "python") and "wssh" in cmd:
        return "Web terminal"
    return _NAMES.get(base)


def _owner(pid: int, name: str) -> dict:
    """Bağlantıyı açan servis ve (SSH ise) sshpass sarmalayıcısının pid'i — SSH etkinliği kaydıyla eşleşir.
    Süreç zincirinde yukarı çıkılır: ilk sshpass kaydedilir, ilk tanınan servis alınır (ssh/sshpass/sh atlanır)."""
    info = {"proc": name, "pid": pid, "service": None, "sshpass": None}
    cur = pid
    for _ in range(8):
        if cur <= 1:
            break
        cmd = _cmdline(cur)
        base = os.path.basename(cmd.split(" ", 1)[0]) if cmd else ""
        if base == "sshpass":
            info["sshpass"] = info["sshpass"] or cur
        elif base not in ("ssh", "sh", "bash", "timeout", "nice", "ionice"):
            svc = _service(cmd)
            if svc:
                info["service"] = svc
                break
        cur = _ppid(cur)
    if name in ("ssh", "sshpass"):
        info["service"] = f"Uzaktan yönetim bağlantısı ({info['service']})" if info["service"] else "Uzaktan yönetim bağlantısı"
    elif not info["service"]:
        info["service"] = _NAMES.get(name, name)
    return info


def _split(addr: str) -> tuple[str, int]:
    host, _, port = addr.rpartition(":")
    return host.strip("[]"), int(port or 0)


def _loopback(ip: str) -> bool:
    return ip.startswith("127.") or ip in ("::1", "::ffff:127.0.0.1")


# Dinlenen portlar seyrek değişir: kaynak kullanımı penceresi açıkken döngü 0,5 sn'de bir döndüğünden her turda ikinci bir
# `ss` çalıştırılmasın.
LISTEN_REFRESH_SECONDS = 5.0
_listen_cache: tuple[float, set[int]] = (0.0, set())


def _listening() -> set[int]:
    global _listen_cache
    now = time.time()
    if now - _listen_cache[0] < LISTEN_REFRESH_SECONDS:
        return _listen_cache[1]
    out = subprocess.run(["ss", "-tlnH"], capture_output=True, text=True, timeout=5).stdout
    ports = set()
    for line in out.splitlines():
        parts = line.split()
        if len(parts) >= 4:
            ports.add(_split(parts[3])[1])
    _listen_cache = (now, ports)
    return ports


def sample(prev: dict, prev_ts: float | None) -> tuple[dict, list]:
    now = time.time()
    out = subprocess.run(["ss", "-tnpiHO", "state", "established"], capture_output=True, text=True, timeout=10).stdout
    listen = _listening()
    seen, conns = {}, []
    for line in out.splitlines():
        m = _LINE.match(line)
        u = _USERS.search(line)
        if not m or not u:
            continue
        local, remote, rest = m.group(1), m.group(2), m.group(3)
        lip, lport = _split(local)
        rip, rport = _split(remote)
        if _loopback(lip) and _loopback(rip):
            continue
        name, pid = u.group(1), int(u.group(2))
        nums = {k: int(r.search(rest).group(1)) if r.search(rest) else 0 for k, r in _NUM.items()}
        sent = nums["bytes_acked"] or nums["bytes_sent"]
        recv = nums["bytes_received"]
        key = f"{local}>{remote}"
        seen[key] = (now, sent, recv)
        rate_in = rate_out = None
        if key in prev and prev_ts:
            dt = max(0.001, now - prev[key][0])
            rate_out = max(0, sent - prev[key][1]) / dt
            rate_in = max(0, recv - prev[key][2]) / dt
        conns.append({
            "dir": "in" if lport in listen else "out", "local": local, "remote": remote, "lip": lip, "lport": lport,
            "rip": rip, "rport": rport, "sent": sent, "recv": recv, "rate_in": rate_in, "rate_out": rate_out,
            **_owner(pid, name),
        })
    return seen, conns


class TrafficChild:
    """Trafik sekmesi istenince `python3 -m ankamon.trafficwatch`; istek kesilince süreç kendi durur, burada yalnız toplanır."""

    def __init__(self):
        self.want = os.path.join(DIR, "want-traffic")
        self.process = None
        self.started = 0.0

    def tick(self) -> None:
        if self.process and self.process.poll() is not None:
            self.process = None
        try:
            fresh = time.time() - os.path.getmtime(self.want) < WANT_SECONDS / 2
        except OSError:
            fresh = False
        # Süreç hata verip hemen çıkarsa her turda yeniden denenmez.
        if fresh and not self.process and time.time() - self.started > 5:
            self.started = time.time()
            try:
                self.process = subprocess.Popen([sys.executable, "-m", "ankamon.trafficwatch"])
            except OSError as exc:
                log.warning("trafik izleme başlatılamadı: %s", exc)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    os.makedirs(DIR, exist_ok=True)
    traffic = TrafficChild()
    for path in (WANT, traffic.want):
        try:
            if not os.path.exists(path):
                open(path, "w").close()
                os.utime(path, (0, 0))  # dosyayı kurmak istek sayılmasın
            os.chmod(path, 0o666)  # API (php-fpm, nobody) dokunabilsin
        except OSError as exc:
            log.warning("want dosyası: %s", exc)
    prev, prev_ts = {}, None
    while True:
        started = time.time()
        # Alt çubuğun CPU/RAM/Disk/Ağ panellerinin ayrıntı penceresi (kullanıcı isteği 2026-12-09): kendi `want`
        # dosyasıyla, yalnız pencere açıkken örnekler — ayrı Python süreci tutulmasın diye bu döngüde (hata fırlatmaz).
        # O pencere açıkken döngü serverusage.FAST_INTERVAL'de bir döner (pencere saniyede bir tazelenir; Süreçler'in Ağ
        # sütunu ve Ağ sekmesinin bağlantıları da buradan), yalnız SSH etkinliği penceresi açıkken INTERVAL'de.
        serverusage.tick()
        # Alt çubuğun Sıcaklık paneli (kullanıcı isteği 2026-12-20): 10 sn'de bir birkaç küçük /sys dosyası.
        serversensors.tick()
        traffic.tick()
        interval = serverusage.FAST_INTERVAL if serverusage.active() else INTERVAL
        try:
            fresh = time.time() - os.path.getmtime(WANT) < WANT_SECONDS
        except OSError:
            fresh = False
        if not fresh:
            prev, prev_ts = {}, None
        else:
            try:
                seen, conns = sample(prev, prev_ts)
                prev, prev_ts = seen, time.time()
                tmp = OUT + ".tmp"
                with open(tmp, "w") as f:
                    json.dump({"ts": prev_ts, "conns": conns}, f, ensure_ascii=False)
                os.chmod(tmp, 0o644)
                os.replace(tmp, OUT)
            except Exception:  # noqa: BLE001 — izleyici düşmesin
                log.exception("örnek alınamadı")
        time.sleep(max(0.05, interval - (time.time() - started)))


if __name__ == "__main__":
    main()
