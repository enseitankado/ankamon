# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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

"""Cihazda çalışan antivirüs ajanı (yalnız Python standart kitaplığı; ankamon paketinden bağımsız tek dosya).

  scan  <dizin>   Yerel tarama: <dizin>/config.json'a göre dosyaları sıralar ve korumalı clamd'ye dosya TANITICISIYLA
                  verir (motorun dosya sistemine erişimi gerekmez). Durum <dizin>/status.json, sonuçlar results.jsonl.
                  Her birkaç saniyede yer imi yazılır; yeniden çalıştırılınca kaldığı dosyadan sürer.
  list  <json>    Taranacak dosyaları sırayla stdout'a yazar (merkezi tarama).
  serve           stdin'den "S<yol>\\0" (içerik) ya da "H<yol>\\0" (özet) alır, "<json>\\n" + içerik döner.

Güvenlik: yalnız normal dosyalar, O_NOFOLLOW|O_NONBLOCK ile açılır; ağ paylaşımlarına ve bağlı olmayan disklere girilmez.
"""

import array
import bisect
import concurrent.futures
import glob
import hashlib
import json
import os
import signal
import socket
import stat
import subprocess
import sys
import time

BASE = "/var/lib/ankamon-av"
SOCK = "/run/ankamon-av/clamd.sock"
BIG = 100 * 1024 * 1024
NETWORK_FS = {"nfs", "nfs4", "cifs", "smb3", "smbfs", "fuse.sshfs", "fuse.rclone", "9p", "davfs", "fuse.davfs", "ceph",
              "fuse.glusterfs", "afs", "ncpfs", "autofs", "fuse.gvfsd-fuse", "fuse.portal"}
DISK_FS = {"ext2", "ext3", "ext4", "xfs", "btrfs", "f2fs", "vfat", "exfat", "ntfs", "ntfs3", "fuseblk", "hfs", "hfsplus",
           "iso9660", "udf", "jfs", "reiserfs", "zfs", "msdos"}
WINDOWS_FS = {"ntfs", "ntfs3"}
PSEUDO_SKIP = ("/proc", "/sys", "/dev", "/run")
SYSTEM_MOUNTS = ("/boot", "/usr", "/var", "/opt", "/etc")
OWN_SKIP = (BASE + "/quarantine", BASE + "/db", BASE + "/scan")
# Kullanıcıların yazabildiği üst dizinler; yok sayılanlar atlanır.
USER_ROOTS = ("/home", "/root", "/tmp", "/media", "/mnt", "/srv", "/ortak-alan")
# Kötü amaçlı yazılımın kalıcılık kurduğu sistem yerleri: sistem bölümünün başında taranır.
PERSIST_ROOTS = ("/etc/cron.d", "/etc/cron.daily", "/etc/cron.hourly", "/etc/cron.weekly", "/etc/cron.monthly", "/etc/crontab",
                 "/var/spool/cron", "/etc/systemd", "/etc/xdg/autostart", "/etc/init.d", "/etc/rc.local", "/etc/profile.d",
                 "/etc/ld.so.preload", "/etc/udev/rules.d", "/usr/local")
# Herkesin yazabildiği geçici yerler: kullanıcı alanı sayılır (özetleri havuza girmez).
TEMP_ROOTS = ("/var/tmp", "/dev/shm")


# ---- Bağlamalar ---------------------------------------------------------------------------------------------------

def _unescape(s):
    for code, ch in (("\\040", " "), ("\\011", "\t"), ("\\012", "\n"), ("\\134", "\\")):
        s = s.replace(code, ch)
    return s


def mounts():
    """[(bağlama noktası, dosya sistemi, kaynak, cihaz no)] — üst üste bağlamada sonuncu geçerli."""
    found = {}
    with open("/proc/self/mountinfo", encoding="utf-8", errors="surrogateescape") as f:
        for line in f:
            left, _, right = line.rstrip("\n").partition(" - ")
            l, r = left.split(" "), right.split(" ")
            point = _unescape(l[4])
            found[point] = (point, r[0], _unescape(r[1]), l[2])
    return list(found.values())


def mount_of(path, table):
    best = ("/", "", "", "")
    for m in table:
        if (path == m[0] or path.startswith(m[0].rstrip("/") + "/")) and len(m[0]) >= len(best[0]):
            best = m
    return best


