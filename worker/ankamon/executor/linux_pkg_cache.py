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

"""Linux istemciler için yerel paket önbelleği: OpenSSH sunucusu ve ethtool (kullanıcı isteği 2026-12-04: "Ankamon'da
Windows için OpenSSH sunucusu tamponlanıyor; Linux için de ilgili paketleri tampona al, internete ulaşılamazsa buradan
kullanılsın. Linux paketlerini ayda bir güncelleyen zamanlanmış görev ekle.").

Linux katılım betiği (backend config/enroll/enroll-linux.sh) cihazın /etc/os-release ID'si, VERSION_CODENAME'i ve
`dpkg --print-architecture` değeriyle şu düz (flat) apt deposunu kullanır:

    http(s)://<sunucu>/ankamon-apt/<ID>/<VERSION_CODENAME>/<ARCH>/
        Packages          — üst depo dizinindeki kıtalar aynen; Filename: ./<dosya>.deb (Size/SHA256 korunur, apt doğrular)
        *.deb
        ankamon-apt.json  — {"generated_at", "checked_at", "id", "codename", "arch", "packages": [{name, version, …}],
                             "sources": [kullanılan dizinlerin adresleri], "unresolved": [...]}
    http(s)://<sunucu>/ankamon-apt/index.json — {"generated_at", "repos": [{id, codename, arch, generated_at, …}]}

nginx /ankamon-apt/ → /data/apt-cache/ (kimlik doğrulamasız: içerik herkese açık özgür yazılım; düz HTTP'de de kalır).

İçerik: ROOTS'un Depends + Pre-Depends kapanışı (bkz. linux_pkg_cache_index.closure) — temel kitaplıklar da girer, cihazdaki
apt yalnız eksik/eski olanı alır; Recommends alınmaz. Hedefler ve üst depolar: linux_pkg_cache_targets (varsayılan liste +
yönetilen Linux cihazların değerleri); listede olmayan eski depolar silinir.

Güven: depo dizini (Release + Packages) üst kaynak HTTPS destekliyorsa HTTPS ile (MEB kök sertifikası eklenerek — bkz.
executor/tools.py) okunur; Packages dosyasının SHA-256'sı Release'tekiyle, her .deb'in SHA-256'sı ve boyutu Packages'takiyle
tutmazsa kullanılmaz. Paketler düz HTTP ile iner (özetle doğrulanır). HTTPS'i bozuk kaynaklarda (depo.etap.org.tr,
raspbian) Release da düz HTTP'dir — ankamon-apt.json "sources" bunu adresin şemasıyla gösterir. OpenPGP imzası
denetlenmez (konteynerde gpgv ve dağıtım anahtarlıkları yok).

Yazım: her hedef ayrı kuşak dizinine (.<arch>.<zaman>) kurulur, <arch> bir sembolik bağdır ve tek os.replace ile yeni
kuşağa döner (okuyan hiçbir an yarım depo görmez). Değişmeyen .deb'ler indirilmez: aynı SHA-256'lı dosya önbellekte (başka
hedef ya da önceki kuşak) varsa sabit bağ (hard link) kurulur. Bir önceki kuşak, sürmekte olan indirmeler kırılmasın diye
bir sonraki çalışmaya dek kalır. Bir hedef başarısız olursa onun eldeki kuşağı aynen kalır, diğerleri sürer.

Zamanlama: Sistem ▸ Zamanlanmış görevler'de varsayılan olarak etkin, 30 günde bir (göç 082; kurulum/güncellemeden sonra
bir kez hemen). Görev cihazsızdır (target_mode none); iş, belleği yürütücüde kalmasın diye alt süreçte yapılır (run_job).
Elle sınama (konteyner dışında da çalışır, veritabanı gerekmez):

    PYTHONPATH=worker python3 -m ankamon.executor.linux_pkg_cache --out /tmp/apt-cache [--target pardus/etap-yirmiuc/amd64 …]

rpm/apk/pacman (teshis.htm matrisi, 2026-12-07) aynı görevle /data/pkg-cache'e kurulur: bkz. linux_pkg_cache_multi.

Aynı düzenek başka paket kümeleri için de kullanılır (--roots): ekran izleme istemcisi x11vnc'nin deposu /data/screen-client-cache/apt
(executor/screen_client_cache.py, haftalık «Ekran istemcisi paketlerini güncelle»). --pool-from verilen önbellekteki aynı özetli
.deb'ler indirilmez, sabit bağla alınır (ortak kitaplıklar iki önbellekte bir kez yer kaplar); --absent-ok ile kökü üst kaynakta
olmayan hedef hata değil «üst kaynakta yok» sayılır; --components ana bileşene ek bileşen (Ubuntu universe) ister.
"""

