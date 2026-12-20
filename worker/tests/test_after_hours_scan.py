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

"""Zamanlanmış mesai dışı taraması (anomaly/after_hours_scan) ve görev sonu bildirimi (tasks/user_schedules).
python3 -I worker/tests/test_after_hours_scan.py"""

import datetime
import os
import sys
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.anomaly import after_hours_scan as scan  # noqa: E402
from ankamon.tasks import user_schedules  # noqa: E402

NOW = datetime.datetime(2026, 12, 9, 20, 0, tzinfo=datetime.timezone(datetime.timedelta(hours=3)))
HOURS = {"same": True, "weekday": (480, 1020), "weekend": (480, 1020)}


def asset(n, device_id=None, name=None):
    return {"id": n, "mac": f"02:00:00:00:00:{n:02x}", "ip": f"192.0.2.{n}", "name": name or f"PC-{n}", "device_id": device_id,
            "network": "Ağ", "wired": True}


class FakeConn:
    def __init__(self, assets):
        self.assets, self.inserted = assets, []

    def execute(self, sql, args=()):
        if "INSERT INTO anomalies" in sql:
            self.inserted.append(args)
        rows = [{"now": NOW}] if "SELECT now()" in sql else self.assets
        return mock.Mock(fetchone=lambda: rows[0], fetchall=lambda: rows)


class ScanTest(unittest.TestCase):
    def run_scan(self, conn, params=None, hours=HOURS, is_open=False, watch=None, up=(1, 2)):
        lines = []
        with mock.patch.object(scan.facility_hours, "load_work_hours", return_value=hours), \
                mock.patch.object(scan.facility_hours, "is_open", return_value=is_open), \
                mock.patch.object(scan.after_hours, "load_watch", return_value=watch or {"enabled": False, "excluded": set()}), \
                mock.patch.object(scan.after_hours, "evidence", side_effect=lambda a, *_: (["scan"], NOW) if a["id"] in up else ([], None)):
            text = scan.run(conn, params or {}, lambda kind, msg: lines.append(msg))
        return text, lines

    def test_open_devices_listed_and_recorded(self):
        conn = FakeConn([asset(2), asset(1, 7, "Laboratuvar"), asset(3)])
        text, lines = self.run_scan(conn)
        self.assertEqual(text, "2 cihaz mesai dışında açık: Laboratuvar, PC-2")
        self.assertEqual(len(lines), 2)
        self.assertEqual([r[0] for r in conn.inserted], ["after_hours_on"] * 2)
        self.assertEqual(conn.inserted[0][4], conn.inserted[0][5])   # anlık kayıt: başladığı anda biter

    def test_watch_already_records(self):
        conn = FakeConn([asset(1)])
        self.run_scan(conn, watch={"enabled": True, "excluded": set()})
        self.assertEqual(conn.inserted, [])

    def test_excluded_and_managed_scope(self):
        conn = FakeConn([asset(1), asset(2, 5)])
        self.assertIn("1 cihaz", self.run_scan(conn, {"scope": "managed"})[0])
        text, _ = self.run_scan(conn, watch={"enabled": False, "excluded": {asset(1)["mac"], asset(2)["mac"]}})
        self.assertEqual(text, "Mesai dışında açık cihaz yok")

    def test_inside_hours_and_missing_hours(self):
        conn = FakeConn([asset(1)])
        self.assertIn("Mesai içinde", self.run_scan(conn, is_open=True)[0])
        self.assertEqual(conn.inserted, [])
        with self.assertRaises(RuntimeError):
            self.run_scan(conn, hours=None)
        self.assertIn("1 cihaz", self.run_scan(conn, {"hours": "always"}, hours=None)[0])

    def test_long_list_is_cut(self):
        text = scan.summary_text([asset(i) for i in range(1, 16)])
        self.assertTrue(text.startswith("15 cihaz") and text.endswith("ve 3 cihaz daha"))


class NotifyTextTest(unittest.TestCase):
    def test_texts(self):
        t = user_schedules.notify_text
        self.assertEqual(t({"schedule_name": "Gece", "status": "done", "summary": "3/3 cihazda\nbaşarılı", "note": None}),
                         ("Gece", "3/3 cihazda başarılı", ["white_check_mark"]))
        self.assertEqual(t({"schedule_name": "Gece", "status": "failed", "summary": "Hata: x", "note": None})[2], ["warning"])
        self.assertEqual(t({"schedule_name": "Gece", "status": None, "summary": None, "note": "Hedef yok"})[1], "Hedef yok")


if __name__ == "__main__":
    unittest.main()
