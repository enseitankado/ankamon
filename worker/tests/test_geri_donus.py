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

"""Yedeğe dönüş motorunun veri kaybettirebilecek karar noktaları (kullanıcı isteği 2026-12-29, kurtarma sağlamlığı denetimi). Veritabanı ve
servisler sahtedir; uçtan uca denemeler yalıtılmış konteynerde yapılır."""

import os
import shutil
import tempfile
import time
import unittest
from unittest import mock

from ankamon.restorepoint import RestoreError, databases, datadirs, engine, extdata, lockbox, offsite, status


def journal(**kw) -> dict:
    return {"id": "x1", "damga": "20261229-033000", "kapsam": "hepsi", "baslik": "Her şey", "evre": "takas", "adimlar": [], "ileti": "", "sonuc": {},
            "programlar": [], "dizinler": [], "anahtar": False, "takas": False, "sakla": False} | kw


class Motor(unittest.TestCase):
    def setUp(self):
        self.calls: list[str] = []
        for name in ("swap_back", "drop_side", "drop_previous", "keep_previous", "drop_kept"):
            self.patch(databases, name, lambda *a, n=name, **k: self.calls.append(n))
        for name in ("swap_back", "clean", "keep_old", "drop_kept"):
            self.patch(datadirs, name, lambda *a, n=name, **k: self.calls.append("dizin:" + n))
        self.patch(databases, "names", lambda: {"ankamon"})
        self.patch(databases, "leftovers", lambda: True)
        self.patch(datadirs, "kept_since", lambda: None)
        self.patch(engine, "open_up", lambda programs: self.calls.append("ac"))
        self.patch(engine.subprocess, "run", lambda *a, **k: None)
        self.patch(status, "write_json", lambda *a, **k: None)
        self.patch(extdata, "committed", lambda run_id: False)
        self.data = journal()
        self.patch(engine, "journal", lambda: self.data)
        self.patch(engine, "engine_alive", lambda data: False)
        self.patch(engine, "try_lock", lambda path: mock.Mock())

    def patch(self, target, name, value):
        p = mock.patch.object(target, name, value)
        p.start()
        self.addCleanup(p.stop)

    def test_takas_baslamadiysa_eski_veritabani_yerine_konmaz(self):
        """Önceki dönüşten artakalan ankamon_onceki, bu işin hatasında canlının yerine geçmemeli."""
        engine.roll_back(status.Progress(self.data), "hata")
        self.assertNotIn("swap_back", self.calls)
        self.assertEqual("geri-alindi", self.data["evre"])

    def test_takas_basladiysa_geri_alinir(self):
        self.data["takas"] = True
        engine.roll_back(status.Progress(self.data), "hata")
        self.assertIn("swap_back", self.calls)

    def test_bittikten_sonraki_hata_geri_alma_baslatmaz(self):
        def finished(p, point, req):
            p.phase("bitti", "oldu")
            raise RuntimeError("sonradan")
        self.patch(engine, "_run_all", finished)
        self.patch(engine.points, "Point", lambda *a: None)
        self.patch(engine.Progress, "begin", classmethod(lambda cls, req, title: status.Progress(self.data)))
        self.patch(engine, "_wait_lock", lambda p: mock.Mock())
        self.data["takas"] = True
        engine.start({"kapsam": "hepsi", "kaynak": "yerel", "damga": "20261229-033000"})
        self.assertEqual("bitti", self.data["evre"])
        self.assertEqual([], self.calls)

    def test_sonraki_islerin_hatasi_birbirini_durdurmaz(self):
        self.patch(lockbox, "phrase", mock.Mock(side_effect=RestoreError("okunamadı")))
        self.patch(engine.subprocess, "run", mock.Mock(side_effect=engine.subprocess.TimeoutExpired("x", 30)))
        with mock.patch("ankamon.restorepoint.overview.write") as write:
            engine._afterwards(status.Progress(self.data), "eski parola")
        self.assertTrue(write.called)
        self.assertIn("drop_previous", self.calls)

    def test_geri_alinamayan_is_acilista_yeniden_denenir(self):
        self.data |= {"evre": "geri-alinamadi", "takas": True, "ileti": "neden"}
        engine.recover_boot()
        self.assertIn("swap_back", self.calls)
        self.assertEqual(("geri-alindi", "neden"), (self.data["evre"], self.data["ileti"]))

    def test_geri_alinamamisken_yeni_donus_baslamaz(self):
        self.data["evre"] = "geri-alinamadi"
        self.patch(engine, "_claim", None)
        self.patch(engine, "active", lambda data=None: False)
        with self.assertRaisesRegex(RestoreError, "yarım kaldı"):
            engine.claim()

    def test_kaydedilen_eklenti_donusu_geri_alinmaz(self):
        self.patch(extdata, "committed", lambda run_id: True)
        for call in (lambda: engine.roll_back(status.Progress(self.data), "hata"), engine.recover_boot):
            self.calls.clear()
            self.data |= {"kapsam": "destek", "baslik": "Destek", "evre": "takas"}
            call()
            self.assertEqual("bitti", self.data["evre"])
            self.assertNotIn("dizin:swap_back", self.calls)

    def test_postgres_beklenir(self):
        answers = iter([databases.psycopg.OperationalError("kapalı")] * 3 + [{"ankamon"}])

        def names():
            a = next(answers)
            if isinstance(a, Exception):
                raise a
            return a
        self.patch(databases, "names", names)
        self.patch(engine.time, "sleep", lambda s: None)
        engine.roll_back(status.Progress(self.data), "hata")
        self.assertEqual("geri-alindi", self.data["evre"])

    def test_artiklar_silinir_ama_saklanacaklar_saklanir(self):
        self.data["evre"] = "bitti"
        engine.sweep()
        self.assertEqual(["drop_previous", "drop_side", "dizin:clean"], self.calls)
        self.calls.clear()
        self.data["sakla"] = True
        engine.sweep()
        self.assertEqual(["keep_previous", "dizin:keep_old", "drop_previous", "drop_side", "dizin:clean"], self.calls)
        self.assertFalse(self.data["sakla"])

    def test_suren_iste_supurme_yok(self):
        for phase in ("hazirlik", "takas", "acilis", "geri-alinamadi"):
            self.data["evre"] = phase
            engine.sweep()
        self.assertEqual([], self.calls)

    def test_saklanan_eski_veriler_suresi_dolunca_silinir(self):
        self.data["evre"] = "bitti"
        self.patch(databases, "leftovers", lambda: False)
        for days, expected in ((6, False), (8, True)):
            self.patch(datadirs, "kept_since", lambda d=days: time.time() - d * 86400)
            engine.sweep()
            self.assertEqual(expected, "drop_kept" in self.calls)

    def test_guvenlik_noktasi_yalniz_onayla_atlanir(self):
        failed = mock.Mock(returncode=1, stderr="invalid page in block 7", stdout="")
        self.patch(engine.subprocess, "run", lambda *a, **k: failed)
        self.patch(databases, "_env", dict)
        p = status.Progress(self.data | {"evre": "hazirlik"})
        with self.assertRaises(RestoreError):
            engine.safety_point(p)
        self.assertTrue(p.data["sonuc"]["yedeksiz_olur"])
        self.assertFalse(p.data["sakla"])
        engine.safety_point(p, required=False)
        self.assertTrue(p.data["sakla"])


