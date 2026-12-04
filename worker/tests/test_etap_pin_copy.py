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

"""Yönet ▸ PIN anahtarları (executor/etap_pin_copy.py): birleştirme seçenekleri, karşılaştırma, cihaz yanıtı doğrulama ve cihaz
programının kendisi (geçici dizinde, sahte /etc yollarıyla — gerçek cihaza ve /etc'ye dokunmaz).
python3 -m unittest discover -s worker/tests"""

import base64
import json
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.executor import etap_pin_copy as E  # noqa: E402

SRC = {"ali": "AAAA", "veli": "BBBB", "@ogretmenler": "CCCC"}
DST = {"ali": "AAAA", "veli": "XXXX", "ayse": "DDDD"}


class MergeTest(unittest.TestCase):
    def test_add_only_keeps_different(self):
        new, r = E.merge_pins(DST, SRC, overwrite=False, exact=False)
        self.assertEqual(new, {"ali": "AAAA", "veli": "XXXX", "ayse": "DDDD", "@ogretmenler": "CCCC"})
        self.assertEqual(r["added"], ["@ogretmenler"])
        self.assertEqual(r["kept"], ["veli"])
        self.assertEqual(r["same"], ["ali"])
        self.assertEqual(r["changed"], [])
        self.assertEqual(r["removed"], [])

    def test_overwrite_replaces_different_keeps_extra(self):
        new, r = E.merge_pins(DST, SRC, overwrite=True, exact=False)
        self.assertEqual(new, {"ali": "AAAA", "veli": "BBBB", "ayse": "DDDD", "@ogretmenler": "CCCC"})
        self.assertEqual(r["changed"], ["veli"])
        self.assertEqual(r["removed"], [])

    def test_exact_is_identical_copy(self):
        new, r = E.merge_pins(DST, SRC, overwrite=False, exact=True)
        self.assertEqual(new, SRC)
        self.assertEqual(r["removed"], ["ayse"])
        self.assertEqual(r["changed"], ["veli"])

    def test_missing_file(self):
        new, r = E.merge_pins(None, {"ali": "AAAA"}, overwrite=False, exact=False)
        self.assertEqual(new, {"ali": "AAAA"})
        self.assertEqual(r["added"], ["ali"])


class CompareTest(unittest.TestCase):
    def test_categories(self):
        salt = E.new_salt()
        src = {"keys": SRC}
        hashes = E.source_hashes(src, salt)
        target = {"hashes": {k: E._hash(salt, v) for k, v in DST.items()}}
        diff = E.compare(hashes, target)
        self.assertEqual(diff, {"same": ["ali"], "differ": ["veli"], "missing": ["@ogretmenler"], "extra": ["ayse"]})

    def test_untrusted_names_dropped(self):
        diff = E.compare({"ali": "x"}, {"hashes": {"ali": "x", "../etc": "y", "A B": "z", 5: "q"}})
        self.assertEqual(diff["extra"], [])
        self.assertEqual(diff["same"], ["ali"])


class ParseTest(unittest.TestCase):
    def test_read_validates(self):
        src = E.parse_read({"etap": True, "pin_auth": True, "pin_file": "var",
                            "keys": {"ali": "JBSWY3DPEHPK3PXP", "bad name": "AAAA", "veli": "has space", "@grp": "ABC="},
                            "known": ["ali", "nobody", "@grp"]})
        self.assertEqual(sorted(src["keys"]), ["@grp", "ali"])
        self.assertEqual(src["known"], ["@grp", "ali"])
        self.assertTrue(src["etap"])

    def test_read_bad_state(self):
        self.assertEqual(E.parse_read({"pin_file": "x"})["pin_file"], "bozuk")
        self.assertFalse(E.parse_read({"etap": "yes"})["etap"])

    def test_selection(self):
        src = {"keys": dict(SRC)}
        self.assertEqual(E.selection(src, None, False), SRC)
        self.assertEqual(E.selection(src, ["ali", "yok"], False), {"ali": "AAAA"})
        self.assertEqual(E.selection(src, ["ali"], True), SRC)  # birebir: hepsi

    def test_report_lines_have_no_values(self):
        lines = E.report_lines({"report": {"added": ["ali"], "changed": ["veli"], "removed": [], "kept": [], "same": ["x"]},
                                "written": True, "backup": E.BACKUP_FILE, "pin_auth": False})
        text = "\n".join(lines)
        self.assertIn("1 anahtar eklendi: ali", text)
        self.assertIn("PIN ile giriş kapalı", text)
        for value in SRC.values():
            self.assertNotIn(value, text)

    def test_source_summary_has_no_values(self):
        summary = E.source_summary({"pin_auth": True, "pin_file": "var", "keys": dict(SRC), "known": ["ali"]})
        dumped = json.dumps(summary)
        for value in SRC.values():
            self.assertNotIn(value, dumped)
        self.assertEqual([k["name"] for k in summary["keys"] if k["known"]], ["ali"])


