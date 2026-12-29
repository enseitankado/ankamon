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

"""Yedek bildirimleri (anomaly/backup_health.py) ve geri dönüş motorunun saf parçaları (restorepoint). Gerçek yedek, kopya ve geri dönüş
sınaması yalıtılmış konteynerde yapılır. python3 -m unittest worker/tests/test_backup_health.py"""

import base64
import datetime
import importlib.util
import json
import os
import shutil
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.anomaly import backup_health as bh  # noqa: E402
from ankamon.restorepoint import RestoreError, disks, folders, lockbox, offsite, stamp_text  # noqa: E402
from ankamon.tasks import ntfy_anomaly_text as text  # noqa: E402

UTC = datetime.timezone.utc
NOW = datetime.datetime(2026, 12, 29, 12, 0, tzinfo=UTC)


def ago(**kw) -> int:
    return int((NOW - datetime.timedelta(**kw)).timestamp())


class Conn:
    """Yalnız _state'in okuduğu açık kayıt."""
    def __init__(self, started=None):
        self.row = {"started_at": started} if started else None

    def execute(self, sql, args=()):
        return self

    def fetchone(self):
        return self.row


class BackupProblem(unittest.TestCase):
    good = {"updated": ago(minutes=5), "noktalar": [{"saglam": True, "alindi": ago(hours=8)}]}

    def check(self, summary, status=None, enabled=True):
        return bh.backup_problem(summary, status, enabled, NOW)

    def test_healthy(self):
        self.assertEqual(self.check(self.good, {"full": {"at": ago(hours=8), "ok": True}}), "")

    def test_failed_after_last_good(self):
        out = self.check(self.good, {"full": {"at": ago(hours=1), "ok": False, "message": "pg_dump: error: could not write to /data/x: No space left on device"}})
        self.assertIn("diskte yer kalmadı", out)
        self.assertNotIn("/data", out)
        self.assertIn("son sağlam yedek 29.12.2026", out)

    def test_old_failure_before_good_ignored(self):
        self.assertEqual(self.check(self.good, {"full": {"at": ago(hours=20), "ok": False}}), "")

    def test_damaged_newest_does_not_hide_age(self):
        points = {"updated": ago(minutes=1), "noktalar": [{"saglam": False, "alindi": ago(hours=2)}, {"saglam": True, "alindi": ago(hours=60)}]}
        self.assertTrue(self.check(points, {"full": {"at": ago(hours=60), "ok": True}}))

    def test_service_silent_disabled_unknown(self):
        self.assertEqual(self.check({"updated": ago(hours=4), "noktalar": []}), "yedekleme hizmeti çalışmıyor")
        self.assertEqual(self.check({"updated": ago(hours=4)}, enabled=False), "")
        self.assertIsNone(self.check(None))

    def test_new_install_is_quiet(self):
        self.assertEqual(self.check({"updated": ago(minutes=1), "noktalar": []}, {"config": {"ok": True, "at": ago(minutes=9)}}), "")


class CopyProblem(unittest.TestCase):
    def test_only_after_three_days(self):
        o = {"hedef": {"tur": "smb"}, "kopya": {"hata": "\\\\DEPO yanıt vermiyor", "ilk_hata": ago(days=2), "son_zaman": ago(days=3)}}
        self.assertEqual(bh.copy_problem(o, NOW), "")
        o["kopya"]["ilk_hata"] = ago(days=4)
        out = bh.copy_problem(o, NOW)
        self.assertIn("4 gündür", out)
        self.assertNotIn("DEPO", out)   # adres dış bildirim sunucusuna gitmez
        # Hata kaydı yok ama kopya haftalardır yenilenmiyor
        silent = {"hedef": {"tur": "smb"}, "kopya": {"son_zaman": ago(days=14)}}
        self.assertIn("14 gündür", bh.copy_problem(silent, NOW, {"noktalar": [{"saglam": True, "alindi": ago(hours=8)}]}))
        self.assertEqual(bh.copy_problem(silent, NOW, {"noktalar": [{"saglam": True, "alindi": ago(days=14)}]}), "")
        o["hedef"] = None
        self.assertEqual(bh.copy_problem(o, NOW), "")
        self.assertIsNone(bh.copy_problem(None, NOW))


