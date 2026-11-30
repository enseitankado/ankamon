# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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

"""SPD çözümü (bellek zamanlamaları): gerçek DDR3 modülü (seri numarası silinmiş), kurgusal DDR4, bozuk/tanınmayan yonga.
python3 -m unittest discover -s worker/tests"""

import json
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.executor import hwfacts, memspd  # noqa: E402

DDR3 = bytearray.fromhex("92130b0304210209031101080a00fe00697869306911188120083c3c00f083010000").ljust(256, b"\0")
DDR3[41] = 0x88
DDR3[60:63] = bytes.fromhex("0f1165")
DDR3[117:119] = b"\x80\xce"
DDR3[120:122] = b"\x15\x09"
DDR3[126:128] = bytes.fromhex("8013")  # yongada yazılı sağlama
DDR3[128:146] = b"M471B1G73DX0-YK0  "


def _ddr4() -> bytes:
    """DDR4-2400 CL17: tCK 0,833 (7×125−42 ps), tAA/tRCD/tRP 13,75; tRAS 32; tRC 45,75."""
    d = bytearray(512)
    d[2] = 0x0C
    d[18], d[125] = 7, 256 - 42
    d[20:24] = (sum(1 << (c - 7) for c in range(10, 19))).to_bytes(4, "little")
    d[24] = d[25] = d[26] = 110
    d[28], d[29], d[27] = 256 & 255, 366 & 255, (366 >> 8) << 4 | 256 >> 8
    d[30:32] = (2800).to_bytes(2, "little")
    d[126:128] = memspd._crc16(bytes(d[:126])).to_bytes(2, "little")
    d[320:322] = b"\x80\xad"
    d[329:349] = b"TEST-DDR4".ljust(20)
    return bytes(d)


class MemSpdTest(unittest.TestCase):
    def test_ddr3(self):
        m = memspd.decode(bytes(DDR3))
        self.assertEqual((m["type"], m["rate"], m["maker"], m["part"], m["made"]),
                         ("DDR3", 1600, "Samsung", "M471B1G73DX0-YK0", "2015/09"))
        self.assertEqual(m["profiles"][0], {"rate": 1600, "cl": 11, "rcd": 11, "rp": 11, "ras": 28, "rc": 39, "rfc": 208})
        self.assertEqual([(p["rate"], p["cl"]) for p in m["profiles"]], [(1600, 11), (1333, 9), (1066, 7), (800, 6)])
        self.assertEqual(m["volts"], ["1.5", "1.35"])

    def test_ddr4(self):
        m = memspd.decode(_ddr4())
        p = m["profiles"][0]
        self.assertEqual((m["type"], m["rate"], m["maker"], m["part"]), ("DDR4", 2400, "SK hynix", "TEST-DDR4"))
        self.assertEqual((p["cl"], p["rcd"], p["rp"], p["ras"]), (17, 17, 17, 39))

    def test_ddr4_first_page_only(self):
        self.assertIsNone(memspd.decode(_ddr4()[:256])["part"])

    def test_rejected(self):
        bad = bytearray(DDR3)
        bad[16] ^= 1
        ddr5 = bytearray(DDR3)
        ddr5[2] = 0x12
        for data in (bytes(bad), bytes(ddr5), b"", bytes(256), b"\xff" * 512):
            self.assertIsNone(memspd.decode(data))

    def test_modules_and_label(self):
        mods = memspd.modules(["0-0051 " + bytes(DDR3).hex(), "0-0050 " + bytes(DDR3).hex(), "0-0052 zz", "0-0053 ", "0-0054 00"])
        self.assertEqual([m["dev"] for m in mods], ["0-0050", "0-0051"])
        self.assertEqual(memspd.label(mods), "DDR3-1600 11-11-11-28")
        self.assertIsNone(memspd.label([]))

    def test_hwfacts(self):
        f = hwfacts.parse("ARCH=x86_64\nMEM_SPD=0-0050 " + bytes(DDR3).hex() + "\n")
        self.assertEqual(f["mem_timing"], "DDR3-1600 11-11-11-28")
        self.assertEqual(len(f["mem_spd"]), 1)
        json.dumps(f)
        self.assertEqual(hwfacts.parse("ARCH=x86_64\n")["mem_spd"], [])


if __name__ == "__main__":
    unittest.main()
