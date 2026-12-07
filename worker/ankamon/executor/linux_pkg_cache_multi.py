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

"""Linux paket önbelleği — deb dışındaki biçimler (kullanıcı isteği 2026-12-07: "openssh paketi için ankamon tarafında
tuttuğun ön belleği burdaki matrise göre genişlet", teshis.htm). Paket anahtarı = biçim/dağıtım/sürüm/paket mimarisi
(katılım betiğinin yoklamasından sunucu seçer — backend Core/EnrollPlatform.php):

    rpm/centos/7/x86_64          CentOS 7 (yum)                 archive.kernel.org centos-vault 7.9.2009 os + updates
    rpm/almalinux/9/x86_64       AlmaLinux 9 (dnf)              repo.almalinux.org BaseOS + AppStream
    rpm/fedora/45/x86_64         Fedora 45 (dnf5)               dl.fedoraproject.org releases + updates
    rpm/opensuse-leap/15.6/x86_64  openSUSE Leap 15.6 (zypper)  download.opensuse.org repo/oss + update oss/sle
    apk/alpine/3.21/x86_64       Alpine 3.21 (apk, OpenRC)      dl-cdn.alpinelinux.org main
    pacman/arch/rolling/x86_64   Arch Linux (pacman)            geo.mirror.pkgbuild.com core + extra

Cihaza sunulan depo (nginx /ankamon-pkg/ → /data/pkg-cache/; düz HTTP, kimlik doğrulamasız — herkese açık özgür yazılım):

    rpm/<dağıtım>/<sürüm>/<mimari>/     repodata/repomd.xml + repodata/<özet>-primary.xml.gz (yalnız seçilen paketler,
                                        üst deponun kayıtları aynen; location yerel dosya) + *.rpm
    apk/alpine/<sürüm>/<mimari>/        APKINDEX.tar.gz (üst deponun İMZALI dizini, değiştirilmeden) + seçilen *.apk
    pacman/arch/rolling/<mimari>/       ankamon.db (seçilen kayıtlar) + *.pkg.tar.zst
    …/ankamon-pkg.json                  {"generated_at", "checked_at", "key", "packages": [{name, version, arch, file,
                                         id, sha256, size}], "sources", "unresolved"}
    index.json                          {"generated_at", "repos": [{key, path, packages, size_bytes, …}]}

Güven: deb önbelleğinden farklı olarak cihaz bu depoları düz HTTP'den okur, çünkü paketlerin kendisi dağıtımın anahtarıyla
imzalıdır ve cihaz o anahtara zaten güvenir: rpm'de depo gpgcheck=1 ile eklenir (dağıtımın /etc/pki/rpm-gpg anahtarları),
apk üst deponun imzalı APKINDEX'ini /etc/apk/keys ile doğrular, pacman her paketi %PGPSIG% imzasıyla (archlinux-keyring)
doğrular. Yolda değiştirilmiş depo ancak dağıtımın imzaladığı paketleri sunabilir. Worker tarafında dizinler HTTPS'ten
(MEB kökü eklenerek) okunur, her paket dizindeki özetle (rpm sha256/sha512, pacman sha256, apk denetim kesimi SHA-1'i)
ve boyutla doğrulanır. Yazım, kuşaklar ve sabit bağlar deb önbelleğiyle aynı (bkz. linux_pkg_cache).

Elle sınama (veritabanı gerekmez):

    PYTHONPATH=worker python3 -m ankamon.executor.linux_pkg_cache --pkg-out /tmp/pkg-cache --target apk/alpine/3.21/x86_64
"""

from __future__ import annotations

import base64
import binascii
import gzip
import hashlib
import os
import re
import shutil
import tempfile
import time
import urllib.error
import urllib.parse
from typing import NamedTuple

from . import linux_pkg_cache as base
from . import linux_pkg_cache_formats as F