from __future__ import annotations

import datetime as dt
import fcntl
import hashlib
import json
import os
import re
import shutil
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import NamedTuple

from .. import meb_tls
from . import linux_pkg_cache_index as debindex
from . import linux_pkg_cache_targets as lpt
from .linux_pkg_cache_targets import ARCHS, Source

DATA_DIR = "/data/apt-cache"
META_NAME = "ankamon-apt.json"
INDEX_NAME = "index.json"
ROOTS = ("openssh-server", "ethtool")
MEB_CA = "/opt/ankamon/certs/meb-ca.crt"
_HTTP_TIMEOUT = 60
_MAX_INDEX = 256 << 20       # en büyük sıkıştırmasız Packages ~70 MB
_MAX_RELEASE = 8 << 20


# --- ağ ---

def _ssl_context() -> ssl.SSLContext:
    # MEB kökü + filtrenin AKI'siz sertifikaları için katılık ayarı (bkz. ankamon.meb_tls).
    return meb_tls.context(MEB_CA)


def _open(url: str):
    req = urllib.request.Request(url)   # istemci kimliği: urllib'in genel Python-urllib başlığı
    return urllib.request.urlopen(req, timeout=_HTTP_TIMEOUT, context=_ssl_context() if url.startswith("https:") else None)


def _retry(fn):
    """Geçici ağ hatalarında (zaman aşımı, TLS el sıkışması, bağlantı kopması — MEB ağında sık) iki kez daha dener;
    HTTP hata yanıtı (404 vb.) yinelenmez."""
    for attempt in range(3):
        try:
            return fn()
        except urllib.error.HTTPError:
            raise
        except (urllib.error.URLError, OSError):
            if attempt == 2:
                raise
            time.sleep(5 * (attempt + 1))
    return None


def _download(url: str, dest: str, limit: int, size: int | None = None, sha256: str | None = None) -> str:
    """url'yi dest'e indirir (akış), boyut/özet tutmazsa RuntimeError. Döner: yanıtın son adresi (yönlendirme sonrası)."""
    return _retry(lambda: _download_once(url, dest, limit, size, sha256))


def _download_once(url: str, dest: str, limit: int, size: int | None, sha256: str | None) -> str:
    h = hashlib.sha256()
    n = 0
    with _open(url) as r, open(dest, "wb") as f:
        final = r.geturl()
        while True:
            chunk = r.read(1 << 16)
            if not chunk:
                break
            n += len(chunk)
            if n > limit:
                raise RuntimeError(f"{url}: beklenenden büyük")
            h.update(chunk)
            f.write(chunk)
    if size is not None and n != size:
        raise RuntimeError(f"{url}: boyut tutmadı ({n} ≠ {size})")
    if sha256 and h.hexdigest() != sha256:
        raise RuntimeError(f"{url}: SHA-256 tutmadı")
    return final


def _release_hashes(text: str) -> dict[str, tuple[str, int]]:
    """Release'in SHA256 bölümü: yol → (özet, boyut)."""
    out, inside = {}, False
    for line in text.splitlines():
        if not line[:1].isspace():
            inside = line.startswith("SHA256:")
            continue
        parts = line.split()
        if inside and len(parts) == 3 and re.fullmatch(r"[0-9a-f]{64}", parts[0]):
            out[parts[2]] = (parts[0], int(parts[1]))
    return out


class _Index(NamedTuple):
    path: str            # indirilen (sıkıştırılmış) Packages dosyası
    url: str             # indirildiği adres
    pool: str            # .deb'lerin birincil kökü (düz HTTP)
    mirror: str          # Release'i veren ayna (yönlendirme sonrası) — .deb ikinci deneme kökü


