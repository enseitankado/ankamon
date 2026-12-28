# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Uyandırma paketi (executor/wol.py): sunucunun bağlı olmadığı ağdaki cihazda «gönderildi» denmez (kullanıcı bildirimi 2026-12-29).
Ağa paket çıkmaz (soket sahte). python3 -I worker/tests/test_wol.py"""

import os
import sys
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.executor import wol  # noqa: E402

MAC = "00:00:5e:00:53:07"
NETS = [{"iface": "eth0", "cidr": "192.0.2.0/24"}]


class WakeTest(unittest.TestCase):
    def _wake(self, ip, nets=NETS, mac=MAC):
        sock = mock.MagicMock()
        sock.__enter__.return_value = sock
        with mock.patch.object(wol.ifaces, "networks", return_value=nets), mock.patch.object(wol.socket, "socket", return_value=sock):
            ok, text = wol.wake(mac, ip)
        return ok, text, [c.args[1] for c in sock.sendto.call_args_list]

    def test_same_network(self):
        ok, text, sent = self._wake("192.0.2.7")
        self.assertTrue(ok)
        self.assertIn("gönderildi", text)
        self.assertIn(("192.0.2.255", 9), sent)

    def test_other_network_sends_but_says_it_cannot_reach(self):
        ok, text, sent = self._wake("198.51.100.7")
        self.assertFalse(ok)
        self.assertIn(("192.0.2.255", 9), sent)   # kayıttaki IP eskimiş olabilir: yine gönderilir
        self.assertNotIn("gönderildi", text)
        # Son satır cihaza göre değişmez: çok cihazlı işte bildirim tek neden yazabilsin.
        self.assertEqual(text.split("\n")[-1], self._wake("203.0.113.9")[1].split("\n")[-1])

    def test_unknown_address_or_networks_is_not_judged(self):
        self.assertTrue(self._wake(None)[0])
        self.assertTrue(self._wake("bozuk")[0])
        self.assertTrue(self._wake("198.51.100.7", nets=[])[0])

    def test_no_mac(self):
        ok, _, sent = self._wake("192.0.2.7", mac=None)
        self.assertFalse(ok)
        self.assertEqual(sent, [])


if __name__ == "__main__":
    unittest.main()
