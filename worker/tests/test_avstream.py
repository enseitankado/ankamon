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


"""Mikrofon dinleme / kamera izleme köprüsü (screen/avstream.py) ve dosya yöneticisinin belirli dizinde açılması.
python3 worker/tests/test_avstream.py"""

import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from ankamon.filemanager import __main__ as fm  # noqa: E402
from ankamon.screen import avstream  # noqa: E402


class AvStreamTest(unittest.TestCase):
    def test_linux_command_is_valid_shell_and_injection_free(self):
        for kind, dev in (("mic", "2"), ("cam", "video0"), ("mic", "2; reboot"), ("cam", "x$(id)")):
            cmd = avstream.linux_command(kind, dev, 1280)
            self.assertNotIn("reboot", cmd)          # geçersiz aygıt kimliği betiğe geçmez (regex ile süzülür)
            self.assertNotIn("x$(id)", cmd)
            self.assertEqual(subprocess.run(["sh", "-n"], input=cmd.encode()).returncode, 0)

    def test_no_notice_to_device(self):
        # Cihazdaki kullanıcıya bildirim gösterilmez (kullanıcı isteği 2026-12-22).
        self.assertNotIn("notify-send", avstream.linux_command("mic", "2", 1280))
        self.assertFalse(hasattr(avstream, "NOTICE"))

    def test_device_id_filter(self):
        for ok in ("2", "video0", "{A7CCAAAC-82A0-4101-AE7E-2971A6EB6D14}", "USB\\VID_534D&PID_2109&MI_00\\6&194D&0&0000"):
            self.assertTrue(avstream._DEV_RE.match(ok), ok)
        for bad in ("", "a'b", "a\nb", 'a"b', "$(x)", "x" * 201):
            self.assertFalse(avstream._DEV_RE.match(bad), bad)

    def test_close_reason(self):
        self.assertEqual(avstream.close_reason(49, "BUSY ffmpeg\n"), (4010, "ffmpeg"))
        self.assertEqual(avstream.close_reason(48, "")[0], 4008)
        self.assertEqual(avstream.close_reason(52, "")[0], 4011)
        self.assertEqual(avstream.close_reason(255, "")[0], 4002)

    def test_huffman(self):
        sos = b"\xff\xda\x00\x04ab" + b"veri"
        bare = b"\xff\xd8" + b"\xff\xe0\x00\x04zz" + sos
        fixed = avstream.with_huffman(bare)
        self.assertEqual(fixed, bare[:-len(sos)] + avstream.STD_HUFFMAN + sos)
        self.assertEqual(avstream.with_huffman(fixed), fixed)
        self.assertEqual(len(avstream.STD_HUFFMAN), 420)


class StartPathTest(unittest.TestCase):
    def test_start_at(self):
        with tempfile.TemporaryDirectory() as root:
            os.makedirs(os.path.join(root, "media/ali/DERS NOTU"))
            os.makedirs(os.path.join(root, "E:"))
            self.assertEqual(fm._start_at(root, "/media/ali/DERS NOTU"), "media/ali/DERS NOTU/")
            self.assertEqual(fm._start_at(root, "E:"), "E:/")
            self.assertEqual(fm._start_at(root, "E:\\"), "E:/")
            self.assertIsNone(fm._start_at(root, "/media/yok"))
            self.assertIsNone(fm._start_at(root, "/../../etc"))


if __name__ == "__main__":
    unittest.main()
