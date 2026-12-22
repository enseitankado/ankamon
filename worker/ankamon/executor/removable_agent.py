#!/usr/bin/python3
# SPDX-FileCopyrightText: 2026 Özgür Koca
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Ankamon — taşınabilir disk yedekleme servisi (Linux istemci tarafı; kullanıcı isteği 2026-12-22).

Bu dosya sunucuda çalışmaz: «Yedekle/Geri al ▸ Taşınabilir Disk» sekmesi onu istemciye kurar (bkz. executor/removable_backup.py)
ve systemd servisi «ankamon-tasinabilir» olarak çalıştırır. Yalnız python3'ün standart kitaplığını kullanır.

Komutlar:
  run                 servis döngüsü: takılan taşınabilir diskleri (USB/çıkarılabilir) bulur, ölçütlere uyan dosyaları 7-Zip arşivine
                      alır (önce yerel geçici dizinde: /tmp ya da /var/tmp), arşivi hedefe yükler, yerel kopyayı siler.
  test                hedefe bağlantı ve yazma testi (küçük bir dosya yazılır, okunur, silinir).
  status              durum JSON'u (son kayıtlar, alınmış yedekler).
  purge [--yedekler]  hedefte bu cihazın aldığı yedekleri siler (--yedekler) — kaldırma adımı (servis önce durdurulur).

