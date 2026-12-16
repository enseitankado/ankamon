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

"""executor/hwphys: fiziksel disk/RAM ayrıştırma (Linux lsblk + dmidecode, Windows CIM çıktıları)."""

import datetime
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from ankamon.executor import hwphys  # noqa: E402


class HwPhysTest(unittest.TestCase):
    def test_linux_usb_ve_zram_sayilmaz_ddr3(self):
        out = '\n'.join([
            'HS_DISK_RAW=NAME="sda" SIZE="500107862016" ROTA="1" TRAN="sata" RM="0" TYPE="disk" MODEL="ST500DM002"',
            'HS_DISK_RAW=NAME="sdb" SIZE="16000000000" ROTA="1" TRAN="usb" RM="1" TYPE="disk" MODEL="USB"',
            'HS_DISK_RAW=NAME="zram0" SIZE="4000000000" ROTA="0" TRAN="" RM="0" TYPE="disk" MODEL=""',
            'HS_RAM=4096|DDR3|1600 MT/s|1333 MT/s|Kingston', 'HS_RAM=4096|DDR3|1600 MHz|Unknown|Kingston', 'HS_MEMKB=7800000'])
        f = hwphys.parse(out, "linux")
        self.assertEqual((f["phys_disk_bytes"], f["phys_disk_kind"], f["phys_disk_count"]), (500107862016, "HDD", 1))
        self.assertEqual((f["phys_ram_bytes"], f["phys_ram_type"], f["phys_ram_speed"], f["phys_ram_modules"]),
                         (8 * 1073741824, "DDR3", 1333, 2))
        self.assertFalse(f["phys_ram_estimated"])

    def test_windows_nvme_ddr4(self):
        f = hwphys.parse("HS_DISK=SAMSUNG|512110190592|SSD|NVMe\nHS_RAM=8192|26|3200|2933|Micron\nHS_MEMKB=8000000", "windows")
        self.assertEqual((f["phys_disk_kind"], f["phys_ram_type"], f["phys_ram_speed"]), ("NVMe SSD", "DDR4", 2933))

    def test_smbios_yoksa_memtotal_yukari_yuvarlanir(self):
        f = hwphys.parse("HS_MEMKB=7800000", "linux")
        self.assertEqual(f["phys_ram_bytes"], 8 * 1073741824)
        self.assertTrue(f["phys_ram_estimated"])
        self.assertEqual(hwphys.parse("", "linux"), {})

    def test_extra_fields_and_network(self):
        f = hwphys.parse("HS_F_cpu_phys_cores=6\nHS_F_eth_chip=Realtek RTL8111\nHS_F_serial=To be filled by O.E.M.\n"
                         "HS_F_eth_max_mbps=1000\nHS_NET=1", "linux")
        self.assertEqual((f["cpu_phys_cores"], f["eth_chip"], f["eth_max_mbps"]), (6, "Realtek RTL8111", 1000))
        self.assertNotIn("serial", f)
        self.assertIsNone(f["wifi_chip"])   # ağ okundu, kart yok

    def test_merge_reports_changes_and_keeps_unread(self):
        old = {"phys_ram_bytes": 8 * 1073741824, "phys_ram_estimated": False, "cpu_model": "i5", "wifi_chip": "AX200"}
        data, changes = hwphys.merge(old, hwphys.parse("HS_MEMKB=3900000\nHS_NET=1", "linux"))
        self.assertNotIn("phys_ram_bytes", data)     # tahmin, modülden okunanı ezmez
        self.assertNotIn("cpu_model", data)
        self.assertEqual(changes, ["Wi-Fi kartı: AX200 → yok"])
        _, changes = hwphys.merge(old, hwphys.parse("HS_RAM=16384|DDR4|3200|3200|x", "linux"))
        self.assertEqual(changes, ["RAM: 8 GB → 16 GB"])

    def test_spread_due_count(self):
        from ankamon.tasks import hardware_spread as hs
        at = lambda h, m: datetime.datetime(2026, 1, 5, h, m)
        start = datetime.time(8, 0)
        self.assertEqual(hs.due_count(90, start, 540, at(7, 59)), 0)
        self.assertEqual(hs.due_count(90, start, 540, at(8, 0)), 1)
        self.assertEqual(hs.due_count(90, start, 540, at(12, 29)), 45)
        self.assertEqual(hs.due_count(90, start, 540, at(20, 0)), 90)

if __name__ == "__main__":
    unittest.main()
