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
spec = importlib.util.spec_from_file_location("policy", os.path.join(ROOT, "docker", "backup", "policy.py"))
policy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(policy)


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


    def test_yalniz_secili_gunler(self):
        """2026-12-28 Pazartesi. Plan Pzt ve Per: salı günü yeni yedek alınmaz, kaçan pazartesi yedeği salı telafi edilir."""
        self.assertFalse(yn.zamani_geldi("03:30", an(28, 3, 31), an(29, 12), "14"))
        self.assertTrue(yn.zamani_geldi("03:30", an(24, 3, 31), an(29, 12), "14"))
        self.assertTrue(yn.zamani_geldi("03:30", an(28, 3, 31), an(31, 3, 30), "14"))


class Saklama(unittest.TestCase):
    """2026-12-28 Pazartesi; 26-27 hafta sonu."""
    KAPALI = "6,7,01-01,2027-01-18:2027-01-29"

    def test_kapali_gunler(self):
        g = datetime.date.fromisoformat
        for gun, kapali in (("2026-12-26", True), ("2026-12-28", False), ("2027-01-01", True), ("2027-01-18", True), ("2027-01-29", True), ("2027-02-01", False)):
            self.assertEqual(kapali, yn.kapali_mi(g(gun), self.KAPALI), gun)
        self.assertFalse(yn.kapali_mi(g("2026-12-26"), ""))

    def test_hafta_sonu_sayiya_girmez(self):
        gunler = [f"202612{g}" for g in range(20, 29)]
        self.assertEqual({"20261228", "20261227", "20261226", "20261225", "20261224"}, yn.saklanan_gunler(gunler, 3, self.KAPALI))
        self.assertEqual({"20261228", "20261227", "20261226"}, yn.saklanan_gunler(gunler, 3))

    def test_uzun_tatilde_calisilan_gunler_kalir_disk_dolmaz(self):
        gunler = ["20270113", "20270114", "20270115", *(f"202701{g}" for g in range(16, 30))]
        kalan = yn.saklanan_gunler(gunler, 3, self.KAPALI)
        self.assertEqual({"20270113", "20270114", "20270115", "20270127", "20270128", "20270129"}, kalan)

    def test_hic_calisilan_gun_yoksa(self):
        self.assertEqual({"20261226", "20261227"}, yn.saklanan_gunler(["20261226", "20261227"], 3, self.KAPALI))

    def test_gun_penceresi(self):
        g = datetime.date.fromisoformat
        self.assertEqual(3, yn.gun_penceresi(3, "", g("2026-12-28"), 90))
        self.assertEqual(5, yn.gun_penceresi(3, self.KAPALI, g("2026-12-28"), 90))
        self.assertEqual(90, yn.gun_penceresi(3, "1,2,3,4,5,6,7", g("2026-12-28"), 90))


