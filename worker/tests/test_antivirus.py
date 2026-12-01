# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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

"""Antivirüs: cihaz ajanı (sıra, kaldığı yerden sürdürme, kademe), özet havuzu kuralları, karantina güvenliği."""

import datetime
import hashlib
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from ankamon.antivirus import device_agent as agent  # noqa: E402
from ankamon.antivirus import defender, engine, pool, remote  # noqa: E402

QUARANTINE = os.path.join(os.path.dirname(__file__), "..", "ankamon", "antivirus", "device_quarantine.py")


class FakeClamd:
    """FILDES konuşan sahte motor: içerikte b"KOTU" varsa bulur, b"PAROLA" parolalı arşiv, b"COK" motoru düşürür."""

    def __init__(self, path):
        self.seen, self.crash_once = [], set()
        self.s = socket.socket(socket.AF_UNIX)
        self.s.bind(path)
        self.s.listen(50)
        threading.Thread(target=self.loop, daemon=True).start()

    def loop(self):
        while True:
            try:
                c, _ = self.s.accept()
            except OSError:
                return
            threading.Thread(target=self.serve, args=(c,), daemon=True).start()

    def serve(self, c):
        with c:
            data, fds, _f, _a = socket.recv_fds(c, 64, 4)
            if data.startswith(b"zPING"):
                c.sendall(b"PONG\0")
            elif data.startswith(b"zFILDES"):
                if not fds:
                    _d, fds, _f, _a = socket.recv_fds(c, 1, 1)
                content = os.pread(fds[0], 1 << 20, 0)
                os.close(fds[0])
                self.seen.append(content)
                if b"COK" in content:
                    return
                if b"KOTU" in content:
                    c.sendall(b"fd[1]: Test.Kotu FOUND\0")
                elif b"PAROLA" in content:
                    c.sendall(b"fd[1]: Heuristics.Encrypted.Zip FOUND\0")
                else:
                    c.sendall(b"fd[1]: OK\0")


