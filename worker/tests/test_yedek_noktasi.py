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

"""Yedek noktası (docker/backup/yedek_noktasi.py): zamanı kaçan yedeğin telafisi, bildirim ve denetim, son sağlam noktanın korunması,
budama, son sonuçların yeniden başlatmada kalması. pg_restore/psql taklit edilir; gerçek döküm sınaması konteynerde yapılır.
python3 -I worker/tests/test_yedek_noktasi.py"""

import datetime
import importlib.util
import io
import json
import os
import shutil
import stat
import tarfile
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
spec = importlib.util.spec_from_file_location("yedek_noktasi", os.path.join(ROOT, "docker", "backup", "yedek_noktasi.py"))
yn = importlib.util.module_from_spec(spec)
spec.loader.exec_module(yn)


def an(gun, ss, dd=0):
    return datetime.datetime(2026, 12, gun, ss, dd).timestamp()


class Zaman(unittest.TestCase):
    def test_saat_gelince_bir_kez(self):
        self.assertFalse(yn.zamani_geldi("03:30", an(28, 3, 31), an(29, 3, 29)))
        self.assertTrue(yn.zamani_geldi("03:30", an(28, 3, 31), an(29, 3, 30)))
        self.assertFalse(yn.zamani_geldi("03:30", an(29, 3, 31), an(29, 23)))

    def test_aksam_saati_kapaliyken_kacarsa_sabah_telafi(self):
        """Plan 20:00, sunucu 17:00'de kapanıyor: eskiden hiç alınmıyordu."""
        self.assertTrue(yn.zamani_geldi("20:00", an(27, 20, 1), an(29, 8)))
        self.assertFalse(yn.zamani_geldi("20:00", an(29, 8, 1), an(29, 17)))

    def test_gun_sonu_ve_ilk_yedek(self):
        self.assertTrue(yn.zamani_geldi("23:59", an(27, 23, 59), an(29, 0, 5)))
        self.assertTrue(yn.zamani_geldi("03:30", 0, an(29, 1)))

    def test_saat_geri_alinirsa_yedek_durmaz(self):
        self.assertTrue(yn.zamani_geldi("03:30", an(29, 12), an(3, 12)))