def _fetch_indexes(src: Source, archs: tuple[str, ...], work: str, n: int) -> dict[str, _Index]:
    """Kaynağın Release'ini ve istenen mimarilerin Packages dizinlerini indirip doğrular: mimari → dizin. Dizin üst
    kaynakta yoksa (Release 404) ya da mimari o dizinde yoksa o mimari dönmez."""
    scheme = "https" if src.https else "http"
    rel_url = f"{scheme}://{src.base}/dists/{src.suite}/Release"
    def read_release() -> tuple[str, str]:
        with _open(rel_url) as r:
            return r.geturl(), r.read(_MAX_RELEASE + 1).decode("utf-8", "replace")
    try:
        final, text = _retry(read_release)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return {}
        raise
    if src.https and not final.startswith("https:"):
        raise RuntimeError(f"{rel_url}: HTTPS'ten düz HTTP'ye yönlendirildi; dizin doğrulanamaz")
    if len(text) > _MAX_RELEASE:
        raise RuntimeError(f"{rel_url}: beklenenden büyük")
    hashes = _release_hashes(text)
    tail = f"dists/{src.suite}/Release"
    if final.endswith("/" + tail):
        # Yönlendirici (ör. depo.pardus.org.tr → ayna) varsa Packages AYNI aynadan okunur: Release ile eşlenmiş olsun.
        mirror = final[: -len(tail)]
    else:
        mirror = f"{scheme}://{src.base}/"
    dists = f"{mirror}dists/{src.suite}/"
    out: dict[str, _Index] = {}
    for arch in archs:
        stem = f"{src.component}/binary-{arch}/Packages"
        names = [stem + ext for ext in (".xz", ".bz2", ".gz", "") if stem + ext in hashes]
        last_error: Exception | None = None
        for name in names:
            sha, size = hashes[name]
            dest = os.path.join(work, f"{n}-{arch}-" + os.path.basename(name))
            try:
                _download(dists + name, dest, _MAX_INDEX, size, sha)
                out[arch] = _Index(dest, dists + name, f"http://{src.base}/", mirror)
                break
            except urllib.error.HTTPError as e:
                last_error = e
                if e.code != 404:
                    raise
        if names and arch not in out:
            raise RuntimeError(f"{dists}{stem}: indirilemedi ({last_error})")
    return out


# --- yerel depo ---

def _local_name(filename: str) -> str:
    base = os.path.basename(filename)
    return re.sub(r"[^A-Za-z0-9.+~_-]", "_", base).lstrip(".") or "paket.deb"


def _now() -> str:
    return dt.datetime.now().astimezone().isoformat(timespec="seconds")


def _read_json(path: str) -> dict | None:
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def _write_json(path: str, data: dict) -> None:
    fd, tmp = tempfile.mkstemp(prefix=".yaziliyor-", dir=os.path.dirname(path))
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    os.chmod(tmp, 0o644)
    os.replace(tmp, path)


def _current(root: str, target: tuple[str, str, str]) -> tuple[str | None, dict | None]:
    """Hedefin yayımdaki kuşağı: (dizin, bilgi)."""
    link = os.path.join(root, *target)
    if not os.path.islink(link):
        return None, None
    gen = os.path.realpath(link)
    meta = _read_json(os.path.join(gen, META_NAME))
    return (gen, meta) if meta and os.path.isfile(os.path.join(gen, "Packages")) else (None, None)


def _pool(root: str) -> dict[str, str]:
    """Önbellekteki bütün .deb'ler: SHA-256 → yol (yeniden indirmek yerine sabit bağ kurmak için)."""
    out: dict[str, str] = {}
    for id_ in _subdirs(root):
        for codename in _subdirs(os.path.join(root, id_)):
            for arch in ARCHS:
                gen, meta = _current(root, (id_, codename, arch))
                for p in (meta or {}).get("packages") or []:
                    path = os.path.join(gen or "", str(p.get("file") or ""))
                    if p.get("sha256") and p.get("file") and os.path.isfile(path):
                        out.setdefault(p["sha256"], path)
    return out


def _subdirs(path: str) -> list[str]:
    try:
        return sorted(n for n in os.listdir(path) if not n.startswith(".") and os.path.isdir(os.path.join(path, n))
                      and not os.path.islink(os.path.join(path, n)))
    except OSError:
        return []


