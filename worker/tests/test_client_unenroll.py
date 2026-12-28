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

"""İstemciyi kaldır (kullanıcı isteği 2026-12-10; göç 096): madde kataloğu, aileye göre betik seçimi, Windows komut satırı
sınırı ve hedef akışı (sıra, başarısızlıkta kaydın korunması, «yine de çıkar»). Cihaza bağlanılmaz, veritabanı sahtedir.
python3 -m unittest discover -s worker/tests"""

import glob
import os
import re
import signal
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("PLATFORMS_DIR", os.path.join(ROOT, "platforms"))
os.environ.setdefault("ACTIONS_DIR", os.path.join(ROOT, "actions"))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon import platforms, ssh_trust, unenroll_lock  # noqa: E402
from ankamon.executor import client_unenroll as cu  # noqa: E402
from ankamon.runner import stream  # noqa: E402

PUBKEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGFua2Ftb24tc2luYW1hLWFuYWh0YXJpLW9ybmVrMTIz ankamon@ornek"
ENV = {"ANKAMON_NAMES": "ankamon ankamon.local", "ANKAMON_IP": "192.0.2.10", "ANKAMON_PUBKEY": PUBKEY,
       "ANKAMON_USER": "ankamon-yonetici", "ANKAMON_CA_THUMBPRINT": "A" * 40}


# executor.jobs.ACTIONS_DIR içe aktarılırken okunur: başka bir sınama modülü önce içe aktarmışsa ortam değişkeni geç kalır.
_ACTIONS = mock.patch.object(cu, "ACTIONS_DIR", os.path.join(ROOT, "actions"))


def setUpModule():
    _ACTIONS.start()


def tearDownModule():
    _ACTIONS.stop()


def _empty_ext():
    d = tempfile.mkdtemp(prefix="ankamon-ext-")
    return mock.patch.dict(os.environ, {"EXT_DIR": d})


