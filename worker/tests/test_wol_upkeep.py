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

"""«Uzaktan açmayı (WoL) açık tut» (kullanıcı isteği 2026-12-30; göç 146): adımların bulunması ve sırası, model süzgeci, sonuçların
birleştirilmesi, BIOS'un önce tek cihazda denenmesi. Cihaza bağlanılmaz, veritabanı sahtedir.
python3 -m unittest discover -s worker/tests"""

import glob
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("PLATFORMS_DIR", os.path.join(ROOT, "platforms"))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.executor import jobs, wol_upkeep as wu  # noqa: E402

FAZ2 = {"os_name": "Pardus GNU/Linux 23 (ETAP)", "motherboard_model": "VESTEL 14MB37C1", "bios_version": "L0.30"}
BASKA = {"os_name": "Pardus GNU/Linux 23 (ETAP)", "motherboard_model": "VESTEL 14MB37C1", "bios_version": "L0.31"}
OK = {"status": "ok", "rc": 0, "output": "tamam"}
YOK = {"status": "failed", "rc": 2, "output": "desteklenmiyor"}
HATA = {"status": "failed", "rc": 1, "output": "olmadı"}
KAPALI = {"status": "unreachable", "rc": None, "output": "bağlanılamadı"}


def _action(root, *parts, spec, scripts=("run.sh",)):
    d = os.path.join(root, *parts)
    os.makedirs(d)
    with open(os.path.join(d, "action.json"), "w", encoding="utf-8") as f:
        json.dump(spec, f)
    for name in scripts:
        open(os.path.join(d, name), "w").close()


class _Conn:
    """devices.facts, device_boot_settings.wol sorgularına yanıt veren, yazılanları yutan sahte bağlantı."""

    def __init__(self, facts, known_on=()):
        self.facts, self.known_on = facts, known_on

    def execute(self, sql, _args=()):
        rows = []
        if sql.startswith("SELECT id, facts"):
            rows = [{"id": k, "facts": v} for k, v in self.facts.items()]
        elif "device_boot_settings" in sql:
            rows = [{"device_id": k} for k in self.known_on]
        return mock.Mock(fetchall=lambda: rows)


