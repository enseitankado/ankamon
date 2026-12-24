# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""PowerShell 2.0 (Windows 7 / Server 2008 R2): başlatılamayan betik «bağlanılamadı» sayılmaz, BOM'lu CLIXML satırı gösterilmez."""

import os
import stat
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from ankamon.runner import stream  # noqa: E402


class _Olaylar:
    def __init__(self):
        self.satirlar = []

    def add(self, kind, text):
        self.satirlar.append((kind, text))

    def flush(self):
        pass


class EskiPowerShellTest(unittest.TestCase):
    def _calistir(self, betik: str) -> dict:
        with tempfile.TemporaryDirectory() as d:
            yol = os.path.join(d, "sshpass")
            with open(yol, "w", encoding="utf-8") as f:
                f.write("#!/bin/sh\n" + betik)
            os.chmod(yol, os.stat(yol).st_mode | stat.S_IXUSR)
            with mock.patch.dict(os.environ, {"PATH": d + ":/usr/bin:/bin"}):
                self.olaylar = _Olaylar()
                return stream.run({"ip": "192.0.2.1"}, "u", "p", body="x", env=None, timeout=20, events=self.olaylar, shell="powershell")

    def test_ayristirma_hatasi(self):
        r = self._calistir("""cat >&2 <<'S'
Invoke-Expression : You must provide a value expression on the right-hand side
    + CategoryInfo          : ParserError: (:) [Invoke-Expression], ParseExcep
   tion
    + FullyQualifiedErrorId : ExpectedValueExpression,Microsoft.PowerShell.Com
   mands.InvokeExpressionCommand
S
exit 1
""")
        self.assertEqual(r["status"], "failed")
        self.assertIn("PowerShell 2.0", r["output"])

    def test_baglanti_hatasi_degismedi(self):
        self.assertEqual(self._calistir("echo 'Connection refused' >&2; exit 255\n")["status"], "unreachable")

    def test_bomlu_clixml(self):
        self.assertEqual(stream.clixml_lines("\ufeff#< CLIXML"), [])


if __name__ == "__main__":
    unittest.main()
