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

"""Ansible altyapısı (executor/ansible_gate; kullanıcı isteği 2026-12-09): kapı ayarları, !unsafe komut, sonuç eşleme ve
gerçek ansible-playbook ile uçtan uca (sahte ssh: komut yerelde çalışır). ansible-playbook yoksa uçtan uca sınamalar atlanır.
python3 -m unittest discover -s worker/tests"""

import os
import shlex
import shutil
import stat
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon import ssh_trust  # noqa: E402
from ankamon.executor import ansible_gate  # noqa: E402
from ankamon.tasks import device_identity, server_name_hosts, session_end  # noqa: E402

# Ansible'ın ssh_executable'ı yerine: çağrıyı kaydeder, ortamdaki SSHPASS'ı yazar; 192.0.2.2 süzgeç reddi (255);
# ötekilerde son argümanı (uzak komut) yerelde sh ile çalıştırır.
FAKE_SSH = """#!/bin/sh
d=${0%/*}
n=$# i=0 line=""
for a; do i=$((i + 1)); [ "$i" -lt "$n" ] && line="$line $a"; last=$a; done
printf '%s|SSHPASS=%s\\n' "${line# }" "${SSHPASS:-}" >> "$d/calls.log"
case " $line " in
    *" 192.0.2.2 "*) echo "Ankamon: cihaz onaylanmamış (Sistem ▸ Ayarlar ▸ Cihaz güveni); bağlanılmadı." >&2; exit 255 ;;
esac
if [ "${ANKAMON_ANSIBLE_NO_STDIN:-}" = 1 ]; then exec sh -c "$last" < /dev/null; fi
exec sh -c "$last"
"""


