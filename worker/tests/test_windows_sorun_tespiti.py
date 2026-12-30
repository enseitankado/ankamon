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

"""Windows'ta sorun tespiti (kullanıcı isteği 2026-12-30): betiğin satırlarından bulgular, ailenin seçilmesi ve otomatik tarama."""

import json
import os
import re
import sys
import time
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))
os.environ["PLATFORMS_DIR"] = os.path.join(ROOT, "platforms")
os.environ["EXT_DIR"] = os.path.join(ROOT, "ext")

from ankamon import platforms  # noqa: E402
from ankamon.executor import diagnose, hwfacts, session_family  # noqa: E402
from ankamon.tasks import diagnose_schedule  # noqa: E402

EKLENTI = os.path.join(ROOT, "ext", "windows")
GB = 1 << 30
SAGLAM = {
    "OS_NAME": "Microsoft Windows 11 Pro 24H2", "MEM_TOTAL": 16 * GB, "SWAP_TOTAL": 2 * GB, "DISK_TOTAL": 500 * GB, "DISK_ROTA": 0,
    "ROOT_TOTAL": 400 * GB, "ROOT_FREE": 200 * GB, "UPTIME": 3600,
    "SMART_JSON": json.dumps({"smart_status": {"passed": True}, "power_on_time": {"hours": 100}}),
    "DG_EVENTS": 1, "DG_IO_ERRORS": 0, "DG_IO_RETRY": 0, "DG_USB_IO_ERRORS": 0, "DG_BLUESCREEN": 0, "DG_OOM": 0, "DG_SLOWED": 0,
    "DG_HEAT_SHUTDOWN": 0, "DG_OS_BUILD": 26100, "DG_OS_EDITION": "Professional", "DG_OS_TYPE": 1, "DG_DRIVE": "C:", "DG_DIRTY": 0,
    "DG_REBOOT_REQUIRED": 0, "DG_UPG_COUNT": 0, "DG_UPG_SECURITY": 0, "DG_WU_CHECKED_AT": int(time.time()) - 3600, "DG_SENSOR_SERVER": 1,
}


def cikti(ek=(), sil=(), **degisen):
    satir = {**SAGLAM, **degisen}
    return "\n".join([f"{k}={v}" for k, v in satir.items() if k not in sil] + list(ek)) + "\n"


def bulgular(output, temps=None, fans=None, cpu15=None):
    modul = diagnose.family_module("windows")
    fl = {"mem_avg": 8 * GB, "mem_n": 5, "disk_avg": 250 * GB, "disk_n": 5, "temps": {"7": temps} if temps else {}, "temp_avg": 50.0, "temp_n": 5}
    hist = {"fans": fans or {}, "case_max24": None, "cpu15": cpu15}
    return modul.evaluate(diagnose, 7, hwfacts.parse(output), output, fl, hist)


def duzeyler(checks):
    return {c["title"]: c["level"] for c in checks}


