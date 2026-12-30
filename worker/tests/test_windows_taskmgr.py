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
import sys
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

    def test_bootstrap_avoids_net45_console_reader(self):
        # .NET 4'ün Windows 6.x'teki konsol okuyucusu ~32 KB'tan uzun betikte takılıyordu (Server 2012 R2 2026-12-24, Windows 7 +
        # PowerShell 5.1 2026-12-27), Windows 10'da da ara sıra (7/20, 2026-12-30): .NET 4 olan her sürümde tutamaç doğrudan okunur.
        boot = platforms.POWERSHELL_BOOT
        self.assertIn("if ([Environment]::Version.Major -ge 4) {", boot)
        self.assertNotIn("OSVersion", boot)
        self.assertIn("ConsoleInputHandle", boot)
        self.assertIn("if (!$i) { $i = [Console]::OpenStandardInput() }", boot)

    def test_script_is_split_into_short_lines(self):
        script = "Write-Output 'ç'\n" * 20000  # ~400 KB: tek satır olsaydı sshd iletmezdi
        _, data = platforms.powershell_agent(script)
        lines = data.split(b"\n")
        self.assertEqual(lines[-2:], [b"", b""])  # son parçanın \n'i + bitiş boş satırı
        chunks = lines[:-2]
        self.assertTrue(all(0 < len(c) <= platforms.POWERSHELL_LINE for c in chunks))
        self.assertGreater(len(chunks), 1)
        self.assertEqual(base64.b64decode(b"".join(chunks)).decode("utf-8"), script)

    def test_perf_is_supported_on_windows(self):
        # Ekranlar ▸ Başarım Windows'ta da (kullanıcı isteği 2026-12-20): ajan eklentide, satırları /proc döngüsüyle aynı.
        with mock.patch.dict(os.environ, {"EXT_DIR": os.path.join(ROOT, "ext")}):
            self.assertIsNotNone(platforms.ext_perf_agent("windows"))
            self.assertIsNone(platforms.ext_perf_agent("windows", {"windows"}))   # eklenti kapalı → köprü 4031
            self.assertIsNone(platforms.ext_perf_agent("linux"))


class PerfFrameTest(unittest.TestCase):
    """Windows ajanının gerçek cihazdan alınmış çerçevesi Linux çözümleyicisinden geçer (screen/perf.py)."""

    @staticmethod
    def _frame(user, system, idle, irq):
        return (f"cpu {user} 0 {system} {idle} 0 {irq} 0 0|cpu0 {user} 0 {system} {idle} 0 {irq} 0 0|MemTotal: 16697168 kB|"
                "MemFree: 2577232 kB|Buffers: 38980 kB|Cached: 7874012 kB|SwapTotal: 2490368 kB|SwapFree: 2423132 kB|U 557965|"
                "L 1.80 1.75 1.70 2/1058 0|P 138").split("|")

    def test_message(self):
        with mock.patch.dict(sys.modules, {} if "tornado" in sys.modules else {"tornado": mock.MagicMock(),
                                                                              "tornado.websocket": mock.MagicMock()}):
            from ankamon.screen import perf
        msg = perf._message(perf._parse(self._frame(100, 50, 1000, 10)), perf._parse(self._frame(130, 60, 1055, 15)))  # noqa: SLF001
        self.assertEqual(msg["cpus"], [[30.0, 0.0, 15.0, 0.0]])
        self.assertEqual(msg["cpu"], 45.0)
        self.assertEqual(msg["mem"], {"total": 16697168, "used": 6206944, "buffers": 38980, "cache": 7874012})
        self.assertEqual(msg["swap"]["used"], 67236)
        self.assertEqual((msg["load"], msg["running"], msg["threads"], msg["tasks"], msg["uptime"]),
                         ([1.8, 1.75, 1.7], 2, 1058, 138, 557965))


if __name__ == "__main__":
    unittest.main()
