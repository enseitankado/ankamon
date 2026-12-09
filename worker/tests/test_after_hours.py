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

"""Açık kalan cihaz anomalisi: mesai saati hesapları, tespit (kayıt açma/kapama/yeniden açma, dışlama, aynı cihazın iki MAC'i)
ve toplu bildirim (metin, günlük sınır). python3 -m unittest discover -s worker/tests"""

import datetime
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon import facility_hours as fh  # noqa: E402
from ankamon.anomaly import after_hours  # noqa: E402
from ankamon.tasks import ntfy_after_hours as notify  # noqa: E402

TZ = datetime.timezone(datetime.timedelta(hours=3))
SPLIT = {"mode": "split", "weekday": {"open": "08:00", "close": "17:00"}, "weekend": None}


def at(day, hh, mm=0):
    """2026-12-07 Pazartesi; day = ayın günü."""
    return datetime.datetime(2026, 12, day, hh, mm, tzinfo=TZ)


class WorkHoursTest(unittest.TestCase):
    def setUp(self):
        self.cfg = fh.parse_work_hours(SPLIT)

    def test_parse(self):
        self.assertEqual(self.cfg, {"same": False, "weekday": (480, 1020), "weekend": None})
        same = fh.parse_work_hours({"mode": "same", "weekday": {"open": "07:30", "close": "18:00"}})
        self.assertEqual(same["weekend"], (450, 1080))
        self.assertIsNone(fh.parse_work_hours(None))
        self.assertIsNone(fh.parse_work_hours({"mode": "same", "weekday": {"open": "17:00", "close": "08:00"}}))
        self.assertIsNone(fh.parse_work_hours({"mode": "same", "weekday": {"open": "8", "close": "17:00"}}))
        bad_weekend = fh.parse_work_hours({"mode": "split", "weekday": {"open": "08:00", "close": "17:00"},
                                           "weekend": {"open": "25:00", "close": "13:00"}})
        self.assertIsNone(bad_weekend["weekend"])   # bozuk hafta sonu = kapalı

    def test_periods(self):
        c = self.cfg
        self.assertTrue(fh.is_open(c, at(9, 12), TZ))
        self.assertIsNone(fh.off_hours_start(c, at(9, 12), TZ))
        self.assertEqual(fh.off_hours_start(c, at(9, 18), TZ), at(9, 17))
        self.assertEqual(fh.next_opening(c, at(9, 18), TZ), at(10, 8))
        self.assertEqual(fh.off_hours_start(c, at(10, 3), TZ), at(9, 17))
        # Hafta sonu kapalı: Cuma kapanışından Pazartesi açılışına tek dönem.
        self.assertEqual(fh.off_hours_start(c, at(12, 10), TZ), at(11, 17))
        self.assertEqual(fh.off_hours_start(c, at(14, 7), TZ), at(11, 17))
        self.assertEqual(fh.next_opening(c, at(12, 10), TZ), at(14, 8))
        self.assertFalse(fh.is_open(c, at(9, 17), TZ))     # kapanış anı mesai dışıdır

    def test_notify_day_starts_at_opening(self):
        c = self.cfg
        self.assertEqual(fh.notify_day_start(c, at(9, 18), TZ), at(9, 8))
        self.assertEqual(fh.notify_day_start(c, at(10, 3), TZ), at(9, 8))     # gece yarısı sıfırlanmaz
        self.assertEqual(fh.notify_day_start(c, at(12, 10), TZ), at(12, 8))   # kapalı gün: hafta içi açılış saati
        self.assertEqual(fh.notify_day_start(c, at(14, 7), TZ), at(13, 8))

    def test_weekend_hours_and_same(self):
        c = fh.parse_work_hours(dict(SPLIT, weekend={"open": "09:00", "close": "13:00"}))
        self.assertEqual(fh.off_hours_start(c, at(12, 14), TZ), at(12, 13))
        self.assertEqual(fh.off_hours_start(c, at(12, 8, 30), TZ), at(11, 17))
        self.assertEqual(fh.notify_day_start(c, at(12, 8, 30), TZ), at(11, 8))
        same = fh.parse_work_hours({"mode": "same", "weekday": {"open": "08:00", "close": "17:00"}})
        self.assertEqual(fh.off_hours_start(same, at(12, 18), TZ), at(12, 17))

    def test_describe(self):
        self.assertEqual(fh.describe_work_hours(self.cfg), "Hafta içi 08:00–17:00 · Hafta sonu kapalı")
        self.assertEqual(fh.describe_work_hours(fh.parse_work_hours({"mode": "same", "weekday": {"open": "08:00", "close": "16:30"}})),
                         "Her gün 08:00–16:30")
        self.assertEqual(fh.describe_work_hours(None), "tanımlı değil")


class _Result:
    def __init__(self, rows):
        self.rows = rows

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return self.rows