class LocalScanTest(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory()
        self.root = os.path.join(self.t.name, "veri")
        self.dir = os.path.join(self.t.name, "scan")
        os.makedirs(self.root + "/alt")
        os.makedirs(self.dir)
        agent.SOCK = os.path.join(self.t.name, "c.sock")
        agent.session_open = lambda: False
        agent.time.sleep, self._sleep = (lambda _s: None), time.sleep
        self.clamd = FakeClamd(agent.SOCK)

    def tearDown(self):
        agent.time.sleep = self._sleep
        self.t.cleanup()

    def put(self, name, content):
        with open(os.path.join(self.root, name), "wb") as f:
            f.write(content)

    def config(self, **kw):
        cfg = {"id": 1, "kind": "dir", "paths": [self.root], "level": 5, "busy_level": 1, "lessons": [], "lesson_days": [],
               "levels": {str(i): [4, 2] for i in range(1, 6)}, **kw}
        with open(self.dir + "/config.json", "w") as f:
            json.dump(cfg, f)

    def results(self):
        with open(self.dir + "/results.jsonl") as f:
            return [json.loads(x) for x in f]

    def test_sonuclar_ayri_sayilir(self):
        self.put("a", b"iyi")
        self.put("alt/b", b"KOTU")
        self.put("c", b"PAROLA")
        self.put("bos", b"")
        with open(self.root + "/dev", "wb") as f:
            f.truncate(agent.BIG + 1)
        os.symlink("/etc/passwd", self.root + "/bag")
        os.mkfifo(self.root + "/boru")
        self.config()
        s = agent.LocalScan(self.dir)
        s.run()
        st = s.state
        self.assertEqual(st["finished"], "done")
        self.assertEqual((st["total"], st["done"], st["found"], st["encrypted"], st["big"], st["error"]), (5, 5, 1, 1, 1, 0))
        found = [r for r in self.results() if r["t"] == "found"][0]
        self.assertTrue(found["path"].endswith("alt/b"))
        self.assertEqual(found["sha"], hashlib.sha256(b"KOTU").hexdigest())
        self.assertFalse(any(b"root:" in x for x in self.clamd.seen))

    def test_kaldigi_yerden(self):
        for i in range(100):
            self.put(f"d{i:03}", b"veri %d" % i)
        self.config()
        s = agent.LocalScan(self.dir)
        real = s.one

        def one(item):
            if len(self.clamd.seen) >= 30:
                s.stop = "pause"
            return real(item)
        s.one = one
        s.run()
        self.assertEqual(s.phase, "duraklatıldı")
        first = len(self.clamd.seen)
        self.assertLess(first, 100)
        s2 = agent.LocalScan(self.dir)
        s2.run()
        self.assertEqual(s2.state["finished"], "done")
        self.assertEqual(s2.state["done"], 100)
        self.assertEqual(len(self.clamd.seen), 100)          # hiçbir dosya iki kez taranmadı

    def test_cikarilan_disk_yarim(self):
        os.makedirs(self.t.name + "/usb")
        for i in range(200):
            with open(f"{self.t.name}/usb/u{i:03}", "wb") as f:
                f.write(b"usb %d" % i)
        self.put("a", b"iyi")
        self.config()
        usb = self.t.name + "/usb"
        plan, ismount = agent.area_plan, agent.os.path.ismount
        agent.area_plan = lambda cfg: [("Disk: usb", "user", [usb], usb), ("Kalan", "user", [self.root], None)]
        agent.os.path.ismount = lambda p: len(self.clamd.seen) < 60 if p == usb else ismount(p)
        try:
            s = agent.LocalScan(self.dir)
            s.run()
        finally:
            agent.area_plan, agent.os.path.ismount = plan, ismount
        with open(self.dir + "/status.json") as f:
            st = json.load(f)
        self.assertEqual((st["finished"], st["partial_names"], st["error"]), ("partial", ["Disk: usb"], 0))
        self.assertLess(len(self.clamd.seen), 120)
        self.assertIn(b"iyi", self.clamd.seen)           # öteki alanlar taranmaya devam eder

    def test_motoru_dusuren_dosya_takilmaz(self):
        self.put("a", b"COK")
        self.put("b", b"iyi")
        self.config()
        s = agent.LocalScan(self.dir)
        s.run()
        self.assertEqual((s.state["finished"], s.state["error"]), ("done", 1))

    def test_yer_imi_grup_grup(self):
        """Yığın bitmeden kapanan cihazda da ilerleme kaydedilir."""
        for i in range(20):
            self.put(f"d{i:02}", b"veri %d" % i)
        self.config(levels={str(i): [1, 1] for i in range(1, 6)})
        s = agent.LocalScan(self.dir)
        real, saves = s.one, []

        def one(item):
            if len(self.clamd.seen) == 7:
                raise RuntimeError("elektrik kesildi")
            return real(item)
        s.one = one
        s.save = lambda force=False: (saves.append(1), agent.write_atomic(s.state_path, json.dumps(s.state)))
        with self.assertRaises(RuntimeError):
            s.run()
        s.out.close()
        s2 = agent.LocalScan(self.dir)
        s2.run()
        self.assertEqual((s2.state["finished"], s2.state["done"], len(self.clamd.seen)), ("done", 20, 20))

    def test_durdurulurken_motor_kapanirsa_hata_sayilmaz(self):
        for i in range(10):
            self.put(f"d{i}", b"veri %d" % i)
        self.config(levels={str(i): [1, 1] for i in range(1, 6)})
        s = agent.LocalScan(self.dir)
        real = s.one

        def one(item):
            if len(self.clamd.seen) >= 4:
                s.stop = "pause"
                return "crash", "", 0, None, 0.0
            return real(item)
        s.one = one
        s.run()
        self.assertEqual((s.phase, s.state["error"], s.state["done"]), ("duraklatıldı", 0, 4))
        s2 = agent.LocalScan(self.dir)
        s2.run()
        self.assertEqual((s2.state["finished"], s2.state["done"], s2.state["error"], len(self.clamd.seen)), ("done", 10, 0, 10))

    def test_iptal(self):
        self.put("a", b"x")
        self.config()
        with open(self.dir + "/control.json", "w") as f:
            json.dump({"level": 3, "stop": "cancel"}, f)
        s = agent.LocalScan(self.dir)
        s.run()
        self.assertEqual(s.state["finished"], "cancelled")

    def test_havuzdaki_ozet_taranmaz(self):
        self.put("a", b"KOTU ama dogrulanmis")
        self.put("b", b"iyi")
        self.config()
        with open(self.dir + "/known.bin", "wb") as f:
            f.write(hashlib.sha256(b"KOTU ama dogrulanmis").digest()[:16])
        s = agent.LocalScan(self.dir)
        plan = agent.area_plan
        agent.area_plan = lambda cfg: [(p, "system", [self.root], None) for p in ["x"]]
        try:
            s.run()
        finally:
            agent.area_plan = plan
        self.assertEqual((s.state["pool"], s.state["found"]), (1, 0))
        self.assertEqual(os.path.getsize(self.dir + "/hashes.raw"), 64)


class LevelTest(unittest.TestCase):
    CFG = {"lesson_days": [1, 2, 3, 4, 5], "lessons": [["08:30", "09:10"]], "busy_level": 1}

    def test_ders_ve_oturum(self):
        self.assertEqual(agent.effective_level(4, self.CFG, session=False, lesson=False), (4, ""))
        self.assertEqual(agent.effective_level(4, self.CFG, session=True, lesson=False)[0], 1)
        self.assertEqual(agent.effective_level(1, self.CFG, session=True, lesson=True), (1, ""))
        mon = time.mktime((2026, 11, 30, 8, 45, 0, 0, 0, -1))
        self.assertTrue(agent.lesson_now(self.CFG, mon))
        self.assertFalse(agent.lesson_now(self.CFG, mon + 3600))
        self.assertFalse(agent.lesson_now(self.CFG, mon - 86400))

    def test_iki_sinir_carpilmaz(self):
        self.assertEqual(agent.pause_for(8, 1, 0.25, 0.25), 0.0)       # dilim zaten 0,25 çekirdek
        self.assertEqual(agent.pause_for(2, 1, 0.25, 4.0), 6.0)        # dilim geniş: ajan uygular
        self.assertEqual(agent.pause_for(2, 1, 0.25, None), 6.0)
        self.assertEqual(agent.pause_for(2, 4, 4, 4.0), 0.0)

    def test_yanit(self):
        self.assertEqual(agent.parse_reply("fd[10]: OK"), ("clean", ""))
        self.assertEqual(agent.parse_reply("fd[10]: Win.Test-1 FOUND"), ("found", "Win.Test-1"))
        self.assertEqual(agent.parse_reply("fd[10]: Heuristics.Limits.Exceeded.MaxFileSize FOUND")[0], "limit")
        self.assertEqual(agent.parse_reply("fd[10]: x ERROR")[0], "error")

    def test_bag_listesi(self):
        table = [("/", "ext4", "", "8:1"), ("/media/usb", "vfat", "", "8:17"), ("/mnt/ag", "cifs", "", "0:40")]
        self.assertEqual(agent.mount_of("/media/usb/a", table)[1], "vfat")
        self.assertEqual(agent.mount_of("/media/usb2", table)[1], "ext4")


class PoolTest(unittest.TestCase):
    def entry(self, days, **kw):
        at = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=days)
        return {"verdict": "clean", "settings_key": engine.SETTINGS_KEY, "sig_version": "1", "engine_version": "e", "verified_at": at, **kw}

    def test_karar_omru(self):
        self.assertTrue(pool.usable(self.entry(100), "1", "e", 7))                  # aynı imza: süresiz
        self.assertTrue(pool.usable(self.entry(3), "2", "e", 7))                    # eski imza, süresi içinde
        self.assertFalse(pool.usable(self.entry(8), "2", "e", 7))
        self.assertFalse(pool.usable(self.entry(1, settings_key="baska"), "1", "e", 7))
        self.assertFalse(pool.usable(self.entry(1, verdict="bad"), "1", "e", 7))
        self.assertFalse(pool.usable(None, "1", "e", 7))

    def test_yeniden_tarama_dagilir(self):
        self.assertFalse(pool.recheck_due(self.entry(100), b"\0" * 32, "1", "e", 7))
        self.assertFalse(pool.recheck_due(self.entry(1), b"\0" * 32, "2", "e", 7))
        self.assertTrue(pool.recheck_due(self.entry(4), b"\0" * 32, "2", "e", 7))
        self.assertFalse(pool.recheck_due(self.entry(4), b"\xff" * 32, "2", "e", 7))
        self.assertTrue(pool.recheck_due(self.entry(6.5), b"\xff" * 32, "2", "e", 7))  # süre dolmadan yenilenir

    def test_envanter(self):
        ds = sorted(hashlib.sha256(b"%d" % i).digest()[:8] for i in range(500))
        data = b"".join(ds)
        self.assertTrue(all(pool.contains(data, d) for d in ds))
        self.assertFalse(pool.contains(data, b"\0" * 8))
        self.assertFalse(pool.contains(b"", b"\0" * 8))

    def test_bilinen_ozetler(self):
        with tempfile.NamedTemporaryFile() as f:
            ds = sorted(hashlib.sha256(b"%d" % i).digest() for i in range(1000))
            f.write(b"".join(d[:16] for d in ds))
            f.flush()
            k = agent.Known(f.name)
            self.assertTrue(all(k.has(d) for d in ds))
            self.assertFalse(k.has(b"\xff" * 32))

    def test_imza_basligi(self):
        with tempfile.NamedTemporaryFile() as f:
            f.write(b"ClamAV-VDB:29 Nov 2026 06-25 +0000:28196:355837:90:x:y:z:1".ljust(512))
            f.flush()
            h = engine._header(f.name)
            self.assertEqual((h["version"], h["sigs"], h["built"].day), (28196, 355837, 29))


