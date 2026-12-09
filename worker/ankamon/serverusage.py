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

"""Ankamon sunucusunun kaynak kullanımı ayrıntısı (kullanıcı isteği 2026-12-09): alt çubuğun CPU, RAM, Disk ve Ağ
panellerine tıklanınca açılan pencerenin (frontend ui.statusbar.ServerUsageWindow) verisi.

- Süreçler: konteynerdeki her sürecin CPU yüzdesi (iki örnek arasındaki tik farkı, bütün çekirdeklerin toplamına göre),
  belleği (/proc/<pid>/status: RssAnon = özel, RssShmem = paylaşılan, VmRSS) ve disk G/Ç hızı (/proc/<pid>/io
  read_bytes/write_bytes farkı) → procs.json.
- Arabirimler: /proc/net/dev bayt sayaçlarının farkından alma/gönderme hızı; alt çubuğun Ağ paneliyle aynı süzgeç
  (backend SystemApi::readNetwork — lo/docker/br-/veth sayılmaz) → procs.json "ifaces".
- Disk alanı: /data alt dizinlerinin boyutu (du). Pahalı olduğundan yalnız Disk sekmesi açıkken, SPACE_MAX_AGE'den
  eskiyse ya da "Yeniden hesapla" istenince, en düşük öncelikli ayrı bir süreçte (döngüyü bekletmeden) → space.json.

Neden worker'da (PHP'de değil): /proc/<pid>/io başka kullanıcının sürecinde okunamaz — PHP "nobody"; konteynerin root'u da
CAP_SYS_PTRACE'siz (Docker varsayılanı) olduğundan postgres/grafana/nginx süreçlerininkini okuyamaz. Çekirdek bu denetimi
dosya sistemi kimliğiyle (fsuid/fsgid) yapar: bir kullanıcının süreçleri okunurken iş parçacığının fsuid/fsgid'i geçici
olarak o kullanıcıya çevrilir (setfsuid/setfsgid; etkin kimlik root kaldığından geri dönüş her zaman mümkündür). Kimlikleri
karışık (setuid programı) ya da "dumpable" olmayan süreçlerin (ör. kimliğini root'tan düşüren php-fpm işçileri) G/Ç'si
okunamaz → null ("—").

Yalnız pencere açıkken çalışır: API (backend Api/ServerUsageApi) her istekte `want` (Disk sekmesinde ayrıca `want-space`)
dosyasına dokunur; WANT_SECONDS'tan eskiyse hiçbir şey okunmaz. Ayrı bir süreç değildir: connwatch'ın döngüsü (2 sn) her
turda tick() çağırır — bellekte ikinci bir Python süreci tutulmasın (minimal kaynak tüketimi kuralı).
"""

import ctypes
import json
import logging
import os
import pwd
import re
import shutil
import subprocess
import time

DIR = "/run/ankamon/server-usage"
WANT = os.path.join(DIR, "want")
WANT_SPACE = os.path.join(DIR, "want-space")
SPACE_REQUEST = os.path.join(DIR, "space-request")
OUT_PROCS = os.path.join(DIR, "procs.json")
OUT_SPACE = os.path.join(DIR, "space.json")
WANT_SECONDS = 15
# Uyanışta (pencere yeni açıldı) ilk iki örnek arası: oranlar (CPU, disk, ağ) ikinci örnekle hesaplanır, kullanıcı bir
# döngü turu (2 sn) daha beklemesin.
WAKE_GAP_SECONDS = 0.7
# Disk alanı (du) pencere açık kaldıkça en çok bu sıklıkta yeniden hesaplanır; "Yeniden hesapla" beklemez.
SPACE_MAX_AGE = 600
# du bundan uzun sürerse durdurulur (çok büyük /data'da döngü ve disk boşuna yorulmasın).
SPACE_DU_TIMEOUT = 300
DATA_DIR = "/data"
CMD_MAX = 400
ADDR_REFRESH_SECONDS = 30
# Aynı hata her turda (2 sn) yeniden loglanıp "Ankamon logs"u doldurmasın.
ERROR_LOG_EVERY = 600

# Alt çubuğun Ağ paneliyle aynı süzgeç (backend SystemApi::readNetwork): sanal/köprü arabirimleri sayılmaz.
_VIRTUAL_IFACE = re.compile(r"^(lo$|docker|br-|veth|cni|flannel)")

