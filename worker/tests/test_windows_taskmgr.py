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

"""Windows görev yöneticisi (kullanıcı isteği 2026-12-14): ajan bulma, önyükleyicinin komut satırına sığması, perf kapısı ayrımı.
python3 -m unittest discover -s worker/tests"""

import base64
import os
import tempfile
import unittest
from unittest import mock

from ankamon import platforms
from ankamon.screen import taskmgr  # noqa: F401 — içe aktarma denetimi


ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


class TaskmgrAgentLookupTest(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.dict(os.environ, {"PLATFORMS_DIR": os.path.join(ROOT, "platforms"), "EXT_DIR": "/nonexistent"})
        patcher.start()
        self.addCleanup(patcher.stop)
        platforms._catalog = None
        self.addCleanup(setattr, platforms, "_catalog", None)

    def test_agent_lookup_skips_disabled_and_other_families(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, "windows", "taskmgr"))
            path = os.path.join(d, "windows", "taskmgr", "agent.ps1")
            open(path, "w").close()
            with mock.patch.dict(os.environ, {"EXT_DIR": d}):
                self.assertEqual(platforms.ext_taskmgr_agent("windows"), path)
                self.assertIsNone(platforms.ext_taskmgr_agent("windows", frozenset({"windows"})))
                self.assertIsNone(platforms.ext_taskmgr_agent("other"))
                self.assertIsNone(platforms.ext_taskmgr_agent("macos"))

    def test_bootstrap_fits_cmd_line(self):
        cmd, _ = platforms.powershell_agent("exit 0")
        self.assertLess(len(cmd), 8191)
        # cmd.exe yalnız ilk satırı çalıştırır; PowerShell onu yorum sayıp girdiyi iç sürece aktarır (vaka 2026-12-20).
        first, rest = cmd.split("\n", 1)
        self.assertTrue(first.startswith("# 2>nul & powershell "))
        self.assertIn("foreach ($x in $input)", rest)
        body = base64.b64decode(first.split("-EncodedCommand ", 1)[1].split()[0]).decode("utf-16-le")
        self.assertIn("ReadLine()", body)

    def test_script_is_split_into_short_lines(self):
        script = "Write-Output 'ç'\n" * 20000  # ~400 KB: tek satır olsaydı sshd iletmezdi
        _, data = platforms.powershell_agent(script)
        lines = data.split(b"\n")
        self.assertEqual(lines[-2:], [b"", b""])  # son parçanın \n'i + bitiş boş satırı
        chunks = lines[:-2]
        self.assertTrue(all(0 < len(c) <= platforms.POWERSHELL_LINE for c in chunks))
        self.assertGreater(len(chunks), 1)
        self.assertEqual(base64.b64decode(b"".join(chunks)).decode("utf-8"), script)

    def test_perf_gate_is_separate_from_taskmgr(self):
        # Ekranlar ▸ Başarım (/proc döngüsü) yalnız Linux; görev yöneticisi eklenti etkinken Windows'ta da var.
        self.assertTrue(platforms.function_supported("screen_perf", "linux"))
        self.assertFalse(platforms.function_supported("screen_perf", "windows"))
        self.assertTrue(platforms.function_supported("taskmgr", "linux"))


if __name__ == "__main__":
    unittest.main()