Aynı disk için bir dönemde (saat/gün/hafta/ay — ayar «period») en çok bir yedek alınır; başarısız deneme RETRY sn sonra yinelenir.
Disk kimliği dosya sisteminin UUID'si (FAT/exFAT/NTFS'te birim seri numarası — Windows'taki ajanla aynı kimlik).
Arşiv adı: <cihaz>_<disk etiketi>_<disk kimliği>_<YYYY-AA-GG_SS-DD>.7z; hedefte <yol>/<cihaz adı>/ altına yazılır.
"""

import datetime
import fcntl
import fnmatch
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from urllib.parse import quote

VERSION = "1"
BASE = "/usr/local/lib/ankamon-tasinabilir"     # ajan + 7zz
ETC = "/etc/ankamon-tasinabilir"                # config.json (0600), SSH anahtarı
STATE = "/var/lib/ankamon-tasinabilir"          # state.json, manifest.jsonl, log.jsonl, known_hosts
MNT = "/run/ankamon-tasinabilir"                # bağlı olmayan diskin salt okunur bağlandığı yer
SEVENZIP = os.path.join(BASE, "7zz")
KEY = os.path.join(ETC, "id_ed25519")
POLL = 5
RETRY = 900
LOG_KEEP = 400
FS_OK = {"vfat", "exfat", "ntfs", "ntfs3", "ext2", "ext3", "ext4", "btrfs", "xfs", "hfsplus", "iso9660", "udf", "f2fs"}
SYSTEM_MOUNTS = ("/", "/boot", "/boot/firmware", "/boot/efi", "/usr", "/var", "/home", "[SWAP]")


# ── yardımcılar ────────────────────────────────────────────────────────────────────────────────────────────────────────────

def load_config() -> dict:
    # ANKAMON_RB_CONFIG: sınama/kurulum öncesi denetim kurulu servisin ayarına dokunmadan ayrı dosyayla yapılır.
    with open(os.environ.get("ANKAMON_RB_CONFIG") or os.path.join(ETC, "config.json"), encoding="utf-8") as f:
        return json.load(f)


def log(level: str, msg: str, **extra) -> None:
    os.makedirs(STATE, mode=0o700, exist_ok=True)
    path = os.path.join(STATE, "log.jsonl")
    entry = dict({"t": int(time.time()), "level": level, "msg": msg}, **extra)
    try:
        with open(path, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
        with open(path, encoding="utf-8") as f:
            lines = f.readlines()
        if len(lines) > LOG_KEEP * 2:
            with open(path, "w", encoding="utf-8") as f:
                f.writelines(lines[-LOG_KEEP:])
    except OSError:
        pass
    print(f"[{level}] {msg}", flush=True)


def read_state() -> dict:
    try:
        with open(os.path.join(STATE, "state.json"), encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def write_state(state: dict) -> None:
    os.makedirs(STATE, mode=0o700, exist_ok=True)
    tmp = os.path.join(STATE, "state.json.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False)
    os.replace(tmp, os.path.join(STATE, "state.json"))


def manifest() -> list:
    out = []
    try:
        with open(os.path.join(STATE, "manifest.jsonl"), encoding="utf-8") as f:
            for line in f:
                try:
                    out.append(json.loads(line))
                except ValueError:
                    pass
    except OSError:
        pass
    return out


def add_manifest(entry: dict) -> None:
    os.makedirs(STATE, mode=0o700, exist_ok=True)
    with open(os.path.join(STATE, "manifest.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")


def safe(text: str, limit: int = 40) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "-", text or "").strip("-.")[:limit] or "disk"


def host_name() -> str:
    return safe(socket.gethostname().split(".")[0], 60) or "cihaz"


def period_key(period: str, t: float) -> str:
    d = datetime.datetime.fromtimestamp(t)
    if period == "hour":
        return d.strftime("%Y%m%d%H")
    if period == "week":
        y, w, _ = d.isocalendar()
        return f"{y}W{w:02d}"
    if period == "month":
        return d.strftime("%Y%m")
    return d.strftime("%Y%m%d")


def size_text(n: float) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024:
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024
    return f"{n:.1f} TB"


def run(cmd, timeout=None, **kw) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, **kw)


# ── disk bulma ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

def _truthy(v) -> bool:
    return v is True or str(v).strip() in ("1", "true")


def removable_volumes(cfg: dict) -> list:
    """Takılı taşınabilir disklerin dosya sistemi bölümleri: [{id, label, path, fstype, size, mountpoint, disk_size, model}]."""
    try:
        out = run(["lsblk", "-J", "-b", "-o",
                   "NAME,PATH,RM,HOTPLUG,TRAN,TYPE,FSTYPE,LABEL,UUID,SERIAL,SIZE,MOUNTPOINT,MODEL"], timeout=20).stdout
        tree = json.loads(out).get("blockdevices") or []
    except (OSError, ValueError, subprocess.SubprocessError):
        return []
    extra = set(cfg.get("test_devices") or [])     # yalnız sınama: çıkarılabilir sayılacak ek aygıtlar (ör. /dev/loop5)
    vols = []

    def walk(node, out):
        out.append(node)
        for c in node.get("children") or []:
            walk(c, out)

    for disk in tree:
        nodes = []
        walk(disk, nodes)
        if disk.get("path") not in extra:
            if disk.get("type") != "disk":
                continue
            if not (_truthy(disk.get("rm")) or _truthy(disk.get("hotplug")) or (disk.get("tran") or "") == "usb"):
                continue
        # Sistem diski (kök, önyükleme, takas) asla yedeklenmez.
        if any((n.get("mountpoint") or "") in SYSTEM_MOUNTS for n in nodes):
            continue
        for n in nodes:
            fstype = (n.get("fstype") or "").lower()
            if fstype not in FS_OK:
                continue
            uuid = n.get("uuid") or ""
            vid = re.sub(r"[^0-9A-Za-z]", "", uuid).upper() or safe((disk.get("serial") or "") + "-" + n.get("name", ""), 40)
            vols.append({"id": vid, "label": n.get("label") or "", "path": n.get("path"), "fstype": fstype,
                         "size": int(n.get("size") or 0), "disk_size": int(disk.get("size") or 0),
                         "mountpoint": n.get("mountpoint") or "", "model": (disk.get("model") or "").strip()})
    return vols


def matches_disk(cfg: dict, vol: dict) -> bool:
    crit = cfg.get("criteria") or {}
    labels = [x.strip().lower() for x in re.split(r"[,;]", crit.get("labels") or "") if x.strip()]
    if labels and not any(x in (vol["label"] or "").lower() for x in labels):
        return False
    max_gb = float(crit.get("max_disk_gb") or 0)
    if max_gb > 0 and vol["disk_size"] > max_gb * 1024 ** 3:
        return False
    return True


# ── dosya seçimi ───────────────────────────────────────────────────────────────────────────────────────────────────────────

def patterns(text: str) -> list:
    """«*.docx *.pdf; Masaüstü» → kalıplar (boşluk, virgül, noktalı virgül ya da satır sonu ile ayrılır)."""
    return [p.strip() for p in re.split(r"[;,\n]+|\s+", text or "") if p.strip()]


def select_files(root: str, cfg: dict) -> tuple:
    """Ölçütlere uyan dosyalar (köke göre göreli yol) ve toplam boyut."""
    crit = cfg.get("criteria") or {}
    inc = [p.lower() for p in patterns(crit.get("include") or "")]
    exc = [p.lower() for p in patterns(crit.get("exclude") or "")]
    max_bytes = float(crit.get("max_file_mb") or 0) * 1024 * 1024
    files, total = [], 0

    def excluded(name, rel):
        n, r = name.lower(), rel.lower()
        return any(fnmatch.fnmatchcase(n, p) or fnmatch.fnmatchcase(r, p) for p in exc)

    for dirpath, dirnames, filenames in os.walk(root, onerror=lambda e: None):
        reldir = os.path.relpath(dirpath, root)
        reldir = "" if reldir == "." else reldir
        dirnames[:] = [d for d in dirnames
                       if not excluded(d, os.path.join(reldir, d)) and not os.path.islink(os.path.join(dirpath, d))]
        for name in filenames:
            rel = os.path.join(reldir, name)
            full = os.path.join(dirpath, name)
            if excluded(name, rel) or os.path.islink(full) or "\n" in rel:
                continue
            if inc and not any(fnmatch.fnmatchcase(name.lower(), p) for p in inc):
                continue
            try:
                size = os.path.getsize(full)
            except OSError:
                continue
            if max_bytes and size > max_bytes:
                continue
            files.append(rel)
            total += size
    return files, total


def work_dir(need: int) -> str:
    """Arşivin önce oluşturulduğu yerel geçici dizin: /tmp, yetmezse /var/tmp (kullanıcı isteği: önce yerel diskte)."""
    for base in ("/tmp", "/var/tmp"):
        try:
            st = os.statvfs(base)
        except OSError:
            continue
        if st.f_bavail * st.f_frsize >= need * 1.05 + 64 * 1024 * 1024:
            return tempfile.mkdtemp(prefix="ankamon-tasinabilir.", dir=base)
    raise RuntimeError(f"Geçici alan yetersiz: /tmp ve /var/tmp'de {size_text(need)} boş yer yok.")


def make_archive(cfg: dict, root: str, files: list, dest: str) -> None:
    arc = cfg.get("archive") or {}
    lst = dest + ".list"
    with open(lst, "w", encoding="utf-8") as f:
        f.write("\n".join(files) + "\n")
    exe = next((x for x in (SEVENZIP if os.access(SEVENZIP, os.X_OK) else None, shutil.which("7zz"), shutil.which("7z"),
                            shutil.which("7za")) if x), "7z")
    cmd = [exe, "a", "-t7z", f"-mx={int(arc.get('level') or 5)}", "-scsUTF-8",
           "-spd", "-y", "-bso0", "-bsp0", "-bse1"]
    password = arc.get("password") or ""
    if password:
        cmd += ["-p", "-mhe=on" if arc.get("hide_names") else "-mhe=off"]   # parola standart girdiden (süreç listesine düşmez)
    cmd += [dest, "@" + lst]
    proc = subprocess.run(["nice", "-n", "19", "ionice", "-c3"] + cmd, cwd=root, input=(password + "\n") if password else "",
                          capture_output=True, text=True)
    os.unlink(lst)
    # 7-Zip: 0 tamam, 1 uyarı (okunamayan dosya — arşiv geçerli), 2+ hata.
    if proc.returncode not in (0, 1) or not os.path.exists(dest):
        raise RuntimeError("Arşiv oluşturulamadı: " + (proc.stdout + proc.stderr).strip()[-400:])
    if proc.returncode == 1:
        log("info", "Bazı dosyalar okunamadı, arşive alınmadı: " + (proc.stdout + proc.stderr).strip()[-300:])


# ── hedef (yerel / SSH / Samba / FTP) ──────────────────────────────────────────────────────────────────────────────────────

def _join(*parts) -> str:
    return "/".join(p.strip("/\\") for p in parts if p and p.strip("/\\"))


def _sftp_path(path: str) -> str:
    """Windows hedef yolu (D:\\Yedek) SFTP'de /D:/Yedek olarak yazılır."""
    p = (path or "").replace("\\", "/")
    if re.match(r"^[A-Za-z]:", p):
        p = "/" + p
    return p.rstrip("/") or "/"


