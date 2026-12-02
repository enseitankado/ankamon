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

"""Ankamon'daki motor: imza güncelleme (freshclam) ve istendiğinde açılan merkezi clamd.

ClamAV dosyaları /opt/ankamon/antivirus/central altında kendi kitaplıkları ve yükleyicisiyle (amd64: musl, arm64: glibc) durur (Dockerfile).
clamd ayrı ağ ad alanında (ağsız) ve yetkisiz "ankamonav" hesabıyla çalışır; dosyalar TANITICI olarak verilir, motorun
/data'ya erişmesi gerekmez. Boşta IDLE_STOP saniye sonra kapanır (imzalar bellekte ~1 GB tutar). İmza yenilenirse çalışan
taramalar başladıkları sürümde kalır: motor ancak tarama kalmayınca yeni imzayla açılır.
"""

from __future__ import annotations

import datetime
import glob
import hashlib
import json
import logging
import os
import shutil
import socket
import subprocess
import threading
import time

from .device_agent import BIG, parse_reply  # noqa: F401 — kural tek yerde

log = logging.getLogger("ankamon.antivirus.engine")

CENTRAL = "/opt/ankamon/antivirus/central"
DEVICE = "/opt/ankamon/antivirus/device"
DATA = "/data/antivirus"
DB = DATA + "/db"
TMP = DATA + "/tmp"
RUN = "/run/ankamon/antivirus"
SOCK = RUN + "/clamd/clamd.sock"
USER = "ankamonav"
IDLE_STOP = 180
MAX_THREADS = 4
# Tarama ayarı: merkezi motor ve cihaz motoru aynı. MaxScanTime (ms, duvar saati) uzun: «Çok düşük» kademede ağır dosya
# varsayılan 2 dakikaya sığmıyordu; soket beklemesi (960 sn) bundan uzun olmalı. Değişirse havuzdaki kararlar geçersiz olur (settings_key).
SCAN_OPTIONS = {
    "MaxFileSize": "100M", "MaxScanSize": "400M", "MaxRecursion": "17", "MaxScanTime": "900000", "MaxFiles": "10000", "AlertEncryptedArchive": "yes",
    "AlertEncryptedDoc": "yes", "AlertExceedsMax": "yes", "DetectPUA": "no",
}
SETTINGS_KEY = hashlib.sha256(json.dumps(SCAN_OPTIONS, sort_keys=True).encode()).hexdigest()[:16]


def _loader(binary: str) -> list[str]:
    # amd64: ClamAV Alpine imajından musl yükleyicisi; arm64: Debian imajından glibc yükleyicisi (bkz. Dockerfile 1d).
    ld = sorted(glob.glob(CENTRAL + "/lib/ld-musl-*.so.1") + glob.glob(CENTRAL + "/lib/ld-linux-*.so.1"))
    return [ld[0], "--library-path", CENTRAL + "/lib", f"{CENTRAL}/bin/{binary}"] if ld else [binary]


def available() -> bool:
    return os.path.exists(CENTRAL + "/bin/clamd")


def device_bundle() -> dict:
    try:
        with open(DEVICE + "/device-bundle.json", encoding="utf-8") as f:
            b = json.load(f)
        return b if b.get("version") and os.path.exists(DEVICE + "/device-bundle.tar.gz") else {}
    except (OSError, ValueError):
        return {}


def conf_lines(db: str, sock: str, threads: int, certs: str, extra: list[str] = ()) -> str:
    lines = ["Foreground yes", f"DatabaseDirectory {db}", f"LocalSocket {sock}", "LocalSocketMode 666", f"MaxThreads {threads}",
             "SelfCheck 0", "ConcurrentDatabaseReload no", f"CVDCertsDirectory {certs}", "StreamMaxLength 100M", "ReadTimeout 300",
             "CommandReadTimeout 60", "Bytecode yes"]
    lines += [f"{k} {v}" for k, v in SCAN_OPTIONS.items()] + list(extra)
    return "\n".join(lines) + "\n"


# ---- İmzalar ------------------------------------------------------------------------------------------------------

def _header(path: str) -> dict | None:
    """CVD/CLD başlığı: ClamAV-VDB:<tarih>:<sürüm>:<imza sayısı>:…"""
    try:
        with open(path, "rb") as f:
            parts = f.read(512).decode("latin-1").split(":")
        if parts[0] != "ClamAV-VDB":
            return None
        built = datetime.datetime.strptime(parts[1], "%d %b %Y %H-%M %z")
        return {"version": int(parts[2]), "sigs": int(parts[3]), "built": built}
    except (OSError, ValueError, IndexError):
        return None