@unittest.skipUnless(os.path.isfile(os.path.join(EKLENTI, "worker", "diagnose_family.py")), "Windows eklentisi yok")
class WindowsSorunTespitiTest(unittest.TestCase):
    def test_saglam_bilgisayarda_uyari_yok(self):
        checks = bulgular(cikti(), temps={"avg": 45.0, "max": 60.0, "n": 9})
        self.assertEqual([c for c in checks if c["level"] in ("warn", "bad")], [])
        self.assertEqual(duzeyler(checks)["Windows güncel"], "ok")
        self.assertEqual(duzeyler(checks)["Genel"], "ok")
        self.assertEqual([g for g in dict.fromkeys(c["group"] for c in checks)],
                         ["Donanım kapasitesi", "Disk sağlığı (SMART)", "İşlemci sıcaklığı", "Soğutma ve kasa", "Boş disk alanı",
                          "Yazılım güncellemeleri", "Sistem çalışma koşulları"])   # Linux'taki bölümler, aynı sırada

    def test_linuxa_ozgu_oneri_cikmaz(self):
        kotu = cikti(["DGF Spooler|Yazdırma Biriktiricisi|1066", "DGU 1|KB1"], sil=("SMART_JSON",), DG_IO_ERRORS=3, DG_IO_RETRY=2, DG_USB_IO_ERRORS=1,
                     DG_BLUESCREEN=1, DG_OOM=1, DG_SLOWED=4, DG_HEAT_SHUTDOWN=1, DG_DIRTY=1, DG_REBOOT_REQUIRED=1, DG_UPG_COUNT=9, DISK_ROTA=1,
                     MEM_TOTAL=2 * GB, SWAP_TOTAL=0, ROOT_FREE=GB, UPTIME=40 * 86400, DG_SENSOR_SERVER=0)
        metin = json.dumps(bulgular(kotu, cpu15=95.0), ensure_ascii=False)
        self.assertNotRegex(metin, r"systemctl|journalctl|\bapt\b|dpkg|zram|fsck|çekirdek uygulama|Kök dosya|smartmontools|Web terminal")

    def test_disk_olaylari_ayri_duzeyde(self):
        d = duzeyler(bulgular(cikti(DG_IO_ERRORS=2, DG_IO_RETRY=5, DG_USB_IO_ERRORS=1)))
        self.assertEqual(d["Disk hataları (son 7 gün)"], "bad")
        self.assertEqual(d["Disk gecikmeleri (son 7 gün)"], "warn")
        self.assertEqual(d["USB bellek / harici disk hataları (son 7 gün)"], "warn")

    def test_gunluk_okunamazsa_soylenir(self):
        self.assertEqual(duzeyler(bulgular(cikti(DG_EVENTS=0)))["Olay günlüğü"], "info")

    def test_mavi_ekran(self):
        bir = [c for c in bulgular(cikti(DG_BLUESCREEN=1, DG_BLUESCREEN_LAST="29.12.2026 10:15|0x0000009f")) if c["title"].startswith("Mavi")][0]
        self.assertEqual(bir["level"], "warn")
        self.assertIn("Son: 29.12.2026 10:15, hata kodu 0x0000009f.", bir["detail"])
        self.assertEqual(duzeyler(bulgular(cikti(DG_BLUESCREEN=3)))["Mavi ekran (son 7 gün)"], "bad")

    def test_hiz_siniri_yalniz_sicaksa_isinma(self):
        self.assertIn("Isıdan yavaşlatma", duzeyler(bulgular(cikti(DG_SLOWED=3), temps={"avg": 55.0, "max": 88.0, "n": 9})))
        d = duzeyler(bulgular(cikti(DG_SLOWED=3)))
        self.assertNotIn("Isıdan yavaşlatma", d)
        self.assertEqual(d["İşlemci hızı sınırlanmış"], "info")

    def test_bos_alan(self):
        self.assertEqual(duzeyler(bulgular(cikti(ROOT_FREE=40 * GB)))["Windows sürücüsü (C:)"], "warn")
        self.assertEqual(duzeyler(bulgular(cikti(ROOT_FREE=5 * GB)))["Windows sürücüsü (C:)"], "bad")
        self.assertEqual(duzeyler(bulgular(cikti(ROOT_FREE=0)))["Windows sürücüsü (C:)"], "bad")   # dolu disk «okunamadı» değil
        self.assertEqual(duzeyler(bulgular(cikti(sil=("ROOT_TOTAL", "ROOT_FREE"))))["Windows sürücüsü (C:)"], "info")

    def test_guncellemeler(self):
        c = [c for c in bulgular(cikti(["DGU 1|2026-12 Toplu Güncelleştirme (KB1)", "DGU 0|.NET"], DG_UPG_COUNT=3, DG_UPG_SECURITY=1))
             if c["title"] == "Bekleyen güncellemeler"][0]
        self.assertEqual(c["level"], "warn")
        self.assertIn("3 güncelleme bekliyor (1 güvenlik güncellemesi): 2026-12 Toplu Güncelleştirme (KB1); .NET ve 1 güncelleme daha.", c["detail"])
        self.assertEqual(duzeyler(bulgular(cikti(sil=("DG_UPG_COUNT",))))["Bekleyen güncellemeler"], "info")
        self.assertEqual(duzeyler(bulgular(cikti(DG_WU_CHECKED_AT=int(time.time()) - 30 * 86400)))["Windows güncel"], "info")
        d = duzeyler(bulgular(cikti(sil=("DG_UPG_COUNT",), DG_WU_OFF=1)))
        self.assertEqual(d["Windows Update kapalı"], "warn")
        self.assertNotIn("Bekleyen güncellemeler", d)

    def test_destegi_biten_surum(self):
        ad = "Windows sürümünün desteği bitti"
        self.assertEqual(duzeyler(bulgular(cikti(DG_OS_BUILD=7601)))[ad], "warn")
        self.assertEqual(duzeyler(bulgular(cikti(DG_OS_BUILD=19045)))[ad], "info")
        for haric in ({"DG_OS_EDITION": "EnterpriseS"}, {"DG_OS_EDITION": "IoTEnterpriseS"}, {"DG_OS_TYPE": 3}, {"DG_OS_BUILD": 22631}):
            self.assertNotIn(ad, duzeyler(bulgular(cikti(**{"DG_OS_BUILD": 19044, **haric}))), haric)

    def test_servisler(self):
        c = [c for c in bulgular(cikti(["DGF gupdate|Google Güncelleme|5", "DGF Spooler|Yazdırma Biriktiricisi|1066", "DGF X|X|2"]))
             if c["title"] == "Başarısız servisler"][0]
        self.assertEqual(c["detail"], "Yazdırma Biriktiricisi (Spooler), X")

    def test_fan(self):
        def fan(ek, fans=None, **kw):
            return [(c["title"], c["level"]) for c in bulgular(cikti(ek, **kw), fans=fans) if c["group"] == "Soğutma ve kasa" and "an" in c["title"][:14]][0]
        self.assertEqual(fan(["DGS nct67_lhm fan1_input 900"]), ("İşlemci fanı", "ok"))
        self.assertEqual(fan(["DGS nct67_lhm fan1_input 0"], {"fan1": 1100.0}), ("Fan durmuş", "bad"))
        self.assertEqual(fan(["DGS asus_ec fan1_input 0"], {"fan1": 2500.0}), ("İşlemci fanı", "ok"))   # dizüstünde duran fan arıza değil
        self.assertEqual(fan([]), ("İşlemci fanı", "info"))

    def test_acpi_bolgesi_kasa_sicakligi_degil(self):
        c = [c for c in bulgular(cikti(["DGS thermal_thermal_zone0 temp1_input 71000"])) if c["title"] == "Kasa içi sıcaklık"][0]
        self.assertEqual(c["level"], "info")
        conn = mock.MagicMock()
        diagnose.history(conn, 7, **diagnose.family_module("windows").HISTORY)
        self.assertEqual(conn.execute.call_args_list[1].args[1], ("7", False))

    def test_adimlar_betikle_ayni(self):
        betik = session_family.script_body("diagnose", "windows")
        self.assertNotRegex(betik, r"(?m)^# @ekle [a-z0-9_]+[ \t]*$")
        modul = diagnose.family_module("windows")
        isaret = {int(n): ad for n, ad in re.findall(r"^'@@STEP (\d+) (.*)'$", betik, re.M)}
        isaret.update({int(n): ad for n, ad in re.findall(r"^TespitAdimi (\d+) '(.*)'$", betik, re.M)})
        self.assertEqual(isaret, {i: ad for i, ad in enumerate(modul.STEPS) if 0 < i < len(modul.STEPS) - 1})
        self.assertEqual(diagnose.step_count("windows"), len(modul.STEPS))
        self.assertEqual(diagnose.step_count("linux"), diagnose.STEP_COUNT)

    def test_calistirma_ve_rapor(self):
        gorulen = {}

        def cihazda(cmd, env, timeout, marker, on_marker, input_bytes):
            gorulen.update(cmd=cmd[-1], timeout=timeout, girdi=input_bytes)
            on_marker("5 Olay günlüğü")
            return 0, cikti(DG_IO_ERRORS=1).encode(), b""

        conn, adim = mock.MagicMock(), mock.MagicMock()
        cihaz = {"device_id": 7, "ip": "192.0.2.10", "family": "windows", "disabled": frozenset()}
        with mock.patch.object(diagnose.target_steps, "marked_run", cihazda), mock.patch.object(diagnose, "fleet", return_value={
                "mem_avg": None, "mem_n": 0, "disk_avg": None, "disk_n": 0, "temps": {}, "temp_avg": None, "temp_n": 0}), \
                mock.patch.object(diagnose, "history", return_value={"fans": {}, "case_max24": None, "cpu15": None}), \
                mock.patch.object(hwfacts, "store") as yaz:
            sonuc = diagnose.run(conn, cihaz, "yonetici", "x", steps=adim)
        self.assertEqual((sonuc["status"], json.loads(sonuc["output"])["level"]), ("ok", "bad"))
        self.assertLess(len(gorulen["cmd"]), 8000)   # betik komut satırında değil, standart girdide
        self.assertTrue(all(len(satir) <= platforms.POWERSHELL_LINE for satir in gorulen["girdi"].split(b"\n")))
        self.assertEqual(yaz.call_args.args[2]["os_name"], "Microsoft Windows 11 Pro 24H2")
        adim.step.assert_any_call("Olay günlüğü", index=5)

    def test_yarim_cikti_eldeki_bilgiyi_silmez(self):
        cihaz = {"device_id": 7, "ip": "192.0.2.10", "family": "windows"}
        with mock.patch.object(diagnose.target_steps, "marked_run", return_value=(0, b"", b"")), mock.patch.object(hwfacts, "store") as yaz:
            self.assertEqual(diagnose.run(mock.MagicMock(), cihaz, "y", "x")["status"], "failed")
        yaz.assert_not_called()

    def test_eklenti_kapaliysa_windows_atlanir(self):
        kapali = frozenset({"windows"})
        self.assertEqual(diagnose_schedule._auto_diagnose_families(), ["linux", "windows"])
        self.assertEqual(diagnose_schedule._auto_diagnose_families(kapali), ["linux"])
        with mock.patch.object(diagnose, "_ssh") as ssh:
            sonuc = diagnose.run(mock.MagicMock(), {"device_id": 7, "ip": "192.0.2.10", "family": "windows", "disabled": kapali}, "y", "x")
        self.assertEqual(sonuc["status"], "skipped")
        ssh.assert_not_called()

    def test_anlik_yoklama_windowsta_calistirilmaz(self):
        """Sorun tespiti Windows'a açılırken sh betiği kullanan anlık yoklama (anomaly_scan) Windows'a gitmemeli."""
        self.assertTrue(platforms.job_supported("diagnose", "windows"))
        self.assertFalse(platforms.job_supported("anomaly_scan", "windows"))
        self.assertTrue(platforms.job_supported("anomaly_scan", "linux"))


if __name__ == "__main__":
    unittest.main()