class QuarantineTest(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory()
        self.real = os.path.realpath(self.t.name)
        with open(QUARANTINE, encoding="utf-8") as f:
            self.code = f.read().replace('"/var/lib/ankamon-av/quarantine"', repr(self.real + "/q"))

    def tearDown(self):
        self.t.cleanup()

    def call(self, op, path, sha=""):
        out = subprocess.run([sys.executable, "-I", "-", json.dumps({"op": op, "id": 7, "path": path, "sha256": sha})],
                             input=self.code, capture_output=True, text=True)
        return json.loads(out.stdout)

    def test_al_ve_geri_yukle(self):
        p = self.real + "/dosya"
        with open(p, "wb") as f:
            f.write(b"icerik")
        os.chmod(p, 0o640)
        sha = hashlib.sha256(b"icerik").hexdigest()
        self.assertTrue(self.call("put", p, sha)["ok"])
        self.assertFalse(os.path.exists(p))
        with open(p, "wb") as f:
            f.write(b"yeni")
        self.assertEqual(self.call("restore", p)["code"], "exists")      # üzerine yazmaz
        os.unlink(p)
        self.assertTrue(self.call("restore", p)["ok"])
        with open(p, "rb") as f:
            self.assertEqual(f.read(), b"icerik")
        self.assertEqual(os.stat(p).st_mode & 0o777, 0o640)

    def test_degisen_dosyaya_dokunmaz(self):
        p = self.real + "/dosya"
        with open(p, "wb") as f:
            f.write(b"baska")
        self.assertEqual(self.call("put", p, "0" * 64)["code"], "changed")
        self.assertTrue(os.path.exists(p))

    def test_baglantiya_dokunmaz(self):
        os.makedirs(self.real + "/gercek")
        with open(self.real + "/gercek/f", "wb") as f:
            f.write(b"x")
        os.symlink(self.real + "/gercek", self.real + "/bag")
        os.symlink(self.real + "/gercek/f", self.real + "/dosyabag")
        sha = hashlib.sha256(b"x").hexdigest()
        self.assertEqual(self.call("put", self.real + "/bag/f", sha)["code"], "path")
        self.assertEqual(self.call("put", self.real + "/dosyabag", sha)["code"], "open")
        self.assertTrue(os.path.exists(self.real + "/gercek/f"))


class DefenderTest(unittest.TestCase):
    def test_komutlar_windows_sinirinda_ve_temizlik_basarili_doner(self):
        sent = []
        real, remote._exec = remote._exec, lambda a, i, rem, *k: sent.append(rem) or b"aktif\n{}"
        try:
            scan = {"id": 1, "ip": "x", "level": 2}
            defender.start(None, scan, {"lessons": [["08:30", "09:10"]] * 10, "lesson_days": [1, 2, 3]}, ["C:\\Users"])
            defender.finish(None, scan)
            defender.remediate(None, "x", "C:\\" + "uzun klasör\\" * 18 + "a.exe")
        finally:
            remote._exec = real
        self.assertTrue(all(len(c) < 8000 for c in sent))
        # PowerShell son komut başarısızsa 1 döner: silinecek dosya yokken biten tarama "Hata" olmasın.
        import base64
        self.assertTrue(base64.b64decode(sent[1].split()[-1]).decode("utf-16-le").rstrip().endswith("exit 0"))


if __name__ == "__main__":
    unittest.main()
