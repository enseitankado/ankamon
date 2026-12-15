# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""speedtest_history.record: biten ölçüm bir kez yazılır, durum dosyası «recorded» olur; atlanan arabirim yazılmaz."""

import json
import os
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon import speedtest, speedtest_history  # noqa: E402


class FakeConn:
    def __init__(self):
        self.calls = []

    def execute(self, sql, params=()):
        self.calls.append((sql, params))


class RecordTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.state = os.path.join(self.tmp.name, "state.json")
        for target, value in ((speedtest, {"STATE": self.state}), (speedtest_history, {"LOCK": os.path.join(self.tmp.name, "lock")})):
            for k, v in value.items():
                p = mock.patch.object(target, k, v)
                p.start()
                self.addCleanup(p.stop)
        self.addCleanup(self.tmp.cleanup)

    def write(self, data):
        with open(self.state, "w", encoding="utf-8") as f:
            json.dump(data, f)

    def test_record_once(self):
        self.write({"state": "done", "started": 100, "finished": 130, "activity": [], "target": {"name": "t"},
                    "results": [{"name": "eth0", "down_mbps": 90.5, "up_mbps": 40.0, "ping_ms": 12.0},
                                {"name": "eth1", "skipped": True, "error": "Bağlantı yok"}]})
        conn = FakeConn()
        self.assertTrue(speedtest_history.record(conn))
        self.assertEqual(len([c for c in conn.calls if "speedtest_points" in c[0]]), 1)   # atlanan yazılmaz
        with open(self.state, encoding="utf-8") as f:
            self.assertTrue(json.load(f)["recorded"])
        self.assertFalse(speedtest_history.record(FakeConn()))   # ikinci çağrı yazmaz

    def test_running_not_recorded(self):
        self.write({"state": "running", "started": 1})
        self.assertFalse(speedtest_history.record(FakeConn()))


if __name__ == "__main__":
    unittest.main()
