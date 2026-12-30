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

"""Sistem ▸ Yedekler ▸ Harici disk (kullanıcı isteği 2026-12-30): neyin gönderileceği, ne zaman gönderileceği, diskten ne zaman silineceği ve
ana makine yardımcısının disk sağlığını okuması. rclone ve veritabanı sahtedir; uçtan uca denemeler yalıtılmış konteynerde yapılır.
PYTHONPATH=worker python3 worker/tests/test_harici_disk.py"""

import importlib.util
import os
import tempfile
import time
import unittest
from unittest import mock

from ankamon.restorepoint import RestoreError, contents, diskpoints, disks

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
spec = importlib.util.spec_from_file_location("disk_host", os.path.join(ROOT, "scripts", "ankamon-disk-host.py"))
host = importlib.util.module_from_spec(spec)
spec.loader.exec_module(host)


def write(path: str, text: str = "x", age: int = 3600) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    os.utime(path, (time.time() - age,) * 2)


class Icerik(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)

    def test_eklenti_yalniz_kendi_dizinini_bildirir(self):
        found = contents.declared("ornek", "Örnek", {"copies": [
            {"key": "paketler", "title": "Paketler", "dir": "yedekler", "about": "a"}, {"key": "kacak", "dir": "../baska"}, {"key": "kok", "dir": "."},
            {"key": "Büyük", "dir": "a"}, "bozuk", {"key": "iso", "dir": "iso", "optional": True}]})
        self.assertEqual([("ornek.paketler", "/data/ext/ornek/yedekler", False), ("ornek.iso", "/data/ext/ornek/iso", True)],
                         [(c.key, c.path, c.optional) for c in found])

    def test_yazilmakta_olan_gizli_ve_baglanti_gonderilmez(self):
        d = self.dir.name
        write(f"{d}/a/tamam.gz")
        write(f"{d}/yeni.gz", age=5)
        write(f"{d}/.gizli")
        write(f"{d}/yarim.gz.tmp")
        write(f"{d}/.yukleme/parca")
        os.symlink("/etc/passwd", f"{d}/bag")
        os.symlink("/etc", f"{d}/dizin")
        self.assertEqual({"a/tamam.gz"}, set(contents.Content("x", "X", "", d).files()))

    def test_ara_yedekler_noktanin_dosyalarini_almaz(self):
        d = self.dir.name
        names = ["config-20261229-010000.dump", "grafana-20261229-010000.dump", "full-20261229-033000.dump", "pre-update-20261229-010000-ankamon.dump", "son-sonuclar.json"]
        for name in names:
            write(f"{d}/{name}")
        config = next(c for c in contents.CORE if c.key == "yapilandirma")
        self.assertEqual({names[0], names[1], names[3]}, set(contents.Content("x", "X", "", d, config.names).files()))


class Zaman(unittest.TestCase):
    def due(self, state, newest="20261229-033000", paused=False, chosen=(contents.POINTS,)):
        return diskpoints.due({"state": state, "paused": paused, "contents": list(chosen)}, {"set": "s"}, newest, 1_000_000)

    def test_ne_zaman_gonderilir(self):
        sent = {"set": "s", "son_zaman": 999_000, "noktalar": [{"damga": "20261229-033000"}]}
        self.assertTrue(self.due({}))                                                  # hiç gönderilmedi
        self.assertFalse(self.due(sent))                                               # güncel
        self.assertTrue(self.due(sent, newest="20261230-033000"))                      # yeni yedek noktası
        self.assertFalse(self.due(sent, newest="20261230-033000", chosen=("x",)))      # nokta istenmiyor
        self.assertTrue(self.due(sent | {"son_zaman": 1_000_000 - diskpoints.EVERY}))  # öteki dosyaların sırası
        self.assertTrue(self.due(sent | {"set": "eski"}))                              # kurtarma parolası değişti
        self.assertFalse(self.due(sent | {"sonraki_deneme": 1_000_100}, newest="20261230-033000"))
        self.assertFalse(self.due({}, paused=True))


