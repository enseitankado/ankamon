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

"""Parolalı VNC sunucularına (Windows: UltraVNC) köprünün kendi adına bağlanması (kullanıcı isteği 2026-12-09).

Linux cihazlarda x11vnc yalnız 127.0.0.1'de, parolasız ve tek bağlantılık başlar (bkz. remote.py); Windows'ta ekranı
sürekli çalışan UltraVNC hizmeti paylaşır ve 127.0.0.1'deki her yerel kullanıcı ona bağlanabileceğinden parola zorunludur.
Parola cihaza özeldir ve hiçbir yerde saklanmaz: Ankamon'un gizli anahtarından (ssh_trust.CRED_KEY) cihaz kimliğiyle
türetilir (passwords). Denetim betiği (ext/windows/screen/start.ps1) her yayından önce cihaza yazar.

Parolayı tarayıcı hiç görmez: köprü SSH tünelinin cihaz tarafında VNC istemcisi gibi parolayla oturum açar (upstream_login,
RFB 3.8 «VNC Authentication», DES ile 16 baytlık sınamanın yanıtı), tünelin Ankamon tarafında da tarayıcıya / çoğaltıcıya
«güvenlik yok» (None) sunan bir sunucu gibi davranır (NoneGate). İki el sıkışma bitince baytlar olduğu gibi akar: ClientInit
tarayıcıdan cihaza gider, ServerInit ve ekran cihazdan gelir. Salt izleme yayını salt izleme parolasıyla (passwd2) bağlanır:
UltraVNC o bağlantıda fare/klavyeyi kendisi de reddeder.

UltraVNC 1.8 RFB 3.8 ile ilk listede 17 (rfbUltraVNC) ve 0x75'i, ardından parola varsa 2'yi (VNC Authentication) yoksa 1'i
(None) sunar (UltraVNC vncclient.cpp AuthenticateClient); burada yalnız 2 ya da 1 seçilir.
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import re

_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"
PASSWORD_LEN = 8                       # VNC Authentication yalnız ilk 8 karakteri kullanır (UltraVNC MAXPWLEN)
_VERSION = re.compile(rb"RFB 003\.(\d{3})\n")
SERVER_VERSION = b"RFB 003.008\n"


class VncAuthError(Exception):
    """Cihazdaki VNC sunucusuyla (ya da Ankamon tarafındaki istemciyle) el sıkışma başarısız. code: WebSocket kapanış kodu
    (4005: tarayıcı olağan aralıkla yeniden dener), reason: kısa ASCII ad (screen/index.html REASONS)."""

    def __init__(self, code: int, reason: str):
        super().__init__(reason)
        self.code = code
        self.reason = reason


def _derive(secret: bytes, label: str) -> str:
    digest = hmac.new(secret, label.encode(), hashlib.sha256).digest()
    return "".join(_ALPHABET[b % len(_ALPHABET)] for b in digest[:PASSWORD_LEN])


def passwords(device_id: int, secret: str | None = None) -> tuple[str, str]:
    """(tam yetki, salt izleme) parolaları — 8 harf/rakam, cihaz başına sabit, Ankamon'un gizli anahtarı değişince değişir."""
    if secret is None:
        from .. import ssh_trust
        secret = ssh_trust.cred_key()
    key = secret.encode()
    return _derive(key, f"ankamon-vnc:{device_id}"), _derive(key, f"ankamon-vnc-view:{device_id}")


def _des_key(password: str) -> bytes:
    # VNC'nin DES anahtarı: parola 8 bayta NUL ile tamamlanır, her baytın bit sırası ters çevrilir.
    raw = password.encode("latin-1", "replace")[:8].ljust(8, b"\0")
    return bytes(int(f"{b:08b}"[::-1], 2) for b in raw)


def des_response(password: str, challenge: bytes) -> bytes:
    """VNC Authentication yanıtı: 16 baytlık sınama, parolanın DES anahtarıyla ECB şifrelenir."""
    try:
        from cryptography.hazmat.decrepit.ciphers.algorithms import TripleDES
    except ImportError:  # cryptography < 43
        from cryptography.hazmat.primitives.ciphers.algorithms import TripleDES
    from cryptography.hazmat.primitives.ciphers import Cipher, modes
    key = _des_key(password)
    enc = Cipher(TripleDES(key * 3), modes.ECB()).encryptor()   # K1=K2=K3: tek DES
    return enc.update(challenge) + enc.finalize()


async def _reason(reader: asyncio.StreamReader) -> str:
    n = int.from_bytes(await reader.readexactly(4), "big")
    return (await reader.readexactly(min(n, 1024))).decode(errors="replace")