class Noktalar(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.d)
        self.bozuk = set()
        gercek = yn.bozuklugu
        taklit = lambda yol: ("bozuk" if os.path.basename(yol) in self.bozuk else "") if yol.endswith(".dump") else gercek(yol)  # noqa: E731
        for ad, deger in (("bozuklugu", taklit), ("veritabani_bilgisi", lambda: {"timescaledb": "2.32.3"})):
            p = mock.patch.object(yn, ad, deger)
            p.start()
            self.addCleanup(p.stop)

    def dosya(self, ad, icerik=b"x"):
        with open(os.path.join(self.d, ad), "wb") as f:
            f.write(icerik)

    def arsiv(self, ad):
        with tarfile.open(os.path.join(self.d, ad), "w:gz") as t:
            bilgi = tarfile.TarInfo("tls/ca.crt")
            bilgi.size = 200_000
            t.addfile(bilgi, io.BytesIO(os.urandom(200_000)))

    def nokta(self, damga, files=True):
        self.dosya(f"full-{damga}.dump", damga.encode())
        self.dosya(f"grafana-{damga}.dump")
        if files:
            self.arsiv(f"files-{damga}.tar.gz")
        return yn.yaz(self.d, damga)

    def adlar(self, onek):
        return sorted(a for a in os.listdir(self.d) if a.startswith(onek + "-"))

    def test_bildirim(self):
        self.assertEqual((True, ""), self.nokta("20261229-033000"))
        yol = os.path.join(self.d, "nokta-20261229-033000.json")
        self.assertEqual(0o600, stat.S_IMODE(os.stat(yol).st_mode))
        with open(yol) as f:
            n = json.load(f)
        self.assertEqual(["full", "grafana", "files"], [d["tur"] for d in n["dosyalar"]])
        self.assertTrue(n["denetim"]["saglam"] and n["dosya_deposu"])
        self.assertEqual(64, len(n["dosyalar"][0]["sha256"]))

    def test_dosya_yedegi_kapaliysa_gorunur(self):
        self.assertTrue(self.nokta("20261229-033000", files=False)[0])
        self.assertFalse(yn.ozet(self.d)["noktalar"][0]["dosya_deposu"])

    def test_kesik_arsiv_yakalanir(self):
        self.nokta("20261229-033000")
        yol = os.path.join(self.d, "files-20261229-033000.tar.gz")
        os.truncate(yol, os.path.getsize(yol) // 2)
        tamam, ileti = yn.yaz(self.d, "20261229-033000")
        self.assertFalse(tamam)
        self.assertIn("files-20261229-033000.tar.gz", ileti)

    def test_pano_dokumu_yoksa_saglam_degil(self):
        self.dosya("full-20261229-033000.dump")
        self.assertFalse(yn.yaz(self.d, "20261229-033000")[0])

    def test_son_saglam_korunur(self):
        self.nokta("20261227-033000")
        self.bozuk.add("full-20261228-033000.dump")
        self.assertFalse(self.nokta("20261228-033000")[0])
        self.assertIn("full-20261227-033000.dump", yn.korunan(self.d))
        os.remove(os.path.join(self.d, "grafana-20261227-033000.dump"))
        self.assertEqual([], yn.korunan(self.d))  # parçası silinen nokta artık sağlam sayılmaz
        self.assertIn("silinmiş", yn.ozet(self.d)["noktalar"][1]["ileti"])

    def test_budama_noktayi_butun_siler(self):
        for g in range(20, 28):
            self.nokta(f"202612{g}-033000")
        silinen = yn.buda(self.d, "full", 7, "20261227-033000")
        self.assertEqual(4, len(silinen))
        for onek in ("full", "grafana", "files", "nokta"):
            self.assertEqual(7, len(self.adlar(onek)), onek)

    def test_budama_bozuklar_yigilirken_saglami_birakir(self):
        self.nokta("20261220-033000")
        for g in range(21, 25):
            self.bozuk.add(f"full-202612{g}-033000.dump")
            self.nokta(f"202612{g}-033000")
            yn.buda(self.d, "full", 2, f"202612{g}-033000")
        self.assertEqual(["full-20261220-033000.dump", "full-20261223-033000.dump", "full-20261224-033000.dump"], self.adlar("full"))
        self.assertIn("full-20261220-033000.dump", yn.korunan(self.d))

    def test_elle_alinan_yedekler_eski_gunleri_silmez(self):
        for g in range(20, 27):
            self.nokta(f"202612{g}-033000")
        for s in range(10, 18):
            self.nokta(f"20261227-{s}0000")
            yn.buda(self.d, "full", 7, f"20261227-{s}0000")
        self.assertEqual([f"full-202612{g}-033000.dump" for g in range(21, 27)] + [f"full-20261227-{s}0000.dump" for s in (15, 16, 17)], self.adlar("full"))

    def test_gunun_bozuk_yedegi_saglamini_silmez(self):
        self.nokta("20261227-033000")
        self.nokta("20261228-033000")
        for s in (10, 11, 12, 13):
            self.bozuk.add(f"full-20261228-{s}0000.dump")
            self.nokta(f"20261228-{s}0000")
        yn.buda(self.d, "full", 3, "20261228-130000")
        self.assertIn("full-20261228-033000.dump", self.adlar("full"))
        self.assertNotIn("full-20261228-100000.dump", self.adlar("full"))

    def test_pano_ve_dosya_sayisi_noktayi_bozmaz(self):
        """Yapılandırma yedeği panoyu günde dört kez alır; onların sayısı dolunca noktanın panosu gitmemeli."""
        self.nokta("20261220-033000")
        for s in range(10, 16):
            self.dosya(f"grafana-20261221-{s}0000.dump")
        yn.buda(self.d, "grafana", 2, "20261221-150000")
        self.assertEqual(["grafana-20261220-033000.dump", "grafana-20261221-140000.dump", "grafana-20261221-150000.dump"], self.adlar("grafana"))

    def test_saat_geri_giderse_yeni_yedek_silinmez(self):
        for g in (20, 21):
            self.nokta(f"202612{g}-033000")
        self.nokta("20200101-000500")
        yn.buda(self.d, "full", 2, "20200101-000500")
        self.assertIn("full-20200101-000500.dump", self.adlar("full"))

    def test_eski_bildirimsiz_yedekler_sayilir(self):
        for g in range(10, 17):
            self.dosya(f"full-202612{g}-033000.dump")
        self.nokta("20261229-033000")
        yn.buda(self.d, "full", 7, "20261229-033000")
        self.assertEqual(7, len(self.adlar("full")))
        self.assertNotIn("full-20261210-033000.dump", self.adlar("full"))

    def test_ileri_tarihli_nokta_otekileri_golgelemez(self):
        """Saat bir kez ileri gitti: o nokta «en yeni sağlam» sayılıp sonraki yedekleri gizlemez, güne de sayılmaz; tek başınaysa korunur."""
        self.nokta("20990101-033000")
        self.assertIn("full-20990101-033000.dump", yn.korunan(self.d))
        for g in range(20, 24):
            self.nokta(f"202612{g}-033000")
        self.assertEqual("20261223-033000", yn.son_saglam(self.d)["damga"])
        yn.buda(self.d, "full", 2, "20261223-033000")
        self.assertEqual(["full-20261222-033000.dump", "full-20261223-033000.dump", "full-20990101-033000.dump"], self.adlar("full"))
        self.assertEqual([True, False, False], [n["ileri"] for n in yn.ozet(self.d)["noktalar"]])

    def test_sonradan_bozulan_nokta_yeniden_denetimde_yakalanir(self):
        for g in (20, 21):
            self.nokta(f"202612{g}-033000")
        self.assertEqual("", yn.yeniden_denetle(self.d))   # yeni denetlenmiş: okunmaz
        for n in yn.bildirimler(self.d):
            yn.bildirim_yaz(self.d, n | {"denetim": n["denetim"] | {"zaman": 1000 + int(n["damga"][7])}})
        yol = os.path.join(self.d, "full-20261220-033000.dump")
        with open(yol, "r+b") as f:   # boyut aynı kalır
            f.write(b"\xff")
        self.assertIn("20261220-033000", yn.yeniden_denetle(self.d))
        self.assertEqual([True, False], [n["saglam"] for n in yn.ozet(self.d)["noktalar"]])
        self.assertEqual("", yn.yeniden_denetle(self.d))
        self.assertGreater(yn.bildirimler(self.d)[0]["denetim"]["zaman"], 2000)

    def test_bozuk_arsiv_yakalanir(self):
        """tarfile gzip'in sağlama toplamına bakmıyor: tek bit bozulan arşiv «sağlam» görünüyordu."""
        yol = os.path.join(self.d, "files-20261229-033000.tar.gz")
        with tarfile.open(yol, "w:gz") as t:
            bilgi = tarfile.TarInfo("files/a")
            bilgi.size = 200_000
            t.addfile(bilgi, io.BytesIO(os.urandom(200_000)))
        self.assertEqual("", yn.bozuklugu(yol))
        with open(yol, "r+b") as f:
            f.seek(100_000)
            b = f.read(1)
            f.seek(100_000)
            f.write(bytes([b[0] ^ 1]))
        self.assertIn("bozuk", yn.bozuklugu(yol))

    def test_artik_bildirim(self):
        self.nokta("20261229-033000")
        self.assertEqual([], yn.artik(self.d))
        for onek in ("full", "grafana", "files"):
            for ad in self.adlar(onek):
                os.remove(os.path.join(self.d, ad))
        self.assertEqual(["nokta-20261229-033000.json"], yn.artik(self.d))

    def test_bozuk_bildirim_yok_sayilir(self):
        self.dosya("nokta-20261229-033000.json", b"{yarim")
        self.assertEqual({"noktalar": [], "korunan": []}, yn.ozet(self.d))


class SonSonuclar(unittest.TestCase):
    def test_kabuk_atamasi_guvenli(self):
        with tempfile.NamedTemporaryFile("w", suffix=".json") as f:
            json.dump({"full": {"at": 5, "ok": False, "message": "disk dolu'; rm -rf $(x)"}, "config": {"at": 0, "ok": True}, "files": 3}, f)
            f.flush()
            self.assertEqual(["full_AT=5 full_OK=0 full_MSG='disk dolu'\"'\"'; rm -rf $(x)'"], yn.durum(f.name))
        self.assertEqual([], yn.durum("/yok"))


if __name__ == "__main__":
    unittest.main()
