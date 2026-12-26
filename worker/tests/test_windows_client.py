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

"""Windows eklentisi worker/client_windows.py: «İstemci kur» / «İstemci güncelle» hazır komutlarının Windows uygulaması (kullanıcı
isteği 2026-12-25). Ağ ve veritabanı sahte. Eklenti yoksa atlanır. EXT_DIR=<eklentilerin üst dizini> ile başka yerdeki eklenti
sınanır. python3 -I worker/tests/test_windows_client.py"""

import base64
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.dirname(__file__))
_DIR = os.path.join(os.environ.get("EXT_DIR") or os.path.join(os.path.dirname(__file__), "..", "..", "ext"), "windows", "worker")
if os.path.isfile(os.path.join(_DIR, "client_windows.py")):
    sys.path.insert(0, _DIR)
    import client_windows as cw
else:
    cw = None

from test_client_lifecycle import ACCOUNTS, FakeConn, _ok  # noqa: E402
from ankamon.executor import client_lifecycle as cl  # noqa: E402

WIN = {"ip": "192.0.2.30", "family": "windows", "auth": "password", "key_error": "", "pinned": True}


@unittest.skipIf(cw is None, "Windows eklentisi yok")
class InstallTest(unittest.TestCase):
    def _run(self, device=WIN, remote=None, port22=True, params=None, gate=None, keyed_after=True):
        conn = FakeConn({"admin_accounts": ACCOUNTS}, device, keyed_after=keyed_after)
        remote = remote or {"status": "ok", "rc": 0, "output": "", "started": True, "user": "Administrator"}

        def run_one(device, user, password, **kw):
            res = (gate or (lambda *a, **k: _ok()))(device, user, password, **kw)
            if "powershell" in (kw.get("command") or "") and kw.get("stdin"):
                conn.ran_enroll = True
            return res
        said = []
        with mock.patch.object(cw.remote_install, "install", **({"side_effect": remote} if callable(remote)
                                                                else {"return_value": remote})) as inst, \
                mock.patch.object(cl, "port_open", **({"side_effect": lambda *a, **k: port22(conn)} if callable(port22)
                                                       else {"return_value": port22})), \
                mock.patch.object(cw.ansible_gate, "run_one", side_effect=run_one) as gate_, \
                mock.patch.object(cl, "token", return_value={"code": "K", "commands": {"windows": "powershell -Command \"katil GIZLI\""}}), \
                mock.patch.object(cl, "server_addr", return_value="192.0.2.1"), mock.patch.object(cw.ssh_trust, "sync"), \
                mock.patch.object(cw.activity, "record"), mock.patch.object(cw.time, "sleep"), \
                mock.patch.object(cl.platforms, "disabled_extensions", return_value=frozenset()), \
                mock.patch.dict(cl.FAMILIES, {"windows": [("windows", {"install": cw.install, "update": cw.update})]}):
            res = cl.install(conn, {"device_id": 7, "name": "danpc"}, params, said.append)
        return res, inst, gate_, said, conn

    def test_windows_account_channels_come_first(self):
        """Vaka 2026-12-25: SSH 22 güvenlik duvarında kapalıyken kurulum SSH ile deneniyordu (Operation timed out)."""
        res, inst, gate, said, _ = self._run()
        self.assertEqual(res["status"], "ok")
        self.assertEqual(inst.call_args.args[1:5], (7, "192.0.2.30", [("Administrator", "w1"), ("bakim", "p2")], "auto"))
        # SSH'ye yalnız kurulumdan sonra, anahtarla girilir (giriş doğrulaması; kullanıcı bildirimi 2026-12-26).
        self.assertEqual([c.args[2] for c in gate.call_args_list], [cl.ssh_trust.NO_PASSWORD])
        self.assertIn("İstemci kuruldu; bilgisayar artık Ankamon'dan yönetilebilir.", said)

    def test_refused_key_login_fails_the_install(self):
        """Vaka 2026-12-26: betik «bitti» deyip cihaz anahtarlı yazıldı, yönetim servisi Ankamon'un hesabını kabul etmiyordu."""
        def gate(device, user, password, command=None, **kw):
            return {"status": "unreachable", "rc": 255, "stdout": "", "stderr": "Permission denied (publickey).", "output": ""}
        res, _, _, said, conn = self._run(gate=gate)
        self.assertEqual(res["status"], "failed")
        self.assertIn("AllowUsers", said[-1])
        self.assertTrue(conn.refused.startswith(cl.LOGIN_REFUSED))

    def test_one_time_account_and_method(self):
        _, inst, _, _, _ = self._run(params={"account": "PC\\mudur", "new": "tek", "method": "winrm"})
        self.assertEqual(inst.call_args.args[3:5], ([("PC\\mudur", "tek")], "winrm"))

    def test_missing_account_is_reported(self):
        with mock.patch.object(cw.cl, "accounts", return_value=[]):
            res, inst, _, _, _ = self._run()
        self.assertEqual(res["status"], "failed")
        self.assertIn("parolası girilmiş bir Windows yönetici hesabı yok", res["output"])
        inst.assert_not_called()

    def test_ssh_only_when_every_channel_is_closed(self):
        closed = {"status": "failed", "rc": None, "output": "kapalı", "started": False, "closed": True}

        def gate(device, user, password, command=None, stdin=None, **kw):
            if command == "whoami /groups":
                return _ok("BUILTIN\\Administrators Alias S-1-5-32-544 Enabled group")
            return _ok("@basladi\n")
        res, _, gate_, _, _ = self._run(remote=closed, gate=gate)
        self.assertEqual(res["status"], "ok")
        start = gate_.call_args_list[1].kwargs
        self.assertNotIn("GIZLI", start["command"])
        script = base64.b64decode(start["stdin"]).decode("utf-8")
        self.assertIn("RegisterTaskDefinition", script)
        self.assertNotIn("New-ScheduledTask", script)   # Windows 7'de ScheduledTasks modülü yok
        self.assertIn("S-1-5-18", script)
        encoded = script.split("FromBase64String('")[1].split("'")[0]
        self.assertEqual(base64.b64decode(encoded).decode("utf-8"), "powershell -Command \"katil GIZLI\"")

    def test_no_ssh_fallback_when_closed_and_port22_shut(self):
        closed = {"status": "failed", "rc": None, "output": "kapalı", "started": False, "closed": True}
        res, _, gate, _, _ = self._run(remote=closed, port22=False)
        self.assertEqual(res["status"], "failed")
        gate.assert_not_called()

    def test_no_ssh_fallback_after_script_started(self):
        ran = {"status": "failed", "rc": 1, "output": "", "started": True}
        res, _, gate, said, conn = self._run(remote=ran, keyed_after=False)
        self.assertEqual(res["status"], "failed")
        gate.assert_not_called()
        self.assertIn("İstemci kurulamadı: betik çalıştı ama bilgisayar Ankamon'a eklenmedi.", said)
        self.assertTrue(any("auto_enroll_note" in sql for sql, _ in conn.writes))

    CLOSED = {"status": "failed", "rc": None, "output": "kapalı", "started": False, "closed": True}

    @staticmethod
    def _admin_gate(device, user, password, command=None, stdin=None, **kw):
        if command == "whoami /groups":
            return _ok("BUILTIN\\Administrators Alias S-1-5-32-544 Enabled group")
        return _ok("@basladi\n")

    def test_token_stays_valid_until_registration(self):
        """2026-12-25'te bulundu: SSH yolunda katılım kodu betik başlar başlamaz iptal ediliyordu; betik arka planda çalışıp kodu
        en sonda (Ankamon'a kaydolurken) kullandığından kayıt reddedilirdi. Kod bekleme bitince iptal edilir."""
        events = []
        with mock.patch.object(cl, "revoke", side_effect=lambda conn, code: events.append("iptal")), \
                mock.patch.object(cl, "keyed_at", side_effect=lambda *a: events.append("kayıt denetimi") or True):
            res, _, _, _, _ = self._run(remote=self.CLOSED, gate=self._admin_gate)
        self.assertEqual(res["status"], "ok")
        self.assertEqual(events, ["kayıt denetimi", "iptal"])

    def _clock(self):
        """Sahte saat: her okunuşta 1 sn ilerler (_run time.sleep'i boşa çıkarır)."""
        now = [1000.0]

        def tick():
            now[0] += 1
            return now[0]
        return now, mock.patch.object(cw.time, "monotonic", side_effect=tick)

    def test_gives_up_when_port22_goes_dark_and_device_never_reports(self):
        """Vaka danpc 2026-12-24: betik başladıktan sonra 22 karardı, bilgisayar hiç bildirilmedi; iş 25 dakika sessiz bekledi."""
        now, clock = self._clock()
        with clock:
            res, _, _, said, conn = self._run(remote=self.CLOSED, gate=self._admin_gate, keyed_after=False,
                                              port22=lambda conn: not conn.ran_enroll)
        self.assertEqual(res["status"], "failed")
        self.assertTrue(any("5 dakikadır ulaşılamıyor" in x and "yarım kalmış olabilir" in x for x in said), said)
        self.assertTrue(any(x.endswith("yönetim servisi (22) şu an yanıt vermiyor") for x in said))
        self.assertLess(now[0] - 1000.0, cw.DARK + 2 * cw.POLL)          # 25 dakika beklenmedi
        self.assertTrue(any("device_enroll_tokens" in sql for sql, _ in conn.writes))   # kod yine de iptal edildi

    def test_keeps_waiting_when_device_reported(self):
        now, clock = self._clock()
        with clock, mock.patch.object(cl, "reported_at", return_value=True):
            res, _, _, said, _ = self._run(remote=self.CLOSED, gate=self._admin_gate, keyed_after=False,
                                           port22=lambda conn: not conn.ran_enroll)
        self.assertEqual(res["status"], "failed")
        self.assertFalse(any("yarım kalmış" in x for x in said))
        self.assertTrue(any("dakikada tamamlanmadı" in x for x in said))
        self.assertGreaterEqual(now[0] - 1000.0, cw.TIMEOUT)

    def test_unreachable_after_start_is_the_reported_cause(self):
        """Kanal yolunda bilgisayara ulaşılamayınca yazılan neden, genel «betik çalıştı ama eklenmedi» satırıyla örtülmez."""
        lost = {"status": "failed", "rc": 1, "output": "", "started": True}

        def install(conn, device_id, ip, accounts, method, log, **kw):
            log("Betik başladıktan sonra bilgisayara 5 dakikadır ulaşılamıyor (kapandı ya da ağdan düştü): " + cw.remote_install.LOST + ".")
            return lost
        res, _, _, said, _ = self._run(remote=install, keyed_after=False)
        self.assertEqual(res["status"], "failed")
        self.assertTrue(said[-1].endswith(cw.remote_install.LOST + "."), said)
        self.assertFalse(any("betik çalıştı ama" in x for x in said))

    def test_account_without_admin_rights_over_ssh(self):
        closed = {"status": "failed", "rc": None, "output": "kapalı", "started": False, "closed": True}
        res, _, gate, said, _ = self._run(remote=closed, gate=lambda *a, command=None, **k: _ok("BUILTIN\\Users S-1-5-32-545"))
        self.assertEqual(res["status"], "failed")
        self.assertTrue(any("yönetici yetkisi yok" in x for x in said))
        self.assertEqual(gate.call_count, 1)


