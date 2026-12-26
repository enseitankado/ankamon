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

import json
import os
import re
import subprocess
import sys
import tempfile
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

    def one_disk(self, old, text):
        """Tek disk okuması: önceki ayrıntı old iken store'un yazdığı (kötü mü, özet, ayrıntı)."""
        class Conn:
            written = None

            def execute(self, sql, params=()):
                if sql.startswith("SELECT"):
                    return self
                Conn.written = params

            def fetchone(self):
                return {"detail": old} if old is not None else None

        out = dh.store(Conn(), 7, text, one_disk=True)
        self.assertEqual((7, out["anomaly"], out["summary"], out["detail"]), (*Conn.written[:3], json.loads(Conn.written[3])))
        return out["anomaly"], out["summary"], out["detail"]

    def test_single_disk_read_keeps_the_other_disks(self):
        """Ekranlar'daki disk simgesinden yalnız bir disk okunur (kullanıcı isteği 2026-12-27): öteki diskin sorunu kaybolmaz."""
        def disk(dev, serial, realloc=0):
            return (f"══════ {dev} ══════\nDevice Model:     ORNEK {serial}\nSerial Number:    {serial}\n"
                    "SMART overall-health self-assessment test result: PASSED\nID# ATTRIBUTE_NAME\n"
                    f"  5 Reallocated_Sector_Ct   0x0033   100   100   010    Pre-fail  Always       -       {realloc}\n")
        both = dh.judge(disk("/dev/sda", "ORN-1", 48) + disk("/dev/sdb", "ORN-2"))[2]
        bad, summary, detail = self.one_disk(both, disk("/dev/sdb", "ORN-2"))
        self.assertTrue(bad)
        self.assertIn("48 sektör", summary)
        self.assertEqual({"ORN-1": "bad", "ORN-2": "ok"}, {d["serial"]: d["level"] for d in detail["disks"]})
        self.assertIn("1 diskte ciddi sorun var", detail["report"])
        # Sorunlu diskin yeni okuması temizse anomali biter; adı değişen disk (aynı seri no) iki kez yazılmaz.
        bad, _, detail = self.one_disk(both, disk("/dev/sdc", "ORN-1"))
        self.assertFalse(bad)
        self.assertEqual(["/dev/sdb", "/dev/sdc"], sorted(d["dev"] for d in detail["disks"]))
        # Bu alanlar eklenmeden önce yazılmış kayıt da birleşir.
        old = {**both, "disks": [{k: v for k, v in d.items() if k not in ("readable", "summary")} for d in both["disks"]]}
        bad, summary, detail = self.one_disk(old, disk("/dev/sdb", "ORN-2", 3))
        self.assertTrue(bad)
        self.assertIn("48 sektör", summary)
        # Önceki okuma yoksa yalnız bu disk yazılır.
        bad, _, detail = self.one_disk(None, disk("/dev/sdb", "ORN-2"))
        self.assertFalse(bad)
        self.assertEqual(1, len(detail["disks"]))

    def test_probe_lets_smartctl_find_the_type_of_sata_disks(self):
        with tempfile.TemporaryDirectory() as tmp:
            fake = os.path.join(tmp, "smartctl")
            with open(fake, "w", encoding="utf-8") as f:
                f.write('#!/bin/sh\ncase "$*" in --scan) echo "/dev/sda -d scsi # /dev/sda, SCSI device"; echo "/dev/nvme0 -d nvme # x" ;;'
                        ' *) echo "args: $*" ;; esac\n')
            os.chmod(fake, 0o755)
            out = subprocess.run(["sh", "-s"], input=dh.PROBE, env={"PATH": tmp + ":" + os.environ.get("PATH", "/usr/bin:/bin")},
                                 capture_output=True, text=True, timeout=30, check=True).stdout
        self.assertIn("args: -i -H -A /dev/sda\n", out)
        self.assertIn("args: -i -H -A -d nvme /dev/nvme0\n", out)


if __name__ == "__main__":
    unittest.main()
