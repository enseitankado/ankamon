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

"""Cihaz yönetici hesapları listesi ve onaylı cihazı otomatik istemci yapma (kullanıcı isteği 2026-12-21). Kapı (ansible_gate)
ve veritabanı sahte: cihaza bağlanılmaz. python3 -I -m unittest discover -s worker/tests -p test_auto_client_enroll.py"""
from __future__ import annotations

import base64
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from ankamon import device_admin_accounts  # noqa: E402
from ankamon.executor import auto_client_enroll as ex  # noqa: E402


class _Rows:
    def __init__(self, rows):
        self.rows = rows

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return self.rows


class FakeConn:
    """settings ve device_ssh_trust/devices sorgularına sabit yanıt verir; yazmaları kaydeder."""

    def __init__(self, settings, device=None, keyed_after=False):
        self.settings = settings
        self.device = device or {}
        self.keyed_after = keyed_after
        self.ran_enroll = False
        self.writes = []

    def execute(self, sql, params=()):
        if "FROM settings" in sql:
            key = params[0]
            return _Rows([{"value": self.settings[key]}] if key in self.settings else [])
        if "FROM devices b LEFT JOIN device_ssh_trust" in sql:
            return _Rows([{"katilim_mark": None, **self.device}])
        if sql.startswith("SELECT host(ip) AS ip FROM devices"):
            return _Rows([{"ip": self.device.get("ip")}])
        if sql.startswith("SELECT auth, key_error FROM device_ssh_trust"):
            keyed = self.keyed_after and self.ran_enroll
            return _Rows([{"auth": "key" if keyed else "password", "key_error": ""}])
        self.writes.append((sql, params))
        return _Rows([])


def _ok(stdout=""):
    return {"status": "ok", "rc": 0, "stdout": stdout, "stderr": "", "output": stdout, "changed": False}


def _denied():
    return {"status": "unreachable", "rc": 5, "stdout": "", "stderr": "Permission denied", "output": "", "changed": False}


ACCOUNTS = [
    {"id": "a", "os": "linux", "service": "ssh", "user": "root", "password": "p1"},
    {"id": "b", "os": "windows", "service": "ssh", "user": "Administrator", "password": "w1"},
    {"id": "c", "os": "all", "service": "ssh", "user": "bakim", "password": "p2"},
    {"id": "d", "os": "all", "service": "samba", "user": "root", "password": "s1"},
    {"id": "e", "os": "linux", "service": "ssh", "user": "bos", "password": ""},
    {"id": "f", "os": "linux", "service": "ssh", "user": "root", "password": "p1"},
]


class AccountsTest(unittest.TestCase):
    def test_family_filter_order_and_dedup(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS})
        self.assertEqual(device_admin_accounts.for_family(conn, "linux", "ssh"), [("root", "p1"), ("bakim", "p2")])
        self.assertEqual(device_admin_accounts.for_family(conn, "windows", "ssh"), [("Administrator", "w1"), ("bakim", "p2")])
        self.assertEqual(device_admin_accounts.for_family(conn, "macos", "ssh"), [("root", "p1"), ("bakim", "p2")])
        # Samba türü kaldırıldı (2026-12-24): eski kayıtlı samba satırı listeden düşer.
        self.assertEqual(device_admin_accounts.for_family(conn, "linux", "samba"), [])
        self.assertNotIn("d", [a["id"] for a in device_admin_accounts.accounts(conn)])

    def test_legacy_keys_when_list_never_saved(self):
        conn = FakeConn({"ssh_access": {"user": "root", "password": "x"}, "samba_access": {"user": "root", "password": ""}})
        got = device_admin_accounts.accounts(conn)
        self.assertEqual([(a["os"], a["service"], a["user"]) for a in got],
                         [("linux", "ssh", "root"), ("windows", "ssh", "Administrator")])
        self.assertEqual(device_admin_accounts.for_family(conn, "windows", "ssh"), [])


