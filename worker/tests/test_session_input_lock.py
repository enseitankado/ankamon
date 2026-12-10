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

"""Ekran yönetimi (müdahale) sırasında oturuma bağlı fare + dokunmatik kilidi ve tahtadaki bilgi bandı (kullanıcı isteği
2026-12-10; executor/inputlock.py session_grab_command): uzak komut tek tırnaklı metin olarak doğru ayrışır, gömülü betikler
derlenir, kilit betiği stdin kapanınca ve sinyal kesilince kendiliğinden çıkar (root değilken hiçbir aygıt tutulmaz).
python3 -m unittest discover -s worker/tests"""

import base64
import os
import shlex
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.executor import inputlock  # noqa: E402

LOADER = "import base64,sys;exec(base64.b64decode(sys.argv[1]))"


def _parts():
    return shlex.split(inputlock.session_grab_command())


class SessionLockCommandTest(unittest.TestCase):
    def test_single_quoted_remote_command(self):
        # ssh argümanları boşlukla birleştirip uzak kabuğa verir: yükleyici TEK kabuk sözcüğü kalmalı.
        parts = _parts()
        self.assertEqual(parts[:4], ["exec", "python3", "-u", "-c"])
        self.assertEqual(parts[4], LOADER)
        self.assertEqual(len(parts), 8)   # yükleyici + kilit + bant + X düzeyi kilit
        self.assertLess(len(inputlock.session_grab_command()), 64 * 1024)

    def test_embedded_scripts_compile(self):
        parts = _parts()
        grab = base64.b64decode(parts[5]).decode()
        compile(grab, "grab", "exec")
        self.assertIn("QUIET = %d" % inputlock.SESSION_QUIET, grab)
        notice = base64.b64decode(parts[6]).decode()
        self.assertEqual(subprocess.run(["sh", "-n", "-c", notice]).returncode, 0)
        agent = base64.b64decode(notice.strip().split()[-1]).decode()
        compile(agent, "agent", "exec")
        self.assertIn(repr(inputlock._NOTICE_TEXT), agent)
        xlock = base64.b64decode(parts[7]).decode()
        self.assertEqual(subprocess.run(["sh", "-n", "-c", xlock]).returncode, 0)
        compile(base64.b64decode(xlock.strip().split()[-1]).decode(), "xlock", "exec")

    def test_tainted_driver_not_kernel_grabbed(self):
        # Dışarıdan eklenmiş (O) / tescilli (P) sürücülü aygıt çekirdek düzeyinde tutulmaz (sıfırlanınca kapatma çekirdek
        # hatası doğurabiliyor); X düzeyi ajan XTEST dışındaki bütün slave pointer aygıtlarını tutar.
        parts = _parts()
        grab = base64.b64decode(parts[5]).decode()
        self.assertIn("unsafe(os.path.basename(path))", grab)
        self.assertIn('set("OP")', grab)
        agent = base64.b64decode(base64.b64decode(parts[7]).decode().strip().split()[-1]).decode()
        self.assertIn("dev.use != xinput.SlavePointer", agent)
        self.assertIn("HierarchyChangedMask", agent)   # yeniden tanınan aygıt beklemeden tutulur
        self.assertIn('"XTEST" in name', agent)
        self.assertIn("os.read(0, 64)", agent)   # kilit betiği bitince (EOF) çıkar → X tutmaları bırakır

    def test_keyboard_never_grabbed(self):
        # Sınıflama yalnız fare/dokunmatik düğümü seçer: harf + Enter tuşları olan düğüm (klavye) asla tutulmaz.
        grab = base64.b64decode(_parts()[5]).decode()
        self.assertIn("has(key, KEY_A) and has(key, KEY_Z) and has(key, KEY_ENTER)", grab)

    def test_reenumerated_device_regrabbed(self):
        # Aygıt yeniden tanınıp aynı ad/numarayla dönerse eski tanıtıcı ölüdür: EVIOCGID (_IOR('E', 0x02, struct input_id))
        # ENODEV verir, tanıtıcı bırakılır ve AYNI turda yeniden tutulur (denetim tutma döngüsünden önce gelir).
        grab = base64.b64decode(_parts()[5]).decode()
        self.assertIn("EVIOCGID = 0x%08x" % ((2 << 30) | (8 << 16) | (ord("E") << 8) | 0x02), grab)
        loop = grab[grab.index("while not stop:"):]
        self.assertLess(loop.index("EVIOCGID, bytes(8)"), loop.index('glob.glob("/dev/input/event*")'))

    def test_beat_shorter_than_quiet(self):
        self.assertLess(inputlock.SESSION_BEAT * 2, inputlock.SESSION_QUIET)
        self.assertLessEqual(inputlock.SESSION_QUIET, 60)   # ağ koparsa en geç ~60 sn'de kalkar