def under(path, roots):
    return any(path == r or path.startswith(r.rstrip("/") + "/") for r in roots)


# ---- Taranacak alanlar --------------------------------------------------------------------------------------------

def area_plan(cfg):
    """[(ad, tür 'user'|'system', [kökler], bağlama noktası|None)] — sıra tarama sırasıdır."""
    table = mounts()
    if cfg["kind"] == "dir":
        out = []
        for p in cfg["paths"]:
            real = os.path.realpath(p)
            m = mount_of(real, table)
            if m[1] in NETWORK_FS:
                raise SystemExit("Ağ paylaşımı tarama kapsamı dışında: " + p)
            if not os.path.lexists(real):
                raise SystemExit("Dizin bulunamadı: " + p)
            user = under(real, user_roots(table, cfg)) or under(real, TEMP_ROOTS)
            out.append((p, "user" if user else "system", [real], m[0] if m[0] != "/" else None))
        return out
    root_dev = mount_of("/", table)[3]
    plan = []
    if cfg["kind"] == "full":
        plan.append(("Kullanıcı dosyaları", "user", [p for p in USER_ROOTS if os.path.isdir(p)], None))
        for point, fs, _src, dev in sorted(table):
            if point == "/" or dev == root_dev or fs not in DISK_FS or under(point, PSEUDO_SKIP) and not point.startswith("/run/media/"):
                continue
            if under(point, SYSTEM_MOUNTS) or under(point, USER_ROOTS) and not under(point, ("/media", "/mnt")):
                continue
            if not cfg.get("scan_windows_parts", True) and is_windows(point, fs):
                continue
            plan.append(("Disk: " + point, "user", [point], point))
        plan.append(("Geçici yerler", "user", [p for p in TEMP_ROOTS if os.path.isdir(p)], None))
        plan.append(("Çalışan süreçler", "user", ["@procs"], None))
        plan.append(("Başlangıç yerleri", "system", [p for p in PERSIST_ROOTS if os.path.lexists(p)], None))
        plan.append(("Paket dışı sistem dosyaları", "system", ["@nonpkg"], None))
    plan.append(("Sistem dosyaları", "system", ["@pkg"] if cfg["kind"] == "full" else ["@system"], None))
    return plan


def is_windows(point, fs):
    return fs in WINDOWS_FS or (fs == "fuseblk" and os.path.isdir(os.path.join(point, "Windows", "System32")))


def user_roots(table, cfg):
    roots = list(USER_ROOTS)
    root_dev = mount_of("/", table)[3]
    for point, fs, _s, dev in table:
        if point != "/" and dev != root_dev and fs in DISK_FS and not under(point, SYSTEM_MOUNTS) and not under(point, PSEUDO_SKIP):
            roots.append(point)
        elif point.startswith("/run/media/"):
            roots.append(point)
    return tuple(roots)


def walk(root, cfg, skip_roots, table):
    """Kök altındaki normal dosyalar. Başka bağlamaya yalnız izinli yerlerde geçilir; ağ ve sanal dosya sistemine asla."""
    points = {m[0]: m for m in table}
    stack = [root]
    while stack:
        d = stack.pop()
        try:
            st = os.lstat(d)
        except OSError:
            continue
        if stat.S_ISREG(st.st_mode):
            yield d
            continue
        if not stat.S_ISDIR(st.st_mode):
            continue
        m = points.get(d)
        if m and d != root:
            if m[1] in NETWORK_FS or m[1] not in DISK_FS and m[1] not in ("tmpfs", "overlay"):
                continue
            if not cfg.get("scan_windows_parts", True) and is_windows(d, m[1]):
                continue
        if under(d, OWN_SKIP) or d != root and d in skip_roots:
            continue
        try:
            entries = sorted(os.scandir(d), key=lambda e: e.name)
        except OSError:
            continue
        dirs = []
        for e in entries:
            try:
                if e.is_dir(follow_symlinks=False):
                    dirs.append(e.path)
                elif e.is_file(follow_symlinks=False):
                    yield e.path
            except OSError:
                continue
        stack.extend(reversed(dirs))


