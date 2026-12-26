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

"""«Disklerin SMART verisini oku» (actions/info-smart) ve «Sıcaklık ve disk sağlığı» (actions/info-sensors) betikleri sahte smartctl ile
(kullanıcı isteği 2026-12-27): isteğe bağlı DISK parametresi, taramanın SATA diski «-d scsi» yazması, tanınmayan USB köprüsü.
python3 -m unittest discover -s worker/tests"""

import json
import os
import re
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.anomaly import disk_health  # noqa: E402

BANNER = "smartctl 7.4 2023-08-01 r5530 (local build)\nCopyright (C) 2002-23, Bruce Allen, Christian Franke, www.smartmontools.org\n\n"
ATTRS = """SMART overall-health self-assessment test result: PASSED
ID# ATTRIBUTE_NAME          FLAG     VALUE WORST THRESH TYPE      UPDATED  WHEN_FAILED RAW_VALUE
  5 Reallocated_Sector_Ct   0x0033   100   100   010    Pre-fail  Always       -       {realloc}
  9 Power_On_Hours          0x0032   091   091   000    Old_age   Always       -       8760
194 Temperature_Celsius     0x0022   062   053   000    Old_age   Always       -       38 (Min/Max 17/53)
197 Current_Pending_Sector  0x0032   100   100   000    Old_age   Always       -       0
231 SSD_Life_Left           0x0032   097   097   000    Old_age   Always       -       97
"""
SATA = BANNER + ("=== START OF INFORMATION SECTION ===\nDevice Model:     ORNEK SSD 128\nSerial Number:    ORN-1\n"
                 "User Capacity:    128,035,676,160 bytes [128 GB]\nRotation Rate:    Solid State Device\n"
                 "SMART support is: Available - device has SMART capability.\nSMART support is: Enabled\n\n") + ATTRS.format(realloc=0)
SATA_AS_SCSI = BANNER + ("Vendor:               ATA\nProduct:              ORNEK SSD 128\nUser Capacity:        128,035,676,160 bytes [128 GB]\n"
                         "SMART support is:     Unavailable - device lacks SMART capability.\n")
FLASH = BANNER + ("Vendor:               Ornek\nProduct:              Flash\nUser Capacity:        15,518,924,800 bytes [15.5 GB]\n"
                  "SMART support is:     Unavailable - device lacks SMART capability.\n")
UNKNOWN = BANNER + "{dev}: Unknown USB bridge [0x0000:0x0000 (0x100)]\nPlease specify device type with the -d option.\n"
BOX = BANNER + ("Device Model:     ORNEK HDD 1T\nSerial Number:    ORN-3\nUser Capacity:    1,000,204,886,016 bytes [1.00 TB]\n"
                "Rotation Rate:    5400 rpm\nSMART support is: Available - device has SMART capability.\n\n") + ATTRS.format(realloc=24)
NVME = BANNER + ("Model Number:                       ORNEK NVMe 512\nSerial Number:                      ORN-0\n"
                 "Total NVM Capacity:                 512,110,190,592 [512 GB]\n\nSMART overall-health self-assessment test result: PASSED\n\n"
                 "SMART/Health Information (NVMe Log 0x02)\nCritical Warning:                   0x00\nTemperature:                        41 Celsius\n"
                 "Available Spare:                    100%\nAvailable Spare Threshold:          10%\nPercentage Used:                    3%\n"
                 "Power On Hours:                     1,234\nMedia and Data Integrity Errors:    0\n")
# (aygıt, tür) → (çıkış kodu, çıktı); taramada SATA disk de USB de «-d scsi» görünür.
ANSWERS = {"/dev/sda": [0, SATA], "/dev/sda -d scsi": [0, SATA_AS_SCSI], "/dev/nvme0 -d nvme": [0, NVME], "/dev/nvme0": [0, NVME],
           "/dev/sdb": [1, UNKNOWN.format(dev="/dev/sdb")], "/dev/sdb -d scsi": [0, FLASH],
           "/dev/sdc": [1, UNKNOWN.format(dev="/dev/sdc")], "/dev/sdc -d sat": [0, BOX]}
