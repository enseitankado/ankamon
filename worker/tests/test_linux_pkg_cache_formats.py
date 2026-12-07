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

"""Linux paket önbelleğinin deb dışı biçimleri (rpm/apk/pacman): sürüm karşılaştırması, zengin bağımlılık, dizin ayrıştırma
ve yazma, bağımlılık kapanışı, paket anahtarı. python3 -m unittest discover -s worker/tests"""

import gzip
import io
import os
import sys
import tarfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.executor import linux_pkg_cache_formats as fm  # noqa: E402
from ankamon.executor import linux_pkg_cache_multi as multi  # noqa: E402

PRIMARY = """<?xml version="1.0" encoding="UTF-8"?>
<metadata xmlns="http://linux.duke.edu/metadata/common" xmlns:rpm="http://linux.duke.edu/metadata/rpm" packages="3">
<package type="rpm">
  <name>openssh-server</name>
  <arch>x86_64</arch>
  <version epoch="0" ver="8.7p1" rel="38.el9"/>
  <checksum type="sha256" pkgid="YES">aa11</checksum>
  <size package="470000" installed="1000000" archive="1000000"/>
  <location xml:base="https://mirror.example/9/BaseOS/x86_64/os/" href="Packages/openssh-server-8.7p1-38.el9.x86_64.rpm"/>
  <format>
    <rpm:sourcerpm>openssh-8.7p1-38.el9.src.rpm</rpm:sourcerpm>
    <rpm:provides><rpm:entry name="openssh-server" flags="EQ" epoch="0" ver="8.7p1" rel="38.el9"/></rpm:provides>
    <rpm:requires>
      <rpm:entry name="openssh" flags="EQ" epoch="0" ver="8.7p1" rel="38.el9"/>
      <rpm:entry name="rpmlib(CompressedFileNames)" flags="LE" epoch="0" ver="3.0.4" rel="1" pre="1"/>
      <rpm:entry name="(pam-ssh if systemd)"/>
      <rpm:entry name="libc.so.6(GLIBC_2.34)(64bit)"/>
      <rpm:entry name="/bin/sh"/>
    </rpm:requires>
    <file>/usr/sbin/sshd</file>
  </format>
</package>
<package type="rpm">
  <name>openssh</name>
  <arch>x86_64</arch>
  <version epoch="0" ver="8.7p1" rel="38.el9"/>
  <checksum type="sha256" pkgid="YES">bb22</checksum>
  <size package="400000"/>
  <location href="Packages/openssh-8.7p1-38.el9.x86_64.rpm"/>
  <format><rpm:sourcerpm>openssh-8.7p1-38.el9.src.rpm</rpm:sourcerpm></format>
</package>
<package type="rpm">
  <name>openssh</name>
  <arch>i686</arch>
  <version epoch="0" ver="8.7p1" rel="38.el9"/>
  <checksum type="sha256" pkgid="YES">cc33</checksum>
  <size package="400000"/>
  <location href="Packages/openssh-8.7p1-38.el9.i686.rpm"/>
  <format/>
</package>
</metadata>
"""


def pkg(name, version="1-1", requires=(), provides=(), group="", size=1, priority=0, install_if=()):
    return fm.Pkg(name=name, version=version, arch="x86_64", requires=tuple(requires), provides=tuple(provides),
                  install_if=tuple(install_if), group=group or name, href=f"{name}.rpm", size=size,
                  checksum=("sha256", "00"), source=0, priority=priority)


class VersionTests(unittest.TestCase):
    def test_rpmvercmp(self):
        cases = [
            ("1.0", "1.0", 0), ("1.0", "1.0.1", -1), ("2.0", "10", -1), ("001", "1", 0),
            ("1.0~rc1", "1.0", -1), ("1.0~rc1", "1.0~rc2", -1), ("1.0^git1", "1.0", 1), ("1.0^git1", "1.0.1", -1),
            ("1.a", "1.1", -1), ("8.7p1", "8.7p2", -1), ("9.6p1", "8.7p1", 1), ("1.0_1", "1.0.1", 0),
        ]
        for a, b, want in cases:
            with self.subTest(a=a, b=b):
                self.assertEqual(fm.rpmvercmp(a, b), want)
                self.assertEqual(fm.rpmvercmp(b, a), -want)

    def test_compare_evr(self):
        self.assertEqual(fm.compare_evr("1:1.0-1", "2.0-1"), 1)           # dönem önce gelir
        self.assertEqual(fm.compare_evr("8.7p1-38.el9", "8.7p1-40.el9"), -1)
        self.assertEqual(fm.compare_evr("9.9p1-1", "9.9p1"), 0)            # yayımı olmayan taraf: yayım yok sayılır

    def test_merge_best(self):
        best = {}
        a, b = pkg("x", "1.0-1"), pkg("x", "1.0-2")
        fm.merge_best("rpm", best, [b, a])
        self.assertEqual(best["x"].version, "1.0-2")
        # apk: sonraki kaynak kazanır (dizinde ad başına tek sürüm)
        old, new = pkg("y", "2.0-r0")._replace(source=0), pkg("y", "1.0-r0")._replace(source=1)
        fm.merge_best("apk", best, [old, new])
        self.assertEqual(best["y"].version, "1.0-r0")


