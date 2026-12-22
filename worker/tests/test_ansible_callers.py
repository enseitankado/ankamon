# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
# Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com>
# https://github.com/enseitankado/ankamon
#
# Bu program özgür yazılımdır: Free Software Foundation tarafından yayımlanan
# GNU Affero Genel Kamu Lisansı'nın 3. sürümü ya da (tercihinize bağlı olarak)
# daha sonraki herhangi bir sürümü koşulları altında yeniden dağıtabilir ve/veya
# değiştirebilirsiniz.
#
# Bu program yararlı olması umuduyla dağıtılmaktadır, ancak HİÇBİR GARANTİSİ
# YOKTUR; satılabilirlik veya belirli bir amaca uygunluk garantisi dahi
# verilmez. Ayrıntılar için GNU Affero Genel Kamu Lisansı'na bakınız.
#
# Bu programla birlikte GNU Affero Genel Kamu Lisansı'nın bir kopyasını (LICENSE
# dosyası) almış olmalısınız. Almadıysanız <https://www.gnu.org/licenses/>
# adresine bakınız.
#
# Bu dosyadan (sınıf, işlev ya da işlev içi kod bloğu dahil) alınan her türlü
# parça da AGPL-3.0-or-later ile lisanslıdır: parçayı kullanan türev eser aynı
# lisansla yayımlanmalı, bu telif/atıf bildirimi ve değişiklik notu
# korunmalıdır; değiştirilmiş sürüm ağ üzerinden hizmet olarak sunulursa
# kullanıcılarına kaynak kodu sunulmalıdır (AGPLv3 madde 4, 5, 7(b) ve 13).

"""Ansible'a taşınan cihaz işleri (kullanıcı isteği 2026-12-09): her çağıran kapıya (executor/ansible_gate) doğru komutu,
süzgeç ortamını ve stdin'i verir; kapının sonucunu eski dönüş biçimine çevirir. Kapı sahte (cihaza bağlanılmaz)."""
from __future__ import annotations

import base64
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from ankamon import ssh_trust  # noqa: E402
from ankamon.executor import (ansible_gate, device_password, hwfacts, power_probe, screenshot,  # noqa: E402
                              session_probe, ssh_key_jobs, tools)
from ankamon.tasks import asset_ssh_check  # noqa: E402


def _res(status="ok", rc=0, stdout="", stderr="", changed=False):
    return {"status": status, "rc": rc, "stdout": stdout, "stderr": stderr,
            "output": (stdout + ("\n" + stderr if stderr else "")).strip(), "changed": changed}


