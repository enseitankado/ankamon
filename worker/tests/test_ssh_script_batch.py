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

"""Arka plan görevlerinin cihaz bağlantısı SSH güveni süzgecinden geçer (kullanıcı isteği 2026-12-09): executor/ssh_script_batch
her cihaza ``sshpass -e ssh … user@ip`` ile bağlanır; görevler yalnız onaylı cihaz seçer. Eski Ansible sarmalayıcısı parolayı
ssh_askpass ile verip süzgeci atlıyordu. python3 -m unittest discover -s worker/tests"""

import os
import stat
import sys
import tempfile
import threading
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon import ssh_trust  # noqa: E402
from ankamon.executor import ssh_script_batch  # noqa: E402
from ankamon.tasks import device_identity, server_name_hosts, session_end  # noqa: E402

# Süzgeç yerine geçen sahte sshpass: çağrıyı kaydeder; 192.0.2.2 onaysız (süzgecin reddi, 255), ötekilerde «uzak» komutu
# (son argüman, "bash -c <betik>") yerelde çalıştırır.
FAKE_SSHPASS = """#!/bin/sh
n=$# i=0 line=""
for a; do i=$((i + 1)); [ "$i" -lt "$n" ] && line="$line $a"; last=$a; done
printf '%s\\n' "${line# }" >> "${0%/*}/calls.log"
[ -n "$SSHPASS" ] || { echo "SSHPASS yok" >&2; exit 2; }
case "$*" in
    *@192.0.2.2\\ bash*) echo "Ankamon: cihaz onaylanmamış (Sistem ▸ Ayarlar ▸ SSH güveni); bağlanılmadı." >&2; exit 255 ;;
esac
eval "$last"
"""


class BatchRunTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        path = os.path.join(self.tmp.name, "sshpass")
        with open(path, "w", encoding="utf-8") as f:
            f.write(FAKE_SSHPASS)
        os.chmod(path, os.stat(path).st_mode | stat.S_IEXEC)
        self.log = os.path.join(self.tmp.name, "calls.log")
        self.env = mock.patch.dict(os.environ, {"PATH": self.tmp.name + os.pathsep + os.environ.get("PATH", "")})
        self.env.start()

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def calls(self):
        with open(self.log, encoding="utf-8") as f:
            return f.read().splitlines()

    def test_every_host_goes_through_sshpass_with_user_at_ip(self):
        hosts = [{"id": 1, "ip": "192.0.2.1"}, {"id": 2, "ip": "192.0.2.2"}, {"id": 3, "ip": "192.0.2.3"}]
        seen = []
        lock = threading.Lock()

        def on_result(device_id, result):
            with lock:
                seen.append(device_id)

        body = 'echo "merhaba $AD"\n[ "$AD" = "dunya" ] || exit 4\n'
        res = ssh_script_batch.run(hosts, "root", "gizli", body=body, env={"AD": "dunya"}, timeout=20, on_result=on_result)
        self.assertEqual(sorted(seen), [1, 2, 3])
        self.assertEqual(res[1], {"status": "ok", "rc": 0, "output": "merhaba dunya"})
        self.assertEqual(res[2]["status"], "unreachable")
        self.assertEqual(res[2]["rc"], 255)
        self.assertIn("onaylanmamış", res[2]["output"])
        calls = self.calls()
        self.assertEqual(len(calls), 3)
        for call in calls:
            self.assertTrue(call.startswith("-e ssh "), call)
        self.assertTrue(any(c.endswith(" root@192.0.2.3") for c in calls), calls)
        # Parola komut satırına yazılmaz (SSHPASS ortamıyla gider).
        self.assertFalse(any("gizli" in c for c in calls))

    def test_remote_command_is_bash_with_exports(self):
        cmd = ssh_script_batch.remote_command("echo $A", {"A": "x y"})
        self.assertTrue(cmd.startswith("bash -c "), cmd)
        self.assertIn("export A=", cmd)

    def test_script_exit_code_is_failed_not_unreachable(self):
        res = ssh_script_batch.run([{"id": 7, "ip": "192.0.2.7"}], "root", "p", body="echo yarim\nexit 3\n", timeout=20)
        self.assertEqual(res[7], {"status": "failed", "rc": 3, "output": "yarim"})

    def test_missing_ip_and_empty_hosts(self):
        self.assertEqual(ssh_script_batch.run([], "root", "p", body="true"), {})
        res = ssh_script_batch.run([{"id": 9, "ip": None}], "root", "p", body="true", timeout=5)
        self.assertEqual(res[9]["status"], "unreachable")
        self.assertFalse(os.path.exists(self.log))

    def test_timeout(self):
        res = ssh_script_batch.run([{"id": 5, "ip": "192.0.2.5"}], "root", "p", body="sleep 5\n", timeout=1)
        self.assertEqual(res[5]["status"], "failed")
        self.assertIn("zaman aşımı", res[5]["output"])


class _Result:
    def __init__(self, rows):
        self.rows = rows

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return self.rows


class QueryConn:
    """Her sorgu kaydedilir, hiç satır dönmez (görev cihaz bulamayınca çıkar)."""

    def __init__(self):
        self.queries = []

    def execute(self, sql, params=None):
        self.queries.append(sql)
        return _Result([])


class ApprovedOnlyTest(unittest.TestCase):
    def assert_selects_approved(self, conn, alias):
        approved = ssh_trust.approved_sql(alias)
        self.assertTrue(any(approved in q for q in conn.queries), conn.queries)

    def test_approved_sql(self):
        sql = ssh_trust.approved_sql("d")
        self.assertIn("t.device_id = d.id", sql)
        self.assertIn("t.auth <> 'none'", sql)
        self.assertIn("cardinality(t.host_keys) > 0", sql)
        self.assertIn("cardinality(t.pending_host_keys) = 0", sql)

    def test_device_identity(self):
        conn = QueryConn()
        device_identity.run(conn)
        self.assert_selects_approved(conn, "b")

    def test_session_end(self):
        conn = QueryConn()
        session_end._check_offline(conn)
        self.assert_selects_approved(conn, "b")

    def test_server_name_hosts(self):
        conn = QueryConn()
        with mock.patch.object(server_name_hosts, "server_name", return_value="ankamon"):
            server_name_hosts.run(conn)
        self.assert_selects_approved(conn, "d")

    def test_no_task_imports_ansible(self):
        import ankamon.executor as executor_pkg
        self.assertFalse(os.path.exists(os.path.join(os.path.dirname(executor_pkg.__file__), "ansible.py")))


if __name__ == "__main__":
    unittest.main()
