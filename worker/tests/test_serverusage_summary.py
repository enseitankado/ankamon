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

"""Kaynak kullanımı penceresinin özeti (serverusage._summary, kullanıcı isteği 2026-12-09): ana makinenin CPU / RAM / disk /
ağ yüzdeleri ile Ankamon konteynerininkiler; RAM önbellek hariç (memory_without_cache — alt çubuktaki RAM ile aynı hesap).
python3 -m unittest discover -s worker/tests"""

import os
import sys
import unittest
from types import SimpleNamespace
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon import serverusage  # noqa: E402

DISKSTATS = """   8       0 sda 100 0 2000 10 200 0 4000 20 0 300 30 0 0 0 0
   8       1 sda1 90 0 1900 9 190 0 3900 19 0 290 29 0 0 0 0
   7       0 loop0 5 0 10 0 0 0 0 0 0 1 0 0 0 0 0
  11       0 sr0 1 0 8 0 0 0 0 0 0 1 0 0 0 0 0
 253       0 dm-0 50 0 1000 5 100 0 2000 10 0 150 15 0 0 0 0
"""


class MemoryWithoutCacheTest(unittest.TestCase):
    def test_file_cache_and_reclaimable_slab_are_excluded_shmem_counts(self):
        # current 1000 = anon 300 + file 400 (içinde shmem 100) + kernel 300 (içinde geri kazanılabilir slab 250)
        stat = {"file": 400, "shmem": 100, "slab_reclaimable": 250}
        self.assertEqual(serverusage.memory_without_cache(1000, stat), 1000 - 300 - 250)

    def test_missing_values(self):
        self.assertIsNone(serverusage.memory_without_cache(None, {}))
        self.assertEqual(serverusage.memory_without_cache(500, {}), 500)
        self.assertEqual(serverusage.memory_without_cache(100, {"file": 900}), 0)


class HostReadersTest(unittest.TestCase):
    def test_host_cpu_counts_iowait_as_idle(self):
        text = "cpu  100 0 50 800 50 0 0 0 7 0\ncpu0 1 2 3 4 5 6 7 8 0 0\n"
        with mock.patch.object(serverusage, "_read_text", return_value=text):
            self.assertEqual(serverusage._host_cpu(), (1000, 850))

    def test_host_memory_uses_mem_available(self):
        text = ("MemTotal:  4000 kB\nMemFree: 200 kB\nMemAvailable: 1000 kB\nBuffers: 10 kB\nCached: 500 kB\n"
                "Shmem: 100 kB\nSReclaimable: 50 kB\n")
        with mock.patch.object(serverusage, "_read_text", return_value=text):
            m = serverusage._host_memory()
        self.assertEqual(m["used"], 3000 * 1024)
        self.assertEqual(m["total"], 4000 * 1024)
        self.assertEqual(m["cache"], (10 + 400 + 50) * 1024)

    def test_host_disks_only_physical_whole_disks(self):
        physical = {"/sys/block/sda/device", "/sys/block/sr0/device"}
        with mock.patch.object(serverusage, "_read_text", return_value=DISKSTATS), \
                mock.patch.object(serverusage.os.path, "exists", side_effect=lambda p: p in physical):
            disks = serverusage._host_disks()
        # Bölüm (sda1), loop, LVM (dm-0) ve CD (sr0) sayılmaz; kesim 512 bayt.
        self.assertEqual(disks, {"sda": (2000 * 512, 4000 * 512, 300)})


class SummaryTest(unittest.TestCase):
    def setUp(self):
        # __init__ /run/ankamon'a yazar — sınamada yalnız _summary'nin kullandığı alanlar.
        self.s = object.__new__(serverusage.ServerUsageSampler)
        self.s.prev_sum = {}
        self.s.ncpu = 4

    def _run(self, dt, cpu, disks, cg_cpu, cg_io, ifaces):
        mem = {"used": 1000, "cache": 50, "limit": None, "host_total": 4000}
        vfs = SimpleNamespace(f_blocks=100, f_bfree=40, f_bavail=30, f_frsize=1)
        with mock.patch.object(serverusage, "_host_cpu", return_value=cpu), \
                mock.patch.object(serverusage, "_host_disks", return_value=disks), \
                mock.patch.object(serverusage, "_cgroup_cpu_usec", return_value=cg_cpu), \
                mock.patch.object(serverusage, "_cgroup_io", return_value=cg_io), \
                mock.patch.object(serverusage, "_host_memory", return_value={"used": 2000, "total": 4000, "cache": 100}), \
                mock.patch.object(serverusage.os, "statvfs", return_value=vfs):
            return self.s._summary(dt, mem, ifaces)

    def test_first_sample_has_no_rates_but_has_levels(self):
        out = self._run(None, (1000, 800), {"sda": (0, 0, 0)}, 0, (0, 0), [])
        h, a = out["host"], out["ankamon"]
        self.assertIsNone(h["cpu"])
        self.assertIsNone(h["disk_busy"])
        self.assertIsNone(a["cpu"])
        self.assertEqual(h["mem_pct"], 50.0)
        self.assertEqual(a["mem_pct"], 25.0)  # sınır yok → ana makinenin toplam belleğine göre
        self.assertEqual(h["fs_pct"], 66.7)  # df gibi: kullanılan / (kullanılan + kullanılabilir)
        self.assertEqual(out["ncpu"], 4)

    def test_rates_and_percentages(self):
        self._run(None, (1000, 800), {"sda": (0, 0, 0)}, 0, (0, 0), [])
        ifaces = [{"name": "eth0", "rx": 12_500_000, "tx": 1_000, "speed": 1000},
                  {"name": "wlan0", "rx": 500, "tx": 500, "speed": None}]
        out = self._run(0.5, (1100, 850), {"sda": (512_000, 1_024_000, 250)}, 1_000_000, (1000, 2000), ifaces)
        h, a = out["host"], out["ankamon"]
        self.assertEqual(h["cpu"], 50.0)  # 100 tikin 50'si boşta
        self.assertEqual(h["disk_busy"], 50.0)  # 0,5 sn'nin 250 ms'si G/Ç'de
        self.assertEqual(h["disk_name"], "sda")
        self.assertEqual((h["disk_rd"], h["disk_wr"]), (1_024_000, 2_048_000))
        self.assertEqual(a["cpu"], 50.0)  # 1 sn CPU / 0,5 sn / 4 çekirdek
        self.assertEqual((a["disk_rd"], a["disk_wr"]), (2000, 4000))
        self.assertEqual(h["net_rx"], 12_500_500)
        self.assertEqual(h["net_pct"], 10.0)  # 100 Mbit/sn ÷ 1 Gbit/sn; hızı bilinmeyen kart yüzdeye girmez
        self.assertEqual((h["net_iface"], h["net_speed"]), ("eth0", 1000))

    def test_new_disk_without_previous_sample_is_skipped(self):
        self._run(None, (1000, 800), {}, 0, (0, 0), [])
        out = self._run(0.5, (1100, 850), {"sdb": (512, 512, 100)}, 0, (0, 0), [])
        self.assertIsNone(out["host"]["disk_busy"])
        self.assertEqual(out["host"]["disk_rd"], 0)


if __name__ == "__main__":
    unittest.main()
