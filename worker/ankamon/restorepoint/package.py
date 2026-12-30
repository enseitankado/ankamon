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

"""Tek dosyalık şifreli yedek: «İndir»in verdiği ve «Yedek dosyasından dön»ün aldığı .ankamon dosyası (kullanıcı isteği 2026-12-29).

İçi: bir yedek noktasının dosyaları + giriş anahtarının güncel kurtarma kopyası, tek tar; dışı rclone crypt (kurtarma parolası). Yedekte
parola özetleri ve cihaz parolaları bulunduğundan Ankamon'un dışına şifresiz yedek çıkmaz. Şifresiz arşiv de alınmaz.

Açılan dosyanın adları, sayısı ve boyutu sınırlıdır; hiçbir parça bildirimdeki sha256 ile denetlenmeden kullanılmaz (crypt kesik dosyayı yakalamaz).
"""

from __future__ import annotations

import os
import re
import secrets
import shutil
import subprocess
import tarfile
import time

from ..executor import ssh_key_jobs
from . import BACKUPS, EXPORTS, INBOX, OPENED, STAMP, RestoreError, lockbox, offsite, points, read_json, size_text, write_json

DAMAGED = "Dosya eksik ya da bozuk. Yeniden indirip deneyin."
UPLOAD_ID = re.compile(r"[0-9a-f]{32}")
DISK_FILE = re.compile(r"(?:config|full|grafana)-{0}\.dump|files-{0}\.tar\.gz|pre-update-{0}-[A-Za-z0-9-]+\.dump".format(STAMP.pattern))


def build(source: str, stamp: str) -> str:
    """Noktanın indirme dosyasını hazırlar; EXPORTS içindeki adı döner."""
    point = points.Point(source, stamp)
    point.verify()
    files = [(f"{point.dir}/nokta-{stamp}.json", f"nokta-{stamp}.json")]
    files += [(f"{point.dir}/{d['ad']}", d["ad"]) for d in point.manifest["dosyalar"]]
    key = point.key_copy() or (ssh_key_jobs.RECOVERY if source == "yerel" else None)
    if key and os.path.exists(key):
        files.append((key, f"{points.KEY_PART}-{stamp}.enc"))
    return _encrypt(files, f"ankamon-yedek-{stamp}.ankamon")


def build_files(names: list[str]) -> str:
    """Disk kullanımı ▸ Yedekler ▸ İndir: seçilen dosyalar, aynı kilitle."""
    chosen = [n for n in names if DISK_FILE.fullmatch(n) and os.path.isfile(f"{BACKUPS}/{n}")]
    if not chosen:
        raise RestoreError("İndirilecek yedek dosyası bulunamadı.")
    stamps = {STAMP.search(n).group(0) for n in chosen}
    if len(stamps) == 1:   # tek noktanın parçaları: bildirimi de girsin, dosya «Yedek dosyasından dön» ile açılabilsin
        stamp = stamps.pop()
        if os.path.isfile(f"{BACKUPS}/nokta-{stamp}.json") and any(n.startswith("full-") for n in chosen):
            return build("yerel", stamp)
    return _encrypt([(f"{BACKUPS}/{n}", n) for n in chosen], f"ankamon-yedek-dosyalari-{time.strftime('%Y%m%d-%H%M%S')}.ankamon")


def _encrypt(files: list[tuple[str, str]], name: str) -> str:
    phrase = lockbox.phrase()
    if not phrase:
        raise RestoreError("Yedek, kurtarma parolasıyla kilitlenmeden indirilemez. Önce kurtarma parolası belirleyin.", "phrase")
    size = sum(os.path.getsize(p) for p, _ in files)
    if shutil.disk_usage(EXPORTS).free < size * 1.1:
        raise RestoreError(f"Diskte yer kalmadı: {size_text(size * 1.1)} gerekiyor.")
    out = f"{time.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(4)}-{name}"
    p = subprocess.Popen(["rclone", "rcat", f"kopya:{out}", "--buffer-size", "0"], stdin=subprocess.PIPE, stderr=subprocess.PIPE,
                         env=offsite.crypt_env(EXPORTS, phrase, plain_suffix=True))
    try:
        with tarfile.open(fileobj=p.stdin, mode="w|", bufsize=1 << 20) as tar:
            for path, member in files:
                info = tarfile.TarInfo(member)
                info.size, info.mode, info.mtime = os.path.getsize(path), 0o600, int(os.path.getmtime(path))
                with open(path, "rb") as f:
                    tar.addfile(info, f)
        p.stdin.close()
    except (BrokenPipeError, OSError):
        p.kill()
    error = p.stderr.read().decode("utf-8", "replace")
    if p.wait():
        if os.path.exists(f"{EXPORTS}/{out}"):
            os.remove(f"{EXPORTS}/{out}")
        raise RestoreError(offsite.explain(error, None) if error else "İndirme dosyası hazırlanamadı.")
    shutil.chown(f"{EXPORTS}/{out}", "root", "nginx")
    os.chmod(f"{EXPORTS}/{out}", 0o640)
    return out


