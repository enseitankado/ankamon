# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Eklenti verilerini silme kararı (tasks/ext_purge.decide). python3 -I worker/tests/test_ext_purge.py"""

import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.tasks import ext_purge  # noqa: E402


class DecideTest(unittest.TestCase):
    def test_only_after_host_confirms(self):
        d = ext_purge.decide
        ok = {"state": "ok", "message": "Eklenti silindi: wifi"}
        self.assertEqual(d("wifi", ok, False), "purge")
        self.assertEqual(d("wifi", ok, True), "wait")          # dizin hâlâ var: eski konteyner
        self.assertEqual(d("wif", ok, False), "wait")          # başka eklentinin sonucu
        self.assertEqual(d("wifi", {"state": "running", "message": "Eklenti siliniyor: wifi"}, False), "wait")
        self.assertEqual(d("wifi", {}, False), "wait")
        self.assertEqual(d("wifi", {"state": "error", "message": "İşlem tamamlanamadı"}, True), "cancel")

    def test_host_run_file(self):
        with tempfile.NamedTemporaryFile("w", suffix="run", encoding="utf-8") as f:
            f.write("state=ok\nstarted=1\nfinished=2\nmessage=Eklenti silindi: a=b\n")
            f.flush()
            self.assertEqual(ext_purge.host_run(f.name)["message"], "Eklenti silindi: a=b")
        self.assertEqual(ext_purge.host_run("/yok/update-run"), {})


if __name__ == "__main__":
    unittest.main()
