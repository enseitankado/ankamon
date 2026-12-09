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

"""İşlemci sıcaklığı anomalisi: eşik cihazın grubundaki DİĞER cihazların ortalamasının %25 üzeri (kullanıcı isteği
2026-12-09); grup son 30 günde ölçümsüzse ölçüm olan son 30 gün; disk kuralı kendi ortalamasında kalır.
python3 -m unittest discover -s worker/tests"""

import datetime
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.anomaly import temp_high as th  # noqa: E402

TZ = datetime.timezone(datetime.timedelta(hours=3))
NOW = datetime.datetime(2026, 12, 8, 8, 30, tzinfo=TZ)


class _Result:
    def __init__(self, rows):
        self.rows = rows

    def fetchall(self):
        return self.rows

    def fetchone(self):
        return self.rows[0] if self.rows else None


class FakeConn:
    """Sorguyu metnindeki işaretle tanır; geriye dönük (son 30 çevrim içi gün) sorgusunun çağrılarını sayar."""

    def __init__(self, groups, hourly, online=None, samples=(), devices=(), known=()):
        self.groups, self.hourly, self.online = groups, hourly, online
        self.samples, self.devices, self.known = list(samples), list(devices), list(known)
        self.online_calls = []

    def execute(self, sql, params=None):
        if "now() AS now" in sql:
            return _Result([{"now": NOW}])
        if "net_device_group_members" in sql:
            return _Result([{"device_id": d, "group_id": g, "name": n} for d, g, n in self.groups])
        if "days AS" in sql:
            self.online_calls.append(sorted(params["devices"]))
            return _Result([self.online] if self.online else [])
        if "AS total" in sql:
            wanted = set(params["devices"])
            return _Result([{"device_id": d, "total": avg * hours, "hours": hours}
                            for d, (avg, hours) in self.hourly.items() if d in wanted])
        if "metrics_5m" in sql:
            wanted = set(params["devices"])
            return _Result([r for r in self.samples if r["device_id"] in wanted])
        if "FROM anomalies" in sql:
            return _Result(self.known)
        if "AS name" in sql:
            return _Result(self.devices)
        raise AssertionError("beklenmeyen sorgu: " + sql[:80])


BOARDS = 10   # varlık grubu no (yalnız sınama verisi)
LAB = 20


def _groups(*extra):
    return [("1", BOARDS, "Akıllı Tahtalar"), ("2", BOARDS, "Akıllı Tahtalar"), ("3", BOARDS, "Akıllı Tahtalar"),
            *extra]


class GroupReferenceTest(unittest.TestCase):
    def test_peers_pooled_without_self(self):
        # 1 kendi ortalaması düşük (göreli k10temp); 2 ve 3'ün saatlik ölçümleri tek havuzda: (40·30 + 30·10) / 40.
        conn = FakeConn(_groups(), {"1": (28.0, 100), "2": (40.0, 30), "3": (30.0, 10)})
        ref = th.cpu_rule.references(conn, ["1"])["1"]
        self.assertAlmostEqual(ref["average"], 37.5)
        self.assertEqual(ref["ratio"], 1.25)
        self.assertEqual(ref["detail"], {"group": "Akıllı Tahtalar", "group_id": BOARDS, "group_devices": 2})
        self.assertIn("«Akıllı Tahtalar» grubunun ortalaması 37,5 °C (2 cihaz, son 30 gün)", ref["phrase"])
        self.assertEqual(conn.online_calls, [])

    def test_falls_back_to_last_online_days(self):
        # Diğerlerinin son 30 günde 24 saatten az ölçümü var: ölçüm olan son 30 takvim günü.
        online = {"total": 36.0 * 200, "hours": 200, "devices": 2,
                  "first_at": datetime.datetime(2026, 6, 1, 9, tzinfo=TZ),
                  "last_at": datetime.datetime(2026, 7, 10, 15, tzinfo=TZ)}
        conn = FakeConn(_groups(), {"1": (30.0, 50), "2": (40.0, 5)}, online=online)
        ref = th.cpu_rule.references(conn, ["1"])["1"]
        self.assertAlmostEqual(ref["average"], 36.0)
        self.assertIn("ölçüm olan son 30 gün: 01.06.2026–10.07.2026", ref["phrase"])
        self.assertEqual(conn.online_calls, [["2", "3"]])

    def test_no_reference(self):
        # Grupsuz cihaz; grubunda yalnız kendisi olan cihaz; diğerlerinin hiç (yeterli) ölçümü olmayan grup.
        conn = FakeConn([("9", LAB, "Örnek Lab"), *_groups()], {"2": (40.0, 5)})
        self.assertEqual(th.cpu_rule.references(conn, ["8", "9", "1"]), {})

    def test_multiple_groups_prefers_most_measured_peers(self):
        conn = FakeConn(_groups(("1", LAB, "Örnek Lab"), ("4", LAB, "Örnek Lab")),
                        {"2": (40.0, 30), "3": (36.0, 30), "4": (20.0, 100)})
        ref = th.cpu_rule.references(conn, ["1"])["1"]
        self.assertEqual(ref["detail"]["group"], "Akıllı Tahtalar")
        self.assertAlmostEqual(ref["average"], 38.0)
        # Son 30 günün ortalaması geriye dönükten önce gelir, cihaz sayısı az olsa da.
        online = {"total": 50.0 * 300, "hours": 300, "devices": 5,
                  "first_at": NOW - datetime.timedelta(days=90), "last_at": NOW - datetime.timedelta(days=40)}
        conn = FakeConn([("1", BOARDS, "Akıllı Tahtalar"), ("2", BOARDS, "Akıllı Tahtalar"),
                         ("1", LAB, "Örnek Lab"), ("4", LAB, "Örnek Lab")],
                        {"4": (30.0, 40)}, online=online)
        self.assertEqual(th.cpu_rule.references(conn, ["1"])["1"]["detail"]["group"], "Örnek Lab")

    def test_disk_rule_keeps_own_average(self):
        conn = FakeConn(_groups(), {"1": (30.0, 24), "2": (50.0, 100), "3": (31.0, 23)})
        refs = th.disk_rule.references(conn, ["1", "2", "3"])
        self.assertEqual(sorted(refs), ["1", "2"])
        self.assertEqual((refs["1"]["average"], refs["1"]["ratio"], refs["1"]["phrase"]), (30.0, 1.3, "ortalaması 30,0 °C"))


