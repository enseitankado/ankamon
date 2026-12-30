# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Ekran kilidinin eklentilere açık uçları (kullanıcı isteği 2026-12-30). Çalıştırma: python3 -I worker/tests/test_screenlock_uzantilari.py"""

import os
import subprocess
import sys
import types
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
for ad in ("psycopg", "psycopg.rows", "psycopg.types", "psycopg.types.json"):
    sys.modules.setdefault(ad, types.ModuleType(ad))
sys.modules["psycopg"].OperationalError = Exception
sys.modules["psycopg"].Connection = object
sys.modules["psycopg.rows"].dict_row = None
sys.modules["psycopg.types.json"].Json = dict

from ankamon import ext  # noqa: E402
from ankamon.executor import screenlock  # noqa: E402


class ScreenlockUzantilari(unittest.TestCase):
    def test_scripts_in_uses_only_given_directory(self):
        for name, body in screenlock.scripts_in("/var/lib/ankamon-ornek").items():
            compile(body, name, "exec")
            self.assertIn("/var/lib/ankamon-ornek", body)
            self.assertNotIn(screenlock.DIR + "/", body)
            self.assertNotIn(f'"{screenlock.DIR}"', body)

    def test_unlock_script_with_and_without_parts(self):
        eski = ext.unlock_parts
        try:
            for parts in ([], [{"script": "\nif [ -e /x ]; then was=1; fi\n"}]):
                ext.unlock_parts = lambda parts=parts: parts
                body = screenlock.unlock_script()
                self.assertNotIn("__EXT_UNLOCK__", body)
                self.assertEqual("was=1; fi" in body, bool(parts))
                self.assertEqual(subprocess.run(["bash", "-n"], input=body, text=True, capture_output=True).stderr, "")
        finally:
            ext.unlock_parts = eski


if __name__ == "__main__":
    unittest.main()