class OneShotTest(unittest.TestCase):
    def test_hwfacts_query(self):
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(rc=5)) as gate:
            self.assertEqual(hwfacts.query({"ip": "192.0.2.5"}, "root", "p")["output"], "Cihaz yönetici parolası reddedildi.")
        self.assertEqual(gate.call_args.kwargs["command"], hwfacts.script())
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(status="timeout", rc=None)):
            self.assertEqual(hwfacts.query({"ip": "192.0.2.5"}, "root", "p")["status"], "failed")
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(status="unreachable", rc=255, stderr="kapalı")):
            self.assertEqual(hwfacts.query({"ip": "192.0.2.5"}, "root", "p"),
                             {"status": "unreachable", "rc": 255, "output": "kapalı"})

    def test_identity_confirmed_sends_no_real_password_when_unset(self):
        class Conn:
            def execute(self, *_a):
                return mock.Mock(fetchone=lambda: {"value": {"user": "root"}})
        with tempfile.TemporaryDirectory() as d, mock.patch.object(ssh_trust, "CRED_DIR", d):
            open(os.path.join(d, "192.0.2.6.hosts"), "w").close()
            with mock.patch.object(ansible_gate, "run_one", return_value=_res()) as gate:
                self.assertTrue(ssh_trust.identity_confirmed(Conn(), "192.0.2.6"))
            self.assertEqual(gate.call_args.args[1:], ("root", ssh_trust.NO_PASSWORD))
            self.assertEqual(gate.call_args.kwargs["command"], "true")
            with mock.patch.object(ansible_gate, "run_one", return_value=_res(rc=1)):
                self.assertFalse(ssh_trust.identity_confirmed(Conn(), "192.0.2.6"))
            # Kimliği sabitlenmemiş adrese hiç bağlanılmaz.
            with mock.patch.object(ansible_gate, "run_one") as gate:
                self.assertFalse(ssh_trust.identity_confirmed(Conn(), "192.0.2.7"))
            gate.assert_not_called()

    def test_device_password_secret_on_stdin_and_direct_env(self):
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(stdout="tamam")) as gate:
            res = device_password._run({"ip": "192.0.2.8"}, "root", "eski", {"new": "yeni-gizli"}, direct=True)
        self.assertEqual(res, {"status": "ok", "rc": 0, "output": "tamam"})
        kw = gate.call_args.kwargs
        self.assertIn("yeni-gizli", kw["stdin"])
        self.assertNotIn("yeni-gizli", kw["command"])
        self.assertEqual(kw["extra_env"], {"ANKAMON_SSHPASS_DIRECT": "1"})
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(rc=5)):
            self.assertEqual(device_password._run({"ip": "192.0.2.8"}, "root", "x", {})["rc"], 5)

    def test_screenshot_decodes_base64_jpeg(self):
        jpeg = b"\xff\xd8\xff\xe0" + b"x" * 64
        stored = {}
        conn = mock.MagicMock()
        conn.execute.return_value.fetchone.return_value = {}
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(stdout=base64.b64encode(jpeg).decode() + "\n")), \
                mock.patch.object(screenshot, "_session_of", return_value=None), \
                mock.patch.object(screenshot, "embed_meta", side_effect=lambda data, meta: data), \
                mock.patch.object(screenshot, "_store", side_effect=lambda path, data: stored.update(data=data)):
            res = screenshot.take(conn, {"device_id": 3, "ip": "192.0.2.9"}, "root", "p", "ankamon")
        self.assertEqual(res["status"], "ok", res)
        self.assertEqual(stored["data"], jpeg)
        # JPEG olmayan çıktı (ör. ffmpeg hata metni) kaydedilmez.
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(stdout="aGF0YQ==")):
            self.assertEqual(screenshot.take(conn, {"device_id": 3, "ip": "192.0.2.9"}, "root", "p", "x")["status"], "failed")

    def test_ssh_key_test_forces_key_without_password(self):
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(status="unreachable", rc=255,
                                                                           stderr="Permission denied (publickey).")) as gate:
            res = ssh_key_jobs.test_key({"ip": "192.0.2.10"}, "root")
        self.assertEqual(res["status"], "unreachable")
        self.assertIn("Permission denied", res["output"])
        self.assertEqual(gate.call_args.args[2], "")
        self.assertEqual(gate.call_args.kwargs["extra_env"],
                         {"ANKAMON_SSH_FORCE_KEY": "1", "ANKAMON_SSH_GENERAL_USER": "1"})
        self.assertIsNone(gate.call_args.kwargs["stdin"])

    def test_ssh_key_install_sudo_password_on_stdin(self):
        calls = []

        def fake(device, user, password, **kw):
            calls.append(kw)
            return _res()
        with mock.patch.object(ansible_gate, "run_one", side_effect=fake), \
                mock.patch.object(ssh_trust, "public_key", return_value="ssh-ed25519 AAAA ankamon"):
            ssh_key_jobs.install_key({"ip": "192.0.2.11", "login_user": "ogretmen", "login_password": "sudo-gizli"},
                                     "root", "p")
        self.assertEqual(calls[0]["stdin"], "sudo-gizli\n")
        self.assertNotIn("sudo-gizli", calls[0]["command"])

    def test_ssh_key_install_marks_rejected_password(self):
        # Öneriler ▸ passwordRejected key_error'da bu öneki arar; başka başarısızlık işaretlenmez.
        for rc, marked in ((5, True), (255, False), (1, False)):
            with mock.patch.object(ansible_gate, "run_one", return_value=_res(status="failed", rc=rc,
                                                                               stderr="Permission denied, please try again.")), \
                    mock.patch.object(ssh_trust, "public_key", return_value="ssh-ed25519 AAAA ankamon"):
                res = ssh_key_jobs.install_key({"ip": "192.0.2.12"}, "root", "p")
            self.assertEqual(res["output"].startswith(ssh_key_jobs.PASSWORD_REJECTED + ": "), marked, rc)
            self.assertNotEqual(res["status"], "ok")