def _place(entry: dict, gen: str, pool: dict[str, str], idx: _Index) -> bool:
    """Paketi kuşak dizinine koyar: önbellekte aynı özetli dosya varsa sabit bağ, yoksa indirir. İndirdiyse True."""
    dest = os.path.join(gen, entry["file"])
    have = pool.get(entry["sha256"])
    if have and os.path.isfile(have):
        try:
            os.link(have, dest)
        except OSError:
            shutil.copyfile(have, dest)
            os.chmod(dest, 0o644)
        return False
    tmp = dest + ".indiriliyor"
    quoted = urllib.parse.quote(entry["upstream"], safe="/~%")
    errors = []
    for base in dict.fromkeys((idx.pool, idx.mirror)):
        try:
            _download(base + quoted, tmp, entry["size"] + 1, entry["size"], entry["sha256"])
            break
        except Exception as e:  # noqa: BLE001 — ikinci aynayı dene
            errors.append(str(e))
    else:
        try:
            os.remove(tmp)
        except FileNotFoundError:
            pass
        raise RuntimeError(f"{entry['name']} indirilemedi: {'; '.join(errors)}"[:300])
    os.chmod(tmp, 0o644)
    os.replace(tmp, dest)
    pool[entry["sha256"]] = dest
    return True


def _entry(st: list[str], label: str, idx: _Index) -> dict:
    """Seçilen kıtadan depo kaydı: Filename yerel dosyaya çevrilir (Size/SHA256 aynen kalır, apt doğrular)."""
    name, upstream = debindex.field(st, "Package"), debindex.field(st, "Filename")
    sha, size = debindex.field(st, "SHA256"), debindex.field(st, "Size")
    if not (upstream and re.fullmatch(r"[0-9a-f]{64}", sha) and size.isdigit()) or ".." in upstream:
        raise RuntimeError(f"{label}: {name} kaydı eksik (Filename/SHA256/Size)")
    local = _local_name(upstream)
    return {"name": name, "version": debindex.field(st, "Version"), "arch": debindex.field(st, "Architecture"),
            "file": local, "sha256": sha, "size": int(size), "upstream": upstream, "idx": idx,
            "stanza": "\n".join(f"Filename: ./{local}" if line.startswith("Filename:") else line for line in st)}