_hash_cache: dict[str, tuple] = {}


def _sha(path: str) -> str:
    st = os.stat(path)
    key = (st.st_mtime_ns, st.st_size)
    hit = _hash_cache.get(path)
    if hit and hit[0] == key:
        return hit[1]
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for c in iter(lambda: f.read(1 << 20), b""):
            h.update(c)
    _hash_cache[path] = (key, h.hexdigest())
    return h.hexdigest()


def signatures() -> dict:
    """{"version": "28197.63.339", "built": datetime, "sigs": n, "files": [{name, sha256, size, path}]} — eksikse {}."""
    files, info = [], {}
    for name in ("main", "daily", "bytecode"):
        path = next((p for p in (f"{DB}/{name}.cld", f"{DB}/{name}.cvd") if os.path.exists(p)), None)
        head = _header(path) if path else None
        if not head:
            if name == "bytecode":
                continue
            return {}
        info[name] = head
        files.append(path)
    if os.path.exists(DB + "/freshclam.dat"):
        pass  # freshclam'in kendi durumu: dağıtılmaz
    out = []
    for path in files:
        out.append({"name": os.path.basename(path), "sha256": _sha(path), "size": os.path.getsize(path), "path": path})
        if path.endswith(".cvd"):
            for sign in glob.glob(path[:-4] + "-*.cvd.sign"):
                out.append({"name": os.path.basename(sign), "sha256": _sha(sign), "size": os.path.getsize(sign), "path": sign})
    return {"version": ".".join(str(info[n]["version"]) for n in ("daily", "main", "bytecode") if n in info),
            "built": info["daily"]["built"], "sigs": sum(i["sigs"] for i in info.values()), "files": out}


def update_signatures() -> str:
    """freshclam; döner: "" ya da hata (Türkçe). MEB filtresi HTTPS'i kendi sertifikasıyla kestiğinden MEB kökü eklenir."""
    os.makedirs(DB, exist_ok=True)
    os.makedirs(RUN, mode=0o755, exist_ok=True)
    shutil.chown(DB, USER)
    ca = RUN + "/ca.pem"
    with open(ca, "w", encoding="utf-8") as out:
        for p in ["/etc/ssl/certs/ca-certificates.crt"] + sorted(glob.glob("/opt/ankamon/certs/*.crt")):
            try:
                with open(p, encoding="utf-8") as f:
                    out.write(f.read() + "\n")
            except OSError:
                continue
    conf = RUN + "/freshclam.conf"
    # Sınama yüklemesi ~1 GB bellek ister: yer yoksa atlanır (imzalar zaten sayısal imzayla doğrulanır).
    test = "yes" if _mem_available_mb() > 2500 else "no"
    with open(conf, "w", encoding="utf-8") as f:
        f.write(f"DatabaseDirectory {DB}\nDatabaseOwner {USER}\nDatabaseMirror database.clamav.net\nTestDatabases {test}\n"
                f"CVDCertsDirectory {CENTRAL}/certs\nConnectTimeout 30\nReceiveTimeout 600\nForeground yes\n")
    env = {"PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "CURL_CA_BUNDLE": ca, "SSL_CERT_FILE": ca, "LC_ALL": "C", "CVD_CERTS_DIR": CENTRAL + "/certs"}
    for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "no_proxy"):
        if os.environ.get(k):
            env[k] = os.environ[k]
    try:
        p = subprocess.run(_loader("freshclam") + ["--config-file=" + conf, "--stdout"], env=env, stdin=subprocess.DEVNULL,
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=1800, text=True, errors="replace")
    except subprocess.TimeoutExpired:
        return "İmza indirme 30 dakikada bitmedi."
    except OSError as e:
        return f"İmza güncelleyici çalıştırılamadı: {e}"
    bad = [x for x in p.stdout.splitlines() if "ERROR" in x or "Can't" in x or "doesn't have the latest" in x]
    if p.returncode != 0 or bad:
        log.warning("freshclam çıkış %s: %s", p.returncode, p.stdout[-600:])
    if p.returncode != 0:
        return "İmzalar güncellenemedi: " + (bad[0] if bad else p.stdout.strip().splitlines()[-1] if p.stdout.strip() else "?")[:300]
    if any("doesn't have the latest" in x for x in bad):
        return "İmza sunucusu son sürümü veremedi (bağlantı ya da sertifika sorunu olabilir)."
    return ""


def _mem_available_mb() -> int:
    with open("/proc/meminfo", encoding="ascii") as f:
        for line in f:
            if line.startswith("MemAvailable"):
                return int(line.split()[1]) // 1024
    return 0


