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

"""Cihazda çalıştığı bilinen parolalı ekran sunucusuna (Windows) denetim betiği beklenmeden bağlanma.

Müdahale her açılışta önce cihazda bir denetim betiği çalıştırıyordu (ext/windows/screen/start.ps1: hizmet kurulu mu, ayarı ve parolası
doğru mu). PowerShell'in açılması bile 1,5 sn'dir; betik 2–3 sn sürer. Oysa o cihazın önizlemesi açıkken ekran sunucusu çoğu zaman
zaten çalışır: doğrudan oturum açmak 0,2 sn'dir (2026-12-31 ölçüldü). Burada önce o denenir, olmazsa betik devreye girer (race).

Oturum açılırken Windows konsolu başka oturuma geçince ekran sunucusunun o oturumdaki süreci biter, hizmet yeni oturumda yenisini açar
(kullanıcı bildirimi 2026-12-31: parola yazılınca bağlantı kopuyor). login() bu yüzden süre verilince sunucu geri gelene dek dener.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging

from . import vncauth

log = logging.getLogger("ankamon.screen.login")

GAP_SECONDS = 0.4        # iki deneme arası; kapalı porta bağlanma Windows'ta zaten ~2 sn içinde kendisi yeniden denenir
# Sunucu kabul edip hemen kapatıyorsa her yeni deneme arası uzar ve bu kadarından sonra vazgeçilir: UltraVNC art arda sonuçsuz
# bağlanan adresi bir süre engeller (4012).
MAX_QUICK_CLOSES = 6
QUICK_CLOSE_SECONDS = 1.5


async def login(argv: list[str], env: dict, password: str, seconds: float) -> asyncio.subprocess.Process | None:
    """argv (`ssh -W 127.0.0.1:<port> hedef`) ile sunucuya bağlanıp parolayla oturum açar; oturumu açık süreci döner. Sunucu yanıt
    vermiyorsa `seconds` dolana dek yeniden dener. Parola tutmuyorsa ya da sunucu bağlantıyı reddediyorsa beklemeden None."""
    loop = asyncio.get_running_loop()
    until, quick = loop.time() + seconds, 0
    while True:
        began = loop.time()
        try:
            proc = await asyncio.create_subprocess_exec(
                *argv, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, env=env)
        except OSError:
            log.exception("ekran sunucusuna bağlantı süreci başlatılamadı")
            return None
        opened = False
        try:
            async with asyncio.timeout(max(1.0, until - began)):
                await vncauth.upstream_login(proc.stdout, proc.stdin, password)
            opened = True
            return proc
        except vncauth.VncAuthError as e:
            if e.code == 4012 or e.reason == "vnc-password":
                log.info("ekran sunucusu oturumu kabul etmedi: %s", e.reason)
                return None
        except (TimeoutError, ConnectionError, OSError):
            pass
        finally:
            if not opened and proc.returncode is None:
                with contextlib.suppress(ProcessLookupError):
                    proc.kill()
        if loop.time() - began < QUICK_CLOSE_SECONDS:
            quick += 1
        if quick >= MAX_QUICK_CLOSES or loop.time() + GAP_SECONDS >= until:
            return None
        await asyncio.sleep(GAP_SECONDS * max(1, quick))


async def race(direct, prepare, patience: float) -> tuple[asyncio.subprocess.Process | None, object]:
    """direct (login eşyordamı) `patience` saniyede sonuç vermezse ya da başaramazsa prepare() da başlar; hangisi önce bağlanacak yer
    verirse o kullanılır. Döner: (oturumu açık süreç, None) ya da (None, prepare'in sonucu); prepare'in hatası çağırana çıkar.

    Başlamış prepare yarıda kesilmez: cihazda hizmeti yeniden başlatıyor olabilir, kesilirse ekran sunucusu kapalı kalır."""
    first = asyncio.ensure_future(direct)
    try:
        await asyncio.wait({first}, timeout=patience)
        if first.done() and first.result() is not None:
            return first.result(), None
        second = asyncio.ensure_future(prepare())
        if not first.done():
            await asyncio.wait({first, second}, return_when=asyncio.FIRST_COMPLETED)
            if first.done() and first.result() is not None:
                second.add_done_callback(lambda task: task.cancelled() or task.exception())   # sonucu gerekmedi: log'a düşmesin
                return first.result(), None
        return None, await second
    finally:
        if not first.done():
            first.cancel()