class CatalogTest(unittest.TestCase):
    def test_items_order_key_last(self):
        with _empty_ext():
            items = cu.load_items()
        ids = [i["id"] for i in items]
        self.assertEqual(ids[-1], "key", "bağlantı anahtarı en son silinmeli: sonrasında yeni bağlantı kurulamaz")
        self.assertTrue(all(i.get("phase") == "final" for i in items[ids.index("account"):]))
        self.assertEqual(len(ids), len(set(ids)))

    def test_screen_program_and_metrics_removed_by_default(self):
        """İstemciyi kaldır penceresinde ekran paylaşım programı ve metrik izleme işaretli gelir; Ankamon'dan önce kurulu program korunur
        (kullanıcı isteği 2026-12-27)."""
        with _empty_ext():
            items = {i["id"]: i for i in cu.load_items()}
        self.assertTrue(items["screen_program"]["default"])
        self.assertTrue(items["screen_program"]["keep_preexisting"])
        self.assertTrue(items["sensors"]["default"])

    def test_family_scripts(self):
        with _empty_ext():
            items = {i["id"]: i for i in cu.load_items()}
            linux = {k for k, it in items.items() if cu.body_for(it, "linux") is not None}
            windows = {k for k, it in items.items() if cu.body_for(it, "windows") is not None}
            self.assertEqual(linux, {"screen", "screen_program", "logs", "sensors", "hosts", "locks", "accounts", "keepers",
                                     "ca", "files", "service", "key"})
            # Windows'un ekran ve hesap kilidi betikleri Windows eklentisinde: eklentisiz çekirdekte yok.
            self.assertEqual(windows, {"keepers", "ca", "account", "service", "key", "files"})
            self.assertEqual({k for k, it in items.items() if cu.body_for(it, "other") is not None}, set())

    def test_prefix_and_action(self):
        with _empty_ext():
            items = {i["id"]: i for i in cu.load_items()}
            locks = cu.body_for(items["locks"], "linux")
            self.assertTrue(locks.index("ankamon-screen-lock.service") < locks.index("ankamon-input-lock.service"))
            sensors = cu.body_for(items["sensors"], "linux")
            self.assertIn("prometheus-node-exporter", sensors)
            accounts = cu.body_for(items["accounts"], "linux")
            self.assertTrue(accounts.index("export KULLANICILAR") < accounts.index("ADLAR="))

    def test_extension_hook(self):
        d = tempfile.mkdtemp(prefix="ankamon-ext-")
        os.makedirs(os.path.join(d, "ornek", "client-unenroll"))
        with open(os.path.join(d, "ornek", "client-unenroll", "items.json"), "w", encoding="utf-8") as f:
            f.write('{"items": [{"id": "ornek_iz", "order": 5, "phase": "remote", "title": "Örnek"},'
                    ' {"id": "screen", "hints": {"windows": "eklenti ipucu", "linux": "ezilmemeli"}}]}')
        for name in ("ornek_iz.ps1", "screen.ps1"):
            with open(os.path.join(d, "ornek", "client-unenroll", name), "w", encoding="utf-8") as f:
                f.write("# yorum\n'tamam'\n")
        with mock.patch.dict(os.environ, {"EXT_DIR": d}):
            items = {i["id"]: i for i in cu.load_items()}
            self.assertEqual(items["ornek_iz"]["ext"], "ornek")
            self.assertEqual(items["screen"]["hints"]["windows"], "eklenti ipucu")
            self.assertNotEqual(items["screen"]["hints"]["linux"], "ezilmemeli")
            self.assertEqual(cu.body_for(items["screen"], "windows"), "'tamam'")
            # Kapalı eklenti: maddesi de aile eki de yok.
            off = {i["id"]: i for i in cu.load_items({"ornek"})}
            self.assertNotIn("ornek_iz", off)
            self.assertIsNone(cu.body_for(off["screen"], "windows", {"ornek"}))

    def test_windows_bodies_fit_command_line(self):
        """Her madde ayrı bağlantıda PowerShell -EncodedCommand ile gider (runner/stream 8000 karakter): eklentiler dahil
        (EXT_DIR verilmişse ya da depo kökünde ext/ varsa) her Windows betiği sığmalı."""
        ext = os.environ.get("EXT_DIR") or os.path.join(ROOT, "ext")
        with mock.patch.dict(os.environ, {"EXT_DIR": ext}):
            for item in cu.load_items():
                body = cu.body_for(item, "windows")
                if body is None:
                    continue
                cmd, _ = stream.remote_command(body, {**ENV, **(item.get("env") or {})}, "powershell")
                self.assertLess(len(cmd), 8000, item["id"])

    def test_requires_env(self):
        with _empty_ext():
            items = cu.load_items()
            fake = [dict(items[0], id="screen", requires_env=["ANKAMON_NAMES"])]
            self.assertEqual(cu.plan(fake, {"screen"}, "linux", frozenset(), {**ENV, "ANKAMON_NAMES": ""}), [])
            self.assertEqual(len(cu.plan(fake, {"screen"}, "linux", frozenset(), ENV)), 1)

    def test_preexisting_items_not_removed(self):
        """Katılımdan önce var olan servis/program (devices.preexisting) kaldırma planına girmez (kullanıcı isteği 2026-12-13)."""
        with _empty_ext():
            items = cu.load_items()
            keep = {i["id"] for i in items if i.get("keep_preexisting")}
            self.assertEqual(keep, {"service", "screen_program"})
            wanted = {i["id"] for i in items}
            full = {i["id"] for i, _ in cu.plan(items, wanted, "linux", frozenset(), ENV)}
            part = {i["id"] for i, _ in cu.plan(items, wanted, "linux", frozenset(), ENV, frozenset({"service", "screen_program"}))}
            self.assertTrue(keep <= full)
            self.assertEqual(full - part, keep)

    def test_enroll_package_evidence(self):
        """SSH sunucusu yalnız katılım kaydı onu Ankamon'un kurduğunu gösteriyorsa kaldırılır (kullanıcı kararı 2026-12-24)."""
        from ankamon.executor import pkg_track
        kurdu = ("2026-12-24 07:44:52  Katılım başladı: pc1, Debian\n"
                 "The following NEW packages will be installed:\n  ethtool libmnl0\n0 upgraded, 2 newly installed.\n"
                 "2026-12-24 07:44:54  Ankamon paket önbelleği (https://a/b): ethtool → kuruldu\n"
                 "2026-12-24 07:44:54  durum: Yönetim servisi yüklü değil; kuruluyor.\n"
                 "The following NEW packages will be installed:\n  openssh-server openssh-sftp-server\n0 upgraded, 2 newly installed.\n"
                 "2026-12-24 07:44:57  Ankamon paket önbelleği (https://a/b): openssh-server → kuruldu\n"
                 "2026-12-24 07:44:57  durum: Yönetim servisi kuruldu.\n")
        vardi = "2026-12-24 07:44:52  Katılım başladı: pc1, Debian\n2026-12-24 07:44:54  durum: Yönetim servisi zaten yüklü.\n"
        with tempfile.TemporaryDirectory() as d:
            fn = pkg_track.ENROLL_FN.replace("/var/log/ankamon-katilim.log", f"{d}/kayit").replace("/etc/ssh/", f"{d}/")

            def kos(kayit, onceden=False):
                for ad in ("ankamon-ssh-kurdu", "ankamon-ssh-onceden"):
                    if os.path.exists(f"{d}/{ad}"):
                        os.unlink(f"{d}/{ad}")
                if onceden:
                    open(f"{d}/ankamon-ssh-onceden", "w").close()
                with open(f"{d}/kayit", "w", encoding="utf-8") as f:
                    f.write(kayit)
                r = subprocess.run(["sh", "-c", fn + f"ankamon_ssh_isaret; cat {d}/ankamon-ssh-kurdu 2>/dev/null; echo '|'; ankamon_katilim_paketleri"],
                                   capture_output=True, text=True, check=False)
                return [p.split() for p in r.stdout.split("|")]
            self.assertEqual(kos(kurdu), [["openssh-server", "openssh-sftp-server"], ["ethtool", "libmnl0"]])
            self.assertLess(os.path.getmtime(f"{d}/ankamon-ssh-kurdu"), os.path.getmtime(f"{d}/kayit"))
            self.assertEqual(kos(kurdu, onceden=True)[0], [])
            self.assertEqual(kos(vardi), [[], []])


