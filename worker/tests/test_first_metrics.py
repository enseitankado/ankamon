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

"""Metrik izleme kurulunca ilk ölçüm (executor/first_metrics.py).  python3 -m unittest tests.test_first_metrics"""

import unittest
from unittest import mock

from ankamon.executor import first_metrics as fm


class Events:
    def __init__(self):
        self.lines = []

    def add(self, level, text):
        self.lines.append((level, text))

    def flush(self):
        pass


class Conn:
    """Cihaz satırı ve gelen örnek sorgusu dışında her şey yalnız kaydedilir."""

    def __init__(self, arrived=True, row=None):
        self.arrived, self.row, self.sql = arrived, row, []

    def execute(self, sql, params=()):
        self.sql.append(sql)
        answer = {"ok": self.arrived} if "metrics_tag" in sql else self.row
        return mock.Mock(fetchone=lambda: answer)


ROW = {"id": 7, "ip": "192.0.2.7", "port": 9100}


class FirstMetricsTest(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.object(fm.time, "sleep")
        self.sleep = patcher.start()
        self.addCleanup(patcher.stop)

    def test_two_samples_then_device_opened(self):
        """İşlemci ve ağ değeri iki örneğin farkıdır: iki kez okunur; exporter_ok ilk örnekten sonra açılır."""
        conn, ev = Conn(row=ROW), Events()
        with mock.patch.object(fm, "_once", return_value=True) as once:
            self.assertTrue(fm.measure(conn, 7, ev))
        self.assertEqual(once.call_count, 2)
        self.sleep.assert_called_once_with(fm._GAP_SECONDS)
        self.assertTrue(any("exporter_ok = true" in s for s in conn.sql))
        self.assertEqual(ev.lines[-1][0], "ok")

    def test_nothing_arrived_leaves_device_closed(self):
        """Telegraf cihaza ulaşamadan da başarıyla çıkabilir: örnek gelmediyse «alındı» denmez."""
        conn, ev = Conn(arrived=False, row=ROW), Events()
        with mock.patch.object(fm, "_once", return_value=True):
            self.assertFalse(fm.measure(conn, 7, ev))
        self.assertFalse(any("exporter_ok" in s for s in conn.sql))
        self.assertEqual(ev.lines[-1][0], "info")

    def test_failure_never_breaks_install(self):
        with mock.patch.object(fm, "_once", side_effect=OSError("telegraf yok")), self.assertLogs(fm.log, "ERROR"):
            self.assertFalse(fm.measure(Conn(row=ROW), 7, Events()))

    def test_unmonitored_device_skipped(self):
        with mock.patch.object(fm, "_once") as once:
            self.assertFalse(fm.measure(Conn(row=None), 7, Events()))
        once.assert_not_called()


if __name__ == "__main__":
    unittest.main()