class State(unittest.TestCase):
    start = NOW - datetime.timedelta(days=2)

    def test_opens_continues_closes(self):
        self.assertEqual(bh._state(Conn(), "k", "sorun", NOW)[0][0]["started_at"], NOW)
        kept = bh._state(Conn(self.start), "k", "sorun", NOW)[0][0]
        self.assertEqual((kept["started_at"], kept["ended_at"]), (self.start, None))
        closed = bh._state(Conn(self.start), "k", "", NOW)[0][0]
        self.assertEqual((closed["started_at"], closed["ended_at"]), (self.start, NOW))

    def test_unknown_changes_nothing(self):
        self.assertEqual(bh._state(Conn(self.start), "k", None, NOW), ([], []))
        self.assertEqual(bh._state(Conn(), "k", "", NOW), ([], []))

    def test_message_points_to_backups(self):
        a = {"kind": "backup_failing", "host": bh.HOST, "device_name": bh.NAME, "started_at": self.start, "ended_at": None, "detail": {"text": "x"}}
        title, body = text.live_message(a, {"backup_failing": "Yedek alınamıyor"}, text.EXPLAIN, "", "Kural", now=NOW, style="detailed")
        self.assertIn("Yedek alınamıyor", title)
        self.assertIn("Sistem ▸ Yedekler", body)
        self.assertNotIn("Sağlık ▸ Rapor", body)


@mock.patch.object(offsite, "_not_self", lambda host: None)
@mock.patch.object(offsite.lockbox, "obscure", lambda t: "gizli:" + t)
class Target(unittest.TestCase):
    base = {"tur": "smb", "adres": "\\\\DEPO-PC\\Yedekler", "kullanici": "OKUL\\yedek", "parola": "p", "klasor": "Ankamon-Yedek"}

    def parse(self, **kw):
        return offsite.parse_target({**self.base, **kw})

    def test_smb(self):
        t = self.parse(adres="//DEPO-PC/Okul Yedekleri/2026\\Aralık/")
        self.assertEqual((t["sunucu"], t["paylasim"], t["klasor"], t["alan"], t["kullanici"]), ("DEPO-PC", "Okul Yedekleri", "2026/Aralık/Ankamon-Yedek", "OKUL", "yedek"))
        self.assertEqual(offsite.label(self.parse()), "\\\\DEPO-PC\\Yedekler\\Ankamon-Yedek")

    def test_rejected(self):
        for bad in ({"adres": "DEPO-PC"}, {"adres": "\\\\DEPO-PC"}, {"klasor": "../ust"}, {"klasor": ""}, {"kullanici": ""}, {"kullanici": "a\nb"},
                    {"tur": "ftp"}, {"tur": "sftp", "adres": "-oProxyCommand=x"}, {"tur": "sftp", "adres": "192.0.2.10", "port": 70000}):
            with self.subTest(bad), self.assertRaises(RestoreError):
                self.parse(**bad)

    def test_sftp_folder_from_root_or_home(self):
        sftp = {"tur": "sftp", "adres": "192.0.2.10", "kullanici": "yedek"}
        self.assertEqual(self.parse(**sftp, klasor="/srv/yedek/")["klasor"], "/srv/yedek")
        self.assertEqual(self.parse(**sftp, klasor="srv\\yedek")["klasor"], "srv/yedek")
        self.assertEqual(offsite.label(self.parse(**sftp, klasor="/srv/yedek")), "192.0.2.10/srv/yedek")
        with self.assertRaises(RestoreError):
            self.parse(**sftp, klasor="/")

    def test_guest_share_needs_no_password(self):
        self.assertEqual(self.parse(kullanici="guest", parola="")["parola"], "")
        with self.assertRaises(RestoreError) as e:
            self.parse(kullanici="yedek", parola="")
        self.assertEqual(e.exception.code, "giris")

    def test_place_for_browsing(self):
        t = offsite.parse_place({"tur": "smb", "adres": "DEPO-PC"})
        self.assertEqual((t["sunucu"], t["paylasim"], t["kullanici"], t["kullanici_verildi"], offsite.address(t)), ("DEPO-PC", "", "guest", False, "\\\\DEPO-PC"))
        t = offsite.parse_place({"tur": "smb", "adres": "\\\\DEPO-PC\\Yedekler\\2026"})
        self.assertEqual((t["paylasim"], t["alt"]), ("Yedekler", "2026"))
        with self.assertRaises(RestoreError) as e:
            offsite.parse_place({"tur": "sftp", "adres": "192.0.2.10"})
        self.assertEqual(e.exception.code, "giris")

    def test_disk(self):
        disk = {"kimlik": "1234-ABCD", "ad": "Kingston DT", "etiket": "YEDEK", "engel": ""}
        with mock.patch.object(offsite.disks, "listing", lambda: [disk, {**disk, "kimlik": "5678-ABCD", "engel": "Şifreli"}]):
            t = self.parse(tur="disk", adres="1234-ABCD", kullanici="", parola="")
            self.assertEqual((t["kimlik"], t["klasor"], offsite.label(t), offsite.address(t)), ("1234-ABCD", "Ankamon-Yedek", "Kingston DT (YEDEK) ▸ Ankamon-Yedek", "1234-ABCD"))
            for bad in ("5678-ABCD", "9999-0000", "../../data", ""):
                with self.subTest(bad), self.assertRaises(RestoreError):
                    self.parse(tur="disk", adres=bad)

    def test_saved_password_only_for_same_account(self):
        saved = {"hedef": {"tur": "smb", "sunucu": "DEPO-PC", "port": 445, "kullanici": "yedek", "parola": "eski"}}
        with mock.patch.object(offsite.lockbox, "load", lambda: saved):
            self.assertEqual(self.parse(parola="")["parola"], "eski")
            with self.assertRaises(RestoreError):
                self.parse(parola="", adres="\\\\BASKA-PC\\Yedekler")   # kayıtlı parola başka bilgisayara gönderilmez


