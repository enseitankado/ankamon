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

"""Hazır komutun cihaz kaydına yazdırdığı değerler: executor/action_records.py, executor/boot_settings.py ve satırları toplayan
runner/stream.py. Gerçek cihaz ve veritabanı gerekmez (sshpass ve bağlantı sahtedir)."""

import json
import os
import stat
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from ankamon.executor import action_records, boot_settings  # noqa: E402
from ankamon.runner import stream  # noqa: E402


class _Baglanti:
    def __init__(self, hata=None):
        self.sorgular, self.hata = [], hata

    def execute(self, sql, degerler=None):
        self.sorgular.append((sql, degerler))
        if self.hata:
            raise self.hata


class _Olaylar:
    def __init__(self):
        self.satirlar = []

    def add(self, kind, text):
        self.satirlar.append((kind, text))

    def flush(self):
        pass


def satir(**k):
    return "##KAYIT " + json.dumps({"record": "boot_settings", **k})


class AcilisSirasiOzeti(unittest.TestCase):
    def test_ozet(self):
        for sira, beklenen in ((["disk", "usb", "cd", "network"], "disk"), (["disk", "cd", "network", "usb"], "disk_network"),
                               (["usb", "disk"], "usb"), (["network", "usb", "disk"], "network"), (["disk"], "disk_only"),
                               (["disk", "cd"], "disk"), (["cd", "disk"], "cd"), (["other", "disk"], "other")):
            with self.subTest(sira=sira):
                self.assertEqual(boot_settings.classify(sira), beklenen)


class KayitTest(unittest.TestCase):
    def kaydet(self, *satirlar, tanim=("boot_settings",), hata=None):
        b = _Baglanti(hata)
        action_records.store(b, 7, 42, "Açılış sırasını oku", list(tanim) if tanim is not None else None, satirlar)
        yazilan = [s for s in b.sorgular if "netscan_state" not in s[0]]
        self.assertEqual(len(b.sorgular) - len(yazilan), 1 if yazilan and not hata else 0)     # yazıldıysa liste bir kez tazelenir
        return yazilan

    def test_teyit_edilen_deger_yazilir_bekleyen_kalkar(self):
        (sql, d), = self.kaydet(satir(setting="boot_order", state="verified", devices=["usb", "disk", "usb"]))
        self.assertEqual((d["boot_order"], d["boot_devices"], d["boot_order_job"], d["boot_order_source"], d["device"]),
                         ("usb", ["usb", "disk"], 42, "Açılış sırasını oku", 7))
        self.assertIn("boot_order_at = now()", sql)
        self.assertIn("pending = b.pending - %(key)s::text", sql)

    def test_bekleyen_ve_iptal_teyitli_degere_dokunmaz(self):
        for s in (satir(setting="boot_order", state="pending", value="network"), satir(setting="wol", state="cancelled")):
            (sql, _), = self.kaydet(s)
            self.assertNotRegex(sql, r"(boot_order|boot_devices|wol|timed_power_on)(_at|_job|_source)? =")

    def test_wol_ve_saat(self):
        (_, d), = self.kaydet(satir(setting="wol", state="verified", value=False))
        self.assertIs(d["wol"], False)
        (_, d), = self.kaydet(satir(setting="timed_power_on", state="verified",
                                    value={"on": True, "time": "07:45", "days": [5, 1, 1], "armed": True, "fazla": "x"}))
        self.assertEqual(json.loads(d["timed_power_on"]), {"on": True, "time": "07:45", "days": [1, 5], "armed": True})
        (_, d), = self.kaydet(satir(setting="timed_power_on", state="verified", value={"on": False, "time": "x"}))
        self.assertEqual(json.loads(d["timed_power_on"]), {"on": False})

    def test_gecersiz_kayit_atlanir(self):
        kotu = [satir(setting="boot_order", state="verified", devices=[]), satir(setting="boot_order", state="verified", devices=["disk", "x"]),
                satir(setting="boot_order", state="verified", devices=[["disk"]]), satir(setting="boot_order", state="verified"),
                satir(setting="boot_order", state="pending", value="bozuk"), satir(setting="wol", state="verified", value="evet"),
                satir(setting="timed_power_on", state="verified", value={"on": True, "time": "25:00"}),
                satir(setting="timed_power_on", state="verified", value={"on": True, "time": "07:45", "days": [0]}),
                satir(setting="ad; DROP", state="verified", value=1), satir(setting="wol", state="bilinmeyen", value=True),
                "##KAYIT {bozuk", "##KAYIT []", '##KAYIT {"record": "baska"}', '##KAYIT {"record": ["boot_settings"]}']
        self.assertEqual(self.kaydet(*kotu), [])

    def test_bildirilmeyen_tur_yazamaz(self):
        s = satir(setting="wol", state="verified", value=True)
        for tanim in ((), None, ("baska",)):
            self.assertEqual(self.kaydet(s, tanim=tanim), [])

    def test_kayit_hatasi_ve_bozuk_satir_isi_bozmaz(self):
        with self.assertLogs("ankamon.executor.action_records", "ERROR"):
            self.kaydet(satir(setting="wol", state="verified", value=True), hata=RuntimeError("bağlantı koptu"))
        self.assertEqual(len(self.kaydet("##KAYIT {bozuk", satir(setting="wol", state="verified", value=True))), 1)


class SatirToplama(unittest.TestCase):
    def calistir(self, betik):
        with tempfile.TemporaryDirectory() as d:
            yol = os.path.join(d, "sshpass")
            with open(yol, "w", encoding="utf-8") as f:
                f.write("#!/bin/sh\necho __ANKAMON_READY__\n" + betik)
            os.chmod(yol, os.stat(yol).st_mode | stat.S_IXUSR)
            with mock.patch.dict(os.environ, {"PATH": d + ":/usr/bin:/bin"}):
                self.olaylar = _Olaylar()
                return stream.run({"ip": "192.0.2.1"}, "u", "p", body="x", env=None, timeout=20, events=self.olaylar)

    def test_kayit_satiri_toplanir_sonuca_girmez(self):
        r = self.calistir("echo merhaba; echo '##KAYIT {\"record\": \"boot_settings\"}'; echo '##BASKA {\"a\": 1}'; echo '##KAYIT {\"a\": 1}' >&2\n")
        self.assertEqual(r["records"], ['##KAYIT {"record": "boot_settings"}'])
        self.assertNotIn("boot_settings", r["output"])
        self.assertIn(("data", '##KAYIT {"record": "boot_settings"}'), self.olaylar.satirlar)

    def test_baglanti_yarida_koparsa_o_ana_kadarki_satirlar_kalir(self):
        r = self.calistir("echo '##KAYIT {\"record\": \"boot_settings\"}'; exit 255\n")
        self.assertEqual((r["status"], len(r["records"])), ("failed", 1))

    def test_sayi_siniri(self):
        r = self.calistir("i=0; while [ $i -lt 80 ]; do echo '##KAYIT {\"a\": 1}'; i=$((i+1)); done\n")
        self.assertEqual(len(r["records"]), action_records.MAX_RECORDS)


if __name__ == "__main__":
    unittest.main()
