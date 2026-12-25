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

"""Oturum ve hesap işlevlerinin işletim sistemine göre çalıştırılması (kullanıcı isteği 2026-12-10): Linux dışı aile eklentinin
session/<ad> betiğiyle, Ansible kapısından ve betik standart girdiden gider; Kullanıcı/oturum'un hazır işlemleri de (stream.run_gate).
Kapı sahte (cihaza bağlanılmaz)."""
from __future__ import annotations

import base64
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

_ROOT = os.path.join(os.path.dirname(__file__), "..", "..")
os.environ.setdefault("PLATFORMS_DIR", os.path.join(_ROOT, "platforms"))

from ankamon import platforms  # noqa: E402
from ankamon.executor import accounts, ansible_gate, display, session_family, session_probe, whoami  # noqa: E402
from ankamon.runner import stream  # noqa: E402

_WIN_CATALOG = {
    "families": {"linux": {"label": "Linux", "shell": "bash", "script": "run.sh"},
                 "windows": {"label": "Windows", "shell": "powershell", "script": "run.ps1"}},
    "family_order": ["linux", "windows"], "default_family": "linux", "unknown_function_families": ["linux"],
    "functions": [],
}


def _res(status="ok", rc=0, stdout="", stderr=""):
    return {"status": status, "rc": rc, "stdout": stdout, "stderr": stderr,
            "output": (stdout + ("\n" + stderr if stderr else "")).strip(), "changed": False}


def _payload(stdin: str) -> str:
    """Windows'ta standart girdi = base64(UTF-8 betik)."""
    return base64.b64decode(stdin.strip()).decode("utf-8")