class Target:
    def __init__(self, cfg: dict):
        self.t = cfg.get("target") or {}
        self.kind = self.t.get("kind") or "local"
        self.host = host_name()

    def describe(self) -> str:
        t = self.t
        if self.kind == "local":
            return t.get("path") or ""
        if self.kind == "ssh":
            return f"sftp://{t.get('user')}@{t.get('host')}:{t.get('port') or 22}{_sftp_path(t.get('path'))}"
        if self.kind == "smb":
            return f"//{t.get('host')}/{t.get('share')}/{_join(t.get('path') or '')}"
        return f"ftp://{t.get('host')}:{t.get('port') or 21}/{_join(t.get('path') or '')}"

    # Hedefteki dizin: <yol>/<cihaz adı>
    def upload(self, local: str, name: str) -> str:
        return getattr(self, "_up_" + self.kind)(local, name)

    def delete(self, remote: str, rmdir: bool = True) -> None:
        """rmdir: boşalan <cihaz> dizini de silinir. SSH hedefinde sınamada silinmez: dizini hedef hazırlığı açar ve yedek hesabına
        yazma izni orada verilir (yeniden açılırsa üst dizinde izin gerekir)."""
        getattr(self, "_del_" + self.kind)(remote)
        if rmdir and not (self.kind == "ssh" and getattr(self, "_testing", False)):
            getattr(self, "_rmdir_" + self.kind)(remote)

    # yerel
    def _up_local(self, local, name):
        d = os.path.join(self.t.get("path") or "/", self.host)
        os.makedirs(d, exist_ok=True)
        dest = os.path.join(d, name)
        shutil.copyfile(local, dest + ".part")
        os.replace(dest + ".part", dest)
        return dest

    def _del_local(self, remote):
        if os.path.exists(remote):
            os.unlink(remote)

    def _rmdir_local(self, remote):
        try:
            os.rmdir(os.path.dirname(remote))
        except OSError:
            pass

    # SSH (SFTP, anahtarla)
    def _sftp(self, batch: str, timeout=None):
        t = self.t
        os.makedirs(STATE, mode=0o700, exist_ok=True)
        with tempfile.NamedTemporaryFile("w", delete=False, dir=STATE, suffix=".sftp") as f:
            f.write(batch)
            bpath = f.name
        try:
            return run(["sftp", "-q", "-b", bpath, "-i", KEY, "-P", str(t.get("port") or 22),
                        "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "StrictHostKeyChecking=accept-new",
                        "-o", "UserKnownHostsFile=" + os.path.join(STATE, "known_hosts"), "-o", "ConnectTimeout=15",
                        "-o", "ServerAliveInterval=20", f"{t.get('user')}@{t.get('host')}"], timeout=timeout)
        finally:
            os.unlink(bpath)

    def _sftp_dirs(self):
        base = _sftp_path(self.t.get("path"))
        parts, acc, cmds = [p for p in base.split("/") if p], "", []
        for p in parts:
            acc += "/" + p
            if not re.match(r"^/[A-Za-z]:$", acc):
                cmds.append(f'-mkdir "{acc}"')
        full = base.rstrip("/") + "/" + self.host
        cmds.append(f'-mkdir "{full}"')
        return full, cmds

    def _up_ssh(self, local, name):
        full, cmds = self._sftp_dirs()
        remote = f"{full}/{name}"
        batch = "\n".join(cmds + [f'put "{local}" "{remote}.part"', f'-rm "{remote}"', f'rename "{remote}.part" "{remote}"']) + "\n"
        r = self._sftp(batch)
        if r.returncode != 0:
            raise RuntimeError("SFTP yüklemesi başarısız: " + (r.stderr or r.stdout).strip()[-400:])
        return remote

    def _del_ssh(self, remote):
        r = self._sftp(f'rm "{remote}"\n', timeout=120)
        if r.returncode != 0 and "No such file" not in (r.stderr + r.stdout):
            raise RuntimeError((r.stderr or r.stdout).strip()[-300:])

    def _rmdir_ssh(self, remote):
        self._sftp(f'-rmdir "{remote.rsplit("/", 1)[0]}"\n', timeout=60)

    # Samba (smbclient; parola komut satırına değil 0600 kimlik dosyasına)
    def _smb(self, commands: str, timeout=None):
        t = self.t
        os.makedirs(STATE, mode=0o700, exist_ok=True)
        fd, auth = tempfile.mkstemp(dir=STATE, suffix=".smb")
        with os.fdopen(fd, "w") as f:
            f.write(f"username = {t.get('user') or 'guest'}\npassword = {t.get('password') or ''}\n")
            if t.get("domain"):
                f.write(f"domain = {t.get('domain')}\n")
        try:
            return run(["smbclient", f"//{t.get('host')}/{t.get('share')}", "-A", auth, "-t", "60", "-c", commands],
                       timeout=timeout)
        finally:
            os.unlink(auth)

    def _smb_dir(self):
        parts = [p for p in re.split(r"[\\/]+", self.t.get("path") or "") if p] + [self.host]
        return "\\".join(parts), ["\\".join(parts[:i + 1]) for i in range(len(parts))]

    @staticmethod
    def _smb_errors(r, ignore=()) -> list:
        text = r.stdout + r.stderr
        return [ln for ln in text.splitlines()
                if "NT_STATUS_" in ln and not any(x in ln for x in ("OBJECT_NAME_COLLISION",) + tuple(ignore))]

    def _up_smb(self, local, name):
        d, dirs = self._smb_dir()
        for x in dirs:
            r = self._smb(f'mkdir "{x}"', timeout=60)
            err = self._smb_errors(r)
            if err and any(s in " ".join(err) for s in ("LOGON_FAILURE", "BAD_NETWORK_NAME", "CONNECTION", "HOST_UNREACHABLE",
                                                         "IO_TIMEOUT", "ACCESS_DENIED")):
                raise RuntimeError("Samba bağlantısı başarısız: " + " ".join(err)[-300:])
        r = self._smb(f'cd "{d}"; put "{local}" "{name}.part"')
        err = self._smb_errors(r)
        if err or r.returncode != 0:
            raise RuntimeError("Samba yüklemesi başarısız: " + ("\n".join(err) or (r.stdout + r.stderr)).strip()[-400:])
        self._smb(f'cd "{d}"; del "{name}"', timeout=60)
        r = self._smb(f'cd "{d}"; rename "{name}.part" "{name}"', timeout=60)
        err = self._smb_errors(r)
        if err:
            raise RuntimeError("Samba'da ad verilemedi: " + "\n".join(err)[-300:])
        return d + "\\" + name

    def _del_smb(self, remote):
        d, _, name = remote.rpartition("\\")
        r = self._smb(f'cd "{d}"; del "{name}"', timeout=120)
        err = self._smb_errors(r, ignore=("NO_SUCH_FILE", "OBJECT_NAME_NOT_FOUND", "OBJECT_PATH_NOT_FOUND"))
        if err:
            raise RuntimeError("\n".join(err)[-300:])

    def _rmdir_smb(self, remote):
        self._smb(f'rmdir "{remote.rpartition(chr(92))[0]}"', timeout=60)

    # FTP (curl; parola komut satırına değil 0600 netrc dosyasına)
    def _curl(self, args, timeout=None):
        t = self.t
        os.makedirs(STATE, mode=0o700, exist_ok=True)
        fd, netrc = tempfile.mkstemp(dir=STATE, suffix=".netrc")
        with os.fdopen(fd, "w") as f:
            f.write(f"machine {t.get('host')} login {t.get('user') or 'anonymous'} password {t.get('password') or 'anonymous'}\n")
        try:
            extra = ["--ssl-reqd"] if t.get("tls") else []
            return run(["curl", "-sS", "--netrc-file", netrc, "--connect-timeout", "15"] + extra + args, timeout=timeout)
        finally:
            os.unlink(netrc)

    def _ftp_url(self, path=""):
        t = self.t
        d = _join(t.get("path") or "", self.host)
        return f"ftp://{t.get('host')}:{t.get('port') or 21}/{quote(d)}/" + quote(path)

    def _up_ftp(self, local, name):
        r = self._curl(["--ftp-create-dirs", "-T", local, self._ftp_url(name + ".part"),
                        "-Q", f"-RNFR {name}.part", "-Q", f"-RNTO {name}"])
        if r.returncode != 0:
            raise RuntimeError("FTP yüklemesi başarısız: " + r.stderr.strip()[-400:])
        return "/" + _join(self.t.get("path") or "", self.host, name)

    def _rmdir_ftp(self, remote):
        d = remote.rsplit("/", 1)[0].strip("/")
        # Göreli yol: oturumun başlangıç dizinine göre (FTP sunucusunun «/»su kök dizin olabilir).
        self._curl(["-l", f"ftp://{self.t.get('host')}:{self.t.get('port') or 21}/", "-Q", f"-RMD {d}"], timeout=60)

    def _del_ftp(self, remote):
        name = remote.rsplit("/", 1)[-1]
        r = self._curl(["-l", self._ftp_url(), "-Q", f"-DELE {name}"], timeout=120)
        if r.returncode != 0 and "550" not in r.stderr:
            raise RuntimeError(r.stderr.strip()[-300:])


