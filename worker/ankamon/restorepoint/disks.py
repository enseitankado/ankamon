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

"""Takılı diskler (Sistem ▸ Yedekler ▸ Kopya yeri ▸ «Takılı disk»; kullanıcı isteği 2026-12-30).

Diskleri ana makinedeki yardımcı (scripts/ankamon-disk-host.py) listeler ve istenince bu konteynerin MOUNTS dizinine takar. Disk yalnız iş
sürerken bağlı kalır (attached): iş bitince çözülür, USB disk o sırada sorulmadan çıkarılabilir. Yardımcı kurulu değilse ankamon-hostctl'den
kurması istenir (docker/rootfs/services/netif-ops.sh request_helper ile aynı yol).
"""

from __future__ import annotations

import contextlib
import fcntl
import json
import os
import re
import secrets
import subprocess
import time

from . import RestoreError

HOSTCTL = "/data/hostctl"
MOUNTS = "/mnt/ankamon-disk"
LOCKS = "/run/ankamon"
ID = re.compile(r"[0-9A-Za-z-]{4,64}")
WAIT = 60        # yavaş ya da uyuyan disk açılana dek (sn)
MOUNT_WAIT = 200
HEALTH_WAIT = 90
HELPER = 2       # gereken yardımcı sürümü (scripts/ankamon-yardimci-kur.sh disk-helper'a yazar); 2: disk sağlığı
UNAVAILABLE = "Takılı diskler bu sunucuda henüz kullanılamıyor. Sistem ▸ Güncelle'den Ankamon'u güncelleyip yeniden deneyin."


def _wait(path: str, seconds: float) -> bool:
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        if os.path.exists(path):
            return True
        time.sleep(0.2)
    return False


def _write(name: str, text: str) -> None:
    path = f"{HOSTCTL}/{name}"
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        f.write(text)
    os.chmod(path + ".tmp", 0o644)
    os.replace(path + ".tmp", path)


def _helper_version() -> int:
    try:
        with open(f"{HOSTCTL}/disk-helper", encoding="ascii", errors="replace") as f:
            return int(f.read().strip() or 0)
    except (OSError, ValueError):
        return 0


def ensure_helper() -> None:
    """Yardımcı yoksa ya da eskiyse ana makineye kurdurur; kuramıyorsa kullanıcıya ne yapacağını söyler. Eski sürüm varsa onunla sürülür:
    kopya gönderimi yalnız sağlık okunamıyor diye durmaz."""
    if _helper_version() >= HELPER:
        return
    try:
        with open(f"{HOSTCTL}/features", encoding="utf-8") as f:
            able = "helper" in f.read().split()
    except OSError:
        able = False
    if able and not os.path.exists(f"{HOSTCTL}/helper-request"):
        with contextlib.suppress(FileNotFoundError):
            os.remove(f"{HOSTCTL}/helper-result")
        _write("helper-request", "1\n")
        if _wait(f"{HOSTCTL}/helper-result", 40):
            os.remove(f"{HOSTCTL}/helper-result")
        else:
            with contextlib.suppress(FileNotFoundError):
                os.remove(f"{HOSTCTL}/helper-request")
    if not os.path.exists(f"{HOSTCTL}/disk-helper"):
        raise RestoreError(UNAVAILABLE)


@contextlib.contextmanager
def _lock(name: str, mode: int = fcntl.LOCK_EX):
    with open(f"{LOCKS}/{name}.lock", "w", encoding="ascii") as f:
        fcntl.flock(f, mode)
        yield f


def _ask(op: str, wait: float, **fields) -> dict:
    ensure_helper()
    with _lock("disk-istek"):   # tek istek dosyası var
        for name in ("disk-result", "disk-request"):   # yanıtı beklenmeden bırakılmış önceki istek
            with contextlib.suppress(FileNotFoundError):
                os.remove(f"{HOSTCTL}/{name}")
        ident, until = secrets.token_hex(8), time.monotonic() + wait
        _write("disk-request", json.dumps({"id": ident, "op": op, **fields}))
        while _wait(f"{HOSTCTL}/disk-result", until - time.monotonic()):
            with open(f"{HOSTCTL}/disk-result", encoding="utf-8") as f:
                reply = json.load(f)
            os.remove(f"{HOSTCTL}/disk-result")
            if reply.get("id") == ident:
                return reply
    raise RestoreError("Sunucudaki disk yardımcısı yanıt vermedi. Disk uyanıyor olabilir; biraz sonra yeniden deneyin.")


