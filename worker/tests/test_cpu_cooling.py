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

"""İşlemci soğutması yetersiz (cpu_cooling_weak): yük altındaki ısınma aynı işlemci modelinden / kendi geçmişinden
belirgin fazla ya da ısıl kısma (kullanıcı isteği 2026-12-14; eski cpu_temp_high yerine).
python3 -m unittest discover -s worker/tests"""

import datetime
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.anomaly import cpu_cooling as cc  # noqa: E402

TZ = datetime.timezone(datetime.timedelta(hours=3))
NOW = datetime.datetime(2026, 12, 14, 12, 0, tzinfo=TZ)
I5 = "Intel(R) Core(TM) i5-7500 CPU @ 3.40GHz"


def _b(n, rise, temp=None, u=0.5):
    return {"n": n, "rise": rise, "temp": temp if temp is not None else 40 + rise, "u": u}


def _healthy(rise=20.0):
    """Boşta 40 °C, orta yükte `rise`, ağır yükte rise+8 °C ısınma; bol ölçüm."""
    return {0: _b(300, 0.0, 40.0, 0.05), 2: _b(60, rise), 3: _b(30, rise + 8)}


class ModelKeyTest(unittest.TestCase):
    def test_model_key_normalizes(self):
        self.assertEqual(cc.model_key(I5), "Intel Core i5-7500")
        self.assertEqual(cc.model_key("Intel(R) Core(TM) i5-7500 CPU @ 3.40GHz "), "Intel Core i5-7500")
        self.assertEqual(cc.model_key("AMD Ryzen 5 3400G with Radeon Vega Graphics"), "AMD Ryzen 5 3400G")
        self.assertIsNone(cc.model_key(None))

    def test_family_key(self):
        self.assertEqual(cc.family_key("Intel(R) Core(TM) i7-7700 CPU @ 3.60GHz"), "Intel Core 7. nesil")
        self.assertEqual(cc.family_key("Intel(R) Core(TM) i5-10400 CPU @ 2.90GHz"), "Intel Core 10. nesil")
        self.assertEqual(cc.family_key("Intel(R) Core(TM) i5-8250U CPU @ 1.60GHz"), "Intel Core 8. nesil mobil")
        self.assertEqual(cc.family_key("Intel(R) Pentium(R) CPU G4560 @ 3.50GHz"), "Intel Pentium G4xxx")
        self.assertEqual(cc.family_key("AMD Ryzen 5 3400G with Radeon Vega Graphics"), "AMD Ryzen 3000 serisi")
        self.assertEqual(cc.family_key("AMD A8-6500 APU with Radeon(tm) HD Graphics"), "AMD A8")
        self.assertIsNone(cc.family_key("Unknown CPU"))