SCAN = ("/dev/sda -d scsi # /dev/sda, SCSI device\n/dev/sdb -d scsi # /dev/sdb, SCSI device\n/dev/sdc -d scsi # /dev/sdc, SCSI device\n"
        "/dev/nvme0 -d nvme # /dev/nvme0, NVMe device\n")
FAKE = '''#!{python}
import json, sys
args = sys.argv[1:]
if args == ["--version"]:
    print("smartctl 7.4"); sys.exit(0)
if args == ["--scan"]:
    sys.stdout.write({scan!r}); sys.exit(0)
rest = [a for a in args if a not in ("-i", "-H", "-A")]
key = " ".join([rest[-1]] + rest[:-1])
open({calls!r}, "a").write(key + "\\n")
rc, text = json.load(open({answers!r})).get(key, [2, "beklenmeyen çağrı: " + key])
sys.stdout.write(text); sys.exit(rc)
'''


class DiskReadActions(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        t = self.tmp.name
        self.calls = os.path.join(t, "calls")
        with open(os.path.join(t, "answers"), "w", encoding="utf-8") as f:
            json.dump(ANSWERS, f)
        os.makedirs(os.path.join(t, "sys", "class", "block"))
        for name, removable in (("sda", 0), ("sdb", 1), ("sdc", 0), ("nvme0n1", 0)):
            os.makedirs(os.path.join(t, "sys", "block", name))
            with open(os.path.join(t, "sys", "block", name, "removable"), "w", encoding="utf-8") as f:
                f.write(f"{removable}\n")
            os.symlink(os.path.join(t, "sys", "block", name), os.path.join(t, "sys", "class", "block", name))
        os.makedirs(os.path.join(t, "sys", "block", "sda", "sda1"))
        open(os.path.join(t, "sys", "block", "sda", "sda1", "partition"), "w", encoding="utf-8").close()
        os.symlink(os.path.join(t, "sys", "block", "sda", "sda1"), os.path.join(t, "sys", "class", "block", "sda1"))
        self.executable("smartctl", FAKE.format(python=sys.executable, scan=SCAN, calls=self.calls, answers=os.path.join(t, "answers")))
        self.executable("sensors", "#!/bin/sh\necho 'coretemp: Package id 0: +45.0 C'\n")

    def executable(self, name, text):
        path = os.path.join(self.tmp.name, name)
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
        os.chmod(path, 0o755)

    def run_action(self, action, disk=None):
        """Betik gerçek /sys'e ve gerçek diske bakmaz: /sys sahte ağaca çevrilir, smartctl PATH'in başındaki sahtesidir."""
        with open(os.path.join(ROOT, "actions", action, "run.sh"), encoding="utf-8") as f:
            body = f.read().replace("/sys/", self.tmp.name + "/sys/")
        env = {"PATH": self.tmp.name + ":" + os.environ.get("PATH", "/usr/bin:/bin")}
        if disk is not None:
            env["DISK"] = disk
        r = subprocess.run(["bash", "-s"], input=body, env=env, capture_output=True, text=True, timeout=60, check=False)
        called = []
        if os.path.exists(self.calls):
            with open(self.calls, encoding="utf-8") as f:
                called = f.read().split("\n")[:-1]
            os.unlink(self.calls)
        return r.returncode, r.stdout, r.stderr, called

    def test_smart_reads_every_disk_with_the_right_type(self):
        for disk in (None, ""):   # eski zamanlanmış görevde değişken hiç yok, yeni görevde boş
            rc, out, err, called = self.run_action("info-smart", disk)
            self.assertEqual((rc, err), (0, ""))
            self.assertNotIn("/dev/sda -d scsi", called)      # SATA disk SCSI diye okunmaz
            self.assertNotIn("/dev/sdb -d sat", called)       # flaş belleğe SATA komutu gönderilmez
            self.assertIn("══════ /dev/sdc (-d sat) ══════", out)
            self.assertRegex(out, r"/dev/sda +ORNEK SSD 128 +PASSED +38 °C +8760 sa")
            self.assertRegex(out, r"/dev/sdb +Flash +bilinmiyor .*disk SMART verisi sunmuyor")
            self.assertIn("4/4 disk okundu.", out)
            health = disk_health.analyze(out)
            self.assertEqual({d["dev"]: (d["readable"], d["level"]) for d in health["disks"]},
                             {"/dev/sda": (True, "ok"), "/dev/sdb": (False, "info"), "/dev/sdc": (True, "bad"), "/dev/nvme0": (True, "ok")})

    def test_smart_reads_only_the_chosen_disk(self):
        for disk, expected in (("sda", ["/dev/sda"]), ("/dev/sda", ["/dev/sda"]), ("sda1", ["/dev/sda"]), ("nvme0n1", ["/dev/nvme0"]),
                               ("sdb", ["/dev/sdb", "/dev/sdb -d scsi"]), ("sdc", ["/dev/sdc", "/dev/sdc -d sat"])):
            with self.subTest(disk=disk):
                rc, out, err, called = self.run_action("info-smart", disk)
                self.assertEqual((rc, err, called), (0, "", expected))
                self.assertIn("1/1 disk okundu.", out)

    def test_missing_or_invalid_disk_is_refused_before_anything_runs(self):
        for action in ("info-smart", "info-sensors"):
            for disk in ("sdx", "sda;id", "../sda"):
                with self.subTest(action=action, disk=disk):
                    rc, out, err, called = self.run_action(action, disk)
                    self.assertEqual((rc, out, called), (1, "", []))
                    self.assertIn("HATA", err)

    def test_sensors_summary(self):
        rc, out, err, _ = self.run_action("info-sensors")
        self.assertEqual((rc, err), (0, ""))
        self.assertIn("coretemp", out)
        self.assertEqual(re.findall(r"^== (\S+)", out, re.M), ["/dev/sda", "/dev/sdb", "/dev/sdc", "/dev/nvme0"])

    def test_sensors_of_one_disk(self):
        rc, out, err, called = self.run_action("info-sensors", "sda")
        self.assertEqual((rc, err, called), (0, "", ["/dev/sda"]))
        self.assertEqual(out.strip().splitlines(), [
            "== /dev/sda — ORNEK SSD 128 (128 GB)", "Disk sağlığı: ciddi sorun görünmüyor", "Sıcaklık: 38 °C",
            "Çalışma süresi: 8760 saat (yaklaşık 1.0 yıl)", "Kalan SSD ömrü: %97", "Yeniden atanan sektör: 0", "Bekleyen (okunamayan) sektör: 0"])
        out = self.run_action("info-sensors", "nvme0n1")[1]
        for line in ("== /dev/nvme0 — ORNEK NVMe 512 (512 GB)", "Sıcaklık: 41 °C", "Kalan SSD ömrü: %97", "Çalışma süresi: 1234 saat (yaklaşık 0.1 yıl)",
                     "Veri bütünlüğü hatası: 0"):
            self.assertIn(line, out)
        out = self.run_action("info-sensors", "sdc")[1]
        self.assertIn("Disk sağlığı: CİDDİ SORUN — 24 sektör yeniden atanmış.", out)   # SMART testi geçse de
        self.assertNotIn("Kalan SSD ömrü", out)      # döner diskte aşınma ömrü yoktur
        out = self.run_action("info-sensors", "sdb")[1]
        self.assertIn("== /dev/sdb — Flash (15.5 GB)\nBu disk SMART verisi sunmuyor", out)

    def test_disk_parameter_is_optional_and_checked(self):
        for action in ("info-smart", "info-sensors"):
            with open(os.path.join(ROOT, "actions", action, "action.json"), encoding="utf-8") as f:
                spec = json.load(f)
            param = {p["key"]: p for p in spec["params"]}["DISK"]
            self.assertFalse(param.get("required"))
            self.assertEqual(param["default"], "")
            for name in ("sda", "/dev/nvme0n1", "mmcblk0", "PhysicalDrive0"):
                self.assertRegex(name, param["pattern"])
            for name in ("sda;id", "a b", "$(id)", "../sda"):
                self.assertNotRegex(name, param["pattern"])


if __name__ == "__main__":
    unittest.main()