class UnitTest(unittest.TestCase):
    def test_gate_env_never_hands_password_to_ansible(self):
        env = ansible_gate._env("gizli", {"ANKAMON_SSH_PROBE": "1", "BASKA": "x"}, 5, "/tmp/w")
        self.assertEqual(env["ANSIBLE_SSH_EXECUTABLE"], ansible_gate.SSH_WRAPPER)
        self.assertEqual(env["ANSIBLE_SSH_PASSWORD_MECHANISM"], "disable")
        self.assertEqual(env["ANSIBLE_SSH_USETTY"], "False")
        self.assertEqual(env["ANSIBLE_SSH_TRANSFER_METHOD"], "piped")
        self.assertEqual(env["SSHPASS"], "gizli")
        self.assertEqual(env["ANKAMON_SSH_PROBE"], "1")
        self.assertNotIn("BASKA", env)
        self.assertNotIn("SSHPASS", ansible_gate._env("", None, 1, "/tmp/w"))

    def test_inventory_marks_commands_unsafe(self):
        inv = ansible_gate._inventory([{"id": 7, "ip": "192.0.2.7", "command": "echo ${#a[@]} {{ x }}"}], "root",
                                      "genel {% y %}", 8)
        self.assertIn('ankamon_cmd: !unsafe "genel {% y %}"', inv)
        self.assertIn('ankamon_cmd: !unsafe "echo ${#a[@]} {{ x }}"', inv)
        self.assertIn("    d7:", inv)
        self.assertIn("ansible_ssh_timeout: 8", inv)

    def test_to_result(self):
        ok = ansible_gate.to_result({"status": "ok", "rc": 0, "stdout": "a\n", "stderr": "", "msg": ""})
        self.assertEqual((ok["status"], ok["rc"], ok["stdout"], ok["output"]), ("ok", 0, "a\n", "a"))
        bad = ansible_gate.to_result({"status": "failed", "rc": 5, "stdout": "", "stderr": "x", "msg": ""})
        self.assertEqual((bad["status"], bad["rc"]), ("failed", 5))
        un = ansible_gate.to_result({"status": "unreachable", "msg": "Task failed: Failed to connect to the host via ssh: "
                                                                     "Ankamon: cihaz onaylanmamış"})
        self.assertEqual((un["status"], un["rc"], un["output"]), ("unreachable", 255, "Ankamon: cihaz onaylanmamış"))
        to = ansible_gate.to_result({"status": "failed", "rc": None, "msg": "Task failed: Timed out after 3 second(s)."})
        self.assertEqual((to["status"], to["rc"]), ("timeout", None))
        self.assertIn("zaman aşımı", to["output"])
        bare = ansible_gate.to_result({"status": "failed", "rc": 3, "stdout": "", "stderr": "", "msg": "non-zero return code"})
        self.assertEqual((bare["status"], bare["rc"], bare["output"]), ("failed", 3, ""))

    def test_powershell2_bom_is_dropped(self):
        """Windows 7 (PowerShell 2.0) çıktının başına BOM koyar: ilk satır («OS_NAME=…», «S») tanınmıyordu (2026-12-24)."""
        self.assertEqual(ansible_gate.to_result({"status": "ok", "rc": 0, "stdout": "\ufeffS\nName=ali\n"})["stdout"], "S\nName=ali\n")

    def test_stdin_playbook(self):
        play = ansible_gate._playbook(30, stdin=True)
        self.assertIn("ankamon_stdin_raw:", play)
        self.assertIn('cmd: "{{ ankamon_cmd }}"', play)
        self.assertIn('stdin: "{{ ankamon_stdin }}"', play)
        self.assertIn("ansible.builtin.raw", ansible_gate._playbook(30))
        inv = ansible_gate._inventory([{"id": 1, "ip": "192.0.2.1"}], "root", "python3 -B -", 8, stdin="print(1)")
        self.assertIn('ankamon_stdin: "print(1)"', inv)
        env = ansible_gate._env("", None, 1, "/tmp/w")
        self.assertEqual(env["ANSIBLE_NO_TARGET_SYSLOG"], "True")

    def test_missing_ip_and_command(self):
        res = ansible_gate.run([{"id": 1, "ip": None}, {"id": 2, "ip": "192.0.2.9"}], "root", "p")
        self.assertEqual(res[1]["status"], "unreachable")
        self.assertEqual(res[2]["output"], "Komut verilmedi.")

    def test_yaml_str_never_changes_type(self):
        # ansible-core 2.19+ !unsafe skaleri tırnağına bakmadan çözümlüyor: yalnız Jinja ayracı içeren değer işaretlenir.
        self.assertEqual(ansible_gate._yaml_str("true"), '"true"')
        self.assertEqual(ansible_gate._yaml_str("0755\n"), '"0755\\n"')
        self.assertEqual(ansible_gate._yaml_str("a {# b"), '!unsafe "a {# b"')

    def test_nocapture_passes_to_filter(self):
        env = ansible_gate._env("p", {"ANKAMON_SSH_NOCAPTURE": "1"}, 1, "/tmp/w")
        self.assertEqual(env["ANKAMON_SSH_NOCAPTURE"], "1")

    def test_raw_mode_closes_stdin_module_mode_keeps_it(self):
        self.assertEqual(ansible_gate._env("p", None, 1, "/tmp/w", True)["ANKAMON_ANSIBLE_NO_STDIN"], "1")
        self.assertNotIn("ANKAMON_ANSIBLE_NO_STDIN", ansible_gate._env("p", None, 1, "/tmp/w", False))

    def test_module_tasks_playbook(self):
        play = ansible_gate._playbook(30, tasks=[
            {"module": "ansible.builtin.copy", "args": {"src": "/data/x {{ y }}", "dest": "/opt/x", "mode": "0755"}},
            {"module": "ansible.builtin.raw", "args": "echo {{ z }}"}])
        self.assertIn("    - name: ankamon-0\n      ansible.builtin.copy:\n", play)
        self.assertIn('        src: !unsafe "/data/x {{ y }}"\n', play)
        self.assertIn('      ansible.builtin.raw: !unsafe "echo {{ z }}"\n', play)
        self.assertEqual(play.count("      timeout: 30\n"), 2)
        for bad in ({"module": "copy\n  evil: 1", "args": {}}, {"module": "ansible.builtin.copy", "args": {"src\nx": "a"}}):
            with self.assertRaises(ValueError):
                ansible_gate._playbook(30, tasks=[bad])

    def test_bash_command(self):
        cmd = ansible_gate.bash_command("echo $A", {"A": "x y"})
        self.assertTrue(cmd.startswith("bash -c "))
        self.assertIn("export A=", cmd)