def package_files():
    """dpkg'nin sahip olduğu yollar (usrmerge: /bin, /lib … → /usr/…)."""
    owned = set()
    for path in glob.glob("/var/lib/dpkg/info/*.list"):
        try:
            with open(path, encoding="utf-8", errors="surrogateescape") as f:
                for line in f:
                    p = line.rstrip("\n")
                    owned.add("/usr" + p if p.startswith(("/bin/", "/sbin/", "/lib/", "/lib32/", "/lib64/")) else p)
        except OSError:
            continue
    return owned


def enumerate_files(cfg):
    """(alan no, yol) çiftleri; alanlar sırayla, aynı dosya iki alanda geçmez. Döner: (plan, üreteç)."""
    plan = area_plan(cfg)
    table = mounts()
    owned = package_files() if any(a[1] == "system" for a in plan) else set()

    def gen():
        if cfg["kind"] == "dir":
            for i, (_n, _t, roots, _m) in enumerate(plan):
                for r in roots:
                    for p in walk(r, cfg, (), table):
                        yield i, p
            return
        users = user_roots(table, cfg)
        disk_points = [a[3] for a in plan if a[3]]
        done = set()
        persist = set()
        for i, (name, _t, roots, point) in enumerate(plan):
            for r in roots:
                if r == "@procs":
                    for p in cfg.get("procs", []):
                        if p not in done:
                            done.add(p)
                            yield i, p
                elif r in ("@nonpkg", "@pkg", "@system"):
                    skip = set(users) | set(PSEUDO_SKIP) | set(TEMP_ROOTS) | (set(PERSIST_ROOTS) if cfg["kind"] == "full" else set()) | set(disk_points)
                    for p in walk("/", cfg, skip, table):
                        if p in done or p in persist:
                            continue
                        if cfg["kind"] == "full" and (p in owned) != (r == "@pkg"):
                            continue
                        yield i, p
                else:
                    skip = set(disk_points) if point is None else set()
                    for p in walk(r, cfg, skip, table):
                        if name == "Başlangıç yerleri":
                            persist.add(p)
                        if p not in done:
                            yield i, p
    return plan, gen(), owned


# ---- Motor ---------------------------------------------------------------------------------------------------------

class EngineGone(Exception):
    pass


class StopRequested(Exception):
    """Durdurma sırasında motor da kapandı: eldeki dosyalar okunamadı sayılmaz, sürdürülünce yeniden taranır."""


def clamd_fd(fd):
    """Dosya tanıtıcısını clamd'ye verir; yanıt metni."""
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        s.settimeout(600)
        s.connect(SOCK)
        s.sendall(b"zFILDES\0")
        socket.send_fds(s, [b"\0"], [fd])
        buf = b""
        while not buf.endswith(b"\0"):
            c = s.recv(4096)
            if not c:
                break
            buf += c
    except OSError as e:
        raise EngineGone(str(e))
    finally:
        s.close()
    if not buf:
        raise EngineGone("motor yanıt vermedi")
    return buf.rstrip(b"\0").decode("utf-8", "replace")


def clamd_cmd(cmd):
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(10)
    try:
        s.connect(SOCK)
        s.sendall(b"z" + cmd + b"\0")
        return s.recv(4096).rstrip(b"\0").decode("utf-8", "replace")
    finally:
        s.close()


def parse_reply(reply):
    """clamd yanıtı → ('clean'|'found'|'encrypted'|'limit'|'error', imza/ayrıntı). engine.py ile aynı kural."""
    text = reply.split(": ", 1)[1] if ": " in reply else reply
    if text.endswith(" FOUND"):
        name = text[:-6].strip()
        if name.startswith("Heuristics.Encrypted."):
            return "encrypted", name
        if name.startswith("Heuristics.Limits.Exceeded"):
            return "limit", name
        return "found", name
    if text.strip() == "OK":
        return "clean", ""
    return "error", text.strip()[:200]


def open_regular(path):
    """(fd, stat) ya da OSError. Bağlantı, FIFO ve aygıt açılmaz."""
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_NOCTTY | os.O_CLOEXEC)
    st = os.fstat(fd)
    if not stat.S_ISREG(st.st_mode):
        os.close(fd)
        raise OSError("normal dosya değil")
    return fd, st


def sha256_fd(fd):
    h = hashlib.sha256()
    os.lseek(fd, 0, os.SEEK_SET)
    while True:
        c = os.read(fd, 1 << 20)
        if not c:
            break
        h.update(c)
    os.lseek(fd, 0, os.SEEK_SET)
    return h.digest()