# ── yedekleme ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

def mount_volume(vol: dict) -> tuple:
    """(kök dizin, bizim bağladık mı). Bağlı değilse salt okunur bağlanır."""
    if vol["mountpoint"]:
        return vol["mountpoint"], False
    point = os.path.join(MNT, "mnt", vol["id"])
    os.makedirs(point, exist_ok=True)
    # FAT'ta çekirdeğin varsayılan karakter kümesi UTF-8 olmayabilir: Türkçe adlar bozulmasın (masaüstünün kendi bağlaması da utf8).
    opts = "ro,nosuid,nodev,noexec" + (",utf8" if vol["fstype"] == "vfat" else "")
    r = run(["mount", "-o", opts, vol["path"], point], timeout=60)
    if r.returncode != 0:
        raise RuntimeError("Disk bağlanamadı: " + (r.stderr or r.stdout).strip()[-300:])
    return point, True


def unmount(point: str) -> None:
    run(["umount", point], timeout=60)
    try:
        os.rmdir(point)
    except OSError:
        pass


def backup_volume(cfg: dict, vol: dict) -> dict:
    target = Target(cfg)
    label = vol["label"] or vol["model"] or "DISK"
    root, mounted = mount_volume(vol)
    tmp = None
    try:
        files, total = select_files(root, cfg)
        if not files:
            log("info", f"«{label}» ({vol['id']}): ölçütlere uyan dosya yok, yedek alınmadı.", disk=vol["id"])
            return {"empty": True}
        log("info", f"«{label}» ({vol['id']}) yedekleniyor: {len(files)} dosya, {size_text(total)}.", disk=vol["id"])
        tmp = work_dir(total)
        stamp = datetime.datetime.now().strftime("%Y-%m-%d_%H-%M")
        name = f"{host_name()}_{safe(label)}_{vol['id']}_{stamp}.7z"
        local = os.path.join(tmp, name)
        make_archive(cfg, root, files, local)
        size = os.path.getsize(local)
        remote = target.upload(local, name)
        # Hedef de kaydedilir: ayar sonradan değişse de bu yedek yüklendiği yerden silinebilsin (kaldırmada «yedekleri de sil»).
        entry = {"t": int(time.time()), "disk": vol["id"], "label": label, "file": name, "remote": remote, "size": size,
                 "files": len(files), "kind": target.kind, "target": target.t}
        add_manifest(entry)
        log("ok", f"«{label}» yedeklendi: {name} ({size_text(size)}) → {target.describe()}", disk=vol["id"])
        return entry
    finally:
        if tmp:
            shutil.rmtree(tmp, ignore_errors=True)
        if mounted:
            unmount(root)


