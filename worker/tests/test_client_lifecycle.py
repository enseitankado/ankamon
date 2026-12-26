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

"""İstemci yaşam döngüsü hazır komutları — «İstemci kur» / «İstemci güncelle» (kullanıcı isteği 2026-12-25; executor/client_lifecycle.py,
Linux uygulaması client_linux.py) ve cihaz yönetici hesapları listesi. Kapı (ansible_gate) ve veritabanı sahte: cihaza bağlanılmaz.
Windows uygulaması eklentidedir: test_windows_client.py. python3 -I worker/tests/test_client_lifecycle.py"""
from __future__ import annotations

import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from ankamon import device_admin_accounts  # noqa: E402
from ankamon.executor import auto_client_enroll  # noqa: E402
from ankamon.executor import client_lifecycle as cl  # noqa: E402
from ankamon.executor import client_linux as lx  # noqa: E402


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
        self.refused = ""       # _refuse'ün yazdığı not; katılım betiği yeniden çalışınca (onay) silinir
        self.writes = []

    def execute(self, sql, params=()):
        if "FROM settings" in sql:
            key = params[0]
            return _Rows([{"value": self.settings[key]}] if key in self.settings else [])
        if "FROM devices b LEFT JOIN device_ssh_trust" in sql:
            return _Rows([{"katilim_mark": None, "no_keys": False, "manageable": True, **self.device}])
        if sql.startswith("SELECT auth, key_error FROM device_ssh_trust"):
            keyed = (self.keyed_after and self.ran_enroll) or self.device.get("auth") == "key"
            return _Rows([{"auth": "key" if keyed else "password", "key_error": "" if self.ran_enroll else self.refused}])
        if "SET key_error" in sql and str(params[0]).startswith(cl.LOGIN_REFUSED):
            self.refused = params[0]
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
    {"id": "g", "os": "macos", "service": "ssh", "user": "admin", "password": "m1"},
]
LINUX = {"ip": "192.0.2.10", "family": "linux", "auth": "password", "key_error": "", "pinned": True}


class AccountsTest(unittest.TestCase):
    def test_family_filter_order_and_dedup(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS})
        self.assertEqual(device_admin_accounts.for_family(conn, "linux", "ssh"), [("root", "p1"), ("bakim", "p2")])
        self.assertEqual(device_admin_accounts.for_family(conn, "windows", "ssh"), [("Administrator", "w1"), ("bakim", "p2")])
        # macOS hesabı (kullanıcı isteği 2026-12-25) önce, eski kayıtlar için Linux hesapları da denenir.
        self.assertEqual(device_admin_accounts.for_family(conn, "macos", "ssh"), [("root", "p1"), ("bakim", "p2"), ("admin", "m1")])
        # Samba türü kaldırıldı (2026-12-24): eski kayıtlı samba satırı listeden düşer.
        self.assertEqual(device_admin_accounts.for_family(conn, "linux", "samba"), [])
        self.assertNotIn("d", [a["id"] for a in device_admin_accounts.accounts(conn)])

    def test_legacy_keys_when_list_never_saved(self):
        conn = FakeConn({"ssh_access": {"user": "root", "password": "x"}, "samba_access": {"user": "root", "password": ""}})
        got = device_admin_accounts.accounts(conn)
        self.assertEqual([(a["os"], a["service"], a["user"]) for a in got],
                         [("linux", "ssh", "root"), ("windows", "ssh", "Administrator")])
        self.assertEqual(device_admin_accounts.for_family(conn, "windows", "ssh"), [])


class _Base(unittest.TestCase):
    def _patches(self, conn, gate):
        def run_one(device, user, password, **kw):
            res = gate(device, user, password, **kw)
            if (kw.get("command") or "").startswith("sh -c"):
                conn.ran_enroll = True
            return res
        return [mock.patch.object(lx.ansible_gate, "run_one", side_effect=run_one),
                mock.patch.object(cl, "token", return_value={"code": "KOD1", "secret": "GIZLI",
                                                            "commands": {"linux": "echo katil G=GIZLI"}}),
                mock.patch.object(cl, "server_addr", return_value="192.0.2.1"),
                mock.patch.object(cl, "port_open", return_value=True),
                mock.patch.object(lx.ssh_trust, "sync"), mock.patch.object(lx.activity, "record")]

    def _run(self, conn, gate, fn=cl.install, extra=(), params=None):
        said = []
        patches = self._patches(conn, gate) + list(extra)
        for p in patches:
            p.start()
        try:
            res = fn(conn, {"device_id": 7, "name": "B Blok"}, params, said.append)
            return res, lx.ansible_gate.run_one.call_args_list, said
        finally:
            for p in patches:
                p.stop()


