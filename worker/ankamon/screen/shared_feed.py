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

"""Salt izleme akışının paylaşımı: cihaz başına TEK VNC bağlantısı, Ankamon'da bütün izleyicilere çoğaltılır.

Eskiden her tarayıcı kutucuğu cihazda kendi x11vnc'sini ve kendi SSH tünelini açıyordu: 5 kullanıcı aynı cihaza
bakınca cihazda 5 x11vnc ekranı ayrı ayrı yakalıyor, ağdan 5 kat görüntü geçiyordu. Şimdi salt izleme
(önizleme kutucukları, tek cihaz izleme, sohbet) için (cihaz, profil) başına tek bir "yayın" kurulur:

  cihaz x11vnc (127.0.0.1, -once)  ←ssh -W→  yerel TCP ucu  ←  x11vnc -reflect (Ankamon'da, 127.0.0.1)
                                                                    ↑ izleyici başına bir TCP bağlantısı
                                                                    ↑ WebSocket köprüsü (bkz. __main__.py)

Çoğaltıcı x11vnc'nin kendi "-reflect" kipidir (cihazdakiyle aynı açık kaynak paket): cihaza tek istemci
olarak bağlanır, gelen ekranı kendi çerçeve belleğinde tutar ve her izleyiciye ayrı ayrı (her birinin istediği
kodlamayla, yeni katılana tam kare) sunar — RFB'yi elle çoğaltmak yerine. Yalnız 127.0.0.1'i dinler ve
salt izlemedir (-viewonly). Müdahale (fare/klavye) bu yoldan geçmez: kullanıcının kendi özel bağlantısıdır.

Son izleyici ayrılınca yayın LINGER_SECONDS bekler (sekmeler arası hızlı gidip gelme yayını yeniden kurmasın),
sonra kapanır; cihazdaki x11vnc tünel kapanınca kendiliğinden biter. Yayın biterse (cihazda X yeniden başladı,
ağ koptu) izleyicilerin bağlantısı 4010 ile kapanır, tarayıcı hemen yeniden bağlanır ve yeni yayın kurulur.
"Tazele" (fresh — ör. ekran kilidi teyidi, bkz. screen/index.html refreshStream) yeni yayın kurar; hazır olunca
eskisindeki izleyiciler 4010 ile yenisine geçer.

Konsolda oturum yokken (Windows giriş ekranı) durum yayın açıkken NO_SESSION_RECHECK_SECONDS'ta bir yeniden ölçülür
(_recheck; kullanıcı isteği 2026-12-23): yayın yalnız durum gerçekten değişince (biri oturum açtı) yenilenir. Eskiden her
kutucuk dakikada bir `fresh` ile bütün yayını baştan kuruyor, görüntü boşuna tazeleniyordu.

Önizleme basamakları (remote.PROFILES thumb < thumb960 < thumb1366) da ortaktır (kullanıcı isteği 2026-12-20): cihazın daha
büyük basamakta açık bir önizleme yayını varsa küçük kutucuk (alt grup sayfası, başka kullanıcının dar penceresi) ikinci bir
süreç açtırmaz, ona katılır; tarayıcı görüntüyü kutuya sığdırır. Büyük basamak sonradan açılırsa küçüğün izleyicileri 4010 ile
ona geçer ve küçük yayın kapanır: bir cihazın aynı anda tek önizleme yayını olur. Yetki yayında değil bağlantıda denetlenir: her izleyici
kendi oturumuyla nginx auth_request'ten geçer, sonradan yetkisi alınanı scope_guard.py ayırır.

Eklentinin ekran kaynağı (ör. RDP gölge) da cihaz başına tektir ve yayınlar onu paylaşır (source_share.py): cihazın önizlemesi ile
büyük penceresi iki yayındır ama tek kaynağa bağlanır. Kaynak durunca (bilgisayar kilitlendi) ya da sürünce yayın kendini öbür yoldan
yeniler (ScreenFeed.renew). Yayın kurulurken yapılan iş bekleyen pencerelere adım adım bildirilir (link_stage.py).
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import resource

from . import link_stage, remote, vncauth

log = logging.getLogger("ankamon.screen.shared")

LINGER_SECONDS = int(os.environ.get("SCREEN_SHARED_LINGER", "15"))
REFLECT_START_TIMEOUT = 20      # çoğaltıcının yerel portu açması için en uzun bekleme (sn)
CLOSE_FEED_ENDED = 4010         # tarayıcı hemen yeniden bağlanır (bkz. screen/index.html onClose)
# Konsolda oturum yokken oturum durumunun yeniden ölçülme aralığı: biri oturum açınca önizleme en geç bu kadar sonra onu bilir.
NO_SESSION_RECHECK_SECONDS = 60
# Çoğaltıcının açık dosya sınırı. libvncserver (0.9.15) her yeni izleyiciyi kabul ederken 3'ten sınıra kadar her fd'yi
# fcntl(F_GETFD) ile tek tek yoklar. Debian'ın containerd'si (LimitNOFILE=infinity) konteynere ~1 milyar sınır verir:
# yoklama ~3,5 dk sürer, izleyiciye RFB başlığı gelmez, tarayıcı 40 sn'de vazgeçer, ekran hiç görünmez (Raspberry Pi
# + Debian 13 docker.io, Windows cihazında ölçüldü 2026-12-12). İzleyici başına bir soket: 4096 fazlasıyla yeter.
REFLECT_NOFILE = 4096

_PORT = re.compile(rb"PORT=(\d+)")


def _limit_nofile() -> None:
    """Çoğaltıcının alt sürecinde (exec'ten önce) açık dosya sınırını REFLECT_NOFILE'a indirir (bkz. orada)."""
    soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
    if soft == resource.RLIM_INFINITY or soft > REFLECT_NOFILE:
        resource.setrlimit(resource.RLIMIT_NOFILE, (REFLECT_NOFILE, hard))


class FeedRefused(Exception):
    """Yayın kurulamadı: WebSocket kapanış kodu ve kısa neden (bkz. __main__.ScreenSocket._close_reason)."""

    def __init__(self, code: int, reason: str):
        super().__init__(f"{code} {reason}")
        self.code = code
        self.reason = reason


async def _until_first_ends(*directions) -> None:
    """Tünelin iki yönünü birlikte yürütür; biri bitince öbürünü iptal eder ve ikisinin de sonucunu okur.

    asyncio.wait görevlerin istisnasını yükseltmez: okunmayan her bağlantı kopması loga «Task exception was never retrieved»
    + ConnectionResetError olarak düşüyordu (log penceresinin en sık hatası, 2026-12-25). Kopma olağan sondur; başka bir
    hata ise loglanır."""
    tasks = [asyncio.ensure_future(d) for d in directions]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for task in tasks:
            task.cancel()
        for result in await asyncio.gather(*tasks, return_exceptions=True):
            if isinstance(result, Exception) and not isinstance(result, OSError):   # ConnectionError da OSError'dır
                log.error("ekran tüneli beklenmedik hatayla durdu", exc_info=result)


class ScreenFeed:
    """(cihaz, profil) başına tek yayın. start(): cihazda x11vnc + SSH tüneli + yerel çoğaltıcı."""

    def __init__(self, key: tuple[int, str], name: str, opener=None, measure=None, renewing: bool = False):
        self.key = key
        self.name = name
        self.opener, self.measure = opener, measure      # bkz. join; yayın kendini bunlarla yeniler (renew)
        self.renewing = renewing                         # açık bir yayının yerine kuruluyor
        self.ready: asyncio.Future = asyncio.get_running_loop().create_future()
        self.port: int | None = None           # çoğaltıcının izleyicilere açık yerel portu
        self.viewers = 0
        self.started = 0.0
        self.ended = False
        self._server: asyncio.base_events.Server | None = None
        self._reflector: asyncio.subprocess.Process | None = None
        self._tunnels: set[asyncio.subprocess.Process] = set()
        self._linger: asyncio.TimerHandle | None = None
        self._writers: set[asyncio.StreamWriter] = set()
        self.login_error: vncauth.VncAuthError | None = None
        self.source: tuple[int, str | None, str | None] | None = None   # yayının kurulduğu (port, çözünürlük, oturum durumu)
        self.stages = link_stage.Stages()
        # Eklentinin ekran kaynağı (bkz. source_share.Share.attach): yayın kaynaktan mı geliyor, kurulurken kaynak duraklamış mıydı.
        self.share = None
        self.on_source = False
        self.pause_seen = False
        self.moved = False             # bozulmadı, yerini yenisi aldı: izleyiciler beklemeden yeniden bağlanır

    def outdated(self, port: int, dim: str | None, session: str | None) -> bool:
        """Cihazda yeniden ölçülen durum yayının kurulduğundan farklı mı. Ölçülemeyen çözünürlük (monitör uyuyunca Windows
        bildirmez) değişiklik sayılmaz."""
        old_port, old_dim, old_session = self.source
        return (port, session) != (old_port, old_session) or (dim is not None and dim != old_dim)

    def renew(self) -> "ScreenFeed | None":
        """Yayını aynı açıcıyla yeniden kurar (kaynağın durumu değişti; bkz. source_share.Share): yenisi hazır olunca izleyiciler
        ona geçer, kurulamazsa bu yayın sürer. Kurulmakta olan ya da yerine yenisi kurulan yayın yenilenmez (None): kurulan, hazır
        olunca kaynağın durumuna kendisi bakar (bkz. _open)."""
        if self.opener is not None and not self.ended and self.ready.done() and _feeds.get(self.key) is self:
            return _open(self.key, self.name, self.opener, self.measure, self)
        return None

    def rest(self) -> None:
        """İzleyici kalmadı: LINGER_SECONDS içinde kimse katılmazsa yayın kapanır."""
        if self._linger is None and not self.ended:
            self._linger = asyncio.get_running_loop().call_later(LINGER_SECONDS, lambda: asyncio.ensure_future(_expire(self)))

    def wake(self) -> None:
        if self._linger is not None:
            self._linger.cancel()
            self._linger = None

    async def start(self, upstream, wait_ms: int, dim: str | None, ssh_argv: list[str] | None, env: dict,
                    vnc_password: str | None = None, scale: str | None = None, session: str | None = None,
                    local_upstream: int | None = None, source_label: str | None = None,
                    upstream_proc: asyncio.subprocess.Process | None = None) -> None:
        """upstream: cihazdaki VNC sunucusunun portu. ssh_argv: `ssh -W 127.0.0.1:<port> hedef` komutu.
        vnc_password: cihazdaki sunucu parolalıysa (Windows UltraVNC) tünel cihaza bu parolayla oturum açar, çoğaltıcıya
        «güvenlik yok» sunar (bkz. vncauth.py). scale: çoğaltıcının küçültmesi (x11vnc -scale; Windows'ta sunucu
        küçültmediğinden önizleme kutucukları burada küçültülür).
        local_upstream: eklenti ekran kaynağı yolu (ör. RDP gölge) — çoğaltıcı cihaza değil, bu konteyner-içi RFB portuna
        (kaynak sunar) bağlanır; ssh tüneli ve VNC oturumu kurulmaz. Kaynağın süreçleri ortak bağlantınındır (source_share.py).
        upstream_proc: ssh_argv ile açılmış, parolayla oturumu açık bağlantı (bkz. direct_login.py) — tünel yenisini açmaz, bunu kullanır.
        source_label: görüntünün o anki kaynağı (ör. "rdp" / "vnc") — masaüstü adına "-src:<ad>" olarak girer; tarayıcıya
        hangi yolla geldiğini bildirir (bkz. remote.desktop_name). Çekirdek adı yalnız taşır, anlamını bilmez."""
        self.source = (upstream, dim, session)
        self.on_source = local_upstream is not None
        ready_proc = upstream_proc
        if ready_proc is not None:
            self._tunnels.add(ready_proc)      # çoğaltıcı hiç bağlanmazsa stop() kapatsın

        async def tunnel(reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
            # Yerel uca yalnız çoğaltıcı bağlanır (tek bağlantı; cihazdaki x11vnc -once).
            nonlocal ready_proc
            proc, ready_proc = ready_proc, None
            logged_in = proc is not None
            if proc is None:
                proc = await asyncio.create_subprocess_exec(
                    *ssh_argv, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.DEVNULL, env=env)
                self._tunnels.add(proc)
            cfilter = None
            if vnc_password is not None:
                try:
                    if not logged_in:
                        await vncauth.upstream_login(proc.stdout, proc.stdin, vnc_password)
                    rest = await vncauth.serve_none(reader, writer)
                    cfilter = vncauth.ClientFilter()
                    if rest:
                        proc.stdin.write(cfilter.feed(rest))
                except (vncauth.VncAuthError, ConnectionError, OSError) as e:
                    self.login_error = e if isinstance(e, vncauth.VncAuthError) else vncauth.VncAuthError(4005, "vnc-closed")
                    log.info("%s: cihazdaki VNC sunucusuna oturum açılamadı: %s", self.name, self.login_error.reason)
                    if proc.returncode is None:
                        proc.kill()
                    self._tunnels.discard(proc)
                    writer.close()
                    return   # çoğaltıcı bağlanamaz, port yazmadan çıkar: start() login_error ile reddeder

            async def down():
                while data := await proc.stdout.read(65536):
                    writer.write(data)
                    await writer.drain()

            async def up():
                while data := await reader.read(65536):
                    proc.stdin.write(cfilter.feed(data) if cfilter else data)
                    await proc.stdin.drain()

            try:
                await _until_first_ends(down(), up())
            finally:
                if proc.returncode is None:
                    proc.kill()
                self._tunnels.discard(proc)
                writer.close()
                # Cihaz tarafı bitti (X yeniden başladı, ağ koptu, x11vnc çıktı): çoğaltıcı bunu fark edip
                # kendiliğinden çıkmıyor (2026-11-05 denendi), son kareyi sonsuza dek sunardı — yayın burada biter.
                if not self.ended:
                    log.info("%s: cihaz bağlantısı bitti, paylaşılan yayın kapanıyor (%s)", self.name, self.key[1])
                    asyncio.ensure_future(self.stop())

        if local_upstream is None:
            self._server = await asyncio.start_server(tunnel, "127.0.0.1", 0)
            local = self._server.sockets[0].getsockname()[1]
        else:
            # Eklenti ekran kaynağı yolu: çoğaltıcı doğrudan kaynağın konteyner-içi RFB portuna bağlanır (ssh tüneli/VNC oturumu
            # yok). Kaynak çıkınca (oturum bitti, bağlantı koptu) yayını ortak bağlantı kapatır (source_share.Share._watch_exit).
            local = local_upstream
        argv = ["x11vnc", "-reflect", f"127.0.0.1:{local}", "-localhost", "-shared", "-forever", "-viewonly",
                "-nopw", "-norc", "-nosel", "-nobell", "-q", "-wait", str(wait_ms), "-defer", str(wait_ms)]
        name = remote.desktop_name(dim, session, source_label)
        if name:
            # Masaüstü adı tarayıcıya üç şeyi taşır: gerçek çözünürlük (kutucuğun en-boy oranı), görüntünün kaynağı
            # («-src:», ör. rdp/vnc) ve konsolda oturum yoksa durum («-nosession»/«-remote:<kullanıcılar>» — bkz.
            # __main__._start_remote). Çözümleme ve biçim: remote.desktop_name + tarayıcı docker/rootfs/screen/index.html.
            argv += ["-desktop", name]
        if scale:
            argv += ["-scale", scale]
        if vnc_password is not None:
            # Windows: imleç zaten görüntünün içinde gelir (bkz. vncauth.UPSTREAM_DROP_ENCODINGS); çoğaltıcı ikincisini çizmesin.
            argv += ["-nocursor"]
        self._reflector = await asyncio.create_subprocess_exec(
            *argv, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT, env={"PATH": env["PATH"], "HOME": "/tmp"}, preexec_fn=_limit_nofile)
        seen = b""
        try:
            async with asyncio.timeout(REFLECT_START_TIMEOUT):
                while not (m := _PORT.search(seen)):
                    line = await self._reflector.stdout.readline()
                    if not line:
                        break
                    seen += line
        except TimeoutError:
            m = None
        if not m:
            await self.stop()
            if self.login_error is not None:   # asıl neden cihaz tarafında (parola, sunucu yanıt vermedi)
                raise FeedRefused(self.login_error.code, self.login_error.reason)
            hint = seen.decode(errors="replace").strip().splitlines()[-1:] or ["reflect"]
            raise FeedRefused(4005, hint[0].encode("ascii", "replace").decode()[:100])
        self.port = int(m.group(1))
        self.started = asyncio.get_running_loop().time()
        asyncio.ensure_future(self._watch())
        log.info("%s: paylaşılan yayın açıldı (%s, yerel %d)", self.name, self.key[1], self.port)

    async def _watch(self):
        """Çoğaltıcının çıktısını boşaltır (dolup takılmasın); çıkınca yayın biter."""
        proc = self._reflector
        while await proc.stdout.read(65536):
            pass
        await proc.wait()
        if not self.ended:
            log.info("%s: paylaşılan yayın bitti (%s, %d izleyici)", self.name, self.key[1], self.viewers)
        await self.stop()

    def track(self, writer: asyncio.StreamWriter) -> None:
        self._writers.add(writer)

    def untrack(self, writer: asyncio.StreamWriter) -> None:
        self._writers.discard(writer)

    async def stop(self) -> None:
        if self.ended:
            return
        self.ended = True
        self.wake()
        if self._reflector and self._reflector.returncode is None:
            self._reflector.kill()
        for proc in list(self._tunnels):
            if proc.returncode is None:
                proc.kill()
        share, self.share = self.share, None
        if share is not None:            # kaynağı başka yayın da kullanmıyorsa kapanır
            share.detach(self)
        if self._server:
            self._server.close()
        for w in list(self._writers):   # izleyicilerin çoğaltıcıya bağlantısı: köprü 4010 ile kapatır
            w.close()
        _forget(self)


# Küçükten büyüğe önizleme basamakları: küçük olan, büyüğünün açık yayınına katılabilir.
PREVIEW_STEPS = ("thumb", "thumb960", "thumb1366")

_feeds: dict[tuple[int, str], ScreenFeed] = {}


def _shared_key(device_id: int, profile: str, alone: bool = False) -> tuple[int, str]:
    """İstenen yayının anahtarı; kendisi açık değilken daha büyük bir önizleme basamağı açıksa onunki.

    alone: izleyici kutucuğunu küçülttü, büyük yayını o ana dek kendisi izliyordu — başka izleyicisi yoksa ona katılmaz (yoksa
    cihazdaki yük kutucuk küçülünce hiç azalmazdı)."""
    if profile in PREVIEW_STEPS:
        for step in PREVIEW_STEPS[PREVIEW_STEPS.index(profile):]:
            feed = _feeds.get((device_id, step))
            if feed is not None and not feed.ended and not (alone and step != profile and feed.viewers <= 1):
                return device_id, step
    return device_id, profile


def _forget(feed: ScreenFeed) -> None:
    if _feeds.get(feed.key) is feed:
        del _feeds[feed.key]


def active_count() -> int:
    """Cihaza açık (ya da açılmakta olan) paylaşılan yayın sayısı — eşzamanlı akış sınırına sayılır."""
    return len(_feeds)


def _smaller_previews(key: tuple[int, str]) -> list[ScreenFeed]:
    """Aynı cihazın daha küçük basamaktaki açık önizleme yayınları (büyüğü hazır olunca gereksizdirler)."""
    device_id, profile = key
    if profile not in PREVIEW_STEPS:
        return []
    feeds = (_feeds.get((device_id, step)) for step in PREVIEW_STEPS[:PREVIEW_STEPS.index(profile)])
    return [feed for feed in feeds if feed is not None and feed.ready.done() and not feed.ended]


def running_server(device_id: int) -> tuple[int, str | None, str | None] | None:
    """Cihazın ekran sunucusundan şu an görüntü alan bir yayını varsa onun (port, çözünürlük, oturum durumu)su: sunucu çalışıyor
    demektir, ikinci yayın ve müdahale denetim betiğini beklemeden bağlanabilir (bkz. direct_login.py)."""
    for (device, _profile), feed in _feeds.items():
        if device == device_id and feed.ready.done() and not feed.ended and not feed.on_source and feed.source:
            return feed.source
    return None


def _open(key: tuple[int, str], name: str, opener, measure=None, old: ScreenFeed | None = None) -> ScreenFeed:
    """Yeni yayını kurmaya başlar (sonuç feed.ready). old: yerine geçtiği açık yayın — yenisi hazır olunca kapanır, kurulamazsa
    yerinde kalır. measure: bkz. _recheck."""
    feed = ScreenFeed(key, name, opener, measure, renewing=old is not None)
    # Kendini yenileyen yayını kimse beklemez, bekleyen pencere de kapanmış olabilir: kurulamama hatası log'a «never retrieved» düşmesin.
    feed.ready.add_done_callback(lambda ready: ready.cancelled() or ready.exception())
    _feeds[key] = feed

    async def run():
        try:
            await opener(feed)
        except FeedRefused as e:
            await feed.stop()          # kurulamadan bırakılan ortak kaynak da kapansın
            feed.ready.set_exception(e)
        except Exception as e:  # noqa: BLE001 — beklenmeyen hata da bekleyenleri bırakmasın
            log.exception("%s: paylaşılan yayın kurulamadı", name)
            await feed.stop()
            feed.ready.set_exception(FeedRefused(4005, type(e).__name__))
        else:
            feed.ready.set_result(True)
            feed.rest()            # bekleyen izleyici join()'de iptal eder; kimse gelmezse yenilenen yayın açık kalmasın
            for replaced in ([old] if old is not None else []) + _smaller_previews(feed.key):
                replaced.moved = True
                await replaced.stop()   # tazelendi: eskisindeki izleyiciler 4010 ile yenisine geçer
            if measure is not None and feed.source and feed.source[2]:
                asyncio.ensure_future(_recheck(feed, opener, measure))
            if feed.share is not None and not feed.share.fits(feed):
                feed.renew()       # kurulurken kaynağın durumu değişti (kilitlendi / kilit açıldı)
            return
        if old is not None and not old.ended:
            _feeds.setdefault(key, old)   # izleyicileri duruyor: yeni gelen ona katılsın, akış sınırına sayılsın
            old.stages.tell(step="")

    asyncio.ensure_future(run())
    return feed


async def _recheck(feed: ScreenFeed, opener, measure) -> None:
    """Konsolda oturum yokken durumu cihazda yeniden ölçer (measure(basamak) → port, çözünürlük, oturum durumu); değiştiyse
    yayını yeniler. Ölçülemezse (cihaz meşgul, ağ yavaş) yayına dokunulmaz: cihaz gerçekten gittiyse tünel kendisi biter."""
    while True:
        await asyncio.sleep(NO_SESSION_RECHECK_SECONDS)
        if feed.ended:
            return
        if feed.viewers <= 0 or _feeds.get(feed.key) is not feed:
            continue   # kapanmak üzere ya da yerine yenisi kuruluyor
        try:
            state = await measure(feed.key[1])
        except FeedRefused:
            continue
        except Exception:  # noqa: BLE001 — denetim yayını düşürmesin
            log.exception("%s: oturum durumu ölçülemedi", feed.name)
            continue
        if feed.ended:
            return
        if _feeds.get(feed.key) is not feed or not feed.outdated(*state):
            continue
        log.info("%s: oturum durumu değişti (%s → %s), yayın yenileniyor", feed.name, feed.source[2], state[2] or "oturum açık")
        try:
            await _open(feed.key, feed.name, opener, measure, feed).ready
        except FeedRefused:
            continue   # eskisi yerinde duruyor (bkz. _open)
        return         # yenisi gerekiyorsa kendi denetimini kurdu


async def join(device_id: int, profile: str, fresh: bool, name: str, opener, alone: bool = False, measure=None,
               listener: link_stage.Listener | None = None) -> ScreenFeed:
    """Yayına izleyici olarak katılır (yoksa kurar). opener(feed): yayını başlatan eşyordam (bkz. __main__);
    basamak feed.key[1]'dir (istenenden büyük olabilir — bkz. _shared_key). measure: konsolda oturum yokken durumu
    yeniden ölçen eşyordam (bkz. _recheck). listener: yayının adımlarını izleyen pencere (link_stage.py) — ayrılırken
    feed.stages.unlisten ile bırakılır.

    Hata: FeedRefused. Dönen yayından ayrılırken leave() çağrılmalı.
    """
    key = _shared_key(device_id, profile, alone)
    feed = _feeds.get(key)
    old = None
    if feed is not None and fresh and feed.ready.done():
        old, feed = feed, None
    if feed is None or feed.ended:
        feed = _open(key, name, opener, measure, old)
    if listener is not None:
        feed.stages.listen(listener)
    await asyncio.shield(feed.ready)
    feed.viewers += 1
    feed.wake()
    return feed


def leave(feed: ScreenFeed) -> None:
    feed.viewers -= 1
    if feed.viewers <= 0:
        feed.rest()


async def _expire(feed: ScreenFeed) -> None:
    feed.wake()
    if feed.viewers <= 0 and not feed.ended:
        log.info("%s: paylaşılan yayın kapatıldı (izleyici kalmadı, %s)", feed.name, feed.key[1])
        await feed.stop()