class Disks(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.root)

    def test_link_out_of_disk_rejected(self):
        os.makedirs(f"{self.root}/disk/icerde")
        os.symlink("/etc", f"{self.root}/disk/disari")
        os.symlink("icerde", f"{self.root}/disk/ice")
        for ok in ("", "icerde", "ice", "yeni/klasor"):
            disks.inside(f"{self.root}/disk", ok)
        for bad in ("disari", "disari/ssh"):
            with self.subTest(bad), self.assertRaises(RestoreError):
                disks.inside(f"{self.root}/disk", bad)

    def helper(self, reply: dict):
        """Ana makinedeki yardımcı yerine: isteği okur, yanıtı yazar."""
        def run():
            for _ in range(100):
                try:
                    with open(f"{self.root}/disk-request", encoding="utf-8") as f:
                        request = json.load(f)
                except OSError:
                    time.sleep(0.02)
                    continue
                os.remove(f"{self.root}/disk-request")
                self.request = request
                with open(f"{self.root}/disk-result.tmp", "w", encoding="utf-8") as f:
                    json.dump(reply | {"id": request["id"]}, f)
                os.replace(f"{self.root}/disk-result.tmp", f"{self.root}/disk-result")
                return
        t = threading.Thread(target=run)
        t.start()
        self.addCleanup(t.join)

    def test_request_and_reply(self):
        with mock.patch.multiple(disks, HOSTCTL=self.root, LOCKS=self.root):
            with self.assertRaises(RestoreError) as e:   # yardımcı kurulu değil, kurulamıyor da
                disks.listing()
            self.assertIn("Güncelle", str(e.exception))
            open(f"{self.root}/disk-helper", "w").close()
            self.helper({"ok": True, "diskler": [{"kimlik": "A"}]})
            self.assertEqual(disks.listing(), [{"kimlik": "A"}])
            self.assertEqual(self.request["op"], "list")

    def test_missing_disk_message(self):
        open(f"{self.root}/disk-helper", "w").close()
        with mock.patch.multiple(disks, HOSTCTL=self.root, LOCKS=self.root, MOUNTS=self.root):
            self.helper({"ok": False, "hata": "takılı değil"})
            with self.assertRaises(RestoreError) as e, disks.attached("1234-ABCD", "USB"):
                pass
            self.assertEqual(str(e.exception), "«USB» takılı değil. Diski takın.")

    def test_last_user_detaches(self):
        mounted, calls = [False], []

        def ask(op, wait, **fields):
            mounted[0] = True
            return {"ok": True}

        def umount(path):
            calls.append(path)
            mounted[0] = False

        with mock.patch.multiple(disks, LOCKS=self.root, _ask=ask, _umount=umount), mock.patch.object(disks.os.path, "ismount", lambda p: mounted[0]):
            with disks.attached("1234-ABCD") as path:
                self.assertEqual(path, "/mnt/ankamon-disk/1234-ABCD")
                with disks.attached("1234-ABCD"):
                    pass
                self.assertEqual(calls, [])   # gönderim sürerken göz atıp çıkan, diski çözmez
            self.assertEqual(len(calls), 1)


