# SPDX-FileCopyrightText: 2026 Özgür Koca
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Disk SMART okuma aracının (smartmontools: smartctl) sunucu önbelleği (kullanıcı isteği 2026-12-14).

Hazır komut «Disklerin SMART verisini oku» (actions/info-smart) cihazda smartctl'yi çalıştırır. Araç cihazda kurulu değilse
cihaz internetten değil Ankamon'un önbelleğinden alır — diğer araç/paket önbellekleri gibi; önbellek zamanlanmış görevle
«SMART aracı önbelleğini güncelle» (varsayılan 30 günde bir, göç 108) güncel tutulur.

Linux: smartmontools ve bağımlılıklarının (Depends + Pre-Depends kapanışı) düz apt deposu — ekran istemcisi önbelleğinin
düzeneği (executor/screen_client_cache.py, linux_pkg_cache.py), ayrı kök ve ayrı paket kümesiyle; hedefler aynıdır
(varsayılanlar + yönetilen Linux cihazlar + katılım yoklamaları). smartmontools her dağıtımın ana bileşenindedir. Aynı özetli
.deb Linux paket ve ekran istemcisi önbelleklerinde varsa indirilmez, sabit bağla alınır.

Windows: resmî GitHub sürümünün (smartmontools/smartmontools) kurulum paketi smartmontools-<sürüm>.win32-setup.exe — indirme
kendi MD5 dosyasıyla sınanır, SHA-256 özeti cihaza uzaktan yönetim bağlantısıyla verilir. Cihaz betiği paketi sessiz kurar.

Düzen:
    /data/smart-cache/apt/<ID>/<VERSION_CODENAME>/<ARCH>/{Packages, *.deb}, apt/index.json     (nginx /ankamon-smart/apt/)
    /data/smart-cache/windows/smartmontools-setup.exe, index.json                              (nginx /ankamon-smart/windows/)

Elle sınama (veritabanı gerekmez):

    PYTHONPATH=worker python3 -c "from ankamon.executor import smart_cache as s; \\
        print(s.update_windows(lambda k, m: print(k, m)))"
