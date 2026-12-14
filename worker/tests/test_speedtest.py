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


class LatencyTest(unittest.TestCase):
    def test_best_sample_and_remote_ip_reported_per_sample(self):
        outs = ["0.045 1.2.3.4", "0.031 1.2.3.4", "garbage"]
        procs = [mock.Mock(stdout=o) for o in outs]
        seen = []
        with mock.patch("subprocess.run", side_effect=procs):
            res = speedtest.latency("eth0", None, lambda ms, ip: seen.append((ms, ip)))
        self.assertEqual(res, {"ping_ms": 31.0, "remote_ip": "1.2.3.4"})
        self.assertEqual(seen, [(45.0, "1.2.3.4"), (31.0, "1.2.3.4")])

    def test_unreachable_gives_none(self):
        with mock.patch("subprocess.run", return_value=mock.Mock(stdout="0.000 ")):
            self.assertEqual(speedtest.latency("eth0", None), {"ping_ms": None, "remote_ip": ""})


class LiveSamplerTest(unittest.TestCase):
    def test_counter_delta_becomes_mbps(self):
        import threading
        stop, rates = threading.Event(), []
        counters = iter([0, 1_250_000, 2_500_000])

        def fake_counter(name, upload):
            try:
                return next(counters)
            except StopIteration:
                stop.set()
                return 2_500_000

        with mock.patch.object(speedtest, "counter", side_effect=fake_counter), mock.patch.object(speedtest, "SAMPLE_EVERY", 0.05):
            speedtest.sample_live("eth0", False, stop, rates.append)
        self.assertTrue(rates)
        self.assertTrue(all(r > 0 for r in rates[:2]))


class ProgressStateTest(unittest.TestCase):
    def test_main_reports_target_steps_and_final_state(self):
        import json
        import tempfile
        info = {"name": "eth0", "kind": "wired", "mac": "", "up": True, "carrier": True, "link_mbps": 1000.0, "duplex": "full", "mtu": 1500}
        writes = []

        def fake_measure(info_, upload, cacert, progress):
            result = dict(info_, ip="10.0.0.2", ping_ms=12.0, down_mbps=90.0, up_mbps=20.0, remote_ip="1.1.1.1", error=None)
            progress(result, "ping", live=12.0, remote_ip="1.1.1.1")
            progress(result, "down", live=55.5, settled="ping")
            return result

        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(speedtest, "STATE", tmp + "/st.json"), \
                mock.patch.object(speedtest, "interfaces", return_value=["eth0"]), \
                mock.patch.object(speedtest, "link_info", return_value=info), \
                mock.patch.object(speedtest, "measure", side_effect=fake_measure), \
                mock.patch.object(speedtest, "UPLOAD_BYTES", 10), \
                mock.patch.object(speedtest, "ca_bundle", return_value=None), \
                mock.patch.object(speedtest, "write_state", side_effect=lambda st: writes.append(json.loads(json.dumps(st)))):
            self.assertEqual(speedtest.main(), 0)
        running = [w for w in writes if w["state"] == "running"]
        self.assertTrue(any(w["phase"] == "down" and w["live"] == 55.5 and w["step"] == 1 for w in running))
        self.assertTrue(any(w["target"]["ip"] == "1.1.1.1" for w in running))
        self.assertEqual(running[0]["steps_total"], 3)
        self.assertEqual(running[0]["interfaces"], ["eth0"])
        self.assertEqual(writes[-1]["state"], "done")
        self.assertEqual(writes[-1]["step"], 3)
        self.assertEqual(len(writes[-1]["results"]), 1)


class ActivityLoopTest(unittest.TestCase):
    def test_average_over_windows_and_relative_score(self):
        import sys
        import threading
        import types
        stop = threading.Event()
        windows = iter([{"aa:aa:aa:aa:aa:01": {"kbps": 100.0}, "aa:aa:aa:aa:aa:02": {"kbps": 50.0}},
                        {"aa:aa:aa:aa:aa:01": {"kbps": 100.0}, "ff:ff:ff:ff:ff:ff": {"kbps": 999.0}}])
        calls = []

        def observe(cap, own, window, exclude_dst=None):
            calls.append(exclude_dst)
            return next(windows)

        published = []

        def publish(rows, n, note):
            published.append((rows, n, note))
            if n >= 2:
                stop.set()

        conn = mock.MagicMock()
        conn.__enter__.return_value = conn
        conn.execute.return_value.fetchall.return_value = [
            {"id": 1, "mac": "aa:aa:aa:aa:aa:01", "name": "PC-1"}, {"id": 2, "mac": "aa:aa:aa:aa:aa:02", "name": "PC-2"}]
        fake_db = types.SimpleNamespace(connect=lambda: conn)
        fake_ifaces = types.SimpleNamespace(networks=lambda: [{"iface": "eth0", "local_macs": {"10.0.0.1": ("bb:bb:bb:bb:bb:bb", "eth0")}}])
        fake_store = types.SimpleNamespace(scannable=lambda c, nets: nets)
        fake_flows = types.SimpleNamespace(observe=observe)
        pkg = types.SimpleNamespace(flows=fake_flows, ifaces=fake_ifaces, store=fake_store)
        with mock.patch.dict(sys.modules, {"ankamon.db": fake_db, "ankamon.netscan": pkg, "ankamon.netscan.flows": fake_flows,
                                           "ankamon.netscan.ifaces": fake_ifaces, "ankamon.netscan.store": fake_store}):
            speedtest.activity_loop(stop, publish)
        rows, n, note = published[-1]
        self.assertEqual(n, 2)
        self.assertEqual(rows, [{"id": 1, "name": "PC-1", "score": 100}, {"id": 2, "name": "PC-2", "score": 25}])
        self.assertEqual(calls[0], {"bb:bb:bb:bb:bb:bb"})   # sunucuya gelen (hız testi) trafiği sayılmaz


if __name__ == "__main__":
    unittest.main()