class FakeConn:
    """detect'in sorgularına sabit yanıt: SQL metnine göre seçer."""

    def __init__(self, now, work_hours, watch, assets, records):
        self.now, self.work_hours, self.watch, self.assets, self.records = now, work_hours, watch, assets, records

    def execute(self, sql, params=None):
        if "now()" in sql and "FROM" not in sql:
            return _Result([{"now": self.now}])
        if "'organization'" in sql:
            return _Result([{"value": {"work_hours": self.work_hours}}])
        if "'after_hours_watch'" in sql:
            return _Result([{"value": self.watch}] if self.watch is not None else [])
        if "FROM anomalies" in sql:
            return _Result(self.records)
        if "FROM net_devices n" in sql:
            return _Result(self.assets)
        raise AssertionError(sql)


def asset(mac, **kw):
    base = {"mac": mac, "ip": "192.0.2.10", "net_online": False, "state_changed_at": None, "scan_at": None, "log_at": None,
            "device_id": None, "device_online": None, "probe_at": None, "wired": False, "name": "Varlık " + mac[-2:],
            "network": "Tesis ağı"}
    base.update(kw)
    return base


def record(mac, started, ended=None, device_id=None):
    return {"host": mac, "device_id": device_id, "device_name": "Varlık " + mac[-2:], "started_at": started, "ended_at": ended,
            "detail": {"text": "Mesai dışında açık"}}


M = "00:00:5e:00:53:{:02x}".format


