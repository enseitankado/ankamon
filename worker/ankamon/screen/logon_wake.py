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

"""Windows karşılama (oturum açma) ekranını önizleme sürerken açık tutar (kullanıcı isteği 2026-12-14, DANPC/eanpc).

Konsolda oturum yokken Windows'un karşılama ekranı bir süre girdi gelmezse yazılarını/kutularını kaldırıp yalnız arka plan
rengine iner: UltraVNC de o anki görüntüyü (düz mavi zemin) doğru yakalar, önizleme kutucuğu boş görünür. Fare kıpırdayınca
karşılama ekranı geri gelir (DANPC, eanpc — UltraVNC 1.8.3.2, [poll] EnableDriver=0 ile ölçüldü).

Paylaşılan yayın (shared_feed) salt izleme parolasıyla bağlandığı için girdi gönderemez. Bu yüzden yayın sürdükçe cihazdaki
VNC sunucusuna TAM yetkili ikinci, sürekli açık bir bağlantı tutulur (her seferinde yeniden bağlanıp cihazın günlüğünü
doldurmasın). Bağlantı ekranın küçük bir kopyasını tutar: 8 bit renk + Hextile, ilk karenin ardından yalnız değişen
bölgeler (UltraVNC istenen bölgeyi değil tam ekranı yollar; tek renk ekran Hextile ile birkaç KB). Değişiklik istekleri
POLL_SECONDS aralıkla gönderilir (trafik sınırlı kalır). CHECK_SECONDS'ta bir kopyaya bakılır; görüntü TEK RENKSE
(karşılama ekranı sönmüş) fare 1 piksel oynatılıp geri alınır. Ekranda bir şey varsa hiçbir girdi gönderilmez: oturum açmış
birinin faresine dokunulmaz, ekran koruyucu/kilit süresi bozulmaz. Tuş GÖNDERİLMEZ (parola kutusuna bir şey yazılmasın).
Yayın kapanınca bağlantı da kapanır: monitör, kimse izlemiyorken Windows'un kendi süresiyle uyur.
"""

from __future__ import annotations

import asyncio
import logging
import struct

from . import vncauth

log = logging.getLogger("ankamon.screen.wake")

CHECK_SECONDS = 15
POLL_SECONDS = 3
# Tek renk sayılırken farklı olmasına izin verilen piksel sayısı (görüntüye çizilen imleç).
CURSOR_SLACK = 4096
# 8 bpp gerçek renk (BGR233): R 3 bit, G 3 bit, B 2 bit — tek renk denetimine yeter, trafiği dörtte bire indirir.
_PIXEL_FORMAT = bytes([0, 0, 0, 0, 8, 8, 0, 1]) + struct.pack(">HHHBBB", 7, 7, 3, 0, 3, 6) + bytes(3)
_ENCODINGS = (5, 0)   # Hextile, Raw


