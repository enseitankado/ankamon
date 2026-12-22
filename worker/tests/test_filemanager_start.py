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


"""Dosya yöneticisinin belirli bir dizinde açılması (filemanager/__main__._start_at). Mikrofon/kamera köprüsünün
sınaması özel eklentiye taşındı (2026-12-22): ext/<ad>/worker/tests/test_avstream.py.
python3 worker/tests/test_filemanager_start.py"""

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from ankamon.filemanager import __main__ as fm  # noqa: E402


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
