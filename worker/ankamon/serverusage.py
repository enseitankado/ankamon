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
- Özet (kullanıcı isteği 2026-12-09: "pencerede host'un kullanım yüzdeleri de gözüksün"): ana makinenin tamamı ile Ankamon
  konteyneri yan yana → procs.json "summary". Ana makine: CPU /proc/stat, bellek /proc/meminfo (MemTotal − MemAvailable),
  disk meşguliyeti ve hızı /proc/diskstats (fiziksel diskler), /data diskinin doluluğu (statvfs), ağ /proc/net/dev — bunlar
  konteynerde de ana makinenin değerleridir (procfs bu dosyaları ad alanına ayırmaz; konteyner ana makinenin ağında).
  Ankamon: kendi cgroup'u (cpu.stat, memory.*, io.stat) — alt çubuğun panelleriyle aynı hesap (backend SystemApi).

Neden worker'da (PHP'de değil): /proc/<pid>/io başka kullanıcının sürecinde okunamaz — PHP "nobody"; konteynerin root'u da
CAP_SYS_PTRACE'siz (Docker varsayılanı) olduğundan postgres/grafana/nginx süreçlerininkini okuyamaz. Çekirdek bu denetimi
dosya sistemi kimliğiyle (fsuid/fsgid) yapar: bir kullanıcının süreçleri okunurken iş parçacığının fsuid/fsgid'i geçici
olarak o kullanıcıya çevrilir (setfsuid/setfsgid; etkin kimlik root kaldığından geri dönüş her zaman mümkündür). Kimlikleri
karışık (setuid programı) ya da "dumpable" olmayan süreçlerin (ör. kimliğini root'tan düşüren php-fpm işçileri) G/Ç'si
okunamaz → null ("—").

Yalnız pencere açıkken çalışır: API (backend Api/ServerUsageApi) her istekte `want` (Disk sekmesinde ayrıca `want-space`)
dosyasına dokunur; WANT_SECONDS'tan eskiyse hiçbir şey okunmaz. Ayrı bir süreç değildir: connwatch'ın döngüsü her turda
tick() çağırır — bellekte ikinci bir Python süreci tutulmasın (minimal kaynak tüketimi kuralı). Pencere açıkken (active())
döngü FAST_INTERVAL'de bir döner (pencere saniyede 2 kez tazelenir), kapalıyken connwatch'ın kendi 2 sn'sinde.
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
# Pencere açıkken örnekleme aralığı (kullanıcı isteği 2026-12-09: "pencerenin güncelleme sıklığı saniyede 2 kez olsun");
# arayüz de bu sıklıkta yoklar (frontend ServerUsageWindow.POLL_MS). Bir tur ~90 süreçte birkaç ms sürer.
FAST_INTERVAL = 0.5
# Disk alanı (du) pencere açık kaldıkça en çok bu sıklıkta yeniden hesaplanır; "Yeniden hesapla" beklemez.
SPACE_MAX_AGE = 600
# du bundan uzun sürerse durdurulur (çok büyük /data'da döngü ve disk boşuna yorulmasın).
SPACE_DU_TIMEOUT = 300
DATA_DIR = "/data"
CMD_MAX = 400
ADDR_REFRESH_SECONDS = 30
# /proc/diskstats'ta 512 baytlık kesim sayılır (diskin gerçek kesim boyundan bağımsız).
DISKSTATS_SECTOR = 512
# Aynı hata her turda (2 sn) yeniden loglanıp "Ankamon logs"u doldurmasın.
ERROR_LOG_EVERY = 600

# Alt çubuğun Ağ paneliyle aynı süzgeç (backend SystemApi::readNetwork): sanal/köprü arabirimleri sayılmaz.
_VIRTUAL_IFACE = re.compile(r"^(lo$|docker|br-|veth|cni|flannel)")
# Ana makinenin disk özeti yalnız fiziksel diskleri sayar (/sys/block/<ad>/device olanlar): bölümler, loop, LVM (dm-),
# RAID (md) ve zram aynı G/Ç'yi ikinci kez sayardı. CD sürücüsü ayrıca atlanır.
_SKIP_DISK = re.compile(r"^(sr|fd)\d")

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


# /proc/<pid>/status'un ~55 satırından yalnız gerekenler — tek düzenli ifade taraması (pencere açıkken saniyede 2 tur ×
# bütün süreçler: satır satır Python döngüsü turun en pahalı kısmıydı).
_STATUS_LINE = re.compile(r"^(Uid|Gid|VmRSS|RssAnon|RssShmem):[ \t]*([^\n]*)", re.M)


def _status_fields(text: str) -> dict:
    """/proc/<pid>/status'tan gereken satırlar: Uid/Gid (gerçek, etkin, saklı, fs) ve bellek (KiB)."""
    out = {"Uid": None, "Gid": None, "VmRSS": 0, "RssAnon": 0, "RssShmem": 0}
    for key, rest in _STATUS_LINE.findall(text):
        if key in ("Uid", "Gid"):
            out[key] = tuple(int(x) for x in rest.split()[:4])
        else:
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


def memory_without_cache(current: int | None, stat: dict) -> int | None:
    """Konteynerin önbellek hariç belleği — alt çubuğun RAM paneliyle aynı hesap (backend SystemApi::readMemory):
    memory.current − (dosya önbelleği − paylaşılan bellek) − geri kazanılabilir çekirdek önbelleği (slab_reclaimable: dizin
    ve dosya düğümü önbelleği). Paylaşılan bellek (tmpfs, PostgreSQL tamponları) cgroup'ta dosya önbelleğinin içinde sayılır
    ama boşaltılamaz → kullanılan sayılır. Ana makinedeki karşılığı MemTotal − MemAvailable. (docker stats yalnız etkin
    olmayan dosya önbelleğini düşer; çekirdek önbelleği büyükken onunkinden belirgin düşük çıkar.)"""
    if current is None:
        return None
    cache = max(0, stat.get("file", 0) - stat.get("shmem", 0)) + stat.get("slab_reclaimable", 0)
    return max(0, current - cache)


def memory_from_processes(procs: list[dict] | tuple) -> dict:
    """Çekirdekte bellek cgroup'u kapalıysa (Raspberry Pi OS açılışta cgroup_disable=memory verir; memory.current hiç yoktur)
    konteynerin belleği süreçlerinden hesaplanır: özel belleklerin (RssAnon) toplamı + paylaşılan bellek. Paylaşılan bellek
    (PostgreSQL tamponları) her süreçte ayrı sayıldığından toplanmaz, en büyüğü bir kez eklenir. Çekirdek belleği ve önbellek
    bu yolla bilinemez (kullanıcı isteği 2026-12-20: «konteyner RAM kullanımı gözükmüyor»; PHP eşi SystemApi::processMemory)."""
    anon = sum(p["anon"] for p in procs) * 1024
    shmem = max((p["shmem"] for p in procs), default=0) * 1024
    return {"used": anon + shmem, "anon": anon, "shmem": shmem, "cache": None, "estimated": True}


def _cgroup_cpu_usec() -> int | None:
    m = re.search(r"^usage_usec (\d+)", _read_text("/sys/fs/cgroup/cpu.stat"), re.M)
    return int(m.group(1)) if m else None


def _cgroup_io() -> tuple[int, int]:
    text = _read_text("/sys/fs/cgroup/io.stat")
    return (sum(int(x) for x in re.findall(r"\brbytes=(\d+)", text)),
            sum(int(x) for x in re.findall(r"\bwbytes=(\d+)", text)))


def _host_cpu() -> tuple[int, int] | None:
    """/proc/stat ilk satırı → (toplam tik, boşta tik); boşta = idle + iowait. guest/guest_nice user'ın içinde sayılır."""
    first = _read_text("/proc/stat").split("\n", 1)[0].split()
    if len(first) < 9 or first[0] != "cpu":
        return None
    v = [int(x) for x in first[1:9]]  # user nice system idle iowait irq softirq steal
    return sum(v), v[3] + v[4]


def _host_memory() -> dict:
    """Ana makinenin belleği (bayt): kullanılan = MemTotal − MemAvailable (önbellek hariç; free'nin "available"ı)."""
    info = {}
    for line in _read_text("/proc/meminfo").splitlines():
        key, _, rest = line.partition(":")
        parts = rest.split()
        if key in ("MemTotal", "MemAvailable", "Buffers", "Cached", "SReclaimable", "Shmem") and parts:
            info[key] = int(parts[0]) * 1024
    total, avail = info.get("MemTotal"), info.get("MemAvailable")
    if not total or avail is None:
        return {}
    cache = info.get("Buffers", 0) + max(0, info.get("Cached", 0) - info.get("Shmem", 0)) + info.get("SReclaimable", 0)
    return {"used": total - avail, "total": total, "cache": cache}


def _host_disks() -> dict[str, tuple[int, int, int]]:
    """Fiziksel diskler: ad → (okunan bayt, yazılan bayt, G/Ç'de geçen ms) — /proc/diskstats sayaçları."""
    out = {}
    for line in _read_text("/proc/diskstats").splitlines():
        f = line.split()
        if len(f) < 14 or _SKIP_DISK.match(f[2]) or not os.path.exists(f"/sys/block/{f[2]}/device"):
            continue
        out[f[2]] = (int(f[5]) * DISKSTATS_SECTOR, int(f[9]) * DISKSTATS_SECTOR, int(f[12]))
    return out


def _rate(cur: int | None, prev: int | None, dt: float | None) -> int | None:
    if cur is None or prev is None or not dt or dt <= 0:
        return None
    return int(max(0, cur - prev) / dt)


class ServerUsageSampler:
    """connwatch döngüsünde yaşayan örnekleyici: önceki örnek (oranlar için), komut satırı ve kullanıcı adı önbelleği,
    süren du süreci."""

    def __init__(self) -> None:
        self.prev: dict[int, tuple] = {}  # pid -> (başlangıç tiki, CPU tiki, read_bytes|None, write_bytes|None)
        self.prev_t: float | None = None
        self.prev_net: dict[str, tuple[int, int]] = {}
        self.prev_sum: dict = {}  # özet sayaçları (ana makine CPU/disk, cgroup CPU/G/Ç) — bkz. _summary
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
    def _cgroup_memory(procs: list[dict] | tuple = ()) -> dict:
        """Konteynerin bellek dökümü. "used" alt çubuğun RAM panelindeki değerdir (önbellek hariç — memory_without_cache);
        süreçlerin toplamıyla farkı: paylaşılan bellek ve çekirdek belleği süreçlere bölünemez."""
        out = {}
        current = _read_text("/sys/fs/cgroup/memory.current").strip()
        out["current"] = int(current) if current.isdigit() else None
        for line in _read_text("/sys/fs/cgroup/memory.stat").splitlines():
            key, _, value = line.partition(" ")
            if key in ("anon", "file", "shmem", "kernel", "sock", "slab_reclaimable") and value.strip().isdigit():
                out[key] = int(value)
        out["used"] = memory_without_cache(out["current"], out)
        out["cache"] = out["current"] - out["used"] if out["used"] is not None else None
        if out["used"] is None and procs:
            out.update(memory_from_processes(procs))
        limit = _read_text("/sys/fs/cgroup/memory.max").strip()
        out["limit"] = int(limit) if limit.isdigit() else None
        meminfo = _read_text("/proc/meminfo")
        m = re.search(r"^MemTotal:\s+(\d+) kB", meminfo, re.M)
        out["host_total"] = int(m.group(1)) * 1024 if m else None
        return out

    def _summary(self, dt: float | None, mem: dict, ifaces: list[dict]) -> dict:
        """Ana makinenin tamamı ve Ankamon konteyneri yan yana (yüzdeler 0-100; oranlar bayt/sn; ilk örnekte oranlar None).
        CPU yüzdeleri bütün çekirdeklerin toplamına göredir (alt çubuktaki gibi)."""
        prev = self.prev_sum
        cur: dict = {"cpu": _host_cpu(), "disks": _host_disks(), "cg_cpu": _cgroup_cpu_usec(), "cg_io": _cgroup_io()}
        self.prev_sum = cur
        ok = bool(prev) and dt is not None and dt > 0

        host: dict = {"cpu": None, "disk_busy": None, "disk_name": None, "disk_rd": None, "disk_wr": None}
        if ok and cur["cpu"] and prev.get("cpu"):
            total = cur["cpu"][0] - prev["cpu"][0]
            idle = cur["cpu"][1] - prev["cpu"][1]
            host["cpu"] = round(100.0 * max(0, total - idle) / total, 1) if total > 0 else None
        if ok:
            rd = wr = 0
            for name, (r, w, ticks) in cur["disks"].items():
                old = prev["disks"].get(name)
                if old is None:
                    continue
                rd += max(0, r - old[0])
                wr += max(0, w - old[1])
                busy = min(100.0, max(0, ticks - old[2]) / (dt * 1000) * 100)
                if host["disk_busy"] is None or busy > host["disk_busy"]:
                    host["disk_busy"], host["disk_name"] = round(busy, 1), name
            host["disk_rd"], host["disk_wr"] = int(rd / dt), int(wr / dt)
        hm = _host_memory()
        host["mem_used"], host["mem_total"], host["mem_cache"] = hm.get("used"), hm.get("total"), hm.get("cache")
        host["mem_pct"] = round(100.0 * hm["used"] / hm["total"], 1) if hm else None
        try:
            vfs = os.statvfs(DATA_DIR)
            used = (vfs.f_blocks - vfs.f_bfree) * vfs.f_frsize
            avail = vfs.f_bavail * vfs.f_frsize
            # df'in Kullanım%'si: kök için ayrılmış bloklar payda dışında.
            host["fs_used"], host["fs_size"] = used, vfs.f_blocks * vfs.f_frsize
            host["fs_pct"] = round(100.0 * used / (used + avail), 1) if used + avail else None
        except OSError:
            host["fs_used"] = host["fs_size"] = host["fs_pct"] = None
        # Ağ: gerçek arabirimlerin toplamı (alt çubuğun Ağ paneli); yüzde = en yoğun arabirimin bağlantı hızına göre
        # (tam çift yönlü: alma ve göndermeden büyüğü), hızı okunamayan arabirimde yüzde yok.
        rx = [i["rx"] for i in ifaces if i["rx"] is not None]
        tx = [i["tx"] for i in ifaces if i["tx"] is not None]
        host["net_rx"] = sum(rx) if rx else None
        host["net_tx"] = sum(tx) if tx else None
        host["net_pct"] = host["net_iface"] = host["net_speed"] = None
        for i in ifaces:
            if i["speed"] and i["rx"] is not None and i["tx"] is not None:
                pct = round(min(100.0, max(i["rx"], i["tx"]) * 8 / (i["speed"] * 1e6) * 100), 2)
                if host["net_pct"] is None or pct > host["net_pct"]:
                    host["net_pct"], host["net_iface"], host["net_speed"] = pct, i["name"], i["speed"]

        ank: dict = {"cpu": None, "disk_rd": None, "disk_wr": None}
        if ok and cur["cg_cpu"] is not None and prev.get("cg_cpu") is not None:
            ank["cpu"] = round(max(0, cur["cg_cpu"] - prev["cg_cpu"]) / 1e6 / dt / self.ncpu * 100, 1)
        if ok and prev.get("cg_io"):
            ank["disk_rd"] = _rate(cur["cg_io"][0], prev["cg_io"][0], dt)
            ank["disk_wr"] = _rate(cur["cg_io"][1], prev["cg_io"][1], dt)
        # Diskin meşguliyetinden Ankamon'a düşen pay: aktarılan bayta göre (kullanıcı isteği 2026-12-20: Disk G/Ç çubuğu).
        ank["disk_busy"] = None
        if host["disk_busy"] is not None and ank["disk_rd"] is not None and ank["disk_wr"] is not None:
            own, total = ank["disk_rd"] + ank["disk_wr"], host["disk_rd"] + host["disk_wr"]
            ank["disk_busy"] = round(host["disk_busy"] * min(1.0, own / total), 1) if total > 0 else 0.0
        ank["mem_estimated"] = bool(mem.get("estimated"))
        ank["mem_used"], ank["mem_cache"], ank["mem_limit"] = mem.get("used"), mem.get("cache"), mem.get("limit")
        denom = mem.get("limit") or mem.get("host_total")
        ank["mem_pct"] = round(100.0 * mem["used"] / denom, 1) if denom and mem.get("used") is not None else None
        return {"host": host, "ankamon": ank, "ncpu": self.ncpu}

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
        mem = self._cgroup_memory(procs)
        summary = self._summary(dt, mem, ifaces)
        self.prev, self.prev_t = current, now
        if write:
            _write_json(OUT_PROCS, {
                "ts": now, "dt": round(dt, 3) if dt else None, "ncpu": self.ncpu,
                "mem": mem, "procs": procs, "ifaces": ifaces, "summary": summary,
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
                # Uyanış: önceki (bayat) örnek atılır, yalnız sayaçlar alınır; oranlar (CPU, disk, ağ) bir sonraki turda
                # (FAST_INTERVAL sonra — connwatch döngüsü pencere açıkken o sıklıkta döner) hesaplanıp yazılır.
                self.prev, self.prev_t, self.prev_net, self.prev_sum = {}, None, {}, {}
                self._sample(write=False)
            else:
                self._sample(write=True)
        elif self.prev_t is not None:
            # Pencere kapandı: bellekte örnek tutulmaz.
            self.prev, self.prev_t, self.prev_net, self.prev_sum, self.cmd_cache = {}, None, {}, {}, {}
        self._space_tick(time.time())


_sampler: ServerUsageSampler | None = None
_last_error_at = 0.0


def active() -> bool:
    """Pencere açık mı (API `want`a WANT_SECONDS içinde dokunmuş mu) — connwatch döngüsü buna göre FAST_INTERVAL'de döner."""
    return time.time() - _mtime(WANT) < WANT_SECONDS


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