class AssessTest(unittest.TestCase):
    def _devices(self, n, model=I5):
        return {str(i): {"model": model} for i in range(1, n + 1)}

    def test_outlier_in_same_model_opens(self):
        devices = self._devices(6)
        recent = {d: _healthy(20 + int(d) * 0.5) for d in devices}
        recent["6"] = _healthy(38.0)   # orta 38, ağır 46 °C — eşler ağırda 29,5 (×1,56)
        r = cc.assess(devices, recent, {}, {})
        self.assertTrue(r["6"]["open"])
        self.assertFalse(any(r[d]["open"] for d in "12345"))
        c = r["6"]["detail"]["cohort"]
        self.assertEqual((c["kind"], c["group"], c["devices"], c["load"]),
                         ("model", "Intel Core i5-7500", 5, "ağır yükte (%65–100)"))
        self.assertIn("aynı modeldeki 5 cihazın (Intel Core i5-7500) medyanı", r["6"]["reasons"][0])

    def test_busy_but_healthy_machine_is_not_flagged(self):
        # Eski kuralın yanlış alarmı: çok yük gören makine sıcak ama aynı yükte eşleri kadar ısınıyor.
        devices = self._devices(5)
        recent = {d: _healthy(20.0) for d in devices}
        recent["5"] = {0: _b(50, 0.0, 41.0), 3: _b(800, 28.5, 69.5, 0.95)}
        r = cc.assess(devices, recent, {}, {})
        self.assertFalse(r["5"]["open"])

    def test_small_difference_with_tight_peers_needs_absolute_excess(self):
        devices = self._devices(5)
        recent = {d: _healthy(20.0) for d in devices}
        recent["5"] = _healthy(24.0)   # z büyük (eşler aynı) ama 4 °C fark < 6 °C
        self.assertFalse(cc.assess(devices, recent, {}, {})["5"]["open"])

    def test_falls_back_to_family(self):
        devices = {"1": {"model": "Intel(R) Core(TM) i5-7500 CPU @ 3.40GHz"},
                   "2": {"model": "Intel(R) Core(TM) i7-7700 CPU @ 3.60GHz"},
                   "3": {"model": "Intel(R) Core(TM) i3-7100 CPU @ 3.90GHz"},
                   "4": {"model": "Intel(R) Core(TM) i5-7400 CPU @ 3.00GHz"}}
        recent = {"1": _healthy(40.0), "2": _healthy(21.0), "3": _healthy(19.0), "4": _healthy(20.0)}
        r = cc.assess(devices, recent, {}, {})
        self.assertTrue(r["1"]["open"])
        self.assertEqual(r["1"]["detail"]["cohort"]["kind"], "family")
        self.assertIn("aynı nesildeki 3 cihazın (Intel Core 7. nesil)", r["1"]["reasons"][0])

    def test_peer_comparison_uses_heaviest_common_load(self):
        devices = self._devices(4)
        recent = {"1": {0: _b(100, 0.0), 1: _b(40, 9.0), 2: _b(40, 25.0)},   # ağır yük yok
                  "2": _healthy(15.0), "3": _healthy(15.0), "4": _healthy(16.0)}
        c = cc.compare_peers("1", recent, list(devices))
        self.assertEqual((c["bin"], c["peers"], c["peer_rise"]), (2, 3, 15.0))

    def test_too_few_peers_without_history_is_not_evaluated(self):
        devices = self._devices(3)
        recent = {d: _healthy(20.0) for d in devices}
        self.assertEqual(cc.assess(devices, recent, {}, {}), {})

    def test_drift_from_own_history(self):
        devices = {"1": {"model": None}}
        recent = {"1": {2: _b(80, 29.0)}}
        base = {"1": {2: _b(200, 19.0)}}
        r = cc.assess(devices, recent, base, {})["1"]
        self.assertTrue(r["open"])
        self.assertEqual(r["detail"]["drift"], {"load": "orta yükte (%40–65)", "rise_c": 29.0, "base_rise_c": 19.0})
        self.assertIn("60–120 gün önce 19,0 °C idi", r["reasons"][0])

    def test_hysteresis_keeps_open_record(self):
        devices = {"1": {"model": None}}
        base = {"1": {2: _b(200, 20.0)}}
        r = cc.assess(devices, {"1": {2: _b(80, 25.0)}}, base, {})["1"]   # ×1,25, +5: açmaz ama sürdürür
        self.assertEqual((r["open"], r["keep"]), (False, True))
        r = cc.assess(devices, {"1": {2: _b(80, 21.0)}}, base, {})["1"]
        self.assertEqual((r["open"], r["keep"]), (False, False))

    def test_throttling(self):
        devices = self._devices(5)
        r = cc.assess(devices, {}, {}, {"1": 4, "2": 0, "3": 0, "4": 0, "5": 0})
        self.assertTrue(r["1"]["open"])
        self.assertIn("4 ayrı 5 dakikalık dilimde ısıl kısma", r["1"]["reasons"][0])
        self.assertEqual((r["2"]["open"], r["2"]["keep"]), (False, False))

    def test_throttling_common_to_model_is_ignored(self):
        devices = self._devices(5)
        r = cc.assess(devices, {}, {}, {"1": 4, "2": 3, "3": 5, "4": 0, "5": 2})
        self.assertFalse(r["1"]["open"])
        self.assertEqual(r["1"]["reasons"], [])


class _Result:
    def __init__(self, rows):
        self.rows = rows

    def fetchall(self):
        return self.rows

    def fetchone(self):
        return self.rows[0] if self.rows else None


