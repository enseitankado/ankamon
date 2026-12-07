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

"""Linux paket önbelleğinin deb dışındaki biçimleri (kullanıcı isteği 2026-12-07, teshis.htm matrisi): rpm-md (dnf, yum,
zypper), APKINDEX (apk) ve pacman veritabanı — dizin ayrıştırma, sürüm karşılaştırma, bağımlılık kapanışı ve cihaza
sunulan dizinin yazımı. Ağ ve yayım işleri executor/linux_pkg_cache_multi.py'de.

Kapanış (closure) bilerek GENİŞ tutulur: bir yeteneği (rpm "Requires", apk "D:", pacman %DEPENDS%) sağlayan BÜTÜN paketler
alınır, sürüm koşulları yok sayılır (her adın yalnız en yeni sürümü dizindedir). Cihazdaki paket yöneticisi bu kümeden yalnız
eksik/eski olanı ister; fazlası yalnız diskte yer tutar. Eksik kalan bir paket ise cihazda kurulumu bozardı (önbellekten
kurulum başarısız → internete düşülür).

Kökler ayrıca kardeşleriyle alınır (aynı kaynak paketten çıkanlar: rpm sourcerpm, apk o:, pacman %BASE%): cihazda örneğin
openssh-clients eski sürümle kuruluysa, openssh-server'ın "openssh = <yeni>" koşulu yüzünden onun da güncellenmesi gerekir.
Kardeşlerin kendi bağımlılıkları genişletilmez (ör. openssh-askpass'ın GTK zinciri): kardeş ancak cihazda zaten kuruluysa
istenir, o zaman bağımlılıkları da kuruludur.

apk'nın install_if (i:) paketleri de alınır: koşullarından biri kapanıştaysa (ör. openssh-server-common-openrc ← openrc +
openssh-server-common). apk cihazda koşulları sağlanan install_if paketini kendiliğinden kurar; önbellekte yoksa kurulum düşer.
"""

from __future__ import annotations

import base64
import bz2
import gzip
import hashlib
import io
import lzma
import re
import subprocess
import sys
import tarfile
import xml.etree.ElementTree as ET
import zlib
from contextlib import contextmanager
from typing import IO, Iterable, Iterator, NamedTuple

FORMATS = ("rpm", "apk", "pacman")


class Pkg(NamedTuple):
    name: str
    version: str                  # rpm: [epoch:]ver-rel; apk: V:; pacman: %VERSION% ([epoch:]ver-rel)
    arch: str
    requires: tuple[str, ...]     # yetenek adları, sürümsüz
    provides: tuple[str, ...]     # yetenek adları (rpm'de primary'deki dosya yolları da); kendi adı ayrıca sayılır
    install_if: tuple[str, ...]   # apk i: koşul adları; diğer biçimlerde boş
    group: str                    # kaynak paket: rpm sourcerpm, apk o:, pacman %BASE%
    href: str                     # üst depo köküne göre yol
    size: int
    checksum: tuple[str, str]     # (algoritma, onaltılık) dosyanın tamamı; apk'da ("sha1-control", Q1…)
    source: int                   # kaynak sırası (sonraki kaynak güncellemelerdir)
    priority: int = 0             # apk k: (sağlayıcı önceliği; büyük olan yeğlenir)


# --- sürüm karşılaştırma (rpm ve pacman: rpmvercmp) ---

def _isdigit(c: str) -> bool:
    return "0" <= c <= "9"


def _isalpha(c: str) -> bool:
    return "a" <= c <= "z" or "A" <= c <= "Z"


