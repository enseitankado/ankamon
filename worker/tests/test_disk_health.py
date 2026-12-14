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

import os
import re
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.anomaly import RULES, disk_health as dh  # noqa: E402

LOG = """02:51:29   ══════ /dev/sda (-d ata) ══════
02:51:29   Device Model:     SAMSUNG MZ7TY256HDHP-000L7
02:51:29   Serial Number:    S307NB0J240792
02:51:29   User Capacity:    256,060,514,304 bytes [256 GB]
02:51:29   Rotation Rate:    Solid State Device
02:51:29   SMART overall-health self-assessment test result: PASSED
02:51:29   ID# ATTRIBUTE_NAME          FLAG     VALUE WORST THRESH TYPE      UPDATED  WHEN_FAILED RAW_VALUE
02:51:29     5 Reallocated_Sector_Ct   0x0033   100   100   010    Pre-fail  Always       -       {realloc}
02:51:29     9 Power_On_Hours          0x0032   091   091   000    Old_age   Always       -       44719
02:51:29   173 Wear_Leveling_Count     0x0033   {wear}   077   005    Pre-fail  Always       -       191
02:51:29   194 Temperature_Celsius     0x0032   078   041   000    Old_age   Always       -       22 (Min/Max 14/59)
02:51:29
02:51:29   ══════ /dev/sdb (-d ata) ══════
02:51:29   Read Device Identity failed: Input/output error
02:51:29
02:51:29   ══════ /dev/csmi0,0 (-d ata) ══════
02:51:29   Device Model:     SAMSUNG MZ7TY256HDHP-000L7
02:51:29   Serial Number:    S307NB0J240792
02:51:29   SMART overall-health self-assessment test result: PASSED
02:51:29   ID# ATTRIBUTE_NAME          FLAG     VALUE WORST THRESH TYPE      UPDATED  WHEN_FAILED RAW_VALUE
02:51:29     9 Power_On_Hours          0x0032   091   091   000    Old_age   Always       -       44719
02:51:29   ══════ ÖZET ══════
02:51:29   /dev/sdb     -    OKUNAMADI   -   -   ⚠ aygıt açılamadı
"""


def log(realloc=0, wear="077"):
    return LOG.replace("{realloc}", str(realloc)).replace("{wear}", wear)


class DiskHealthTest(unittest.TestCase):
    def test_rule_registered_and_scannable(self):
        self.assertIn(dh, RULES)
        self.assertTrue(hasattr(dh, "PROBE") and hasattr(dh, "evaluate"))

    def test_healthy_disk_is_not_an_anomaly(self):
        anomaly, summary, detail = dh.judge(log())
        self.assertIs(anomaly, False)
        self.assertIn("sağlıklı", summary)
        self.assertIn("kalan ömür ≈%77", detail["report"])

    def test_same_serial_counted_once_and_unreadable_is_info(self):
        result = dh.analyze(log())
        self.assertEqual(1, len([d for d in result["disks"] if d["readable"]]))
        self.assertIn("/dev/sdb", result["text"])
        self.assertNotIn(result["level"], ("warn", "bad"))

    def test_few_reallocated_is_only_a_warning(self):
        anomaly, _, detail = dh.judge(log(realloc=3))
        self.assertIs(anomaly, False)
        self.assertEqual("warn", detail["level"])

    def test_many_reallocated_is_serious(self):
        anomaly, summary, detail = dh.judge(log(realloc=24))
        self.assertIs(anomaly, True)
        self.assertIn("24 sektör", summary)
        self.assertEqual("bad", detail["level"])

    def test_worn_out_ssd_is_serious(self):
        anomaly, summary, _ = dh.judge(log(wear="007"))
        self.assertIs(anomaly, True)
        self.assertIn("%7", summary)

    def test_failed_smart_is_serious(self):
        anomaly, _, _ = dh.judge(log().replace("PASSED", "FAILED!"))
        self.assertIs(anomaly, True)

    def test_unreadable_everything_is_undecided(self):
        anomaly, summary, _ = dh.judge("══════ /dev/sdb (-d ata) ══════\nRead Device Identity failed\n")
        self.assertIsNone(anomaly)
        self.assertIn("okunamadı", summary)

    def test_probe_roundtrip(self):
        lines = [re.sub(r"^\d\d:\d\d:\d\d\s+", "", ln) for ln in log(realloc=30).splitlines()]
        values = {f"l{i}": ln for i, ln in enumerate([x for x in lines if x], 1)}
        self.assertTrue(dh.evaluate(values, {})["anomaly"])
        self.assertIsNone(dh.evaluate({"nosmartctl": "1"}, {})["anomaly"])

    def test_store_writes_only_readable_results(self):
        class Conn:
            calls = []

            def execute(self, sql, params=()):
                self.calls.append(params)

        conn = Conn()
        out = dh.store(conn, 7, log(realloc=30))
        self.assertTrue(out["anomaly"])
        self.assertEqual((7, True), conn.calls[0][:2])
        dh.store(conn, 7, "══════ /dev/sdb (-d ata) ══════\nRead Device Identity failed\n")
        self.assertEqual(1, len(conn.calls))   # okunamayan okuma önceki okumanın üzerine yazılmaz


if __name__ == "__main__":
    unittest.main()
