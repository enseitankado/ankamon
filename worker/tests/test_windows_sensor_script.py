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

"""Windows sensör sunucusu (ext/windows/actions/node-exporter/run.ps1 içindeki sensor.ps1; kullanıcı isteği 2026-12-27): ASUS fan
yazmacının ACPI tablosundan bulunması, SMART disk sıcaklığı, doğrudan okumanın güvenlik denetimi ve dizüstü pili. Sahte CIM sınıfları ve
yapay ACPI tablosuyla; Windows eklentisi ya da pwsh yoksa atlanır. python3 -m unittest discover -s worker/tests"""

import json
import os
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SCRIPT = os.path.join(os.environ.get("EXT_DIR") or os.path.join(ROOT, "ext"), "windows", "actions", "node-exporter", "run.ps1")


def _between(text: str, start: str, end: str) -> str:
    a = text.index(start)
    return text[a:text.index(end, a)]


def _pkg(n: int) -> bytes:
    """AML PkgLength (63'ten büyükse iki bayt); n, uzunluk baytları hariç içerik boyudur."""
    if n + 1 <= 63:
        return bytes([n + 1])
    n += 2
    return bytes([0x40 | (n & 0x0F), n >> 4])


def _bits(n: int) -> bytes:
    return bytes([n]) if n <= 63 else bytes([0x40 | (n & 0x0F), n >> 4])


def dsdt(space: int = 3, formula: bool = True) -> bytes:
    """Küçük bir DSDT: \\ECOR bölgesi, 0x93'te TAH0 ve 0x95'te TAH1 (16 bit), ardından TACH'ın sabiti."""
    region = b"\x5b\x80\\ECOR" + bytes([space]) + b"\x00\x0a\xff"
    fields = (b"ECOR\x11" + b"\x00" + _bits(8) + b"CMD1" + _bits(8) + b"\x01\x01\x00" + b"\x00" + _bits(0x93 * 8 - 16)
              + b"TAH0" + _bits(16) + b"TAH1" + _bits(16) + b"TSTP" + _bits(8))
    body = region + b"\x5b\x81" + _pkg(len(fields)) + fields + (b"\x0c\xb4\xcd\x41\x00" if formula else b"")
    return b"DSDT" + bytes(32) + b"\x5b\x81\x02" + body + bytes(16)


MOCKS = r"""
[Threading.Thread]::CurrentThread.CurrentCulture = 'tr-TR'
$inv = [Globalization.CultureInfo]::InvariantCulture
function Nesne($h) { New-Object PSObject -Property $h }
function Smart($oz) { $v = New-Object byte[] 362; $i = 2; foreach ($k in $oz.Keys) { $v[$i] = $k; $v[$i + 3] = 100; $v[$i + 5] = $oz[$k]; $i += 12 }; return , $v }
function Get-CimInstance([string]$ClassName, [string]$Namespace, [string]$Filter, $Property) {
  switch ($ClassName) {
    'Win32_DiskDrive' {
      Nesne @{ Index = 0; InterfaceType = 'IDE'; PNPDeviceID = 'SCSI\DISK&VEN_ORNEK&PROD_SSD_I\4&1&0' }
      Nesne @{ Index = 1; InterfaceType = 'IDE'; PNPDeviceID = 'SCSI\DISK&VEN_ORNEK&PROD_HDD\4&2&0' }
      Nesne @{ Index = 2; InterfaceType = 'USB'; PNPDeviceID = 'USBSTOR\DISK&VEN_KUTU\5&0' }
    }
    'MSStorageDriver_ATAPISmartData' {
      Nesne @{ InstanceName = 'SCSI\Disk&Ven_Ornek&Prod_SSD_I\4&1&0_0'; VendorSpecific = (Smart @{ 190 = 28; 9 = 5 }) }
      Nesne @{ InstanceName = 'SCSI\Disk&Ven_Ornek&Prod_HDD\4&2&0_0'; VendorSpecific = (Smart @{ 194 = 35; 190 = 65 }) }
      Nesne @{ InstanceName = 'USBSTOR\Disk&Ven_Kutu\5&0_0'; VendorSpecific = (Smart @{ 194 = 44 }) }
    }
    'Win32_PnPEntity' { if ($Filter -like '*4d36e96a*') { Nesne @{ Name = 'Denetleyici'; Service = $env:SAHTE_DENETLEYICI } } else { Nesne @{ Name = 'Storage Spaces'; Service = 'spaceport' } } }
    'BatteryFullChargedCapacity' { Nesne @{ InstanceName = 'ACPI\PNP0C0A\0_0'; FullChargedCapacity = [uint32]26000 } }
    'BatteryStatus' { Nesne @{ InstanceName = 'ACPI\PNP0C0A\0_0'; RemainingCapacity = [uint32]$env:SAHTE_KALAN; Voltage = [uint32]14800; PowerOnline = $false } }
    'BatteryStaticData' { Nesne @{ InstanceName = 'ACPI\PNP0C0A\0_0'; DesignedCapacity = [uint32]32560 } }
    default { throw "beklenmeyen sınıf $ClassName" }
  }
}
function Get-ItemProperty([string]$LiteralPath) {
  if ($LiteralPath -like '*4d36e967*') { Nesne @{ UpperFilters = @($env:SAHTE_SUZGEC -split ','); LowerFilters = @('EhStorClass') } } else { Nesne @{ UpperFilters = @('volsnap'); LowerFilters = @('fvevol', 'iorate', 'rdyboost') } }
}
"""