@unittest.skipIf(cw is None, "Windows eklentisi yok")
class UpdateTest(unittest.TestCase):
    def test_key_login_and_version_raise(self):
        conn = FakeConn({"admin_accounts": ACCOUNTS}, {**WIN, "auth": "key", "katilim_mark": {"version": 1}})

        def gate(device, user, password, command=None, **kw):
            return _ok("S-1-5-32-544") if command == "whoami /groups" else _ok("@basladi\n")
        with mock.patch.object(cw.ansible_gate, "run_one", side_effect=gate) as g, \
                mock.patch.object(cw, "installed_version", return_value=2), \
                mock.patch.object(cl, "latest_enroll_version", return_value=2), \
                mock.patch.object(cl, "token", return_value={"code": "K", "commands": {"windows": "powershell -Command \"x\""}}), \
                mock.patch.object(cl, "server_addr", return_value="192.0.2.1"), mock.patch.object(cw.ssh_trust, "sync"), \
                mock.patch.object(cw.ssh_trust, "admin_access", return_value=("ankamon", None)), \
                mock.patch.object(cw.activity, "record"), mock.patch.object(cw.time, "sleep"), \
                mock.patch.object(cl.platforms, "disabled_extensions", return_value=frozenset()), \
                mock.patch.dict(cl.FAMILIES, {"windows": [("windows", {"install": cw.install, "update": cw.update})]}):
            res = cl.update(conn, {"device_id": 7, "name": "danpc"})
        self.assertEqual(res["status"], "ok")
        self.assertIn("sürüm 2 ile yeniden kuruldu", res["output"])
        self.assertTrue(all(c.kwargs.get("extra_env") == {} for c in g.call_args_list))   # anahtarla: parola denenmez


if __name__ == "__main__":
    unittest.main()