class Esitleme(unittest.TestCase):
    """_sync'in kararları: ne gönderilir, ne silinir."""

    def run_(self, here, there, gone, days=30, room=None):
        calls = []
        remote = mock.Mock(target={"kimlik": "1111-AAAA"})
        remote.run.side_effect = lambda *a, **k: calls.append(a[0]) or ""
        content = mock.Mock(key="k", title="K", path="/yok", files=lambda: dict(here))
        with mock.patch.object(diskpoints, "tree", lambda *a: dict(there)), \
                mock.patch.object(diskpoints, "_copy", lambda r, c, names, size, p: calls.append(("gonder", tuple(names)))), \
                mock.patch.object(diskpoints, "_room", room or (lambda r, need: None)):
            result = diskpoints._sync(remote, content, gone, days, lambda percent: None)
        return result, calls

    def test_yalniz_yeni_ve_degisen_gider(self):
        here = {"ayni": (5, 100), "fat": (5, 100), "yeni": (7, 100), "boyut": (9, 100), "zaman": (5, 500)}
        there = {"ayni": (5, 100), "fat": (5, 98), "boyut": (5, 100), "zaman": (5, 100)}
        result, calls = self.run_(here, there, {})
        self.assertEqual([("gonder", ("boyut", "yeni", "zaman"))], calls)
        self.assertEqual((5, 31, 3), (result["adet"], result["boyut"], result["yeni"]))

    def test_silinen_dosya_saklama_suresi_kadar_diskte_kalir(self):
        """Süre dosyanın yaşından değil eksik görüldüğü andan sayılır: eski bir ISO silinince ertesi turda diskten de gitmesin."""
        gone = {}
        _, calls = self.run_({}, {"eski.iso": (5, 1)}, gone)
        self.assertEqual([], calls)
        self.assertAlmostEqual(time.time(), gone["eski.iso"], delta=5)
        gone["eski.iso"] -= 31 * 86400
        result, calls = self.run_({}, {"eski.iso": (5, 1)}, gone)
        self.assertEqual((["delete", "rmdirs"], {}, 0), (calls, gone, result["adet"]))

    def test_geri_gelen_dosyanin_sayaci_silinir(self):
        gone = {"a": 1, "diskten-silinmis": 1}
        self.run_({"a": (5, 100)}, {"a": (5, 100)}, gone)
        self.assertEqual({}, gone)

    def test_yer_yoksa_hicbir_sey_gonderilmez(self):
        calls = []
        with self.assertRaises(RestoreError):
            _, calls = self.run_({"a": (5, 1)}, {}, {}, room=mock.Mock(side_effect=RestoreError("yer yok")))
        self.assertEqual([], calls)

    def test_partiler(self):
        sizes = {f"{i:04d}": (10, 0) for i in range(450)} | {"z-buyuk": (diskpoints.BATCH_BYTES * 3, 0)}
        out = diskpoints.batches(sorted(sizes), sizes)
        self.assertEqual([200, 200, 50, 1], [len(b) for b in out])
        self.assertEqual(sorted(sizes), [n for b in out for n in b])
        self.assertEqual([], diskpoints.batches([], {}))


class Saglik(unittest.TestCase):
    TREE = [{"path": "/dev/sdb", "type": "disk", "size": 2 << 40, "model": "Elements", "vendor": "WD", "tran": "usb", "rota": True,
             "children": [{"path": "/dev/sdb1", "type": "part", "size": 2 << 40, "fstype": "ntfs", "uuid": "1111-AAAA"}]}]

    def test_usb_kutuda_sat_ile_denenir(self):
        asked = []

        def run(*cmd, sure=60):
            asked.append(cmd)
            return mock.Mock(stdout="SMART overall-health self-assessment test result: PASSED" if "sat" in cmd else "Unknown USB bridge")
        with mock.patch.multiple(host, agac=lambda: self.TREE, sistem_yollari=lambda veri: set(), calistir=run, smartctl=lambda veri: ("/s", None)):
            self.assertEqual("HDD", host.saglik("1111-AAAA", "/v")["tur"])
        self.assertEqual([("/s", "-a", "/dev/sdb"), ("/s", "-a", "-d", "sat", "/dev/sdb")], asked)

    def test_sistem_diski_okunmaz(self):
        with mock.patch.multiple(host, agac=lambda: self.TREE, sistem_yollari=lambda veri: {"/dev/sdb1"}):
            with self.assertRaisesRegex(host.Hata, "takılı değil"):
                host.saglik("1111-AAAA", "/v")

    def health(self, text, ok=True):
        with mock.patch.object(disks, "_ask", lambda *a, **k: {"ok": ok, "metin": text, "tur": "SSD", "hata": "sunucuda SMART aracı yok"}):
            return disks.health("1111-AAAA")

    def test_yorum(self):
        ssd = ("Device Model:     ORNEK SSD\nSerial Number:    T1\nRotation Rate:    Solid State Device\n"
               "SMART overall-health self-assessment test result: PASSED\n"
               "ID# ATTRIBUTE_NAME          FLAG     VALUE WORST THRESH TYPE      UPDATED  WHEN_FAILED RAW_VALUE\n"
               "231 SSD_Life_Left           0x0033   093   093   005    Pre-fail  Always       -       93\n")
        self.assertEqual(("ok", 93), tuple(self.health(ssd)[k] for k in ("duzey", "omur")))
        self.assertEqual("bad", self.health(ssd + "197 Current_Pending_Sector  0x0032   100   100   000    Old_age   Always       -       4\n")["duzey"])
        self.assertEqual("yok", self.health("Unknown USB bridge")["duzey"])
        self.assertIn("SMART aracı yok", self.health("", ok=False)["ozet"])


if __name__ == "__main__":
    unittest.main()
