# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Windows ekran betiğinin oturum satırı (start.ps1 SESSION=none / SESSION=remote …; kullanıcı isteği 2026-12-13)."""

import unittest

from ankamon.screen import remote


class SessionLineTest(unittest.TestCase):
    def test_none(self):
        out = "PORT=5900\nSESSION=none\nDIM=1920x1080\n"
        self.assertTrue(remote.no_session(out))
        self.assertIsNone(remote.remote_session_users(out))

    def test_remote(self):
        out = "PORT=5900\nSESSION=remote ean,veli\n"
        self.assertTrue(remote.no_session(out))
        self.assertEqual(remote.remote_session_users(out), ["ean", "veli"])

    def test_remote_names_sanitised(self):
        self.assertEqual(remote.remote_session_users("SESSION=remote a<b>,c d\n"), ["ab", "cd"])

    def test_console_session(self):
        out = "PORT=5900\nDIM=1920x1080\n"
        self.assertFalse(remote.no_session(out))
        self.assertIsNone(remote.remote_session_users(out))


class SessionScriptTest(unittest.TestCase):
    def test_found_next_to_start(self):
        import os, tempfile
        with tempfile.TemporaryDirectory() as d:
            start = os.path.join(d, "start.ps1")
            open(start, "w").close()
            self.assertIsNone(remote.session_script(start))
            open(os.path.join(d, "session.ps1"), "w").close()
            self.assertEqual(remote.session_script(start), os.path.join(d, "session.ps1"))

    def test_ext_session_script_fits_cmd_line(self):
        # Uzak oturum betiği de start.ps1 gibi SSH komut satırından gider: cmd.exe sınırı 8191.
        import os
        from unittest import mock
        from ankamon import platforms
        script = os.path.join(os.path.dirname(__file__), "..", "..", "ext", "windows", "screen", "session.ps1")
        script = os.environ.get("ANKAMON_SESSION_PS1", script)
        if not os.path.exists(script):
            self.skipTest("ext/windows yok (ayrı depo)")
        with mock.patch.object(platforms, "shell", lambda f: "powershell"):
            cmd = remote.ext_start_command(script, "windows", ("Ab3dE6gH", "Zx9wV8uT"))
        self.assertLess(len(cmd), 8191)


if __name__ == "__main__":
    unittest.main()