class WorkTest(unittest.TestCase):
    def _conn(self, family="linux", keyed_after=True):
        return FakeConn({"admin_accounts": ACCOUNTS},
                        {"ip": "192.0.2.10", "family": family, "auth": "password", "key_error": "", "pinned": True},
                        keyed_after=keyed_after)

    def _patches(self, conn, gate):
        def run_one(device, user, password, **kw):
            res = gate(device, user, password, **kw)
            command = kw.get("command") or ""
            if command.startswith("sh -c") or ("powershell" in command and kw.get("stdin")):
                conn.ran_enroll = True
            return res
        return [mock.patch.object(ex.ansible_gate, "run_one", side_effect=run_one),
                mock.patch.object(ex, "_token", return_value={"code": "KOD1", "secret": "GIZLI",
                                                             "commands": {"linux": "echo katil G=GIZLI",
                                                                          "windows": "powershell -Command \"katil GIZLI\""}}),
                mock.patch.object(ex, "_server_addr", return_value="192.0.2.1"),
                mock.patch.object(ex, "_ssh_open", return_value=True),
                mock.patch.object(ex.ssh_trust, "sync"), mock.patch.object(ex.activity, "record"),
                mock.patch.object(ex.time, "sleep")]

    def _run(self, conn, gate):
        patches = self._patches(conn, gate)
        for p in patches:
            p.start()
        try:
            return ex.work(conn, {"device_id": 7, "name": "B Blok"}), ex.ansible_gate.run_one.call_args_list
        finally:
            for p in patches:
                p.stop()

    def test_tries_accounts_in_order_then_runs_with_sudo_without_password_in_argv(self):
        conn = self._conn()

        def gate(device, user, password, command=None, **kw):
            if command == "id -u":
                return _denied() if user == "root" else _ok("1000\n")
            return _ok("tamam")
        result, calls = self._run(conn, gate)
        self.assertEqual(result["status"], "ok")
        users = [c.args[1] for c in calls]
        self.assertEqual(users, ["root", "bakim", "bakim"])
        enroll = calls[-1].kwargs
        self.assertNotIn("p2", enroll["command"])
        self.assertNotIn("GIZLI", enroll["command"])
        self.assertTrue(enroll["stdin"].startswith("p2\n"))
        self.assertIn("echo katil G=GIZLI", enroll["stdin"])
        self.assertIn("sudo -n sh", enroll["command"])
        self.assertEqual(enroll["extra_env"], {"ANKAMON_SSHPASS_DIRECT": "1"})
        # Komut iş bitince iptal edilir; başarıda deneme sayacı sıfırlanır.
        self.assertTrue(any("revoked = true" in sql and p == ("KOD1",) for sql, p in conn.writes))
        self.assertTrue(any("auto_enroll_note" in sql and p[1] is True for sql, p in conn.writes))

    def test_unreachable_stops_after_first_account(self):
        conn = self._conn()
        result, calls = self._run(conn, lambda *a, **k: {"status": "unreachable", "rc": 255, "stdout": "",
                                                          "stderr": "No route to host", "output": "", "changed": False})
        self.assertEqual(result["status"], "failed")
        self.assertEqual(len(calls), 1)

    def test_windows_runs_as_scheduled_task_and_waits_for_key(self):
        conn = self._conn("windows")

        def gate(device, user, password, command=None, stdin=None, **kw):
            if command == "whoami /groups":
                return _ok("BUILTIN\\Administrators Alias S-1-5-32-544 Enabled group")
            return _ok("@basladi\n")
        result, calls = self._run(conn, gate)
        self.assertEqual(result["status"], "ok")
        start = calls[1].kwargs
        self.assertNotIn("GIZLI", start["command"])
        script = base64.b64decode(start["stdin"]).decode("utf-8")
        self.assertIn("RegisterTaskDefinition", script)
        self.assertNotIn("New-ScheduledTask", script)   # Windows 7'de ScheduledTasks modülü yok
        self.assertIn("S-1-5-18", script)
        encoded = script.split("FromBase64String('")[1].split("'")[0]
        self.assertEqual(base64.b64decode(encoded).decode("utf-8"), "powershell -Command \"katil GIZLI\"")

    def test_windows_account_without_admin_rights_is_not_used(self):
        conn = self._conn("windows")
        result, calls = self._run(conn, lambda *a, command=None, **k: _ok("BUILTIN\\Users S-1-5-32-545"))
        self.assertEqual(result["status"], "failed")
        self.assertEqual(len(calls), 1)

    def test_no_matching_account(self):
        conn = FakeConn({"admin_accounts": [ACCOUNTS[1]]},
                        {"ip": "192.0.2.10", "family": "linux", "auth": "password", "key_error": "", "pinned": True})
        result, calls = self._run(conn, lambda *a, **k: _ok())
        self.assertEqual(result["status"], "failed")
        self.assertEqual(calls, [])

    def test_already_keyed_device_is_left_alone(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS},
                        {"ip": "192.0.2.10", "family": "linux", "auth": "key", "key_error": "", "pinned": True})
        result, calls = self._run(conn, lambda *a, **k: _ok())
        self.assertEqual(result["status"], "ok")
        self.assertEqual(calls, [])

    # «Ankamon istemcisi ekle» ▸ Seçili cihazlar (kullanıcı isteği 2026-12-24): yeni onaylanan, kimliği henüz kaydedilmemiş cihazın
    # SSH kimliği iş başında kaydedilir; SSH yanıt vermiyorsa anlaşılır biçimde atlanır; kimliği DEĞİŞMİŞ cihaz kabul edilmez.
    def test_fresh_approval_pins_identity_then_enrolls(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS},
                        {"ip": "192.0.2.10", "family": "linux", "auth": "password", "key_error": "", "pinned": False,
                         "no_keys": True}, keyed_after=True)
        with mock.patch.object(ex.ssh_trust, "keyscan", return_value=["ssh-ed25519 AAAA"]) as scan:
            result, calls = self._run(conn, lambda *a, **k: _ok("0"))
        scan.assert_called_once_with("192.0.2.10")
        self.assertTrue(any("host_keys = %s" in sql for sql, _ in conn.writes))
        self.assertEqual(result["status"], "ok")
        self.assertTrue(calls)

    def test_fresh_approval_without_ssh_is_skipped(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS},
                        {"ip": "192.0.2.10", "family": "windows", "auth": "password", "key_error": "", "pinned": False,
                         "no_keys": True})
        with mock.patch.object(ex.ssh_trust, "keyscan", return_value=[]):
            result, calls = self._run(conn, lambda *a, **k: _ok())
        self.assertEqual(result["status"], "skipped")
        self.assertIn("SSH", result["output"])
        self.assertEqual(calls, [])

    def test_changed_identity_is_not_accepted(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS},
                        {"ip": "192.0.2.10", "family": "linux", "auth": "password", "key_error": "", "pinned": False,
                         "no_keys": False})
        with mock.patch.object(ex.ssh_trust, "keyscan") as scan:
            result, calls = self._run(conn, lambda *a, **k: _ok())
        scan.assert_not_called()
        self.assertEqual(result["status"], "skipped")
        self.assertEqual(calls, [])

    # «İstemci kur & güncelle» (update=True) sürüm geçidi (kullanıcı isteği 2026-12-22): anahtarlı cihaz kurulu katılım
    # betiği sürümü katalogdakiyle aynıysa dokunulmaz; eski ya da bilinmeyen sürümse betik cihazda yeniden çalıştırılır.
    def _run_update(self, conn, gate, latest, installed_after=None):
        patches = self._patches(conn, gate)
        patches.append(mock.patch.object(ex, "_latest_enroll_version", return_value=latest))
        if installed_after is not None:
            patches.append(mock.patch.object(ex, "_installed_on_device", return_value=installed_after))
        for p in patches:
            p.start()
        try:
            return ex.work(conn, {"device_id": 7, "name": "B Blok"}, update=True), ex.ansible_gate.run_one.call_args_list
        finally:
            for p in patches:
                p.stop()

    def test_update_skips_when_already_latest(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS},
                        {"ip": "192.0.2.10", "family": "linux", "auth": "key", "key_error": "", "pinned": True,
                         "katilim_mark": {"version": 1, "date": "2026-12-22"}})
        result, calls = self._run_update(conn, lambda *a, **k: _ok(), latest=1)
        self.assertEqual(result["status"], "ok")
        self.assertIn("zaten en güncel", result["output"])
        self.assertEqual(calls, [])

    def test_update_reenrolls_when_outdated(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS},
                        {"ip": "192.0.2.10", "family": "linux", "auth": "key", "key_error": "", "pinned": True,
                         "katilim_mark": {"version": 1, "date": "2026-12-01"}})

        def gate(device, user, password, command=None, **kw):
            return _ok("0\n") if command == "id -u" else _ok("tamam")
        result, calls = self._run_update(conn, gate, latest=2, installed_after=2)
        self.assertEqual(result["status"], "ok")
        self.assertIn("yeniden kuruldu", result["output"])
        self.assertTrue(any((c.kwargs.get("command") or "").startswith("sh -c") for c in calls))
        # Anahtarlı cihaza Ankamon'un anahtarıyla girilir: yönetici hesaplarının parolası denenmez, süzgeç olağan kipte.
        self.assertTrue(all(c.kwargs.get("extra_env") == {} for c in calls))
        self.assertTrue(all(c.args[2] == ex.ssh_trust.NO_PASSWORD for c in calls))

    def test_update_falls_back_to_accounts_when_key_login_fails(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS},
                        {"ip": "192.0.2.10", "family": "linux", "auth": "key", "key_error": "", "pinned": True, "katilim_mark": None})

        def gate(device, user, password, command=None, extra_env=None, **kw):
            if not extra_env:
                return _denied()
            return _ok("0\n") if command == "id -u" else _ok("tamam")
        result, calls = self._run_update(conn, gate, latest=1, installed_after=1)
        self.assertEqual(result["status"], "ok")
        self.assertEqual(calls[-1].kwargs["extra_env"], {"ANKAMON_SSHPASS_DIRECT": "1"})

    def test_update_reenrolls_when_version_unknown(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS},
                        {"ip": "192.0.2.10", "family": "linux", "auth": "key", "key_error": "", "pinned": True,
                         "katilim_mark": None})

        def gate(device, user, password, command=None, **kw):
            return _ok("0\n") if command == "id -u" else _ok("tamam")
        result, calls = self._run_update(conn, gate, latest=1, installed_after=1)
        self.assertEqual(result["status"], "ok")
        self.assertIn("yeniden kuruldu", result["output"])

    def test_update_fails_when_device_version_not_raised(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS},
                        {"ip": "192.0.2.10", "family": "linux", "auth": "key", "key_error": "", "pinned": True,
                         "katilim_mark": {"version": 1, "date": "2026-12-01"}})

        def gate(device, user, password, command=None, **kw):
            return _ok("0\n") if command == "id -u" else _ok("tamam")
        result, calls = self._run_update(conn, gate, latest=2, installed_after=1)   # cihazdaki sürüm yükselmedi
        self.assertEqual(result["status"], "failed")


