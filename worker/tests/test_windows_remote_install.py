# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Windows eklentisi worker/remote_install.py: yönetici hesabıyla uzaktan istemci kurma (kullanıcı isteği 2026-12-24). Ağ yok:
kanallar taklit. Gerçek Windows'larla sınama ayrıdır (7 … Server 2025). Eklenti yoksa atlanır."""

import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))   # çekirdek ankamon paketi (eklenti onu içe aktarır)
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
        with mock.patch.object(ri, "_start_tsch") as start, mock.patch.object(ri, "_wait_file", return_value=("", True)):
            ri._run("tsch", "192.0.2.1", "Administrator", "p", "komut", lambda: True, True, print)
        self.assertNotIn("%", start.call_args.args[3])

    def test_split_user(self):
        self.assertEqual(ri.split_user("OKUL\\ali"), ("OKUL", "ali"))
        self.assertEqual(ri.split_user(".\\ali"), ("", "ali"))
        self.assertEqual(ri.split_user("ali"), ("", "ali"))


@unittest.skipIf(ri is None, "Windows eklentisi yok")
class InstallTest(unittest.TestCase):
    def install(self, up, run, check=None, accounts=(("Administrator", "gizli-1"), ("yedek", "gizli-2")), keyed=True, method="auto"):
        self.said = []
        with mock.patch.object(ri, "available", return_value=(True, "")), mock.patch.object(ri, "open_channels", return_value=up), \
                mock.patch.object(ri, "_smb_check", side_effect=check), \
                mock.patch.object(ri, "_run", side_effect=lambda *a: (run(*a), True)) as self.run_, \
                mock.patch.object(ri.ssh_trust, "sync"), mock.patch.object(ri.cl, "server_addr", return_value="192.0.2.9"), \
                mock.patch.object(ri.cl, "token", return_value={"code": "abc", "commands": {"windows": _COMMAND}}), \
                mock.patch.object(ri.cl, "revoke") as self.revoke, mock.patch.object(ri.cl, "keyed_at", return_value=keyed):
            res = ri.install(None, 1, "192.0.2.1", list(accounts), method, log=self.said.append)
        self.assertEqual(res["output"].splitlines(), self.said)   # her satır iş sürerken de yazıldı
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
        res = self.install(["winrm"], lambda *a: "bir hata satırı", keyed=False)
        self.assertEqual((res["status"], res["started"], self.run_.call_count), ("failed", True, 1))   # başka kanal/hesap denenmez
        self.assertIn("bir hata satırı", res["output"])   # okunamayan kanalda çıktı sonda gelir

    def test_closed_ports(self):
        res = self.install([], None)
        self.assertIn("445, 5985, 135", res["output"])
        self.assertTrue(res["closed"])
        self.assertFalse(res["started"])
        self.assertIn("WinRM (5985)", self.install(["tsch"], None, method="winrm")["output"])


@unittest.skipIf(ri is None, "Windows eklentisi yok")
class WaitTest(unittest.TestCase):
    """Bekleme (kullanıcı isteği 2026-12-25): betiğin yeni satırları iş sürerken yazılır; bilgisayar Ankamon'a eklenince betiğin kalan
    «son ayarlar»ı beklenmez (önceden yalnız betiğin bitiş işareti bekleniyordu, pencere dakikalarca «çalışıyor…» gösteriyordu)."""

    def _wait(self, outputs, finished, channels=()):
        said, clock = [], [0.0]
        reads = iter(outputs)

        def read(ip, user, password, name, delete=False):
            return outputs[-1] if delete else next(reads, outputs[-1])

        def sleep(sec):
            clock[0] += sec
        with mock.patch.object(ri, "_read_output", side_effect=read), mock.patch.object(ri.time, "sleep", side_effect=sleep), \
                mock.patch.object(ri, "open_channels", return_value=list(channels)), \
                mock.patch.object(ri.time, "monotonic", side_effect=lambda: clock[0]):
            text, done = ri._wait_file("192.0.2.1", "u", "p", "f.log", finished, True, said.append)
        return text, done, said, clock[0]

    def test_new_lines_are_reported_once(self):
        text, done, said, _ = self._wait(["Adım 1\r\nAdım", "Adım 1\r\nAdım 2\r\n| ayrıntı\r\n", "Adım 1\r\nAdım 2\r\n| ayrıntı\r\nSon\r\n"
                                          + ri._DONE], lambda: False)
        self.assertTrue(done)
        self.assertEqual(said, ["  Adım 1", "  Adım 2", "  Son"])   # yarım satır bekletilir, «| » ayrıntısı gösterilmez
        self.assertNotIn(ri._DONE, text)

    def test_keyed_device_ends_wait_after_grace(self):
        text, done, said, elapsed = self._wait(["Adım 1\r\nSon ayarlar\r\n"], lambda: True)
        self.assertFalse(done)
        self.assertLess(elapsed, ri.GRACE + 2 * ri.POLL)

    def test_unreachable_computer_ends_wait(self):
        """Vaka danpc 2026-12-24: kurulum başladıktan sonra bilgisayar ağdan düştü, iş 25 dakika sessiz bekledi."""
        text, done, said, elapsed = self._wait(["Adım 1\r\nAdım 2\r\n", None], lambda: False)
        self.assertFalse(done)
        self.assertLess(elapsed, ri.DARK + ri.PROBE + 2 * ri.POLL)
        self.assertEqual(said[0], "  Adım 1")
        self.assertTrue(said[-1].endswith(ri.LOST + "."), said[-1])
        self.assertTrue(any(x.endswith("bilgisayar şu an yanıt vermiyor") for x in said))

    def test_unreadable_but_reachable_computer_is_waited(self):
        """Çıktı okunamasa da yönetim kanalı açıksa bilgisayar çalışıyordur: süre dolana dek beklenir."""
        _, _, said, elapsed = self._wait([None], lambda: False, channels=["wmi"])
        self.assertGreaterEqual(elapsed, ri.TIMEOUT)
        self.assertFalse(any(ri.LOST in x for x in said))


if __name__ == "__main__":
    unittest.main()