# ---- Merkezi motor ------------------------------------------------------------------------------------------------

class EngineError(Exception):
    pass


class Central:
    def __init__(self):
        self.lock = threading.Lock()
        self.proc: subprocess.Popen | None = None
        self.users = 0
        self.idle_since = 0.0
        self.sig_version = ""
        self.state = "kapalı"

    def acquire(self) -> str:
        """Motoru açar (gerekiyorsa) ve bir tarama sayar; döner: imza sürümü."""
        with self.lock:
            sig = signatures()
            if not sig:
                raise EngineError("İmza veritabanı yok; önce imzalar güncellenmeli.")
            if self.proc and self.proc.poll() is not None:
                self._stop()
            # Yeni imza var ama motor başka taramada: o tarama bitene dek eski sürümle açılmış motora yeni tarama girmez.
            if self.proc and self.sig_version != sig["version"]:
                if self.users:
                    raise EngineError("Yeni imza için süren merkezi taramanın bitmesi bekleniyor.")
                self._stop()
            if not self.proc:
                self._start(sig["version"])
            self.users += 1
            return self.sig_version

    def release(self) -> None:
        with self.lock:
            self.users = max(0, self.users - 1)
            self.idle_since = time.monotonic()

    def tick(self) -> None:
        with self.lock:
            if self.proc and self.proc.poll() is not None and not self.users:
                self._stop()
            elif self.proc and not self.users and time.monotonic() - self.idle_since > IDLE_STOP:
                self._stop()

    def ensure(self) -> None:
        """Motor tarama sırasında durduysa (bozuk dosya) yeniden açar."""
        with self.lock:
            if self.proc and self.proc.poll() is None and self._ping():
                return
            self._stop()
            self._start(signatures()["version"])

    def stop(self) -> None:
        with self.lock:
            self._stop()

    def _start(self, version: str) -> None:
        if _mem_available_mb() < 1300:
            raise EngineError("Ankamon'da merkezi tarama için yeterli boş bellek yok (en az 1,3 GB gerekir).")
        os.makedirs(os.path.dirname(SOCK), mode=0o755, exist_ok=True)
        os.makedirs(RUN + "/tmp", exist_ok=True)
        for d in (os.path.dirname(SOCK), RUN + "/tmp"):
            shutil.chown(d, USER)
            os.chmod(d, 0o700)
        for p in (SOCK,):
            if os.path.exists(p):
                os.unlink(p)
        conf = RUN + "/clamd.conf"
        with open(conf, "w", encoding="utf-8") as f:
            f.write(conf_lines(DB, SOCK, MAX_THREADS, CENTRAL + "/certs", [f"User {USER}", f"TemporaryDirectory {RUN}/tmp"]))
        os.chmod(conf, 0o644)
        self.state = "açılıyor"
        self.proc = subprocess.Popen(["unshare", "-n"] + _loader("clamd") + ["-c", conf], stdin=subprocess.DEVNULL,
                                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True,
                                     env={"PATH": "/usr/bin:/bin", "LC_ALL": "C", "CVD_CERTS_DIR": CENTRAL + "/certs"})
        end = time.monotonic() + 180
        while time.monotonic() < end:
            if self.proc.poll() is not None:
                break
            if self._ping():
                self.sig_version = version
                self.state = "açık"
                log.info("merkezi motor açıldı (imza %s)", version)
                return
            time.sleep(0.5)
        self._stop()
        raise EngineError("Merkezi antivirüs motoru açılamadı.")

    def _stop(self) -> None:
        if self.proc:
            self.proc.terminate()
            try:
                self.proc.wait(15)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait()
            log.info("merkezi motor kapandı")
        self.proc, self.state = None, "kapalı"

    @staticmethod
    def _ping() -> bool:
        try:
            s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            s.settimeout(3)
            with s:
                s.connect(SOCK)
                s.sendall(b"zPING\0")
                return s.recv(16).startswith(b"PONG")
        except OSError:
            return False

    @staticmethod
    def scan_fd(fd: int) -> tuple[str, str]:
        s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        with s:
            s.settimeout(960)
            s.connect(SOCK)
            s.sendall(b"zFILDES\0")
            socket.send_fds(s, [b"\0"], [fd])
            buf = b""
            while not buf.endswith(b"\0"):
                c = s.recv(4096)
                if not c:
                    break
                buf += c
        if not buf:
            raise OSError("motor yanıt vermedi")
        return parse_reply(buf.rstrip(b"\0").decode("utf-8", "replace"))


central = Central()