class Known:
    """Ankamon'un doğruladığı sistem özetleri (sıralı 16 baytlık önekler)."""

    def __init__(self, path):
        try:
            with open(path, "rb") as f:
                self.data = f.read()
        except OSError:
            self.data = b""
        self.n = len(self.data) // 16

    def __len__(self):
        return self.n

    def __getitem__(self, i):
        return self.data[i * 16:i * 16 + 16]

    def has(self, digest):
        if not self.n:
            return False
        key = digest[:16]
        i = bisect.bisect_left(self, key)
        return i < self.n and self[i] == key


# ---- Kaynak kademesi ----------------------------------------------------------------------------------------------

def session_open():
    """Cihazda grafik kullanıcı oturumu açık mı (systemd oturum dosyaları)."""
    for path in glob.glob("/run/systemd/sessions/*"):
        if path.endswith(".ref"):
            continue
        try:
            with open(path, encoding="utf-8", errors="replace") as f:
                kv = dict(l.rstrip("\n").split("=", 1) for l in f if "=" in l)
        except OSError:
            continue
        if kv.get("CLASS", "").startswith("user") and kv.get("TYPE") in ("x11", "wayland") and kv.get("STATE") != "closing":
            return True
    return False


def lesson_now(cfg, now=None):
    t = time.localtime(now)
    if t.tm_wday + 1 not in cfg.get("lesson_days", []):
        return False
    hm = "%02d:%02d" % (t.tm_hour, t.tm_min)
    return any(a <= hm < b for a, b in cfg.get("lessons", []))


def effective_level(level, cfg, session=None, lesson=None):
    """(uygulanan kademe, neden). Ders ya da açık oturum varsa kullanıcının seçiminden bağımsız düşürülür."""
    session = session_open() if session is None else session
    lesson = lesson_now(cfg) if lesson is None else lesson
    busy = int(cfg.get("busy_level", 1))
    if (session or lesson) and level > busy:
        return busy, "ders saati" if lesson and not session else "cihazda açık oturum" if not lesson else "ders saati, açık oturum"
    return level, ""


def duty(levels, level, cpus):
    """(iş parçacığı, çekirdek payı) — pay çekirdek sayısını aşmaz."""
    share, threads = levels[str(level)]
    return max(1, min(threads, cpus)), min(float(share), float(cpus))


def slice_limit():
    """Systemd diliminin CPU sınırı (çekirdek); sınırsızsa None."""
    try:
        with open("/sys/fs/cgroup/ankamonav.slice/cpu.max", encoding="ascii") as f:
            quota, period = f.read().split()
        return None if quota == "max" else int(quota) / int(period)
    except (OSError, ValueError):
        return None


def pause_for(used, threads, share, limit):
    """Gruptan sonra beklenecek süre. Dilim payı zaten sınırlıyorsa beklenmez (iki sınır çarpılmasın); dilim daha genişse
    (Ankamon'a ulaşılamadan ders başladı) payı ajan uygular: motor yalnız istek geldikçe çalışır."""
    speed = min(float(threads), limit) if limit else float(threads)
    return 0.0 if speed <= share * 1.05 else min(30.0, used * (speed / share - 1))


# ---- Yerel tarama -------------------------------------------------------------------------------------------------

