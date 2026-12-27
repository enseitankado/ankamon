# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later
"""İstemci devralma (kullanıcı kararı 2026-12-27): başka Ankamon'un anahtarı tanınır ve yalnız o silinir; kullanıcının anahtarlarına
dokunulmaz. Betikler geçici dizindeki sahte anahtar dosyalarıyla gerçekten çalıştırılır (dash, busybox, pwsh — kurulu olanlar).
python3 worker/tests/test_client_takeover.py"""

import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("PLATFORMS_DIR", os.path.join(ROOT, "platforms"))
os.environ.setdefault("ACTIONS_DIR", os.path.join(ROOT, "actions"))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon import ssh_trust  # noqa: E402
from ankamon.executor import client_lifecycle as cl  # noqa: E402
from ankamon.executor import client_takeover as ct  # noqa: E402
from ankamon.executor import client_unenroll as cu  # noqa: E402
from ankamon.executor import ssh_key_jobs  # noqa: E402
from ankamon.runner import stream  # noqa: E402

BIZ = "ssh-ed25519 AAAABIZ ankamon:yeni:0a1b2c3d"
KEEP = [
    "# not: ankamon",
    "ssh-rsa AAAAKULLANICI ogretmen@pc",
    'from="192.0.2.0/24",no-pty ssh-ed25519 AAAAKISITLI yonetici',
    "ssh-ed25519 AAAATASINABILIR ankamon-tasinabilir@pc",
    "ssh-ed25519 AAAAKABUK ankamon-sunucu-kabugu",
    "ssh-ed25519 AAAAADSIZ",
    "ssh-ed25519 AAAAUZUN ankamon yedek",
    "ssh-ed25519 AAAAKIMLIKSIZ ankamon:eski",
    BIZ,
]
OTHERS = ["ssh-ed25519 AAAAESKI ankamon", "ssh-ed25519 AAAAPI ankamon:pi:12345678"]
LINES = KEEP[:3] + [OTHERS[0]] + KEEP[3:] + [OTHERS[1]]
LABELS = ["ankamon", "ankamon:pi:12345678"]
SHELLS = [s for s in (["dash"], ["busybox", "sh"], ["bash"]) if shutil.which(s[0])]


def _read(*p):
    with open(os.path.join(ROOT, *p), encoding="utf-8") as f:
        return f.read()


def _lines(path):
    with open(path, encoding="utf-8") as f:
        return f.read().splitlines()


class LinuxTest(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix="ankamon-devral-")
        self.addCleanup(shutil.rmtree, self.d)
        os.makedirs(f"{self.d}/root/.ssh")
        self.f = f"{self.d}/root/.ssh/authorized_keys"
        with open(self.f, "w", encoding="utf-8") as f:
            f.write("\n".join(LINES) + "\n")
        os.chmod(self.f, 0o600)

    def _run(self, shell, kip, pub=BIZ):
        body = _read("platforms", "client-takeover", "devral.sh")
        self.assertEqual(body.count("echo /root; getent passwd 2>/dev/null || cat /etc/passwd;"), 1)
        body = body.replace("echo /root; getent passwd 2>/dev/null || cat /etc/passwd;", "echo /root;").replace(
            'for f in "$h/.ssh/authorized_keys" "$h/.ssh/authorized_keys2"', f'for f in "{self.d}$h/.ssh/authorized_keys"')
        r = subprocess.run([*shell, "-c", body], capture_output=True, text=True, env={"PATH": os.environ["PATH"], "ANKAMON_PUBKEY": pub,
                                                                                        "ANKAMON_KIP": kip})
        self.assertEqual(r.returncode, 0, r.stderr)
        return ct.parse(r.stdout)

    def test_probe_changes_nothing(self):
        for shell in SHELLS:
            out = self._run(shell, "yokla")
            self.assertEqual((out["others"], out["removed"], out["done"]), (LABELS, 0, True), shell)
            self.assertEqual(_lines(self.f), LINES)

    def test_takeover_removes_only_other_ankamons(self):
        for shell in SHELLS:
            self.setUp()
            out = self._run(shell, "devral")
            self.assertEqual((out["others"], out["removed"]), (LABELS, 2), shell)
            self.assertEqual(_lines(self.f), KEEP, shell)
            self.assertEqual(os.stat(self.f).st_mode & 0o777, 0o600)
            self.assertEqual(os.listdir(os.path.dirname(self.f)), ["authorized_keys"])
            self.assertEqual(self._run(shell, "devral")["others"], [])

    def test_own_old_label_is_not_other(self):
        self.assertEqual(self._run(SHELLS[0], "yokla", "ssh-ed25519 AAAAESKI ankamon:yeni:0a1b2c3d")["others"],
                         ["ankamon:yeni:0a1b2c3d", "ankamon:pi:12345678"])

    def test_enroll_script_detects_same(self):
        s = _read("backend", "config", "enroll", "enroll-linux.sh")
        fn = re.search(r"^baska_ankamon\(\) \{.*?^\}", s, re.S | re.M).group(0)
        fn = re.sub(r"\$\( \{ echo /root;.*?sort -u\)", self.d + "/root", fn)
        for shell in SHELLS:
            r = subprocess.run([*shell, "-c", f"PUBKEY='{BIZ}'\n{fn}\nbaska_ankamon"], capture_output=True, text=True)
            self.assertEqual(r.stdout, ",".join(LABELS), (shell, r.stderr))

    def test_key_install(self):
        """Elle kurulum anahtarı ekler; kendiliğinden kurulum başka Ankamon'un cihazına dokunmaz. Eski açıklamalı satır yenilenir."""
        pre = "getent() { echo x:x:0:0::%s/root:; }\n" % self.d
        run = lambda k, koru: subprocess.run(["dash", "-c", f"{pre}K='{k}'; KORU={koru}\n{ssh_key_jobs._INSTALL}"], capture_output=True, text=True)
        r = run("ssh-ed25519 AAAAYENI ankamon:yeni:0a1b2c3d", "1")
        self.assertEqual(r.returncode, 9)
        self.assertEqual(_lines(self.f), LINES)
        self.assertEqual(run("ssh-ed25519 AAAAESKI ankamon:yeni:0a1b2c3d", "").returncode, 0)
        got = _lines(self.f)
        self.assertEqual(got, [x for x in LINES if x != OTHERS[0]] + ["ssh-ed25519 AAAAESKI ankamon:yeni:0a1b2c3d"])


