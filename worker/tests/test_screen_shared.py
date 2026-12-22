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
"""Ortak önizleme yayını (screen/shared_feed.join) ve varlık grubu yetkisi bekçisi (screen/scope_guard)."""

import asyncio
import types
import unittest
from unittest import mock

from ankamon import session_lock_guard
from ankamon.screen import scope_guard, shared_feed


class SharedPreviewTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        shared_feed._feeds.clear()
        self.opened = []

    async def _join(self, profile, fresh=False, device=1, alone=False):
        async def opener(feed):
            self.opened.append(feed.key)
        return await shared_feed.join(device, profile, fresh, "cihaz", opener, alone)

    async def test_small_tile_joins_larger_feed(self):
        big = await self._join("thumb960")
        small = await self._join("thumb")
        self.assertIs(big, small)
        self.assertEqual(self.opened, [(1, "thumb960")])
        self.assertEqual(big.viewers, 2)

    async def test_same_profile_opens_once_when_concurrent(self):
        a, b = await asyncio.gather(self._join("thumb"), self._join("thumb"))
        self.assertIs(a, b)
        self.assertEqual(len(self.opened), 1)

    async def test_larger_tile_replaces_the_smaller_feed(self):
        small = await self._join("thumb")
        other = await self._join("thumb", device=2)
        big = await self._join("thumb1366")
        await asyncio.sleep(0)
        self.assertEqual(self.opened, [(1, "thumb"), (2, "thumb"), (1, "thumb1366")])
        self.assertEqual((small.ended, other.ended), (True, False))   # küçüğün izleyicisi 4010 ile yeniden bağlanır…
        self.assertIs(await self._join("thumb"), big)                  # … ve büyüğe katılır

    async def test_shrunk_tile_leaves_the_larger_feed_only_if_alone(self):
        await self._join("thumb1366")
        self.assertEqual((await self._join("thumb", alone=True)).key, (1, "thumb"))
        await self._join("thumb1366", device=2)
        await self._join("thumb1366", device=2)
        self.assertEqual((await self._join("thumb", device=2, alone=True)).key, (2, "thumb1366"))

    async def test_view_and_chat_never_share_preview(self):
        await self._join("thumb1366")
        await self._join("view")
        await self._join("chat")
        self.assertEqual([k[1] for k in self.opened], ["thumb1366", "view", "chat"])

    async def test_fresh_renews_the_joined_feed(self):
        old = await self._join("thumb960")
        new = await self._join("thumb", fresh=True)
        await asyncio.sleep(0)
        self.assertIsNot(old, new)
        self.assertTrue(old.ended)
        self.assertEqual(self.opened, [(1, "thumb960"), (1, "thumb960")])

    async def test_ended_feed_is_not_joined(self):
        big = await self._join("thumb960")
        await big.stop()
        self.assertEqual((await self._join("thumb")).key, (1, "thumb"))


class _Handler:
    def __init__(self, path, control="0"):
        self.request = types.SimpleNamespace(path=path)
        self.ws_connection = object()
        self.control = control
        self.closed = None

    def get_argument(self, name, default):
        return self.control if name == "control" else default

    def close(self, code, reason):
        self.closed = code


class ScopeGuardTest(unittest.TestCase):
    def _run(self, handlers, rows, unconsented=()):
        with mock.patch.object(session_lock_guard, "_tracked", handlers), \
                mock.patch.object(scope_guard, "_load_unconsented", lambda s: set(unconsented) & set(s)), \
                mock.patch.object(scope_guard, "_load", lambda d, s: rows):
            return scope_guard.check_now()

    def test_need(self):
        self.assertEqual(scope_guard.need("/screen/ws/7", False), (7, scope_guard.READ))
        self.assertEqual(scope_guard.need("/screen/ws/7", True), (7, scope_guard.MANAGE))
        self.assertEqual(scope_guard.need("/screen/ws/perf/7", False), (7, scope_guard.READ))
        self.assertEqual(scope_guard.need("/screen/ws/chat/7", False), (7, scope_guard.MANAGE))
        # Eklenti uçlarını (ör. mic/cam) çekirdek adıyla bilmez: varsayılan Okuma; ext.manage_kinds "yönetme" derse Yönetme.
        self.assertEqual(scope_guard.need("/screen/ws/mic/7", False), (7, scope_guard.READ))
        with mock.patch.object(scope_guard.ext, "manage_kinds", lambda: {"mic", "cam"}):
            self.assertEqual(scope_guard.need("/screen/ws/mic/7", False), (7, scope_guard.MANAGE))   # ortam sesi/görüntüsü
            self.assertEqual(scope_guard.need("/screen/ws/cam/7", False), (7, scope_guard.MANAGE))
        self.assertIsNone(scope_guard.need("/screen/", False))

    def test_only_unauthorized_viewer_is_closed(self):
        kept, lost, free = _Handler("/screen/ws/7"), _Handler("/screen/ws/7"), _Handler("/screen/ws/7")
        n = self._run({kept: "a", lost: "b", free: "yönetici"}, [("a", 7, 1), ("b", 9, 3)])
        self.assertEqual((n, kept.closed, lost.closed, free.closed), (1, None, scope_guard.CLOSE_CODE, None))

    def test_no_grant_left_and_control_needs_manage(self):
        none, control = _Handler("/screen/ws/7"), _Handler("/screen/ws/7", "1")
        self._run({none: "a", control: "b"}, [("a", None, None), ("b", 7, 1)])
        self.assertEqual((none.closed, control.closed), (scope_guard.CLOSE_CODE, scope_guard.CLOSE_CODE))

    def test_withdrawn_consent_closes_only_screen_streams(self):
        screen, sound, perf, chat, other = (_Handler("/screen/ws/7"), _Handler("/screen/ws/audio/7"), _Handler("/screen/ws/perf/7"),
                                            _Handler("/screen/ws/chat/7"), _Handler("/screen/ws/7"))
        n = self._run({screen: "a", sound: "a", perf: "a", chat: "a", other: "b"}, None, {"a"})
        self.assertEqual(n, 2)
        self.assertEqual((screen.closed, sound.closed), (scope_guard.CONSENT_CLOSE_CODE,) * 2)
        self.assertEqual((perf.closed, chat.closed, other.closed), (None, None, None))

    def test_database_unreachable_keeps_connections(self):
        h = _Handler("/screen/ws/7")
        self.assertEqual(self._run({h: "a"}, None), 0)
        self.assertIsNone(h.closed)


if __name__ == "__main__":
    unittest.main()