class PowerShell2Test(unittest.TestCase):
    def test_removal_scripts_avoid_powershell_3(self):
        """Kaldırma betikleri Windows 7 / Server 2008 R2'de (PowerShell 2.0) de çalışır: PowerShell 3 söz dizimi, parametresi ve
        komutu yasak (denetimsiz Get-NetFirewall* hariç — onlar Get-Command ile sorularak kullanılır)."""
        kok = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
        yollar = [p for d in ("platforms/client-unenroll", "platforms/client-unenroll/ortak", "ext/*/client-unenroll")
                  for p in glob.glob(os.path.join(kok, d, "*.ps1"))]
        # Maddelerin arkasına eklenen hazır komutlar: yalnız söz dizimi (bir tanesi bile varsa betiğin tamamı başlamaz).
        eylem = [p for a in ("node-exporter-remove", "server-name-hosts", "user-unlock") for d in ("actions", "ext/*/actions")
                 for p in glob.glob(os.path.join(kok, d, a, "run.ps1"))]
        self.assertTrue(yollar)
        self.assertTrue(eylem)
        for p in eylem:
            with open(p, encoding="utf-8-sig") as f:
                satirlar = [n for n, x in enumerate(f, 1) if not x.lstrip().startswith("#") and re.search(r"\s-(notin|in|shl|shr)\s|::new\(", x)]
            self.assertEqual(satirlar, [], os.path.relpath(p, kok))
        kotu = re.compile(r"\s-(notin|in|shl|shr)\s|\[ordered\]|\[pscustomobject\]|::new\(|Get-ChildItem[^|]*\s-(Directory|File)\b"
                          r"|\b(Get|Remove|Invoke)-Cim\w+|\bGet-Content\b[^|]*\s-Raw\b", re.I)
        for p in yollar:
            with open(p, encoding="utf-8-sig") as f:
                satirlar = [n for n, x in enumerate(f, 1) if not x.lstrip().startswith("#") and kotu.search(x)]
            self.assertEqual(satirlar, [], os.path.relpath(p, kok))

    def test_actions_avoid_powershell_5_only_calls(self):
        """Windows 8.1 / Server 2012 R2 (PowerShell 4) hazır komutları da çalıştırır (istemci denetimi 2026-12-25): orada
        Invoke-RestMethod'un -UseBasicParsing parametresi, New-ScheduledTaskTrigger nesnesinin Delay özelliği yoktur. Aynı satırda
        Windows 7 koşulu («-lt [version]'6.2'») olan satır sayılmaz: orada tetikleyiciyi Ankamon'un uyum modülü verir. Yalnız Windows
        7'de çalışan windows-7-uyum da sayılmaz (tetikleyicisi COM nesnesi, Delay'i vardır)."""
        kok = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
        kotu = re.compile(r"Invoke-RestMethod[^|]*-UseBasicParsing|\.Delay\s*=|::new\(", re.I)
        for p in [p for d in ("actions/*", "agent", "session") for p in glob.glob(os.path.join(kok, "ext/windows", d, "*.ps1"))
                  if "windows-7-uyum" not in p]:
            with open(p, encoding="utf-8-sig") as f:
                satirlar = [n for n, x in enumerate(f, 1) if not x.lstrip().startswith("#") and "-lt [version]'6.2'" not in x and kotu.search(x)]
            self.assertEqual(satirlar, [], os.path.relpath(p, kok))


