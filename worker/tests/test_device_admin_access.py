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

"""Cihaz yönetici hesabı (kullanıcı isteği 2026-12-09): Linux / Windows ayrı hesap, süzgeç dosyaları, tarama onayının parola
koşulu. python3 -m unittest discover -s worker/tests"""

import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon import ssh_trust  # noqa: E402
from ankamon.tasks import asset_ssh_check  # noqa: E402


class _Result:
    def __init__(self, rows):
        self.rows = rows

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return self.rows


class FakeConn:
    """settings anahtarları + sync satırları; çalıştırılan sorgular kaydedilir."""

    def __init__(self, settings=None, devices=None):
        self.settings = settings or {}
        self.devices = devices or []
        self.queries = []

    def execute(self, sql, params=None):
        self.queries.append(sql)
        if "FROM settings WHERE key = %s" in sql:
            key = params[0]
            return _Result([{"value": self.settings[key]}] if key in self.settings else [])
        if "SELECT DISTINCT ON (b.ip)" in sql:
            return _Result(self.devices)
        return _Result([])


def _row(ip, auth="password", windows=False, login_user="", root_password=None):
    return {"ip": ip, "auth": auth, "host_keys": ["ssh-ed25519 AAAA"], "root_password": root_password, "login_user": login_user,
            "device_id": 1, "own_login": False, "windows_password": auth == "password" and windows}


class AdminAccessTest(unittest.TestCase):
    def test_windows_default_user(self):
        self.assertEqual(ssh_trust.admin_access(FakeConn(), "windows"), ("Administrator", ""))

    def test_linux_and_other_families_use_ssh_access(self):
        conn = FakeConn({"ssh_access": {"user": "root", "password": "p1"}, "windows_admin_access": {"user": "Yonetici", "password": "w1"}})
        self.assertEqual(ssh_trust.admin_access(conn, None), ("root", "p1"))
        self.assertEqual(ssh_trust.admin_access(conn, "linux"), ("root", "p1"))
        self.assertEqual(ssh_trust.admin_access(conn, "windows"), ("Yonetici", "w1"))


class SyncFilesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self._old = ssh_trust.CRED_DIR
        ssh_trust.CRED_DIR = self.tmp.name

    def tearDown(self):
        ssh_trust.CRED_DIR = self._old
        self.tmp.cleanup()

    def _files(self):
        out = {}
        for name in os.listdir(self.tmp.name):
            with open(os.path.join(self.tmp.name, name), encoding="utf-8") as f:
                out[name] = f.read()
        return out

    def test_windows_password_device_gets_windows_account(self):
        conn = FakeConn({"windows_admin_access": {"user": "Administrator", "password": "w1"}},
                        [_row("192.0.2.10", windows=True), _row("192.0.2.11"), _row("192.0.2.12", auth="key", windows=True)])
        ssh_trust.sync(conn)
        files = self._files()
        self.assertEqual(files["192.0.2.10.user"], "Administrator")
        self.assertEqual(files["192.0.2.10"], "w1")
        # Linux parolalı cihaz: genel hesap çağırandan gelir, dosya yazılmaz.
        self.assertNotIn("192.0.2.11.user", files)
        self.assertNotIn("192.0.2.11", files)
        # Anahtarla bağlanılan Windows cihaz: katılım hesabı, Windows hesabı yazılmaz.
        self.assertNotIn("192.0.2.12.user", files)
        self.assertNotIn("192.0.2.12", files)

    def test_windows_password_missing_blocks_instead_of_linux_password(self):
        conn = FakeConn({"ssh_access": {"user": "root", "password": "p1"}}, [_row("192.0.2.20", windows=True)])
        ssh_trust.sync(conn)
        files = self._files()
        self.assertEqual(files["192.0.2.20"], ssh_trust.NO_PASSWORD)
        self.assertEqual(files["192.0.2.20.user"], "Administrator")

    def test_own_password_wins_on_windows(self):
        conn = FakeConn({"windows_admin_access": {"user": "Administrator", "password": "w1"}},
                        [_row("192.0.2.30", windows=True, root_password="ozel")])
        ssh_trust.sync(conn)
        self.assertEqual(self._files()["192.0.2.30"], "ozel")


class ScanApprovalTest(unittest.TestCase):
    def test_no_password_no_probe(self):
        conn = FakeConn()
        asset_ssh_check.run(conn)
        self.assertFalse(any("FROM net_devices d\n" in q and "ssh_checked_at" in q and "SELECT d.id" in q for q in conn.queries))
        # Türü uymayan bekleyen istekler yine de temizlenir.
        self.assertTrue(any(q.lstrip().startswith("DELETE FROM device_enroll_requests") for q in conn.queries))

    def test_password_defined_probes_with_type_filter(self):
        conn = FakeConn({"ssh_access": {"user": "root", "password": "p1"}})
        asset_ssh_check.run(conn)
        probe = [q for q in conn.queries if "SELECT d.id" in q]
        self.assertEqual(len(probe), 1)
        self.assertIn("device_scan_enroll_type_ok", probe[0])


if __name__ == "__main__":
    unittest.main()
