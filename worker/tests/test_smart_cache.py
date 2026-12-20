# SPDX-FileCopyrightText: 2026 Özgür Koca
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Disk SMART okuma aracı (kullanıcı isteği 2026-12-14): smartmontools önbelleğinin ortamı ve Windows paketinin güncellenmesi,
hazır işlemin tanımı ve betiklerin varlığı. python3 -m unittest discover -s worker/tests"""

import hashlib
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.executor import screen_client_cache as scc  # noqa: E402
from ankamon.executor import smart_cache as sc  # noqa: E402

SETUP = b"MZ" + b"\x00" * 64                      # Windows çalıştırılabiliri başlığı yeterli
RELEASE = {"tag_name": "RELEASE_7_5", "assets": [
    {"name": "smartmontools-7.5.tar.gz", "browser_download_url": "https://x/src.tar.gz"},
    {"name": "smartmontools-7.5.win32-setup.exe", "browser_download_url": "https://x/setup.exe"},
    {"name": "smartmontools-7.5.win32-setup.exe.md5", "browser_download_url": "https://x/setup.md5"}]}


class WindowsCacheTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.win = os.path.join(self.tmp.name, "windows")
        for patcher in (mock.patch.object(sc, "DATA_DIR", self.tmp.name), mock.patch.object(sc, "WIN_DIR", self.win),
                        mock.patch.object(sc, "APT_DIR", os.path.join(self.tmp.name, "apt"))):
            patcher.start()
            self.addCleanup(patcher.stop)

    def _fake_net(self, setup=SETUP, md5=None, release=RELEASE):
        md5 = md5 or hashlib.md5(setup).hexdigest()
        files = {"https://x/setup.exe": setup, "https://x/setup.md5": f"{md5}  smartmontools-7.5.win32-setup.exe\n".encode()}
        return (mock.patch.object(sc.tools, "_api", return_value=json.dumps(release).encode()),
                mock.patch.object(sc, "_download", side_effect=lambda url: files[url]))

    def test_downloads_installer_and_publishes_digest(self):
        api, dl = self._fake_net()
        with api, dl:
            summary = sc.update_windows()
        self.assertIn("7.5", summary)
        with open(os.path.join(self.win, sc.WIN_FILE), "rb") as f:
            self.assertEqual(f.read(), SETUP)
        index = sc._read_index()  # noqa: SLF001
        self.assertEqual((index["version"], index["sha256"]), ("7.5", hashlib.sha256(SETUP).hexdigest()))
        with mock.patch.dict(os.environ, {"HTTP_PORT": "8080"}):
            env = sc.action_env("windows")
        self.assertEqual((env["ANKAMON_SMART_SHA256"], env["ANKAMON_SMART_SURUM"], env["ANKAMON_SMART_PORT"],
                          env["ANKAMON_SMART_YOL"]), (index["sha256"], "7.5", "8080", "/ankamon-smart"))

    def test_up_to_date_cache_is_not_downloaded_again(self):
        api, dl = self._fake_net()
        with api, dl:
            sc.update_windows()
        api, dl = self._fake_net()
        with api, dl as download:
            self.assertIn("güncel", sc.update_windows())
        download.assert_not_called()

    def test_md5_mismatch_is_rejected_and_old_copy_kept(self):
        api, dl = self._fake_net()
        with api, dl:
            sc.update_windows()
        newer = {**RELEASE, "assets": [{**a, "name": a["name"].replace("7.5", "7.6")} for a in RELEASE["assets"]]}
        api, dl = self._fake_net(setup=SETUP + b"x", md5="0" * 32, release=newer)
        with api, dl:
            self.assertIn("eldeki kopya", sc.update_windows())
        self.assertEqual(sc._read_index()["version"], "7.5")  # noqa: SLF001
        with open(os.path.join(self.win, sc.WIN_FILE), "rb") as f:
            self.assertEqual(f.read(), SETUP)

    def test_non_executable_download_is_rejected(self):
        api, dl = self._fake_net(setup=b"<html>hata</html>")
        with api, dl, self.assertRaises(RuntimeError):
            sc.update_windows()
        self.assertFalse(os.path.exists(os.path.join(self.win, sc.WIN_FILE)))

    def test_tampered_cache_file_is_not_offered(self):
        api, dl = self._fake_net()
        with api, dl:
            sc.update_windows()
        with open(os.path.join(self.win, sc.WIN_FILE), "wb") as f:
            f.write(b"MZ-degistirildi")
        with mock.patch.object(sc, "update_windows", side_effect=RuntimeError("ağ yok")):
            self.assertEqual(sc.action_env("windows"), {})

    def test_other_families_get_nothing(self):
        self.assertEqual(sc.action_env("macos"), {})
        self.assertEqual(sc.action_env("linux"), {})       # Linux deposu henüz yok → betik cihazın depolarına gider


class LinuxCacheTest(unittest.TestCase):
    def test_linux_env_lists_repo_digests(self):
        with tempfile.TemporaryDirectory() as root:
            key = "debian/trixie/arm64"
            os.makedirs(os.path.join(root, key))
            with open(os.path.join(root, key, "Packages"), "wb") as f:
                f.write(b"Package: smartmontools\n")
            with open(os.path.join(root, "index.json"), "w", encoding="utf-8") as f:
                json.dump({"repos": [{"id": "debian", "codename": "trixie", "arch": "arm64"}]}, f)
            with mock.patch.object(sc, "APT_DIR", root), mock.patch.dict(os.environ, {"HTTP_PORT": "81"}):
                env = sc.action_env("linux")
        digest = hashlib.sha256(b"Package: smartmontools\n").hexdigest()
        self.assertEqual(env["ANKAMON_SMART_DEPOLARI"], f"{key}={digest}")
        self.assertEqual((env["ANKAMON_SMART_PORT"], env["ANKAMON_SMART_YOL"]), ("81", "/ankamon-smart"))

    def test_screen_cache_repos_default_dir_unchanged(self):
        with tempfile.TemporaryDirectory() as root, mock.patch.object(scc, "APT_DIR", root):
            self.assertEqual(scc.repos(), {})

    def test_update_runs_both_parts_and_survives_one_failure(self):
        said = []
        with mock.patch.object(sc, "update_linux", side_effect=RuntimeError("depo yok")), \
                mock.patch.object(sc, "update_windows", return_value="smartmontools 7.5 (Windows) güncel"):
            summary = sc.update(mock.Mock(), lambda k, m: said.append((k, m)))
        self.assertIn("Windows: smartmontools 7.5", summary)
        self.assertIn("HATA — Linux: depo yok", summary)
        self.assertTrue(any(k == "fail" for k, _ in said))

    def test_update_fails_only_when_both_parts_fail(self):
        with mock.patch.object(sc, "update_linux", side_effect=RuntimeError("a")), \
                mock.patch.object(sc, "update_windows", side_effect=RuntimeError("b")):
            with self.assertRaises(RuntimeError) as cm:
                sc.update(mock.Mock())
        self.assertIn("Linux: a", str(cm.exception))
        self.assertIn("Windows: b", str(cm.exception))


class ActionDefinitionTest(unittest.TestCase):
    def test_action_is_registered_for_both_families(self):
        with open(os.path.join(ROOT, "actions/info-smart/action.json"), encoding="utf-8") as f:
            spec = json.load(f)
        self.assertEqual(spec["server_env"], ["smart"])
        self.assertEqual(spec["feature"], "actions")
        self.assertTrue(spec["confirm"])                    # araç yoksa kurulur: başlatmadan önce onay
        self.assertTrue(os.path.exists(os.path.join(ROOT, "actions/info-smart/run.sh")))
        # Windows betiği Windows eklentisindedir (ext/windows/actions/info-smart/run.ps1; action.json'suz aile eki).
        self.assertTrue(os.path.exists(os.path.join(ROOT, "ext/windows/actions/info-smart/run.ps1")) or
                        not os.path.isdir(os.path.join(ROOT, "ext/windows")))
        self.assertFalse(os.path.exists(os.path.join(ROOT, "actions/info-smart/run.ps1")))

    def test_runner_wires_provider_and_job_type(self):
        with open(os.path.join(ROOT, "worker/ankamon/runner/__main__.py"), encoding="utf-8") as f:
            src = f.read()
        self.assertIn('"smart": smart_cache.action_env', src)
        self.assertIn('elif job["type"] == "smart_cache_update":', src)

    def test_scripts_use_the_env_the_worker_provides(self):
        with open(os.path.join(ROOT, "actions/info-smart/run.sh"), encoding="utf-8") as f:
            text = f.read()
        for name in ("ANKAMON_SMART_DEPOLARI", "ANKAMON_SMART_PORT", "ANKAMON_SMART_YOL"):
            self.assertIn(name, text, name)

    def test_nginx_serves_the_cache_without_https_redirect(self):
        with open(os.path.join(ROOT, "docker/rootfs/nginx-default.conf"), encoding="utf-8") as f:
            conf = f.read()
        self.assertIn("location ^~ /ankamon-smart/ {", conf)
        self.assertIn("alias /data/smart-cache/;", conf)
        self.assertRegex(conf, r"\^/ankamon-\([^)]*\|smart\)/")


class LongWindowsScriptTest(unittest.TestCase):
    """Uzun Windows betiği («komut satırı için çok uzun», 2026-12-14) standart girdiden gider ama canlı akar: Ansible kapısından
    geçerken bütün satırlar iş bitince bir kerede geliyordu (kullanıcı isteği 2026-12-20: "her adımda süreç satırı gelsin")."""

    def setUp(self):
        # Yerelde DB sürücüsü olmayabilir: yalnız içe aktarma için taklit edilir (sınanan işlev saf).
        stubs = {name: mock.MagicMock() for name in ("psycopg", "psycopg.rows", "psycopg.types", "psycopg.types.json",
                                                     "psycopg_pool", "tornado", "tornado.web")
                 if name not in sys.modules}
        patcher = mock.patch.dict(sys.modules, stubs)
        patcher.start()
        self.addCleanup(patcher.stop)
        from ankamon.runner import __main__ as runner
        self.runner = runner

    def test_windows_actions_never_use_the_buffered_gate(self):
        with mock.patch.object(self.runner.platforms, "shell", return_value="powershell"):
            for action in ("info-smart", "user-add", "user-delete", "syslog-target", None):
                self.assertFalse(self.runner._use_gate(action, "windows"), action)  # noqa: SLF001

    def test_bash_and_user_actions_unchanged(self):
        with mock.patch.object(self.runner.platforms, "shell", return_value="bash"):
            self.assertFalse(self.runner._use_gate("info-smart", "linux"))  # noqa: SLF001
            self.assertTrue(self.runner._use_gate("user-add", "linux"))  # noqa: SLF001

    def _script(self, feed):
        import base64
        self.assertTrue(feed.endswith(b"\n\n"))
        return base64.b64decode(b"".join(feed.split(b"\n"))).decode("utf-8")

    def test_long_script_goes_to_stdin_and_fits_the_command_line(self):
        stream = self.runner.stream
        body = "Write-Output 'ş'\n" * 3000
        cmd, feed = stream.remote_command(body, {"A": "b"}, "powershell")
        self.assertLess(len(cmd), 8191)
        self.assertIn(body, self._script(feed))
        self.assertIn("$env:A = 'b'", self._script(feed))
        cmd, feed = stream.remote_command("Write-Output 'x'", {}, "powershell")
        self.assertIsNone(feed)                                          # kısa betik komut satırında kalır

    def test_secret_values_never_reach_the_command_line(self):
        import base64
        stream = self.runner.stream
        cmd, feed = stream.remote_command("Write-Output 'x'", {"PAROLA": "gizli-1"}, "powershell", secret=True)
        self.assertIn("gizli-1", self._script(feed))
        for part in cmd.split():
            try:
                self.assertNotIn("gizli-1", base64.b64decode(part).decode("utf-16-le"))
            except ValueError:
                continue
        self.assertNotIn("gizli-1", cmd)


class LiveStreamTest(unittest.TestCase):
    """stream.run standart girdiden verilen betiği çalıştırırken satırları geldikçe bildirir (sahte sshpass: gerçek süreç)."""

    def test_lines_arrive_while_the_script_is_still_running(self):
        import tempfile
        import time
        from ankamon.runner import stream
        with tempfile.TemporaryDirectory() as d:
            fake = os.path.join(d, "sshpass")
            with open(fake, "w", encoding="utf-8") as f:
                f.write("#!/bin/sh\ncat > '" + d + "/girdi'\necho " + stream._READY + "\necho bir\nsleep 1.5\necho iki\n")  # noqa: SLF001
            os.chmod(fake, 0o755)
            seen = []

            class Ev:
                def add(self, kind, text):
                    seen.append((time.monotonic(), kind, text))

                def flush(self):
                    pass

            with mock.patch.dict(os.environ, {"PATH": d + os.pathsep + os.environ["PATH"]}):
                res = stream.run({"ip": "192.0.2.5"}, "a", "p", body="x" * 9000, env=None, timeout=20, events=Ev(), shell="powershell")
            self.assertEqual((res["status"], res["output"]), ("ok", "bir\niki"))
            at = {text: t for t, kind, text in seen if kind == "out"}
            self.assertGreater(at["iki"] - at["bir"], 1.0)
            self.assertGreater(os.path.getsize(os.path.join(d, "girdi")), 9000)


if __name__ == "__main__":
    unittest.main()
