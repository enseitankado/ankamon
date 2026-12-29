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

"""Kurtarma parolası ve kopya yeri (kullanıcı isteği 2026-12-29).

Kullanıcı tek parola bilir: Ankamon'un dışına çıkan yedekleri (rclone crypt) ve cihazlara giriş anahtarının kurtarma kopyasını
(ssh-recovery/ankamon-ssh.enc) aynı parola kilitler. Parola gece kopyası için sunucuda da durmak zorundadır: SECRET, yalnız root
okur, /data/ssh yedeğe girmediğinden yedeğe açık girmez. rclone «obscure» şifreleme DEĞİLDİR; tek koruma dosya izni.

Parola değişince kopya yerinde yeni alt dizin açılır (set): eski dizindekiler eski parolayla açılır, elle silinene dek kalır.
"""

from __future__ import annotations

import base64
import os
import re
import secrets
import subprocess
import time

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

from .. import ssh_trust
from ..executor import ssh_key_jobs
from . import RestoreError, read_json, write_json

SECRET = ssh_trust.SSH_DIR + "/yedek-kilidi.json"
KNOWN_HOSTS = ssh_trust.SSH_DIR + "/yedek-kopya.known_hosts"
MIN_LENGTH = 12
# rclone'un kaynak kodundaki herkesçe bilinen sabit (fs/config/obscure/obscure.go): sır değildir, yalnız göz ucuyla okumayı önler.
OBSCURE_KEY = bytes.fromhex("9c935b48730a554d6bfd7c63c886a92bd390198eb8128afbf4de162b8b95f638")


def load() -> dict:
    return read_json(SECRET)


def save(data: dict) -> None:
    write_json(SECRET, data)


def obscure(text: str) -> str:
    r = subprocess.run(["rclone", "obscure", "-"], input=text, capture_output=True, text=True, timeout=60, env={**os.environ, "RCLONE_CONFIG": "/dev/null"})
    if r.returncode:
        raise RestoreError("Parola işlenemedi: " + (r.stderr.strip().splitlines() or ["bilinmeyen hata"])[-1])
    return r.stdout.rstrip("\n")


def reveal(text: str) -> str:
    """`rclone reveal` parolayı yalnız komut satırından alır (süreç listesinde görünür); aynı dönüşüm burada yapılır."""
    try:
        raw = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
        c = Cipher(algorithms.AES(OBSCURE_KEY), modes.CTR(raw[:16])).decryptor()
        return (c.update(raw[16:]) + c.finalize()).decode()
    except (ValueError, UnicodeDecodeError) as e:
        raise RestoreError("Kayıtlı kurtarma parolası okunamadı; parolayı yeniden belirleyin.", "phrase") from e


def phrase() -> str | None:
    value = load().get("parola")
    return reveal(value) if value else None


def weak(text: str) -> bool:
    """Kopyayı ele geçiren parolayı sınırsız deneyebilir: tekrar, sıralı dizi ve programın adı elenir."""
    rest = re.sub(r"ankamon|yedek|parola|\s", "", text.lower())
    steps = sum(abs(ord(b) - ord(a)) <= 1 or {a, b} == {"0", "9"} for a, b in zip(rest, rest[1:], strict=False))
    return len(set(rest)) < 6 or len(rest) < 8 or steps > len(rest) * 0.6


def set_phrase(text: str, chosen: bool = True) -> dict:
    """Parolayı kaydeder ve giriş anahtarının kurtarma kopyasını onunla yeniler. chosen=False: eski Ankamon'dan gelen, zaten kullanılan parola."""
    if len(text) < MIN_LENGTH:
        raise RestoreError(f"Kurtarma parolası en az {MIN_LENGTH} karakter olmalı.")
    if any(ord(c) < 32 for c in text):
        raise RestoreError("Kurtarma parolasında satır sonu ya da görünmeyen karakter olamaz.")
    if chosen and weak(text):
        raise RestoreError("Bu parola kolay tahmin edilir. Birkaç ilgisiz sözcük yazın ya da «Rastgele»yi kullanın.")
    data = load()
    same = bool(data.get("parola")) and reveal(data["parola"]) == text
    ssh_trust.ensure_keys()
    ssh_key_jobs.recovery_save(text)
    if not same:
        data["parola"] = obscure(text)
        data["set"] = f"ankamon-{time.strftime('%Y%m%d')}-{secrets.token_hex(3)}"
    data["parola_zamani"] = int(time.time())
    save(data)
    return data


def state() -> str:
    """var | yeniden (yalnız Cihaz güveni'nin eski kurtarma kopyası var, parolası bilinmiyor) | yok"""
    if load().get("parola"):
        return "var"
    return "yeniden" if os.path.exists(ssh_key_jobs.RECOVERY) else "yok"
