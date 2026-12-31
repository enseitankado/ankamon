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

"""Ekran bağlantısının yol değiştirmesi (kullanıcı isteği 2026-12-31): kaynağın yayınlar arasında paylaşılması, kilitlenince yedek yola
geçilmesi (screen/source_share), ekran sunucusuna doğrudan bağlanma (direct_login), adım bildirimi (link_stage) ve müdahalenin yol seçimi."""

import asyncio
import gc
import os
import sys
import types
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from ankamon.screen import __main__ as bridge  # noqa: E402
from ankamon.screen import direct_login, link_stage, shared_feed, source_share, vncauth  # noqa: E402


class FakeHandle:
    """Eklentinin ekran kaynağı tutamağı (ör. RDP gölge)."""
    source, port, dim = "rdp", 5999, "1920x1080"

    def __init__(self, paused=False, procs=()):
        self.paused, self.procs, self.closed, self._listeners = paused, list(procs), False, []

    def watch(self, listener):
        self._listeners.append(listener)

    def turn(self, paused):
        self.paused = paused
        for listener in self._listeners:
            listener()

    async def close(self):
        self.closed = True


class SourceShareTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        for store in (shared_feed._feeds, source_share._shares, source_share._locks, source_share._reserved, source_share._refused):
            store.clear()
        self.handles = []
        patch = mock.patch.object(source_share, "SETTLE_SECONDS", 0.02)
        patch.start()
        self.addCleanup(patch.stop)

    async def _source(self):
        self.handles.append(FakeHandle())
        await asyncio.sleep(0.01)
        return self.handles[-1]

    async def _join(self, profile="thumb", source=None, patience=0):
        async def opener(feed):
            share = await source_share.acquire(1, feed, source or self._source, patience)
            feed.on_source = share is not None and not share.paused
        return await shared_feed.join(1, profile, False, "cihaz", opener)

    def _now(self, profile="thumb"):
        return shared_feed._feeds[(1, profile)]

    async def test_feeds_of_a_device_share_one_source(self):
        a, b = await asyncio.gather(self._join("thumb"), self._join("view"))
        self.assertEqual(len(self.handles), 1)
        self.assertTrue(a.on_source and b.on_source and source_share.in_use(1))
        await a.stop()
        self.assertFalse(self.handles[0].closed)
        await b.stop()
        await asyncio.sleep(0)
        self.assertTrue(self.handles[0].closed)
        self.assertFalse(source_share.in_use(1))

    async def test_locked_computer_moves_the_feed_and_unlock_brings_it_back(self):
        first = await self._join()
        self.handles[0].turn(True)
        await asyncio.sleep(0.06)
        second = self._now()
        self.assertIsNot(first, second)
        self.assertTrue(first.ended and first.moved, "izleyiciler beklemeden yeniden bağlanmalı")
        self.assertFalse(second.on_source)
        self.assertFalse(self.handles[0].closed, "kaynak kenarda beklemeli")
        self.handles[0].turn(False)
        await asyncio.sleep(0.06)
        self.assertTrue(self._now().on_source)
        self.assertEqual(len(self.handles), 1, "kilit açılınca yeni bağlantı kurulmamalı")

    async def test_short_flicker_is_told_but_does_not_move_the_feed(self):
        feed, told = await self._join(), []
        feed.stages.listen(told.append)
        self.handles[0].turn(True)
        self.handles[0].turn(False)
        await asyncio.sleep(0.05)
        self.assertIs(self._now(), feed)
        self.assertEqual([(s["paused"], s["step"]) for s in told], [(True, "wait"), (False, "")])

    async def test_failed_backup_keeps_the_paused_feed_and_it_resumes(self):
        self.errors = []
        asyncio.get_running_loop().set_exception_handler(lambda _loop, context: self.errors.append(context["message"]))

        async def opener(feed):
            share = await source_share.acquire(1, feed, self._source)
            if share.paused and feed.renewing:
                raise shared_feed.FeedRefused(4004, "yok")
            feed.on_source = True
        feed = await shared_feed.join(1, "thumb", False, "cihaz", opener)
        self.handles[0].turn(True)
        await asyncio.sleep(0.05)
        self.assertIs(self._now(), feed)
        self.assertFalse(feed.ended or self.handles[0].closed)
        gc.collect()
        self.assertEqual(self.errors, [], "kimsenin beklemediği yenileme hatası log'a düşmemeli")
        self.handles[0].turn(False)
        await asyncio.sleep(0.05)
        self.assertIs(self._now(), feed, "görüntü aynı bağlantıdan geri gelir, yayın yenilenmez")

    async def test_control_takes_the_source_and_gives_it_back(self):
        feed = await self._join()
        await source_share.reserve(1)
        self.assertTrue(feed.ended and feed.moved and self.handles[0].closed)
        during = await self._join()
        self.assertFalse(during.on_source)
        self.assertEqual(len(self.handles), 1, "müdahale sürerken kaynak denenmez")
        await during.stop()
        source_share.release(1)
        self.assertTrue((await self._join()).on_source)
        self.assertEqual(len(self.handles), 2)

    async def test_preview_after_control_waits_for_the_source(self):
        await source_share.reserve(1)
        asyncio.get_running_loop().call_later(0.1, source_share.release, 1)
        self.assertTrue((await self._join(patience=2)).on_source)
        await source_share.reserve(1)              # başkasının müdahalesi sürüyor: beklenir ama sonsuza dek değil
        self.assertFalse((await self._join(patience=0.1)).on_source)
        source_share.release(1)

    async def test_waiting_feed_does_not_repeat_a_failed_attempt(self):
        tried = []

        async def none():
            tried.append(1)
            await asyncio.sleep(0.02)
        a, b = await asyncio.gather(self._join("thumb", none), self._join("view", none))
        self.assertFalse(a.on_source or b.on_source)
        self.assertEqual(len(tried), 1)

    async def test_ended_source_ends_its_feeds_without_haste(self):
        gone = asyncio.get_running_loop().create_future()
        handle = FakeHandle(procs=[types.SimpleNamespace(wait=lambda: gone)])

        async def source():
            return handle
        feed = await self._join(source=source)
        gone.set_result(0)
        await asyncio.sleep(0.02)
        self.assertTrue(feed.ended and handle.closed)
        self.assertFalse(feed.moved)