def rpmvercmp(a: str, b: str) -> int:
    """rpm'in sürüm parçası karşılaştırması (rpm 4.15+, ~ ve ^ dahil): -1, 0, 1. pacman'ın vercmp'i de aynı kurala uyar."""
    if a == b:
        return 0
    i = j = 0
    la, lb = len(a), len(b)
    while i < la or j < lb:
        while i < la and not (_isdigit(a[i]) or _isalpha(a[i]) or a[i] in "~^"):
            i += 1
        while j < lb and not (_isdigit(b[j]) or _isalpha(b[j]) or b[j] in "~^"):
            j += 1
        if (i < la and a[i] == "~") or (j < lb and b[j] == "~"):
            if not (i < la and a[i] == "~"):
                return 1
            if not (j < lb and b[j] == "~"):
                return -1
            i += 1
            j += 1
            continue
        if (i < la and a[i] == "^") or (j < lb and b[j] == "^"):
            if i >= la:
                return -1
            if j >= lb:
                return 1
            if a[i] != "^":
                return 1
            if b[j] != "^":
                return -1
            i += 1
            j += 1
            continue
        if not (i < la and j < lb):
            break
        si, sj = i, j
        if _isdigit(a[i]):
            isnum = True
            while i < la and _isdigit(a[i]):
                i += 1
            while j < lb and _isdigit(b[j]):
                j += 1
        else:
            isnum = False
            while i < la and _isalpha(a[i]):
                i += 1
            while j < lb and _isalpha(b[j]):
                j += 1
        s1, s2 = a[si:i], b[sj:j]
        if not s2:
            return 1 if isnum else -1
        if isnum:
            s1, s2 = s1.lstrip("0"), s2.lstrip("0")
            if len(s1) != len(s2):
                return 1 if len(s1) > len(s2) else -1
        if s1 != s2:
            return 1 if s1 > s2 else -1
    if i >= la and j >= lb:
        return 0
    return -1 if i >= la else 1


def _split_evr(v: str) -> tuple[int, str, str]:
    epoch = 0
    if ":" in v:
        e, v = v.split(":", 1)
        epoch = int(e) if e.isdigit() else 0
    ver, _, rel = v.rpartition("-") if "-" in v else (v, "", "")
    return epoch, ver, rel


def compare_evr(a: str, b: str) -> int:
    """[epoch:]sürüm[-yayım] karşılaştırması (rpm, pacman). Yayımı olmayan taraf varsa yayım yok sayılır (pacman kuralı)."""
    ea, va, ra = _split_evr(a)
    eb, vb, rb = _split_evr(b)
    if ea != eb:
        return 1 if ea > eb else -1
    c = rpmvercmp(va, vb)
    if c or not ra or not rb:
        return c
    return rpmvercmp(ra, rb)


def newer(fmt: str, a: Pkg, b: Pkg) -> bool:
    """a, b'den yeni mi (aynı ad). apk'da dizinde ad başına tek sürüm olur: sonraki kaynak kazanır."""
    if fmt == "apk":
        return a.source >= b.source
    c = compare_evr(a.version, b.version)
    return c > 0 or (c == 0 and a.source > b.source)


def merge_best(fmt: str, best: dict[str, Pkg], pkgs: Iterable[Pkg]) -> None:
    for p in pkgs:
        cur = best.get(p.name)
        if cur is None or newer(fmt, p, cur):
            best[p.name] = p


# --- sıkıştırma ---