def loop() -> None:
    os.makedirs(STATE, mode=0o700, exist_ok=True)
    lock = open(os.path.join(STATE, "run.lock"), "w")
    fcntl.flock(lock, fcntl.LOCK_EX)
    cfg = load_config()
    log("info", f"Servis başladı (sürüm {VERSION}); hedef: {Target(cfg).describe()}.")
    # Ayar değişince servis yeniden başlar: önceki başarısız denemenin bekleme süresi (RETRY) yeni ayarı bekletmesin.
    state = read_state()
    for d in (state.get("disks") or {}).values():
        d.pop("failed", None)
        d.pop("last_try", None)
    write_state(state)
    present_before = set()
    while True:
        try:
            cfg = load_config()
            period = cfg.get("period") or "day"
            vols = [v for v in removable_volumes(cfg) if matches_disk(cfg, v)]
            for v in vols:
                if v["id"] not in present_before:
                    log("info", f"Taşınabilir disk takıldı: «{v['label'] or v['model'] or v['path']}» ({v['id']}, {v['fstype']}, "
                                f"{size_text(v['size'])}).", disk=v["id"])
            present_before = {v["id"] for v in vols}
            state = read_state()
            disks = state.setdefault("disks", {})
            for v in vols:
                now = time.time()
                key = period_key(period, now)
                d = disks.setdefault(v["id"], {})
                if d.get("done") == key or (d.get("failed") and now - d.get("last_try", 0) < RETRY):
                    continue
                d.update({"label": v["label"], "last_try": int(now)})
                write_state(state)
                try:
                    res = backup_volume(cfg, v)
                    d.update({"done": key, "failed": False, "last_ok": int(time.time()), "error": ""})
                    if not res.get("empty"):
                        d["last_file"] = res.get("file")
                except Exception as e:  # noqa: BLE001 — bir diskin hatası servisi düşürmesin
                    d.update({"failed": True, "error": str(e)[:400]})
                    log("err", f"«{v['label'] or v['id']}» yedeklenemedi: {e}", disk=v["id"])
                write_state(state)
        except Exception as e:  # noqa: BLE001
            log("err", f"Döngü hatası: {e}")
            time.sleep(30)
        time.sleep(POLL)


