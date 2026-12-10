# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""ankamon.meb_tls: MEB kökü yüklenince yalnız VERIFY_X509_STRICT kalkar, zincir/ad denetimi sürer; kök yoksa bağlam varsayılan kalır.

python3 -m unittest discover -s worker/tests"""

import os
import ssl
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon import meb_tls  # noqa: E402

CA = os.path.join(ROOT, "docker", "rootfs", "certs", "meb-ca.crt")


class MebTlsTest(unittest.TestCase):
    def test_ca_loaded_relaxes_only_strict_flag(self):
        ctx = meb_tls.context(CA)
        self.assertFalse(ctx.verify_flags & ssl.VERIFY_X509_STRICT)
        self.assertEqual(ctx.verify_mode, ssl.CERT_REQUIRED)
        self.assertTrue(ctx.check_hostname)
        self.assertTrue(any(c.get("subject") for c in ctx.get_ca_certs()))
        base = ssl.create_default_context().verify_flags & ~ssl.VERIFY_X509_STRICT
        self.assertEqual(ctx.verify_flags, base)

    def test_without_ca_context_is_default(self):
        ctx = meb_tls.context(os.path.join(ROOT, "olmayan-dizin", "meb-ca.crt"))
        self.assertEqual(ctx.verify_flags, ssl.create_default_context().verify_flags)
        self.assertEqual(ctx.verify_mode, ssl.CERT_REQUIRED)


if __name__ == "__main__":
    unittest.main()