class DirectLoginTest(unittest.IsolatedAsyncioTestCase):
    async def _race(self, direct_after, direct_result, patience=0.02, prepare_after=0.03, error=None):
        self.prepared = []

        async def direct():
            await asyncio.sleep(direct_after)
            return direct_result

        async def prepare():
            self.prepared.append("başladı")
            await asyncio.sleep(prepare_after)
            self.prepared.append("bitti")
            if error:
                raise error
            return "hazır"
        return await direct_login.race(direct(), prepare, patience)

    async def test_running_server_is_used_without_the_check_script(self):
        self.assertEqual(await self._race(0, "süreç"), ("süreç", None))
        self.assertEqual(self.prepared, [])

    async def test_failed_login_starts_the_script_at_once(self):
        began = asyncio.get_running_loop().time()
        self.assertEqual(await self._race(0, None, patience=5), (None, "hazır"))
        self.assertLess(asyncio.get_running_loop().time() - began, 1)

    async def test_slow_login_may_still_win_and_the_script_is_not_cut(self):
        self.assertEqual(await self._race(0.04, "süreç", prepare_after=0.08), ("süreç", None))
        await asyncio.sleep(0.1)
        self.assertEqual(self.prepared, ["başladı", "bitti"])

    async def test_script_error_reaches_the_caller(self):
        with self.assertRaises(shared_feed.FeedRefused):
            await self._race(1, "süreç", error=shared_feed.FeedRefused(4004, "yok"))

    async def _login(self, results, seconds=2.0):
        """results: her denemede upstream_login'in sonucu (None başarı, hata yükseltilir; liste bitince sonuncusu yinelenir)."""
        self.procs = []

        async def spawn(*_argv, **_kw):
            proc = types.SimpleNamespace(stdin=None, stdout=None, returncode=None)
            proc.kill = lambda: setattr(proc, "returncode", -9)
            self.procs.append(proc)
            return proc

        async def upstream_login(*_a):
            result = results[min(len(self.procs), len(results)) - 1]
            if result is not None:
                raise result
        with mock.patch.object(direct_login.asyncio, "create_subprocess_exec", spawn), mock.patch.object(direct_login, "GAP_SECONDS", 0.005), \
                mock.patch.object(vncauth, "upstream_login", upstream_login):
            return await direct_login.login(["ssh"], {}, "x", seconds)

    async def test_waits_for_the_restarting_server(self):
        proc = await self._login([ConnectionResetError(), vncauth.VncAuthError(4005, "vnc-closed"), None])
        self.assertIs(proc, self.procs[2])
        self.assertEqual([p.returncode for p in self.procs], [-9, -9, None], "başarısız denemelerin süreci kalmamalı")

    async def test_refusal_is_not_repeated(self):
        for error in (vncauth.VncAuthError(4005, "vnc-password"), vncauth.VncAuthError(4012, "vnc-blocked")):
            self.assertIsNone(await self._login([error]))
            self.assertEqual(len(self.procs), 1)

    async def test_gives_up_when_the_server_keeps_closing(self):
        self.assertIsNone(await self._login([vncauth.VncAuthError(4005, "vnc-closed")], seconds=30))
        self.assertEqual(len(self.procs), direct_login.MAX_QUICK_CLOSES)