@unittest.skipUnless(shutil.which("pwsh"), "pwsh yok")
class WindowsTest(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix="ankamon-devral-")
        self.addCleanup(shutil.rmtree, self.d)
        os.makedirs(f"{self.d}/ssh")
        self.f = f"{self.d}/ssh/administrators_authorized_keys"
        with open(self.f, "w", encoding="utf-8") as f:
            f.write("\r\n".join(LINES) + "\r\n")
        self.cfg = f"{self.d}/ssh/sshd_config"
        with open(self.cfg, "w", encoding="latin-1", newline="") as f:
            f.write("# Ankamon: yoklamalari engellenmesin\r\nPerSourcePenaltyExemptList 192.0.2.9,192.0.2.10\r\nPort 22\r\n")

    def _pwsh(self, body, **env):
        path = f"{self.d}/betik.ps1"
        with open(path, "w", encoding="utf-8") as f:
            f.write(body)
        r = subprocess.run(["pwsh", "-NoProfile", "-NonInteractive", "-File", path], capture_output=True, text=True,
                           env={**os.environ, "ProgramData": self.d, "SystemDrive": self.d, "ANKAMON_PUBKEY": BIZ, "ANKAMON_IP": "192.0.2.10", **env})
        return r

    def _body(self, *p):
        # Linux'taki pwsh ters bölüyü yol ayırıcı saymaz.
        s = _read(*p)
        return s.replace("$env:ProgramData\\ssh\\", "$env:ProgramData/ssh/")

    def test_takeover(self):
        body = self._body("platforms", "client-takeover", "devral.ps1")
        r = self._pwsh(body, ANKAMON_KIP="yokla")
        self.assertEqual(ct.parse(r.stdout)["others"], LABELS, r.stderr)
        self.assertEqual(_lines(self.f), LINES)
        out = ct.parse(self._pwsh(body, ANKAMON_KIP="devral").stdout)
        self.assertEqual((out["others"], out["removed"], out["done"]), (LABELS, 2, True))
        self.assertEqual(_lines(self.f), KEEP)
        with open(self.cfg, encoding="latin-1", newline="") as f:
            self.assertEqual(f.read(), "# Ankamon: yoklamalari engellenmesin\r\nPerSourcePenaltyExemptList 192.0.2.10\r\nPort 22\r\n")

    def test_enroll_script_detects_same(self):
        path = os.path.join(ROOT, "ext", "windows", "enroll", "enroll-windows.ps1")
        if not os.path.exists(path):
            self.skipTest("Windows eklentisi yok")
        fn = re.search(r"^function Get-AnkamonBaska \{.*?^\}", _read(path), re.S | re.M).group(0).replace("\\ssh\\", "/ssh/")
        r = self._pwsh(f"$PubKey = '{BIZ}'\n{fn}\nGet-AnkamonBaska\n")
        self.assertEqual(r.stdout.strip(), ",".join(LABELS), r.stderr)

    def test_shared_key_removal_keeps_other(self):
        body = self._body("platforms", "client-unenroll", "key.ps1")
        r = self._pwsh(body, ANKAMON_ORTAK="1")
        left = _lines(self.f)
        self.assertEqual(left, [x for x in LINES if x != BIZ], r.stderr)
        with open(self.cfg, encoding="latin-1", newline="") as f:
            self.assertIn("PerSourcePenaltyExemptList 192.0.2.9\r\n", f.read())

    def test_fits_command_line(self):
        env = {"ANKAMON_PUBKEY": BIZ + "A" * 60, "ANKAMON_NAMES": "ankamon ankamon.local", "ANKAMON_IP": "192.0.2.10", "ANKAMON_USER": "root",
               "ANKAMON_CA_THUMBPRINT": "A" * 40, "ANKAMON_CA_SHA256": "a" * 64, "ANKAMON_KIP": "devral"}
        cmd, _ = stream.remote_command(ct._script("devral.ps1"), env, "powershell")
        self.assertLess(len(cmd), 8000)