class Dizinler(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.d)
        for name, sub in (("DATA", "data"), ("NEW", "is/yeni"), ("OLD", "is/onceki"), ("UNDONE", "is/geri-alinan"), ("KEPT", "saklanan")):
            p = mock.patch.object(datadirs, name, f"{self.d}/{sub}")
            p.start()
            self.addCleanup(p.stop)

    def write(self, path, text):
        os.makedirs(os.path.dirname(f"{self.d}/{path}"), exist_ok=True)
        with open(f"{self.d}/{path}", "w", encoding="utf-8") as f:
            f.write(text)

    def read(self, path):
        with open(f"{self.d}/{path}", encoding="utf-8") as f:
            return f.read()

    def test_yer_degistirir_ve_geri_alir(self):
        self.write("data/tls/ca.key", "şimdiki")
        self.write("is/yeni/tls/ca.key", "yedekteki")
        self.write("is/yeni/yenidizin/a", "yalnız yedekte")
        datadirs.swap_in(["tls", "yenidizin"])
        self.assertEqual("yedekteki", self.read("data/tls/ca.key"))
        for _ in range(2):   # yinelenebilir
            datadirs.swap_back(["tls", "yenidizin"])
            self.assertEqual("şimdiki", self.read("data/tls/ca.key"))
            self.assertFalse(os.path.exists(f"{self.d}/data/yenidizin"))

    def test_is_dizini_silinmisse_canliya_dokunmaz(self):
        self.write("data/tls/ca.key", "canlı")
        with self.assertLogs("ankamon.restorepoint", "ERROR"):
            datadirs.swap_back(["tls"])
        self.assertEqual("canlı", self.read("data/tls/ca.key"))

    def test_eski_dizinler_saklanir(self):
        self.write("is/onceki/tls/ca.key", "eski")
        datadirs.keep_old()
        datadirs.keep_old()   # yarıda kalıp yinelenirse saklanan silinmez
        self.assertEqual("eski", self.read("saklanan/tls/ca.key"))


class Kopya(unittest.TestCase):
    def due(self, stamp, state):
        helper = mock.Mock(son_saglam=lambda d, k: {"damga": stamp} if stamp else None)
        with mock.patch.object(lockbox, "load", lambda: {"hedef": {"tur": "smb"}, "parola": "x", "set": "s1"}), \
                mock.patch.object(offsite, "read_json", lambda p: state), mock.patch.object(offsite.points, "helper", lambda: helper):
            return offsite.due()

    def test_orada_olan_yeniden_gonderilmez(self):
        state = {"son_damga": "20261229-033000", "set": "s1", "noktalar": [{"damga": "20261229-033000"}, {"damga": "20261228-033000"}]}
        self.assertIsNone(self.due("20261229-033000", state))
        self.assertIsNone(self.due("20261228-033000", state))   # en yenisi sonradan bozuk çıktı
        self.assertEqual("20261230-033000", self.due("20261230-033000", state))
        self.assertEqual("20261229-033000", self.due("20261229-033000", state | {"set": "eski"}))   # kurtarma parolası değişti

    def test_eski_parola_zayif_diye_reddedilmez(self):
        with mock.patch.object(lockbox, "load", dict), mock.patch.object(lockbox, "save") as save, \
                mock.patch.object(lockbox.ssh_trust, "ensure_keys"), mock.patch.object(lockbox.ssh_key_jobs, "recovery_save"), \
                mock.patch.object(lockbox, "obscure", lambda t: t):
            with self.assertRaises(RestoreError):
                lockbox.set_phrase("ankamonankamon")
            lockbox.set_phrase("ankamonankamon", chosen=False)
        self.assertTrue(save.called)


if __name__ == "__main__":
    unittest.main()
