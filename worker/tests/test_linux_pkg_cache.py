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

"""Linux paket önbelleği: Debian sürüm karşılaştırması, ilişki ayrıştırma, bağımlılık kapanışı, cihaz bilgisinden hedef.
python3 -m unittest discover -s worker/tests"""

import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.executor import linux_pkg_cache_index as ix  # noqa: E402
from ankamon.executor import linux_pkg_cache_targets as lpt  # noqa: E402

INDEX = """\
Package: openssh-server
Version: 1:9.2p1-2+deb12u10
Pre-Depends: init-system-helpers (>= 1.54~)
Depends: openssh-client (= 1:9.2p1-2+deb12u10), debconf (>= 0.5) | debconf-2.0, libssl3 (>= 3.0.19)
Description: secure shell
 uzun açıklama satırı

Package: openssh-client
Version: 1:9.2p1-2+deb12u10
Depends: libssl3 (>= 3.0.19),
 libc6 (>= 2.36)

Package: init-system-helpers
Version: 1.65.2+deb12u1
Depends: usrmerge | usr-is-merged

Package: usrmerge
Version: 37~deb12u1
Depends: perl:any

Package: usr-is-merged
Version: 37~deb12u1

Package: cdebconf
Version: 0.270
Provides: debconf-2.0

Package: libssl3
Version: 3.0.18-1~deb12u2

Package: libc6
Version: 2.36-9+deb12u14

Package: ethtool
Version: 1:6.1-1
Depends: libc6 (>= 2.34), libmnl0 (>= 1.0.3-4~)

Package: libmnl0
Version: 1.0.4-3
"""

SECURITY = """\
Package: libssl3
Version: 3.0.22-1~deb12u2
Depends: libc6:any (>= 2.34)
"""


class VersionTest(unittest.TestCase):
    def test_order(self):
        cases = [
            ("1.0", "1.0", 0), ("1.0~rc1", "1.0", -1), ("1.0", "1.0+b1", -1), ("1:1.0", "2.0", 1),
            ("2.36-9+deb12u14", "2.36-9+deb12u7", 1), ("3.0.22-1~deb12u2", "3.0.18-1~deb12u2", 1),
            ("1.0-1", "1.0", 1), ("1.0a", "1.0", 1), ("1.0~~", "1.0~", -1), ("10", "9", 1), ("0:1", "1", 0),
            ("1.54~", "1.54", -1), ("1.2.3-1ubuntu0.1", "1.2.3-1", 1),
        ]
        for a, b, want in cases:
            got = ix.compare_versions(a, b)
            self.assertEqual((got > 0) - (got < 0), want, f"{a} ? {b}")

    def test_satisfies(self):
        self.assertTrue(ix.satisfies("1.65.2", ">=", "1.54~"))
        self.assertFalse(ix.satisfies("3.0.18-1", ">=", "3.0.19"))
        self.assertTrue(ix.satisfies("1.0", "<<", "1.1"))
        self.assertTrue(ix.satisfies("1.0", None, None))


class RelationTest(unittest.TestCase):
    def test_parse(self):
        self.assertEqual(ix.parse_relations("a (>= 1) | b, c:any, d (<< 2:3~)"),
                         [[("a", ">=", "1"), ("b", None, None)], [("c", None, None)], [("d", "<<", "2:3~")]])


class ClosureTest(unittest.TestCase):
    def best(self):
        best = {}
        ix.merge_best(best, INDEX.splitlines(keepends=True), 0)
        ix.merge_best(best, SECURITY.splitlines(keepends=True), 1)
        return best

    def test_highest_version_kept(self):
        best = self.best()
        self.assertEqual(best["libssl3"].version, "3.0.22-1~deb12u2")
        self.assertEqual(best["libssl3"].source, 1)
        self.assertIn("libc6 (>= 2.36)", best["openssh-client"].relations)   # devam satırı

    def test_closure(self):
        chosen, problems = ix.closure(self.best(), ["openssh-server", "ethtool"])
        self.assertEqual(set(chosen), {"openssh-server", "openssh-client", "init-system-helpers", "usr-is-merged",
                                       "cdebconf", "libssl3", "libc6", "ethtool", "libmnl0"})
        self.assertEqual(problems, [])

    def test_unsatisfiable_reported(self):
        best = self.best()
        best["libssl3"] = best["libssl3"]._replace(version="3.0.18-1~deb12u2")
        _chosen, problems = ix.closure(best, ["openssh-server", "nope"])
        self.assertIn("nope: depolarda yok", problems)
        self.assertTrue(any("libssl3 (>= 3.0.19)" in p for p in problems))

    def test_stanzas(self):
        st = next(ix.stanzas(INDEX.splitlines(keepends=True)))
        self.assertEqual(ix.field(st, "Version"), "1:9.2p1-2+deb12u10")
        self.assertEqual(st[-1], " uzun açıklama satırı")


class TargetTest(unittest.TestCase):
    def test_from_new_facts(self):
        self.assertEqual(lpt.target_from_facts({"os_id": "pardus", "os_codename": "etap-yirmiuc", "dpkg_arch": "amd64"}),
                         ("pardus", "etap-yirmiuc", "amd64"))

    def test_from_old_facts(self):
        self.assertEqual(lpt.target_from_facts({"os_name": "Pardus ETAP GNU/Linux 23 (yirmiuc)", "arch": "x86_64"}),
                         ("pardus", "etap-yirmiuc", "amd64"))
        self.assertEqual(lpt.target_from_facts({"os_name": "Debian GNU/Linux 12 (bookworm)", "arch": "aarch64"}),
                         ("debian", "bookworm", "arm64"))
        self.assertEqual(lpt.target_from_facts({"os_name": "Ubuntu 24.04.1 LTS", "arch": "x86_64"}), ("ubuntu", "noble", "amd64"))
        self.assertEqual(lpt.target_from_facts({"os_name": "Raspbian GNU/Linux 12 (bookworm)", "arch": "aarch64"}),
                         ("raspbian", "bookworm", "armhf"))

    def test_rejects_unsafe(self):
        self.assertIsNone(lpt.target_from_facts({"os_id": "../x", "os_codename": "bookworm", "dpkg_arch": "amd64"}))
        self.assertIsNone(lpt.target_from_facts({"os_id": "debian", "os_codename": "bookworm", "dpkg_arch": "sparc"}))
        self.assertIsNone(lpt.target_from_facts({"os_name": "Microsoft Windows 10 Pro"}))

    def test_sources(self):
        self.assertIsNone(lpt.sources_for("linuxmint", "wilma", "amd64"))
        etap = lpt.sources_for("pardus", "etap-yirmiuc", "amd64")
        self.assertEqual([(s.base, s.suite) for s in etap][2], ("depo.etap.org.tr/pardus", "yirmiuc-deb"))
        self.assertEqual(lpt.companion_archs(("pardus", "etap-yirmiuc", "amd64")), ("i386",))
        self.assertEqual(lpt.companion_archs(("debian", "bookworm", "amd64")), ())


if __name__ == "__main__":
    unittest.main()