class BatchTest(unittest.TestCase):
    def test_session_probe_many(self):
        out = {1: _res(stdout="M On\n"), 2: _res(status="timeout", rc=None), 3: _res(status="unreachable", rc=255)}
        with mock.patch.object(ansible_gate, "run", return_value=out) as gate:
            res = session_probe.probe_many([{"device_id": 1, "ip": "192.0.2.1"}, {"device_id": 2, "ip": "192.0.2.2"},
                                            {"device_id": 3, "ip": "192.0.2.3"}], "root", "p", forks=7)
        self.assertEqual(gate.call_count, 1)
        self.assertEqual(gate.call_args.kwargs["forks"], 7)
        self.assertTrue(res[1]["ok"])
        self.assertEqual(res[2]["error"], "zaman aşımı")
        self.assertEqual(res[3]["error"], "bağlantı çıkış kodu 255")

    def test_session_probe_single_uses_same_path(self):
        with mock.patch.object(ansible_gate, "run", return_value={5: _res(rc=255, status="unreachable")}):
            self.assertFalse(session_probe.probe({"id": 5, "ip": "192.0.2.5"}, "root", "p")["ok"])

    def test_power_probe_many(self):
        with mock.patch.object(ansible_gate, "run", return_value={1: _res(rc=1), 2: _res(status="unreachable", rc=255)}) as gate:
            res = power_probe.probe_many([{"id": 1, "ip": "192.0.2.1"}, {"id": 2, "ip": "192.0.2.2"}], "root", "p", forks=3)
        self.assertEqual(res, {1: None, 2: None})
        self.assertEqual(gate.call_args.kwargs["command"], power_probe.SCRIPT)

    def test_asset_ssh_check_tries_key_only(self):
        with mock.patch.object(ansible_gate, "run", return_value={7: _res(), 8: _res(rc=255, status="unreachable")}) as gate:
            res = asset_ssh_check._check_keys([{"id": 7, "ip": "192.0.2.7"}, {"id": 8, "ip": "192.0.2.8"}], "root")
        self.assertEqual(res, {7: "ok", 8: "denied"})
        self.assertEqual(gate.call_args.args[2], "-")          # parola yer tutucusu: gerçek parola gitmez
        self.assertEqual(gate.call_args.kwargs["extra_env"], {"ANKAMON_SSH_PROBE": "1"})


class ToolUploadTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.tmp.name, "arac.py")
        with open(self.path, "w", encoding="utf-8") as f:
            f.write("x" * 3000)
        self.events = mock.Mock()
        patcher = mock.patch.dict(tools.TOOLS, {"ornek": {"title": "Örnek", "remote_dir": "/opt/ornek", "file": "arac.py"}})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self.tmp.cleanup)

    def _upload(self, res):
        with mock.patch.object(ansible_gate, "run_one", return_value=res) as gate:
            tools.upload({"ip": "192.0.2.20"}, "root", "p", "ornek",
                         {"path": self.path, "commit": "abcdef0123", "sha256": "x"}, self.events)
        return gate.call_args.kwargs["tasks"]

    def test_copies_tool_and_version_with_copy_module(self):
        tasks = self._upload(_res(changed=True))
        # Hedef dizin önce açılır: copy modülü tek dosyada üst dizini oluşturmaz (2026-12-23, eta-112 ilk kopyalama hatası).
        self.assertEqual([t["module"] for t in tasks], ["ansible.builtin.file", "ansible.builtin.copy", "ansible.builtin.copy"])
        self.assertEqual(tasks[0]["args"], {"path": "/opt/ornek", "state": "directory", "mode": "0755"})
        self.assertEqual(tasks[1]["args"], {"src": self.path, "dest": "/opt/ornek/arac.py", "mode": "0755"})
        self.assertEqual(tasks[2]["args"]["dest"], "/opt/ornek/VERSION")
        self.assertIn("kopyalandı", self.events.add.call_args.args[1])

    def test_unchanged_is_skipped_message(self):
        self._upload(_res(changed=False))
        self.assertIn("güncel", self.events.add.call_args.args[1])

    def test_failure_raises_tool_error(self):
        with self.assertRaises(tools.ToolError):
            self._upload(_res(status="unreachable", rc=255, stderr="cihaz onaylanmamış"))


if __name__ == "__main__":
    unittest.main()