class Plan(unittest.TestCase):
    def test_varsayilan_uc_gun(self):
        p = policy.plan(None)
        self.assertEqual([3] * 5, [p[k]["days"] for k in ("config", "full", "files", "copy", "home")])
        self.assertTrue(p["off"]["skip"])
        self.assertEqual("6,7," + ",".join(policy.RESMI_TATILLER), policy.closed(p, None))

    def test_bozuk_alanlar_varsayilana_doner(self):
        p = policy.plan({"full": {"week": [8], "days": 0, "at": "25:00"}, "copy": {"days": 1}, "home": {"days": 400}, "off": {"dates": [{"from": "2027-02-01", "to": "2027-01-01"}, 5]}})
        self.assertEqual(([1, 2, 3, 4, 5, 6, 7], 3, "03:30", 3, 3, []), (p["full"]["week"], p["full"]["days"], p["full"]["at"], p["copy"]["days"], p["home"]["days"], p["off"]["dates"]))

    def test_calisma_saatleri_ve_tatiller(self):
        p = policy.plan({"off": {"dates": [{"from": "2027-01-18", "to": "2027-01-29", "name": "Yarıyıl"}]}})
        self.assertTrue(policy.closed(p, {"mode": "split", "weekend": None}).startswith("6,7,"))
        self.assertTrue(policy.closed(p, {"mode": "same"}).startswith("01-01"))
        self.assertTrue(policy.closed(p, {"mode": "same"}).endswith("2027-01-18:2027-01-29"))
        self.assertEqual("", policy.closed(policy.plan({"off": {"skip": False}}), None))

    def test_gecikme_siniri(self):
        self.assertEqual(48, policy.late_hours(policy.plan(None)))
        self.assertEqual(8 * 24, policy.late_hours(policy.plan({"full": {"week": [1]}})))
        self.assertEqual(4 * 24, policy.late_hours(policy.plan({"full": {"week": [1, 2, 3, 4, 5]}})))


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

    def test_ara_yedegin_gunu_noktayi_bozmaz(self):
        """Yapılandırma yedeği panoyu günde birkaç kez alır; onların günü dolunca noktanın panosu gitmemeli."""
        self.nokta("20261220-033000")
        for g in (21, 22, 23):
            for s in (10, 16):
                self.dosya(f"grafana-202612{g}-{s}0000.dump")
        yn.buda(self.d, "grafana", 2, "20261223-160000")
        self.assertEqual(["grafana-20261220-033000.dump"] + [f"grafana-202612{g}-{s}0000.dump" for g in (22, 23) for s in (10, 16)], self.adlar("grafana"))

    def test_hafta_sonu_cuma_yedegini_silmez(self):
        for g in range(22, 29):   # 28 Pazartesi
            self.nokta(f"202612{g}-033000")
        yn.buda(self.d, "full", 3, "20261228-033000", "6,7")
        self.assertEqual([f"full-202612{g}-033000.dump" for g in range(24, 29)], self.adlar("full"))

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

    def test_dokumler_disindakiler(self):
        """Disk kullanımı ▸ Yedekler: özet listesinin görmediği her yedek (kullanıcı isteği 2026-12-30)."""
        self.nokta("20261229-033000")
        self.dosya("filebrowser-1.5.8-database.db", b"x" * 40)
        self.dosya("pre-update-20261229-221914-ankamon.dump", b"x")   # özetin asıl listesinde
        self.dosya("son-sonuclar.json", b"{}")
        ev, geri = os.path.join(self.d, "ev"), os.path.join(self.d, "geri")
        for yol, boy in ((f"{ev}/job-12/a.tar.gz", 70), (f"{ev}/job-12/b.tar.gz", 30), (f"{ev}/restore-3/c.tar.gz", 5), (f"{geri}/acilan/20261228-033000/full.dump", 9)):
            os.makedirs(os.path.dirname(yol), exist_ok=True)
            with open(yol, "wb") as f:
                f.write(b"x" * boy)
        with mock.patch.multiple(yn, EV_DIZINLERI=ev, GERI_DONUS=geri):
            bulunan = {(x["tur"], x["name"]): x["bytes"] for x in yn.diger(self.d)}
        self.assertEqual({("nokta", "nokta-20261229-033000.json"), ("other", "filebrowser-1.5.8-database.db"), ("home", "job-12"),
                          ("opened", "20261228-033000")}, set(bulunan))
        self.assertEqual((40, 100, 9), (bulunan["other", "filebrowser-1.5.8-database.db"], bulunan["home", "job-12"], bulunan["opened", "20261228-033000"]))


class SonSonuclar(unittest.TestCase):
    def test_kabuk_atamasi_guvenli(self):
        with tempfile.NamedTemporaryFile("w", suffix=".json") as f:
            json.dump({"full": {"at": 5, "ok": False, "message": "disk dolu'; rm -rf $(x)"}, "config": {"at": 0, "ok": True}, "files": 3}, f)
            f.flush()
            self.assertEqual(["full_AT=5 full_OK=0 full_MSG='disk dolu'\"'\"'; rm -rf $(x)'"], yn.durum(f.name))
        self.assertEqual([], yn.durum("/yok"))


if __name__ == "__main__":
    unittest.main()