class RichDepTests(unittest.TestCase):
    def test_rich_names(self):
        self.assertEqual(fm.rich_names("(foo or bar)"), ["foo", "bar"])
        self.assertEqual(fm.rich_names("(pam-ssh if systemd)"), ["pam-ssh"])
        self.assertEqual(fm.rich_names("(a if b else c)"), ["a", "c"])
        self.assertEqual(fm.rich_names("(x >= 1.0 with x < 2)"), ["x", "x"])
        self.assertEqual(fm.rich_names("(glibc(x86-64) and (libz unless musl))"), ["glibc(x86-64)", "libz"])


class RpmTests(unittest.TestCase):
    def test_rpm_packages(self):
        pkgs = list(fm.rpm_packages(io.BytesIO(PRIMARY.encode()), 0, {"x86_64", "noarch"}))
        self.assertEqual([p.name for p in pkgs], ["openssh-server", "openssh"])   # i686 süzülür
        s = pkgs[0]
        self.assertEqual(s.version, "8.7p1-38.el9")
        self.assertEqual(s.requires, ("openssh", "pam-ssh", "libc.so.6(GLIBC_2.34)(64bit)", "/bin/sh"))
        self.assertIn("/usr/sbin/sshd", s.provides)
        self.assertEqual(s.group, "openssh-8.7p1-38.el9.src.rpm")
        self.assertEqual(s.checksum, ("sha256", "aa11"))
        self.assertEqual(s.size, 470000)

    def test_blocks_roundtrip(self):
        blocks = list(fm.rpm_blocks(io.BytesIO(PRIMARY.encode())))
        head = blocks[0]
        self.assertEqual(head[0], "")
        keys = [k for k, _ in blocks[1:]]
        self.assertEqual(keys, ["openssh-server|8.7p1-38.el9|x86_64", "openssh|8.7p1-38.el9|x86_64", "openssh|8.7p1-38.el9|i686"])
        local = fm.rpm_block_local(blocks[1][1], "p/openssh-server.rpm")
        self.assertIn('<location href="p/openssh-server.rpm"/>', local)
        self.assertNotIn("xml:base", local)
        xml = fm.rpm_primary_xml(head[1], [local])
        self.assertIn(b'packages="1"', xml)
        again = list(fm.rpm_packages(io.BytesIO(xml), 0, {"x86_64"}))
        self.assertEqual([(p.name, p.href) for p in again], [("openssh-server", "p/openssh-server.rpm")])

    def test_repomd(self):
        xml = b"<metadata/>"
        gz = gzip.compress(xml)
        md = fm.rpm_repomd(gz, xml, "repodata/primary.xml.gz", 1700000000)
        href, algo, digest, size = fm.repomd_primary(md)
        self.assertEqual((href, algo, size), ("repodata/primary.xml.gz", "sha256", len(gz)))
        self.assertEqual(len(digest), 64)


def apkindex_targz(text: str) -> bytes:
    """APKINDEX.tar.gz benzeri: imza akışı + dizin akışı, art arda iki gzip."""
    def tar_bytes(name, data, end):
        info = tarfile.TarInfo(name)
        info.size = len(data)
        raw = info.tobuf(tarfile.USTAR_FORMAT) + data + b"\0" * (-len(data) % 512)
        return raw + (b"\0" * 1024 if end else b"")   # imza kesiminde tar sonu yok: arşiv dizin akışında sürer
    return (gzip.compress(tar_bytes(".SIGN.RSA.alpine.rsa.pub", b"imza", False))
            + gzip.compress(tar_bytes("APKINDEX", text.encode(), True)))
    return gzip.compress(tar_bytes(".SIGN.RSA.alpine.rsa.pub", b"imza")) + gzip.compress(tar_bytes("APKINDEX", text.encode()))


APKINDEX = """C:Q1abc=
P:openssh-server
V:9.9_p2-r0
A:x86_64
S:400000
o:openssh
D:openssh-keygen>=9 so:libc.musl-x86_64.so.1 !openssh-server-pam
p:cmd:sshd

C:Q1def=
P:openssh-server-common-openrc
V:9.9_p2-r0
A:x86_64
S:2000
o:openssh
i:openssh-server-common openrc
k:10
"""