def _build(root: str, target: tuple[str, str, str], sources: list[Source], pool: dict[str, str], work: str,
           say, roots: tuple[str, ...] = ROOTS, absent_ok: bool = False) -> tuple[bool, str]:
    """Tek hedefin deposunu kurar/günceller. Döner: (değişti mi, tek satırlık sonuç). Hata RuntimeError (eldeki kuşak
    kalır); üst kaynakta bu sürüm/mimari için hiç depo yoksa (absent_ok'ta kök paket yoksa da) LookupError."""
    label = "/".join(target)
    arch = target[2]
    companions = lpt.companion_archs(target)
    indexes: list[_Index] = []
    extra: dict[str, list[_Index]] = {ca: [] for ca in companions}
    for n, src in enumerate(sources):
        got = _fetch_indexes(src, (arch, *companions), work, n)
        if arch in got:
            indexes.append(got[arch])
        for ca in companions:
            if ca in got:
                extra[ca].append(got[ca])
    if not indexes:
        raise LookupError(f"{label}: üst kaynakta bu sürüm/mimari için depo yok")

    best: dict[str, debindex.Candidate] = {}
    for k, idx in enumerate(indexes):
        with debindex.open_index(idx.path) as f:
            debindex.merge_best(best, f, k)
    chosen, problems = debindex.closure(best, roots)
    del best
    missing = [r for r in roots if r not in chosen]
    if missing:
        raise (LookupError if absent_ok else RuntimeError)(f"{label}: {', '.join(missing)} üst kaynakta bulunamadı")

    entries: list[dict] = []
    for k, idx in enumerate(indexes):
        want = {name: c.version for name, c in chosen.items() if c.source == k}
        if not want:
            continue
        with debindex.open_index(idx.path) as f:
            for st in debindex.stanzas(f):
                name = debindex.field(st, "Package")
                if name in want and want[name] == debindex.field(st, "Version"):
                    del want[name]
                    entries.append(_entry(st, label, idx))
                    if not want:
                        break
    if len(entries) != len(chosen):
        raise RuntimeError(f"{label}: dizin tutarsız (seçilen paketin kaydı bulunamadı)")
    # Eş mimari (ör. amd64 + i386, bkz. linux_pkg_cache_targets.companion_archs): kapanıştaki "Multi-Arch: same"
    # kitaplıkların AYNI sürümlü yapıları. Cihazda kitaplığın i386'sı da kuruluysa (wine) amd64'ü ancak onunla birlikte
    # güncellenebilir; yoksa apt "libssl3:i386 (!= …) bozulur" diye kurulumu reddeder.
    for ca in companions:
        want = {name: c.version for name, c in chosen.items()}
        for idx in extra[ca]:
            with debindex.open_index(idx.path) as f:
                for st in debindex.stanzas(f):
                    name = debindex.field(st, "Package")
                    if (name in want and want[name] == debindex.field(st, "Version")
                            and debindex.field(st, "Multi-Arch") == "same"):
                        del want[name]
                        entries.append(_entry(st, label, idx))
    if len({e["file"] for e in entries}) != len(entries):
        raise RuntimeError(f"{label}: dosya adı çakıştı")
    entries.sort(key=lambda e: (e["name"], e["arch"] != arch, e["arch"]))
    total = sum(e["size"] for e in entries)
    for p in problems:
        say("info", f"{label}: uyarı — {p}")

    gen_now, meta_now = _current(root, target)
    same = meta_now and sorted((str(p.get("name")), str(p.get("sha256"))) for p in meta_now.get("packages") or []) == \
        sorted((e["name"], e["sha256"]) for e in entries)
    if same and all(os.path.isfile(os.path.join(gen_now, e["file"])) for e in entries):
        meta_now["checked_at"] = _now()
        _write_json(os.path.join(gen_now, META_NAME), meta_now)
        return False, f"{label}: güncel — {len(entries)} paket, {total / 1048576:.1f} MB"

    tdir = os.path.join(root, target[0], target[1])
    os.makedirs(tdir, mode=0o755, exist_ok=True)
    gen_name = f".{arch}.{time.strftime('%Y%m%dT%H%M%S')}"
    gen = os.path.join(tdir, gen_name)
    building = gen + ".tmp"
    shutil.rmtree(building, ignore_errors=True)
    os.makedirs(building, mode=0o755)
    os.chmod(building, 0o755)
    try:
        fetched = fetched_bytes = 0
        for e in entries:
            if _place(e, building, pool, e["idx"]):
                fetched += 1
                fetched_bytes += e["size"]
        with open(os.path.join(building, "Packages"), "w", encoding="utf-8") as f:
            f.write("\n\n".join(e["stanza"] for e in entries) + "\n")
        os.chmod(os.path.join(building, "Packages"), 0o644)
        now = _now()
        _write_json(os.path.join(building, META_NAME), {
            "generated_at": now, "checked_at": now, "id": target[0], "codename": target[1], "arch": arch,
            "companion_archs": list(companions), "roots": list(roots), "size_bytes": total,
            "packages": [{k: e[k] for k in ("name", "version", "arch", "file", "sha256", "size")} for e in entries],
            "sources": [idx.url for idx in indexes + [i for ca in companions for i in extra[ca]]],
            "unresolved": problems})
        os.rename(building, gen)
    except BaseException:
        shutil.rmtree(building, ignore_errors=True)
        for e in entries:                       # bu kuşağa inen dosyalar havuzdan da çıkar
            if pool.get(e["sha256"], "").startswith(building + os.sep):
                pool.pop(e["sha256"], None)
        raise
    _publish(tdir, arch, gen_name)
    for e in entries:                           # havuz artık yayımdaki yolu göstersin
        pool[e["sha256"]] = os.path.join(gen, e["file"])
    old = "eldeki kopya yoktu" if not meta_now else f"{len(entries) - fetched} paket önceki kopyadan"
    return True, (f"{label}: güncellendi — {len(entries)} paket, {total / 1048576:.1f} MB; "
                  f"{fetched} paket indirildi ({fetched_bytes / 1048576:.1f} MB), {old}")


