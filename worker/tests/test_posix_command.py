# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Linux komut satırı: bash varsa bash, yoksa (Alpine) sh; çıktı, çıkış kodu, tırnaklar ve standart girdi korunur."""

import os
import shutil
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from ankamon.executor import session_family  # noqa: E402
from ankamon.runner import stream  # noqa: E402

SH = shutil.which("dash") or "/bin/sh"


class PosixCommandTest(unittest.TestCase):
    def kos(self, komut, bash=True, girdi=b""):
        """Komut, cihazdaki oturum kabuğu gibi `sh -c` ile; bash=False: PATH'te bash yok."""
        with tempfile.TemporaryDirectory() as d:
            for ad in ("cat", "mktemp", "rm", *(["bash"] if bash else [])):
                os.symlink(shutil.which(ad), os.path.join(d, ad))
            os.symlink(SH, os.path.join(d, "sh"))
            s = subprocess.run([SH, "-c", komut], input=girdi, capture_output=True, env={"PATH": d}, timeout=20)
            return s.returncode, s.stdout.decode()

    def test_bash_secilir_yoksa_sh(self):
        govde = 'echo "kabuk=${BASH_VERSION:+bash}"; echo "ad=$AD"; exit 7'
        for bash, ad in ((True, "bash"), (False, "")):
            komut, girdi = stream.remote_command(govde, {"AD": "Öğretmen'in \"PC\"si $x"})
            self.assertIsNone(girdi)
            kod, cikti = self.kos(komut, bash)
            self.assertEqual(kod, 7)
            self.assertIn(f"kabuk={ad}\n", cikti)
            self.assertIn("ad=Öğretmen'in \"PC\"si $x\n", cikti)

    def test_standart_girdiden_betik(self):
        for bash, ad in ((True, "bash"), (False, "")):
            kod, cikti = self.kos(session_family.BASH_COMMAND, bash, b'echo "kabuk=${BASH_VERSION:+bash}"; exit 3\n')
            self.assertEqual((kod, cikti), (3, f"kabuk={ad}\n"))


if __name__ == "__main__":
    unittest.main()