class LinuxInstallTest(_Base):
    def test_tries_accounts_in_order_then_runs_with_sudo_without_password_in_argv(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS}, LINUX, keyed_after=True)

        def gate(device, user, password, command=None, **kw):
            if command == "id -u":
                return _denied() if user == "root" else _ok("1000\n")
            return _ok("tamam")
        result, calls, said = self._run(conn, gate)
        self.assertEqual(result["status"], "ok")
        # Son bağlantı kurulumdan sonraki giriş sınamasıdır: Ankamon'un hesabı, yalnız anahtar.
        self.assertEqual([c.args[1] for c in calls], ["root", "bakim", "bakim", "root"])
        self.assertEqual(calls[-1].args[2], lx.ssh_trust.NO_PASSWORD)
        enroll = calls[-2].kwargs
        self.assertNotIn("p2", enroll["command"])
        self.assertNotIn("GIZLI", enroll["command"])
        self.assertTrue(enroll["stdin"].startswith("p2\n"))
        self.assertIn("echo katil G=GIZLI", enroll["stdin"])
        self.assertIn("sudo -n sh", enroll["command"])
        self.assertEqual(enroll["extra_env"], {"ANKAMON_SSHPASS_DIRECT": "1"})
        # Komut iş bitince iptal edilir; başarıda deneme sayacı sıfırlanır.
        self.assertTrue(any("revoked = true" in sql and p == ("KOD1",) for sql, p in conn.writes))
        self.assertTrue(any("auto_enroll_note" in sql and p[1] is True for sql, p in conn.writes))
        # İlerleme satırları iş sürerken yazılır (kullanıcı isteği 2026-12-25); parola/gizli değer hiçbirinde yok.
        self.assertIn("«root» hesabı kabul edilmedi.", said)
        self.assertIn("İstemci ekleme betiği çalıştırılıyor…", said)
        self.assertFalse([x for x in said if "p2" in x or "GIZLI" in x])

    def test_unreachable_stops_after_first_account(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS}, LINUX)
        result, calls, _ = self._run(conn, lambda *a, **k: {"status": "unreachable", "rc": 255, "stdout": "",
                                                             "stderr": "No route to host", "output": "", "changed": False})
        self.assertEqual(result["status"], "failed")
        self.assertEqual(len(calls), 1)

    def test_no_matching_account(self):
        conn = FakeConn({"admin_accounts": [ACCOUNTS[1]]}, LINUX)
        result, calls, _ = self._run(conn, lambda *a, **k: _ok())
        self.assertEqual(result["status"], "failed")
        self.assertIn("Linux yönetici hesabı yok", result["output"])
        self.assertEqual(calls, [])

    def test_already_keyed_device_is_left_alone(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS}, {**LINUX, "auth": "key"})
        result, calls, _ = self._run(conn, lambda *a, **k: _ok())
        self.assertEqual(result["status"], "ok")
        self.assertIn("İstemci güncelle", result["output"])
        self.assertEqual(calls, [])

    # Kullanıcı bildirimi 2026-12-26: cihaz anahtarlı kayıtlı ama anahtarı kabul etmiyordu; «Ekle» «zaten istemci» deyip duruyordu.
    KEYED = {**LINUX, "auth": "key", "manageable": False}

    @staticmethod
    def _gate(key_ok):
        """Anahtarla giriş (NO_PASSWORD, olağan süzgeç) key_ok(kaçıncı deneme) ise tutar; hesapla giriş hep tutar."""
        seen = []

        def gate(device, user, password, command=None, extra_env=None, **kw):
            if extra_env == {}:
                seen.append(command)
                return key_ok(len(seen))
            return _ok("0\n") if command == "id -u" else _ok("tamam")
        return gate

    def _install(self, conn, key_ok):
        return self._run(conn, self._gate(key_ok), extra=[mock.patch.object(cl.time, "sleep")])

    def test_keyed_but_silent_device_is_checked_before_saying_already_client(self):
        result, calls, _ = self._install(FakeConn({"admin_accounts": ACCOUNTS}, self.KEYED), lambda n: _ok("ankamon"))
        self.assertEqual(result["status"], "ok")
        self.assertIn("zaten Ankamon istemcisi", result["output"])
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0].args[2], lx.ssh_trust.NO_PASSWORD)   # sınama parola göndermez

    def test_device_rejecting_the_key_is_reinstalled(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS}, self.KEYED)
        result, calls, said = self._install(conn, lambda n: _denied() if n == 1 else _ok("ankamon"))
        self.assertEqual(result["status"], "ok")
        self.assertTrue(any((c.kwargs.get("command") or "").startswith("sh -c") for c in calls))
        self.assertTrue(any("yeniden kuruluyor" in x for x in said))

    def test_unreachable_client_is_not_reinstalled(self):
        down = {"status": "unreachable", "rc": 255, "stdout": "", "stderr": "Connection timed out", "output": "", "changed": False}
        conn = FakeConn({"admin_accounts": ACCOUNTS}, self.KEYED)
        result, calls, _ = self._install(conn, lambda n: down)
        self.assertEqual(result["status"], "ok")
        self.assertIn("sınanamadı", result["output"])
        self.assertEqual(len(calls), 1)
        self.assertEqual(conn.refused, "")

    def test_install_fails_when_device_refuses_the_new_key(self):
        refused = {**_denied(), "rc": 255, "stderr": "root@192.0.2.10: Permission denied (publickey)."}
        conn = FakeConn({"admin_accounts": ACCOUNTS}, LINUX, keyed_after=True)
        result, _, said = self._install(conn, lambda n: refused)
        self.assertEqual(result["status"], "failed")
        self.assertIn("AllowUsers", result["output"])
        self.assertTrue(conn.refused.startswith(cl.LOGIN_REFUSED))
        self.assertEqual(said[-1], result["output"].splitlines()[-1])   # pencerenin son adımı da nedeni gösterir
        self.assertFalse(cl.Target(7, "x", auth="key", key_error=conn.refused).keyed)

    def test_install_survives_one_missed_login(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS}, LINUX, keyed_after=True)
        result, _, _ = self._install(conn, lambda n: _denied() if n == 1 else _ok("ankamon"))
        self.assertEqual(result["status"], "ok")
        self.assertEqual(conn.refused, "")

    # «Ankamon istemcisi ekle» ▸ Seçili cihazlar (kullanıcı isteği 2026-12-24): yeni onaylanan, kimliği henüz kaydedilmemiş cihazın
    # SSH kimliği iş başında kaydedilir; SSH yanıt vermiyorsa anlaşılır biçimde atlanır; kimliği DEĞİŞMİŞ cihaz kabul edilmez.
    def test_fresh_approval_pins_identity_then_enrolls(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS}, {**LINUX, "pinned": False, "no_keys": True}, keyed_after=True)
        with mock.patch.object(cl.ssh_trust, "keyscan", return_value=["ssh-ed25519 AAAA"]) as scan:
            result, calls, _ = self._run(conn, lambda *a, **k: _ok("0"))
        scan.assert_called_once_with("192.0.2.10")
        self.assertTrue(any("host_keys = %s" in sql for sql, _ in conn.writes))
        self.assertEqual(result["status"], "ok")
        self.assertTrue(calls)

    def test_fresh_approval_without_ssh_is_skipped(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS}, {**LINUX, "pinned": False, "no_keys": True})
        with mock.patch.object(cl.ssh_trust, "keyscan", return_value=[]):
            result, calls, _ = self._run(conn, lambda *a, **k: _ok())
        self.assertEqual(result["status"], "skipped")
        self.assertIn("SSH", result["output"])
        self.assertEqual(calls, [])

    def test_changed_identity_is_not_accepted(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS}, {**LINUX, "pinned": False, "no_keys": False})
        with mock.patch.object(cl.ssh_trust, "keyscan") as scan:
            result, calls, _ = self._run(conn, lambda *a, **k: _ok())
        scan.assert_not_called()
        self.assertEqual(result["status"], "skipped")
        self.assertEqual(calls, [])

    def test_unapproved_linux_is_not_given_a_password(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS}, {**LINUX, "auth": None, "pinned": False})
        result, calls, _ = self._run(conn, lambda *a, **k: _ok())
        self.assertEqual(result["status"], "skipped")
        self.assertIn("onaylanmadı", result["output"])
        self.assertEqual(calls, [])


