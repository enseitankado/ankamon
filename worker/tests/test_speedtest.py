# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Hız testi (worker/ankamon/speedtest.py): arabirim süzgeci ve akış toplama; ağa çıkmadan."""

import os
import sys
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon import speedtest  # noqa: E402


class InterfaceFilterTest(unittest.TestCase):
    def test_virtual_names_skipped(self):
        with mock.patch("os.listdir", return_value=["lo", "eth0", "docker0", "br-1a2b", "veth9", "wlan0"]):
            self.assertEqual(speedtest.interfaces(), ["eth0", "wlan0"])


class ThroughputTest(unittest.TestCase):
    def test_sums_streams_and_reports_error_when_nothing_flows(self):
        with mock.patch.object(speedtest, "curl_stream", return_value=(12_500_000, 4.0, 0)), \
                mock.patch.object(speedtest, "STREAMS", 2):
            mbps, err = speedtest.throughput("eth0", None, None)
        self.assertIsNone(err)
        self.assertGreater(mbps, 0)
        with mock.patch.object(speedtest, "curl_stream", return_value=(0, 0.0, 6)), mock.patch.object(speedtest, "STREAMS", 2):
            self.assertEqual(speedtest.throughput("eth0", None, None), (None, "ad çözülemedi (DNS)"))


if __name__ == "__main__":
    unittest.main()
