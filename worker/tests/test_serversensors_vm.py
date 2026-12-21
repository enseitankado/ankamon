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

"""serversensors.detect_vm: Ankamon sunucusunun sanal makinede çalıştığının anlaşılması (kullanıcı isteği 2026-12-22)."""

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from ankamon import serversensors  # noqa: E402


class DetectVmTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.dmi = os.path.join(self.dir, "dmi")
        os.makedirs(self.dmi)
        self.cpu = os.path.join(self.dir, "cpuinfo")
        self.write(self.cpu, "processor : 0\nflags : fpu vme de pse\n")

    def write(self, path, text):
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)

    def detect(self):
        return serversensors.detect_vm(dmi=self.dmi, cpuinfo=self.cpu, hypervisor=os.path.join(self.dir, "yok"),
                                       dt=os.path.join(self.dir, "yok2"))

    def test_real_hardware(self):
        self.write(os.path.join(self.dmi, "sys_vendor"), "Dell Inc.\n")
        self.assertIsNone(self.detect())

    def test_qemu_dmi(self):
        self.write(os.path.join(self.dmi, "sys_vendor"), "QEMU\n")
        self.assertEqual(self.detect(), {"kind": "QEMU/KVM"})

    def test_hyperv(self):
        self.write(os.path.join(self.dmi, "sys_vendor"), "Microsoft Corporation\n")
        self.write(os.path.join(self.dmi, "product_name"), "Virtual Machine\n")
        self.assertEqual(self.detect(), {"kind": "Hyper-V"})

    def test_hypervisor_flag(self):
        self.write(self.cpu, "flags : fpu vme hypervisor lahf_lm\n")
        self.assertEqual(self.detect(), {"kind": "sanal makine"})

    def test_no_files(self):
        os.rmdir(self.dmi)
        os.remove(self.cpu)
        self.assertIsNone(self.detect())


if __name__ == "__main__":
    unittest.main()