class DetectTest(unittest.TestCase):
    def setUp(self):
        # Sınama makinesinin saat dilimi ne olursa olsun yerel hesap TZ'de yapılsın.
        self._orig = (fh._local, fh._at)
        fh._local = lambda t, tz: t.astimezone(tz or TZ)
        fh._at = lambda day, minute, tz: datetime.datetime.combine(day, datetime.time(minute // 60, minute % 60), tzinfo=tz or TZ)

    def tearDown(self):
        fh._local, fh._at = self._orig

    def run_detect(self, now, assets, records=(), watch=None, hours=SPLIT):
        watch = {"enabled": True, "excluded_macs": [M(2)]} if watch is None else watch
        found, scopes = after_hours.detect(FakeConn(now, hours, watch, list(assets), list(records)), None)
        self.assertEqual(scopes, [])
        return {f["host"]: f for f in found}

    def test_new_records_after_grace(self):
        now = at(9, 18)
        fresh = now - datetime.timedelta(minutes=2)
        found = self.run_detect(now, [
            asset(M(1), net_online=True, scan_at=fresh, state_changed_at=at(9, 7, 50)),        # gün boyu açık
            asset(M(2), net_online=True, scan_at=fresh),                                        # dışlandı
            asset(M(3), device_id=7, device_online=False, log_at=fresh),                        # yönetilen, kapalı
            asset(M(4), device_id=8, wired=True, probe_at=fresh, device_online=True),          # aynı cihaz: kablolu
            asset(M(5), device_id=8, net_online=True, scan_at=fresh, state_changed_at=at(9, 17, 50)),   # ve Wi-Fi
            asset(M(6), net_online=True, scan_at=now - datetime.timedelta(minutes=20)),         # eski kanıt
            asset(M(9), log_at=fresh),                                                          # yalnız log
        ])
        self.assertEqual(sorted(found), [M(1), M(4), M(9)])
        self.assertEqual(found[M(1)]["started_at"], at(9, 17, 30))      # denetimin başladığı an
        self.assertEqual(found[M(4)]["device_id"], 8)
        self.assertIsNone(found[M(1)]["ended_at"])
        self.assertEqual(found[M(9)]["detail"]["sources"], ["log"])
        self.assertIn("kapanış 17:00", found[M(1)]["detail"]["text"])

    def test_nothing_during_grace_or_business_hours(self):
        a = asset(M(1), net_online=True, scan_at=at(9, 17, 20))
        self.assertEqual(self.run_detect(at(9, 17, 25), [a]), {})
        a = asset(M(1), net_online=True, scan_at=at(9, 11, 58))
        self.assertEqual(self.run_detect(at(9, 12), [a]), {})

    def test_closing(self):
        now = at(10, 8, 5)       # Perşembe, mesai başladı
        found = self.run_detect(now, [asset(M(1), net_online=True, scan_at=now)], [record(M(1), at(9, 17, 30))])
        self.assertEqual(found[M(1)]["ended_at"], at(10, 8))
        self.assertEqual(found[M(1)]["detail"]["end_reason"], "mesai başladı")
        # Gece kapanan cihaz: son görülme anında biter.
        now = at(9, 22)
        found = self.run_detect(now, [asset(M(1), net_online=False, log_at=at(9, 21, 10))], [record(M(1), at(9, 17, 30))])
        self.assertEqual(found[M(1)]["ended_at"], at(9, 21, 10))
        # Dışlanan varlık ve kapatılan denetim: o an biter.
        found = self.run_detect(now, [asset(M(2), net_online=True, scan_at=now)], [record(M(2), at(9, 17, 30))])
        self.assertEqual(found[M(2)]["ended_at"], now)
        found = self.run_detect(now, [], [record(M(1), at(9, 17, 30))], hours=None)
        self.assertEqual(found[M(1)]["ended_at"], now)

    def test_open_record_continues_and_rejoin(self):
        now = at(9, 20)
        a = asset(M(1), net_online=True, scan_at=now)
        found = self.run_detect(now, [a], [record(M(1), at(9, 17, 30))])
        self.assertIsNone(found[M(1)]["ended_at"])
        self.assertEqual(found[M(1)]["started_at"], at(9, 17, 30))
        # Kısa süre görülmeyip kapanan kayıt yeniden açılır.
        found = self.run_detect(now, [a], [record(M(1), at(9, 17, 30), ended=at(9, 19, 45))])
        self.assertEqual((found[M(1)]["started_at"], found[M(1)]["ended_at"]), (at(9, 17, 30), None))
        # Uzun aradan sonra yeni kayıt.
        found = self.run_detect(now, [a], [record(M(1), at(9, 17, 30), ended=at(9, 18))])
        self.assertEqual((found[M(1)]["started_at"], found[M(1)]["ended_at"]), (now, None))

    def test_record_from_previous_period_closes_and_new_one_opens(self):
        now = at(9, 18)
        a = asset(M(1), net_online=True, scan_at=now, state_changed_at=at(9, 7))
        conn = FakeConn(now, SPLIT, {"enabled": True}, [a], [record(M(1), at(8, 17, 30))])
        found = after_hours.detect(conn, None)[0]
        self.assertEqual([(f["started_at"], f["ended_at"]) for f in found],
                         [(at(8, 17, 30), at(9, 8)), (at(9, 17, 30), None)])

    def test_disabled(self):
        a = asset(M(1), net_online=True, scan_at=at(9, 18))
        self.assertEqual(self.run_detect(at(9, 18), [a], watch={"enabled": False}), {})
        self.assertEqual(self.run_detect(at(9, 18), [a], watch={}), {})


class NotifyTest(unittest.TestCase):
    def test_is_due(self):
        now = at(9, 20)
        self.assertTrue(notify.is_due(0, None, now))
        self.assertFalse(notify.is_due(1, now - datetime.timedelta(hours=1), now))
        self.assertTrue(notify.is_due(1, now - datetime.timedelta(hours=2), now))
        self.assertFalse(notify.is_due(3, now - datetime.timedelta(hours=5), now))
        # Denetim 17:30'da başladı: ilk bildirim 17:40'tan önce gitmez (bütün açık cihazlar bir kez görülsün).
        self.assertFalse(notify.is_due(0, None, at(9, 17, 35), at(9, 17, 30)))
        self.assertTrue(notify.is_due(0, None, at(9, 17, 40), at(9, 17, 30)))

    def test_compose(self):
        cfg = fh.parse_work_hours(SPLIT)
        now = at(9, 19, 40)
        rows = [{"name": "Bilişim sınıfı", "started_at": at(9, 17, 30)}, {"name": "Kütüphane PC", "started_at": at(9, 19, 5)}]
        title, body = notify.compose(rows, cfg, now, 2, at(9, 17, 31), "Ankamon: ", "Gece nöbeti")
        self.assertEqual(title, "Ankamon: 2 cihaz mesai dışında açık")
        self.assertIn("Mesai dışında açık kalan 2 cihaz", body)
        self.assertIn("• Bilişim sınıfı (", body)
        self.assertIn("• Kütüphane PC (", body)
        self.assertIn(", yeni)", body)
        self.assertIn("2. bildirimi", body)
        self.assertIn("Kural: Gece nöbeti", body)
        _, last = notify.compose(rows, cfg, now, 3, None, "", "k")
        self.assertIn("son bildirimi", last)

    def test_compose_same_name_shows_ip(self):
        # Aynı imajdan kurulmuş bilgisayarlar aynı adı taşır: bildirimde IP ile ayrılır; tekil adda IP yazılmaz.
        cfg = fh.parse_work_hours(SPLIT)
        rows = [{"name": "LAB-PC", "ip": "192.0.2.11", "started_at": at(9, 17, 30)},
                {"name": "LAB-PC", "ip": "192.0.2.12", "started_at": at(9, 17, 30)},
                {"name": "Kütüphane PC", "ip": "192.0.2.13", "started_at": at(9, 17, 30)}]
        _, body = notify.compose(rows, cfg, at(9, 18), 1, None, "", "k")
        self.assertIn("• LAB-PC (192.0.2.11, ", body)
        self.assertIn("• LAB-PC (192.0.2.12, ", body)
        self.assertNotIn("192.0.2.13", body)

    def test_compose_truncates(self):
        cfg = fh.parse_work_hours(SPLIT)
        rows = [{"name": f"Çok uzun adlı bir cihaz {i:03d}", "started_at": at(9, 17, 30)} for i in range(300)]
        title, body = notify.compose(rows, cfg, at(9, 18), 1, None, "", "k")
        self.assertIn("300 cihaz", title)
        self.assertLessEqual(len(body.encode()), notify._BODY_LIMIT)
        shown = body.count("\n• ")
        self.assertIn(f"… ve {300 - shown} cihaz daha", body)


if __name__ == "__main__":
    unittest.main()
