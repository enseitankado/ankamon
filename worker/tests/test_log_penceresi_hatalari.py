# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Log penceresinde sık yinelenen hataların kök nedenleri (2026-12-30 incelemesi): hız testi kilidi ve uyanınca boş ölçüm, ağ
yoklamalarının uyku/dolu kuyruk/yanıtsız cihaz durumları, kapanan cihaza hosts kaydı, sınırda gidip gelen boş disk alanı."""

import collections
import os
import pathlib
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
for name in ("psycopg", "psycopg.rows", "psycopg.types", "psycopg.types.json"):
    try:
        __import__(name)
    except ImportError:   # bu denetimler veritabanına bağlanmaz
        sys.modules[name] = mock.MagicMock()

with mock.patch.dict("os.environ", {"PG_PASSWORD": "x"}):
    from ankamon import speedtest, speedtest_history
    from ankamon.logwatch import health
    from ankamon.netscan import probe
    from ankamon.tasks import server_name_hosts


class SpeedtestLockTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.lock = os.path.join(self.tmp.name, "kilit")
        p = mock.patch.object(speedtest_history, "LOCK", self.lock)
        p.start()
        self.addCleanup(p.stop)

    def test_new_lock_is_writable_by_php(self):
        old = os.umask(0o022)
        self.addCleanup(os.umask, old)
        speedtest_history._open_lock().close()
        self.assertEqual(stat.S_IMODE(os.stat(self.lock).st_mode), 0o666)

    def test_existing_lock_is_opened_without_create(self):
        """O_CREAT yapışkan dizinde başkasının dosyasında root'a da reddedilir (fs.protected_regular)."""
        pathlib.Path(self.lock).touch()
        flags = []
        real = os.open
        with mock.patch.object(os, "open", lambda path, fl, *a: (flags.append(fl), real(path, fl, *a))[1]):
            speedtest_history._open_lock().close()
        self.assertEqual([f & os.O_CREAT for f in flags], [0])


class SpeedtestLinkTest(unittest.TestCase):
    def wait(self, carriers):
        clock = [0.0]
        carriers = iter(carriers)
        said = []
        with mock.patch.multiple(speedtest, interfaces=lambda: ["eth0"], ipv4_of=lambda n: "192.0.2.1",
                                 link_info=lambda n: {"carrier": next(carriers, False)}), \
                mock.patch.object(speedtest_history.time, "monotonic", lambda: clock[0]), \
                mock.patch.object(speedtest_history.time, "sleep", lambda s: clock.__setitem__(0, clock[0] + s)):
            speedtest_history._wait_link(lambda kind, text: said.append(text))
        return clock[0], said

    def test_link_present_no_wait(self):
        self.assertEqual(self.wait([True]), (0.0, []))

    def test_waits_until_link_returns(self):
        waited, said = self.wait([False, False, True])
        self.assertEqual((waited, len(said)), (6.0, 1))

    def test_gives_up(self):
        waited, _said = self.wait([])
        self.assertAlmostEqual(waited, speedtest_history.LINK_WAIT, delta=3)

    def test_reason_is_named(self):
        self.assertEqual(speedtest_history._why_empty([{"name": "eth0", "error": "Bağlantı yok"}, {"name": "eth1", "error": None}]),
                         "eth0: Bağlantı yok")