class LinkStageTest(unittest.TestCase):
    def test_whole_state_is_sent_and_repeats_are_not(self):
        stages, early, late = link_stage.Stages(), [], []
        stages.listen(early.append)
        stages.tell(step="source", source="rdp")
        stages.tell(source="rdp")
        stages.tell(step="login")
        stages.listen(late.append)
        stages.unlisten(early.append)          # başka bir nesne: yok sayılır
        self.assertEqual(early, [{"step": "source", "source": "rdp"}, {"step": "login", "source": "rdp"}])
        self.assertEqual(late, early[-1:])


class ControlPathTest(unittest.IsolatedAsyncioTestCase):
    """Müdahale en az bekletecek yolu seçer."""

    def setUp(self):
        for store in (shared_feed._feeds, source_share._shares, source_share._locks, source_share._reserved, bridge._recent_control):
            store.clear()
        self.addCleanup(setattr, bridge, "_streams", bridge._streams)
        self.calls = []

    async def _open(self, source=True, server=None, resume="0", recent=None):
        """source: kaynağın yanıtı (bkz. _control_source). server: ekran sunucusunun hatası. recent: (kaç sn önce, port[, görüntüsüz])."""
        sock = bridge.ScreenSocket.__new__(bridge.ScreenSocket)
        closed = []

        async def control_source(*_a, wait_unlock=False):
            self.calls.append("kaynakta kal" if wait_unlock else "kaynak")
            return True if wait_unlock else source

        async def control_server(_id, _device, _user, _env, _target, port, resuming):
            self.calls.append(("sunucu", port, resuming))
            if server:
                raise server
        sock.__dict__.update(listener=None, vnc_passwords=("a", "b"), screen_source=object(), ws_connection=object(),
                             _control_source=control_source, _control_server=control_server, get_argument=lambda _n, _d=None: resume,
                             close=lambda code=None, reason=None: closed.append((code, reason)))
        if recent:
            bridge._recent_control[("ali", 1)] = bridge.RecentControl(asyncio.get_running_loop().time() - recent[0], *recent[1:])
        await sock._open_private(1, {"name": "cihaz"}, "ali", {}, "root@cihaz")
        return closed

    async def test_unwatched_computer_starts_from_the_source(self):
        await self._open()
        self.assertEqual(self.calls, ["kaynak"])

    async def test_source_refused_falls_back_to_the_server(self):
        await self._open(source=False)
        self.assertEqual(self.calls, ["kaynak", ("sunucu", None, False)])

    async def test_locked_computer_is_not_asked_twice(self):
        await self._open(source=None)
        self.assertEqual(self.calls, ["kaynak", ("sunucu", bridge.VNC_CONSOLE_PORT, False)])
        self.calls.clear()
        self.assertEqual(await self._open(source=None, server=shared_feed.FeedRefused(4006, "job 1")), [(4006, "job 1")])
        self.assertEqual(self.calls, ["kaynak", ("sunucu", bridge.VNC_CONSOLE_PORT, False)])

    async def test_watched_computer_goes_straight_to_the_server(self):
        source_share._shares[1] = object()
        await self._open()
        self.assertEqual(self.calls, [("sunucu", bridge.VNC_CONSOLE_PORT, False)])

    async def test_server_missing_takes_the_source_over(self):
        source_share._shares[1] = object()
        await self._open(server=shared_feed.FeedRefused(4006, "job 1"))
        self.assertEqual(self.calls, [("sunucu", bridge.VNC_CONSOLE_PORT, False), "kaynak"])

    async def test_locked_computer_without_a_server_waits_on_the_source(self):
        self.assertEqual(await self._open(source=None, server=shared_feed.FeedRefused(4004, "yok")), [])
        self.assertEqual(self.calls, ["kaynak", ("sunucu", bridge.VNC_CONSOLE_PORT, False), "kaynakta kal"])

    async def test_server_that_gave_no_picture_is_not_trusted_again(self):
        """Oturum yok ve ekran kapalı: sunucu parolayı kabul eder ama görüntü vermeden kapatır. Nedeni denetim betiği bildirir."""
        await self._open(source=False, recent=(1, 5900, 1))
        self.assertEqual(self.calls, ["kaynak", ("sunucu", None, False)])
        self.calls.clear()
        await self._open(resume="1", recent=(1, 5900, 1))      # sürdürülen müdahalede ilki, kapanmakta olan eski oturum olabilir
        await self._open(source=False, resume="1", recent=(1, 5900, 2))
        self.assertEqual(self.calls, [("sunucu", 5900, True), "kaynak", ("sunucu", None, True)])

    async def test_closed_browser_is_not_counted(self):
        before = bridge._streams
        sock = bridge.ScreenSocket.__new__(bridge.ScreenSocket)
        sock.ws_connection = None
        await sock._open_private(1, {"name": "cihaz"}, "ali", {}, "root@cihaz")
        self.assertEqual(bridge._streams, before)

    async def test_other_server_errors_are_reported(self):
        source_share._shares[1] = object()
        self.assertEqual(await self._open(server=shared_feed.FeedRefused(4012, "vnc-blocked")), [(4012, "vnc-blocked")])
        self.assertEqual(self.calls, [("sunucu", bridge.VNC_CONSOLE_PORT, False)])

    async def test_broken_control_resumes_on_the_server(self):
        await self._open(resume="1", recent=(1, None))
        self.assertEqual(self.calls, [("sunucu", bridge.VNC_CONSOLE_PORT, True)])

    async def test_resume_needs_a_recent_control(self):
        await self._open(resume="1")
        await self._open(resume="1", recent=(bridge.RESUME_WINDOW_SECONDS + 1, 5900))
        self.assertEqual(self.calls, ["kaynak", "kaynak"], "kaydı olmayan ya da eskimiş müdahale sürdürme sayılmaz")

    async def test_running_feed_tells_the_port(self):
        async def opener(feed):
            feed.source = (5901, None, None)
        await shared_feed.join(1, "view", False, "cihaz", opener)
        await self._open()
        self.assertEqual(self.calls, [("sunucu", 5901, False)])


if __name__ == "__main__":
    unittest.main()
