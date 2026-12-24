# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Windows eklentisi worker/remote_install.py: yönetici hesabıyla uzaktan istemci kurma (kullanıcı isteği 2026-12-24). Ağ yok:
kanallar taklit. Gerçek Windows'larla sınama ayrıdır (7 … Server 2025). Eklenti yoksa atlanır."""

import os
import sys
import unittest
from unittest import mock

_DIR = os.path.join(os.environ.get("EXT_DIR") or os.path.join(os.path.dirname(__file__), "..", "..", "ext"), "windows", "worker")
if os.path.isfile(os.path.join(_DIR, "remote_install.py")):
    sys.path.insert(0, _DIR)
    import remote_install as ri
else:
    ri = None

_COMMAND = "powershell -NoProfile -ExecutionPolicy Bypass -Command \"iex 'x'\""


@unittest.skipIf(ri is None, "Windows eklentisi yok")
class CommandTest(unittest.TestCase):
    def test_silent_command_is_plain_text(self):
        got = ri.silent_command(_COMMAND)
        self.assertIn("$env:ANKAMON_UZAKTAN='1';", got)
        self.assertTrue(got.endswith("iex 'x'\""))
        self.assertNotIn("EncodedCommand", got)
        for bad in ("iex 'x'", _COMMAND.replace("'x'", "%TEMP%"), _COMMAND.replace("'x'", '"x"')):
            self.assertRaises(ValueError, ri.silent_command, bad)

    def test_task_arguments_have_no_environment_variable(self):
        """Windows 7 görev zamanlayıcısı, içinde %DEĞİŞKEN% olan argümanı 1024 karakterden uzunsa reddeder (0x80070057)."""
        with mock.patch.object(ri, "_start_tsch") as start, mock.patch.object(ri, "_wait_file", return_value=""):
            ri._run("tsch", "192.0.2.1", "Administrator", "p", "komut", lambda: True, True)
        self.assertNotIn("%", start.call_args.args[3])

    def test_split_user(self):
        self.assertEqual(ri.split_user("OKUL\\ali"), ("OKUL", "ali"))
        self.assertEqual(ri.split_user(".\\ali"), ("", "ali"))
        self.assertEqual(ri.split_user("ali"), ("", "ali"))


@unittest.skipIf(ri is None, "Windows eklentisi yok")
class InstallTest(unittest.TestCase):
    def install(self, up, run, check=None, accounts=(("Administrator", "gizli-1"), ("yedek", "gizli-2")), keyed=True, method="auto"):
        with mock.patch.object(ri, "available", return_value=(True, "")), mock.patch.object(ri, "open_channels", return_value=up), \
                mock.patch.object(ri, "_smb_check", side_effect=check), mock.patch.object(ri, "_run", side_effect=run) as self.run_, \
                mock.patch.object(ri.ssh_trust, "sync"), mock.patch.object(ri.ace, "_server_addr", return_value="192.0.2.9"), \
                mock.patch.object(ri.ace, "_token", return_value={"code": "abc", "commands": {"windows": _COMMAND}}), \
                mock.patch.object(ri.ace, "_revoke") as self.revoke, mock.patch.object(ri.ace, "_keyed_at", return_value=keyed):
            res = ri.install(None, 1, "192.0.2.1", list(accounts), method)
        self.assertNotIn("gizli", res["output"])
        return res

    def test_smb_is_preferred(self):
        res = self.install(["tsch", "winrm", "wmi"], lambda *a: "ok")
        self.assertEqual((res["status"], res["channel"], res["user"]), ("ok", "tsch", "Administrator"))
        self.revoke.assert_called_once()

    def test_falls_back_to_next_channel(self):
        def run(channel, *a):
            if channel == "tsch":
                raise ri.ChannelError("olmadı")
            return "ok"
        self.assertEqual(self.install(["tsch", "winrm"], run)["channel"], "winrm")

    def test_bad_account_moves_to_next_account_without_trying_other_channels(self):
        def check(ip, user, password):
            if user == "Administrator":
                raise ri.BadAccount("kullanıcı adı ya da parola yanlış")
        res = self.install(["tsch", "winrm"], lambda *a: "ok", check)
        self.assertEqual((res["user"], self.run_.call_count), ("yedek", 1))
        self.assertIn("parola yanlış", res["output"])

    def test_script_ran_but_device_not_added(self):
        res = self.install(["tsch", "winrm"], lambda *a: "bir hata satırı", keyed=False)
        self.assertEqual((res["status"], self.run_.call_count), ("failed", 1))   # betik çalıştı: başka kanal/hesap denenmez
        self.assertIn("bir hata satırı", res["output"])

    def test_closed_ports(self):
        self.assertIn("445, 5985, 135", self.install([], None)["output"])
        self.assertIn("WinRM (5985)", self.install(["tsch"], None, method="winrm")["output"])


if __name__ == "__main__":
    unittest.main()
