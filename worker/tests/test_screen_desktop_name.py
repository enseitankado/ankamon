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

"""remote.desktop_name: çoğaltıcının VNC masaüstü adı — çözünürlük + görüntünün kaynağı («-src:») + oturum durumu. Biçimin
tarayıcı çözümleyicisiyle (docker/rootfs/screen/index.html regex) birebir uyumunu da doğrular (round-trip).
PYTHONPATH=worker python3 worker/tests/test_screen_desktop_name.py"""

import re
import unittest

from ankamon.screen import remote

# docker/rootfs/screen/index.html'deki masaüstü adı çözümleyicisinin eşi (kaynak «-src:» oturumdan ÖNCE gelir).
_PARSE = re.compile(r"^ankamon-(\d+)x(\d+)(?:-src:([a-z0-9]+))?(?:-(nosession|remote:.*))?$")


class DesktopNameTest(unittest.TestCase):
    def test_dim_only(self):
        self.assertEqual(remote.desktop_name("1920x1080"), "ankamon-1920x1080")

    def test_session_without_source(self):
        self.assertEqual(remote.desktop_name("1920x1080", "nosession"), "ankamon-1920x1080-nosession")

    def test_source_without_session(self):
        self.assertEqual(remote.desktop_name("1920x1080", None, "rdp"), "ankamon-1920x1080-src:rdp")

    def test_source_and_session(self):
        self.assertEqual(remote.desktop_name("1024x768", "nosession", "vnc"), "ankamon-1024x768-src:vnc-nosession")

    def test_source_and_remote_users(self):
        self.assertEqual(remote.desktop_name("800x600", "remote:ali,veli", "rdp"),
                         "ankamon-800x600-src:rdp-remote:ali,veli")

    def test_no_dim_falls_back_to_zero(self):
        self.assertEqual(remote.desktop_name(None, None, "vnc"), "ankamon-0x0-src:vnc")

    def test_nothing_returns_none(self):
        self.assertIsNone(remote.desktop_name(None, None, None))

    def test_round_trips_through_browser_regex(self):
        # Backend'in ürettiği her ad tarayıcı regex'iyle çözülmeli ve dim/kaynak/oturum alanları geri gelmeli: builder ile
        # çözümleyici biçimde AYRILIRSA (ör. kaynak etiketi oturumdan sonraya kaçarsa) önizleme rozeti bozulur, burada yakalanır.
        cases = [
            ("1920x1080", None, None, ("1920", "1080", None, None)),
            ("1920x1080", "nosession", "vnc", ("1920", "1080", "vnc", "nosession")),
            ("1366x768", "remote:ali,veli", "rdp", ("1366", "768", "rdp", "remote:ali,veli")),
            ("1024x768", None, "rdp", ("1024", "768", "rdp", None)),
        ]
        for dim, session, source, expect in cases:
            name = remote.desktop_name(dim, session, source)
            m = _PARSE.match(name)
            self.assertIsNotNone(m, name)
            self.assertEqual(m.groups(), expect, name)


if __name__ == "__main__":
    unittest.main()