class _Screen:
    """Ekranın 8 bpp kopyası; Raw ve Hextile dikdörtgenleri uygulanır."""

    def __init__(self, width: int, height: int):
        self.w, self.h = width, height
        self.fb = bytearray(width * height)

    def fill(self, x: int, y: int, w: int, h: int, c: int) -> None:
        row = bytes((c,)) * w
        for yy in range(y, y + h):
            o = yy * self.w + x
            self.fb[o:o + w] = row

    def blit(self, x: int, y: int, w: int, h: int, data: bytes) -> None:
        for r in range(h):
            o = (y + r) * self.w + x
            self.fb[o:o + w] = data[r * w:(r + 1) * w]

    def uniform(self) -> bool:
        fb = self.fb
        c = fb[len(fb) // 2: len(fb) // 2 + 1] or b"\0"
        # Ortadaki piksel imlecin üstüne denk gelebilir: köşedekini de dene.
        return max(fb.count(c), fb.count(fb[:1])) >= len(fb) - CURSOR_SLACK


async def _hextile(reader: asyncio.StreamReader, screen: _Screen, x: int, y: int, w: int, h: int, st: list) -> None:
    rd = reader.readexactly
    for ty in range(y, y + h, 16):
        th = min(16, y + h - ty)
        for tx in range(x, x + w, 16):
            tw = min(16, x + w - tx)
            sub = (await rd(1))[0]
            if sub & 1:
                screen.blit(tx, ty, tw, th, await rd(tw * th))
                continue
            if sub & 2:
                st[0] = (await rd(1))[0]
            screen.fill(tx, ty, tw, th, st[0])
            if sub & 4:
                st[1] = (await rd(1))[0]
            if sub & 8:
                n = (await rd(1))[0]
                coloured = bool(sub & 16)
                data = await rd(n * (3 if coloured else 2))
                i = 0
                for _ in range(n):
                    c = st[1]
                    if coloured:
                        c = data[i]
                        i += 1
                    xy, wh = data[i], data[i + 1]
                    i += 2
                    screen.fill(tx + (xy >> 4), ty + (xy & 15), (wh >> 4) + 1, (wh & 15) + 1, c)


async def _read_update(reader: asyncio.StreamReader, screen: _Screen) -> None:
    """Sunucudan bir FramebufferUpdate gelene dek okur ve kopyaya uygular (araya giren başka iletiler atılır)."""
    while True:
        kind = (await reader.readexactly(1))[0]
        if kind == 0:
            await reader.readexactly(1)
            count = struct.unpack(">H", await reader.readexactly(2))[0]
            st = [0, 0]   # Hextile arka/ön plan rengi (dikdörtgenler arasında taşınmaz)
            for _ in range(count):
                x, y, w, h, enc = struct.unpack(">HHHHi", await reader.readexactly(12))
                if x + w > screen.w or y + h > screen.h:
                    raise ValueError("ekran boyutu değişti")
                if enc == 0:
                    screen.blit(x, y, w, h, await reader.readexactly(w * h))
                elif enc == 5:
                    st = [0, 0]
                    await _hextile(reader, screen, x, y, w, h, st)
                else:
                    raise ValueError(f"beklenmeyen kodlama {enc}")
            return
        if kind == 1:   # SetColourMapEntries (gerçek renkte gelmez)
            await reader.readexactly(1)
            _first, n = struct.unpack(">HH", await reader.readexactly(4))
            await reader.readexactly(n * 6)
        elif kind == 2:   # Bell
            pass
        elif kind == 3:   # ServerCutText
            await reader.readexactly(3)
            await reader.readexactly(struct.unpack(">I", await reader.readexactly(4))[0])
        else:
            raise ValueError(f"beklenmeyen ileti {kind}")


# Uyandırıcısı çalışan cihazlar: aynı cihazın iki yayını (önizleme + büyük pencere) iki bağlantı açmasın.
_active: set[int] = set()


async def run(device_id: int, name: str, ssh_argv: list[str], env: dict, password: str) -> None:
    """Yayın sürdükçe çalışır (iptal edilerek durdurulur). Hata olursa sessizce biter: önizleme yine çalışır, yalnız
    karşılama ekranı söndüğünde mavi görünür."""
    if device_id in _active:
        return
    _active.add(device_id)
    try:
        await _run(name, ssh_argv, env, password)
    finally:
        _active.discard(device_id)


async def _run(name: str, ssh_argv: list[str], env: dict, password: str) -> None:
    proc = await asyncio.create_subprocess_exec(
        *ssh_argv, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL, env=env)
    reader, writer = proc.stdout, proc.stdin
    poller = None
    try:
        await vncauth.upstream_login(reader, writer, password)
        writer.write(b"\x01")                                    # ClientInit: paylaşımlı (yayını düşürmesin)
        init = await reader.readexactly(24)
        width, height = struct.unpack(">HH", init[:4])
        await reader.readexactly(struct.unpack(">I", init[20:24])[0])
        writer.write(_PIXEL_FORMAT)                              # SetPixelFormat
        writer.write(struct.pack(">BxH", 2, len(_ENCODINGS)) + b"".join(struct.pack(">i", e) for e in _ENCODINGS))
        writer.write(struct.pack(">BBHHHH", 3, 0, 0, 0, width, height))   # ilk kare: tam
        await writer.drain()
        screen = _Screen(width, height)
        await asyncio.wait_for(_read_update(reader, screen), 30)

        async def poll():
            while True:
                await asyncio.sleep(POLL_SECONDS)
                writer.write(struct.pack(">BBHHHH", 3, 1, 0, 0, width, height))   # yalnız değişenler
                await writer.drain()
                await _read_update(reader, screen)   # değişiklik yoksa sunucu yanıtı bekletir

        poller = asyncio.ensure_future(poll())
        cx, cy = width // 2, height // 2
        nudges = 0
        while not poller.done():
            if screen.uniform():
                # Karşılama ekranı sönmüş: fareyi 1 piksel oynat, geri al (tuş yok).
                writer.write(struct.pack(">BBHH", 5, 0, cx + 1, cy) + struct.pack(">BBHH", 5, 0, cx, cy))
                await writer.drain()
                nudges += 1
                if nudges == 1:
                    log.info("%s: karşılama ekranı sönmüştü, uyandırıldı", name)
            await asyncio.wait([poller], timeout=CHECK_SECONDS)
        poller.result()   # hatasını yükseltir
    except asyncio.CancelledError:
        raise
    except (vncauth.VncAuthError, asyncio.IncompleteReadError, TimeoutError, ValueError, ConnectionError, OSError) as e:
        log.info("%s: karşılama ekranı uyandırma bitti: %s", name, getattr(e, "reason", None) or type(e).__name__)
    finally:
        if poller:
            poller.cancel()
        if proc.returncode is None:
            proc.kill()