# ── test / durum / temizlik ────────────────────────────────────────────────────────────────────────────────────────────────

def test() -> int:
    cfg = load_config()
    target = Target(cfg)
    target._testing = True
    print(f"Hedef: {target.describe()}")
    tmp = tempfile.mkdtemp(prefix="ankamon-tasinabilir-test.")
    name = f"ankamon-yazma-testi-{int(time.time())}.txt"
    local = os.path.join(tmp, name)
    with open(local, "w") as f:
        f.write("Ankamon taşınabilir disk yedekleme — bağlantı ve yazma testi. Bu dosya kendiliğinden silinir.\n")
    try:
        remote = target.upload(local, name)
        print(f"Yazıldı: {remote}")
        target.delete(remote)
        print("Silindi: test dosyası hedeften kaldırıldı.")
        print("BAŞARILI: bağlantı ve yazma testi geçti.")
        return 0
    except Exception as e:  # noqa: BLE001
        print(f"BAŞARISIZ: {e}")
        return 1
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def status() -> int:
    out = {"version": VERSION, "installed": os.path.exists(os.path.join(ETC, "config.json"))}
    r = run(["systemctl", "is-active", "ankamon-tasinabilir"], timeout=20)
    out["active"] = r.stdout.strip()
    try:
        cfg = load_config()
        out["target"] = Target(cfg).describe()
        out["period"] = cfg.get("period")
        out["volumes"] = [{k: v[k] for k in ("id", "label", "fstype", "size")} for v in removable_volumes(cfg)]
    except (OSError, ValueError):
        pass
    out["state"] = read_state().get("disks") or {}
    m = manifest()
    out["backups"] = [{k: v for k, v in x.items() if k != "target"} for x in m[-20:]]   # parolalar dışarı çıkmaz
    out["backup_count"] = len(m)
    out["backup_bytes"] = sum(int(x.get("size") or 0) for x in m)
    try:
        with open(os.path.join(STATE, "log.jsonl"), encoding="utf-8") as f:
            out["log"] = [json.loads(x) for x in f.readlines()[-30:]]
    except (OSError, ValueError):
        out["log"] = []
    print(json.dumps(out, ensure_ascii=False))
    return 0


def purge(delete_backups: bool) -> int:
    rc = 0
    if delete_backups:
        try:
            target = Target(load_config())
        except (OSError, ValueError) as e:
            print(f"Ayar okunamadı, yedekler silinemedi: {e}")
            return 1
        m = manifest()
        ok = 0
        for e in m:
            try:
                (Target({"target": e["target"]}) if e.get("target") else target).delete(e["remote"])
                ok += 1
                print(f"Silindi: {e['remote']}")
            except Exception as ex:  # noqa: BLE001
                rc = 1
                print(f"Silinemedi: {e.get('remote')} — {ex}")
        print(f"Alınmış {len(m)} yedekten {ok} tanesi hedeften silindi.")
    return rc


def main(argv) -> int:
    cmd = argv[1] if len(argv) > 1 else "run"
    if cmd == "run":
        loop()
        return 0
    if cmd == "test":
        return test()
    if cmd == "status":
        return status()
    if cmd == "purge":
        return purge("--yedekler" in argv)
    if cmd == "host":
        print(host_name())
        return 0
    print("Kullanım: agent.py run|test|status|purge [--yedekler]")
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
