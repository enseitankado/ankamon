# SPDX-FileCopyrightText: 2026 Özgür Koca
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Başarım skoru (kullanıcı isteği 2026-12-13): 7-Zip benchmark çıktısının ayrıştırılması, skorun geometrik ortalaması, önbellek
ortamı ve hazır işlemin tanımı. python3 -m unittest discover -s worker/tests"""

import json
import math
import os
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.executor import sevenzip_cache as sz  # noqa: E402

# Raspberry Pi 5'te `7zz b 3 -md=24` (artık md=22 ile ölçülür) çıktısı (kısaltılmış).
SAMPLE = """7-Zip (z) 26.06 (arm64) : Copyright (c) 1999-2026 Igor Pavlov : 2026-11-06

RAM size:    4044 MB (LP),  # CPU hardware threads:   4
RAM usage:    455 MB (LP),  # Benchmark threads:      4

                       Compressing  |                  Decompressing
Dict     Speed Usage    R/U Rating  |      Speed Usage    R/U Rating
         KiB/s     %   MIPS   MIPS  |      KiB/s     %   MIPS   MIPS

22:      10757   325   3220  10465  |     207072   365   4836  17666
23:      10945   347   3217  11152  |     204068   370   4776  17658
24:       8792   302   3130   9454  |     196866   367   4705  17276
----------------------------------  | ------------------------------
Avr:     10221   326   3190  10422  |     199415   362   4762  17253
Tot:             344   3976  13837
"""


class ParseBenchmarkTest(unittest.TestCase):
    def test_score_is_geometric_mean_of_compress_and_decompress(self):
        r = sz.parse_benchmark(SAMPLE)
        self.assertEqual((r["compress"], r["decompress"]), (10422, 17253))
        self.assertEqual(r["score"], round(math.sqrt(10422 * 17253)))
        self.assertEqual((r["threads"], r["ram_mb"], r["version"], r["passes"]), (4, 4044, "26.06", 3))

    def test_windows_line_endings(self):
        self.assertEqual(sz.parse_benchmark(SAMPLE.replace("\n", "\r\n"))["score"], sz.parse_benchmark(SAMPLE)["score"])

    def test_falls_back_to_row_averages_without_avr_line(self):
        text = "\n".join(l for l in SAMPLE.splitlines() if not l.startswith(("Avr:", "Tot:")))
        r = sz.parse_benchmark(text)
        self.assertEqual(r["compress"], round((10465 + 11152 + 9454) / 3))
        self.assertEqual(r["decompress"], round((17666 + 17658 + 17276) / 3))

    def test_unparseable_output(self):
        self.assertIsNone(sz.parse_benchmark(""))
        self.assertIsNone(sz.parse_benchmark("Ankamon'un 7-Zip önbelleğinde linux-x64 ikilisi yok."))

    def test_store_writes_device_row(self):
        conn = mock.Mock()
        r = sz.store(conn, 7, SAMPLE)
        sql, args = conn.execute.call_args_list[0][0]
        self.assertIn("UPDATE netscan_state SET version", conn.execute.call_args_list[1][0][0])  # açık gridler tazelenir
        self.assertIn("UPDATE devices SET perf_score", sql)
        self.assertEqual((args[0], args[2]), (r["score"], 7))
        self.assertEqual(json.loads(args[1])["decompress"], 17253)
        self.assertIsNone(sz.store(conn, 7, "bozuk çıktı"))


class CacheEnvTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = self.tmp.name

    def _put(self, key, name, data):
        os.makedirs(os.path.join(self.root, key), exist_ok=True)
        with open(os.path.join(self.root, key, name), "wb") as f:
            f.write(data)
        return sz._sha256(os.path.join(self.root, key, name))  # noqa: SLF001

    def test_env_lists_family_files_with_digests(self):
        sha_x64 = self._put("linux-x64", "7zz", b"\x7fELFx")
        sha_win = self._put("windows", "7zr.exe", b"MZx")
        index = {"version": "26.06", "files": {"linux-x64": {"file": "7zz", "sha256": sha_x64},
                                               "windows": {"file": "7zr.exe", "sha256": sha_win}}}
        with open(os.path.join(self.root, "index.json"), "w", encoding="utf-8") as f:
            json.dump(index, f)
        with mock.patch.object(sz, "DATA_DIR", self.root), mock.patch.dict(os.environ, {"HTTP_PORT": "8080"}):
            linux, windows = sz.action_env("linux"), sz.action_env("windows")
            self.assertEqual(sz.action_env("macos"), {})
        self.assertEqual(linux["ANKAMON_7Z_DOSYALAR"], f"linux-x64={sha_x64}")
        self.assertEqual(windows["ANKAMON_7Z_DOSYALAR"], f"windows={sha_win}")
        self.assertEqual((linux["ANKAMON_7Z_PORT"], linux["ANKAMON_7Z_YOL"], linux["ANKAMON_7Z_SURUM"]),
                         ("8080", "/ankamon-7zip", "26.06"))
        self.assertEqual((linux["ANKAMON_7Z_PASLAR"], linux["ANKAMON_7Z_SOZLUK"]), ("3", "22"))

    def test_tampered_file_is_not_offered(self):
        sha = self._put("linux-x64", "7zz", b"\x7fELFx")
        with open(os.path.join(self.root, "index.json"), "w", encoding="utf-8") as f:
            json.dump({"version": "26.06", "files": {"linux-x64": {"file": "7zz", "sha256": sha}}}, f)
        self._put("linux-x64", "7zz", b"degistirildi")
        with mock.patch.object(sz, "DATA_DIR", self.root), mock.patch.object(sz, "update", side_effect=RuntimeError("ağ yok")):
            self.assertNotIn("ANKAMON_7Z_DOSYALAR", sz.action_env("linux"))


class ActionDefinitionTest(unittest.TestCase):
    def test_action_asks_confirmation_and_gets_server_env(self):
        with open(os.path.join(ROOT, "actions/benchmark/action.json"), encoding="utf-8") as f:
            spec = json.load(f)
        self.assertTrue(spec["confirm"])                # başlatmadan önce kullanıcıdan onay (kullanıcı isteği)
        self.assertEqual(spec["server_env"], ["sevenzip"])
        self.assertIn("tam kapasite", spec["description"])
        self.assertTrue(os.path.exists(os.path.join(ROOT, "actions/benchmark/run.sh")))
        self.assertTrue(os.path.exists(os.path.join(ROOT, "ext/windows/actions/benchmark/run.ps1")) or
                        not os.path.isdir(os.path.join(ROOT, "ext/windows")))


if __name__ == "__main__":
    unittest.main()
