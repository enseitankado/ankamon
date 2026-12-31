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

"""Ekran kaynağından (ör. RDP gölge) süren müdahale (kullanıcı isteği 2026-12-31): bilgisayar kilitlenince ne olduğu, kaynağın her durumda
geri bırakılması ve görüntü vermeyen ekran sunucusunun tanınması (screen/__main__.py _control_source, _leave_paused_source, _pump)."""

import asyncio
import os
import sys
import types
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from ankamon.screen import __main__ as bridge  # noqa: E402
from ankamon.screen import direct_login, link_stage, remote, source_share  # noqa: E402


class Handle:
    source, dim = "rdp", "1920x1080"

    def __init__(self, port, paused=False):
        self.port, self.paused, self.closed, self._listeners = port, paused, False, []

    def watch(self, listener):
        self._listeners.append(listener)

    def turn(self, paused):
        self.paused = paused
        for listener in list(self._listeners):
            listener()

    async def close(self):
        self.closed = True


class ControlSourceTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        for store in (source_share._shares, source_share._locks, source_share._reserved, source_share._refused, bridge._recent_control):
            store.clear()
        self.links = []           # kaynağın RFB portu: bağlantılar test bitene dek açık kalır
        self.server = await asyncio.start_server(lambda _r, w: self.links.append(w), "127.0.0.1", 0)
        self.addAsyncCleanup(self._stop)
        self.handle = Handle(self.server.sockets[0].getsockname()[1])
        self.closed, self.told = [], []
        for patch in (mock.patch.object(source_share, "SETTLE_SECONDS", 0.02), mock.patch.object(bridge, "_record", lambda *_a: None)):
            patch.start()
            self.addCleanup(patch.stop)

    async def _stop(self):
        self.sock.on_close()
        for link in self.links:
            link.close()
        self.server.close()

    def _socket(self, source_open=None):
        async def opened(*_a):
            return self.handle
        sock = self.sock = bridge.ScreenSocket.__new__(bridge.ScreenSocket)

        def close(code=None, reason=None):
            self.closed.append((code, reason))
            sock.ws_connection = None
        stages = link_stage.Stages()
        stages.listen(self.told.append)
        sock.__dict__.update(stages=stages, ws_connection=object(), vnc_passwords=("a", "b"), screen_source=object(), close=close,
                             _source_open=source_open or opened)
        return sock

    def _control(self, sock, **kw):
        return sock._control_source(1, {"name": "cihaz"}, "ali", {}, "root@cihaz", False, **kw)

    @staticmethod
    def _login(answers, asked=None):
        """Ekran sunucusunun yanıtı: yanıt veriyorsa oturumu açık bir süreç, vermiyorsa None."""
        proc = types.SimpleNamespace(returncode=None)
        proc.kill = lambda: setattr(proc, "returncode", -9)

        async def login(*_a):
            if asked is not None:
                asked.append(proc)
            return proc if answers else None
        return mock.patch.object(direct_login, "login", login)

    async def test_locked_computer_continues_on_the_server(self):
        asked = []
        with self._login(True, asked):
            self.assertTrue(await self._control(self._socket()))
            self.handle.turn(True)
            self.assertEqual((self.told[-1]["paused"], self.told[-1]["step"]), (True, "wait"), "pencere hemen öğrenmeli")
            await asyncio.sleep(0.06)
        self.assertEqual(self.closed, [(4010, "locked")])
        self.assertEqual(asked[0].returncode, -9, "yoklama süreci kalmamalı")

    async def test_locked_computer_without_a_server_stays_and_says_so(self):
        with self._login(False):
            self.assertTrue(await self._control(self._socket()))
            self.handle.turn(True)
            await asyncio.sleep(0.06)
            self.assertEqual(self.closed, [])
            self.assertEqual((self.told[-1]["paused"], self.told[-1]["step"]), (True, ""))
            self.handle.turn(False)
        self.assertEqual((self.told[-1]["paused"], self.told[-1]["step"]), (False, ""))
        self.assertFalse(self.handle.closed)

    async def test_unlocked_while_the_server_is_asked(self):
        async def login(*_a):
            self.handle.turn(False)
            await asyncio.sleep(0.05)
        with mock.patch.object(direct_login, "login", login):
            await self._control(self._socket())
            self.handle.turn(True)
            await asyncio.sleep(0.12)
        self.assertEqual(self.closed, [])

    async def test_lock_while_the_control_is_being_recorded_is_not_missed(self):
        """Komut loguna yazılırken kilitlenen bilgisayar: değişiklik, kaynağı izleyen daha kurulmadan olur."""
        with self._login(True), mock.patch.object(bridge, "_record", lambda *_a: setattr(self.handle, "paused", True)):
            await self._control(self._socket())
            self.assertTrue(self.told[-1]["paused"])
            await asyncio.sleep(0.06)
        self.assertEqual(self.closed, [(4010, "locked")])

    async def test_locked_from_the_start(self):
        self.handle.paused = True
        self.assertIsNone(await self._control(self._socket()), "çağıran ekran sunucusunu denemeli")
        await asyncio.sleep(0)
        self.assertTrue(self.handle.closed)
        self.assertEqual(source_share._reserved, {})
        self.assertTrue(await self._control(self._socket(), wait_unlock=True))
        self.assertEqual((self.told[-1]["paused"], self.told[-1]["step"]), (True, ""))

    async def test_browser_leaving_while_the_source_opens(self):
        cut = []

        async def slow(*_a):
            try:
                await asyncio.sleep(30)
            except asyncio.CancelledError:
                cut.append(1)
                raise
        sock = self._socket(slow)
        control = asyncio.ensure_future(self._control(sock))
        await asyncio.sleep(0.02)
        self.assertEqual(source_share._reserved, {1: 1})
        sock.ws_connection = None
        sock.on_close()
        self.assertTrue(await asyncio.wait_for(control, 1), "başka yol denenmemeli")
        self.assertEqual((cut, source_share._reserved), ([1], {}), "yarım davet kesilmeli, kaynak önizlemeye açılmalı")

    async def test_failed_source_is_released(self):
        async def fails(*_a):
            return None
        self.assertFalse(await self._control(self._socket(fails)))
        self.assertEqual(source_share._reserved, {})

    async def test_source_that_crashes_counts_as_refused(self):
        sock = self._socket()
        del sock.__dict__["_source_open"]

        async def broken(*_a):
            raise OSError("golge-rdp yok")
        sock.screen_source, sock.ext_script = types.SimpleNamespace(open=broken), "start.ps1"
        with self.assertLogs("ankamon.screen", "ERROR"):
            self.assertFalse(await self._control(sock))
        self.assertEqual(source_share._reserved, {})