class UpdateTest(_Base):
    """«İstemci güncelle» sürüm geçidi (kullanıcı isteği 2026-12-22, 2026-12-25 — ayrı hazır komut): anahtarlı cihazda kurulu katılım
    betiği sürümü katalogdakiyle aynıysa dokunulmaz; eski ya da bilinmeyen sürümse betik yeniden çalıştırılır."""

    def _update(self, conn, gate, latest, installed_after=None):
        extra = [mock.patch.object(cl, "latest_enroll_version", return_value=latest)]
        if installed_after is not None:
            extra.append(mock.patch.object(lx, "installed_version", return_value=installed_after))
        extra.append(mock.patch.object(lx.cl, "latest_enroll_version", return_value=latest))
        return self._run(conn, gate, fn=cl.update, extra=extra)

    def _keyed(self, mark):
        return FakeConn({"admin_accounts": ACCOUNTS}, {**LINUX, "auth": "key", "katilim_mark": mark})

    def test_skips_when_already_latest(self):
        result, calls, _ = self._update(self._keyed({"version": 1, "date": "2026-12-22"}), lambda *a, **k: _ok(), latest=1)
        self.assertEqual(result["status"], "ok")
        self.assertIn("zaten en güncel", result["output"])
        self.assertEqual(calls, [])

    def test_latest_version_that_rejects_the_key_is_repaired(self):
        conn = self._keyed({"version": 1, "date": "2026-12-22"})
        conn.device["manageable"] = False

        def gate(device, user, password, command=None, extra_env=None, **kw):
            if not extra_env:
                return _denied()
            return _ok("0\n") if command == "id -u" else _ok("tamam")
        result, calls, _ = self._update(conn, gate, latest=1, installed_after=1)
        self.assertNotIn("zaten en güncel", result["output"])
        self.assertTrue(any((c.kwargs.get("command") or "").startswith("sh -c") for c in calls))

    def test_reenrolls_when_outdated(self):
        def gate(device, user, password, command=None, **kw):
            return _ok("0\n") if command == "id -u" else _ok("tamam")
        result, calls, _ = self._update(self._keyed({"version": 1, "date": "2026-12-01"}), gate, latest=2, installed_after=2)
        self.assertEqual(result["status"], "ok")
        self.assertIn("yeniden kuruldu", result["output"])
        self.assertTrue(any((c.kwargs.get("command") or "").startswith("sh -c") for c in calls))
        # Anahtarlı cihaza Ankamon'un anahtarıyla girilir: yönetici hesaplarının parolası denenmez, süzgeç olağan kipte.
        self.assertTrue(all(c.kwargs.get("extra_env") == {} for c in calls))
        self.assertTrue(all(c.args[2] == lx.ssh_trust.NO_PASSWORD for c in calls))

    def test_falls_back_to_accounts_when_key_login_fails(self):
        def gate(device, user, password, command=None, extra_env=None, **kw):
            if not extra_env:
                return _denied()
            return _ok("0\n") if command == "id -u" else _ok("tamam")
        result, calls, _ = self._update(self._keyed(None), gate, latest=1, installed_after=1)
        self.assertEqual(result["status"], "ok")
        self.assertEqual(calls[-1].kwargs["extra_env"], {"ANKAMON_SSHPASS_DIRECT": "1"})

    def test_fails_when_device_version_not_raised(self):
        def gate(device, user, password, command=None, **kw):
            return _ok("0\n") if command == "id -u" else _ok("tamam")
        result, _, _ = self._update(self._keyed({"version": 1, "date": "2026-12-01"}), gate, latest=2, installed_after=1)
        self.assertEqual(result["status"], "failed")

    def test_unmanaged_device_is_not_updated(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS}, LINUX)
        result, calls, _ = self._update(conn, lambda *a, **k: _ok(), latest=2)
        self.assertEqual(result["status"], "skipped")
        self.assertIn("İstemci kur", result["output"])
        self.assertEqual(calls, [])


