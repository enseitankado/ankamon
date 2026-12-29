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

"""Sistem ▸ Yedekler'in geri dönüş ve uzak kopya tarafı (kullanıcı isteği 2026-12-29: disk bozulsa, sunucu değişse ya da veri
yanlışlıkla silinse son yedek noktasına ekrandan dönülebilsin).

Yedek noktasını docker/backup/backup.sh alır (yedek_noktasi.py: aynı damgalı full + grafana + files + nokta-<damga>.json). Buradakiler:
  points.py       yedek noktalarını okur ve denetler; başka yerden gelen (indirilen/yüklenen) noktalar OPENED altındadır
  lockbox.py      kurtarma parolası ve kopya yerinin bilgileri (SECRET, yalnız root)
  offsite.py      başka yerdeki kopya: rclone + crypt; gönderme, listeleme, getirme
  package.py      tek dosyalık şifreli yedek (.ankamon): hazırlama ve açma
  databases.py    yan veritabanına yükleme, etkisizleştirme, ad takası
  datadirs.py     /data dizinlerinin yan dizinden yerine konması ve geri alınması
  engine.py       «Her şey»e dönüş: adımlar, bakım kipi, kendiliğinden geri alma
  extdata.py      yalnız bir eklentinin verisine dönüş (ext/<ad>/backup.json)
  __main__.py     docker/rootfs/services/restore-ops.sh'in çağırdığı komutlar

PHP (nobody) isteği REQ_DIR'e JSON olarak bırakır, yanıt aynı adla .done dosyasına yazılır (backend Core\\RestoreOps). Uzun işin
ilerlemesi PUBLIC_FILE'dadır: nginx /restore-status adresinden oturumsuz verir, çünkü iş sürerken PHP ve veritabanı durur.
"""

from __future__ import annotations

import datetime
import fcntl
import grp
import json
import os
import re

BACKUPS = "/data/backups"
ROOT = "/data/restore"                 # dosya yedeğine girmez (docker/backup/files-exclude.conf)
INBOX = ROOT + "/gelen"                # tarayıcıdan parça parça yüklenen dosya (PHP yazar)
OPENED = ROOT + "/acilan"              # başka yerden gelip denetlenmiş noktalar: OPENED/<damga>/
WORK = ROOT + "/is"                    # süren geri dönüşün yan ve önceki dizinleri
JOURNAL = ROOT + "/gunluk.json"        # evre günlüğü: elektrik kesilirse açılışta buna bakılıp geri alınır
COPY_STATE = ROOT + "/kopya-durum.json"

REQ_DIR = "/run/ankamon/restore-ops"
STATE_DIR = "/run/ankamon/restore"
PUBLIC_FILE = STATE_DIR + "/public.json"
OVERVIEW_FILE = STATE_DIR + "/overview.json"
CANCEL_FILE = REQ_DIR + "/cancel"
DB_READY = "/run/ankamon/db-ready"
BACKUP_LOCK = "/run/ankamon/backup.lock"   # backup.sh ile ortak: yedek alınırken geri dönülmez, dönülürken yedek alınmaz
EXPORTS = "/data/.exports"
APP = "/opt/ankamon"

STAMP = re.compile(r"[0-9]{8}-[0-9]{6}")
EXT_NAME = re.compile(r"[a-z][a-z0-9_]{0,40}")


class RestoreError(Exception):
    """Kullanıcıya olduğu gibi gösterilen hata. code: arayüzün ayırt ettiği durum (ör. phrase). detail: programların ham iletisi; dosya
    adı taşıyabilir, oturumsuz okunan duruma girmez, yalnız Yedekler ekranında görünür."""

    def __init__(self, message: str, code: str = "", detail: str = ""):
        super().__init__(message)
        self.code = code
        self.detail = detail


class Cancelled(Exception):
    pass


def nobody_gid() -> int:
    try:
        return grp.getgrnam("nobody").gr_gid
    except KeyError:
        return 65534


def read_json(path: str) -> dict:
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def write_json(path: str, data: dict, mode: int = 0o600, group: int | None = None) -> None:
    """Yarım dosya kalmaz: önce .tmp, diske eşitle, sonra yeniden adlandır."""
    tmp = f"{path}.{os.getpid()}.tmp"
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
        f.flush()
        os.fsync(f.fileno())
    if group is not None:
        os.chown(tmp, 0, group)
    os.chmod(tmp, mode)
    os.replace(tmp, path)
    fsync_dir(os.path.dirname(path))


def fsync_dir(path: str) -> None:
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def prepare_dirs() -> None:
    gid = nobody_gid()
    for path, mode, owner in ((ROOT, 0o711, 0), (OPENED, 0o700, 0), (STATE_DIR, 0o755, 0), (REQ_DIR, 0o700, gid), (INBOX, 0o700, gid)):
        os.makedirs(path, exist_ok=True)
        os.chown(path, owner, owner)
        os.chmod(path, mode)


def try_lock(path: str):
    """flock alır; başkasındaysa None. Dosya nesnesi kapanınca (ya da süreç ölünce) kilit bırakılır."""
    f = open(path, "a", encoding="ascii")  # noqa: SIM115 — kilit açık kaldığı sürece tutulur
    try:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        f.close()
        return None
    return f


def stamp_text(stamp: str) -> str:
    """20261229-033000 → 29 Aralık 2026 03.30"""
    months = ("Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık")
    at = datetime.datetime.strptime(stamp, "%Y%m%d-%H%M%S")
    return f"{at.day} {months[at.month - 1]} {at.year} {at:%H:%M}"


def size_text(n: float) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return (f"{n:.1f}" if unit == "GB" else f"{n:.0f}").replace(".", ",") + " " + unit
        n /= 1024
    return ""


def container_id() -> str:
    """Bu konteyner açılışının kimliği: günlükteki farklıysa iş, elektrik kesintisi ya da yeniden başlatmayla yarıda kalmıştır."""
    try:
        with open("/proc/sys/kernel/random/boot_id", encoding="ascii") as f:
            boot = f.read().strip()
    except OSError:
        boot = ""
    return f"{boot}:{process_start(1)}"


def process_start(pid: int) -> str:
    try:
        with open(f"/proc/{pid}/stat", encoding="ascii", errors="replace") as f:
            return f.read().rsplit(")", 1)[1].split()[19]
    except (OSError, IndexError):
        return ""


def extensions() -> dict[str, dict]:
    """Kurulu eklentiler: ad → {title, tables, dirs, settings, after}. backup.json yedekten değil kurulu eklentiden okunur."""
    out = {}
    base = APP + "/ext"
    for name in sorted(os.listdir(base) if os.path.isdir(base) else []):
        info = read_json(f"{base}/{name}/extension.json")
        if not info or not EXT_NAME.fullmatch(name):
            continue
        declared = read_json(f"{base}/{name}/backup.json")
        out[name] = {
            "title": info.get("title") or name,
            "declared": bool(declared),
            "tables": [t for t in declared.get("tables", []) if re.fullmatch(r"[a-z_][a-z0-9_]*", str(t))],
            "dirs": [d for d in declared.get("dirs", []) if re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9._-]*", str(d))],
            "settings": [s for s in declared.get("settings", []) if re.fullmatch(r"[a-z][a-z0-9_.]*", str(s))],
            "after": [a for a in declared.get("after", []) if EXT_NAME.fullmatch(str(a))],
        }
    return out