def _publish(tdir: str, arch: str, gen_name: str) -> None:
    """<arch> bağını tek adımda yeni kuşağa çevirir; önceki kuşak (sürmekte olan indirmeler için) kalır, daha eskiler silinir."""
    link = os.path.join(tdir, arch)
    tmp = os.path.join(tdir, f".{arch}.bag-{os.getpid()}")
    try:
        os.remove(tmp)
    except FileNotFoundError:
        pass
    os.symlink(gen_name, tmp)
    if os.path.isdir(link) and not os.path.islink(link):
        shutil.rmtree(link)
    previous = os.readlink(link) if os.path.islink(link) else None
    os.replace(tmp, link)
    for name in os.listdir(tdir):
        if name.startswith(f".{arch}.") and name not in (gen_name, previous):
            path = os.path.join(tdir, name)
            if os.path.islink(path) or not os.path.isdir(path):
                os.remove(path)
            else:
                shutil.rmtree(path, ignore_errors=True)


def _remove_target(root: str, target: tuple[str, str, str]) -> None:
    tdir = os.path.join(root, target[0], target[1])
    arch = target[2]
    for name in os.listdir(tdir):
        if name == arch or name.startswith(f".{arch}."):
            path = os.path.join(tdir, name)
            if os.path.islink(path) or not os.path.isdir(path):
                os.remove(path)
            else:
                shutil.rmtree(path, ignore_errors=True)
    for d in (tdir, os.path.dirname(tdir)):
        try:
            os.rmdir(d)
        except OSError:
            break


def _write_index(root: str, keep: set[tuple[str, str, str]], roots: tuple[str, ...] = ROOTS) -> list[dict]:
    """Önbellekteki depoları index.json'a yazar; listede olmayan (artık hedef olmayan) depolar silinir."""
    repos = []
    for id_ in _subdirs(root):
        for codename in _subdirs(os.path.join(root, id_)):
            for arch in ARCHS:
                target = (id_, codename, arch)
                link = os.path.join(root, *target)
                if not os.path.lexists(link):
                    continue
                if target not in keep:
                    _remove_target(root, target)
                    continue
                gen, meta = _current(root, target)
                if meta:
                    repos.append({"id": id_, "codename": codename, "arch": arch, "path": "/".join(target) + "/",
                                  "generated_at": meta.get("generated_at"), "checked_at": meta.get("checked_at"),
                                  "packages": len(meta.get("packages") or []), "size_bytes": meta.get("size_bytes")})
    _write_json(os.path.join(root, INDEX_NAME), {"generated_at": _now(), "roots": list(roots), "repos": repos})
    return repos


def disk_usage(root: str) -> int:
    """Önbelleğin diskte kapladığı bayt (sabit bağlı dosyalar bir kez sayılır)."""
    seen, total = set(), 0
    for dirpath, _dirs, files in os.walk(root):
        for fn in files:
            try:
                st = os.lstat(os.path.join(dirpath, fn))
            except OSError:
                continue
            if (st.st_dev, st.st_ino) not in seen:
                seen.add((st.st_dev, st.st_ino))
                total += st.st_size
    return total


