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
"""Yabancı blok keşfi (netscan/discovery.py, kullanıcı isteği 2026-12-23): ARP çözümleme, blok seçimi, tarama parçaları,
DHCP yanıtının okunması."""

import os
import socket
import struct
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from ankamon.netscan import discovery as d  # noqa: E402
from ankamon.netscan import probe  # noqa: E402

_XML = """<?xml version="1.0"?><nmaprun><prescript><script id="broadcast-dhcp-discover" output="x">
<table key="Response 1 of 1"><elem key="Interface">eth0</elem><elem key="IP Offered">192.168.3.20</elem>
<elem key="DHCP Message Type">DHCPOFFER</elem><elem key="Server Identifier">192.168.0.1</elem>
<elem key="Subnet Mask">255.255.248.0</elem><elem key="Router">192.168.0.1</elem>
<table key="Domain Name Server"><elem>192.168.0.1</elem><elem>8.8.8.8</elem></table></table>
</script></prescript></nmaprun>"""


def _arp(spa: str, sha: str = "aabbccddeeff", op: int = 1) -> bytes:
    return (b"\xff" * 6 + bytes.fromhex(sha) + b"\x08\x06" + struct.pack("!HHBBH", 1, 0x0800, 6, 4, op)
            + bytes.fromhex(sha) + socket.inet_aton(spa) + b"\x00" * 6 + socket.inet_aton("10.0.8.1"))


class DiscoveryTest(unittest.TestCase):
    def test_parse_arp(self):
        self.assertEqual(d.parse_arp(_arp("10.0.8.15")), ("aa:bb:cc:dd:ee:ff", "10.0.8.15", "10.0.8.1"))
        self.assertIsNone(d.parse_arp(b"\x00" * 60))          # ARP değil

    def test_candidate(self):
        self.assertTrue(d.candidate("10.0.8.15"))
        for ip in ("0.0.0.0", "169.254.3.4", "127.0.0.1", "224.0.0.251", "255.255.255.255", "x"):
            self.assertFalse(d.candidate(ip), ip)

    def test_block_for(self):
        self.assertEqual(str(d.block_for("10.0.8.15", [])), "10.0.8.0/24")
        self.assertEqual(str(d.block_for("192.168.3.7", ["192.168.0.0/21"])), "192.168.0.0/21")
        self.assertEqual(str(d.block_for("10.5.3.2", ["10.0.0.0/8"])), "10.5.0.0/20")   # çok büyük blok daraltılır

    def test_scan_targets_excludes_inner_networks(self):
        self.assertEqual(d.scan_targets("192.168.0.0/21", ["192.168.0.0/24", "192.168.0.0/21", "10.0.0.0/8"]),
                         ["192.168.1.0/24", "192.168.2.0/23", "192.168.4.0/22"])
        self.assertEqual(d.scan_targets("10.0.8.0/24", []), ["10.0.8.0/24"])

    def test_parse_up(self):
        """Varlıklar ▸ Erişim (2026-12-25): yalnız yanıt veren adresler ulaşılır sayılır; bozuk çıktı «ölçülemedi»dir."""
        host = ('<host><status state="%s" reason="%s"/><address addr="%s" addrtype="ipv4"/>'
                '<address addr="AA:BB:CC:00:00:01" addrtype="mac"/></host>')
        xml = "<nmaprun>" + host % ("up", "reset", "192.168.3.5") + host % ("down", "no-response", "192.168.3.6") + "</nmaprun>"
        self.assertEqual(probe.parse_up(xml), {"192.168.3.5"})
        self.assertEqual(probe.parse_up("<nmaprun></nmaprun>"), set())
        self.assertIsNone(probe.parse_up("<nmaprun>"))

    def test_dhcp_xml(self):
        offers = d.parse_dhcp_xml(_XML)
        self.assertEqual(len(offers), 1)
        self.assertEqual(offers[0]["Server Identifier"], "192.168.0.1")
        self.assertEqual(offers[0]["Domain Name Server"], "192.168.0.1, 8.8.8.8")
        self.assertEqual(str(d.offer_cidr(offers[0])), "192.168.0.0/21")
        self.assertEqual(d.parse_dhcp_xml("bozuk"), [])


if __name__ == "__main__":
    unittest.main()
