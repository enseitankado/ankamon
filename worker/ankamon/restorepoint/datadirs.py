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

"""Dosya arşivinin yan dizine açılması ve /data dizinlerinin yer değiştirmesi (kullanıcı isteği 2026-12-29).

Üstüne yazılmaz: yeni dizin WORK/yeni altında hazırlanır, canlıdaki WORK/onceki'ye taşınır, yenisi yerine konur (hepsi aynı diskte yeniden
adlandırma). Yedeğe girmeyen yollar (ISO'lar, önbellekler — files-exclude.conf) yerinde kalır: içinde böyle bir yol olan dizin bütün olarak değil
alt dizin alt dizin değişir. hostctl ASLA geri konmaz: içindeki istek dosyaları ana makinede yönetici yetkisiyle iş başlatır.
"""

from __future__ import annotations

import glob
import logging
import os
import re
import shutil
import tarfile

from . import APP, ROOT, WORK, RestoreError

log = logging.getLogger("ankamon.restorepoint")

DATA = "/data"
NEW, OLD, UNDONE = WORK + "/yeni", WORK + "/onceki", WORK + "/geri-alinan"
KEPT = ROOT + "/saklanan"   # yedeklenemeden değiştirilen eski dizinler (engine.KEEP_DAYS); değişme zamanı süreyi başlatır
# files-exclude.conf'takilere ek olarak hiç geri konmayanlar: donanıma/çalışan sisteme ait ya da ayrı yolla dönenler.
NEVER = {"hostctl", "ssh", "ssh-recovery", "postgres", "backups", "restore", "home-backups", "rsyslog", ".exports", "netif", "telegraf", "grafana"}


def excluded() -> set[str]:
    out = set(NEVER)
    for path in [APP + "/backup/files-exclude.conf", *glob.glob(APP + "/ext/*/files-exclude.conf")]:
        with open(path, encoding="utf-8") as f:
            out |= {line.split("\t")[0].strip("/ ") for line in f if "\t" in line and not line.startswith("#")}
    return out


def extract(archive: str, wanted=None, cancel=lambda: None) -> int:
    """Arşivi NEW altına açar; wanted(yol) → alınsın mı. Dizin dışına çıkan, aygıt ve borular atlanır; atlanan sayısı döner."""
    skip, skipped = excluded(), 0
    os.makedirs(NEW, 0o700, exist_ok=True)

    def keep(member: tarfile.TarInfo, dest: str):
        nonlocal skipped
        cancel()
        name = os.path.normpath(member.name)
        top = name.split("/")[0]
        if name.startswith(("/", "..")) or top in skip or any(name == s or name.startswith(s + "/") for s in skip):
            return None
        if wanted and not wanted(name):
            return None
        try:
            tarfile.data_filter(member, dest)   # dizin dışına çıkan ad/bağ, aygıt: hata verir
        except tarfile.FilterError as e:
            log.warning("arşivden atlandı: %s (%s)", name, e)
            skipped += 1
            return None
        # data_filter sahipliği atar; dosyaların sahibi (nobody, nginx…) korunmalı. setuid/setgid gelmez.
        return member.replace(mode=(member.mode or 0) & 0o1777, deep=False)

    try:
        with tarfile.open(archive, "r|gz") as tar:
            tar.extractall(NEW, filter=keep)
    except (tarfile.TarError, EOFError, OSError) as e:
        raise RestoreError("Dosya yedeği açılamadı.", detail=str(e)) from e
    return skipped


def units() -> list[str]:
    """NEW'dekilerden, bütün olarak değiştirilecek en üst yollar."""
    skip = excluded()

    def walk(rel: str) -> list[str]:
        if rel in skip:
            return []
        inner = any(s.startswith(rel + "/") for s in skip)
        path = f"{NEW}/{rel}"
        if inner and os.path.isdir(path) and not os.path.islink(path):
            return [u for child in sorted(os.listdir(path)) for u in walk(f"{rel}/{child}")]
        return [rel]

    tops = sorted(os.listdir(NEW)) if os.path.isdir(NEW) else []
    # Eklenti dizinleri tek tek değişir: yedekte olmayan (sonradan kurulan) eklentinin dizinine dokunulmaz.
    return [u for top in tops for u in ([x for e in sorted(os.listdir(f"{NEW}/ext")) for x in walk(f"ext/{e}")] if top == "ext" else walk(top))]


def swap_in(paths: list[str]) -> None:
    for rel in paths:
        live, new = f"{DATA}/{rel}", f"{NEW}/{rel}"
        if os.path.lexists(live):
            _move(live, f"{OLD}/{rel}")
        _parents(rel)
        _move(new, live)
    os.sync()


def swap_back(paths: list[str]) -> None:
    """Yinelenebilir: hangi dosyanın nerede olduğuna bakar. NEW'de duran yol hiç yerine konmamıştır. İş dizini silinmişse geri alınacak bir
    şey de kalmamıştır: canlıdakiler yerinden oynatılmaz."""
    if not os.path.isdir(NEW):
        if paths:
            log.error("önceki dosyalar bulunamadı; dosyalara dokunulmadı")
        return
    for rel in reversed(paths):
        live, new, old = f"{DATA}/{rel}", f"{NEW}/{rel}", f"{OLD}/{rel}"
        if os.path.lexists(f"{UNDONE}/{rel}") and not os.path.lexists(old):
            continue   # önceki (yarıda kesilmiş) geri almada tamamlanmış
        if not os.path.lexists(new) and os.path.lexists(live):
            _move(live, f"{UNDONE}/{rel}")
        if os.path.lexists(old):
            _move(old, live)
    os.sync()


def _parents(rel: str) -> None:
    """Canlıda olmayan üst dizinler arşivdeki sahiplik ve izinle açılır (yeni sunucuda ext/<ad> henüz yok)."""
    parts = rel.split("/")[:-1]
    for i in range(1, len(parts) + 1):
        up = "/".join(parts[:i])
        if not os.path.isdir(f"{DATA}/{up}"):
            st = os.stat(f"{NEW}/{up}")
            os.mkdir(f"{DATA}/{up}", 0o700)
            os.chown(f"{DATA}/{up}", st.st_uid, st.st_gid)
            os.chmod(f"{DATA}/{up}", st.st_mode & 0o1777)


def _move(src: str, dst: str) -> None:
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    os.rename(src, dst)


def clean() -> None:
    shutil.rmtree(WORK, ignore_errors=True)


def keep_old() -> None:
    if os.path.isdir(OLD):
        shutil.rmtree(KEPT, ignore_errors=True)
        os.rename(OLD, KEPT)
    os.makedirs(KEPT, 0o700, exist_ok=True)
    os.utime(KEPT)


def kept_since() -> float | None:
    return os.path.getmtime(KEPT) if os.path.isdir(KEPT) else None


def drop_kept() -> None:
    shutil.rmtree(KEPT, ignore_errors=True)


def tree_size(path: str) -> int:
    total = 0
    for base, _, files in os.walk(path):
        for name in files:
            try:
                total += os.lstat(os.path.join(base, name)).st_size
            except OSError:
                pass
    return total


def ext_wanted(name: str, dirs: list[str]):
    """Tek eklenti dönüşü: yalnız ext/<ad>/<bildirilen dizin>."""
    allowed = [f"ext/{name}/{d}" for d in dirs]
    return lambda path: any(path == a or path.startswith(a + "/") for a in allowed) and re.match(r"ext/[a-z]", path) is not None
