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

"""Windows karşılama (oturum açma) ekranını kullanıcı isteyince uyandırır (kullanıcı isteği 2026-12-14, DANPC/eanpc).

Konsolda oturum yokken Windows'un karşılama ekranı bir süre girdi gelmezse yazılarını/kutularını kaldırıp yalnız arka plan
rengine iner (monitör uyumaya hazırlanır): UltraVNC o anki görüntüyü — düz mavi zemin — doğru yakalar. Fare kıpırdayınca
karşılama ekranı geri gelir (DANPC, eanpc — UltraVNC 1.8.3.2, [poll] EnableDriver=0 ile ölçüldü).

Önizleme açık diye uyandırılmaz (kullanıcı isteği: önizleme cihazın uyumasını engellememeli); yalnız kullanıcı kutucuğa
basınca (screen/index.html Tile.wakeLogon → köprüye «?wake=1») bir kez: cihazdaki VNC sunucusuna tam yetki parolasıyla kısa
bir bağlantı açılır, fare 1 piksel oynatılıp geri alınır, bağlantı kapanır. Tuş GÖNDERİLMEZ (parola kutusuna bir şey
yazılmasın).
"""

from __future__ import annotations

import asyncio
import struct

from . import vncauth


async def nudge(ssh_argv: list[str], env: dict, password: str, timeout: float = 20) -> None:
    """ssh_argv: cihazdaki VNC sunucusuna `ssh -W` komutu. Hata: VncAuthError / OSError / TimeoutError."""
    proc = await asyncio.create_subprocess_exec(
        *ssh_argv, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL, env=env)
    reader, writer = proc.stdout, proc.stdin
    try:
        async with asyncio.timeout(timeout):
            await vncauth.upstream_login(reader, writer, password)
            writer.write(b"\x01")                                # ClientInit: paylaşımlı (açık yayınları düşürmesin)
            init = await reader.readexactly(24)
            width, height = struct.unpack(">HH", init[:4])
            await reader.readexactly(struct.unpack(">I", init[20:24])[0])
            cx, cy = width // 2, height // 2
            for x in (cx + 1, cx, cx + 1, cx):
                writer.write(struct.pack(">BBHH", 5, 0, x, cy))
                await writer.drain()
                await asyncio.sleep(0.05)
            await asyncio.sleep(0.3)                             # sunucu girdiyi işlesin, sonra kapat
    except asyncio.IncompleteReadError:
        raise vncauth.VncAuthError(4005, "vnc-closed") from None
    finally:
        if proc.returncode is None:
            proc.kill()
