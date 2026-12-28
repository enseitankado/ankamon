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

"""Windows eklentisinin disk betikleri (kullanıcı isteği 2026-12-27): ayrıntılı yoklamanın disk bölümü, «Disklerin SMART verisini oku» ve
«Sıcaklık ve disk sağlığı». Sahte CIM sınıfları ve sahte smartctl ile; Windows eklentisi ya da pwsh yoksa atlanır.
python3 -m unittest discover -s worker/tests"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from ankamon.executor import netif  # noqa: E402
from test_disk_read_actions import BOX, FAKE, NVME, SATA, UNKNOWN  # noqa: E402

EXT = os.path.join(os.environ.get("EXT_DIR") or os.path.join(ROOT, "ext"), "windows")
SCAN = "/dev/sda -d nvme # /dev/sda, NVMe device\n/dev/sdb -d ata # /dev/sdb, ATA device\n"
ANSWERS = {"/dev/sda -d nvme": [0, NVME], "/dev/pd0": [0, NVME], "/dev/sdb -d ata": [0, SATA], "/dev/pd1": [0, SATA],
           "/dev/pd2": [1, UNKNOWN.format(dev="/dev/pd2")], "/dev/pd3": [0, BOX]}
# Gerçek sınıfların betiklerin okuduğu alanları. Disk 2 flaş bellek, 4 boş kart okuyucu yuvası.
MOCKS = r"""
function Nesne($h) { New-Object PSObject -Property $h }
function Get-CimInstance([string]$ClassName, [string]$Namespace, [string]$Filter) {
  switch ($ClassName) {
    'Win32_DiskDrive' {
      @(
        (Nesne @{ Index = 2; InterfaceType = 'USB'; Size = '15518924800'; Model = 'Ornek "Flash" USB Device'; SerialNumber = ' ORN-2 '; MediaType = 'Removable Media'; PNPDeviceID = 'USBSTOR\DISK&VEN_ORNEK'; Status = 'OK' }),
        (Nesne @{ Index = 0; InterfaceType = 'SCSI'; Size = '512110190592'; Model = 'ORNEK MZVLB512'; SerialNumber = 'ORN-0'; MediaType = 'Fixed hard disk media'; PNPDeviceID = 'SCSI\DISK&VEN_NVME&PROD_ORNEK\5&1'; Status = 'OK' }),
        (Nesne @{ Index = 1; InterfaceType = 'IDE'; Size = '128035676160'; Model = 'ORNEK SSD 128'; SerialNumber = '            ORN-1'; MediaType = 'Fixed hard disk media'; PNPDeviceID = 'SCSI\DISK&VEN_&PROD_ORNEK\4&1'; Status = 'OK' }),
        (Nesne @{ Index = 3; InterfaceType = 'SCSI'; Size = '1000204886016'; Model = 'ORNEK HDD 1T'; SerialNumber = 'ORN-3'; MediaType = 'Fixed hard disk media'; PNPDeviceID = 'SCSI\DISK&VEN_ORNEK\4&2'; Status = 'Pred Fail' }),
        (Nesne @{ Index = 4; InterfaceType = 'USB'; Size = $null; Model = 'Kart Okuyucu'; SerialNumber = $null; MediaType = $null; PNPDeviceID = 'USBSTOR\DISK&VEN_KART'; Status = 'OK' })
      ) | Where-Object { -not $Filter -or $Filter -eq "Index=$($_.Index)" }
    }
    'Win32_LogicalDisk' {
      if ($Filter -ne 'DriveType=2 OR DriveType=3') { throw "süzgeç: $Filter" }
      Nesne @{ DeviceID = 'C:'; Size = '511000000000'; FreeSpace = '211000000000'; VolumeName = ''; FileSystem = 'NTFS' }
      Nesne @{ DeviceID = 'D:'; Size = '90000000000'; FreeSpace = '10000000000'; VolumeName = 'Arşiv'; FileSystem = 'NTFS' }
      Nesne @{ DeviceID = 'F:'; Size = '15510000000'; FreeSpace = '15000000000'; VolumeName = 'BELLEK'; FileSystem = 'FAT32' }
    }
    'Win32_LogicalDiskToPartition' {
      foreach ($p in @(@('Disk #1, Partition #0', 'D:'), @('Disk #0, Partition #2', 'C:'), @('Disk #2, Partition #0', 'F:'))) {
        Nesne @{ Antecedent = @{ DeviceID = $p[0] }; Dependent = @{ DeviceID = $p[1] } }
      }
    }
    'Win32_Process' { }
    default { throw "beklenmeyen sınıf $ClassName" }
  }
}
function Get-PhysicalDisk {
  Nesne @{ DeviceId = '0'; HealthStatus = 'Healthy'; MediaType = 'SSD'; T = 44; H = 100; W = 5 }
  Nesne @{ DeviceId = '1'; HealthStatus = 'Warning'; MediaType = 'SSD'; T = 0; H = $null; W = $null }
  Nesne @{ DeviceId = '2'; HealthStatus = 'Healthy'; MediaType = 'Unspecified'; T = 0; H = $null; W = $null }
}
function Get-StorageReliabilityCounter { param([Parameter(ValueFromPipeline)]$InputObject) process { Nesne @{ Temperature = $InputObject.T; PowerOnHours = $InputObject.H; Wear = $InputObject.W } } }
"""


@unittest.skipUnless(os.path.isdir(EXT) and shutil.which("pwsh"), "Windows eklentisi ya da pwsh yok")
class WindowsDiskScripts(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        t = self.tmp.name
        self.calls = os.path.join(t, "calls")
        self.tool = os.path.join(t, "pf", "smartmontools", "bin", "smartctl.exe")
        os.makedirs(os.path.dirname(self.tool))
        with open(os.path.join(t, "answers"), "w", encoding="utf-8") as f:
            json.dump(ANSWERS, f)
        with open(self.tool, "w", encoding="utf-8") as f:
            f.write(FAKE.format(python=sys.executable, scan=SCAN, calls=self.calls, answers=os.path.join(t, "answers")))
        os.chmod(self.tool, 0o755)

    def pwsh(self, body, disk=None):
        path = os.path.join(self.tmp.name, "betik.ps1")
        with open(path, "w", encoding="utf-8-sig") as f:
            f.write(MOCKS + body.replace("smartmontools\\bin\\smartctl.exe", "smartmontools/bin/smartctl.exe"))
        env = {**{k: v for k, v in os.environ.items() if k != "DISK"}, "ProgramFiles": os.path.join(self.tmp.name, "pf"),
               "POWERSHELL_TELEMETRY_OPTOUT": "1", "NO_COLOR": "1"}
        if disk is not None:
            env["DISK"] = disk
        r = subprocess.run(["pwsh", "-NoProfile", "-NonInteractive", "-File", path], env=env, capture_output=True, text=True, timeout=120,
                           check=False)
        called = []
        if os.path.exists(self.calls):
            with open(self.calls, encoding="utf-8") as f:
                called = f.read().split("\n")[:-1]
            os.unlink(self.calls)
        self.assertEqual(r.stderr, "")
        return r.returncode, r.stdout, called

    def action(self, name, disk=None):
        with open(os.path.join(EXT, "actions", name, "run.ps1"), encoding="utf-8-sig") as f:
            return self.pwsh(f.read(), disk)

    def test_detail_probe_reports_every_disk(self):
        with open(os.path.join(EXT, "session", "probe_ayrinti.ps1"), encoding="utf-8-sig") as f:
            text = f.read()
        start = text.index("  # Diskler ve sürücü harfi olan bölümleri")
        rc, out, _ = self.pwsh("$ErrorActionPreference = 'Stop'\n" + text[start:text.index("} catch { }", start)])
        self.assertEqual(rc, 0)
        data = netif.parse(out)
        self.assertEqual([(d["name"], d["kind"], [p["name"] for p in d["parts"]]) for d in data["disks"]],
                         [("PhysicalDrive0", "nvme", ["C:"]), ("PhysicalDrive1", "ssd", ["D:"]), ("PhysicalDrive3", "", [])])
        self.assertEqual([(d["name"], d["removable"], [p["label"] for p in d["parts"]]) for d in data["usb"]],
                         [("PhysicalDrive2", True, ["BELLEK"])])   # boş yuva sayılmaz
        self.assertEqual((data["disks"][1]["serial"], data["disks"][1]["parts"][0]["used"]), ("ORN-1", 80000000000))

    def test_detail_probe_finds_encrypted_and_uas_disks(self):
        """VeraCrypt harfi bölüme bağlı görünmez (boyutu başlık kadar küçüktür); USB 3 (UAS) diski InterfaceType «SCSI» der.
        Boyutu iki bölüme de uyan harf yanlış diske yazılmaz (kullanıcı bildirimi 2026-12-28)."""
        with open(os.path.join(EXT, "session", "probe_ayrinti.ps1"), encoding="utf-8-sig") as f:
            text = f.read()
        start = text.index("  # Diskler ve sürücü harfi olan bölümleri")
        mocks = r"""
