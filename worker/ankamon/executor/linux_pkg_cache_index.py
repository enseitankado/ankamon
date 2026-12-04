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

"""Debian paket dizini (Packages) okuma, sürüm karşılaştırma ve bağımlılık kapanışı — Linux paket önbelleği için
(bkz. executor/linux_pkg_cache.py). Yalnız Python standart kitaplığı: konteyner Alpine'dır, apt/dpkg yoktur.

- Sürüm karşılaştırması dpkg'nin algoritmasıdır (deb-version(7): epoch, upstream, revision; '~' her şeyden önce gelir).
- Kapanış: Depends + Pre-Depends; seçeneklerden ("a | b") karşılanabilen ilki; sanal paket (Provides) sağlayıcıyla
  karşılanır, sürümlü bağımlılığı yalnız sürümlü Provides karşılar (apt ile aynı). Her paketin yapılandırılmış depolardaki
  EN YÜKSEK sürümü tutulur; Recommends/Suggests alınmaz.
- Bellek: büyük dizin (Debian main ~65 bin paket) iki kez akışla okunur — ilk geçişte paket başına yalnız sürüm,
  bağımlılık ve Provides metni tutulur; seçilen paketlerin ham kıtaları ikinci geçişte alınır.
"""

from __future__ import annotations

import bz2
import gzip
import lzma
import re
from typing import IO, Iterable, Iterator, NamedTuple


# --- sürüm karşılaştırması (dpkg lib/dpkg/version.c verrevcmp ile aynı kurallar) ---

def _isdigit(c: str) -> bool:
    return "0" <= c <= "9"


def _order(c: str) -> int:
    if _isdigit(c):
        return 0
    if c.isascii() and c.isalpha():
        return ord(c)
    if c == "~":
        return -1
    return ord(c) + 256


def _verrevcmp(a: str, b: str) -> int:
    i = j = 0
    la, lb = len(a), len(b)
    while i < la or j < lb:
        first_diff = 0
        while (i < la and not _isdigit(a[i])) or (j < lb and not _isdigit(b[j])):
            ac = _order(a[i]) if i < la else 0
            bc = _order(b[j]) if j < lb else 0
            if ac != bc:
                return ac - bc
            i += 1
            j += 1
        while i < la and a[i] == "0":
            i += 1
        while j < lb and b[j] == "0":
            j += 1
        while i < la and j < lb and _isdigit(a[i]) and _isdigit(b[j]):
            if not first_diff:
                first_diff = ord(a[i]) - ord(b[j])
            i += 1
            j += 1
        if i < la and _isdigit(a[i]):
            return 1
        if j < lb and _isdigit(b[j]):
            return -1
        if first_diff:
            return first_diff
    return 0


def _split_version(v: str) -> tuple[int, str, str]:
    epoch = 0
    if ":" in v:
        e, v = v.split(":", 1)
        epoch = int(e) if e.isdigit() else 0
    upstream, _, revision = v.rpartition("-") if "-" in v else (v, "", "")
    return epoch, upstream, revision


def compare_versions(a: str, b: str) -> int:
    """a < b → negatif, a == b → 0, a > b → pozitif (Debian sürüm kuralları)."""
    ea, ua, ra = _split_version(a)
    eb, ub, rb = _split_version(b)
    if ea != eb:
        return -1 if ea < eb else 1
    return _verrevcmp(ua, ub) or _verrevcmp(ra, rb)


_OPS = {
    "<<": lambda c: c < 0, "<=": lambda c: c <= 0, "=": lambda c: c == 0, ">=": lambda c: c >= 0, ">>": lambda c: c > 0,
    "<": lambda c: c <= 0, ">": lambda c: c >= 0,   # eski yazımlar: < = <=, > = >=
}


def satisfies(version: str, op: str | None, wanted: str | None) -> bool:
    return not op or _OPS[op](compare_versions(version, wanted or ""))


# --- ilişki alanları (Depends, Pre-Depends, Provides) ---

Relation = tuple[str, "str | None", "str | None"]   # (ad, işleç, sürüm)
_REL = re.compile(r"\s*([A-Za-z0-9][A-Za-z0-9+.\-]*)(?::[A-Za-z0-9\-]+)?\s*(?:\(\s*(<<|<=|>=|>>|=|<|>)\s*([^\s)]+)\s*\))?")


def parse_relations(text: str) -> list[list[Relation]]:
    """"a (>= 1) | b, c:any" → [[("a", ">=", "1"), ("b", None, None)], [("c", None, None)]]. Mimari niteleyicisi atılır."""
    groups = []
    for part in (text or "").split(","):
        alts = []
        for alt in part.split("|"):
            m = _REL.match(alt)
            if m:
                alts.append((m.group(1), m.group(2), m.group(3)))
        if alts:
            groups.append(alts)
    return groups


def relation_text(rel: Relation) -> str:
    name, op, ver = rel
    return f"{name} ({op} {ver})" if op else name


# --- dizin okuma ---