class HostDisks(unittest.TestCase):
    """scripts/ankamon-disk-host.py: hangi diskler seçilebilir (sahte lsblk ağacı)."""
    GB = 1024 ** 3

    @classmethod
    def setUpClass(cls):
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "scripts", "ankamon-disk-host.py")
        spec = importlib.util.spec_from_file_location("disk_host", path)
        cls.host = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.host)

    def node(self, path, kind="part", size=0, fs=None, uuid=None, children=None, **kw):
        return {"path": path, "type": kind, "size": size or 100 * self.GB, "fstype": fs, "uuid": uuid, "children": children, "model": None, "vendor": None,
                "tran": None, "rm": False, "ro": False, "label": None} | kw

    def test_system_disk_never_listed(self):
        tree = [self.node("/dev/sda", "disk", children=[self.node("/dev/sda1", fs="ext4", uuid="aaaa-1"), self.node("/dev/sda2", fs="ntfs", uuid="aaaa-2")]),
                self.node("/dev/sdb", "disk", tran="usb", vendor="Kingston", model="DT_101", children=[self.node("/dev/sdb1", fs="vfat", uuid="1234-ABCD", label="YEDEK")])]
        out = self.host.diskler("/data", tree, {"/dev/sda1", "/dev/sda"})   # sistem diskinin öteki bölümü de listelenmez
        self.assertEqual([(d["kimlik"], d["ad"], d["etiket"], d["bicim"], d["baglanti"], d["engel"]) for d in out], [("1234-ABCD", "Kingston DT 101", "YEDEK", "FAT32", "USB", "")])

    def test_unusable_disks_say_why(self):
        tree = [self.node("/dev/sdc", "disk", fs="crypto_LUKS", uuid="cccc-1"), self.node("/dev/sdd", "disk"), self.node("/dev/sde", "disk", fs="ext4", uuid="eeee-1", ro=True),
                self.node("/dev/sdf", "disk", fs="ext4", uuid="ffff-1"), self.node("/dev/sdg", "disk", fs="ext4", uuid="ffff-1"),
                self.node("/dev/loop0", "loop", fs="ext4", uuid="1111-1"), self.node("/dev/sr0", "rom", fs="iso9660", uuid="2222-1"),
                self.node("/dev/sdh", "disk", children=[self.node("/dev/sdh1", size=200 * 1024 * 1024, fs="vfat", uuid="3333-1"), self.node("/dev/sdh2", fs="xfs", uuid="4444-1")])]
        out = {d["path"]: d["engel"] for d in self.host.diskler("/data", tree, set())}
        self.assertEqual(set(out), {"/dev/sdc", "/dev/sdd", "/dev/sde", "/dev/sdf", "/dev/sdg", "/dev/sdh2"})
        for path, word in (("/dev/sdc", "Şifreli"), ("/dev/sdd", "Biçimlendirilmemiş"), ("/dev/sde", "korumalı"), ("/dev/sdf", "Aynı kimlikli"), ("/dev/sdg", "Aynı kimlikli")):
            self.assertIn(word, out[path])
        self.assertEqual(out["/dev/sdh2"], "")