class FruitlessServerTest(unittest.IsolatedAsyncioTestCase):
    """Ekran sunucusu parolayı kabul edip görüntü vermeden kapatıyor."""

    async def _pump(self, sent=b"", session=None, fruitless=0):
        out, err = asyncio.StreamReader(), asyncio.StreamReader()
        out.feed_data(sent)
        out.feed_eof()
        err.feed_eof()

        async def wait():
            return 0

        async def write_message(_data, binary=False):
            self.assertTrue(binary)
        sock, closed = bridge.ScreenSocket.__new__(bridge.ScreenSocket), []
        sock.__dict__.update(proc=types.SimpleNamespace(stdout=out, stderr=err, wait=wait), ws_connection=object(), vnc_passwords=("a", "b"),
                             session_state=session, fruitless=fruitless, write_message=write_message,
                             close=lambda code=None, reason=None: closed.append((code, reason)))
        await sock._pump("cihaz")
        return sock.fruitless, closed

    async def test_closing_without_a_picture_is_counted(self):
        self.assertEqual(await self._pump(), (1, [(4005, "vnc-closed")]))
        self.assertEqual(await self._pump(fruitless=1), (2, [(4005, "vnc-closed")]))

    async def test_picture_clears_the_count(self):
        self.assertEqual((await self._pump(b"x" * bridge.NO_PICTURE_BYTES, fruitless=1))[0], 0)

    async def test_no_session_is_told_as_such(self):
        self.assertEqual((await self._pump(session="nosession"))[1], [(remote.CLOSE_NO_SESSION, "nodisplay")])


if __name__ == "__main__":
    unittest.main()