class ProbeTest(unittest.TestCase):
    def test_device_without_netbios_is_silent(self):
        done = subprocess.CompletedProcess([], 1, "name_query failed", "")
        with mock.patch.object(probe.subprocess, "run", return_value=done), self.assertNoLogs(probe.log, "WARNING"):
            self.assertEqual(probe.netbios_name("192.0.2.5"), "")

    def test_other_exit_codes_still_warn(self):
        done = subprocess.CompletedProcess([], 1, "", "bozuk")
        with mock.patch.object(probe.subprocess, "run", return_value=done), self.assertLogs(probe.log, "WARNING"):
            self.assertEqual(probe._run(["nmap"], 5), "")

    def timeout(self, elapsed):
        with mock.patch.object(probe.time, "monotonic", lambda: 1000.0 + elapsed), self.assertLogs(probe.log, "INFO") as got:
            probe.log_timeout("arp-scan 192.0.2.0/24", 60, 1000.0)
        return got.records[0].levelname

    def test_real_timeout_warns_but_suspend_does_not(self):
        self.assertEqual(self.timeout(61), "WARNING")
        self.assertEqual(self.timeout(3600), "INFO")

    def fake_arp_scan(self, *runs):
        """Her çağrıda sıradaki (çıktı, hata, çıkış kodu) ile gerçek bir süreç açar."""
        runs = iter(runs)
        commands = []
        real = subprocess.Popen

        def popen(cmd, **kw):
            commands.append(cmd)
            out, err, code = next(runs)
            return real(["sh", "-c", 'printf "%s" "$1"; printf "%s" "$2" >&2; exit "$3"', "sh", out, err, str(code)], **kw)
        return mock.patch.object(probe.subprocess, "Popen", popen), commands

    def test_full_send_queue_repeats_slowly_and_merges(self):
        full = "ERROR: failed to send packet: Resource temporarily unavailable"
        patch, commands = self.fake_arp_scan(("192.0.2.1\t00:00:5e:00:53:01\n", full, 1), ("192.0.2.2\t00:00:5e:00:53:02\n", "", 0))
        with patch, self.assertNoLogs(probe.log, "WARNING"):
            found = probe.arp_sweep("eth0", "192.0.2.0/24")
        self.assertEqual(found, {"00:00:5e:00:53:01": "192.0.2.1", "00:00:5e:00:53:02": "192.0.2.2"})
        self.assertEqual([probe._SLOW in c for c in commands], [False, True])

    def test_full_send_queue_twice_warns_once(self):
        full = "ERROR: failed to send packet: Resource temporarily unavailable"
        patch, commands = self.fake_arp_scan(("", full, 1), ("", full, 1))
        with patch, self.assertLogs(probe.log, "WARNING") as got:
            probe.arp_sweep("eth0", "192.0.2.0/24")
        self.assertEqual((len(got.records), len(commands)), (1, 2))


class HostsRecordTest(unittest.TestCase):
    def test_gone_device_is_not_a_fault(self):
        for text in ("ssh: connect to host 192.0.2.5 port 22: Operation timed out", "ssh: connect to host 192.0.2.5 port 22: Host is unreachable",
                     "ssh: connect to host 192.0.2.5 port 22: Connection refused", "Failed to connect to the host via ssh:", ""):
            self.assertTrue(server_name_hosts._gone("unreachable", text), text)
        self.assertTrue(server_name_hosts._gone("timeout", "İşlem zaman aşımına uğradı."))

    def test_rejected_login_and_script_error_stay(self):
        for status, text in (("unreachable", "root@192.0.2.5: Permission denied (publickey,password)."),
                             ("unreachable", "Ankamon: cihaz onaylanmamış (Sistem ▸ Ayarlar ▸ Cihaz güveni); bağlanılmadı."),
                             ("failed", "sh: connection refused")):
            self.assertFalse(server_name_hosts._gone(status, text), text)


class DiskHysteresisTest(unittest.TestCase):
    Usage = collections.namedtuple("Usage", "total used free")

    def levels(self, *free_gb):
        watch, out = health.Health(), []
        for gb in free_gb:
            with mock.patch.object(health.shutil, "disk_usage", return_value=self.Usage(100 * 1024 ** 3, 0, int(gb * 1024 ** 3))):
                watch._disk(out)
        return [level for level, _message, _detail in out]

    def test_hovering_at_the_limit_warns_once(self):
        self.assertEqual(self.levels(9.9, 10.4, 9.8, 11, 9.7), ["warn"])

    def test_clears_when_really_free_and_escalates(self):
        self.assertEqual(self.levels(9.9, 14, 9.9), ["warn", "info", "warn"])
        self.assertEqual(self.levels(9.9, 2.5), ["warn", "error"])


if __name__ == "__main__":
    unittest.main()