class RuleTest(unittest.TestCase):
    def test_label(self):
        with tempfile.TemporaryDirectory() as d:
            with open(f"{d}/k.pub", "w") as f:
                f.write("ssh-ed25519 QUJD ankamon\n")
            with open(f"{d}/ad", "w") as f:
                f.write("Istiklal\n")
            with mock.patch.object(ssh_trust, "KEY", f"{d}/k"), mock.patch.object(ssh_trust, "HOSTCTL_CURRENT", f"{d}/ad"):
                line = ssh_trust.public_key()
        self.assertEqual(line, "ssh-ed25519 QUJD ankamon:istiklal:b5d4045c")   # sha256("ABC")
        self.assertEqual(ct.names([line.split()[2], "ankamon", "ankamon", "kotu"]), ["istiklal", ct.UNNAMED])
        if shutil.which("php"):
            php = f"require '{ROOT}/backend/src/Core/AnkamonKeyLabel.php'; echo Ankamon\\Core\\AnkamonKeyLabel::stamp(\"ssh-ed25519 QUJD ankamon\\n\", 'istiklal'), '|', " \
                  "implode(',', Ankamon\\Core\\AnkamonKeyLabel::names('ankamon:pi:12345678,ankamon,kotu'));"
            r = subprocess.run(["php", "-r", php], capture_output=True, text=True)
            self.assertEqual(r.stdout, line + "|pi," + ct.UNNAMED, r.stderr)

    def test_only_manual_install_takes_over(self):
        t = lambda installing, **p: cl.Target(1, "x", params=p, installing=installing).takeover
        self.assertTrue(t(True))
        self.assertFalse(t(True, auto=True))
        self.assertFalse(t(True, scheduled=True))
        self.assertFalse(t(False))

    def _take(self, res, **row):
        conn = mock.Mock()
        r = {"device_id": 1, "ip": "192.0.2.21", "name": "pc", "family": "windows", "takeover_from": "ankamon", **row}
        with mock.patch.object(ct, "_run", return_value=res), mock.patch.object(ssh_trust, "admin_access", return_value=("root", "")), \
                mock.patch.object(cu, "common_env", return_value={}), mock.patch.object(ct.activity, "record") as rec:
            return ct.take_over(conn, r), conn, rec

    def test_failed_login_keeps_due(self):
        ok, conn, rec = self._take({"rc": 5, "stdout": "", "stderr": "Permission denied"})
        self.assertFalse(ok)
        conn.execute.assert_not_called()
        rec.assert_not_called()

    def test_success_records(self):
        ok, conn, rec = self._take({"rc": 0, "stdout": "BASKA=ankamon:pi:12345678\nSILINDI=1\nKILIT=hesap ogrenci\nBITTI\n", "stderr": ""})
        self.assertTrue(ok)
        self.assertIn("önceki yönetici: pi", rec.call_args.args[1])
        self.assertIn("hesap ogrenci", rec.call_args.args[1])

    def test_foreign_log_server_untouched(self):
        env = {"ANKAMON_IP": "192.0.2.10", "ANKAMON_NAMES": "yeni yeni.local"}
        with mock.patch.object(ct, "_run", return_value={"rc": 0}) as run, mock.patch.object(ct, "serves_ankamon", return_value=False):
            self.assertIn("değiştirilmedi", ct._log_target({}, ("siem.lan", "192.0.2.50"), LABELS, env))
            self.assertEqual(ct._log_target({}, ("yeni.local", ""), LABELS, env), "")
            run.assert_not_called()
            self.assertIn("bu Ankamon'a", ct._log_target({}, ("pi.local", ""), LABELS, env))


if __name__ == "__main__":
    unittest.main()