def open_index(path: str) -> IO[str]:
    """Sıkıştırılmış (.xz/.bz2/.gz) ya da düz Packages dosyasını metin olarak açar (akış; bellekte açılmaz)."""
    if path.endswith(".xz"):
        return lzma.open(path, "rt", encoding="utf-8", errors="replace")
    if path.endswith(".bz2"):
        return bz2.open(path, "rt", encoding="utf-8", errors="replace")
    if path.endswith(".gz"):
        return gzip.open(path, "rt", encoding="utf-8", errors="replace")
    return open(path, encoding="utf-8", errors="replace")


class Candidate(NamedTuple):
    version: str
    relations: str      # "Pre-Depends, Depends" birlikte
    provides: str
    source: int         # hangi dizinden (kaynak sırası)


_TRACKED = {"Package": 0, "Version": 1, "Depends": 2, "Pre-Depends": 3, "Provides": 4}


def scan(lines: Iterable[str]) -> Iterator[tuple[str, str, str, str]]:
    """İlk geçiş: her kıtadan (ad, sürüm, bağımlılıklar, Provides). Yalnız gereken satırlara bakılır."""
    rec = [""] * 5
    last = -1
    for line in lines:
        c = line[:1]
        if c in ("\n", "\r", ""):
            if rec[0]:
                deps = ", ".join(x for x in (rec[3], rec[2]) if x)
                yield rec[0], rec[1], deps, rec[4]
            rec = [""] * 5
            last = -1
            continue
        if c in (" ", "\t"):
            if last >= 0:
                rec[last] += " " + line.strip()
            continue
        key, sep, value = line.partition(":")
        idx = _TRACKED.get(key, -1) if sep else -1
        last = idx
        if idx >= 0:
            rec[idx] = value.strip()
    if rec[0]:
        yield rec[0], rec[1], ", ".join(x for x in (rec[3], rec[2]) if x), rec[4]


def merge_best(best: dict[str, Candidate], lines: Iterable[str], source: int) -> None:
    """Dizindeki her paketin sürümü eldekinden yüksekse onu tutar (eşitse önceki kaynak kalır)."""
    for name, version, deps, provides in scan(lines):
        cur = best.get(name)
        if cur is None or compare_versions(version, cur.version) > 0:
            best[name] = Candidate(version, deps, provides, source)


# Seçenekler arasında öne alınanlar: kurulu her sistemde zaten bulunan işaret paketleri. init-system-helpers'ın
# "usrmerge | usr-is-merged" bağımlılığında ilki seçilirse usrmerge'in perl'i (~7 MB) gereksiz yere önbelleğe giriyordu;
# birleşik /usr'lu her Debian 12 tabanlı sistemde usr-is-merged kuruludur (Arge 1'de doğrulandı, 2026-12-04).
PREFERRED_ALTERNATIVES = frozenset({"usr-is-merged"})


def closure(best: dict[str, Candidate], roots: Iterable[str]) -> tuple[dict[str, Candidate], list[str]]:
    """Köklerin Depends + Pre-Depends kapanışı. Döner: (seçilen paketler, karşılanamayan ilişkiler/olmayan kökler)."""
    provides: dict[str, list[tuple[str, str | None]]] = {}
    for name, cand in best.items():
        if cand.provides:
            for group in parse_relations(cand.provides):
                vname, _op, ver = group[0]
                provides.setdefault(vname, []).append((name, ver))

    def providers(name: str, op: str | None, ver: str | None) -> list[str]:
        return sorted(p for p, pver in provides.get(name, ()) if not op or (pver is not None and satisfies(pver, op, ver)))

    chosen: dict[str, Candidate] = {}
    problems: list[str] = []
    queue: list[str] = []
    for root in roots:
        if root in best:
            chosen[root] = best[root]
            queue.append(root)
        else:
            problems.append(f"{root}: depolarda yok")
    while queue:
        name = queue.pop()
        for group in parse_relations(chosen[name].relations):
            if any((alt[0] in chosen and satisfies(chosen[alt[0]].version, alt[1], alt[2]))
                   or any(p in chosen for p in providers(*alt)) for alt in group):
                continue
            pick = None
            ordered = sorted(group, key=lambda a: a[0] not in PREFERRED_ALTERNATIVES)   # sıralama kararlı: kalanlar yerinde
            for alt in ordered:
                real = best.get(alt[0])
                if real is not None and satisfies(real.version, alt[1], alt[2]):
                    pick = alt[0]
                    break
                provs = providers(*alt)
                if provs:
                    pick = provs[0]
                    break
            if pick is None:
                problems.append(f"{name}: {' | '.join(relation_text(a) for a in group)} karşılanamadı")
                continue
            chosen[pick] = best[pick]
            queue.append(pick)
    return chosen, problems


def stanzas(lines: Iterable[str]) -> Iterator[list[str]]:
    """İkinci geçiş: ham kıtalar (satır sonları atılmış satır listesi)."""
    cur: list[str] = []
    for line in lines:
        line = line.rstrip("\r\n")
        if not line.strip():
            if cur:
                yield cur
                cur = []
        else:
            cur.append(line)
    if cur:
        yield cur


def field(stanza: list[str], key: str) -> str:
    prefix = key + ":"
    for line in stanza:
        if line.startswith(prefix):
            return line[len(prefix):].strip()
    return ""