PKG_DIR = "/data/pkg-cache"
META_NAME = "ankamon-pkg.json"
LAYOUT = 1                   # depo dizininin düzeni (dosyalar/üst veri); değişirse eldeki depolar yeniden kurulur
INDEX_NAME = "index.json"
ROOTS = {"rpm": ("openssh-server", "ethtool"), "apk": ("openssh-server", "ethtool"), "pacman": ("openssh", "ethtool")}
_MAX_INDEX = 512 << 20
_MAX_SMALL = 8 << 20
_MAX_PKG = 512 << 20


class Target(NamedTuple):
    fmt: str
    distro: str
    version: str
    arch: str

    @property
    def key(self) -> str:
        return "/".join(self)


DEFAULT_TARGETS = (
    Target("rpm", "centos", "7", "x86_64"),
    Target("rpm", "almalinux", "9", "x86_64"),
    Target("rpm", "fedora", "45", "x86_64"),
    Target("rpm", "opensuse-leap", "15.6", "x86_64"),
    Target("apk", "alpine", "3.21", "x86_64"),
    Target("pacman", "arch", "rolling", "x86_64"),
)

_NAME_RE = re.compile(r"[a-z0-9][a-z0-9._-]{0,39}")
ARCHS = {"rpm": ("x86_64", "aarch64"), "apk": ("x86_64", "aarch64", "armv7", "armhf", "x86"), "pacman": ("x86_64",)}


def parse_key(key: str) -> Target | None:
    """"rpm/almalinux/9/x86_64" → Target; geçersizse None (değerler dizin adı olur)."""
    parts = str(key or "").strip().split("/")
    if len(parts) != 4:
        return None
    t = Target(*parts)
    if t.fmt not in F.FORMATS or t.arch not in ARCHS[t.fmt]:
        return None
    if not (_NAME_RE.fullmatch(t.distro) and _NAME_RE.fullmatch(t.version)):
        return None
    return t


def sources_for(t: Target) -> list[str] | None:
    """Hedefin üst depo kökleri (sonu /; sonraki güncellemedir); tanımsız dağıtımda None. Kökte olmayan (404) atlanır."""
    a, v = t.arch, t.version
    if t.fmt == "rpm":
        major = v.split(".")[0]
        if t.distro == "centos" and v == "7" and a == "x86_64":
            # vault.centos.org sık 503/zaman aşımı veriyor (2026-12-07); kernel.org'un arşiv aynası aynı içerik, kararlı.
            return [f"https://archive.kernel.org/centos-vault/7.9.2009/{r}/x86_64/" for r in ("os", "updates")]
        if t.distro == "centos" and major in ("9", "10"):
            return [f"https://mirror.stream.centos.org/{major}-stream/{r}/{a}/os/" for r in ("BaseOS", "AppStream")]
        if t.distro == "almalinux" and major in ("8", "9", "10"):
            return [f"https://repo.almalinux.org/almalinux/{major}/{r}/{a}/os/" for r in ("BaseOS", "AppStream")]
        if t.distro == "rocky" and major in ("8", "9", "10"):
            return [f"https://dl.rockylinux.org/pub/rocky/{major}/{r}/{a}/os/" for r in ("BaseOS", "AppStream")]
        if t.distro == "fedora" and v.isdigit():
            return [f"https://dl.fedoraproject.org/pub/fedora/linux/releases/{v}/Everything/{a}/os/",
                    f"https://dl.fedoraproject.org/pub/fedora/linux/updates/{v}/Everything/{a}/"]
        if t.distro == "opensuse-leap" and re.fullmatch(r"15\.\d", v):
            root = "https://download.opensuse.org"
            return [f"{root}/distribution/leap/{v}/repo/oss/", f"{root}/update/leap/{v}/oss/", f"{root}/update/leap/{v}/sle/"]
        return None
    if t.fmt == "apk" and t.distro == "alpine" and re.fullmatch(r"3\.\d+", v):
        return [f"https://dl-cdn.alpinelinux.org/alpine/v{v}/main/{a}/"]
    if t.fmt == "pacman" and t.distro == "arch" and v == "rolling" and a == "x86_64":
        return [f"https://geo.mirror.pkgbuild.com/{r}/os/x86_64/" for r in ("core", "extra")]
    return None