class ApkTests(unittest.TestCase):
    def test_blocks_and_package(self):
        st = list(fm.apk_blocks(io.BytesIO(apkindex_targz(APKINDEX))))
        self.assertEqual(len(st), 2)
        p = fm.apk_package(st[0], 1)
        self.assertEqual((p.name, p.version, p.size, p.group), ("openssh-server", "9.9_p2-r0", 400000, "openssh"))
        self.assertEqual(p.requires, ("openssh-keygen", "so:libc.musl-x86_64.so.1"))   # çakışma (!) bağımlılık değildir
        self.assertEqual(p.provides, ("cmd:sshd",))
        self.assertEqual(p.href, "openssh-server-9.9_p2-r0.apk")
        q = fm.apk_package(st[1], 1)
        self.assertEqual(q.install_if, ("openssh-server-common", "openrc"))
        self.assertEqual(q.priority, 10)


DESC = """%FILENAME%
openssh-10.2p1-1-x86_64.pkg.tar.zst

%NAME%
openssh

%BASE%
openssh

%VERSION%
10.2p1-1

%CSIZE%
1500000

%SHA256SUM%
ABCDEF

%ARCH%
x86_64

%DEPENDS%
glibc
krb5>=1.21
libxcrypt
"""


class PacmanTests(unittest.TestCase):
    def test_package_and_db_roundtrip(self):
        p = fm.pacman_package(DESC, 0)
        self.assertEqual((p.name, p.version, p.href, p.size), ("openssh", "10.2p1-1", "openssh-10.2p1-1-x86_64.pkg.tar.zst", 1500000))
        self.assertEqual(p.requires, ("glibc", "krb5", "libxcrypt"))
        self.assertEqual(p.checksum, ("sha256", "abcdef"))
        db = fm.pacman_db([("openssh-10.2p1-1", DESC)])
        with gzip.GzipFile(fileobj=io.BytesIO(db)) as gz:
            entries = list(fm.pacman_entries(gz))
        self.assertEqual(entries, [("openssh-10.2p1-1", DESC)])

    def test_incomplete_desc(self):
        self.assertIsNone(fm.pacman_package("%NAME%\nx\n", 0))


class ClosureTests(unittest.TestCase):
    def test_virtual_capability_takes_one_provider(self):
        best = {p.name: p for p in [
            pkg("openssh-server", requires=["openssh", "/bin/sh", "langpack"], group="openssh"),
            pkg("openssh", group="openssh"),
            pkg("openssh-askpass", requires=["gtk3"], group="openssh"),   # kardeş: bağımlılıkları genişletilmez
            pkg("openssh-server-debuginfo", group="openssh"),            # hata ayıklama paketi alınmaz
            pkg("langpack-tr", provides=["langpack"], size=5),
            pkg("langpack-en", provides=["langpack"], size=3),
            pkg("gtk3"),
        ]}
        chosen, problems = fm.closure("rpm", best, ["openssh-server"])
        self.assertEqual(set(chosen), {"openssh-server", "openssh", "openssh-askpass", "langpack-en"})
        self.assertEqual(problems, [])          # dosya bağımlılığı (/bin/sh) sorun sayılmaz

    def test_missing_capability_reported(self):
        best = {"a": pkg("a", requires=["yok"])}
        _, problems = fm.closure("rpm", best, ["a"])
        self.assertEqual(problems, ["a: yok"])

    def test_apk_priority_and_install_if(self):
        best = {p.name: p for p in [
            pkg("openssh-server", requires=["/bin/sh"]),
            pkg("busybox-binsh", provides=["/bin/sh"], priority=100, size=9),
            pkg("dash-binsh", provides=["/bin/sh"], priority=60, size=1),
            pkg("openssh-server-openrc", install_if=["openssh-server"]),
        ]}
        chosen, _ = fm.closure("apk", best, ["openssh-server"])
        self.assertEqual(set(chosen), {"openssh-server", "busybox-binsh", "openssh-server-openrc"})


class MultiTests(unittest.TestCase):
    def test_parse_key(self):
        t = multi.parse_key("rpm/almalinux/9/x86_64")
        self.assertEqual((t.fmt, t.distro, t.version, t.arch, t.key), ("rpm", "almalinux", "9", "x86_64", "rpm/almalinux/9/x86_64"))
        for bad in ("deb/debian/bookworm/amd64", "rpm/almalinux/9", "rpm/../9/x86_64", "apk/alpine/3.21/x86_64/x"):
            with self.subTest(bad=bad):
                self.assertIsNone(multi.parse_key(bad))

    def test_sources_for_defaults(self):
        for t in multi.DEFAULT_TARGETS:
            with self.subTest(key=t.key):
                self.assertTrue(multi.sources_for(t), t.key)


if __name__ == "__main__":
    unittest.main()