class DeviceProgramTest(unittest.TestCase):
    """Cihaz programı gerçek python3'te: /etc yolları geçici dizine çevrilir."""

    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="etap-pin-test-")
        self.otp = os.path.join(self.dir, "otp-secrets.json")
        self.osrel = os.path.join(self.dir, "os-release")
        with open(self.osrel, "w") as f:
            f.write('NAME="Pardus"\nID=pardus\nVARIANT="ETAP"\n')

    def run_program(self, params):
        text = E._program(params).decode()
        text = (text.replace("/etc/otp-secrets.json", self.otp).replace("/etc/os-release", self.osrel)
                .replace("/run/ankamon-otp-secrets.lock", os.path.join(self.dir, "lock")))
        proc = subprocess.run([sys.executable, "-B", "-"], input=text.encode(), capture_output=True, timeout=30)
        self.assertEqual(proc.returncode, 0, proc.stderr.decode())
        return json.loads(proc.stdout)

    def write_file(self, data):
        with open(self.otp, "w") as f:
            json.dump(data, f)

    def test_program_compiles(self):
        compile(E._program({"op": "read"}).decode(), "<cihaz>", "exec")

    def test_read_scan_write_cycle(self):
        self.write_file(DST)
        read = self.run_program({"op": "read"})
        self.assertEqual(read["keys"], DST)
        self.assertEqual(read["pin_file"], "var")
        salt = E.new_salt()
        scan = self.run_program({"op": "scan", "salt": base64.b64encode(salt).decode(), "hlen": 24, "names": sorted(SRC)})
        self.assertEqual(E.compare(E.source_hashes({"keys": SRC}, salt), scan)["differ"], ["veli"])
        res = self.run_program({"op": "write", "set": SRC, "overwrite": False, "exact": False})
        self.assertTrue(res["ok"])
        self.assertEqual(res["report"]["added"], ["@ogretmenler"])
        with open(self.otp) as f:
            self.assertEqual(json.load(f)["veli"], "XXXX")  # korundu
        self.assertEqual(os.stat(self.otp).st_mode & 0o777, 0o600)
        with open(self.otp + ".ankamon-onceki") as f:
            self.assertEqual(json.load(f), DST)  # önceki dosya yedekte
        res = self.run_program({"op": "write", "set": SRC, "overwrite": False, "exact": True})
        with open(self.otp) as f:
            self.assertEqual(json.load(f), SRC)
        self.assertEqual(res["report"]["removed"], ["ayse"])

    def test_no_change_does_not_touch_file(self):
        self.write_file(SRC)
        before = os.stat(self.otp).st_mtime_ns
        res = self.run_program({"op": "write", "set": SRC, "overwrite": True, "exact": False})
        self.assertNotIn("written", res)
        self.assertEqual(os.stat(self.otp).st_mtime_ns, before)
        self.assertFalse(os.path.exists(self.otp + ".ankamon-onceki"))

    def test_broken_file_only_exact(self):
        with open(self.otp, "w") as f:
            f.write("{bozuk")
        res = self.run_program({"op": "write", "set": SRC, "overwrite": True, "exact": False})
        self.assertEqual(res.get("error"), "bozuk")
        res = self.run_program({"op": "write", "set": SRC, "overwrite": False, "exact": True})
        self.assertTrue(res["written"])
        with open(self.otp) as f:
            self.assertEqual(json.load(f), SRC)

    def test_not_etap_refuses(self):
        with open(self.osrel, "w") as f:
            f.write('NAME="Debian"\n')
        res = self.run_program({"op": "write", "set": SRC, "overwrite": True, "exact": True})
        self.assertFalse(res["etap"])
        self.assertFalse(os.path.exists(self.otp))


if __name__ == "__main__":
    unittest.main()