def _series(device_id, start, values):
    return [{"device_id": device_id, "time": start + i * th.BUCKET, "v": v} for i, v in enumerate(values)]


class DetectTest(unittest.TestCase):
    def setUp(self):
        self.devices = [{"device_id": "1", "id": 1, "host": "tahta-1", "name": "Tahta 1"}]
        self.hourly = {"1": (28.2, 128), "2": (36.0, 600), "3": (35.6, 400)}   # grup ortalaması ≈ 35,8 → eşik ≈ 44,8

    def test_load_below_group_limit_is_not_an_anomaly(self):
        # Kendi ortalaması 28,2 °C (eşik 36,6): 08:00'deki 38,7 °C'lik 15 dk'lık yük eski kuralda anomaliydi.
        start = NOW - datetime.timedelta(minutes=30)
        conn = FakeConn(_groups(), self.hourly, devices=self.devices,
                        samples=_series("1", start, [30, 37.5, 38.7, 38.1, 37.9, 31, 30]))
        found, scopes = th.cpu_rule.detect(conn, NOW - datetime.timedelta(hours=1))
        self.assertEqual(found, [])
        self.assertEqual([s[0] for s in scopes], ["tahta-1"])

    def test_above_group_limit_for_15_minutes(self):
        start = NOW - datetime.timedelta(minutes=40)
        conn = FakeConn(_groups(), self.hourly, devices=self.devices,
                        samples=_series("1", start, [40, 46, 47.5, 48, 45.2, 41, 40]))
        found, _ = th.cpu_rule.detect(conn, NOW - datetime.timedelta(hours=1))
        self.assertEqual(len(found), 1)
        a = found[0]
        self.assertEqual((a["started_at"], a["ended_at"]),
                         (start + th.BUCKET, start + 5 * th.BUCKET))
        d = a["detail"]
        self.assertEqual((d["peak_c"], d["average_c"], d["limit_c"], d["group"], d["group_devices"]),
                         (48.0, 35.8, 44.8, "Akıllı Tahtalar", 2))
        self.assertEqual(d["text"], "En yüksek 48,0 °C — «Akıllı Tahtalar» grubunun ortalaması 35,8 °C "
                                    "(2 cihaz, son 30 gün), eşik 44,8 °C")


class EvaluateTest(unittest.TestCase):
    def test_scan_uses_group_limit(self):
        conn = FakeConn(_groups(), {"2": (36.0, 600), "3": (35.6, 400)})
        r = th.cpu_rule.evaluate({"value": "38700"}, {"device": {"device_id": 1}, "conn": conn})
        self.assertIs(r["anomaly"], False)
        self.assertEqual(r["detail"]["limit_c"], 44.8)
        self.assertTrue(r["summary"].startswith("Şu an 38,7 °C — «Akıllı Tahtalar» grubunun ortalaması"))

    def test_scan_without_group(self):
        conn = FakeConn([], {})
        r = th.cpu_rule.evaluate({"value": "60000"}, {"device": {"device_id": 1}, "conn": conn})
        self.assertIsNone(r["anomaly"])
        self.assertIn("karşılaştırılacak grup yok", r["summary"])


if __name__ == "__main__":
    unittest.main()