class DispatchTest(unittest.TestCase):
    """Aileye özel uygulamanın seçimi: eklentinin kaydı (job_types.py CLIENT_LIFECYCLE), kapalı eklenti, bilinmeyen işletim sistemi."""

    def _run(self, device, detect=False, disabled=(), port22=False, update=False):
        conn = FakeConn({"admin_accounts": ACCOUNTS}, {"ip": "192.0.2.20", "key_error": "", "pinned": False, **device})
        impl = {"install": mock.Mock(return_value={"status": "ok", "rc": 0, "output": "kuruldu"}),
                "update": mock.Mock(return_value={"status": "ok", "rc": 0, "output": "güncellendi"}),
                "detect": lambda ip: detect}
        table = {"linux": cl.FAMILIES["linux"], "windows": [("windows", impl)]}
        with mock.patch.dict(cl.FAMILIES, table, clear=True), mock.patch.object(cl, "port_open", return_value=port22), \
                mock.patch.object(cl.platforms, "disabled_extensions", return_value=frozenset(disabled)), \
                mock.patch.object(cl.ssh_trust, "sync"), \
                mock.patch.object(lx.ansible_gate, "run_one", return_value=_ok("ankamon")) as gate:
            res = (cl.update if update else cl.install)(conn, {"device_id": 7, "name": "PC"}, {"method": "tsch"})
        # Onaysız cihaza SSH ile parola gönderilmez; kurulumdan sonraki giriş sınaması yalnız anahtarladır.
        self.assertTrue(all(c.args[2] == cl.ssh_trust.NO_PASSWORD for c in gate.call_args_list))
        return res, impl

    FRESH = {"family": "windows", "auth": None}

    def test_windows_goes_to_extension_with_params(self):
        res, impl = self._run(self.FRESH)
        self.assertEqual(res["output"], "kuruldu")
        target = impl["install"].call_args.args[1]
        self.assertEqual((target.device_id, target.ip, target.family, target.params), (7, "192.0.2.20", "windows", {"method": "tsch"}))

    def test_disabled_extension_is_reported(self):
        res, impl = self._run(self.FRESH, disabled=("windows",))
        self.assertEqual(res["status"], "failed")
        self.assertIn("Windows eklentisi", res["output"])
        impl["install"].assert_not_called()

    def test_unknown_os_is_probed(self):
        res, impl = self._run({**self.FRESH, "family": None}, detect=True)
        self.assertEqual(res["output"], "kuruldu")
        res, impl = self._run({**self.FRESH, "family": None}, detect=False)
        self.assertEqual(res["status"], "failed")
        self.assertIn("belirlenemedi", res["output"])
        impl["install"].assert_not_called()

    def test_windows_update_goes_to_extension(self):
        res, impl = self._run({"family": "windows", "auth": "key", "katilim_mark": None}, update=True)
        self.assertEqual(res["output"], "güncellendi")