def update(say=lambda _kind, _msg: None, root: str = DATA_DIR, targets: list[tuple[str, str, str]] | None = None,
           roots: tuple[str, ...] = ROOTS, pool_from: tuple[str, ...] = (), components: tuple[str, ...] = (),
           absent_ok: bool = False) -> str:
    """Önbelleği günceller: targets (yoksa DEFAULT_TARGETS) kurulur/güncellenir, listede olmayan eski depolar silinir.
    say(tür, ileti): görev penceresine satır. Döner: görev özeti. Hedeflerden biri başarısızsa (diğerleri tamamlandıktan
    sonra) RuntimeError — başarısız hedefin eldeki kopyası kalır. roots: kapanışı alınacak paketler; pool_from: aynı özetli
    .deb'lerin sabit bağla alınacağı başka önbellekler; components: ek depo bileşenleri (bkz. sources_for)."""
    targets = list(lpt.DEFAULT_TARGETS) if targets is None else targets
    os.makedirs(root, mode=0o755, exist_ok=True)
    lock = open(os.path.join(root, ".kilit"), "w")
    try:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise RuntimeError("Linux paket önbelleği zaten güncelleniyor.") from None
        for name in os.listdir(root):          # yarıda kalmış çalışmanın artıkları
            if name.startswith(".calisma-"):
                shutil.rmtree(os.path.join(root, name), ignore_errors=True)
        pool = {}
        for other in pool_from:                # başka önbellekteki aynı dosyalar (sabit bağ; aynı dosya sistemi)
            if os.path.isdir(other) and os.path.abspath(other) != os.path.abspath(root):
                pool.update(_pool(other))
        pool.update(_pool(root))
        say("info", f"{len(targets)} depo denetleniyor ({', '.join(roots)} ve bağımlılıkları)…")
        changed = unchanged = 0
        failed: list[str] = []
        absent: list[str] = []
        keep = set()
        for target in targets:
            label = "/".join(target)
            sources = lpt.sources_for(*target, components=components) if lpt.valid_target(target) else None
            if not sources:
                say("info", f"{label}: bu dağıtım için üst kaynak tanımlı değil; atlandı")
                continue
            keep.add(target)
            work = tempfile.mkdtemp(prefix=".calisma-", dir=root)
            try:
                did_change, line = _build(root, target, sources, pool, work, say, roots, absent_ok)
                say("ok", line)
                changed += did_change
                unchanged += not did_change
            except LookupError as e:
                absent.append(label)
                say("info", str(e))
            except Exception as e:  # noqa: BLE001 — bir hedefin hatası diğerlerini durdurmasın
                failed.append(label)
                say("fail", f"{label}: {e}"[:400])
            finally:
                shutil.rmtree(work, ignore_errors=True)
        repos = _write_index(root, keep, roots)
    finally:
        lock.close()
    summary = f"{len(repos)} depo hazır ({changed} güncellendi, {unchanged} güncel), diskte {disk_usage(root) / 1048576:.0f} MB"
    if absent:
        summary += f"; üst kaynakta olmayan: {', '.join(absent)}"
    if failed:
        raise RuntimeError(f"{summary}; başarısız: {', '.join(failed)} (eldeki kopyaları kullanılır)")
    return summary


# Alt süreçle yürütücü arasındaki satır biçimi: "[tür] ileti" görev penceresine, son satır "##ÖZET …" ya da "##HATA …".
_LINE_RE = re.compile(r"\[(info|ok|fail|err)\] (.*)")
_JOB_TIMEOUT = 3 * 3600


def run_job(conn, say) -> str:
    """Zamanlanmış/elle görev (runner): hedefler veritabanından (varsayılanlar + yönetilen Linux cihazlar + katılım
    yoklamalarının seçtiği paket anahtarları); deb depoları /data/apt-cache'e, rpm/apk/pacman depoları /data/pkg-cache'e
    (executor/linux_pkg_cache_multi.py). İş ayrı bir alt süreçte düşük öncelikle (nice) yapılır — dizin ayrıştırmanın
    belleği (deb ~60 MB, Fedora primary ~300 MB) iş bitince işletim sistemine döner, yürütücü şişmez. Döner: görev özeti;
    hata RuntimeError."""
    from . import linux_pkg_cache_multi as multi
    targets = lpt.wanted_targets(conn)
    for t in targets[len(lpt.DEFAULT_TARGETS):]:
        say("info", f"Yönetilen cihazlardan / katılım yoklamalarından: {'/'.join(t)}")
    others = multi.wanted_targets(conn)
    for t in others[len(multi.DEFAULT_TARGETS):]:
        say("info", f"Katılım yoklamalarından: {t.key}")
    args = ["--out", DATA_DIR, "--pkg-out", multi.PKG_DIR]
    for t in targets:
        args += ["--target", "/".join(t)]
    for t in others:
        args += ["--target", t.key]
    return run_cli(args, say)