def wanted_targets(conn) -> list[Target]:
    """DEFAULT_TARGETS + son 180 günde katılım yoklamasının seçtiği (ve üst kaynağı tanımlı) anahtarlar — önbellek
    gerçekten katılmak isteyen bilgisayarların dağıtımlarını da izler (bir sonraki çalışmada hazır olur)."""
    extra: set[Target] = set()
    try:
        rows = conn.execute(
            "SELECT DISTINCT pkg_key FROM device_enroll_checks WHERE pkg_key IS NOT NULL "
            "AND checked_at > now() - interval '180 days'").fetchall()
    except Exception:  # noqa: BLE001 — göç 084 öncesi veritabanı
        rows = []
    for row in rows:
        t = parse_key(row["pkg_key"])
        if t and t not in DEFAULT_TARGETS and sources_for(t):
            extra.add(t)
    return list(DEFAULT_TARGETS) + sorted(extra)


# --- ağ ---

def _retry(fn):
    """base._retry + sunucu taraflı geçici hatalar (HTTP 5xx: arşiv aynalarında sık) iki kez daha denenir."""
    for attempt in range(3):
        try:
            return base._retry(fn)
        except urllib.error.HTTPError as e:
            if e.code < 500 or attempt == 2:
                raise
            time.sleep(10 * (attempt + 1))
    return None


def _fetch(url: str, dest: str, limit: int, size: int | None = None, algo: str = "", digest: str = "") -> None:
    """url → dest (akış); boyut ya da özet (algo: sha1/sha256/sha512) tutmazsa RuntimeError."""
    def once() -> None:
        h = hashlib.new({"sha": "sha1"}.get(algo, algo)) if algo else None
        n = 0
        with base._open(url) as r, open(dest, "wb") as f:
            while True:
                chunk = r.read(1 << 16)
                if not chunk:
                    break
                n += len(chunk)
                if n > limit:
                    raise RuntimeError(f"{url}: beklenenden büyük")
                if h:
                    h.update(chunk)
                f.write(chunk)
        if size is not None and n != size:
            raise RuntimeError(f"{url}: boyut tutmadı ({n} ≠ {size})")
        if h and digest and h.hexdigest() != digest:
            raise RuntimeError(f"{url}: özet tutmadı")
    _retry(once)


def _read(url: str, limit: int) -> bytes:
    def once() -> bytes:
        with base._open(url) as r:
            data = r.read(limit + 1)
        if len(data) > limit:
            raise RuntimeError(f"{url}: beklenenden büyük")
        return data
    return _retry(once)


def _sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# --- biçime göre dizin okuma ---

class _Plan(NamedTuple):
    entries: list[dict]          # {name, version, arch, file, id, size, url, algo, digest}
    problems: list[str]
    sources: list[str]
    write_meta: object           # (gen_dir, entries) → None: biçimin dizin dosyalarını yazar


def _local(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9.+~_-]", "_", os.path.basename(name)).lstrip(".") or "paket"