class CompositionTest(unittest.TestCase):
    """Eski «İstemci kur & güncelle» (auto_client_enroll): kur + güncelle birleşimi."""

    def _work(self, auth, update):
        conn = FakeConn({}, {**LINUX, "auth": auth})
        with mock.patch.object(cl, "install", return_value={"status": "ok", "rc": 0, "output": "kur"}) as inst, \
                mock.patch.object(cl, "update", return_value={"status": "ok", "rc": 0, "output": "güncelle"}) as upd:
            return auto_client_enroll.work(conn, {"device_id": 7, "name": "PC"}, update=update)["output"], inst, upd

    def test_unmanaged_is_installed(self):
        self.assertEqual(self._work("password", True)[0], "kur")
        self.assertEqual(self._work("password", False)[0], "kur")

    def test_managed_is_updated_only_in_update_mode(self):
        self.assertEqual(self._work("key", True)[0], "güncelle")
        out, inst, upd = self._work("key", False)
        self.assertIn("zaten yönetilebilir", out)
        inst.assert_not_called()
        upd.assert_not_called()


class LiveSayTest(unittest.TestCase):
    """Canlı ilerleme (kullanıcı isteği 2026-12-25): satır iş sürerken job_events'e ve hedefin ara adımına yazılır; sonuçta yinelenmez."""

    def test_lines_are_written_once(self):
        # Yerelde DB sürücüsü olmayabilir: yalnız içe aktarma için taklit edilir (sınanan işlev veritabanına sahte bağlantıyla yazar).
        stubs = {name: mock.MagicMock() for name in ("psycopg", "psycopg.rows", "psycopg.types", "psycopg.types.json", "psycopg_pool")
                 if name not in sys.modules}
        with mock.patch.dict(sys.modules, stubs):
            from ankamon.runner import device_media_jobs as dmj
        events, steps = [], []

        class Cur:
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def executemany(self, sql, rows):
                events.extend(r[3] for r in rows)

        class Conn:
            def cursor(self):
                return Cur()

            def execute(self, sql, params=()):
                steps.append(params[0])

        say, finish = dmj.live_say(Conn(), {"id": 1}, 7)
        say("Adım bir")
        res = finish({"status": "ok", "rc": 0, "output": "Adım bir\nSonuç satırı"})
        self.assertEqual(events, ["Adım bir", "Sonuç satırı"])
        self.assertTrue(res["streamed"])
        self.assertIn('"text": "Adım bir"', steps[0])


if __name__ == "__main__":
    unittest.main()