def open_upload(upload_id: str, given: str) -> dict:
    """Yüklenen dosyayı açar. Önce sunucunun kendi parolası denenir: onunla açılıyorsa dosyayı bu Ankamon kilitlemiştir."""
    if not UPLOAD_ID.fullmatch(upload_id) or not os.path.isfile(f"{INBOX}/{upload_id}"):
        raise RestoreError("Yüklenen dosya bulunamadı; yeniden seçin.")
    path = f"{INBOX}/{upload_id}"
    with open(path, "rb") as f:
        if f.read(8) != b"RCLONE\x00\x00":
            os.remove(path)
            raise RestoreError("Bu bir Ankamon yedeği değil. Uzantısı .ankamon olan dosyayı seçin.")
    size = os.path.getsize(path)
    if shutil.disk_usage(OPENED).free < size * 1.1:
        raise RestoreError(f"Diskte yer kalmadı: {size_text(size * 1.1)} gerekiyor.")
    own = lockbox.phrase()
    for phrase, foreign in ((own, False), (given, True)):
        if not phrase or (foreign and phrase == own):
            continue
        partial = f"{OPENED}/.{upload_id}.kismi"
        shutil.rmtree(partial, ignore_errors=True)
        os.makedirs(partial, 0o700)
        try:
            stamp = _decrypt(upload_id, phrase, partial, size)
            if stamp is None:
                continue
            accept(partial, stamp, foreign)
            os.remove(path)
            return {"damga": stamp, "yabanci": foreign}
        finally:
            shutil.rmtree(partial, ignore_errors=True)
    if given:
        raise RestoreError("Bu parola yedeği açmıyor. Dosya eskiyse o zamanki parolayı deneyin.", "phrase")
    raise RestoreError("Bu dosya başka bir parolayla kilitlenmiş. Dosya alındığında geçerli olan kurtarma parolasını yazın.", "phrase")


def _decrypt(upload_id: str, phrase: str, target: str, limit: int) -> str | None:
    """Arşivi hedefe açar; parola yanlışsa None. Yalnız düz dosya ve bilinen adlar; toplam boyut şifreli dosyanınkini aşamaz."""
    p = subprocess.Popen(["rclone", "cat", f"kopya:{upload_id}", "--buffer-size", "0"], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                         env=offsite.crypt_env(INBOX, phrase, plain_suffix=True))
    stamps, total = set(), 0
    try:
        with tarfile.open(fileobj=p.stdout, mode="r|", bufsize=1 << 20) as tar:
            for member in tar:
                if not member.isreg() or not (points.PART_NAME.fullmatch(member.name) or DISK_FILE.fullmatch(member.name)):
                    raise RestoreError("Bu bir Ankamon yedeği değil. Uzantısı .ankamon olan dosyayı seçin.")
                total += member.size
                if total > limit:   # parçalar şifreli dosyanın kendisinden büyük olamaz: sonu kesilmiş
                    raise RestoreError(DAMAGED)
                stamps.add(STAMP.search(member.name).group(0))
                fd = os.open(f"{target}/{member.name}", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, "wb") as f:
                    shutil.copyfileobj(tar.extractfile(member), f, 1 << 20)
        while p.stdout.read(1 << 20):   # tar'ın bitiş dolgusu
            pass
    except (tarfile.TarError, EOFError) as e:
        _finish(p)
        if not total:   # ilk blok bile açılmadı: parola yanlış. Bir parça açıldıysa parola doğrudur, dosya bozuktur.
            return None
        raise RestoreError(DAMAGED) from e
    except BaseException:
        p.kill()
        raise
    if _finish(p, wait=True):
        raise RestoreError(DAMAGED)
    manifests = [n for n in os.listdir(target) if n.startswith("nokta-")]
    if len(stamps) != 1 or len(manifests) != 1:
        raise RestoreError("Bu dosyada tam bir yedek yok (yalnız seçilmiş yedek dosyaları var); geri dönmek için kullanılamaz.")
    return stamps.pop()


def _finish(p: subprocess.Popen, wait: bool = False) -> str:
    if not wait:
        p.stdout.close()
    error = p.stderr.read().decode("utf-8", "replace").lower()
    failed = p.wait()
    if wait:   # baştan sona okundu: karar çıkış kodunundur (rclone uyarıları da stderr'e yazar)
        return error or "hata" if failed else ""
    return error


def accept(partial: str, stamp: str, foreign: bool) -> str:
    """Getirilen dosyaları bildirimle denetler, sağlamsa OPENED/<damga> olur."""
    manifest = read_json(f"{partial}/nokta-{stamp}.json")
    if manifest.get("damga") != stamp or manifest.get("bicim") != 1:
        raise RestoreError("Yedeğin bildirimi okunamadı ya da bu Ankamon'dan daha yeni biçimde.")
    final = f"{OPENED}/{stamp}"
    shutil.rmtree(final, ignore_errors=True)
    write_json(f"{partial}/kaynak.json", {"yabanci": foreign, "zaman": int(time.time())})
    os.rename(partial, final)
    try:
        points.Point("acilan", stamp).verify()
    except RestoreError:
        shutil.rmtree(final, ignore_errors=True)
        raise
    os.utime(final)
    return stamp