def write_atomic(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


class LocalScan:
    def __init__(self, dirpath):
        self.dir = dirpath
        with open(os.path.join(dirpath, "config.json"), encoding="utf-8") as f:
            self.cfg = json.load(f)
        self.known = Known(os.path.join(dirpath, "known.bin"))
        self.state_path = os.path.join(dirpath, "state.json")
        self.status_path = os.path.join(dirpath, "status.json")
        self.cpus = os.cpu_count() or 1
        self.state = {"pos": 0, "done": 0, "bytes": 0, "total": 0, "found": 0, "big": 0, "encrypted": 0, "error": 0, "limit": 0,
                      "pool": 0, "partial": [], "finished": ""}
        self.last_state = self.last_status = self.last_control = 0.0
        self.control = {"level": int(self.cfg.get("level", 2))}
        self.eff = (1, "")
        self.phase = "hazırlanıyor"
        self.area = ""
        self.current = ""
        self.stop = ""
        self.plan = []

    def status(self, force=False):
        now = time.monotonic()
        if not force and now - self.last_status < 2:
            return
        self.last_status = now
        st = self.state
        write_atomic(self.status_path, json.dumps({
            "id": self.cfg["id"], "phase": self.phase, "area": self.area, "current": os.fsencode(self.current).decode("utf-8", "replace"),
            "total": st["total"], "done": st["done"], "bytes": st["bytes"], "found": st["found"], "big": st["big"],
            "encrypted": st["encrypted"], "error": st["error"], "limit": st["limit"], "pool": st["pool"],
            "partial": st["partial"], "partial_names": [self.plan[i][0] for i in st["partial"] if i < len(self.plan)], "level": self.control["level"], "level_effective": self.eff[0], "level_reason": self.eff[1],
            "finished": st["finished"], "updated": int(time.time())}, ensure_ascii=False))

    def save(self, force=False):
        now = time.monotonic()
        if force or now - self.last_state >= 4:
            self.last_state = now
            self.out.flush()
            os.fsync(self.out.fileno())
            self.hashes.flush()
            write_atomic(self.state_path, json.dumps(self.state))

    def read_control(self, force=False):
        now = time.monotonic()
        if not force and now - self.last_control < 2:
            return
        self.last_control = now
        try:
            with open(os.path.join(self.dir, "control.json"), encoding="utf-8") as f:
                c = json.load(f)
            self.control["level"] = min(5, max(1, int(c.get("level", self.control["level"]))))
            if c.get("stop") in ("pause", "cancel"):
                self.stop = c["stop"]
        except (OSError, ValueError, TypeError):
            pass
        self.eff = effective_level(self.control["level"], self.cfg)

    def result(self, **kw):
        self.out.write((json.dumps(kw, ensure_ascii=False) + "\n").encode("utf-8"))

    def prepare(self):
        """Dosya listesi (bir kez): yer imiyle ilerlenir, yeniden başlatmada aynı liste kullanılır."""
        listing = os.path.join(self.dir, "list.bin")
        meta = os.path.join(self.dir, "plan.json")
        if os.path.exists(meta):
            with open(meta, encoding="utf-8") as f:
                m = json.load(f)
            self.plan = m["plan"]
            with open(self.state_path, encoding="utf-8") if os.path.exists(self.state_path) else open(os.devnull, encoding="utf-8") as f:
                raw = f.read()
            if raw:
                self.state.update(json.loads(raw))
            self.state["total"] = m["total"]
            return
        plan, files, _owned = enumerate_files(self.cfg)
        total = 0
        with open(listing + ".tmp", "wb") as f:
            for i, p in files:
                f.write(b"%d\t" % i + os.fsencode(p) + b"\0")
                total += 1
                if total % 500 == 0:
                    self.state["total"] = total
                    self.phase = "dosyalar listeleniyor"
                    self.status()
            f.flush()
            os.fsync(f.fileno())
        os.replace(listing + ".tmp", listing)
        self.plan = [list(a) for a in plan]
        self.state["total"] = total
        write_atomic(meta, json.dumps({"plan": self.plan, "total": total}))

    def wait_engine(self):
        self.phase = "imzalar yükleniyor"
        self.status(True)
        end = time.monotonic() + 900     # ders kademesinde (0,25 çekirdek) imza yükleme yavaş cihazda dakikalar sürer
        while time.monotonic() < end:
            try:
                if clamd_cmd(b"PING") == "PONG":
                    return
            except OSError:
                pass
            self.read_control()
            if self.stop:
                return
            time.sleep(1)
        raise EngineGone("antivirüs motoru açılmadı")

    def one(self, item):
        """Tek dosya. Döner: (sonuç, ayrıntı, boyut, özet|None, süre)."""
        area, path = item
        t = time.monotonic()
        system = self.plan[area][1] == "system"
        try:
            fd, st = open_regular(path)
        except FileNotFoundError:
            return "gone", "", 0, None, 0.0
        except OSError as e:
            return ("gone" if str(e) == "normal dosya değil" else "error"), str(e)[:150], 0, None, 0.0
        try:
            if st.st_size == 0:
                return "clean", "", 0, None, 0.0
            if st.st_size > BIG:
                return "big", "", st.st_size, None, 0.0
            digest = None
            if system:
                digest = sha256_fd(fd)
                if self.known.has(digest):
                    return "pool", "", st.st_size, digest, time.monotonic() - t
            verdict, detail = parse_reply(clamd_fd(fd))
            if verdict == "found" and digest is None:
                digest = sha256_fd(fd)
            return verdict, detail, st.st_size, digest, time.monotonic() - t
        except EngineGone:
            return "crash", "antivirüs motoru bu dosyada durdu", 0, None, 0.0
        except OSError as e:
            return "error", str(e)[:150], 0, None, time.monotonic() - t
        finally:
            os.close(fd)

    def retry(self, item):
        """Motor durduysa (bozuk/zararlı dosya): yeniden açılması beklenir, dosya tek başına bir kez daha denenir; yine
        durdurursa okunamadı sayılır — tarama aynı dosyada takılıp kalmaz."""
        for _attempt in (1, 2):
            self.read_control(True)
            if self.stop:
                raise StopRequested
            self.wait_engine()
            if self.stop:
                raise StopRequested
            self.phase = "taranıyor"
            res = self.one(item)
            if res[0] != "crash":
                return res
        self.wait_engine()
        if self.stop:
            raise StopRequested
        self.phase = "taranıyor"
        return ("error",) + res[1:]

    def area_gone(self, area):
        point = self.plan[area][3]
        return bool(point) and not os.path.ismount(point)

    def run(self):
        os.nice(10)
        self.out = open(os.path.join(self.dir, "results.jsonl"), "ab")
        self.hashes = open(os.path.join(self.dir, "hashes.raw"), "ab")
        self.read_control()
        self.prepare()
        if self.state["finished"]:
            self.status(True)
            return
        self.wait_engine()
        self.phase = "taranıyor"
        pkgs = None
        f = open(os.path.join(self.dir, "list.bin"), "rb")
        f.seek(self.state["pos"])
        tail = b""
        pool = concurrent.futures.ThreadPoolExecutor(max_workers=max(4, 1))
        gone_areas = set(self.state["partial"])
        limits = {"big": 0, "encrypted": 0, "error": 0, "limit": 0}
        try:
            while not self.stop:
                # Sıradaki küçük yığın; yer imi her dosya grubundan (iş parçacığı sayısı kadar) sonra ilerler: ağır dosyalarda
                # cihaz yığın bitmeden kapansa da tarama aynı yerde takılıp kalmaz.
                batch = []
                while len(batch) < 24:
                    i = tail.find(b"\0")
                    if i < 0:
                        more = f.read(65536)
                        if not more:
                            break
                        tail += more
                        continue
                    rec, tail = tail[:i], tail[i + 1:]
                    n, _, p = rec.partition(b"\t")
                    batch.append(((int(n), os.fsdecode(p)), i + 1))
                if not batch:
                    break
                self.read_control()
                threads, share = duty(self.cfg["levels"], self.eff[0], self.cpus)
                k = 0
                while k < len(batch):
                    group = batch[k:k + threads]
                    k += len(group)
                    part = []
                    for item, _n in group:
                        if item[0] in gone_areas:
                            continue
                        if self.area_gone(item[0]):
                            gone_areas.add(item[0])
                            self.state["partial"].append(item[0])
                            continue
                        part.append(item)
                    if not part:
                        self.state["done"] += len(group)
                        self.state["pos"] += sum(n for _i, n in group)
                        continue
                    self.area = self.plan[part[0][0]][0]
                    self.current = part[0][1]
                    t0 = time.monotonic()
                    # Önce grubun bütün sonuçları: durdurma araya girerse hiçbiri sayılmaz, yer imi ilerlemez.
                    results = [self.retry(item) if res[0] == "crash" else res for item, res in zip(part, list(pool.map(self.one, part)))]
                    for item, (verdict, detail, size, digest, _t) in zip(part, results):
                        if verdict == "gone":
                            if self.area_gone(item[0]) and item[0] not in gone_areas:
                                gone_areas.add(item[0])
                                self.state["partial"].append(item[0])
                            continue
                        kind = self.plan[item[0]][1]
                        self.state["bytes"] += 0 if verdict == "big" else size
                        if digest is not None and kind == "system":
                            self.hashes.write(digest)
                        if verdict == "pool":
                            self.state["pool"] += 1
                        elif verdict == "found":
                            self.state["found"] += 1
                            if pkgs is None:
                                pkgs = package_files()
                            self.result(t="found", path=os.fsencode(item[1]).decode("utf-8", "replace"), area=kind,
                                        pkg=item[1] in pkgs, sha=digest.hex() if digest else "", size=size, sig=detail)
                        elif verdict in limits:
                            self.state[verdict] += 1
                            limits[verdict] += 1
                            if limits[verdict] <= 500:
                                self.result(t="skip", why=verdict, path=os.fsencode(item[1]).decode("utf-8", "replace"), detail=detail)
                    used = time.monotonic() - t0
                    rest = pause_for(used, threads, share, slice_limit())
                    if rest:
                        time.sleep(rest)
                    self.state["done"] += len(group)
                    self.state["pos"] += sum(n for _i, n in group)
                    self.save()
                    self.status()
                    # Grup arasında durdurma/kademe isteği: ağır dosyalarda yığının bitmesi beklenmez.
                    self.read_control()
                    if self.stop:
                        break
                    threads, share = duty(self.cfg["levels"], self.eff[0], self.cpus)
        except StopRequested:
            pass
        finally:
            pool.shutdown(wait=False)
        if self.stop:
            self.phase = {"pause": "duraklatıldı", "cancel": "iptal edildi"}[self.stop]
            if self.stop == "cancel":
                self.state["finished"] = "cancelled"
        else:
            self.state["finished"] = "partial" if self.state["partial"] else "done"
            self.phase = "bitti"
            self.current = ""
        self.save(True)
        self.status(True)


def cmd_scan(dirpath):
    scan = LocalScan(dirpath)
    signal.signal(signal.SIGTERM, lambda *_: setattr(scan, "stop", scan.stop or "pause"))
    try:
        scan.run()
    except (EngineGone, OSError, ValueError, SystemExit) as e:
        scan.phase = "hata: " + str(e)[:300]
        scan.state["finished"] = "error"
        scan.status(True)
    finally:
        try:
            clamd_cmd(b"SHUTDOWN")
        except OSError:
            pass


# ---- Merkezi tarama -----------------------------------------------------------------------------------------------

def cmd_list(arg):
    cfg = json.loads(arg)
    plan, files, owned = enumerate_files(cfg)
    out = sys.stdout.buffer
    out.write(json.dumps({"plan": [list(a) for a in plan]}).encode() + b"\n")
    for i, p in files:
        try:
            size = os.lstat(p).st_size
        except OSError:
            continue
        out.write(b"%d\t%d\t%d\t" % (i, size, 1 if p in owned else 0) + os.fsencode(p) + b"\0")
    out.flush()


def cmd_serve():
    src, out = sys.stdin.buffer, sys.stdout.buffer
    buf = b""
    while True:
        i = buf.find(b"\0")
        if i < 0:
            more = os.read(src.fileno(), 65536)
            if not more:
                return
            buf += more
            continue
        rec, buf = buf[:i], buf[i + 1:]
        op, path = rec[:1], os.fsdecode(rec[1:])
        head, fd = {}, None
        try:
            fd, st = open_regular(path)
            head = {"size": st.st_size}
            if st.st_size > BIG:
                head = {"big": st.st_size}
            elif op == b"H":
                head = {"size": st.st_size, "sha": sha256_fd(fd).hex()}
        except FileNotFoundError:
            head = {"gone": 1}
        except OSError as e:
            head = {"gone": 1} if str(e) == "normal dosya değil" else {"err": str(e)[:150]}
        out.write(json.dumps(head).encode() + b"\n")
        if op == b"S" and fd is not None and "size" in head:
            left = head["size"]
            while left:
                c = os.read(fd, min(1 << 17, left))
                if not c:
                    c = b"\0" * min(1 << 17, left)   # okunurken kısaldı: çerçeve bozulmasın
                out.write(c)
                left -= len(c)
        if fd is not None:
            os.close(fd)
        out.flush()


def main():
    cmd = sys.argv[1]
    if cmd == "scan":
        cmd_scan(sys.argv[2])
    elif cmd == "list":
        cmd_list(sys.argv[2])
    elif cmd == "serve":
        cmd_serve()


if __name__ == "__main__":
    main()