# Komut satırındaki gizli değerler (pencere komut satırını gösterir): parola=… / --password … biçimleri, ortam değişkeni
# ataması (export YENI_PASS='…', PGPASSWORD=…) ve smbclient -U kullanıcı%parola.
_SECRET_VALUE = r"('[^']*'|\"[^\"]*\"|\S+)"
_SECRET_PATTERNS = (
    re.compile(r"(?i)(\b(?:password|passwd|parola|secret|token)\s*[=:]\s*)" + _SECRET_VALUE),
    re.compile(r"(?i)(--(?:password|passwd|parola)\s+)" + _SECRET_VALUE),
    re.compile(r"(\b[A-Z0-9_]*(?:PASS|PAROLA|SECRET|TOKEN)[A-Z0-9_]*=)" + _SECRET_VALUE),
    re.compile(r"(-U\s+[^\s%]*%)(\S+)"),
)
_MASK_ENV = "ANKAMON_SSHLOG_MASK="

log = logging.getLogger("ankamon.serverusage")


def _read_text(path: str) -> str:
    try:
        with open(path, "rb") as f:
            return f.read().decode("utf-8", "replace")
    except OSError:
        return ""


def _mtime(path: str) -> float:
    try:
        return os.path.getmtime(path)
    except OSError:
        return 0.0


def _write_json(path: str, data: dict) -> None:
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    os.chmod(tmp, 0o644)
    os.replace(tmp, path)


def _status_fields(text: str) -> dict:
    """/proc/<pid>/status'tan gereken satırlar: Uid/Gid (gerçek, etkin, saklı, fs) ve bellek (KiB)."""
    out = {"Uid": None, "Gid": None, "VmRSS": 0, "RssAnon": 0, "RssShmem": 0}
    for line in text.splitlines():
        key, _, rest = line.partition(":")
        if key in ("Uid", "Gid"):
            out[key] = tuple(int(x) for x in rest.split()[:4])
        elif key in ("VmRSS", "RssAnon", "RssShmem"):
            parts = rest.split()
            out[key] = int(parts[0]) if parts else 0
    return out


def mask_cmdline_secrets(cmd: str, env_masks: list[str] | tuple = ()) -> str:
    """Komut satırındaki gizli değerleri *** yapar: önce sürecin ANKAMON_SSHLOG_MASK değerleri (uzundan kısaya — biri
    ötekinin parçasıysa yarım kalmasın), sonra _SECRET_PATTERNS biçimleri."""
    for secret in sorted((m for m in env_masks if m), key=len, reverse=True):
        cmd = cmd.replace(secret, "***")
    for pattern in _SECRET_PATTERNS:
        cmd = pattern.sub(r"\1***", cmd)
    return cmd


def _masked_cmdline(pid: int) -> str:
    """Sürecin komut satırı, gizli değerleri *** yapılmış olarak (kesilmeden ÖNCE — yarım kalan değer eşleşmez).

    Görev çalıştırıcısının "password" türü eylem parametreleri uzak komutun içinde (export AD='değer') argv'de gider; runner
    bu değerleri ANKAMON_SSHLOG_MASK ortam değişkeniyle verir (SSH etkinliği kaydı da onlarla gizler — bkz.
    ankamon-sshpass.sh, runner/stream.py). Ortam yalnız aynı kullanıcının (root) süreçlerinde okunur; runner'ın süreçleri root."""
    cmd = _read_text(f"/proc/{pid}/cmdline").replace("\0", " ").strip()
    if not cmd:
        return ""
    masks: list[str] = []
    for item in _read_text(f"/proc/{pid}/environ").split("\0"):
        if item.startswith(_MASK_ENV):
            masks.extend(item[len(_MASK_ENV):].split("\n"))
    return mask_cmdline_secrets(cmd, masks)[:CMD_MAX]


def _read_proc_io(pid: int) -> tuple[int, int] | None:
    text = _read_text(f"/proc/{pid}/io")
    rb = wb = None
    for line in text.splitlines():
        if line.startswith("read_bytes:"):
            rb = int(line.split()[1])
        elif line.startswith("write_bytes:"):
            wb = int(line.split()[1])
    return (rb, wb) if rb is not None and wb is not None else None


