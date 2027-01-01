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

"""Ekran kaynağının (ör. RDP gölge) olmadığı bilgisayar (kullanıcı isteği 2027-01-02): yedek yolun denetim betiği aynı bağlantıda çalışır,
ret hatırlanır ve sonraki açılış beklemez, kaynak arka planda yeniden denenir (screen/source_share Attempt, remember, retry_behind;
köprü screen/__main__.py). Köprünün kendisi koşar; taklit olan cihaz bağlantıları ve çoğaltıcıdır."""

import asyncio
import os
import sys
import tempfile
import types
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon import ext, platforms  # noqa: E402
from ankamon.screen import __main__ as bridge  # noqa: E402
from ankamon.screen import direct_login, shared_feed, source_share, vncauth  # noqa: E402

READY = (0, b"PORT=5900\r\nDIM=1280x720\r\n", b"")


class Handle:
    source, dim, paused = "rdp", "1280x720", False

    def __init__(self, port):
        self.port, self.procs, self.closed = port, [], False

    async def close(self):
        self.closed = True


class Source:
    """Eklentinin ekran kaynağı. answers: her denemenin yanıtı (sonuncusu tekrarlanır)."""
    LABEL = "rdp"

    def __init__(self):
        self.answers, self.asked, self.handles = [], [], []

    async def open(self, _family, _script, _target, _env, _ssh, _password, control, attempt=None):
        self.asked.append(("müdahale" if control else "izleme", attempt.backup))
        answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        return await answer(attempt)

    async def works(self, _attempt):
        self.handles.append(Handle(self.port))
        return self.handles[-1]

    @staticmethod
    def refuses(result=READY, denied=True):
        """Kaynak olmuyor; result: aynı bağlantıda çalışan yedek betiğin sonucu. denied False: nedeni geçici."""
        async def answer(attempt):
            if attempt.backup:
                attempt.began()
                attempt.result = result
            if denied:
                attempt.refused()
        return answer


class SourceMemoryTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        for store in (shared_feed._feeds, source_share._shares, source_share._locks, source_share._reserved, source_share._refused,
                      source_share._refusals, source_share._behind, bridge._recent_control):
            store.clear()
        self.source, self.enabled, self.ssh, self.logins, self.socks = Source(), True, [], [], []
        self.ssh_answer, self.login_answer, self.held = READY, False, False
        self.open_ends = []                 # yerel RFB'nin sunucu ucu: süren bağlantı kapanmasın
        self.server = await asyncio.start_server(lambda _r, writer: self.open_ends.append(writer), "127.0.0.1", 0)
        self.port = self.source.port = self.server.sockets[0].getsockname()[1]
        script = tempfile.NamedTemporaryFile("w", suffix=".ps1", delete=False)
        script.write("# yorum\n'VNC' '@PW@' '@PW2@'\n")
        script.close()
        self.addCleanup(os.unlink, script.name)
        test = self

        async def start(feed, upstream, _wait, dim, _argv, _env, session=None, local_upstream=None, source_label=None, **_kw):
            feed.source, feed.on_source, feed.label = (upstream, dim, session), local_upstream is not None, source_label
            feed.port, feed.started = test.port, asyncio.get_running_loop().time()

        async def ssh(_sock, _target, command, _env, timeout=30):
            self.ssh.append(command)
            rc, out, err = self.ssh_answer
            return types.SimpleNamespace(returncode=rc), out, err

        async def login(argv, _env, _password, _seconds):
            self.logins.append(argv[argv.index("-W") + 1])
            return self._proc() if self.login_answer else None

        async def spawn(*argv, **_kw):
            self.logins.append(argv[argv.index("-W") + 1])
            return self._proc()
        device = {"ip": "192.0.2.20", "name": "cihaz", "os_family": "windows", "unenrolling": False, "ext_off": frozenset()}
        for patch in (mock.patch.object(bridge, "_lookup", lambda _id: (dict(device), "yonetici", "x")),
                      mock.patch.object(bridge, "_record", lambda *_a: None),
                      mock.patch.object(bridge, "_autoinstall", lambda *_a: (4004, "ultravnc")),
                      mock.patch.object(platforms, "unsupported_reason", lambda *_a: None),
                      mock.patch.object(platforms, "ext_screen_script", lambda *_a: script.name),
                      mock.patch.dict(os.environ, PLATFORMS_DIR=os.path.join(ROOT, "platforms")),
                      mock.patch.object(platforms, "_catalog", None),
                      mock.patch.object(vncauth, "passwords", lambda _id: ("Ab3dE6gH", "Zx9wV8uT")),
                      mock.patch.object(vncauth, "upstream_login", mock.AsyncMock()),
                      mock.patch.object(ext, "screen_source", lambda *_a: self.source if self.enabled else None),
                      mock.patch.object(shared_feed.ScreenFeed, "start", start),
                      mock.patch.object(bridge.ScreenSocket, "_ssh", ssh),
                      mock.patch.object(direct_login, "login", login),
                      mock.patch("asyncio.create_subprocess_exec", spawn)):
            patch.start()
            self.addCleanup(patch.stop)
        self.addAsyncCleanup(self._stop)

    async def _stop(self):
        for sock in self.socks:
            self._leave(sock)
        for feed in list(shared_feed._feeds.values()):
            await feed.stop()
        await asyncio.sleep(0)
        self.server.close()
        for writer in self.open_ends:
            writer.close()
        self.assertTrue(all(handle.closed for handle in self.source.handles), "açık kaynak kalmamalı")

    @staticmethod
    def _proc():
        ended = asyncio.Event()
        proc = types.SimpleNamespace(returncode=None, stdin=mock.Mock(), stdout=asyncio.StreamReader(), stderr=asyncio.StreamReader())

        def kill():
            proc.returncode = -9
            proc.stdout.feed_eof()
            proc.stderr.feed_eof()
            ended.set()

        async def wait():
            await ended.wait()
            return proc.returncode
        proc.kill, proc.wait = kill, wait
        return proc

    async def _open(self, **args):
        """Tarayıcının bir bağlantısı. closed: köprünün kapatma kodları, told: bildirilen adımlar."""
        sock = bridge.ScreenSocket.__new__(bridge.ScreenSocket)
        sock.closed, sock.told = [], []
        args = {"stages": "1", "q": "thumb", **args}

        def close(code=None, reason=None):
            sock.closed.append((code, reason))
            self._leave(sock)
        sock.__dict__.update(
            request=types.SimpleNamespace(headers={"X-Auth-User": "ali", "X-Auth-Control": "1"}), ws_connection=object(), close=close,
            get_argument=lambda name, default=None: args.get(name, default), set_nodelay=lambda _v: None,
            write_message=mock.AsyncMock(), _tell=lambda state: sock.told.append((state.get("step"), state.get("source"))))
        self.socks.append(sock)
        await sock.open("1")
        return sock

    @staticmethod
    def _leave(sock):
        if sock.ws_connection is not None:
            sock.ws_connection = None
            sock.on_close()

    async def _time_is_up(self):
        """Bekleme doldu: arka plandaki deneme şimdi yapılır. Sonuçlanınca ya da self.go'yu beklemeye başlayınca döner."""
        refusal = source_share._refusals[1]
        refusal.task.cancel()
        refusal.until = 0.0
        refusal.task = asyncio.ensure_future(source_share._retry(1, refusal))
        async with asyncio.timeout(3):
            while not refusal.task.done() and refusal.until == 0.0 and not self.held:
                await asyncio.sleep(0.002)
        return refusal

    def _held(self):
        """Yanıtı ancak self.go ile gelen deneme."""
        async def answer(attempt):
            self.held = True
            await self.go.wait()
            return await self.source.works(attempt)
        self.go = asyncio.Event()
        return answer

    def _feed(self, step="thumb"):
        return shared_feed._feeds.get((1, step))

    async def _close_all(self):
        for sock in self.socks:
            self._leave(sock)
        for feed in list(shared_feed._feeds.values()):
            await feed.stop()

    async def test_backup_is_prepared_in_the_same_connection_and_the_refusal_is_remembered(self):
        self.source.answers = [Source.refuses()]
        first = await self._open()
        self.assertEqual(self.source.asked, [("izleme", "'VNC' 'Ab3dE6gH' 'Zx9wV8uT'")])
        self.assertEqual(self.ssh, [], "denetim betiği için ikinci bağlantı açılmamalı")
        self.assertEqual((first.feed.label, first.feed.source), ("vnc", (5900, "1280x720", None)))
        self.assertEqual(first.told, [("source", "rdp"), ("prepare", "vnc"), ("login", "vnc"), ("", "vnc")])
        self.assertTrue(source_share.refused(1))
        await self._close_all()
        second = await self._open()
        self.assertEqual((len(self.source.asked), len(self.ssh)), (1, 1), "kaynak denenmeden doğrudan ekran sunucusu")
        self.assertEqual(second.told[0], ("prepare", "vnc"))
        self.assertEqual(second.feed.label, "vnc")

    async def test_closed_session_is_not_remembered(self):
        self.source.answers = [Source.refuses((0, b"PORT=5900\nSESSION=none\n", b""), denied=False), self.source.works]
        self.assertEqual((await self._open()).feed.source, (5900, None, "nosession"))
        await self._close_all()
        self.assertEqual((await self._open()).feed.label, "rdp", "oturum açılınca kaynak hemen kullanılmalı")
        self.assertEqual(self.ssh, [])

    async def test_source_comes_back_without_anyone_waiting(self):
        self.source.answers = [Source.refuses(), Source.refuses(), self.source.works]
        thumb, window = await self._open(), await self._open(q="view")
        old = thumb.feed
        refusal = await self._time_is_up()
        self.assertEqual((len(self.source.asked), refusal.hold), (2, 900), "yeni rette ara açılır")
        self.assertEqual((self._feed(), thumb.closed, window.closed), (old, [], []))
        refusal = await self._time_is_up()
        self.assertTrue(refusal.task.done() and old.ended and old.moved)
        self.assertEqual(self.source.asked[1:], [("izleme", None)] * 2, "arka plandaki deneme ekran sunucusuna dokunmaz")
        self.assertEqual((self._feed().label, self._feed("view").label), ("rdp", "rdp"))
        await asyncio.sleep(0.01)
        self.assertEqual((thumb.closed, window.closed), ([(shared_feed.CLOSE_FEED_ENDED, "feed")],) * 2, "pencere beklemeden yeniden bağlanır")
        self.assertEqual(([handle.closed for handle in self.source.handles], source_share.refused(1)), ([False], False))

    async def test_source_comes_back_while_the_computer_is_locked(self):
        async def locked(attempt):
            handle = await self.source.works(attempt)
            handle.paused = True
            return handle
        self.source.answers = [Source.refuses(), locked]
        await self._open()
        await self._time_is_up()
        self.assertEqual((self._feed().label, self._feed().share.handle), ("vnc", self.source.handles[0]),
                         "kilit ekranı sunucudan gelir, kaynak kenarda açık bekler")

    async def test_new_window_does_not_wait_for_the_attempt_behind(self):
        self.source.answers = [Source.refuses(), self._held()]
        await self._open()
        await self._time_is_up()
        self.assertEqual((source_share._behind, source_share.in_use(1)), ({1}, False))
        self.login_answer = True
        window = await self._open(q="view")
        self.assertEqual((window.feed.label, self.logins), ("vnc", ["127.0.0.1:5900"]))
        self.assertEqual(source_share._behind, {1}, "pencere açıldı, deneme hâlâ sürüyor")

    async def test_computer_nobody_watches_is_left_alone(self):
        self.source.answers = [Source.refuses()]
        await self._open()
        await self._close_all()
        refusal = await self._time_is_up()
        self.assertEqual((len(self.source.asked), refusal.task.done(), refusal.opener), (1, True, None))
        self.source.answers = [self.source.works]
        viewer = await self._open()         # süre çoktan doldu: görüntü beklemeden sunucudan, deneme hemen arkada
        self.assertEqual(viewer.feed.label, "vnc")
        await asyncio.wait({refusal.task}, timeout=3)
        self.assertEqual(self._feed().label, "rdp")

    async def test_attempt_that_finds_nobody_closes_the_source(self):
        self.source.answers = [Source.refuses(), self._held()]
        await self._open()
        refusal = await self._time_is_up()
        await self._close_all()
        self.go.set()
        await asyncio.wait({refusal.task}, timeout=3)
        await asyncio.sleep(0)
        self.assertEqual(([handle.closed for handle in self.source.handles], source_share.in_use(1)), ([True], False))

    async def test_setting_turned_off_meanwhile(self):
        self.source.answers = [Source.refuses()]
        viewer = await self._open()
        self.enabled = False
        refusal = await self._time_is_up()
        self.assertEqual((len(self.source.asked), viewer.closed, refusal.task.done(), refusal.hold), (1, [], False, 300))

    async def test_memory_never_leaves_a_computer_without_a_picture(self):
        for control, server_error in (({}, (4, b"", b"ultravnc-not-listening\r\n")), ({"control": "1"}, (127, b"", b""))):
            source_share.remember(1, lasting=True)
            self.ssh_answer, self.source.answers = server_error, [self.source.works]
            self.assertIn((await self._open(**control)).closed, ([(4005, "ultravnc-not-listening")], [(4004, "ultravnc")]))
            self.assertEqual(self.source.asked, [])
            again = await self._open(**control)
            self.assertEqual((len(self.source.asked), again.told[-1]), (1, ("", "rdp")), "ekran sunucusu da olmadı: kaynak yine denenmeli")
            await self._close_all()
            self.source.asked.clear()

    async def test_dropped_connection_is_tried_once_more(self):
        self.source.answers = [Source.refuses(result=None, denied=False)]
        self.assertEqual((await self._open()).feed.label, "vnc")
        self.assertEqual((len(self.ssh), source_share.refused(1)), (1, False))

    async def test_older_extension_is_asked_the_old_way(self):
        asked = []

        async def old_open(_family, _script, _target, _env, _ssh, _password, control):
            asked.append(control)
        self.source.open = old_open
        self.assertEqual((await self._open()).feed.label, "vnc")
        self.assertEqual((asked, len(self.ssh), source_share.refused(1)), ([False], 1, False))

    async def test_control_uses_the_backup_result(self):
        self.source.answers = [Source.refuses()]
        control = await self._open(control="1")
        self.assertEqual((self.source.asked[0][0], self.ssh, self.logins), ("müdahale", [], ["127.0.0.1:5900"]))
        self.assertEqual(control.told, [("source", "rdp"), ("prepare", "vnc"), ("login", "vnc"), ("", "vnc")])
        self.assertEqual(control.closed, [])

    async def test_control_of_a_refusing_computer_does_not_ask_the_source(self):
        source_share.remember(1, lasting=True)
        control = await self._open(control="1")
        self.assertEqual((self.source.asked, len(self.ssh), self.logins), ([], 1, ["127.0.0.1:5900"]),
                         "denetim betiği çalışır: kullanıcı uzak masaüstündeyse konsol değil onun ekranı gösterilir")
        self.assertEqual(control.told, [("prepare", "vnc"), ("login", "vnc"), ("", "vnc")])

    async def test_control_keeps_its_connection_when_the_source_returns(self):
        source_share.remember(1)
        self.login_answer, self.source.answers = True, [self.source.works]
        control = await self._open(control="1")
        await self._time_is_up()
        await asyncio.sleep(0)
        self.assertEqual((self.source.asked, [handle.closed for handle in self.source.handles], control.closed), ([("izleme", None)], [True], []))
        self.assertFalse(source_share.refused(1), "sonraki açılış kaynaktan başlamalı")

    async def test_control_that_wants_the_source_wins_over_the_attempt_behind(self):
        self.source.answers = [Source.refuses(), self._held()]
        viewer = await self._open()
        preview = viewer.feed
        await self._time_is_up()
        reserving = asyncio.ensure_future(source_share.reserve(1))
        await asyncio.sleep(0)
        self.go.set()
        await reserving
        self.assertEqual([handle.closed for handle in self.source.handles], [True], "iki bağlantı aynı anda açık kalmamalı")
        await asyncio.sleep(0.01)
        self.assertEqual((self._feed(), viewer.closed), (preview, []), "önizleme boşuna yenilenmez")
        source_share.release(1)


class HoldTest(unittest.IsolatedAsyncioTestCase):
    async def test_hold_grows_to_a_limit(self):
        source_share._refusals.clear()
        self.assertEqual([source_share.remember(1) for _ in range(5)], [300, 900, 2700, 3600, 3600])
        self.assertEqual(source_share.remember(2, lasting=True), 6 * 3600)
        source_share.forget(1)
        self.assertEqual((source_share.refused(1), source_share.refused(2)), (False, True))
        self.assertEqual(source_share.remember(1), 300)


if __name__ == "__main__":
    unittest.main()
