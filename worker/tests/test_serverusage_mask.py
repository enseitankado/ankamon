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

"""Alt çubuk kaynak kullanımı penceresinin komut satırı gizlemesi (serverusage.mask_cmdline_secrets): pencere süreçlerin
komut satırını gösterir; görev parametresi parolalar, smbclient -U kullanıcı%parola ve parola=… biçimleri görünmemeli.
python3 -m unittest discover -s worker/tests"""

import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.serverusage import mask_cmdline_secrets  # noqa: E402


class ServerUsageCmdlineMaskTest(unittest.TestCase):
    def test_runner_env_masks_quoted_and_plain(self):
        # runner ANKAMON_SSHLOG_MASK'e değerin düz ve kabuk tırnaklı yazımını koyar (bkz. runner/stream.py).
        cmd = "ssh -T root@192.0.2.10 export YENI='gizli deger'; chpasswd <<< \"kullanici:gizli deger\""
        out = mask_cmdline_secrets(cmd, ["gizli deger", "'gizli deger'"])
        self.assertNotIn("gizli", out)
        self.assertIn("export YENI=***", out)

    def test_smbclient_user_password(self):
        out = mask_cmdline_secrets("smbclient -g -L //192.0.2.5 -t 8 -U yonetici%Parola123")
        self.assertEqual(out, "smbclient -g -L //192.0.2.5 -t 8 -U yonetici%***")

    def test_assignments_and_flags(self):
        out = mask_cmdline_secrets("x password=abc --passwd 'a b' PGPASSWORD=xyz token: t0k")
        for secret in ("abc", "a b", "xyz", "t0k"):
            self.assertNotIn(secret, out)

    def test_harmless_command_lines_unchanged(self):
        for cmd in ("sshpass -e ssh -o PubkeyAuthentication=no -o PreferredAuthentications=password,keyboard-interactive",
                    "postgres: ankamon ankamon 127.0.0.1(45302) idle", "python3 -m ankamon.runner"):
            self.assertEqual(mask_cmdline_secrets(cmd), cmd)


if __name__ == "__main__":
    unittest.main()