@unittest.skipUnless(shutil.which("ansible-playbook"), "ansible-playbook kurulu değil")
class EndToEndTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        wrapper = os.path.join(self.tmp.name, "fake-ssh")
        with open(wrapper, "w", encoding="utf-8") as f:
            f.write(FAKE_SSH)
        os.chmod(wrapper, os.stat(wrapper).st_mode | stat.S_IEXEC)
        self.log = os.path.join(self.tmp.name, "calls.log")
        self.patch = mock.patch.object(ansible_gate, "SSH_WRAPPER", wrapper)
        self.patch.start()

    def tearDown(self):
        self.patch.stop()
        self.tmp.cleanup()

    def calls(self):
        with open(self.log, encoding="utf-8") as f:
            return f.read().splitlines()

    def test_batch_through_wrapper(self):
        seen = []
        hosts = [{"id": 1, "ip": "192.0.2.1"}, {"id": 2, "ip": "192.0.2.2"},
                 {"id": 3, "ip": "192.0.2.3", "command": "echo ozel; exit 4"}]
        body = 'a=(x y z)\necho "n=${#a[@]} {{ j }} AD=$AD"\n'
        res = ansible_gate.run(hosts, "root", "gizli", body=body, env={"AD": "x y"}, timeout=30,
                               on_result=lambda i, r: seen.append(i))
        self.assertEqual(sorted(seen), [1, 2, 3])
        self.assertEqual(res[1]["status"], "ok")
        self.assertEqual(res[1]["stdout"].strip(), "n=3 {{ j }} AD=x y")
        self.assertEqual(res[2]["status"], "unreachable")
        self.assertIn("onaylanmamış", res[2]["output"])
        self.assertEqual((res[3]["status"], res[3]["rc"], res[3]["stdout"].strip()), ("failed", 4, "ozel"))
        calls = self.calls()
        self.assertEqual(len(calls), 3, calls)
        for call in calls:
            self.assertTrue(call.endswith("|SSHPASS=gizli"), call)   # parola yalnız ortamla, argv'de değil
            self.assertNotIn("gizli|", call.split("|SSHPASS=")[0])
            self.assertNotIn("-tt", call.split())
            self.assertIn("ControlMaster=no", call)

    def test_stdin_mode_without_argv_secret(self):
        res = ansible_gate.run_one({"id": 6, "ip": "192.0.2.6"}, "root", "", command="wc -c; cat >/dev/null",
                                   stdin="gizli-deger\n", timeout=30)
        self.assertEqual(res["status"], "ok", res)
        self.assertEqual(res["stdout"].strip(), "12")
        self.assertFalse(any("gizli-deger" in c for c in self.calls()))

    def test_concurrent_run_one_calls_share_one_ansible_run(self):
        counter = os.path.join(self.tmp.name, "playbook.count")
        playbook = os.path.join(self.tmp.name, "fake-playbook")
        with open(playbook, "w", encoding="utf-8") as f:
            f.write("#!/bin/sh\necho x >> " + counter + "\nexec ansible-playbook \"$@\"\n")
        os.chmod(playbook, 0o755)
        import threading
        results = {}

        def call(i, ip, stdin=None):
            results[i] = ansible_gate.run_one({"id": 9, "ip": ip}, "root", "p", command=f"echo c{i}; cat", timeout=30,
                                              stdin=stdin)

        with mock.patch.object(ansible_gate, "PLAYBOOK_BIN", playbook):
            # Aynı cihaza iki farklı komut da aynı çalıştırmada (envanter adları çağrıya göre).
            threads = [threading.Thread(target=call, args=(i, "192.0.2.1" if i < 2 else f"192.0.2.{10 + i}"))
                       for i in range(5)]
            threads.append(threading.Thread(target=call, args=(5, "192.0.2.30", "girdi-5\n")))
            for t in threads:
                t.start()
            for t in threads:
                t.join()
        for i in range(5):
            self.assertEqual((results[i]["status"], results[i]["stdout"].strip()), ("ok", f"c{i}"), results[i])
        self.assertEqual(results[5]["stdout"].split(), ["c5", "girdi-5"])
        with open(counter, encoding="utf-8") as f:
            runs = len(f.read().split())
        self.assertEqual(runs, 2)   # stdin'siz 5 çağrı tek çalıştırma + stdin'li çağrı ayrı çalıştırma

    def test_module_tasks_copy_skip_unchanged_and_report_failing_task(self):
        # Sahte ssh komutu konteynerde yerel çalıştırır: copy modülü (Python, pipelining, piped aktarım) uçtan uca.
        src = os.path.join(self.tmp.name, "arac.py")
        with open(src, "w", encoding="utf-8") as f:
            f.write("print('arac')\n")
        dest = os.path.join(self.tmp.name, "hedef", "arac.py")
        os.makedirs(os.path.dirname(dest))
        tasks = [{"module": "ansible.builtin.copy", "args": {"src": src, "dest": dest, "mode": "0755"}},
                 {"module": "ansible.builtin.copy", "args": {"src": src, "dest": dest + ".2", "mode": "0644"}}]
        first = ansible_gate.run_one({"ip": "192.0.2.40"}, "root", "p", tasks=tasks, timeout=60)
        self.assertEqual((first["status"], first["changed"]), ("ok", True), first)
        with open(dest, encoding="utf-8") as f:
            self.assertEqual(f.read(), "print('arac')\n")
        self.assertEqual(os.stat(dest).st_mode & 0o777, 0o755)
        again = ansible_gate.run_one({"ip": "192.0.2.40"}, "root", "p", tasks=tasks, timeout=60)
        self.assertEqual((again["status"], again["changed"]), ("ok", False), again)
        broken = ansible_gate.run_one({"ip": "192.0.2.40"}, "root", "p", timeout=60, tasks=[
            {"module": "ansible.builtin.copy", "args": {"src": src + ".yok", "dest": dest}},
            {"module": "ansible.builtin.raw", "args": "echo calismamali"}])
        self.assertEqual(broken["status"], "failed")
        self.assertNotIn("calismamali", broken["stdout"])
        self.assertIn(".yok", broken["output"])
        unapproved = ansible_gate.run_one({"ip": "192.0.2.2"}, "root", "p", tasks=tasks, timeout=60)
        self.assertEqual(unapproved["status"], "unreachable")
        self.assertIn("onaylanmamış", unapproved["output"])

    def test_literal_looking_commands_and_stdin_arrive_verbatim(self):
        # Canlı sınamada bulundu (2026-12-09): "true" cihaza «True» olarak gidiyordu (anahtar sınaması hep başarısız).
        cmds = ["true", "0755", "yes", "null", "on", "1.5", "echo ${#a[@]} {{ x }}"]
        res = ansible_gate.run([{"id": i, "ip": "192.0.2.50", "command": "printf '%s' " + shlex.quote(c)}
                                for i, c in enumerate(cmds)], "root", "p", timeout=30)
        self.assertEqual([res[i]["stdout"] for i in range(len(cmds))], cmds)
        self.assertEqual(ansible_gate.run_one({"ip": "192.0.2.50"}, "root", "p", command="true")["rc"], 0)
        for secret in ("0123\n", "on\n", "null\n"):
            out = ansible_gate.run_one({"ip": "192.0.2.50"}, "root", "p", command="cat", stdin=secret)
            self.assertEqual(out["stdout"], secret)

    def test_timeout(self):
        res = ansible_gate.run_one({"id": 5, "ip": "192.0.2.5"}, "root", "", command="sleep 20", timeout=2)
        self.assertEqual(res["status"], "timeout")
        self.assertTrue(self.calls()[0].endswith("|SSHPASS="))   # parola yoksa ansible'a da verilmez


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

    def test_tasks_run_through_ansible_gate(self):
        for module in (device_identity, server_name_hosts, session_end):
            self.assertIs(getattr(module, "ansible_gate", None), ansible_gate, module.__name__)


if __name__ == "__main__":
    unittest.main()