@contextmanager
def open_compressed(path: str) -> Iterator[IO[bytes]]:
    """.gz/.xz/.bz2/.zst/düz dosyayı açılmış bayt akışı olarak verir (.zst için zstd aracı: Python 3.12'de zstd yok)."""
    if path.endswith(".zst"):
        proc = subprocess.Popen(["zstd", "-dc", "--", path], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        try:
            yield proc.stdout
        finally:
            proc.stdout.close()
            if proc.wait() not in (0, -13):
                raise RuntimeError(f"{path}: zstd açılamadı")
        return
    opener = {".gz": gzip.open, ".xz": lzma.open, ".bz2": bz2.open}.get(path[path.rfind("."):])
    f = opener(path, "rb") if opener else open(path, "rb")
    try:
        yield f
    finally:
        f.close()


# --- rpm-md ---

NS_COMMON = "http://linux.duke.edu/metadata/common"
NS_RPM = "http://linux.duke.edu/metadata/rpm"
NS_REPO = "http://linux.duke.edu/metadata/repo"
_C = "{%s}" % NS_COMMON
_R = "{%s}" % NS_RPM
_RICH_OPS = {"and", "or", "if", "else", "unless", "with", "without"}
_VER_OPS = {"=", "==", "<", ">", "<=", ">=", "EQ", "LT", "GT", "LE", "GE"}


def repomd_primary(xml_bytes: bytes) -> tuple[str, str, str, int | None]:
    """repomd.xml'den primary dizini: (href, özet algoritması, özet, boyut)."""
    root = ET.fromstring(xml_bytes)
    for data in root.findall("{%s}data" % NS_REPO):
        if data.get("type") != "primary":
            continue
        loc = data.find("{%s}location" % NS_REPO)
        ck = data.find("{%s}checksum" % NS_REPO)
        size = data.find("{%s}size" % NS_REPO)
        if loc is None or ck is None or not loc.get("href"):
            break
        return (loc.get("href"), (ck.get("type") or "sha256").lower(), (ck.text or "").strip().lower(),
                int(size.text) if size is not None and (size.text or "").strip().isdigit() else None)
    raise RuntimeError("repomd.xml: primary dizini yok")


def _rich_tokens(dep: str) -> list[str]:
    """Zengin bağımlılığın sözcükleri: "(" ve ")" yalnız sözcük başında/sonunda grup ayırır; adın içindeki dengeli
    parantezler ada aittir (ör. "glibc(x86-64)", "libc.so.6(GLIBC_2.34)(64bit)")."""
    toks, i, n = [], 0, len(dep)
    while i < n:
        c = dep[i]
        if c.isspace():
            i += 1
            continue
        if c in "()":
            toks.append(c)
            i += 1
            continue
        j, depth = i, 0
        while j < n:
            ch = dep[j]
            if ch == "(":
                depth += 1
            elif ch == ")":
                if depth == 0:
                    break
                depth -= 1
            elif ch.isspace() and depth == 0:
                break
            j += 1
        toks.append(dep[i:j])
        i = j
    return toks


def rich_names(dep: str) -> list[str]:
    """rpm zengin bağımlılığından (ör. "(a or (b if c))") kurulması gerekebilecek adlar: koşul kısımları (if/unless
    sonrası, else'e dek) atlanır, sürüm yazımları atılır."""
    out, skip_stack, skip, prev_op = [], [], False, False
    for tok in _rich_tokens(dep):
        if tok == "(":
            skip_stack.append(skip)
            prev_op = False
        elif tok == ")":
            skip = skip_stack.pop() if skip_stack else False
            prev_op = False
        elif tok in ("if", "unless"):
            skip = True
        elif tok == "else":
            skip = skip_stack[-1] if skip_stack else False
        elif tok in _RICH_OPS:
            prev_op = False
        elif tok in _VER_OPS:
            prev_op = True
        elif prev_op:
            prev_op = False          # sürüm değeri
        elif not skip:
            out.append(tok)
    return out


def _rpm_caps(fmt_el, tag: str) -> list[str]:
    el = fmt_el.find(_R + tag) if fmt_el is not None else None
    if el is None:
        return []
    out = []
    for e in el.findall(_R + "entry"):
        n = e.get("name") or ""
        if not n or n.startswith("rpmlib("):
            continue
        if n.startswith("("):
            out.extend(rich_names(n))
        else:
            out.append(n)
    return out


def rpm_packages(stream: IO[bytes], source: int, archs: set[str]) -> Iterator[Pkg]:
    """primary.xml (açılmış akış) kayıtları — yalnız istenen mimariler (hedef + noarch)."""
    intern = sys.intern
    context = ET.iterparse(stream, events=("start", "end"))
    root = None
    for event, el in context:
        if event == "start":
            if root is None:
                root = el
            continue
        if el.tag != _C + "package":
            continue
        try:
            arch = el.findtext(_C + "arch") or ""
            if el.get("type", "rpm") == "rpm" and arch in archs:
                v = el.find(_C + "version")
                epoch = (v.get("epoch") or "0") if v is not None else "0"
                ver = f"{v.get('ver')}-{v.get('rel')}" if v is not None else ""
                version = ver if epoch in ("", "0") else f"{epoch}:{ver}"
                ck = el.find(_C + "checksum")
                loc = el.find(_C + "location")
                size = el.find(_C + "size")
                fmt_el = el.find(_C + "format")
                provides = _rpm_caps(fmt_el, "provides")
                if fmt_el is not None:
                    provides += [f.text for f in fmt_el.findall(_C + "file") if f.text]
                yield Pkg(
                    name=intern(el.findtext(_C + "name") or ""), version=version, arch=arch,
                    requires=tuple(intern(x) for x in dict.fromkeys(_rpm_caps(fmt_el, "requires"))),
                    provides=tuple(intern(x) for x in dict.fromkeys(provides)), install_if=(),
                    group=(fmt_el.findtext(_R + "sourcerpm") or "") if fmt_el is not None else "",
                    href=loc.get("href") if loc is not None else "",
                    size=int(size.get("package") or 0) if size is not None else 0,
                    checksum=((ck.get("type") or "sha256").lower(), (ck.text or "").strip().lower()) if ck is not None else ("", ""),
                    source=source)
        finally:
            el.clear()
            if root is not None:
                root.clear()


_BLOCK_START = re.compile(r"<package[\s>]")


def rpm_blocks(stream: IO[bytes]) -> Iterator[tuple[str, str]]:
    """primary.xml'i metin olarak tarar: ilk öğe ("" , <metadata …> başı) ve her <package>…</package> bloğu
    ((ad|evr|mimari), ham blok). Seçilen paketlerin kaydı cihaza aynen (yalnız location değişerek) yazılır."""
    text = io.TextIOWrapper(stream, encoding="utf-8", errors="strict")
    buf, head_done = "", False
    while True:
        chunk = text.read(1 << 20)
        if chunk:
            buf += chunk
        while True:
            m = _BLOCK_START.search(buf)
            if not m:
                break
            if not head_done:
                yield "", buf[:m.start()]
                head_done = True
            end = buf.find("</package>", m.start())
            if end < 0:
                buf = buf[m.start():]
                break
            end += len("</package>")
            block = buf[m.start():end]
            buf = buf[end:]
            yield _block_key(block), block
        if not chunk:
            return


_RE_NAME = re.compile(r"<name>([^<]*)</name>")
_RE_ARCH = re.compile(r"<arch>([^<]*)</arch>")
_RE_VER = re.compile(r"<version\b([^>]*)/?>")
_RE_ATTR = re.compile(r'(\w+)="([^"]*)"')


def _block_key(block: str) -> str:
    n = _RE_NAME.search(block)
    a = _RE_ARCH.search(block)
    v = _RE_VER.search(block)
    attrs = dict(_RE_ATTR.findall(v.group(1))) if v else {}
    ver = f"{attrs.get('ver')}-{attrs.get('rel')}"
    epoch = attrs.get("epoch") or "0"
    version = ver if epoch == "0" else f"{epoch}:{ver}"
    return f"{n.group(1) if n else ''}|{version}|{a.group(1) if a else ''}"


def rpm_block_local(block: str, local: str) -> str:
    """Bloğun <location …/> öğesi yerel dosyayı gösterir (xml:base gibi üst depo öğeleri atılır)."""
    out, n = re.subn(r"<location\b[^>]*/>", f'<location href="{local}"/>', block, count=1)
    if not n:
        raise RuntimeError("primary kaydında <location> yok")
    return out


def rpm_primary_xml(head: str, blocks: list[str]) -> bytes:
    """Seçilen bloklarla primary.xml: üst deponun <metadata …> başı (ad alanı bildirimleri) korunur, paket sayısı yenilenir."""
    m = re.search(r"<metadata\b[^>]*>", head)
    start = re.sub(r'packages="\d+"', f'packages="{len(blocks)}"', m.group(0)) if m else (
        f'<metadata xmlns="{NS_COMMON}" xmlns:rpm="{NS_RPM}" packages="{len(blocks)}">')
    body = '<?xml version="1.0" encoding="UTF-8"?>\n' + start + "\n" + "\n".join(b.strip() for b in blocks) + "\n</metadata>\n"
    return body.encode("utf-8")


def rpm_repomd(primary_gz: bytes, primary_xml: bytes, href: str, timestamp: int) -> bytes:
    """Yalnız primary dizinli repomd.xml (dnf, yum ve zypper için yeterli; filelists isteğe bağlıdır)."""
    return (f'<?xml version="1.0" encoding="UTF-8"?>\n<repomd xmlns="{NS_REPO}" xmlns:rpm="{NS_RPM}">\n'
            f"  <revision>{timestamp}</revision>\n"
            f'  <data type="primary">\n'
            f'    <checksum type="sha256">{hashlib.sha256(primary_gz).hexdigest()}</checksum>\n'
            f'    <open-checksum type="sha256">{hashlib.sha256(primary_xml).hexdigest()}</open-checksum>\n'
            f'    <location href="{href}"/>\n'
            f"    <timestamp>{timestamp}</timestamp>\n"
            f"    <size>{len(primary_gz)}</size>\n"
            f"    <open-size>{len(primary_xml)}</open-size>\n"
            f"  </data>\n</repomd>\n").encode("utf-8")


# --- apk ---

def _apk_name(tok: str) -> str:
    return re.split(r"[<>=~]", tok, maxsplit=1)[0]


def apk_blocks(stream: IO[bytes]) -> Iterator[list[str]]:
    """APKINDEX.tar.gz içindeki APKINDEX'in kıtaları (boş satırla ayrılmış "X:değer" satırları). Dosya art arda iki gzip
    akışıdır (imza + dizin): tarfile'ın kendi gz okuyucusu yalnız ilkini açar, bu yüzden açma gzip modülüne bırakılır."""
    with gzip.GzipFile(fileobj=stream) as gz, tarfile.open(fileobj=gz, mode="r|") as tar:
        for member in tar:
            if member.name != "APKINDEX":
                continue
            st: list[str] = []
            for line in tar.extractfile(member).read().decode("utf-8", "replace").split("\n"):  # birkaç MB
                if not line:
                    if st:
                        yield st
                    st = []
                else:
                    st.append(line)
            if st:
                yield st
            return
    raise RuntimeError("APKINDEX.tar.gz içinde APKINDEX yok")


def apk_package(st: list[str], source: int) -> Pkg | None:
    f: dict[str, str] = {}
    for line in st:
        if len(line) > 2 and line[1] == ":":
            f[line[0]] = line[2:]
    name, version = f.get("P", ""), f.get("V", "")
    if not name or not version:
        return None
    requires = [_apk_name(t) for t in f.get("D", "").split() if t and not t.startswith("!")]
    provides = [_apk_name(t) for t in f.get("p", "").split() if t]
    install_if = [_apk_name(t) for t in f.get("i", "").split() if t and not t.startswith("!")]
    return Pkg(name=sys.intern(name), version=version, arch=f.get("A", ""),
               requires=tuple(sys.intern(x) for x in dict.fromkeys(requires)),
               provides=tuple(sys.intern(x) for x in dict.fromkeys(provides)),
               install_if=tuple(dict.fromkeys(install_if)), group=f.get("o", name),
               href=f"{name}-{version}.apk", size=int(f.get("S", "0") or 0),
               checksum=("sha1-control", f.get("C", "")), source=source,
               priority=int(f["k"]) if f.get("k", "").isdigit() else 0)


def apk_control_checksum(path: str) -> str:
    """apk dosyasının denetim kesiminin özeti, APKINDEX'teki C: biçiminde ("Q1" + base64(SHA-1)). Dosya art arda üç gzip
    akışıdır (imza, denetim, veri); C:, ikinci akışın sıkıştırılmış baytlarının SHA-1'idir."""
    with open(path, "rb") as fh:
        data = fh.read()
    pos = 0
    spans = []
    for _ in range(2):
        d = zlib.decompressobj(16 + zlib.MAX_WBITS)
        d.decompress(data[pos:])
        if not d.eof:
            raise RuntimeError("apk: gzip akışı eksik")
        used = len(data) - pos - len(d.unused_data)
        spans.append((pos, pos + used))
        pos += used
    start, end = spans[1]
    return "Q1" + base64.b64encode(hashlib.sha1(data[start:end]).digest()).decode()


# --- pacman ---

def _pac_name(tok: str) -> str:
    return re.split(r"[<>=]", tok, maxsplit=1)[0]


def pacman_entries(stream: IO[bytes]) -> Iterator[tuple[str, str]]:
    """<depo>.db içindeki desc dosyaları: (dizin adı, metin). stream: açılmış tar akışı (bkz. open_compressed)."""
    with tarfile.open(fileobj=stream, mode="r|") as tar:
        for member in tar:
            if member.isfile() and member.name.endswith("/desc"):
                f = tar.extractfile(member)
                yield member.name.rsplit("/", 1)[0], f.read().decode("utf-8", "replace")


def _desc_fields(text: str) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    key = None
    for line in text.splitlines():
        if line.startswith("%") and line.endswith("%") and len(line) > 2:
            key = line[1:-1]
            out[key] = []
        elif key is not None and line:
            out[key].append(line)
    return out


def pacman_package(text: str, source: int) -> Pkg | None:
    f = _desc_fields(text)
    name = (f.get("NAME") or [""])[0]
    version = (f.get("VERSION") or [""])[0]
    filename = (f.get("FILENAME") or [""])[0]
    if not name or not version or not filename:
        return None
    sha = (f.get("SHA256SUM") or [""])[0].lower()
    return Pkg(name=sys.intern(name), version=version, arch=(f.get("ARCH") or [""])[0],
               requires=tuple(sys.intern(_pac_name(x)) for x in dict.fromkeys(f.get("DEPENDS") or [])),
               provides=tuple(sys.intern(_pac_name(x)) for x in dict.fromkeys(f.get("PROVIDES") or [])),
               install_if=(), group=(f.get("BASE") or [name])[0], href=filename,
               size=int((f.get("CSIZE") or ["0"])[0] or 0), checksum=("sha256", sha) if sha else ("", ""), source=source)


def pacman_db(entries: list[tuple[str, str]]) -> bytes:
    """Seçilen kayıtlarla pacman depo veritabanı (tar.gz; <ad>-<sürüm>/desc). İmzasızdır: pacman'ın öntanımlı
    SigLevel'ı (DatabaseOptional) imzasız veritabanını kabul eder; paketler %PGPSIG% ile dağıtımın anahtarıyla doğrulanır."""
    bio = io.BytesIO()
    with tarfile.open(fileobj=bio, mode="w:gz", format=tarfile.USTAR_FORMAT) as tar:
        for dirname, text in entries:
            d = tarfile.TarInfo(dirname)
            d.type = tarfile.DIRTYPE
            d.mode = 0o755
            tar.addfile(d)
            data = text.encode("utf-8")
            info = tarfile.TarInfo(f"{dirname}/desc")
            info.size = len(data)
            info.mode = 0o644
            tar.addfile(info, io.BytesIO(data))
    return bio.getvalue()


# --- kapanış ---

_DEBUG_RE = re.compile(r"-(dbg|debuginfo|debugsource)$")

def closure(fmt: str, best: dict[str, Pkg], roots: Iterable[str]) -> tuple[dict[str, Pkg], list[str]]:
    """Köklerin bağımlılık kapanışı (bkz. modül açıklaması): seçilenler, çözülemeyen yetenekler (uyarı).

    Tek sağlayıcılı yetenek (ya da tam adıyla bir paket) hemen genişletilir. Çok sağlayıcılı sanal yetenek (ör. rpm
    "glibc-langpack" — yüzlerce dil paketi, apk "/bin/sh" — busybox/dash/yash) ertelenir: tek anlamlılar bitince hâlâ
    seçilenlerden biriyle karşılanmıyorsa TEK sağlayıcı alınır (apk'da k: önceliği yüksek, yoksa en küçük). Cihazda böyle
    sanal yeteneklerin sağlayıcısı neredeyse her zaman kuruludur; hepsini almak önbelleği on katına çıkarıyordu."""
    providers: dict[str, set[str]] = {}
    for name, p in best.items():
        providers.setdefault(name, set()).add(name)
        for cap in p.provides:
            providers.setdefault(cap, set()).add(name)
    chosen: dict[str, Pkg] = {}
    problems: set[str] = set()
    deferred: dict[str, str] = {}          # yetenek → isteyen paket
    queue = [r for r in roots if r in best]
    root_names = list(queue)

    def expand() -> None:
        while queue:
            n = queue.pop()
            if n in chosen:
                continue
            p = best[n]
            chosen[n] = p
            for cap in p.requires:
                prov = providers.get(cap)
                if not prov:
                    if not cap.startswith("/"):      # dosya bağımlılığı primary'de olmayabilir; cihazda kurulu sayılır
                        problems.add(f"{n}: {cap}")
                elif cap in best:
                    if cap not in chosen:
                        queue.append(cap)
                elif len(prov) == 1:
                    q = next(iter(prov))
                    if q not in chosen:
                        queue.append(q)
                else:
                    deferred.setdefault(cap, n)

    def settle() -> None:
        while True:
            expand()
            pick = None
            for cap in sorted(deferred):
                prov = providers[cap]
                if not prov & chosen.keys():
                    pick = min(prov, key=lambda q: (-best[q].priority, best[q].size, q))
                    break
            if pick is None:
                return
            queue.append(pick)

    settle()
    if fmt == "apk":
        while True:
            more = [n for n, p in best.items() if n not in chosen and p.install_if
                    and any(c in chosen for c in p.install_if)]
            if not more:
                break
            queue.extend(more)
            settle()
    groups = {chosen[r].group for r in root_names if r in chosen and chosen[r].group}
    for n, p in best.items():                 # köklerin kardeşleri (bağımlılıkları genişletilmeden; hata ayıklama paketi hariç)
        if n not in chosen and p.group in groups and not _DEBUG_RE.search(n):
            chosen[n] = p
    return chosen, sorted(problems)
