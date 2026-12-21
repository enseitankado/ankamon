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

"""Mikrofon/kamera yoklaması (executor/avdev.py): Linux ve Windows satırlarının çözümlenmesi, netifs'e eklenmesi.
python3 -I worker/tests/test_avdev.py"""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from ankamon.executor import avdev, netif  # noqa: E402

LINUX = """MC 2|usb|C-Media Electronics Inc.      |USB PnP Sound Device|USB Audio|busy||08bb:2902
MC 0|internal|||HDA Intel PCH|idle|off|
MC 1|internal|||HDA Intel PCH|idle|on|
MC 3|internal|||HDA Intel PCH|idle|?|
MC 4|usb|MACROSILICON|USB3.0 Capture|USB Audio|idle|off|534d:2109
CM video0|HD Webcam|usb|Logitech|C270|uvcvideo|046d:0825|
CM video1|HD Webcam|usb|Logitech|C270|uvcvideo|046d:0825|
"""
WINDOWS = """NI Ethernet|ethernet|up|1|d8:9e:f3:1e:55:45|1000|Intel(R) Ethernet|
ND Ethernet|GENERAL.STATE:100
MC {EC8F}|virtual||DroidCam Virtual Audio|Microphone|||
MC {CAE6}|usb||USB3.0 Capture|Digital Audio Interface|||534d:2109
CM USB\\VID_534D&PID_2109&MI_00\\6&1|USB3.0 Capture|usb|Microsoft||usbvideo|534d:2109|
CM USB\\VID_0AC8&PID_303B\\5&1|PC Camera|usb||||0ac8:303b|nodriver
MU Zoom.exe
MU Zoom.exe
"""


class AvdevTest(unittest.TestCase):
    def test_linux(self):
        av = avdev.parse(LINUX)
        self.assertEqual([m["id"] for m in av["mic"]], ["2", "1"])     # jakı boş/ölçülemeyen dahili kart, yakalama kartı sayılmaz
        self.assertEqual(av["mic"][0]["vendor"], "C-Media Electronics Inc.")
        self.assertEqual(av["mic"][0]["state"], "busy")
        self.assertTrue(av["mic"][1]["jack"])
        self.assertEqual(len(av["cam"]), 1)                            # aynı USB kameranın ikinci düğümü atlanır
        self.assertEqual(av["cam"][0]["usb_id"], "046d:0825")

    def test_windows_merge(self):
        out = avdev.merge(netif.parse(WINDOWS), avdev.parse(WINDOWS))
        self.assertEqual(out["ifaces"][0]["name"], "Ethernet")
        self.assertEqual([m["bus"] for m in out["mic"]], ["virtual", "usb"])
        self.assertEqual(out["mic_apps"], ["Zoom.exe"])
        self.assertEqual(out["cam"][0]["driver"], "usbvideo")
        self.assertEqual([c["state"] for c in out["cam"]], ["", "nodriver"])
        self.assertNotIn("cam_apps", out)                              # boş liste yazılmaz

    def test_nothing(self):
        self.assertIsNone(avdev.merge(None, avdev.parse("")))
        only = avdev.merge(None, avdev.parse("CM video0|Cam|usb|||uvcvideo||\n"))
        self.assertEqual(only["ifaces"], [])
        self.assertEqual(len(only["cam"]), 1)


if __name__ == "__main__":
    unittest.main()