class Senaryo(unittest.TestCase):
    """Sahte çekirdek ve eklenti dizinleriyle: BIOS adımı eklentide (order 10), işletim sistemi adımı çekirdekte (order 20)."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="ankamon-wol-")
        self.addCleanup(tmp.cleanup)
        self.actions, self.ext = os.path.join(tmp.name, "actions"), os.path.join(tmp.name, "ext")
        _action(self.actions, "os-adimi", spec={"title": "İşletim sistemi", "wol_upkeep": {"order": 20}}, scripts=("run.sh", "run.ps1"))
        _action(self.actions, "ilgisiz", spec={"title": "İlgisiz"})
        _action(self.ext, "marka", "actions", "bios-adimi", spec={
            "title": "BIOS", "os_match": "etap", "tools": ["arac"],
            "wol_upkeep": {"order": 10, "values": {"DURUM": "ac"}, "devices": [{"board": "14MB37C1", "bios": "L0.30"}]}})
        for p in (mock.patch.object(wu, "ACTIONS_DIR", self.actions), mock.patch.dict(os.environ, {"EXT_DIR": self.ext}),
                  mock.patch.object(wu.tools, "ensure", return_value={"path": "x"}),
                  mock.patch.object(wu.whoami, "dynamic_concurrency", return_value=4)):
            p.start()
            self.addCleanup(p.stop)

    def yurut(self, facts, yanit, known_on=(), families=None, disabled=frozenset()):
        """yanit(cihaz, işlem) → sonuç. Döner: (cihaz sonuçları, çağrılar [(cihaz, işlem, değerler, araçlar)], genel satırlar, iş)."""
        cagri, kilit, satir = [], threading.Lock(), []

        def run_action(_c, t, _family, _ev, action, values, prepared):
            with kilit:
                cagri.append((t["device_id"], action, values, sorted(prepared)))
            return action, yanit(t["device_id"], action)

        job, results = {"id": 1, "type": wu.JOB_TYPE, "params": {}}, {}
        targets = [{"device_id": i, "ip": "192.0.2.%d" % i, "mac": None, "name": "c%d" % i} for i in facts]
        conn = _Conn(facts, known_on)
        general = mock.Mock(add=lambda kind, text: satir.append(text))
        wu.run(conn, job, targets, {i: "c%d" % i for i in facts}, results, families or {i: "linux" for i in facts}, disabled, general,
               access=("root", "x"), run_action=run_action, write_one=lambda *_a: None, open_conn=lambda: conn, close_conn=lambda _c: None,
               new_events=lambda _c, _i: mock.Mock())
        return results, cagri, satir, job

    def test_once_bios_sonra_isletim_sistemi(self):
        sonuc, cagri, _, _ = self.yurut({1: FAZ2}, lambda *_a: OK)
        self.assertEqual(cagri, [(1, "bios-adimi", {"DURUM": "ac"}, ["arac"]), (1, "os-adimi", {}, [])])
        self.assertEqual(sonuc[1]["status"], "ok")

    def test_desteklenmeyen_modelde_bios_hic_baslamaz(self):
        for facts in (BASKA, dict(FAZ2, os_name="Debian GNU/Linux 12"), dict(FAZ2, motherboard_model="X14MB37C1")):
            with self.subTest(facts=facts):
                sonuc, cagri, _, _ = self.yurut({1: facts}, lambda *_a: OK)
                self.assertEqual([c[1] for c in cagri], ["os-adimi"])
                self.assertEqual(sonuc[1]["status"], "ok")

    def test_modeli_bilinmeyen_once_okunur(self):
        """Yeni eklenen cihaz: donanım bilgisi işin içinde okunur; okunamazsa BIOS'a dokunulmaz."""
        for yanit, beklenen in (({"status": "ok", "output": json.dumps(FAZ2)}, ["bios-adimi", "os-adimi"]), (KAPALI, ["os-adimi"])):
            with self.subTest(beklenen=beklenen), mock.patch.object(wu.hwfacts, "query", return_value=yanit), \
                    mock.patch.object(wu.hwfacts, "store") as yaz:
                _, cagri, _, _ = self.yurut({1: {}}, lambda *_a: OK)
                self.assertEqual([c[1] for c in cagri], beklenen)
                self.assertEqual(yaz.called, len(beklenen) == 2)

    def test_bios_basarisiz_olsa_da_isletim_sistemi_calisir(self):
        sonuc, cagri, _, _ = self.yurut({1: FAZ2}, lambda _i, a: HATA if a == "bios-adimi" else OK)
        self.assertEqual([c[1] for c in cagri], ["bios-adimi", "os-adimi"])
        self.assertEqual((sonuc[1]["status"], sonuc[1]["rc"]), ("failed", 1))

    def test_desteklenmiyor_hata_degildir(self):
        sonuc, _, _, job = self.yurut({1: FAZ2, 2: FAZ2}, lambda i, a: OK if (i, a) == (1, "os-adimi") else YOK)
        self.assertEqual([sonuc[i]["status"] for i in (1, 2)], ["ok", "skipped"])
        conn = mock.Mock()
        self.assertEqual(jobs._write_results(conn, job, sonuc, []), "1/1 cihazda başarılı · 1 atlandı (desteklenmiyor)")
        self.assertEqual(conn.execute.call_args[0][1][0], "done")
        jobs._write_results(conn, job, {2: sonuc[2]}, [])
        self.assertEqual(conn.execute.call_args[0][1][0], "done", "yalnız desteklenmeyen cihaz: iş başarısız sayılmaz")

    def test_ulasilamayan(self):
        self.assertEqual(self.yurut({1: FAZ2}, lambda *_a: KAPALI)[0][1]["status"], "unreachable")

    def test_birlestirme(self):
        """BIOS adımı bekletilmiş ve ulaşılamayan cihaz «başarısız» değil «ulaşılamadı»dır; uzun çıktıda özet satırları kesilmez."""
        for turler, beklenen in ((("held", "unreachable"), "unreachable"), (("held", "ok"), "ok"), (("held", "unsupported"), "skipped"),
                                 (("ok", "unreachable"), "failed"), (("unsupported", "ok"), "ok"), ((), "skipped")):
            with self.subTest(turler=turler):
                self.assertEqual(wu.combine([("adım", t, {}) for t in turler])["status"], beklenen)
        self.assertTrue(wu.combine([("adım", "ok", {"output": "x" * 20000})])["output"].startswith("adım: tamam"))

    def test_modelde_once_tek_cihaz_sonra_otekiler(self):
        """İlk cihazın BIOS adımı bitmeden aynı modelden başka cihaz başlamaz; bilinen «açık» cihaz denemeye seçilmez."""
        ilk, surerken = [], []
        sayac = {"n": 0}

        def yanit(i, action):
            if action == "bios-adimi":
                if not ilk:
                    ilk.append(i)
                    sayac["n"] = 1
                    threading.Event().wait(0.2)
                    surerken.append(sayac["n"])
                else:
                    sayac["n"] += 1
            return OK
        sonuc, cagri, _, _ = self.yurut({i: FAZ2 for i in range(1, 7)}, yanit, known_on=(1, 2, 3, 4, 5))
        self.assertEqual((ilk, surerken), ([6], [1]))
        self.assertEqual({r["status"] for r in sonuc.values()}, {"ok"})
        self.assertEqual(sum(c[1] == "bios-adimi" for c in cagri), 6)

    def test_ilk_cihazda_basarisizsa_otekilerin_biosuna_yazilmaz(self):
        sonuc, cagri, _, _ = self.yurut({i: FAZ2 for i in range(1, 6)}, lambda _i, a: HATA if a == "bios-adimi" else OK)
        self.assertEqual(sum(c[1] == "bios-adimi" for c in cagri), 1)
        self.assertEqual(sum(c[1] == "os-adimi" for c in cagri), 5)
        self.assertEqual(sorted(r["status"] for r in sonuc.values()), ["failed"] + ["ok"] * 4)
        self.assertTrue(any("bekletildi" in r["output"] for r in sonuc.values()))

    def test_ilk_cihaz_kapaliysa_siradaki_denenir(self):
        ilk = []

        def yanit(i, action):
            if action == "bios-adimi" and not ilk:
                ilk.append(i)
            return KAPALI if ilk and i == ilk[0] else OK
        sonuc, _, _, _ = self.yurut({i: FAZ2 for i in range(1, 5)}, yanit)
        self.assertEqual(sorted(r["status"] for r in sonuc.values()), ["ok"] * 3 + ["unreachable"])

    def test_arac_hazirlanamazsa(self):
        with mock.patch.object(wu.tools, "ensure", side_effect=wu.tools.ToolError("indirilemedi")):
            sonuc, cagri, _, _ = self.yurut({1: FAZ2}, lambda *_a: OK)
        self.assertEqual([c[1] for c in cagri], ["os-adimi"])
        self.assertIn("indirilemedi", sonuc[1]["output"])
        self.assertEqual(sonuc[1]["status"], "failed")

    def test_kapali_eklentinin_adimi_yok(self):
        _, cagri, _, _ = self.yurut({1: FAZ2}, lambda *_a: OK, disabled=frozenset({"marka"}))
        self.assertEqual([c[1] for c in cagri], ["os-adimi"])

    def test_windowsta_yalniz_isletim_sistemi_ve_adimsiz_aile(self):
        sonuc, cagri, _, _ = self.yurut({1: FAZ2, 2: {}}, lambda *_a: OK, families={1: "windows", 2: "macos"})
        self.assertEqual([c[:2] for c in cagri], [(1, "os-adimi")])
        self.assertEqual(sonuc[2]["status"], "skipped")