class _Fixture(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        base = os.path.join(self.tmp.name, "windows", "session")
        os.makedirs(base)
        for name in ("whoami", "probe", "accounts", "logout", "lock", "login", "wake"):
            with open(os.path.join(base, name + ".ps1"), "w", encoding="utf-8") as f:
                f.write(f"# {name} betiği\n'{name}'\n")
        self.env = mock.patch.dict(os.environ, {"EXT_DIR": self.tmp.name})
        self.env.start()
        self.cat = mock.patch.object(platforms, "_catalog", _WIN_CATALOG)
        self.cat.start()

    def tearDown(self):
        self.cat.stop()
        self.env.stop()
        self.tmp.cleanup()


class ScriptLookupTest(_Fixture):
    def test_finds_extension_script_by_family_extension(self):
        self.assertTrue(platforms.ext_session_script("whoami", "windows").endswith("windows/session/whoami.ps1"))
        self.assertIsNone(platforms.ext_session_script("whoami", "windows", {"windows"}))   # eklenti kapalı
        self.assertIsNone(platforms.ext_session_script("yok", "windows"))

    def test_include_line_is_replaced_by_the_other_script(self):
        """«# @ekle <ad>»: Windows'un eski sürüm uyumluluğu oturum betiklerine böyle girer (kullanıcı isteği 2026-12-24)."""
        base = os.path.join(self.tmp.name, "windows", "session")
        with open(os.path.join(base, "probe.ps1"), "w", encoding="utf-8") as f:
            f.write("'önce'\n# @ekle lock\n'sonra' # @ekle login\n# @ekle yok\n")
        self.assertEqual(session_family.script_body("probe", "windows"),
                         "'önce'\n# lock betiği\n'lock'\n\n'sonra' # @ekle login\n\n")

    def test_name_rules(self):
        self.assertTrue(session_family.name_valid("windows", "Konferans Salonu"))
        self.assertFalse(session_family.name_valid("windows", "a*b"))
        self.assertFalse(session_family.name_valid("windows", " ali"))
        self.assertFalse(session_family.name_valid("linux", "Konferans Salonu"))
        self.assertTrue(session_family.name_valid("linux", "ali"))

    def test_values_travel_base64_not_on_command_line(self):
        command, stdin = session_family.stdin_command("windows", "'x'", {"PAROLA": "a'b’c"})
        self.assertNotIn("a'b", command)
        payload = _payload(stdin)
        self.assertIn("FromBase64String('" + base64.b64encode("a'b’c".encode()).decode() + "')", payload)
        self.assertTrue(payload.startswith(platforms.POWERSHELL_UTF8))
        command, stdin = session_family.stdin_command("linux", "echo $PAROLA", {"PAROLA": "gizli"})
        self.assertEqual(command, session_family.BASH_COMMAND)
        self.assertNotIn("gizli", command)
        self.assertIn("export PAROLA=gizli", stdin)


class WhoamiTest(_Fixture):
    def test_windows_uses_extension_script_via_stdin(self):
        with mock.patch.object(whoami, "_device_network_silent", return_value=False), \
                mock.patch.object(ansible_gate, "run_one", return_value=_res(stdout="Konferans Salonu, ali\r\n")) as gate:
            res = whoami.query({"ip": "192.0.2.5"}, "Administrator", "p", family="windows")
        self.assertEqual(res, {"status": "ok", "rc": 0, "output": "Konferans Salonu, ali"})
        self.assertTrue(gate.call_args.kwargs["command"].startswith("powershell "))
        self.assertIn("whoami betiği", _payload(gate.call_args.kwargs["stdin"]))

    def test_linux_unchanged(self):
        with mock.patch.object(whoami, "_device_network_silent", return_value=False), \
                mock.patch.object(ansible_gate, "run_one", return_value=_res(stdout="ali\n")) as gate:
            self.assertEqual(whoami.query({"ip": "192.0.2.5"}, "root", "p", family="linux")["output"], "ali")
        self.assertEqual(gate.call_args.kwargs["command"], whoami._WHO_CMD)

    def test_windows_without_extension_is_skipped(self):
        with mock.patch.object(whoami, "_device_network_silent", return_value=False), \
                mock.patch.object(ansible_gate, "run_one", return_value=_res(stdout="ali\n")) as gate:
            whoami.query({"ip": "192.0.2.5"}, "root", "p", family="windows", disabled={"windows"})
        self.assertEqual(gate.call_args.kwargs["command"], whoami._WHO_CMD)   # eklenti yoksa eski yol (değişiklik yok)


class AccountsTest(_Fixture):
    def test_windows_list(self):
        out = "Konferans Salonu\t\t0\nali\tAli Veli\t1\nbad*name\tx\t0\n"
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(stdout=out)):
            res = accounts.list_accounts({"ip": "192.0.2.5"}, "Administrator", "p", "windows")
        self.assertEqual(res["status"], "ok")
        self.assertEqual(json.loads(res["output"]), [{"name": "ali", "full_name": "Ali Veli", "locked": True},
                                                     {"name": "Konferans Salonu", "full_name": None}])

    def test_windows_logout_passes_user_in_payload(self):
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(stdout="✓ kapatıldı")) as gate:
            res = accounts.logout({"ip": "192.0.2.5"}, "Administrator", "p", "Konferans Salonu", "windows")
        self.assertEqual(res["status"], "ok")
        payload = _payload(gate.call_args.kwargs["stdin"])
        self.assertIn(base64.b64encode("Konferans Salonu".encode()).decode(), payload)
        self.assertIn("logout betiği", payload)
        with mock.patch.object(ansible_gate, "run_one") as gate:
            self.assertEqual(accounts.lock({"ip": "192.0.2.5"}, "a", "p", "a*b", "windows")["output"], "Geçersiz kullanıcı adı.")
        gate.assert_not_called()

    def test_windows_login_passes_user_and_password_in_payload(self):
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(stdout="✓ Oturum açıldı")) as gate:
            res = accounts.login({"ip": "192.0.2.5"}, "Administrator", "p", "Konferans Salonu", "windows", frozenset(), "Gizli-12")
        self.assertEqual(res["status"], "ok")
        payload = _payload(gate.call_args.kwargs["stdin"])
        self.assertIn(base64.b64encode("Konferans Salonu".encode()).decode(), payload)
        self.assertIn(base64.b64encode("Gizli-12".encode()).decode(), payload)
        self.assertIn("login betiği", payload)
        self.assertNotIn("Gizli-12", gate.call_args.kwargs["command"])   # parola komut satırına düşmez

    def test_windows_login_bad_name_and_missing_password(self):
        with mock.patch.object(ansible_gate, "run_one") as gate:
            self.assertEqual(accounts.login({"ip": "192.0.2.5"}, "a", "p", "a*b", "windows")["output"], "Geçersiz kullanıcı adı.")
        gate.assert_not_called()
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(status="failed", rc=3, stdout="✗ parola gerekir")):
            res = accounts.login({"ip": "192.0.2.5"}, "a", "p", "ali", "windows")
        self.assertEqual(res["status"], "failed")

    def test_script_failure_shows_powershell_error(self):
        err = '#< CLIXML\n<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04"><S S="Error">Erişim reddedildi_x000D__x000A_</S></Objs>'
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(rc=1, stdout="✗ kapatılamadı", stderr=err)):
            res = accounts.logout({"ip": "192.0.2.5"}, "a", "p", "", "windows")
        self.assertEqual(res["status"], "failed")
        self.assertIn("Erişim reddedildi", res["output"])


class WakeTest(_Fixture):
    """Ekranı uyandır (kullanıcı isteği 2026-12-23): Windows'ta eklentinin session/wake betiği, Linux'ta xset."""

    def test_windows_uses_extension_script(self):
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(stdout="Ekran uyandırıldı.\r\n")) as gate:
            res = display.wake({"ip": "192.0.2.5"}, "Administrator", "p", "windows")
        self.assertEqual((res["status"], res["output"]), ("ok", "Ekran uyandırıldı."))
        self.assertIn("wake betiği", _payload(gate.call_args.kwargs["stdin"]))

    def test_windows_without_extension_is_skipped(self):
        with mock.patch.object(ansible_gate, "run_one") as gate:
            res = display.wake({"ip": "192.0.2.5"}, "Administrator", "p", "windows", {"windows"})
        self.assertEqual(res["status"], "skipped")
        gate.assert_not_called()

    def test_linux_uses_xset(self):
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(stdout="Ekran uyandırıldı.")) as gate:
            display.wake({"ip": "192.0.2.6"}, "root", "p", "linux")
        self.assertIn("dpms force on", gate.call_args.kwargs["command"])


