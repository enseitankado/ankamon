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

"""Oturum yoklaması görevi (kullanıcı isteği 2026-12-26): Windows cihazları arka planda yoklanır; yavaş cihaz döngüyü ve öteki cihazları
bekletmez, ayrıntı oturumdan seyrek okunur, zaman aşımı «yavaş» diye işaretlenir. Kapı ve veritabanı sahte."""
from __future__ import annotations

import os
import sys
import threading
import time
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ.setdefault("PLATFORMS_DIR", os.path.join(os.path.dirname(__file__), "..", "..", "platforms"))

from ankamon.tasks import session_probe as task  # noqa: E402


class _Conn:
    def __init__(self, ids):
        self.ids = ids

    def execute(self, sql, params=None):
        rows = [{"device_id": i, "ip": f"192.0.2.{i}"} for i in self.ids]
        return mock.Mock(fetchall=lambda: rows, fetchone=lambda: None)


def _ok(details):
    return {"ok": True, "user": "ali", "locked": False, "age": 5, "display": "", "details": details}


def _slow(details):
    return {"ok": False, "user": None, "locked": False, "error": "zaman aşımı", "timeout": True, "details": details}


class SessionProbeTaskTest(unittest.TestCase):
    def setUp(self):
        self.calls, self.stored, self.extras, self.failed = [], [], [], []
        self.slow = {}           # device_id → bitmesi beklenen olay
        self.timeouts = set()
        task._last, task._soon, task._fresh = 0.0, False, set()
        for box in (task._detail_due, task._pending, task._sound_pending):
            box.clear()
        while not task._done.empty():
            task._done.get_nowait()
        families = {1: "windows", 2: "windows", 9: "linux"}
        for p in (
            mock.patch.object(task, "_device_access", return_value=("root", "p")),
            mock.patch.object(task.whoami, "dynamic_concurrency", return_value=8),
            mock.patch.object(task.platforms, "families", side_effect=lambda conn, ids: {i: families[i] for i in ids}),
            mock.patch.object(task.platforms, "disabled_extensions", return_value=frozenset()),
            mock.patch.object(task.session_probe, "scripted", side_effect=lambda family, disabled: family == "windows"),
            mock.patch.object(task.session_probe, "probe_many", side_effect=self._probe),
            mock.patch.object(task.session_probe, "store", side_effect=lambda conn, i, *a: self.stored.append(i)),
            mock.patch.object(task.session_probe, "store_display"),
            mock.patch.object(task.session_probe, "store_extras", side_effect=lambda conn, i, r: self.extras.append(i)),
            mock.patch.object(task.session_probe, "store_failure", side_effect=lambda conn, i, r: self.failed.append(i)),
            mock.patch.object(task.device_sessions, "from_probe"),
            mock.patch.object(task, "_first_sound_read"),
            mock.patch.object(task, "BACKGROUND_WAIT_SECONDS", 0.3),
        ):
            p.start()
            self.addCleanup(p.stop)

    def _probe(self, devices, user, password, details=frozenset(), on_result=None, **kw):
        out = {}
        for d in sorted(devices, key=lambda d: d["device_id"] in self.slow):
            i = d["device_id"]
            self.calls.append((i, i in details))
            if i in self.slow:
                self.slow[i].wait(5)
            full = i in details or not on_result
            out[i] = _slow(full) if i in self.timeouts else _ok(full)
            if on_result:
                on_result(i, out[i])
        return out

    def _round(self, ids):
        task._last = 0.0         # aralık doldu
        started = time.monotonic()
        with mock.patch.object(task, "INTERVAL_SECONDS", 0):
            task.run(_Conn(ids))
        return time.monotonic() - started

    def test_slow_device_does_not_hold_the_others(self):
        self.slow[2] = threading.Event()
        self.assertLess(self._round([1, 2, 9]), 1.5)
        self.assertEqual(sorted(self.stored), [1, 9])
        self._round([1, 2, 9])
        self.assertEqual(sorted(self.stored), [1, 1, 9, 9])               # hızlı cihaz her tur yoklanır
        self.assertEqual([i for i, _d in self.calls].count(2), 1)         # süren yoklama yinelenmez
        self.slow[2].set()
        for _ in range(50):
            if 2 in self.stored:
                break
            time.sleep(0.02)
            task._collect(_Conn([]))
        self.assertIn(2, self.stored)
        self.assertEqual(task._pending, set())

    def test_details_follow_the_light_probe(self):
        self._round([1])
        self.assertEqual((self.calls, self.extras), ([(1, False)], []))   # yeni cihaz: önce yalnız oturum
        self._round([1])
        self.assertEqual((self.calls[-1], self.extras), ((1, True), [1]))
        self._round([1])
        self.assertEqual((self.calls[-1], self.extras), ((1, False), [1]))
        task._detail_due[1] = time.monotonic() - 1
        self._round([1])
        self.assertEqual(self.extras, [1, 1])

    def test_timeout_marks_slow_only_in_light_probe(self):
        self.timeouts.add(1)
        self._round([1])
        self.assertEqual(self.failed, [1])
        self._round([1])                                                  # ayrıntı yetişmedi: işaret değişmez, uzun ara
        self.assertEqual((self.calls[-1], self.failed), ((1, True), [1]))
        self.assertGreater(task._detail_due[1] - time.monotonic(), task.DETAIL_SECONDS)

    def test_crash_releases_devices(self):
        with mock.patch.object(task.session_probe, "probe_many", side_effect=RuntimeError("x")), self.assertLogs(task.log, "ERROR"):
            self._round([1])
        self.assertEqual(task._pending, set())

    def test_offline_device_forgets_detail_schedule(self):
        self._round([1])
        self._round([])
        self.assertEqual(task._detail_due, {})


if __name__ == "__main__":
    unittest.main()