class DepodakiAdimlar(unittest.TestCase):
    """Gerçek action.json'lar: çekirdeğin işletim sistemi adımı; BIOS'a yazan her adım modele bağlı ve daha önce."""

    def test_adimlar(self):
        with mock.patch.object(wu, "ACTIONS_DIR", os.path.join(ROOT, "actions")), \
                mock.patch.dict(os.environ, {"EXT_DIR": os.path.join(ROOT, "ext")}):
            steps = wu.load_steps()
        self.assertIn("wake-on-lan", [s["action"] for s in steps])
        os_order = next(s["order"] for s in steps if s["action"] == "wake-on-lan")
        for s in steps:
            if s["action"].startswith("bios-"):
                with self.subTest(adim=s["action"]):
                    self.assertTrue(s["devices"], "BIOS'a yazan adım bütün cihazlara açık olamaz")
                    self.assertLess(s["order"], os_order)

    def test_linux_betigi_cikis_kodlari(self):
        """Desteklenmiyor → 2, gerçek hata → 1; sözdizimi geçerli."""
        path = os.path.join(ROOT, "actions", "wake-on-lan", "run.sh")
        self.assertEqual(subprocess.run(["bash", "-n", path], capture_output=True).returncode, 0)
        with open(path, encoding="utf-8") as f:
            body = f.read()
        for line in body.splitlines():
            if "DESTEKLENMİYOR" in line:
                self.assertNotIn("exit 1", line)
        self.assertEqual(len(re.findall(r"exit 2\b", body)), 4)

    def test_cekirdek_wol_tek_gorev(self):
        """Göç görevi bir kez ve etkin ekler; Ayarlar anahtarı aynı satırı kullanır."""
        with open(glob.glob(os.path.join(ROOT, "db", "migrations", "*_wol_upkeep.sql"))[0], encoding="utf-8") as f:
            sql = f.read()
        self.assertRegex(sql, r"açık tut', true, 'wol_upkeep'")
        self.assertIn("'interval', (current_date + time '00:30')::timestamptz, 4 * 60", sql)


if __name__ == "__main__":
    unittest.main()
