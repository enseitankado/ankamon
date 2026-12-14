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

"""Disk sıcaklığı anomalisi: eşik cihazın kendi son 30 günlük ortalamasının %30 üzeri (işlemci kuralı
cpu_cooling'e taşındı — bkz. test_cpu_cooling.py).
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
    """Sorguyu metnindeki işaretle tanır."""

    def __init__(self, hourly, samples=(), devices=(), known=()):
        self.hourly = hourly
        self.samples, self.devices, self.known = list(samples), list(devices), list(known)

    def execute(self, sql, params=None):
        if "now() AS now" in sql:
            return _Result([{"now": NOW}])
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


class DiskReferenceTest(unittest.TestCase):
    def test_disk_rule_keeps_own_average(self):
        conn = FakeConn({"1": (30.0, 24), "2": (50.0, 100), "3": (31.0, 23)})
        refs = th.disk_rule.references(conn, ["1", "2", "3"])
        self.assertEqual(sorted(refs), ["1", "2"])
        self.assertEqual((refs["1"]["average"], refs["1"]["ratio"], refs["1"]["phrase"]), (30.0, 1.3, "ortalaması 30,0 °C"))


def _series(device_id, start, values):
    return [{"device_id": device_id, "time": start + i * th.BUCKET, "v": v} for i, v in enumerate(values)]


class DiskDetectTest(unittest.TestCase):
    def test_above_own_limit_for_15_minutes(self):
        start = NOW - datetime.timedelta(minutes=40)
        devices = [{"device_id": "1", "id": 1, "host": "tahta-1", "name": "Tahta 1"}]
        conn = FakeConn({"1": (30.0, 100)}, devices=devices,
                        samples=_series("1", start, [30, 40, 41, 42, 40.5, 33, 30]))
        found, _ = th.disk_rule.detect(conn, NOW - datetime.timedelta(hours=1))
        self.assertEqual(len(found), 1)
        self.assertEqual((found[0]["started_at"], found[0]["ended_at"]), (start + th.BUCKET, start + 5 * th.BUCKET))
        self.assertEqual(found[0]["detail"]["text"], "En yüksek 42,0 °C — ortalaması 30,0 °C, eşik 39,0 °C")

    def test_no_cpu_rule_left(self):
        self.assertFalse(hasattr(th, "cpu_rule"))


if __name__ == "__main__":
    unittest.main()
