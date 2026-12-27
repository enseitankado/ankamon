# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later
"""İstemci bileşen sürümleri (kullanıcı isteği 2026-12-21): katalog özetleri güncel mi (kaynak değişip sürüm artmadıysa düşer),
cihaz izlerinin ayrıştırılması ve iz yazan betikler. python3 -I worker/tests/test_client_components.py"""

import glob
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(REPO, "worker"))
os.environ.setdefault("PLATFORMS_DIR", os.path.join(REPO, "platforms"))
os.environ.setdefault("ANKAMON_EXT_DIR", os.path.join(REPO, "ext"))

from ankamon.executor import components  # noqa: E402

_spec = importlib.util.spec_from_file_location("ankamon_bilesen", os.path.join(REPO, "scripts", "ankamon-bilesen.py"))
bilesen = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bilesen)


class KatalogTest(unittest.TestCase):
    def test_ozetler_guncel(self):
        """Kaynak dosyası değişen bileşenin sürümü artırılmış olmalı: python3 scripts/ankamon-bilesen.py --guncelle"""
        for path in bilesen.catalogs():
            self.assertEqual(bilesen.check(path), [], path)

    def test_katalog_alanlari(self):
        seen = set()
        for c in components.catalog():
            key = (c["platform"], c["id"])
            self.assertNotIn(key, seen, f"aynı bileşen iki kez: {key}")
            seen.add(key)
            self.assertIsInstance(c["version"], int)
            self.assertRegex(c["date"], r"^\d{4}-\d\d-\d\d$")
            self.assertTrue(c.get("title") and c.get("refresh"), key)
            if c.get("action"):
                # Yalnız bir eklentide bulunan hazır işlem de olur (ör. windows-7-uyum).
                self.assertTrue(glob.glob(os.path.join(REPO, "actions", c["action"])) or
                                glob.glob(os.path.join(REPO, "ext", "*", "actions", c["action"])), c["action"])
        self.assertIn(("linux", "node-exporter"), seen)
        self.assertEqual(components.for_action("node-exporter", "linux")["id"], "node-exporter")
        self.assertIsNone(components.for_action("reboot", "linux"))
        self.assertIsNone(components.for_action(None, "linux"))

    def test_artirma(self):
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "a.sh"), "w") as fh:
                fh.write("echo 1\n")
            cat = os.path.join(d, "k.json")
            with open(cat, "w") as fh:
                json.dump({"kok": ".", "components": [{"id": "a", "platform": "linux", "files": ["a.sh"], "version": 1,
                                                       "date": "2026-01-01", "sha256": ""}]}, fh)
            self.assertEqual(bilesen.check(cat, True, "2026-02-02"), ["linux/a: sürüm 1 (2026-02-02)"])   # ilk özet: sürüm aynı
            self.assertEqual(bilesen.check(cat), [])
            with open(os.path.join(d, "a.sh"), "w") as fh:
                fh.write("echo 2\n")
            self.assertEqual(len(bilesen.check(cat)), 1)
            bilesen.check(cat, True, "2026-03-03")
            with open(cat) as fh:
                c = json.load(fh)["components"][0]
            self.assertEqual((c["version"], c["date"]), (2, "2026-03-03"))


class IzTest(unittest.TestCase):
    def test_ayristirma(self):
        out = components.parse([
            "BILESEN=node-exporter|3|2026-12-21|1766300000", "BILESEN=katilim|1|2026-12-01|", "BILESEN=../kotu|1|x|1",
            "PAKET=prometheus-node-exporter|1.9.0-1+b2", "ARAC=eta-112|abc123 2026-12-01", "UCUNCU=ultravnc|1.8.3.2",
            "OS_NAME=Debian",
        ])
        self.assertEqual(out["marks"]["node-exporter"], {"version": 3, "date": "2026-12-21", "installed_at": 1766300000})
        self.assertEqual(out["marks"]["katilim"]["installed_at"], None)
        self.assertNotIn("../kotu", out["marks"])
        self.assertEqual(out["third"], {"pkg:prometheus-node-exporter": "1.9.0-1+b2", "tool:eta-112": "abc123 2026-12-01",
                                        "ultravnc": "1.8.3.2"})

    def test_linux_iz_betigi(self):
        c = {"id": "deneme", "version": 4, "date": "2026-12-21"}
        with tempfile.TemporaryDirectory() as d:
            body = components.mark_body(c, "linux").replace(components.LINUX_DIR, d)
            subprocess.run(["bash", "-c", body], check=True)
            with open(os.path.join(d, "deneme")) as fh:
                line = fh.read()
            self.assertRegex(line, r"^4\|2026-12-21\|\d{9,}\n$")
            script = components.linux_script().replace(components.LINUX_DIR, d)
            out = subprocess.run(["bash", "-c", script], capture_output=True, text=True).stdout
            self.assertEqual(components.parse(out.splitlines())["marks"]["deneme"]["version"], 4)
        self.assertIn("Set-ItemProperty", components.mark_body(c, "windows"))
        self.assertIsNone(components.mark_body(c, "macos"))


if __name__ == "__main__":
    unittest.main()