@unittest.skipUnless(os.path.isfile(SCRIPT) and shutil.which("pwsh"), "Windows eklentisi ya da pwsh yok")
class SensorScript(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(SCRIPT, encoding="utf-8-sig") as f:
            text = f.read()
        cls.helpers = _between(text, "function Esc(", "function Hizli")
        cls.lhm = _between(text, "function YongaAilesi(", "$epoch = New-Object")
        cls.fan = ("using System; using System.IO; using System.Reflection; using System.Collections; using System.Text;\n"
                   "using System.Diagnostics; using System.Runtime.InteropServices; using System.Threading;\n"
                   + _between(text, "public static class AnkFan", '\n"@'))

    def ps(self, body: str, **env) -> str:
        with tempfile.NamedTemporaryFile("w", suffix=".ps1", encoding="utf-8-sig", delete=False) as f:
            f.write(body)
        try:
            p = subprocess.run(["pwsh", "-NoProfile", "-NonInteractive", "-File", f.name], capture_output=True, text=True, timeout=120,
                               env={**os.environ, "SAHTE_DENETLEYICI": "storahci", "SAHTE_SUZGEC": "partmgr", "SAHTE_KALAN": "16700", **env})
        finally:
            os.unlink(f.name)
        self.assertEqual((p.returncode, p.stderr), (0, ""), p.stdout)
        return p.stdout

    def registers(self, table: bytes) -> str:
        return self.ps(f"Add-Type -TypeDefinition @'\n{self.fan}\n'@\n$a = [Convert]::FromHexString('{table.hex()}')\n"
                       "\"$([AnkFan]::Coz($a)) $([AnkFan]::reg -join ',')\"").strip()

    def test_fan_registers_come_from_the_acpi_table(self):
        self.assertEqual(self.registers(dsdt()), f"True {0x93},{0x95}")

    def test_fan_is_ignored_without_formula_or_embedded_controller(self):
        self.assertTrue(self.registers(dsdt(formula=False)).startswith("False"))
        self.assertEqual(self.registers(dsdt(space=1)), "False -1,-1")   # SystemIO bölgesi: EC değil
        self.assertEqual(self.registers(b"DSDT" + bytes(60)), "False -1,-1")

    def test_smart_temperature_prefers_194_then_190_and_skips_usb(self):
        # Türkçe kültürde «DISK» ile «Disk» eşlenmeli (I/ı); 28: yalnız 190 veren SSD, 35: 194 varken 190'a bakılmaz.
        out = self.ps(MOCKS + self.helpers + "\n$o = @{}; $s = SmartSicaklik; foreach ($k in $s.Keys) { $o[\"$k\"] = $s[$k] }; $o | ConvertTo-Json -Compress")
        self.assertEqual(json.loads(out), {"0": 28, "1": 35})

    def test_direct_disk_read_is_refused_with_foreign_driver_or_filter(self):
        ask = MOCKS + self.helpers + "\n\"[$(SmartEngeli)]\""
        self.assertEqual(self.ps(ask).strip(), "[]")
        self.assertEqual(self.ps(ask, SAHTE_DENETLEYICI="iaStorA").strip(), "[iaStorA sürücüsü]")
        self.assertEqual(self.ps(ask, SAHTE_SUZGEC="partmgr,veracrypt").strip(), "[veracrypt süzgeci]")

    def test_cmos_battery_voltage_comes_from_the_super_io_chip(self):
        # LibreHardwareMonitor BIOS pilini «CMOS Battery» ya da «VBat» diye adlandırır; ikisi de Linux'taki gibi in8 olur.
        for chip, name, tag in (("Nuvoton NCT6779D", "CMOS Battery", "platform_nct67_lhm"), ("ITE IT8728F", "VBat", "platform_it87_lhm")):
            rows = "`n".join("`t".join(r) for r in (("SuperIO", chip, "Voltage", "Vcore", "0", "0.9"), ("SuperIO", chip, "Voltage", name, "8", "3.05")))
            out = self.ps(self.helpers + self.lhm + f'\n$b = New-Object Text.StringBuilder; LhmIsle $b "{rows}"; $b.ToString()')
            self.assertEqual([x for x in out.splitlines() if x and not x.startswith("#")], [f'node_hwmon_in_volts{{chip="{tag}",sensor="in8"}} 3.05'])

    def test_battery_metrics(self):
        ask = MOCKS + self.helpers + "\n$script:pilTasarim = PilTasarim; $b = New-Object Text.StringBuilder; Pil $b; $b.ToString()"
        lines = [x for x in self.ps(ask).splitlines() if x and not x.startswith("#")]
        self.assertEqual(lines, ['node_power_supply_capacity{power_supply="BAT0"} 64', 'node_power_supply_voltage_volt{power_supply="BAT0"} 14.8',
                                 'node_power_supply_energy_full{power_supply="BAT0"} 26', 'node_power_supply_energy_full_design{power_supply="BAT0"} 32.56',
                                 'node_power_supply_online{power_supply="AC0"} 0'])
        unknown = self.ps(ask, SAHTE_KALAN="4294967295")   # sürücü kalan kapasiteyi bilmiyor
        self.assertNotIn("node_power_supply_capacity", unknown)
        self.assertIn("node_power_supply_voltage_volt", unknown)


if __name__ == "__main__":
    unittest.main()