async def upstream_login(reader: asyncio.StreamReader, writer, password: str, timeout: float = 15) -> None:
    """Cihazdaki VNC sunucusuna istemci olarak oturum açar; dönünce sunucu ClientInit bekler. writer: write()/drain()
    olan akış (asyncio.StreamWriter ya da alt süreç stdin'i). Hata: VncAuthError."""
    try:
        async with asyncio.timeout(timeout):
            m = _VERSION.fullmatch(await reader.readexactly(12))
            if not m:
                raise VncAuthError(4005, "vnc-protocol")
            if int(m.group(1)) >= 7:
                writer.write(SERVER_VERSION if int(m.group(1)) >= 8 else b"RFB 003.007\n")
                n = (await reader.readexactly(1))[0]
                if n == 0:
                    raise VncAuthError(4005, "vnc-refused " + (await _reason(reader))[:60])
                offered = await reader.readexactly(n)
                kind = 2 if 2 in offered else 1 if 1 in offered else 0
                if not kind:
                    raise VncAuthError(4005, "vnc-auth-type " + ",".join(str(t) for t in offered))
                writer.write(bytes([kind]))
            else:
                writer.write(b"RFB 003.003\n")
                kind = int.from_bytes(await reader.readexactly(4), "big")
                if kind == 0:
                    raise VncAuthError(4005, "vnc-refused " + (await _reason(reader))[:60])
                if kind not in (1, 2):
                    raise VncAuthError(4005, f"vnc-auth-type {kind}")
            if kind == 2:
                writer.write(des_response(password, await reader.readexactly(16)))
            await writer.drain()
            if kind == 2 or int(m.group(1)) >= 8:
                if int.from_bytes(await reader.readexactly(4), "big") != 0:
                    raise VncAuthError(4005, "vnc-password")   # 4003 SSH girişi içindir; parola betikle yeniden yazılır
    except asyncio.IncompleteReadError:
        raise VncAuthError(4005, "vnc-closed") from None
    except TimeoutError:
        raise VncAuthError(4005, "vnc-timeout") from None


class NoneGate:
    """Ankamon tarafındaki VNC istemcisine (tarayıcıdaki noVNC, çoğaltıcı x11vnc) «güvenlik yok» sunan sunucu el sıkışması —
    G/Ç'siz: greeting() ilk gönderilecek bayttır; feed(veri) → (istemciye yanıt, cihaza geçecek artık). done olunca bütün
    baytlar olduğu gibi geçer (ilki istemcinin ClientInit'i). Bozuk el sıkışma: VncAuthError."""

    def __init__(self):
        self.done = False
        self._buf = b""
        self._minor = 0

    @staticmethod
    def greeting() -> bytes:
        return SERVER_VERSION

    def feed(self, data: bytes) -> tuple[bytes, bytes]:
        if self.done:
            return b"", data
        self._buf += data
        out = b""
        if not self._minor and len(self._buf) >= 12:
            m = _VERSION.fullmatch(self._buf[:12])
            if not m:
                raise VncAuthError(4005, "client-protocol")
            self._buf = self._buf[12:]
            self._minor = max(3, min(int(m.group(1)), 8))
            if self._minor >= 7:
                out += b"\x01\x01"                 # tek güvenlik türü: None
            else:
                out += (1).to_bytes(4, "big")       # 3.3: türü sunucu seçer, sonuç iletisi yok
                self.done = True
        if self._minor >= 7 and not self.done and self._buf:
            if self._buf[0] != 1:
                raise VncAuthError(4005, "client-auth-type")
            self._buf = self._buf[1:]
            if self._minor >= 8:
                out += b"\0\0\0\0"                  # SecurityResult: tamam
            self.done = True
        if self.done:
            rest, self._buf = self._buf, b""
            return out, rest
        return out, b""


async def serve_none(reader: asyncio.StreamReader, writer: asyncio.StreamWriter, timeout: float = 15) -> bytes:
    """Akış tabanlı istemciye (çoğaltıcı x11vnc) NoneGate el sıkışması; döner: el sıkışmadan sonra gelmiş baytlar."""
    gate = NoneGate()
    writer.write(gate.greeting())
    await writer.drain()
    try:
        async with asyncio.timeout(timeout):
            while not gate.done:
                data = await reader.read(4096)
                if not data:
                    raise VncAuthError(4005, "client-closed")
                reply, rest = gate.feed(data)
                if reply:
                    writer.write(reply)
                    await writer.drain()
    except TimeoutError:
        raise VncAuthError(4005, "client-timeout") from None
    return rest
