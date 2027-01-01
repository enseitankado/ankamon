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

"""Eklenti ekran kaynağının (ör. ext/windows RDP gölge) cihaz başına TEK bağlantısı; cihazın bütün yayınları onu paylaşır.

Kaynak aynı bilgisayara ikinci bir bağlantıyı reddedebilir (Windows, izlenen ekrana ikinci izleyici kabul etmiyor). Önizleme açıkken
büyük pencere, tam ekran ya da müdahale için açılan ikinci bağlantı bu yüzden HER SEFERİNDE birkaç saniye bekleyip reddediliyor, yedek
yola ondan sonra geçiliyordu; kutucuk o süre önizlemenin düşük çözünürlüklü görüntüsünde donuyordu (kullanıcı bildirimi 2026-12-31).
Artık kaynak bir kez açılır (acquire), yayınlar onun konteyner-içi RFB portuna ayrı ayrı bağlanır ve son yayın kapanınca kapanır.
Müdahale, kaynak kullanımdayken (in_use) onu hiç denemez, doğrudan ekran sunucusuna gider.

Duraklama: kaynak bağlı kaldığı halde görüntü vermeyebilir (Windows kilitlenince ya da güvenli masaüstüne geçince siyah ekran +
duraklat simgesi gönderir). Tutamak bunu bildirirse yayınlar yedek yoldan yeniden kurulur ve kilit ekranı görünür; kaynak kapatılmaz,
kenarda bekler: kilit açılınca aynı bağlantıdan hemen sürer (yeni davet beklenmez). Bildirmeyen kaynak duraklamıyor sayılır.

Hatırlanan ret (kullanıcı isteği 2027-01-02): kaynağın hiç olmadığı bilgisayarda her açılış aynı denemeyi baştan bekliyordu (gerçek bir
bilgisayarda görüntüden önce 5–6 sn). Artık neden bilgisayardaysa hatırlanır (remember) ve görüntü doğrudan yedek yoldan açılır. Görüntü
yedek yoldan sürerken kaynak arka planda, giderek seyrelen aralıkla yeniden denenir (retry_behind): kimse beklemez, olursa açık
yayınlar ona geçer. Yedek yol da görüntü veremezse ret unutulur (forget), sonraki açılış yine kaynaktan başlar. Hafıza köprü
sürecindedir; Ankamon yeniden başlayınca her bilgisayar bir kez daha denenir.

Tutamak (kaynağın open() sonucu): .port .dim .procs, async close(); isteğe bağlı .source (ad), .paused, .watch(işlev).
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
from typing import Callable

log = logging.getLogger("ankamon.screen.source")

# Kilitlenirken kaynak kısa süre içinde «durdu / sürüyor / durdu» diye gidip gelir (Windows 10'da ölçüldü 2026-12-31): yol ancak
# durum bu kadar süre değişmeden kalınca değişir.
SETTLE_SECONDS = 0.8
# Kaynağın olmadığı cihaz önce HOLD_SECONDS, her yeni rette HOLD_GROWTH katı, en çok HOLD_MAX_SECONDS denenmez; değişmesi beklenmeyen
# nedende (ör. eski Windows sürümü) doğrudan HOLD_LASTING_SECONDS.
HOLD_SECONDS = float(os.environ.get("SCREEN_SOURCE_HOLD", "300"))
HOLD_GROWTH = 3
HOLD_MAX_SECONDS = 3600.0
HOLD_LASTING_SECONDS = 6 * 3600.0

_shares: dict[int, "Share"] = {}
_locks: dict[int, asyncio.Lock] = {}
_reserved: dict[int, int] = {}
_refused: dict[int, float] = {}        # kaynağın en son açılamadığı an (o denemeyi bekleyenler yeniden denemesin)
_refusals: dict[int, "Refusal"] = {}   # kaynağın olmadığı hatırlanan cihazlar
_behind: set[int] = set()              # kaynağı şu an arka planda denenen cihazlar


class Attempt:
    """Kaynağın bir denemesinde çekirdekle alışverişi; kaynağın open()'ına `attempt` olarak verilir.

    backup  yedek yolun cihaz betiği (None: istenmiyor). Kaynak olmuyorsa onu KENDİ açtığı bağlantıda çalıştırır (cihaza ikinci kez
            bağlanılmaz, ikinci kabuk açılmaz): başlarken began() çağrılır, biten betiğin (çıkış kodu, çıktı, hata) üçlüsü result'a
            yazılır. Yazılmadıysa (ör. bağlantı kurulamadı) betiği çekirdek kendisi çalıştırır.
    refused kaynak olmadı ve nedeni cihazda: bir süre denenmesin. lasting: değişmesi beklenmiyor. Geçici nedende (oturum kapalı,
            bağlantı kurulamadı) çağrılmaz; sonraki açılış kaynağı yine dener. Nedeni günlüğe kaynak yazar."""

    def __init__(self, began: Callable[[], None] | None = None):
        self.wants_backup = began is not None
        self.began = began or (lambda: None)
        self.backup: str | None = None
        self.result: tuple[int, bytes, bytes] | None = None
        self.denied = self.lasting = False

    def refused(self, lasting: bool = False) -> None:
        self.denied, self.lasting = True, lasting


class Refusal:
    """Kaynağın olmadığı bir cihaz: ne zamana dek denenmeyeceği ve görüntüsü bu sırada yedek yoldan süren bağlantılar."""

    def __init__(self) -> None:
        self.hold = self.until = 0.0
        self.opener = None
        self.waiting: list[tuple] = []          # (sürüyor mu, yayını yenileyen işlev | None)
        self.task: asyncio.Future | None = None

    def live(self) -> list[tuple]:
        self.waiting = [entry for entry in self.waiting if entry[0]()]
        return self.waiting


class PauseWatch:
    """Tutamağın duraklamasını izler: instant(durum) her değişiklikte hemen, settled(durum) durum yerleşince çağrılır.
    known: karşı tarafa bildirilmiş durum — tutamak o sırada değiştiyse (bağlantı kurulurken kilitlendi) hemen haber verilir."""

    def __init__(self, handle, instant, settled, known: bool | None = None):
        now = bool(getattr(handle, "paused", False))
        self.paused = now if known is None else known            # yerleşmiş durum
        self._handle, self._instant, self._settled = handle, instant, settled
        self._timer: asyncio.TimerHandle | None = None
        self._stopped = False
        watch = getattr(handle, "watch", None)
        if watch is not None:
            watch(self._changed)
        if now is not self.paused:
            self._changed()

    def _changed(self) -> None:
        if self._stopped:
            return
        self._instant(bool(self._handle.paused))
        if self._timer is not None:
            self._timer.cancel()
        self._timer = asyncio.get_running_loop().call_later(SETTLE_SECONDS, self._settle)

    def _settle(self) -> None:
        self._timer = None
        paused = bool(self._handle.paused)
        if not self._stopped and paused is not self.paused:
            self.paused = paused
            self._settled(paused)

    def stop(self) -> None:
        self._stopped = True
        if self._timer is not None:
            self._timer.cancel()


class Share:
    """Bir cihazın açık kaynağı ve onu kullanan yayınlar. Yayının kaynaktan mı geldiği `feed.on_source`, hangi duruma göre kurulduğu
    `feed.pause_seen`dir: duraklamış kaynağa bağlı yayın yedek yoldan gelir ama kaynağı açık tutar."""

    def __init__(self, device_id: int, handle):
        self.device_id = device_id
        self.handle = handle
        self.feeds: set = set()
        self.ended = False
        self._closing: asyncio.Future | None = None
        self._watch = PauseWatch(handle, self._tell, self._settled)
        if handle.procs:
            asyncio.ensure_future(self._watch_exit(handle.procs[-1]))

    @property
    def label(self) -> str | None:
        return getattr(self.handle, "source", None)

    @property
    def paused(self) -> bool:
        return self._watch.paused

    def attach(self, feed) -> None:
        self.feeds.add(feed)
        feed.share, feed.pause_seen = self, self.paused

    def detach(self, feed) -> None:
        """Yayın kapandı; son kullanan da gittiyse kaynak kapanır."""
        self.feeds.discard(feed)
        if not self.feeds:
            self.end()

    def end(self) -> None:
        if self.ended:
            return
        self.ended = True
        self._watch.stop()
        if _shares.get(self.device_id) is self:
            del _shares[self.device_id]
        self._closing = asyncio.ensure_future(self.handle.close())

    async def dismiss(self, why: str, moved: bool) -> None:
        """Kaynağı kapatır, ondan gelen yayınları bitirir ve kapanmasını bekler (kaynak, öncekisi kapanmadan ikinci bağlantıyı
        reddeder). Kenarda bekleyen kaynağın yedek yoldan süren yayınlarına dokunulmaz.
        moved: yayın bozulmadı, yeri değişiyor — izleyiciler beklemeden yeniden bağlanır (bkz. __main__._pump_shared)."""
        feeds, self.feeds = list(self.feeds), set()
        self.end()
        for feed in feeds:
            feed.share = None
            if feed.on_source:
                log.info("%s: %s, paylaşılan yayın kapanıyor (%s)", feed.name, why, feed.key[1])
                feed.moved = feed.moved or moved
                await feed.stop()
        if self._closing is not None:
            await self._closing

    async def _watch_exit(self, proc) -> None:
        """Kaynağın süreci bitti (oturum kapandı, bağlantı koptu): çoğaltıcı bunu kendisi fark edip çıkmaz, son kareyi sonsuza dek
        sunardı — ondan gelen yayınlar burada biter."""
        with contextlib.suppress(ProcessLookupError):
            await proc.wait()
        if not self.ended:
            await self.dismiss("ekran kaynağı bitti", False)

    def _tell(self, paused: bool) -> None:
        """Kaynak durdu ya da sürüyor: pencereler hemen öğrenir (siyah görüntünün üstüne ne olduğu yazılır), yol sonra değişir."""
        for feed in self.feeds:
            if feed.on_source:
                feed.stages.tell(paused=paused, step="wait" if paused else "")

    def _settled(self, paused: bool) -> None:
        for feed in list(self.feeds):
            if feed.on_source and not paused:
                feed.pause_seen = False      # yedek yol kurulamamıştı, yayın kaynakta bekliyordu: görüntü kendisi geri geldi
            elif not self.fits(feed):
                log.info("%s: ekran kaynağı %s, yayın %s yoldan sürecek (%s)", feed.name,
                         "durdu (bilgisayar kilitli)" if paused else "sürüyor", "yedek" if paused else "ana", feed.key[1])
                feed.renew()

    def fits(self, feed) -> bool:
        """Yayın kaynağın şimdiki durumuna göre mi kuruldu (kurulurken durum değişmiş olabilir; bkz. shared_feed._open)."""
        return feed.pause_seen is self.paused


def in_use(device_id: int) -> bool:
    """Kaynak bu cihaz için açık, açılıyor ya da bir müdahalede: ikinci bir bağlantı reddedilirdi. Arka plandaki deneme sayılmaz:
    sonucunu kimse beklemez (bkz. retry_behind)."""
    lock = _locks.get(device_id)
    return device_id in _shares or device_id in _reserved or (lock is not None and lock.locked() and device_id not in _behind)


async def acquire(device_id: int, feed, opener, patience: float = 0) -> Share | None:
    """Kaynağı yayına bağlar: açıksa aynısını, değilse opener() ile yenisini. Kaynak uymuyorsa ya da müdahale kullanıyorsa None
    (çağıran yedek yola gider). Aynı anda isteyen yayınlar tek denemeyi bekler; o deneme olmadıysa kendileri yeniden denemez.
    patience: müdahalenin kaynağı bırakması en çok bu kadar beklenir (sn)."""
    until = asyncio.get_running_loop().time() + patience
    while device_id in _reserved and asyncio.get_running_loop().time() < until:
        await asyncio.sleep(0.05)
    asked = asyncio.get_running_loop().time()
    async with _locks.setdefault(device_id, asyncio.Lock()):
        share = _shares.get(device_id)
        if share is None:
            if device_id in _reserved or _refused.get(device_id, 0.0) > asked:
                return None
            handle = await opener()
            if handle is None:
                _refused[device_id] = asyncio.get_running_loop().time()
                return None
            share = _shares[device_id] = Share(device_id, handle)
        share.attach(feed)
        return share


async def reserve(device_id: int) -> None:
    """Müdahale kaynağı kendisi için açacak: release()'e kadar yayınlar onu denemez. Açılmakta olan bağlantı beklenir, ortak
    bağlantı kapatılır (kaynak ikincisini reddeder); izleyiciler hemen yedek yoldan yeniden bağlanır."""
    _reserved[device_id] = _reserved.get(device_id, 0) + 1
    async with _locks.setdefault(device_id, asyncio.Lock()):
        share = _shares.get(device_id)
        if share is not None:
            await share.dismiss("ekran kaynağını müdahale kullanacak", True)


def release(device_id: int) -> None:
    left = _reserved.get(device_id, 0) - 1
    if left > 0:
        _reserved[device_id] = left
    else:
        _reserved.pop(device_id, None)


def refused(device_id: int) -> bool:
    """Kaynağın bu cihazda olmadığı hatırlanıyor: açılış onu denemeden yedek yola gider. Süre dolunca da hatırlanır; yeniden deneme
    açılışta değil arka plandadır."""
    return device_id in _refusals


def remember(device_id: int, lasting: bool = False) -> float:
    """Kaynak bu cihazda olmadı (bkz. Attempt.refused). Döner: kaç sn yeniden denenmeyeceği."""
    refusal = _refusals.setdefault(device_id, Refusal())
    refusal.hold = HOLD_LASTING_SECONDS if lasting else min(refusal.hold * HOLD_GROWTH or HOLD_SECONDS, HOLD_MAX_SECONDS)
    refusal.until = asyncio.get_running_loop().time() + refusal.hold
    return refusal.hold


def forget(device_id: int) -> None:
    """Kaynak açıldı ya da yedek yol da olmadı: sonraki açılış yine kaynaktan başlar."""
    _refusals.pop(device_id, None)


def retry_behind(device_id: int, opener, alive: Callable[[], bool], renew=None) -> None:
    """Görüntü yedek yoldan açıldı. Kaynağın olmadığı hatırlanıyorsa, süresi dolunca arka planda yeniden denenir; hatırlanmıyorsa bir şey
    yapılmaz. opener(): kaynağı açan eşyordam (reddi remember, başarıyı forget ile kendisi yazar). alive(): bağlantı sürüyor mu —
    kimse bakmıyorsa cihaza bağlanılmaz. renew(): kaynak açılınca yayını ona geçirir (müdahalede yok: bağlantısı değişmez, yalnız
    sonraki açılış kaynaktan başlar)."""
    refusal = _refusals.get(device_id)
    if refusal is None:
        return
    refusal.opener = opener
    refusal.live().append((alive, renew))
    if refusal.task is None or refusal.task.done():
        refusal.task = asyncio.ensure_future(_retry(device_id, refusal))


async def _retry(device_id: int, refusal: Refusal) -> None:
    now = asyncio.get_running_loop().time
    while True:
        await asyncio.sleep(refusal.until - now())
        if not refusal.live() or _refusals.get(device_id) is not refusal:
            refusal.opener = None
            return          # bakan kalmadı (sonraki açılış yeniden başlatır) ya da ret unutuldu
        if now() < refusal.until:
            continue        # süre uzamış
        share = await _open_behind(device_id, refusal)
        if share is not None:
            break
        if refusal.until <= now():          # yanıt alınamadı (oturum kapalı, cihaz meşgul): aynı aralıkla bir daha
            refusal.until = now() + refusal.hold
    moved = [feed for _alive, renew in refusal.live() if renew is not None and (feed := renew()) is not None]
    for feed in moved:
        log.info("%s: ekran kaynağı yeniden oluyor, yayın ona geçiyor (%s)", feed.name, feed.key[1])
    if moved:
        await asyncio.wait([feed.ready for feed in moved])
    if not share.feeds:
        share.end()         # kimse geçmedi (müdahale sürüyor, izleyenler gitti)


async def _open_behind(device_id: int, refusal: Refusal) -> Share | None:
    async with _locks.setdefault(device_id, asyncio.Lock()):
        if device_id in _shares or device_id in _reserved:
            return None
        _behind.add(device_id)
        try:
            handle = await refusal.opener()
        finally:
            _behind.discard(device_id)
        if handle is None:
            return None
        if device_id in _reserved:          # bu sırada bir müdahale kaynağı istedi
            await handle.close()
            return None
        share = _shares[device_id] = Share(device_id, handle)
        return share