class ServerUsageSampler:
    """connwatch döngüsünde yaşayan örnekleyici: önceki örnek (oranlar için), komut satırı ve kullanıcı adı önbelleği,
    süren du süreci."""

    def __init__(self) -> None:
        self.prev: dict[int, tuple] = {}  # pid -> (başlangıç tiki, CPU tiki, read_bytes|None, write_bytes|None)
        self.prev_t: float | None = None
        self.prev_net: dict[str, tuple[int, int]] = {}
        self.cmd_cache: dict[tuple[int, int], str] = {}
        self.user_names: dict[int, str] = {}
        self.addrs: dict[str, list[str]] = {}
        self.addrs_at = 0.0
        self.clk = os.sysconf("SC_CLK_TCK") or 100
        self.ncpu = os.cpu_count() or 1
        self.libc = None
        self.du: tuple[subprocess.Popen, float] | None = None
        self.space: dict = {}
        os.makedirs(DIR, exist_ok=True)
        os.chmod(DIR, 0o755)
        # API (php-fpm, nobody) dosyaları oluşturamaz (dizin root'un), yalnız dokunur: baştan 0666 açılır.
        for path in (WANT, WANT_SPACE, SPACE_REQUEST):
            if not os.path.exists(path):
                open(path, "w").close()
            os.chmod(path, 0o666)
        try:
            with open(OUT_SPACE) as f:
                old = json.load(f)
            if isinstance(old, dict) and isinstance(old.get("dirs"), dict):
                self.space = {"ts": old.get("ts") or 0, "took": old.get("took"), "dirs": old["dirs"]}
        except (OSError, ValueError):
            pass

    # ------------------------------------------------------------------ yardımcılar
    def _user_name(self, uid: int) -> str:
        name = self.user_names.get(uid)
        if name is None:
            try:
                name = pwd.getpwuid(uid).pw_name
            except KeyError:
                name = str(uid)
            self.user_names[uid] = name
        return name

    def _fs_identity(self, uid: int, gid: int) -> bool:
        """Bu iş parçacığının dosya sistemi kimliği (setfsuid/setfsgid; yalnız çağıran iş parçacığını etkiler)."""
        if self.libc is None:
            try:
                self.libc = ctypes.CDLL(None, use_errno=True)
            except OSError:
                self.libc = False
        if not self.libc:
            return False
        # Sıra önemli: önce grup (fsuid henüz 0 — CAP_SETGID geçerli), sonra kullanıcı; dönüşte tersi.
        self.libc.setfsgid(gid)
        self.libc.setfsuid(uid)
        return True

    def _read_io_by_identity(self, groups: dict[tuple[int, int], list[int]]) -> dict[int, tuple[int, int]]:
        """Süreçlerin G/Ç sayaçları; kendi kullanıcısının kimliğine geçilerek (bkz. modül açıklaması)."""
        out: dict[int, tuple[int, int]] = {}
        for (uid, gid), pids in groups.items():
            if uid == 0 and gid == 0:
                for pid in pids:
                    io = _read_proc_io(pid)
                    if io:
                        out[pid] = io
                continue
            if not self._fs_identity(uid, gid):
                continue
            try:
                for pid in pids:
                    io = _read_proc_io(pid)
                    if io:
                        out[pid] = io
            finally:
                self.libc.setfsuid(0)
                self.libc.setfsgid(0)
        return out

    def _iface_addrs(self, now: float) -> dict[str, list[str]]:
        """Arabirim → adresler (IPv4 ve genel IPv6; bağlantı-yerel fe80 hariç), ADDR_REFRESH_SECONDS önbellekli."""
        if now - self.addrs_at < ADDR_REFRESH_SECONDS:
            return self.addrs
        self.addrs_at = now
        addrs: dict[str, list[str]] = {}
        try:
            out = subprocess.run(["ip", "-o", "addr", "show"], capture_output=True, text=True, timeout=5).stdout
        except (OSError, subprocess.SubprocessError):
            out = ""
        for line in out.splitlines():
            parts = line.split()
            if len(parts) >= 4 and parts[2] in ("inet", "inet6") and not parts[3].lower().startswith("fe80:"):
                addrs.setdefault(parts[1], []).append(parts[3])
        self.addrs = addrs
        return addrs

    @staticmethod
    def _cgroup_memory() -> dict:
        """Konteynerin bellek dökümü (alt çubuğun RAM paneli memory.current'ı gösterir; süreçlerin toplamıyla farkı:
        dosya önbelleği ve çekirdek belleği süreçlere bölünemez)."""
        out = {}
        current = _read_text("/sys/fs/cgroup/memory.current").strip()
        out["current"] = int(current) if current.isdigit() else None
        for line in _read_text("/sys/fs/cgroup/memory.stat").splitlines():
            key, _, value = line.partition(" ")
            if key in ("anon", "file", "shmem", "kernel", "sock") and value.strip().isdigit():
                out[key] = int(value)
        meminfo = _read_text("/proc/meminfo")
        m = re.search(r"^MemTotal:\s+(\d+) kB", meminfo, re.M)
        out["host_total"] = int(m.group(1)) * 1024 if m else None
        return out

    # ------------------------------------------------------------------ örnekler
    def _sample(self, write: bool) -> None:
        now = time.time()
        dt = now - self.prev_t if self.prev_t else None
        procs = []
        groups: dict[tuple[int, int], list[int]] = {}
        for entry in os.listdir("/proc"):
            if not entry.isdigit():
                continue
            pid = int(entry)
            stat = _read_text(f"/proc/{pid}/stat")
            r = stat.rfind(")")
            if r < 0:
                continue
            comm = stat[stat.find("(") + 1:r]
            f = stat[r + 2:].split()
            if len(f) < 20:
                continue
            st = _status_fields(_read_text(f"/proc/{pid}/status"))
            start = int(f[19])
            cmd = self.cmd_cache.get((pid, start))
            if cmd is None:
                cmd = _masked_cmdline(pid)
                self.cmd_cache[(pid, start)] = cmd
            uids, gids = st["Uid"], st["Gid"]
            uid = uids[0] if uids else 0
            # G/Ç yalnız gerçek = etkin = saklı kimlikli süreçte okunabilir (çekirdeğin ptrace denetimi üçünü de ister).
            if uids and gids and len(set(uids[:3])) == 1 and len(set(gids[:3])) == 1:
                groups.setdefault((uids[0], gids[0]), []).append(pid)
            procs.append({
                "pid": pid, "ppid": int(f[1]), "comm": comm, "state": f[0], "start": start,
                "ticks": int(f[11]) + int(f[12]), "threads": int(f[17]), "uid": uid, "user": self._user_name(uid),
                "anon": st["RssAnon"], "shmem": st["RssShmem"], "rss": st["VmRSS"], "cmd": cmd,
            })
        io = self._read_io_by_identity(groups)
        alive = set()
        current = {}
        for p in procs:
            pid = p["pid"]
            alive.add((pid, p["start"]))
            rb, wb = io.get(pid, (None, None))
            prev = self.prev.get(pid)
            same = dt is not None and dt > 0 and prev is not None and prev[0] == p["start"]
            p["cpu"] = round(100.0 * max(0, p["ticks"] - prev[1]) / self.clk / dt / self.ncpu, 2) if same else None
            p["rd"] = int(max(0, rb - prev[2]) / dt) if same and rb is not None and prev[2] is not None else None
            p["wr"] = int(max(0, wb - prev[3]) / dt) if same and wb is not None and prev[3] is not None else None
            current[pid] = (p["start"], p["ticks"], rb, wb)
            del p["ticks"]
        for key in [k for k in self.cmd_cache if k not in alive]:
            del self.cmd_cache[key]
        ifaces = self._sample_ifaces(now, dt)
        self.prev, self.prev_t = current, now
        if write:
            _write_json(OUT_PROCS, {
                "ts": now, "dt": round(dt, 3) if dt else None, "ncpu": self.ncpu,
                "mem": self._cgroup_memory(), "procs": procs, "ifaces": ifaces,
            })

    def _sample_ifaces(self, now: float, dt: float | None) -> list[dict]:
        addrs = self._iface_addrs(now)
        rows, current = [], {}
        for line in _read_text("/proc/net/dev").splitlines()[2:]:
            name, _, rest = line.partition(":")
            name = name.strip()
            parts = rest.split()
            if not name or _VIRTUAL_IFACE.match(name) or len(parts) < 9:
                continue
            rx, tx = int(parts[0]), int(parts[8])
            current[name] = (rx, tx)
            prev = self.prev_net.get(name)
            ok = prev is not None and dt is not None and dt > 0
            speed = _read_text(f"/sys/class/net/{name}/speed").strip()
            rows.append({
                "name": name, "state": _read_text(f"/sys/class/net/{name}/operstate").strip(),
                # Bağlantı hızı (Mbit/sn); kablosuz/kapalı arabirimde okunamaz ya da -1.
                "speed": int(speed) if speed.isdigit() else None,
                "mac": _read_text(f"/sys/class/net/{name}/address").strip(),
                "addrs": addrs.get(name, []),
                "rx_total": rx, "tx_total": tx,
                "rx": int(max(0, rx - prev[0]) / dt) if ok else None,
                "tx": int(max(0, tx - prev[1]) / dt) if ok else None,
            })
        self.prev_net = current
        return rows

    def _space_tick(self, now: float) -> None:
        """Disk alanı: du sürüyorsa sonucunu topla; Disk sekmesi açıksa ve gerekiyorsa yenisini başlat."""
        if self.du is not None:
            proc, started = self.du
            if proc.poll() is None:
                if now - started > SPACE_DU_TIMEOUT:
                    proc.kill()
                    proc.wait()
                    self.du = None
                    log.warning("disk alanı hesabı %d sn'de bitmedi, durduruldu", SPACE_DU_TIMEOUT)
                    self.space["ts"] = now  # boşuna hemen yeniden başlamasın (SPACE_MAX_AGE sonra yeniden denenir)
                return
            out = proc.stdout.read() if proc.stdout else ""
            if proc.stdout:
                proc.stdout.close()
            self.du = None
            sizes = {}
            for line in out.splitlines():
                kb, _, path = line.partition("\t")
                if kb.strip().isdigit() and path.startswith(DATA_DIR + "/"):
                    sizes[path[len(DATA_DIR) + 1:]] = int(kb) * 1024
            self.space = {"ts": now, "took": round(now - started, 1), "dirs": sizes}
        if now - _mtime(WANT_SPACE) >= WANT_SECONDS:
            return
        requested = _mtime(SPACE_REQUEST) > (self.space.get("ts") or 0)
        if self.du is None and (requested or now - (self.space.get("ts") or 0) >= SPACE_MAX_AGE):
            self._start_du(now)
        try:
            vfs = os.statvfs(DATA_DIR)
            fs = {"total": vfs.f_blocks * vfs.f_frsize, "free": vfs.f_bfree * vfs.f_frsize,
                  "avail": vfs.f_bavail * vfs.f_frsize}
        except OSError:
            fs = None
        _write_json(OUT_SPACE, {**self.space, "running": self.du is not None, "fs": fs})

    def _start_du(self, now: float) -> None:
        try:
            names = sorted(n for n in os.listdir(DATA_DIR)
                           if os.path.isdir(os.path.join(DATA_DIR, n)) and not os.path.islink(os.path.join(DATA_DIR, n)))
        except OSError:
            names = []
        if not names:
            self.space = {"ts": now, "took": 0, "dirs": {}}
            return
        # En düşük öncelik: CPU'da nice 19, diskte boşta sınıfı (ionice -c 3) — panel açık diye sunucu yavaşlamasın.
        cmd = ["nice", "-n", "19", "du", "-skx"] + [os.path.join(DATA_DIR, n) for n in names]
        if shutil.which("ionice"):
            cmd = ["ionice", "-c", "3"] + cmd
        self.du = (subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True), now)

    # ------------------------------------------------------------------ döngü
    def tick(self) -> None:
        now = time.time()
        if now - _mtime(WANT) < WANT_SECONDS:
            if self.prev_t is None or now - self.prev_t > WANT_SECONDS:
                # Uyanış: önceki (bayat) örnek atılır; kısa arayla iki örnek — oranlar hemen hazır.
                self.prev, self.prev_t, self.prev_net = {}, None, {}
                self._sample(write=False)
                time.sleep(WAKE_GAP_SECONDS)
            self._sample(write=True)
        elif self.prev_t is not None:
            # Pencere kapandı: bellekte örnek tutulmaz.
            self.prev, self.prev_t, self.prev_net, self.cmd_cache = {}, None, {}, {}
        self._space_tick(time.time())


_sampler: ServerUsageSampler | None = None
_last_error_at = 0.0


def tick() -> None:
    """connwatch döngüsünden her turda çağrılır; hata fırlatmaz (bağlantı izleyici bundan etkilenmesin)."""
    global _sampler, _last_error_at
    try:
        if _sampler is None:
            _sampler = ServerUsageSampler()
        _sampler.tick()
    except Exception:  # noqa: BLE001 — izleyici düşmesin
        now = time.time()
        if now - _last_error_at >= ERROR_LOG_EVERY:
            _last_error_at = now
            log.exception("sunucu kaynak kullanımı örneklenemedi")