def run_cli(args: list[str], say) -> str:
    """Bu modülün komut satırını (main) alt süreçte düşük öncelikle çalıştırır; satırlarını say'e aktarır. Ekran istemcisi
    önbelleği de (executor/screen_client_cache.py) bunu kullanır. Döner: özet; hata RuntimeError."""
    worker_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    cmd = ["nice", "-n", "10", sys.executable, "-m", "ankamon.executor.linux_pkg_cache", *args]
    result, error = "", ""
    with subprocess.Popen(cmd, cwd=worker_dir, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                          encoding="utf-8", errors="replace") as proc:
        timer = threading.Timer(_JOB_TIMEOUT, proc.kill)
        timer.start()
        try:
            for line in proc.stdout:
                line = line.rstrip("\n")
                if line.startswith("##ÖZET "):
                    result = line[len("##ÖZET "):]
                elif line.startswith("##HATA "):
                    error = line[len("##HATA "):]
                elif m := _LINE_RE.fullmatch(line):
                    say(m.group(1), m.group(2))
                elif line.strip():
                    say("err", line[:400])
            rc = proc.wait()
        finally:
            timer.cancel()
    if rc < 0 and not error:
        error = f"süre aşıldı ya da durduruldu (sinyal {-rc})"
    if error or rc != 0 or not result:
        raise RuntimeError(error or f"önbellek güncellenemedi (çıkış kodu {rc})")
    return result


def main() -> None:
    import argparse
    from . import linux_pkg_cache_multi as multi
    ap = argparse.ArgumentParser(description="Linux paket önbelleğini kurar/günceller (veritabanı gerekmez).")
    ap.add_argument("--out", help="deb önbelleğinin kök dizini (ör. /tmp/apt-cache)")
    ap.add_argument("--pkg-out", help="rpm/apk/pacman önbelleğinin kök dizini (ör. /tmp/pkg-cache)")
    ap.add_argument("--roots", default=",".join(ROOTS),
                    help="deb önbelleğine kapanışıyla alınacak paketler, virgülle (varsayılan: openssh-server,ethtool)")
    ap.add_argument("--pool-from", action="append", default=[],
                    help="aynı özetli .deb'lerin indirilmeden sabit bağla alınacağı başka deb önbelleği (ör. /data/apt-cache)")
    ap.add_argument("--components", default="", help="ana bileşene ek depo bileşenleri, virgülle (ör. universe)")
    ap.add_argument("--absent-ok", action="store_true",
                    help="kök paketi üst kaynakta olmayan hedef hata değil, «üst kaynakta yok» sayılır")
    ap.add_argument("--target", action="append", default=[],
                    help="deb: ID/KODADI/MİMARİ (ör. pardus/etap-yirmiuc/amd64); diğerleri: BİÇİM/DAĞITIM/SÜRÜM/MİMARİ "
                         "(ör. rpm/almalinux/9/x86_64). Hiç verilmezse varsayılan listeler; verilirse yalnız verilen "
                         "türün listesi değişir (listede olmayan eski depolar silinir), öteki türe dokunulmaz.")
    args = ap.parse_args()
    if not args.out and not args.pkg_out:
        ap.error("--out ya da --pkg-out gerekli")
    debs, others = [], []
    for raw in args.target:
        parts = tuple(raw.split("/"))
        if len(parts) == 3:
            debs.append(parts)
        elif multi.parse_key(raw):
            others.append(multi.parse_key(raw))
        else:
            ap.error(f"geçersiz hedef: {raw}")
    roots = tuple(r for r in args.roots.split(",") if r)
    if not roots or not all(re.fullmatch(r"[a-z0-9][a-z0-9.+-]{0,99}", r) for r in roots):
        ap.error(f"geçersiz --roots: {args.roots}")
    components = tuple(c for c in args.components.split(",") if c)
    if not all(re.fullmatch(r"[a-z0-9-]{1,40}", c) for c in components):
        ap.error(f"geçersiz --components: {args.components}")
    say = lambda kind, msg: print(f"[{kind}] {_one_line(msg)}", flush=True)  # noqa: E731
    jobs = []
    if args.out and (debs or not args.target):
        jobs.append(lambda: update(say, os.path.abspath(args.out), debs or None, roots,
                                   tuple(os.path.abspath(p) for p in args.pool_from), components, args.absent_ok))
    if args.pkg_out and (others or not args.target):
        jobs.append(lambda: multi.update(say, os.path.abspath(args.pkg_out), others or None))
    summaries, errors = [], []
    for job in jobs:
        try:
            summaries.append(job())
        except RuntimeError as e:
            errors.append(str(e))
    if errors:
        print(f"##HATA {_one_line('; '.join(summaries + errors))}", flush=True)
        sys.exit(1)
    print(f"##ÖZET {_one_line('; '.join(summaries))}", flush=True)


def _one_line(text: str) -> str:
    return " ".join(str(text).split())


if __name__ == "__main__":
    main()