def _plan_rpm(t: Target, sources: list[str], work: str) -> _Plan:
    files, used = [], []
    for n, src in enumerate(sources):
        try:
            repomd = _read(src + "repodata/repomd.xml", _MAX_SMALL)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                continue
            raise
        href, algo, digest, size = F.repomd_primary(repomd)
        dest = os.path.join(work, f"{n}-primary" + href[href.rfind(".xml"):])
        _fetch(src + href, dest, _MAX_INDEX, size, algo, digest)
        files.append((n, src, dest))
        used.append(src + "repodata/repomd.xml")
    if not files:
        raise LookupError(f"{t.key}: üst kaynakta bu sürüm/mimari için depo yok")
    best: dict[str, F.Pkg] = {}
    for n, _src, path in files:
        with F.open_compressed(path) as s:
            F.merge_best("rpm", best, F.rpm_packages(s, n, {t.arch, "noarch"}))
    chosen, problems = F.closure("rpm", best, ROOTS["rpm"])
    del best
    _require_roots(t, chosen)
    want = {(p.source, f"{p.name}|{p.version}|{p.arch}"): p for p in chosen.values()}
    blocks: dict[str, str] = {}
    head = ""
    for n, src, path in files:
        with F.open_compressed(path) as s:
            for key, block in F.rpm_blocks(s):
                if key == "":
                    head = head or block
                elif (n, key) in want:
                    p = want.pop((n, key))
                    blocks[p.name] = block
    if want:
        raise RuntimeError(f"{t.key}: dizin tutarsız (seçilen paketin kaydı bulunamadı)")
    src_of = {n: src for n, src, _ in files}
    entries = []
    for p in sorted(chosen.values(), key=lambda p: p.name):
        algo, digest = p.checksum
        if not (p.href and algo in ("sha", "sha1", "sha256", "sha512") and re.fullmatch(r"[0-9a-f]{40,128}", digest)) \
                or ".." in p.href or p.href.startswith("/"):
            raise RuntimeError(f"{t.key}: {p.name} kaydı eksik (location/checksum)")
        local = _local(p.href)
        entries.append({"name": p.name, "version": p.version, "arch": p.arch, "file": local,
                        "id": f"{algo}:{digest}", "size": p.size, "url": src_of[p.source] + urllib.parse.quote(p.href, safe="/~%+"),
                        "algo": algo, "digest": digest, "block": F.rpm_block_local(blocks[p.name], local)})

    def write_meta(gen: str, ents: list[dict]) -> None:
        xml = F.rpm_primary_xml(head, [e["block"] for e in ents])
        gz = gzip.compress(xml, mtime=0)
        name = f"repodata/{hashlib.sha256(gz).hexdigest()}-primary.xml.gz"
        os.makedirs(os.path.join(gen, "repodata"), mode=0o755, exist_ok=True)
        with open(os.path.join(gen, name), "wb") as f:
            f.write(gz)
        with open(os.path.join(gen, "repodata", "repomd.xml"), "wb") as f:
            f.write(F.rpm_repomd(gz, xml, name, int(time.time())))
    return _Plan(entries, problems, used, write_meta)


def _plan_apk(t: Target, sources: list[str], work: str) -> _Plan:
    src = sources[0]                 # tek dizin: cihaz üst deponun imzalı APKINDEX'ini aynen doğrular
    dest = os.path.join(work, "APKINDEX.tar.gz")
    try:
        _fetch(src + "APKINDEX.tar.gz", dest, _MAX_SMALL * 4)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            raise LookupError(f"{t.key}: üst kaynakta bu sürüm/mimari için depo yok") from None
        raise
    best: dict[str, F.Pkg] = {}
    with open(dest, "rb") as s:
        for st in F.apk_blocks(s):
            p = F.apk_package(st, 0)
            if p:
                best[p.name] = p
    chosen, problems = F.closure("apk", best, ROOTS["apk"])
    _require_roots(t, chosen)
    entries = []
    for p in sorted(chosen.values(), key=lambda p: p.name):
        if not p.checksum[1].startswith("Q1"):
            raise RuntimeError(f"{t.key}: {p.name} kaydında C: yok")
        entries.append({"name": p.name, "version": p.version, "arch": p.arch, "file": _local(p.href),
                        "id": f"apk:{p.checksum[1]}", "size": p.size, "url": src + urllib.parse.quote(p.href, safe="~%+"),
                        "algo": "", "digest": "", "control": p.checksum[1]})

    def write_meta(gen: str, _ents: list[dict]) -> None:
        shutil.copyfile(dest, os.path.join(gen, "APKINDEX.tar.gz"))
    return _Plan(entries, problems, [src + "APKINDEX.tar.gz"], write_meta)