function Disk($i, $t, $b, $m) { Nesne @{ Index = $i; InterfaceType = $t; Size = $b; Model = "Disk $i"; SerialNumber = "ORN-$i"; MediaType = $m; PNPDeviceID = "$t\DISK" } }
function Get-CimInstance([string]$ClassName, [string]$Namespace, [string]$Filter) {
  switch ($ClassName) {
    'Win32_DiskDrive' {
      Disk 0 'SCSI' '500000000000' 'Fixed hard disk media'
      Disk 1 'USB' '2000363420160' 'External hard disk media'
      Disk 2 'SCSI' '494199498240' 'External hard disk media'
      Disk 3 'USB' '1000000000000' 'External hard disk media'
      Disk 4 'USB' '1000000000000' 'External hard disk media'
    }
    'Win32_LogicalDisk' {
      foreach ($l in @(@('C:', '499000000000'), @('E:', '2000363913216'), @('H:', '494203301888'), @('K:', '999999000000'), @('O:', $null))) {
        Nesne @{ DeviceID = $l[0]; Size = $l[1]; FreeSpace = $(if ($l[1]) { '1000' }); VolumeName = "ad$($l[0][0])"; FileSystem = 'NTFS' }
      }
    }
    'Win32_LogicalDiskToPartition' {
      foreach ($p in @(@('Disk #0, Partition #0', 'C:'), @('Disk #2, Partition #0', 'H:'))) {
        Nesne @{ Antecedent = @{ DeviceID = $p[0] }; Dependent = @{ DeviceID = $p[1] } }
      }
    }
    'Win32_DiskPartition' {
      foreach ($p in @(@(0, '499000002560'), @(1, '2000364240896'), @(2, '494203305984'), @(3, '999999266240'), @(4, '999999266240'))) {
        Nesne @{ DeviceID = "Disk #$($p[0]), Partition #0"; Size = $p[1] }
      }
    }
    'MSFT_Disk' {
      if ($Namespace -ne 'root/Microsoft/Windows/Storage') { throw "ad alanı: $Namespace" }
      Nesne @{ Number = 0; BusType = 17 }
      Nesne @{ Number = 2; BusType = 7 }
    }
    default { throw "beklenmeyen sınıf $ClassName" }
  }
}
"""
        rc, out, _ = self.pwsh(mocks + "$ErrorActionPreference = 'Stop'\n" + text[start:text.index("} catch { }", start)])
        self.assertEqual(rc, 0)
        data = netif.parse(out)
        letters = {key: [(d["name"], [p["name"] for p in d["parts"]]) for d in data[key]] for key in ("disks", "usb")}
        self.assertEqual(letters, {"disks": [("PhysicalDrive0", ["C:"])],
                                   "usb": [("PhysicalDrive1", ["E:"]), ("PhysicalDrive2", ["H:"]), ("PhysicalDrive3", []), ("PhysicalDrive4", [])]})

    def test_smart_reads_all_or_only_the_chosen_disk(self):
        rc, out, called = self.action("info-smart")
        self.assertEqual((rc, called), (0, ["/dev/sda -d nvme", "/dev/sdb -d ata"]))
        self.assertIn("2/2 disk okundu.", out)
        for disk, expected in (("PhysicalDrive1", "/dev/sdb -d ata"), ("1", "/dev/sdb -d ata"), ("sdb", "/dev/sdb -d ata"), ("PhysicalDrive3", "/dev/pd3")):
            with self.subTest(disk=disk):
                rc, out, called = self.action("info-smart", disk)
                self.assertEqual((rc, called), (0, [expected]))
                self.assertIn("1/1 disk okundu.", out)
                self.assertIn("Seçilen disk: PhysicalDrive", out)

    def test_missing_or_invalid_disk_is_refused(self):
        for action in ("info-smart", "info-sensors"):
            for disk in ("PhysicalDrive9", "C:", "x y"):
                with self.subTest(action=action, disk=disk):
                    rc, out, called = self.action(action, disk)
                    self.assertEqual((rc, called), (1, []))
                    self.assertIn("HATA", out)

    def test_health_summary_with_smartctl(self):
        rc, out, called = self.action("info-sensors")
        self.assertEqual((rc, called), (0, ["/dev/pd0", "/dev/pd1", "/dev/pd2", "/dev/pd3"]))
        self.assertIn("Sıcaklık sensörleri kurulu değil", out)
        self.assertIn("== PhysicalDrive4 — Kart Okuyucu\nYuva boş", out)
        rc, out, called = self.action("info-sensors", "PhysicalDrive1")
        self.assertEqual((rc, called), (0, ["/dev/pd1"]))
        self.assertEqual(out.strip().splitlines(), [
            "== PhysicalDrive1 — ORNEK SSD 128 (128.0 GB)", "Disk sağlığı: ciddi sorun görünmüyor", "Sıcaklık: 38 °C",
            "Çalışma süresi: 8760 saat (yaklaşık 1 yıl)", "Kalan SSD ömrü: %97", "Yeniden atanan sektör: 0", "Bekleyen (okunamayan) sektör: 0"])
        out = self.action("info-sensors", "PhysicalDrive0")[1]
        for line in ("Sıcaklık: 41 °C", "Kalan SSD ömrü: %97", "Çalışma süresi: 1234 saat", "Veri bütünlüğü hatası: 0"):
            self.assertIn(line, out)
        out = self.action("info-sensors", "PhysicalDrive3")[1]
        self.assertIn("Disk sağlığı: CİDDİ SORUN — 24 sektör yeniden atanmış.", out)
        self.assertNotIn("Kalan SSD ömrü", out)

    def test_health_summary_without_smartctl(self):
        os.unlink(self.tool)
        rc, out, called = self.action("info-sensors")
        self.assertEqual((rc, called), (0, []))
        part = {x.split(" ")[0]: x for x in out.split("== ")[1:]}
        self.assertIn("ciddi sorun görünmüyor\nSıcaklık: 44 °C\nÇalışma süresi: 100 saat (yaklaşık 0 yıl)\nKalan SSD ömrü: %95", part["PhysicalDrive0"])
        self.assertIn("CİDDİ SORUN — SMART sağlık testi başarısız (Warning)", part["PhysicalDrive1"])
        self.assertIn("Windows'a göre disk sağlıklı", part["PhysicalDrive2"])
        self.assertIn("CİDDİ SORUN — SMART sağlık testi başarısız (Pred Fail)", part["PhysicalDrive3"])   # depolama hizmeti vermese de


if __name__ == "__main__":
    unittest.main()
