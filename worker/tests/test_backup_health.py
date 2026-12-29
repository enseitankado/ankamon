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
import os
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.anomaly import backup_health as bh  # noqa: E402
from ankamon.restorepoint import RestoreError, lockbox, offsite, stamp_text  # noqa: E402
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

    def test_saved_password_only_for_same_account(self):
        saved = {"hedef": {"tur": "smb", "sunucu": "DEPO-PC", "port": 445, "kullanici": "yedek", "parola": "eski"}}
        with mock.patch.object(offsite.lockbox, "load", lambda: saved):
            self.assertEqual(self.parse(parola="")["parola"], "eski")
            with self.assertRaises(RestoreError):
                self.parse(parola="", adres="\\\\BASKA-PC\\Yedekler")   # kayıtlı parola başka bilgisayara gönderilmez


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

    def test_stamp_text(self):
        self.assertEqual(stamp_text("20261229-033005"), "29 Aralık 2026 03:30")


if __name__ == "__main__":
    unittest.main()