class RemoteInstallTest(unittest.TestCase):
    """Yönetim servisi olmayan / onaysız varlık (kullanıcı isteği 2026-12-24): eklentinin kurucusu kullanılır."""

    def _run(self, device, settings=None, params=None, detect=False, disabled=(), ssh_open=False, status="ok"):
        conn = FakeConn({"admin_accounts": ACCOUNTS} if settings is None else settings, {"ip": "192.0.2.20", **device})
        install = mock.Mock(return_value={"status": status, "rc": 0, "output": "satır\nson satır", "user": "Administrator"})
        table = {"windows": [("windows", {"install": install, "detect": lambda ip: detect})]}
        with mock.patch.object(ex, "REMOTE_INSTALLERS", table), mock.patch.object(ex, "_ssh_open", return_value=ssh_open), \
                mock.patch.object(ex.platforms, "disabled_extensions", return_value=frozenset(disabled)), \
                mock.patch.object(ex.activity, "record"), mock.patch.object(ex.ansible_gate, "run_one") as gate:
            res = ex.work(conn, {"device_id": 7, "name": "PC"}, update=True, params=params)
        gate.assert_not_called()   # onaysız cihaza SSH ile parola gönderilmez
        return res, install, conn

    FRESH = {"family": "windows", "auth": None, "key_error": None, "pinned": False}

    def test_fresh_windows_uses_installer_with_stored_accounts(self):
        res, install, _ = self._run(self.FRESH)
        self.assertEqual(res, {"status": "ok", "rc": 0, "output": "satır\nson satır"})
        self.assertEqual(install.call_args.args[1:], (7, "192.0.2.20", [("Administrator", "w1"), ("bakim", "p2")], "auto"))

    def test_one_time_account_is_used_alone(self):
        _, install, _ = self._run(self.FRESH, params={"account": "PC\\mudur", "new": "tek"})
        self.assertEqual(install.call_args.args[3], [("PC\\mudur", "tek")])

    def test_missing_account_is_reported_not_skipped(self):
        res, install, _ = self._run(self.FRESH, settings={"admin_accounts": ACCOUNTS[:1]})
        self.assertEqual(res["status"], "failed")
        self.assertIn("parolası girilmiş bir Windows hesabı yok", res["output"])
        install.assert_not_called()

    def test_unknown_os_is_probed(self):
        res, install, _ = self._run({**self.FRESH, "family": None}, detect=True)
        self.assertEqual(res["status"], "ok")
        res, install, _ = self._run({**self.FRESH, "family": None}, detect=False)
        self.assertEqual(res["status"], "skipped")
        install.assert_not_called()

    def test_fresh_linux_is_not_given_a_password(self):
        res, install, _ = self._run({**self.FRESH, "family": "linux"})
        self.assertEqual(res["status"], "skipped")
        install.assert_not_called()

    def test_disabled_extension_is_not_used(self):
        res, install, _ = self._run(self.FRESH, disabled=("windows",))
        self.assertEqual(res["status"], "skipped")
        install.assert_not_called()

    def test_approved_windows_without_service_uses_installer(self):
        res, install, _ = self._run({"family": "windows", "auth": "password", "key_error": "", "pinned": True})
        self.assertEqual(res["status"], "ok")
        install.assert_called_once()

    def test_failure_note_is_last_line(self):
        res, _, conn = self._run(self.FRESH, status="failed")
        self.assertEqual(res["status"], "failed")
        self.assertTrue(any("auto_enroll_note" in sql and p[0] == "son satır" for sql, p in conn.writes))


if __name__ == "__main__":
    unittest.main()