def _plan_pacman(t: Target, sources: list[str], work: str) -> _Plan:
    best: dict[str, F.Pkg] = {}
    descs: dict[tuple[int, str], tuple[str, str]] = {}
    used = []
    for n, src in enumerate(sources):
        repo = src.rstrip("/").split("/")[-3]          # …/<depo>/os/x86_64/
        dest = os.path.join(work, f"{n}-{repo}.db.gz")
        try:
            _fetch(f"{src}{repo}.db", dest, _MAX_INDEX)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                continue
            raise
        used.append(f"{src}{repo}.db")
        pkgs = []
        with F.open_compressed(dest) as s:
            for dirname, text in F.pacman_entries(s):
                p = F.pacman_package(text, n)
                if p:
                    pkgs.append(p)
                    descs[(n, p.name)] = (dirname, text)
        F.merge_best("pacman", best, pkgs)
    if not used:
        raise LookupError(f"{t.key}: üst kaynakta depo yok")
    chosen, problems = F.closure("pacman", best, ROOTS["pacman"])
    _require_roots(t, chosen)
    entries = []
    for p in sorted(chosen.values(), key=lambda p: p.name):
        algo, digest = p.checksum
        if algo != "sha256" or "/" in p.href:
            raise RuntimeError(f"{t.key}: {p.name} kaydı eksik (FILENAME/SHA256SUM)")
        dirname, text = descs[(p.source, p.name)]
        entries.append({"name": p.name, "version": p.version, "arch": p.arch, "file": _local(p.href),
                        "id": f"sha256:{digest}", "size": p.size, "url": sources[p.source] + urllib.parse.quote(p.href, safe="~%+"),
                        "algo": "sha256", "digest": digest, "desc": (dirname, text)})

    def write_meta(gen: str, ents: list[dict]) -> None:
        # pacman (6.1+) paketin yanında ayrık imza (<dosya>.sig) ister; imza veritabanındaki %PGPSIG% alanının kendisidir
        # (base64). Alan yoksa üst kaynağın .sig dosyası indirilir. İmzayı cihaz archlinux-keyring ile doğrular.
        for e in ents:
            raw = "".join(F._desc_fields(e["desc"][1]).get("PGPSIG") or [])
            try:
                sig = base64.b64decode(raw, validate=True) if raw else b""
            except (binascii.Error, ValueError):
                sig = b""
            if not sig:
                sig = _read(e["url"] + ".sig", 64 << 10)
            with open(os.path.join(gen, e["file"] + ".sig"), "wb") as f:
                f.write(sig)
        with open(os.path.join(gen, "ankamon.db"), "wb") as f:
            f.write(F.pacman_db([e["desc"] for e in ents]))
    return _Plan(entries, problems, used, write_meta)


def _require_roots(t: Target, chosen: dict) -> None:
    missing = [r for r in ROOTS[t.fmt] if r not in chosen]
    if missing:
        raise RuntimeError(f"{t.key}: {', '.join(missing)} üst kaynakta bulunamadı")


_PLANNERS = {"rpm": _plan_rpm, "apk": _plan_apk, "pacman": _plan_pacman}


# --- yerel depo ---

def _tdir(root: str, t: Target) -> str:
    return os.path.join(root, t.fmt, t.distro, t.version)


def _current(root: str, t: Target) -> tuple[str | None, dict | None]:
    link = os.path.join(_tdir(root, t), t.arch)
    if not os.path.islink(link):
        return None, None
    gen = os.path.realpath(link)
    meta = base._read_json(os.path.join(gen, META_NAME))
    return (gen, meta) if meta else (None, None)


def _all_targets(root: str) -> list[Target]:
    out = []
    for fmt in base._subdirs(root):
        for distro in base._subdirs(os.path.join(root, fmt)):
            for version in base._subdirs(os.path.join(root, fmt, distro)):
                d = os.path.join(root, fmt, distro, version)
                try:
                    names = os.listdir(d)
                except OSError:
                    continue
                for a in names:
                    t = Target(fmt, distro, version, a)
                    if not a.startswith(".") and os.path.islink(os.path.join(d, a)) and parse_key(t.key):
                        out.append(t)
    return out


def _pool(root: str) -> dict[str, str]:
    """Önbellekteki bütün paket dosyaları: kimlik (özet) → yol."""
    out: dict[str, str] = {}
    for t in _all_targets(root):
        gen, meta = _current(root, t)
        for p in (meta or {}).get("packages") or []:
            path = os.path.join(gen or "", str(p.get("file") or ""))
            if p.get("id") and p.get("file") and os.path.isfile(path):
                out.setdefault(p["id"], path)
    return out