class FakeConn:
    def __init__(self, devices, bins, open_rows=(), throttles=(), base=None):
        self.devices, self.bins, self.base = devices, bins, base or {}
        self.open_rows, self.throttles = list(open_rows), list(throttles)

    def execute(self, sql, params=None):
        if "now() AS now" in sql:
            return _Result([{"now": NOW}])
        if "FROM devices b" in sql:
            return _Result(self.devices)
        if "WITH cpu AS" in sql and "binned AS" in sql:
            src = self.bins if params["to"] == NOW else self.base
            return _Result([{"device_id": d, "bin": b, **v} for d, bins in src.items() for b, v in bins.items()])
        if "package_throttles" in sql:
            return _Result(self.throttles)
        if "scaling_frequency" in sql:
            return _Result([])
        if "FROM anomalies" in sql:
            return _Result(self.open_rows)
        raise AssertionError("beklenmeyen sorgu: " + sql[:80])


def _dev(i, model=I5):
    return {"device_id": str(i), "id": i, "host": f"pc-{i}", "name": f"PC {i}", "vendor": "Intel", "model": model,
            "max_mhz": "3800"}


class DetectTest(unittest.TestCase):
    def setUp(self):
        cc._base_cache.clear()
        self.devices = [_dev(i) for i in range(1, 6)]
        self.bins = {str(i): _healthy(20.0 + i * 0.3) for i in range(1, 6)}

    def test_opens_new_record(self):
        self.bins["5"] = _healthy(38.0)
        found, scopes = cc.detect(FakeConn(self.devices, self.bins), None)
        self.assertEqual(scopes, [])
        self.assertEqual([(a["host"], a["started_at"], a["ended_at"]) for a in found], [("pc-5", NOW, None)])
        self.assertTrue(found[0]["detail"]["text"].endswith("Fanı, tozu ve termal macunu kontrol edin."))

    def test_open_record_continues_then_closes(self):
        start = NOW - datetime.timedelta(days=2)
        known = [{"host": "pc-5", "started_at": start, "detail": {"text": "eski"}}]
        self.bins["5"] = _healthy(27.0)   # +6,5 °C, ×1,3 civarı: açmaz ama gevşek eşikle sürer mi?
        found, _ = cc.detect(FakeConn(self.devices, self.bins, known), None)
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]["started_at"], start)

        self.bins["5"] = _healthy(20.5)   # düzeldi
        found, _ = cc.detect(FakeConn(self.devices, self.bins, known), None)
        self.assertEqual([(a["started_at"], a["ended_at"], a["detail"]) for a in found], [(start, NOW, {"text": "eski"})])

    def test_unmeasured_device_keeps_open_record(self):
        known = [{"host": "pc-9", "started_at": NOW - datetime.timedelta(days=1), "detail": {}}]
        found, _ = cc.detect(FakeConn(self.devices + [_dev(9)], self.bins, known), None)
        self.assertEqual(found, [])


class EvaluateTest(unittest.TestCase):
    def setUp(self):
        cc._base_cache.clear()

    def test_scan_reports_assessment(self):
        devices = [_dev(i) for i in range(1, 6)]
        bins = {str(i): _healthy(20.0) for i in range(1, 6)}
        bins["3"] = _healthy(40.0)
        conn = FakeConn(devices, bins)
        r = cc.evaluate({"value": "71000", "busy": "0.82"}, {"conn": conn, "device": {"device_id": 3}})
        self.assertIs(r["anomaly"], True)
        self.assertTrue(r["summary"].endswith("(şu an 71,0 °C, yük %82)"))
        r = cc.evaluate({"value": "45000"}, {"conn": conn, "device": {"device_id": 1}})
        self.assertIs(r["anomaly"], False)
        self.assertTrue(r["summary"].startswith("Soğutma olağan: ağır yükte (%65–100) ısınma 28,0 °C"))

    def test_scan_without_data(self):
        r = cc.evaluate({"value": "45000"}, {"conn": FakeConn([], {}), "device": {"device_id": 1}})
        self.assertIsNone(r["anomaly"])
        self.assertIn("işlemci sıcaklığı ölçümü yok", r["summary"])


if __name__ == "__main__":
    unittest.main()