"""

from __future__ import annotations

import datetime as _dt
import hashlib
import json
import os
import re
import urllib.request

from . import linux_pkg_cache as lpc
from . import linux_pkg_cache_targets as lpt
from . import screen_client_cache as scc
from . import tools

DATA_DIR = "/data/smart-cache"
APT_DIR = os.path.join(DATA_DIR, "apt")
WIN_DIR = os.path.join(DATA_DIR, "windows")
INDEX_NAME = "index.json"
URL_PATH = "/ankamon-smart"
ROOTS = ("smartmontools",)
REPO = "smartmontools/smartmontools"
WIN_FILE = "smartmontools-setup.exe"           # sürümden bağımsız sabit ad (cihaz betiği bu adı çeker)
_WIN_ASSET = re.compile(r"smartmontools-(\d+(?:\.\d+)*)\.win32-setup\.exe")
_MAX_BYTES = 16 << 20                          # tek indirmenin üst sınırı (yanlış varlık koruması)
_TIMEOUT = 60


def _sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _read_index() -> dict:
    try:
        with open(os.path.join(WIN_DIR, INDEX_NAME), encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _intact_windows(index: dict) -> bool:
    """Önbellekteki kurulum paketi dizindeki özetle tutuyor mu (yarım/bozuk dosya cihaza verilmez)."""
    path = os.path.join(WIN_DIR, WIN_FILE)
    try:
        return bool(index.get("sha256")) and os.path.isfile(path) and _sha256(path) == index["sha256"]
    except OSError:
        return False


def _download(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "ankamon"})
    with urllib.request.urlopen(req, timeout=_TIMEOUT, context=tools._ssl_context()) as r:  # noqa: SLF001
        data = r.read(_MAX_BYTES + 1)
    if len(data) > _MAX_BYTES:
        raise RuntimeError("beklenenden büyük dosya")
    return data


def update_linux(conn, say) -> str:
    """Linux deposunu günceller (alt süreçte, linux_pkg_cache.run_cli). Döner: özet; hata RuntimeError."""
    targets = lpt.wanted_targets(conn)
    for t in targets[len(lpt.DEFAULT_TARGETS):]:
        say("info", f"Yönetilen cihazlardan / katılım yoklamalarından: {'/'.join(t)}")
    args = ["--out", APT_DIR, "--roots", ",".join(ROOTS), "--absent-ok"]
    for pool in (lpc.DATA_DIR, scc.APT_DIR):
        if os.path.isdir(pool):
            args += ["--pool-from", pool]
    for t in targets:
        args += ["--target", "/".join(t)]
    return lpc.run_cli(args, say)


def update_windows(say=lambda _kind, _msg: None) -> str:
    """Windows kurulum paketini günceller: son GitHub sürümü denetlenir, değişmişse (ya da dosya eksik/bozuksa) indirilir,
    MD5 dosyasıyla sınanıp atomik olarak yerine konur. Döner: özet; hiçbir kopya yoksa ve indirilemezse RuntimeError."""
    os.makedirs(WIN_DIR, mode=0o755, exist_ok=True)
    index = _read_index()
    have = _intact_windows(index)
    try:
        release = json.loads(tools._api(f"/repos/{REPO}/releases/latest"))  # noqa: SLF001
        assets = {a["name"]: a["browser_download_url"] for a in release.get("assets") or []}
        name = next((n for n in assets if _WIN_ASSET.fullmatch(n)), None)
        if not name:
            raise RuntimeError("son sürümde Windows kurulum paketi yok")
        version = _WIN_ASSET.fullmatch(name).group(1)
    except Exception as e:  # noqa: BLE001 — ağ, TLS, API sınırı
        if have:
            say("fail", f"Sürüm denetlenemedi ({e}); eldeki smartmontools {index.get('version')} kopyası kullanılıyor")
            return f"smartmontools {index.get('version')} (denetlenemedi, eldeki kopya)"
        raise RuntimeError(f"smartmontools Windows sürümü okunamadı ve önbellek boş: {e}") from e

    say("info", f"smartmontools Windows son sürüm: {version} (önbellekte: {index.get('version') or 'yok'})")
    now = _dt.datetime.now().isoformat(timespec="seconds")
    if have and index.get("version") == version:
        index["checked"] = now
        _write_index(index)
        return f"smartmontools {version} (Windows) güncel"
    try:
        say("info", f"{name} indiriliyor…")
        data = _download(assets[name])
        if data[:2] != b"MZ":
            raise RuntimeError(f"{name}: Windows çalıştırılabiliri değil")
        md5_name = name + ".md5"
        if md5_name in assets:
            m = re.match(r"\s*([0-9a-fA-F]{32})\b", _download(assets[md5_name]).decode("ascii", "replace"))
            if m and hashlib.md5(data).hexdigest() != m.group(1).lower():  # noqa: S324 — yayımcının sağladığı bütünlük sınaması
                raise RuntimeError(f"{name}: MD5 özeti yayımcının bildirdiğiyle tutmadı")
        tmp = os.path.join(WIN_DIR, f".indiriliyor-{os.getpid()}")
        with open(tmp, "wb") as fh:
            fh.write(data)
        os.chmod(tmp, 0o644)
        os.replace(tmp, os.path.join(WIN_DIR, WIN_FILE))
    except Exception as e:  # noqa: BLE001 — eldeki kopya kalır
        if have:
            say("fail", f"{e}; eldeki smartmontools {index.get('version')} kopyası kullanılıyor")
            return f"smartmontools {index.get('version')} (yeni sürüm indirilemedi, eldeki kopya)"
        raise RuntimeError(f"smartmontools {version} indirilemedi: {e}") from e
    _write_index({"version": version, "file": WIN_FILE, "asset": name, "sha256": hashlib.sha256(data).hexdigest(),
                  "size": len(data), "checked": now, "updated_at": now})
    say("ok", f"smartmontools {version}: {len(data) // 1024} KB")
    return f"smartmontools {version} (Windows) indirildi"


def _write_index(index: dict) -> None:
    path = os.path.join(WIN_DIR, INDEX_NAME)
    with open(path + ".tmp", "w", encoding="utf-8") as fh:
        json.dump(index, fh, ensure_ascii=False, indent=1)
    os.replace(path + ".tmp", path)


def update(conn, say=lambda _kind, _msg: None) -> str:
    """Zamanlanmış görev «SMART aracı önbelleğini güncelle»: Linux deposu ve Windows paketi ayrı denetlenir; biri başarısızsa
    öbürü yine güncellenir (eldeki kopyalar kalır). Döner: özet; ikisi de başarısızsa RuntimeError."""
    parts, errors = [], []
    say("info", "Linux: smartmontools ve bağımlılıkları denetleniyor…")
    try:
        parts.append("Linux: " + update_linux(conn, say))
    except Exception as e:  # noqa: BLE001
        errors.append(f"Linux: {e}")
        say("fail", f"Linux: {e}"[:400])
    say("info", "Windows: smartmontools kurulum paketi denetleniyor…")
    try:
        parts.append("Windows: " + update_windows(say))
    except Exception as e:  # noqa: BLE001
        errors.append(f"Windows: {e}")
        say("fail", f"Windows: {e}"[:400])
    if not parts:
        raise RuntimeError("; ".join(errors))
    return "; ".join(parts + [f"HATA — {e}" for e in errors])


def action_env(family: str) -> dict[str, str]:
    """Hazır işlem info-smart'ın cihaz betiğine giden ortam (uzaktan yönetim bağlantısıyla, güvenilir kanal). ANKAMON_SMART_PORT
    (nginx'in düz HTTP portu; adres cihazın SSH_CONNECTION'ındaki Ankamon adresi) ve ANKAMON_SMART_YOL ile:
      linux:   ANKAMON_SMART_DEPOLARI "<ID>/<kod adı>/<mimari>=<Packages sha256> …" (boşsa betik internetteki depolara gider)
      windows: ANKAMON_SMART_SHA256, ANKAMON_SMART_SURUM (paket önbellekte yoksa bir kez indirilmeye çalışılır)."""
    port = str(os.environ.get("HTTP_PORT") or "80").strip()
    base = {"ANKAMON_SMART_PORT": port if port.isdigit() else "80", "ANKAMON_SMART_YOL": URL_PATH}
    if family == "linux":
        found = scc.repos(APT_DIR)
        return {**base, "ANKAMON_SMART_DEPOLARI": " ".join(f"{k}={v}" for k, v in sorted(found.items()))} if found else {}
    if family == "windows":
        index = _read_index()
        if not _intact_windows(index):
            try:
                update_windows()
                index = _read_index()
            except Exception:  # noqa: BLE001 — betik «önbellek boş» iletisini kendisi verir
                return {}
        if not _intact_windows(index):
            return {}
        return {**base, "ANKAMON_SMART_SHA256": index["sha256"], "ANKAMON_SMART_SURUM": str(index.get("version") or "")}
    return {}
