# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Windows dosya yöneticisinin açılış dizini (kullanıcı isteği 2026-12-20)."""

import os
import tempfile
import unittest

from ankamon.filemanager import __main__ as fm


class WindowsStartTest(unittest.TestCase):
    def test_start_always_exists(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(fm._start_windows(d, ""), "")          # sürücü okunamadı → bağlama kökü
            os.makedirs(os.path.join(d, "C:", "Users", "Dan", "Desktop"))
            os.makedirs(os.path.join(d, "C:", "Users", "ali.OKUL"))
            os.makedirs(os.path.join(d, "D:"))
            self.assertEqual(fm._start_windows(d, ""), "C:/Users/")
            self.assertEqual(fm._start_windows(d, "yok"), "C:/Users/")
            self.assertEqual(fm._start_windows(d, "dan"), "C:/Users/Dan/Desktop/")
            self.assertEqual(fm._start_windows(d, "ali"), "C:/Users/ali.OKUL/")


if __name__ == "__main__":
    unittest.main()