def _place(e: dict, gen: str, pool: dict[str, str]) -> bool:
    """Paketi kuşak dizinine koyar (önbellekte aynı kimlikli dosya varsa sabit bağ, yoksa indirip doğrular). İndirdiyse True."""
    dest = os.path.join(gen, e["file"])
    have = pool.get(e["id"])
    if have and os.path.isfile(have):
        try:
            os.link(have, dest)
        except OSError:
            shutil.copyfile(have, dest)
            os.chmod(dest, 0o644)
        e["sha256"] = _sha256_file(dest)
        return False
    tmp = dest + ".indiriliyor"
    try:
        _fetch(e["url"], tmp, min(_MAX_PKG, (e["size"] or _MAX_PKG) + 1), e["size"] or None, e["algo"], e["digest"])
        if e.get("control") and F.apk_control_checksum(tmp) != e["control"]:
            raise RuntimeError(f"{e['url']}: apk denetim özeti tutmadı")
    except Exception as ex:
        try:
            os.remove(tmp)
        except FileNotFoundError:
            pass
        raise RuntimeError(f"{e['name']} indirilemedi: {ex}"[:300]) from None
    os.chmod(tmp, 0o644)
    os.replace(tmp, dest)
    e["sha256"] = _sha256_file(dest)
    pool[e["id"]] = dest
    return True


def _build(root: str, t: Target, sources: list[str], pool: dict[str, str], work: str, say) -> tuple[bool, str]:
    plan = _PLANNERS[t.fmt](t, sources, work)
    entries = plan.entries
    if len({e["file"] for e in entries}) != len(entries):
        raise RuntimeError(f"{t.key}: dosya adı çakıştı")
    total = sum(e["size"] for e in entries)
    for p in plan.problems:
        say("info", f"{t.key}: uyarı — {p}")
    gen_now, meta_now = _current(root, t)
    same = meta_now and meta_now.get("layout") == LAYOUT and sorted((str(p.get("name")), str(p.get("id"))) for p in meta_now.get("packages") or []) == \
        sorted((e["name"], e["id"]) for e in entries)
    if same and all(os.path.isfile(os.path.join(gen_now, e["file"])) for e in entries):
        meta_now["checked_at"] = base._now()
        base._write_json(os.path.join(gen_now, META_NAME), meta_now)
        return False, f"{t.key}: güncel — {len(entries)} paket, {total / 1048576:.1f} MB"

    tdir = _tdir(root, t)
    os.makedirs(tdir, mode=0o755, exist_ok=True)
    gen_name = f".{t.arch}.{time.strftime('%Y%m%dT%H%M%S')}"
    gen = os.path.join(tdir, gen_name)
    building = gen + ".tmp"
    shutil.rmtree(building, ignore_errors=True)
    os.makedirs(building, mode=0o755)
    os.chmod(building, 0o755)
    try:
        fetched = fetched_bytes = 0
        for e in entries:
            if _place(e, building, pool):
                fetched += 1
                fetched_bytes += e["size"]
        plan.write_meta(building, entries)
        for dirpath, dirs, files in os.walk(building):
            for d in dirs:
                os.chmod(os.path.join(dirpath, d), 0o755)
            for fn in files:
                os.chmod(os.path.join(dirpath, fn), 0o644)
        now = base._now()
        base._write_json(os.path.join(building, META_NAME), {
            "generated_at": now, "checked_at": now, "layout": LAYOUT, "key": t.key, "format": t.fmt, "distro": t.distro,
            "version": t.version, "arch": t.arch, "roots": list(ROOTS[t.fmt]), "size_bytes": total,
            "packages": [{k: e[k] for k in ("name", "version", "arch", "file", "id", "sha256", "size")} for e in entries],
            "sources": plan.sources, "unresolved": plan.problems})
        os.rename(building, gen)
    except BaseException:
        shutil.rmtree(building, ignore_errors=True)
        for e in entries:
            if pool.get(e["id"], "").startswith(building + os.sep):
                pool.pop(e["id"], None)
        raise
    base._publish(tdir, t.arch, gen_name)
    for e in entries:
        pool[e["id"]] = os.path.join(gen, e["file"])
    old = "eldeki kopya yoktu" if not meta_now else f"{len(entries) - fetched} paket önceki kopyadan"
    return True, (f"{t.key}: güncellendi — {len(entries)} paket, {total / 1048576:.1f} MB; "
                  f"{fetched} paket indirildi ({fetched_bytes / 1048576:.1f} MB), {old}")


