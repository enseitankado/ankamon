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

"""Sorun tespiti: betik oturum kabuğu zsh olan cihazda da sonuna dek çalışır; otomatik tarama uygulaması olmayan aileyi sıraya koymaz."""

import os
import shutil
import subprocess
import sys
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))
os.environ["PLATFORMS_DIR"] = os.path.join(ROOT, "platforms")
os.environ["EXT_DIR"] = "/nonexistent"

from ankamon.executor import diagnose  # noqa: E402
from ankamon.tasks import diagnose_schedule  # noqa: E402

# Eşleşmeyen jokerde betiği kesen oturum kabuğu: zsh; kurulu değilse aynı davranışla bash (failglob).
LOGIN_SHELL = [shutil.which("zsh"), "-f", "-c"] if shutil.which("zsh") else [shutil.which("bash"), "-O", "failglob", "-c"]
BODY = "for t in /yok-boyle-dizin/tpm[0-9]*; do\n  :\ndone\necho \"DG_EPOCH=5\"\n"


class DiagnoseShellTest(unittest.TestCase):
    def test_eslesmeyen_joker_betigi_kesmez(self):
        self.assertNotEqual(subprocess.run([*LOGIN_SHELL, BODY], capture_output=True).returncode, 0)  # sarılmadan kesiliyor

        def cihazda(cmd, env, timeout, marker, on_marker):
            s = subprocess.run([*LOGIN_SHELL, cmd[-1]], capture_output=True, timeout=20)
            return s.returncode, s.stdout, s.stderr

        with mock.patch.object(diagnose, "SCRIPT", BODY), mock.patch.object(diagnose.target_steps, "marked_run", cihazda):
            sonuc = diagnose._ssh({"ip": "192.0.2.10"}, "root", "x")
        self.assertEqual(sonuc["status"], "ok", sonuc)
        self.assertIn("DG_EPOCH=5\n", sonuc["output"])


class AutoDiagnoseFamilyTest(unittest.TestCase):
    def test_uygulamasi_olmayan_aile_siraya_konmaz(self):
        aileler = diagnose_schedule._auto_diagnose_families()
        self.assertIn("linux", aileler)
        self.assertNotIn("windows", aileler)

    def test_tarama_sorgusu_aileyi_suzer(self):
        conn = mock.MagicMock()
        conn.execute.return_value.fetchall.return_value = []
        with mock.patch.object(diagnose_schedule, "_interval", return_value=604800.0), \
                mock.patch.object(diagnose_schedule, "_resources", return_value={"load": 0, "mem": 1, "net": 0}):
            diagnose_schedule.run(conn)
        sql, params = conn.execute.call_args.args
        self.assertIn("device_os_family(b.id)", sql)
        self.assertEqual(params, ("linux", diagnose_schedule._auto_diagnose_families()))


if __name__ == "__main__":
    unittest.main()