def listing() -> list[dict]:
    """[{kimlik, ad, etiket, boyut, bicim, baglanti, engel}] — engel doluysa seçilemez, nedeni yazar."""
    reply = _ask("list", WAIT)
    if not reply.get("ok"):
        raise RestoreError(str(reply.get("hata") or "Diskler okunamadı."))
    return reply["diskler"]


def health(ident: str) -> dict:
    """Diskin SMART özeti: {duzey: ok | info | warn | bad | yok, omur: kalan ömür % (SSD), ozet, sicaklik, saat, tur}. Okunamazsa duzey «yok»."""
    from ..anomaly import disk_health
    mount_point(ident)
    reply = _ask("health", HEALTH_WAIT, kimlik=ident)
    if not reply.get("ok"):
        return {"duzey": "yok", "ozet": f"Disk sağlığı okunamadı: {reply.get('hata') or 'yanıt yok'}."}
    result = disk_health.analyze("═══ disk ═══\n" + str(reply.get("metin") or ""))
    disk = result["disks"][0] if result["disks"] else {}
    if not result["readable"]:
        return {"duzey": "yok", "ozet": "Bu disk sağlık bilgisi vermiyor. USB belleklerin ve bazı USB kutuların çoğunda böyledir; arıza göstergesi değildir.", "tur": reply.get("tur")}
    return {"duzey": result["level"], "omur": disk.get("life_left"), "ozet": disk.get("summary") or "", "sicaklik": disk.get("temp"),
            "saat": disk.get("hours"), "tur": reply.get("tur")}


def title(disk: dict) -> str:
    return f"{disk['ad']} ({disk['etiket']})" if disk.get("etiket") else disk["ad"]


def mount_point(ident: str) -> str:
    if not ID.fullmatch(ident):
        raise RestoreError("Disk seçimi geçersiz.")
    return f"{MOUNTS}/{ident}"


def _umount(path: str) -> None:
    r = subprocess.run(["umount", path], capture_output=True, text=True, timeout=600)   # yazılmayı bekleyen veri yavaş diske burada iner
    if r.returncode and os.path.ismount(path):
        subprocess.run(["umount", "-l", path], capture_output=True, timeout=60)


@contextlib.contextmanager
def attached(ident: str, name: str = ""):
    """Disk blok boyunca takılı kalır. Aynı diski kullanan başka iş varsa (gönderim sürerken göz atma) son çıkan çözer."""
    path, what = mount_point(ident), f"«{name}»" if name else "Disk"
    with open(f"{LOCKS}/disk-{ident}.lock", "w", encoding="ascii") as use:
        with _lock(f"disk-{ident}-kapi"):
            alone = _try(use, fcntl.LOCK_EX)
            if alone and os.path.ismount(path):   # yarıda kesilmiş işten kalan bağ: disk bu arada çıkarılmış olabilir
                _umount(path)
            if not os.path.ismount(path):
                reply = _ask("mount", MOUNT_WAIT, kimlik=ident)
                if not reply.get("ok"):
                    text = str(reply.get("hata") or "açılamadı")
                    raise RestoreError(f"{what} takılı değil. Diski takın." if text == "takılı değil" else f"{what} kullanılamıyor: {text}.")
            if not os.path.ismount(path):
                raise RestoreError(f"{what} açılamadı.")
            fcntl.flock(use, fcntl.LOCK_SH)
        try:
            yield path
        finally:
            with _lock(f"disk-{ident}-kapi"):
                if _try(use, fcntl.LOCK_EX):
                    _umount(path)


def _try(handle, mode: int) -> bool:
    try:
        fcntl.flock(handle, mode | fcntl.LOCK_NB)
        return True
    except OSError:
        return False


def inside(root: str, folder: str) -> None:
    """Diskteki bir sembolik bağ kopyayı diskin dışına, Ankamon'un kendi dosyalarına yönlendirmesin."""
    real = os.path.realpath(f"{root}/{folder}")
    if real != root and not real.startswith(root + "/"):
        raise RestoreError("Bu klasör diskin dışını gösteriyor; başka bir klasör seçin.")


def settle(path: str) -> None:
    """Yazılanı diske indirir ve bellekteki kopyasını bırakır: ardından gelen karşılaştırma belleği değil diski okusun."""
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
        os.posix_fadvise(fd, 0, 0, os.POSIX_FADV_DONTNEED)
    finally:
        os.close(fd)