def _remove_target(root: str, t: Target) -> None:
    tdir = _tdir(root, t)
    for name in os.listdir(tdir):
        if name == t.arch or name.startswith(f".{t.arch}."):
            path = os.path.join(tdir, name)
            if os.path.islink(path) or not os.path.isdir(path):
                os.remove(path)
            else:
                shutil.rmtree(path, ignore_errors=True)
    d = tdir
    for _ in range(3):
        try:
            os.rmdir(d)
        except OSError:
            break
        d = os.path.dirname(d)


def _write_index(root: str, keep: set[Target]) -> list[dict]:
    repos = []
    for t in _all_targets(root):
        if t not in keep:
            _remove_target(root, t)
            continue
        _gen, meta = _current(root, t)
        if meta:
            repos.append({"key": t.key, "path": t.key + "/", "generated_at": meta.get("generated_at"),
                          "checked_at": meta.get("checked_at"), "packages": len(meta.get("packages") or []),
                          "size_bytes": meta.get("size_bytes")})
    base._write_json(os.path.join(root, INDEX_NAME), {"generated_at": base._now(), "repos": repos})
    return repos


def update(say=lambda _kind, _msg: None, root: str = PKG_DIR, targets: list[Target] | None = None) -> str:
    """Önbelleği günceller: targets (yoksa DEFAULT_TARGETS) kurulur/güncellenir, listede olmayan eski depolar silinir. Bir
    hedefin hatası diğerlerini durdurmaz; sonunda RuntimeError (başarısızın eldeki kopyası kalır)."""
    targets = list(DEFAULT_TARGETS) if targets is None else targets
    os.makedirs(root, mode=0o755, exist_ok=True)
    os.chmod(root, 0o755)
    lock = open(os.path.join(root, ".kilit"), "w")
    try:
        try:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise RuntimeError("Linux paket önbelleği (rpm/apk/pacman) zaten güncelleniyor.") from None
        for name in os.listdir(root):
            if name.startswith(".calisma-"):
                shutil.rmtree(os.path.join(root, name), ignore_errors=True)
        pool = _pool(root)
        say("info", f"{len(targets)} rpm/apk/pacman deposu denetleniyor (OpenSSH sunucusu, ethtool ve bağımlılıkları)…")
        changed = unchanged = 0
        failed: list[str] = []
        absent: list[str] = []
        keep: set[Target] = set()
        for t in targets:
            sources = sources_for(t) if parse_key(t.key) else None
            if not sources:
                say("info", f"{t.key}: bu dağıtım için üst kaynak tanımlı değil; atlandı")
                continue
            keep.add(t)
            work = tempfile.mkdtemp(prefix=".calisma-", dir=root)
            try:
                did_change, line = _build(root, t, sources, pool, work, say)
                say("ok", line)
                changed += did_change
                unchanged += not did_change
            except LookupError as e:
                absent.append(t.key)
                say("info", str(e))
            except Exception as e:  # noqa: BLE001
                failed.append(t.key)
                say("fail", f"{t.key}: {e}"[:400])
            finally:
                shutil.rmtree(work, ignore_errors=True)
        repos = _write_index(root, keep)
    finally:
        lock.close()
    summary = (f"rpm/apk/pacman: {len(repos)} depo hazır ({changed} güncellendi, {unchanged} güncel), "
               f"diskte {base.disk_usage(root) / 1048576:.0f} MB")
    if absent:
        summary += f"; üst kaynakta olmayan: {', '.join(absent)}"
    if failed:
        raise RuntimeError(f"{summary}; başarısız: {', '.join(failed)} (eldeki kopyaları kullanılır)")
    return summary