class SessionLockLifetimeTest(unittest.TestCase):
    def _start(self, quiet, notice=None):
        script = inputlock._SESSION_GRAB.replace("__QUIET__", str(quiet))
        args = [sys.executable, "-u", "-c", LOADER, base64.b64encode(script.encode()).decode()]
        if notice is not None:
            args.append(base64.b64encode(notice.encode()).decode())
        p = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        self.addCleanup(lambda: p.poll() is None and p.kill())
        self.assertTrue(p.stdout.readline().startswith(b"GRAB "))
        return p

    def test_exits_on_eof(self):
        p = self._start(40)
        p.stdin.write(b".")
        p.stdin.flush()
        start = time.monotonic()
        p.stdin.close()
        self.assertEqual(p.wait(timeout=10), 0)
        self.assertLess(time.monotonic() - start, 5)

    def test_exits_when_beat_stops(self):
        p = self._start(2)
        start = time.monotonic()
        self.assertEqual(p.wait(timeout=15), 0)
        self.assertLess(time.monotonic() - start, 8)
        p.stdin.close()

    def test_exits_on_sighup(self):
        p = self._start(40)
        p.send_signal(1)
        self.assertEqual(p.wait(timeout=10), 0)
        p.stdin.close()

    def test_stubborn_notice_is_killed(self):
        # Bant kapanmayı reddetse de (SIGTERM'ü yok sayar, stdin'i okumaz) kilit çıkarken zorla kapatılır: tahtada
        # «uzaktan yönetiliyor» bandı kilit kalktıktan sonra asılı kalmaz.
        pidfile = os.path.join(tempfile.mkdtemp(), "notice.pid")
        stubborn = "import signal,time; signal.signal(signal.SIGTERM, signal.SIG_IGN); time.sleep(60)"
        notice = "echo $$ > %s; exec %s -c %s" % (shlex.quote(pidfile), shlex.quote(sys.executable), shlex.quote(stubborn))
        p = self._start(40, notice)
        for _ in range(50):
            if self._read(pidfile):
                break
            time.sleep(0.1)
        pid = int(self._read(pidfile))
        self.addCleanup(self._kill_quietly, pid)
        time.sleep(0.5)   # exec + SIG_IGN kurulsun
        start = time.monotonic()
        p.stdin.close()
        self.assertEqual(p.wait(timeout=10), 0)
        self.assertLess(time.monotonic() - start, 5)
        for _ in range(30):
            if not self._alive(pid):
                break
            time.sleep(0.1)
        self.assertFalse(self._alive(pid))

    @staticmethod
    def _read(path):
        try:
            with open(path) as f:
                return f.read().strip()
        except OSError:
            return ""

    @staticmethod
    def _alive(pid):
        try:
            with open("/proc/%d/stat" % pid) as f:
                return f.read().rsplit(")", 1)[1].split()[0] != "Z"
        except OSError:
            return False

    @staticmethod
    def _kill_quietly(pid):
        try:
            os.kill(pid, 9)
        except OSError:
            pass


if __name__ == "__main__":
    unittest.main()
