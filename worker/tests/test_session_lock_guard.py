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

"""Oturum kilidi bekçisi (ankamon/session_lock_guard.py): kilitlenen oturumun bağlantıları kesilir; yalnız «runs_while_locked» bildiren
akış kilitliyken sürer ve yalnız kilitlenmeden önce açtığı adres için yenilenir (kullanıcı isteği 2026-12-29).
tornado ister (yoksa atlanır): python3 -m unittest worker/tests/test_session_lock_guard.py"""

import asyncio
import hashlib
import os
import sys
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

try:
    from ankamon import ext, session_lock_guard as guard
    from ankamon.screen import scope_guard
except ImportError as exc:
    raise unittest.SkipTest(f"tornado kurulu değil: {exc}")

OPEN, LOCKED = (True, set(), False), (True, set(), True)
KINDS = {"wifi": {"feature": "wifi", "consent": False, "runs_while_locked": True},
         "wififrames": {"feature": "wifi", "consent": False},
         "metin": {"feature": "wifi", "runs_while_locked": "evet"}}   # yalnız gerçek true sayılır


class Request:
    def __init__(self, path):
        self.path = path


class Handler:
    def __init__(self, path, token="t"):
        self.request, self.token = Request(path), token
        self.ws_connection, self.closed, self.status = object(), None, None

    def get_cookie(self, name):
        return self.token

    def get_argument(self, name, default=None):
        return default

    def close(self, code, reason):
        self.closed, self.ws_connection = code, None

    def set_status(self, code):
        self.status = code

    def finish(self, text=""):
        pass


def sid(token="t"):
    return hashlib.sha256(token.encode()).hexdigest()


class GuardTest(unittest.TestCase):
    def setUp(self):
        self.sessions = {}
        for target, name, value in ((guard, "_live_sessions", self._live), (guard, "features_of", scope_guard.features_of),
                                    (guard, "runs_while_locked", scope_guard.runs_while_locked), (ext, "_screen_kinds", KINDS)):
            patch = mock.patch.object(target, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        guard._tracked.clear()
        guard._opened_unlocked.clear()

    def _live(self, ids):
        return None if self.sessions is None else {i: self.sessions[i] for i in ids if i in self.sessions}

    def check(self, *paths, token="t"):
        handlers = [Handler(p, token) for p in paths]
        for h in handlers:
            guard._tracked[h] = sid(token)
        guard.check_now()
        return [h.closed for h in handlers]

    def may(self, path, token="t"):
        return asyncio.run(guard._may_open(sid(token), path))

    def test_kilitte_yalniz_bildiren_akis_surer(self):
        paths = ["/screen/ws/wifi/7", "/screen/ws/wififrames/7", "/screen/ws/metin/7", "/screen/ws/7", "/screen/ws/taskmgr/7",
                 "/screen/ws/chat/7", "/screen/ws/wifi/7/ek"]
        self.sessions[sid()] = LOCKED
        self.assertEqual(self.check(*paths), [None] + [4401] * 6)
        self.sessions[sid()] = OPEN
        self.assertEqual(self.check(*paths), [None] * 7)

    def test_kapanan_oturumda_hepsi_kesilir(self):
        self.assertEqual(self.check("/screen/ws/wifi/7", "/screen/ws/7"), [4401, 4401])

    def test_kilitliyken_alinan_yetki_keser(self):
        self.sessions[sid()] = (False, {"wifi"}, True)
        self.assertEqual(self.check("/screen/ws/wifi/7"), [None])
        self.sessions[sid()] = (False, set(), True)
        self.assertEqual(self.check("/screen/ws/wifi/7"), [4403])

    def test_veritabani_yokken_aciklara_dokunulmaz_yeni_acilmaz(self):
        self.sessions = None
        self.assertEqual(self.check("/screen/ws/7", "/screen/ws/wifi/7"), [None, None])
        self.assertFalse(self.may("/screen/ws/wifi/7"))

    def test_bildirim_yoksa_herkes_kesilir(self):   # web terminal süreci
        self.sessions[sid()] = LOCKED
        with mock.patch.object(guard, "runs_while_locked", None), mock.patch.object(guard, "features_of", None):
            self.assertEqual(self.check("/screen/ws/wifi/7", "/ws"), [4401, 4401])

    def test_kilitliyken_yalniz_onceden_acilan_yenilenir(self):
        self.sessions[sid()] = OPEN
        self.assertTrue(self.may("/screen/ws/wifi/7"))
        self.sessions[sid()] = LOCKED
        self.assertTrue(self.may("/screen/ws/wifi/7"))
        self.assertFalse(self.may("/screen/ws/wifi/8"))
        self.sessions[sid("b")] = LOCKED
        self.assertFalse(self.may("/screen/ws/wifi/7", "b"))   # başka oturumun açtığı sayılmaz

    def test_kapanan_oturumun_kaydi_silinir_es_zamanli_eklenen_kalir(self):
        self.sessions[sid()] = OPEN
        self.assertTrue(self.may("/screen/ws/wifi/7"))
        del self.sessions[sid()]
        self.sessions[sid("b")] = OPEN
        live = self._live

        def slow(ids):   # sorgu sürerken üçüncü bir oturum bağlanıyor
            guard._opened_unlocked[sid("c")] = {"/screen/ws/wifi/9"}
            return live(ids)

        with mock.patch.object(guard, "_live_sessions", slow):
            self.assertTrue(self.may("/screen/ws/wifi/7", "b"))
        self.assertEqual(set(guard._opened_unlocked), {sid("b"), sid("c")})

    def test_el_sikisma(self):   # install() sarmalayıcısı: reddedilen el sıkışma 403 alır, asıl işleyiciye ulaşmaz
        async def original(handler, *args, **kwargs):
            handler.status = 101

        ws = guard.tornado.websocket.WebSocketHandler
        with mock.patch.object(ws, "get", original), mock.patch.object(guard, "_installed", False), \
                mock.patch.object(guard, "_ensure_timer", lambda: None):
            guard.install()

            def shake(path, token="t"):
                h = Handler(path, token)
                asyncio.run(ws.get(h))
                return h.status, h in guard._tracked

            self.sessions[sid()] = LOCKED
            self.assertEqual(shake("/screen/ws/wifi/7"), (403, False))
            self.assertEqual(shake("/screen/ws/wifi/7", None), (403, False))
            self.sessions[sid()] = OPEN
            self.assertEqual(shake("/screen/ws/wifi/7"), (101, True))
            self.sessions[sid()] = LOCKED
            self.assertEqual(shake("/screen/ws/wifi/7"), (101, True))
            self.assertEqual(shake("/screen/ws/7"), (101, True))   # öbürleri nginx'te reddedilir; bekçi 3 sn'de keser


if __name__ == "__main__":
    unittest.main()
