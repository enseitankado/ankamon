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


if __name__ == "__main__":
    unittest.main()