class ProbeTest(_Fixture):
    def test_groups_by_family(self):
        calls = []

        def fake_run(hosts, user, password, **kw):
            calls.append((sorted(h["id"] for h in hosts), kw))
            if kw.get("stdin"):
                return {1: _res(stdout="S\nName=Konferans Salonu\nClass=user\nActive=no\nLockedHint=no\n")}
            return {2: _res(stdout="S\nName=ali\nClass=user\nActive=yes\nLockedHint=no\n")}

        with mock.patch.object(ansible_gate, "run", side_effect=fake_run):
            res = session_probe.probe_many([{"device_id": 1, "ip": "192.0.2.1"}, {"device_id": 2, "ip": "192.0.2.2"}],
                                           "root", "p", families={1: "windows", 2: "linux"})
        self.assertEqual(len(calls), 2)
        win = next(kw for ids, kw in calls if ids == [1])
        self.assertTrue(win["command"].startswith("powershell "))
        self.assertIn("probe betiği", _payload(win["stdin"]))
        self.assertEqual((res[1]["user"], res[1]["locked"]), ("Konferans Salonu", True))   # konsolda değil: giriş ekranı
        self.assertEqual((res[2]["user"], res[2]["locked"]), ("ali", False))

    def _details(self):
        with open(os.path.join(self.tmp.name, "windows", "session", "probe_ayrinti.ps1"), "w", encoding="utf-8") as f:
            f.write("'ayrıntı betiği'\n")

    def test_details_only_when_asked(self):
        """Hafif yoklama her tur, ayrıntı yalnız istenen cihazda (kullanıcı isteği 2026-12-26)."""
        self._details()
        calls = {}

        def fake_run(hosts, user, password, **kw):
            for h in hosts:
                calls[h["id"]] = (_payload(kw["stdin"]), kw["timeout"])
            return {h["id"]: _res(stdout="") for h in hosts}

        devices = [{"device_id": i, "ip": f"192.0.2.{i}"} for i in (1, 2)]
        with mock.patch.object(ansible_gate, "run", side_effect=fake_run):
            res = session_probe.probe_many(devices, "root", "p", families={1: "windows", 2: "windows"}, details={2})
        self.assertIn("probe betiği", calls[1][0])
        self.assertIn("ayrıntı betiği", calls[2][0])
        self.assertEqual((res[1]["details"], res[2]["details"]), (False, True))
        self.assertEqual({t for _p, t in calls.values()}, {45})

    def test_extension_without_details_script_reads_everything(self):
        with mock.patch.object(ansible_gate, "run", return_value={1: _res(stdout="")}):
            res = session_probe.probe_many([{"device_id": 1, "ip": "192.0.2.1"}], "root", "p", families={1: "windows"})
        self.assertTrue(res[1]["details"])

    def test_powershell_gets_at_least_45_seconds(self):
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(stdout="ali")) as gate:
            session_family.run({"ip": "192.0.2.5"}, "root", "p", "windows", "whoami", timeout=20)
            self.assertEqual(gate.call_args.kwargs["timeout"], 45)
            session_family.run({"ip": "192.0.2.5"}, "root", "p", "windows", "whoami", timeout=300)
            self.assertEqual(gate.call_args.kwargs["timeout"], 300)


class _Events:
    def __init__(self):
        self.items = []

    def add(self, kind, text):
        self.items.append((kind, text))

    def flush(self):
        pass


class RunGateTest(_Fixture):
    def test_linux_action_via_stdin(self):
        ev = _Events()
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(stdout="✓ ali: parola ayarlandı\n")) as gate:
            res = stream.run_gate({"ip": "192.0.2.5"}, "root", "p", body="echo x", env={"PAROLA": "gizli"}, timeout=60,
                                  events=ev, secrets=["gizli"], family="linux")
        self.assertEqual(res["status"], "ok")
        self.assertEqual(gate.call_args.kwargs["command"], session_family.BASH_COMMAND)
        self.assertIn("export PAROLA=gizli", gate.call_args.kwargs["stdin"])
        self.assertEqual(gate.call_args.kwargs["secrets"], ["gizli"])
        self.assertIn(("out", "✓ ali: parola ayarlandı"), ev.items)

    def test_failure_and_rejected_password(self):
        ev = _Events()
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(rc=1, stdout="✗ ali: silinemedi")):
            res = stream.run_gate({"ip": "192.0.2.5"}, "root", "p", body="exit 1", env={"KULLANICILAR": "ali"},
                                  timeout=60, events=ev)
        self.assertEqual((res["status"], res["rc"]), ("failed", 1))
        self.assertIn("✗ ali: silinemedi", res["output"])
        with mock.patch.object(ansible_gate, "run_one", return_value=_res(status="unreachable", rc=5)):
            res = stream.run_gate({"ip": "192.0.2.5"}, "a", "p", body="x", env=None, timeout=60, events=_Events())
        self.assertEqual(res["status"], "unreachable")
        self.assertIn("parola reddedildi", res["output"])


if __name__ == "__main__":
    unittest.main()