class VerifyTest(unittest.TestCase):
    """Son teyit betikleri ve bağlantı kilidi (kullanıcı isteği 2026-12-28)."""

    def _sh(self, kok, maddeler, **env):
        with _empty_ext():
            body = cu.verify_body("linux")
        for d in ("/etc/", "/run/", "/var/", "/usr/"):
            body = re.sub(rf"(?<![\w.}}/]){d}", f"{kok}{d}", body)
        r = subprocess.run(["sh", "-c", body], capture_output=True, text=True, check=False,
                           env={"PATH": os.environ["PATH"], "ANKAMON_MADDELER": maddeler, **ENV, **env})
        return cu.parse_verify(r.stdout), r

    def test_linux_leftovers(self):
        with tempfile.TemporaryDirectory() as d:
            def yaz(yol, metin=""):
                os.makedirs(os.path.dirname(d + yol), exist_ok=True)
                with open(d + yol, "w", encoding="utf-8") as f:
                    f.write(metin)
            hepsi = "screen logs hosts locks accounts keepers ca files"
            (left, info, finished), r = self._sh(d, hepsi)
            self.assertEqual((left, info, finished, r.returncode), ({}, [], True, 0), r.stderr)
            yaz("/etc/rsyslog.d/90-tiha-remote.conf", '*.* action(type="omfwd" target="ankamon.local" port="514")\n')
            yaz("/etc/hosts", "127.0.0.1 localhost\n192.0.2.10\tankamon\t# ankamon-sunucu-adi (…)\n")
            yaz("/etc/systemd/system/ankamon-input-lock.service")
            yaz("/etc/systemd/system/ankamon-ornek.service")
            yaz("/var/lib/ankamon/kilitli-hesaplar/ogrenci")
            yaz("/usr/local/share/ca-certificates/ankamon.crt", "x")
            yaz("/var/log/ankamon-katilim.log")
            (left, info, finished), r = self._sh(d, hepsi)
            self.assertEqual(set(left), {"logs", "hosts", "locks", "accounts", "ca", "files"}, r.stderr)
            self.assertIn("ankamon-ornek.service", info[0])
            # Yalnız kaldırıldı denen maddelere bakılır; başka sunucuya giden log ayarı iz değildir.
            yaz("/etc/rsyslog.d/90-tiha-remote.conf", '*.* action(type="omfwd" target="log.example.org" port="514")\n')
            self.assertEqual(self._sh(d, "logs keepers")[0][0], {})
            # Ortak yönetim: başka Ankamon'un sertifikası sayılmaz.
            self.assertEqual(self._sh(d, "ca", ANKAMON_ORTAK="1", ANKAMON_CA_SHA256="0" * 64)[0][0], {})

    def test_windows_scripts_use_the_same_output(self):
        with mock.patch.dict(os.environ, {"EXT_DIR": os.path.join(ROOT, "ext")}):
            body = cu.verify_body("windows")
        self.assertTrue(body.rstrip().endswith("'TEYIT'\nexit 0"))
        self.assertIn('"KALDI|$m|$ne"', body)

    def test_service_scripts_announce_the_delay(self):
        for name in ("service.sh", "service.ps1"):
            with open(os.path.join(cu.items_dir(), name), encoding="utf-8") as f:
                self.assertIn(cu.SERVICE_SCHEDULED, f.read(), name)

    def test_lock_finds_only_connections_to_the_address(self):
        with tempfile.TemporaryDirectory() as d:
            for pid, argv in {101: ["/usr/bin/sshpass", "-e", "ssh", "-T", "root@192.0.2.21", "echo 1"],
                              102: ["ssh", "-W", "127.0.0.1:5900", "root@192.0.2.21"],
                              103: ["sshfs", "-o", "reconnect", "root@192.0.2.21:/", "/run/x"],
                              104: ["ssh", "root@192.0.2.22", "ping 192.0.2.21"],
                              105: ["ssh", "root@192.0.2.210"],
                              106: ["python3", "-m", "ankamon.screen", "192.0.2.21"]}.items():
                os.makedirs(f"{d}/{pid}")
                with open(f"{d}/{pid}/cmdline", "wb") as f:
                    f.write("\0".join(argv).encode() + b"\0")
            self.assertEqual(unenroll_lock._pids("192.0.2.21", d), {101: "sshpass", 102: "ssh", 103: "sshfs"})

    def test_machine_lines_are_not_shown_in_the_job_output(self):
        ev = _Ev()
        gizli = cu._VerifyEvents(ev)
        for kind, text in (("out", "KALDI|hosts|x"), ("out", "BILGI|y"), ("out", "TEYIT"), ("out", "z"), ("err", "TEYIT edilemedi")):
            gizli.add(kind, text)
        self.assertEqual(ev.lines, [("out", "z"), ("err", "TEYIT edilemedi")])

    def test_cut_connection_cannot_end_as_success(self):
        """sshpass SIGTERM'de 0 ile çıkar: önce o, SIGKILL ile öldürülür; sayılan, bağlantıdır (ssh), süreç değil."""
        kills, left = [], [{12: "ssh", 11: "sshpass", 13: "ssh", 14: "sshfs"}, {13: "ssh"}, {}]
        with mock.patch.object(unenroll_lock, "_pids", side_effect=left), mock.patch.object(unenroll_lock.time, "sleep"), \
                mock.patch.object(unenroll_lock.os, "kill", side_effect=lambda pid, sig: kills.append((pid, sig))):
            self.assertEqual(unenroll_lock.close_connections("192.0.2.21"), 2)
        self.assertEqual(kills[0], (11, signal.SIGKILL))
        self.assertEqual(kills[1:], [(12, signal.SIGTERM), (13, signal.SIGTERM), (14, signal.SIGTERM), (13, signal.SIGTERM)])

    def test_job_cut_by_the_removal_is_reported_as_interrupted(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(ssh_trust, "CRED_DIR", d):
            ev = _Ev()
            kos = lambda komut, **ek: stream.run({"ip": "192.0.2.21"}, "root", "x", body="true", env=None, timeout=20, events=ev, **ek)
            with open(f"{d}/192.0.2.21.kaldiriliyor", "w", encoding="utf-8") as f:
                f.write("41")
            gercek = subprocess.Popen
            for betik, kod in ((f"echo {stream._READY}; kill -9 $$", None), ("exit 255", None)):
                with mock.patch.object(stream.subprocess, "Popen", lambda cmd, betik=betik, **kw: gercek(["sh", "-c", betik], **kw)):
                    r = kos(betik)
                    self.assertEqual((r["status"], r["rc"]), ("failed", kod))
                    self.assertIn("kaldırıl", r["output"])
                    # Kaldırma görevinin kendi çağrısında kendi hatası yazar.
                    self.assertNotIn("kaldırıl", kos(betik, gate_env={unenroll_lock.ENV: "41"})["output"])

    def test_gate_refuses_everyone_but_the_removal_job(self):
        """docker/rootfs/ankamon-sshpass.sh: kilit dosyası varken yalnız aynı görev kimliğiyle gelen çağrı geçer."""
        with open(os.path.join(ROOT, "docker/rootfs/ankamon-sshpass.sh"), encoding="utf-8") as f:
            kapi = f.read()
        with tempfile.TemporaryDirectory() as d:
            kapi = kapi.replace("G=/run/ankamon/device-ssh", f"G={d}").replace("/usr/bin/sshpass", "echo GECTI")
            for ad, metin in {"192.0.2.21.auth": "key", "192.0.2.21.hosts": "x"}.items():
                with open(f"{d}/{ad}", "w", encoding="utf-8") as f:
                    f.write(metin)

            def cagir(**env):
                return subprocess.run(["sh", "-c", kapi, "sshpass", "-e", "ssh", "root@192.0.2.21", "true"], capture_output=True, text=True,
                                      check=False, env={"PATH": os.environ["PATH"], "ANKAMON_SSHLOG": "0", **env})
            self.assertIn("GECTI", cagir().stdout)
            with mock.patch.object(ssh_trust, "CRED_DIR", d), mock.patch.object(unenroll_lock, "close_connections", return_value=0):
                unenroll_lock.begin(_Conn(), 7, "192.0.2.21", 41)
                r = cagir()
                self.assertEqual((r.returncode, r.stdout), (255, ""))
                self.assertIn("kaldırılıyor", r.stderr)
                self.assertEqual(cagir(ANKAMON_UNENROLL="40").returncode, 255)
                self.assertIn("GECTI", cagir(ANKAMON_UNENROLL="41").stdout)
                unenroll_lock.clear()
            self.assertIn("GECTI", cagir().stdout)


class _Conn:
    def __init__(self):
        self.sql = []

    def execute(self, sql, params=None):
        self.sql.append(sql)
        return mock.Mock(fetchone=lambda: None, fetchall=lambda: [])


class _Ev:
    def __init__(self):
        self.lines = []

    def add(self, kind, text):
        self.lines.append((kind, text))

    def flush(self):
        pass

    def close(self):
        pass


DEVICE = {"id": 7, "name": "etap-0a0b0c", "hostname": "etap-0a0b0c", "ip": "192.0.2.21", "mac": "00:00:5e:00:53:21",
          "wifi_mac": None, "family": "linux"}


class FlowTest(unittest.TestCase):
    def _run(self, wanted, results, force=False, probe=None, left=(), refused=True, closed=True):
        """results: madde kimliği → stream.run durumu (verilmeyen ok); liste verilirse her denemede sıradaki. left: son teyidin her
        çalışmada verdiği kalan maddeler. refused: silinen anahtar reddediliyor mu. closed: yönetim servisi kapandı mı."""
        ran = []
        left = list(left)
        self.checks = []       # teyide sorulan maddeler
        self.gate = set()      # bağlantıların kapıya verdiği izin

        def fake_run(t, user, password, *, body, env, timeout, events, secrets=(), shell="bash", gate_env=None):
            self.gate.add((gate_env or {}).get(unenroll_lock.ENV))
            if body == verify:
                self.checks.append(env["ANKAMON_MADDELER"].split())
                now = left.pop(0) if left else ()
                if now is None:
                    return {"status": "failed", "rc": 1, "output": "betik çalışmadı"}
                return {"status": "ok", "rc": 0, "output": "\n".join([f"KALDI|{k}|/ornek/{k}" for k in now] + ["TEYIT"])}
            item = next(i for i, b in plan if b == body)
            ran.append(item["id"])
            status = results.get(item["id"], "ok")
            if isinstance(status, list):
                status = status.pop(0) if status else "ok"
            text = "Servis " + cu.SERVICE_SCHEDULED if item["id"] == "service" else status
            return {"status": status, "rc": 0 if status == "ok" else None, "output": text}

        with _empty_ext():
            items = cu.load_items()
            plan = cu.plan(items, set(wanted), "linux", frozenset(), ENV)
            verify = cu.verify_body("linux")
            job = {"id": 1, "params": {"items": wanted, "force": force}, "username": "ankamon"}
            with mock.patch.object(cu, "_device_row", return_value=dict(DEVICE)), \
                    mock.patch.object(cu, "common_env", return_value=dict(ENV)), \
                    mock.patch.object(cu, "_remove_record") as remove, \
                    mock.patch.object(cu, "RETRY_WAITS", (0, 0, 0)), \
                    mock.patch.object(unenroll_lock, "begin", return_value=2) as self.begin, \
                    mock.patch.object(unenroll_lock, "end") as self.end, \
                    mock.patch.object(cu, "_key_refused", return_value=refused), \
                    mock.patch.object(cu, "_service_closed", return_value=closed), \
                    mock.patch.object(cu.client_takeover, "probe",
                                      return_value=probe or {"done": True, "others": [], "status": "ok"}), \
                    mock.patch.object(stream, "run", side_effect=fake_run):
                res = cu.unenroll_one(_Conn(), job, {"device_id": 7, "ip": DEVICE["ip"]}, "linux", items, frozenset(),
                                      "root", "-", _Ev())
        return res, ran, remove

    def test_all_ok_removes_record_key_last(self):
        res, ran, remove = self._run(["key", "service", "screen", "logs"], {})
        self.assertEqual(ran, ["screen", "logs", "service", "key"])
        self.assertTrue(res["removed"])
        self.assertEqual(res["status"], "ok")
        self.assertEqual(remove.call_args.args[3:6], (["key", "logs", "screen", "service"], "done", "ok"))

    def test_remote_failure_keeps_record(self):
        res, ran, remove = self._run(["screen", "logs", "key"], {"logs": "failed"})
        self.assertEqual(ran, ["screen", "logs"])   # anahtar silinmez: Ankamon yeniden deneyebilsin
        self.assertFalse(res["removed"])
        self.assertEqual(res["status"], "failed")
        remove.assert_not_called()

    def test_unreachable_force_removes(self):
        res, ran, remove = self._run(["screen", "logs", "key"], {"screen": "unreachable"}, force=True)
        self.assertEqual(ran, ["screen"])
        self.assertTrue(res["removed"])
        self.assertEqual(remove.call_args.args[4], "skipped")

    def test_unreachable_without_force(self):
        res, ran, remove = self._run(["screen", "key"], {"screen": "unreachable"})
        self.assertEqual(res["status"], "unreachable")
        self.assertFalse(res["removed"])
        remove.assert_not_called()

    def test_dropped_connection_is_retried_once_device_answered(self):
        """Yarıda kopan bağlantı kaldırmayı yarıda bırakmaz (istemci denetimi 2026-12-25)."""
        res, ran, remove = self._run(["screen", "logs", "key"], {"logs": ["unreachable", "unreachable"]})
        self.assertEqual(ran, ["screen", "logs", "logs", "logs", "key"])
        self.assertTrue(res["removed"])
        res, ran, remove = self._run(["screen", "logs", "key"], {"logs": "unreachable"})
        self.assertEqual(ran, ["screen"] + ["logs"] * 4)   # cihaz kapatılmış: vazgeçilir, kayıt kalır
        self.assertEqual(res["status"], "failed")
        remove.assert_not_called()

    def test_shared_device_keeps_common_parts(self):
        """Başka bir Ankamon da yönetiyorsa yalnız bu Ankamon'un izleri kaldırılır (kullanıcı kararı 2026-12-27)."""
        res, ran, remove = self._run(["screen", "logs", "ca", "service", "keepers", "key"], {},
                                     probe={"done": True, "others": ["ankamon:pi:12345678"], "status": "ok"})
        self.assertEqual(ran, ["logs", "ca", "key"])
        self.assertTrue(res["removed"])
        self.assertIn("(pi)", res["output"])

    def test_unreadable_owner_stops_removal(self):
        bad = {"done": False, "others": [], "status": "failed"}
        res, ran, remove = self._run(["screen", "key"], {}, probe=bad)
        self.assertEqual((ran, res["status"], res["removed"]), ([], "failed", False))
        remove.assert_not_called()
        res, ran, remove = self._run(["screen", "key"], {}, probe=bad, force=True)
        self.assertEqual(ran, ["screen", "key"])

    def test_connections_closed_first_and_lock_released(self):
        """Kaldırma önce açık bağlantıları keser; kilit iş nasıl biterse bitsin kalkar (kullanıcı isteği 2026-12-28)."""
        self._run(["screen", "key"], {})
        self.assertEqual(self.begin.call_args.args[1:], (7, DEVICE["ip"], 1))
        self.end.assert_called_once_with(DEVICE["ip"])
        self.assertEqual(self.gate, {"1"})      # kapıdan yalnız kaldırma görevinin izniyle geçilir
        self._run(["screen", "key"], {"screen": "failed"})
        self.end.assert_called_once_with(DEVICE["ip"])

    def test_final_check_runs_before_key_removal(self):
        res, ran, remove = self._run(["screen", "logs", "service", "key"], {})
        self.assertEqual(self.checks, [["screen", "logs"]])
        self.assertIn("Son teyit yapıldı", res["output"])
        self.assertTrue(res["removed"])

    def test_leftover_is_removed_again(self):
        res, ran, remove = self._run(["screen", "logs", "key"], {}, left=[["logs"], []])
        self.assertEqual(ran, ["screen", "logs", "logs", "key"])
        self.assertTrue(res["removed"])

    def test_persistent_leftover_keeps_record_and_key(self):
        res, ran, remove = self._run(["screen", "logs", "service", "key"], {}, left=[["logs"], ["logs"]])
        self.assertEqual(ran, ["screen", "logs", "logs"])     # servis ve anahtar durur: yeniden denenebilir
        self.assertEqual((res["status"], res["removed"]), ("failed", False))
        self.assertIn("/ornek/logs", res["output"])
        remove.assert_not_called()

    def test_check_that_cannot_run_does_not_block(self):
        res, ran, remove = self._run(["screen", "key"], {}, left=[None])
        self.assertTrue(res["removed"])
        self.assertIn("Son teyit yapılamadı", res["output"])

    def test_key_still_accepted_keeps_record(self):
        res, ran, remove = self._run(["screen", "key"], {}, refused=False)
        self.assertEqual((res["status"], res["removed"]), ("failed", False))
        remove.assert_not_called()

    def test_service_that_stays_open_is_reported(self):
        res, ran, remove = self._run(["service", "key"], {}, closed=False)
        self.assertTrue(res["removed"])
        self.assertIn("kapanmadı", res["output"])

    def test_nothing_selected_server_only(self):
        res, ran, remove = self._run([], {})
        self.assertEqual(ran, [])
        self.assertTrue(res["removed"])
        self.assertEqual(remove.call_args.args[4], "skipped")


if __name__ == "__main__":
    unittest.main()