class Folders(unittest.TestCase):
    def test_path(self):
        self.assertEqual(folders.path_of("smb", "\\a\\b/"), "a/b")
        self.assertEqual(folders.path_of("sftp", "/srv/"), "/srv")
        self.assertEqual(folders.path_of("sftp", "/"), "/")
        self.assertEqual(folders.path_of("disk", "/a"), "a")
        for bad in ("a/../b", "a\x00b"):
            with self.subTest(bad), self.assertRaises(RestoreError):
                folders.path_of("smb", bad)

    def test_system_folders_hidden(self):
        for name in ("C$", "IPC$", ".ssh", "$RECYCLE.BIN", "System Volume Information", "@eaDir", "lost+found"):
            self.assertTrue(folders.SKIP.fullmatch(name), name)
        for name in ("Yedekler", "Okul 2026", "a.b"):
            self.assertFalse(folders.SKIP.fullmatch(name), name)


class Phrase(unittest.TestCase):
    def test_guessable_rejected(self):
        for bad in ("123456789012", "ankamonankamon", "aaaaaaaaaaaaa", "abcdefghijklmn", "Ankamon Yedek 1", "abababababab", "ankamon12345678"):
            self.assertTrue(lockbox.weak(bad), bad)
        for good in ("kiraz-vapur-9-lamba", "Xk3#pQ9vLm2!Rt7w", "mavi defter sekiz bulut", "okul 1987 kırmızı top"):
            self.assertFalse(lockbox.weak(good), good)


class HostKey(unittest.TestCase):
    old = "192.0.2.10 ssh-ed25519 " + base64.b64encode(b"eski").decode() + "\n192.0.2.10 ssh-rsa " + base64.b64encode(b"rsa").decode() + "\n"
    saved = {"tur": "sftp", "sunucu": "192.0.2.10", "port": 22}

    def check(self, new: bytes, **req):
        with tempfile.NamedTemporaryFile("w", suffix=".known_hosts") as f:
            f.write(self.old)
            f.flush()
            with mock.patch.object(lockbox, "KNOWN_HOSTS", f.name):
                offsite._same_host(self.saved, "192.0.2.10 ssh-ed25519 " + base64.b64encode(new).decode() + "\n", self.saved, req)

    def test_same_key_quiet(self):
        self.check(b"eski")

    def test_changed_key_needs_password_and_consent(self):
        for req in ({}, {"parola": "p"}, {"kimlik_onay": True}):
            with self.subTest(req), self.assertRaises(RestoreError) as e:
                self.check(b"yeni", **req)
            self.assertEqual(e.exception.code, "hostkey")
        self.check(b"yeni", parola="p", kimlik_onay=True)


class Texts(unittest.TestCase):
    def test_explain(self):
        t = {"sunucu": "DEPO-PC", "paylasim": "Yedekler"}
        for raw, want in (("ERROR : NT_STATUS_LOGON_FAILURE", "parola kabul edilmedi"), ("bad network name", "«Yedekler»"), ("dial tcp: i/o timeout", "DEPO-PC yanıt vermiyor"),
                          ("ssh: handshake failed: knownhosts: key mismatch", "kimliği değişmiş"), ("STATUS_DISK_FULL", "yer kalmadı"), ("garip bir şey", "garip bir şey")):
            with self.subTest(raw):
                self.assertIn(want, offsite.explain(raw, t))
        disk = {"tur": "disk", "sunucu": "USB"}
        for raw, want in (("write /mnt/x: file too large", "FAT32"), ("read-only file system", "korumalı"), ("input/output error", "okunamıyor"), ("no space left on device", "yer kalmadı")):
            with self.subTest(raw):
                self.assertIn(want, offsite.explain(raw, disk))

    def test_stamp_text(self):
        self.assertEqual(stamp_text("20261229-033005"), "29 Aralık 2026 03:30")


if __name__ == "__main__":
    unittest.main()
