# SPDX-FileCopyrightText: 2026 Özgür Koca
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Başarım skoru için 7-Zip ikililerinin sunucu önbelleği + ölçüm çıktısının ayrıştırılması (kullanıcı isteği 2026-12-13).

Hazır komut «Başarım skorunu ölç» (actions/benchmark) cihazda 7-Zip'in yerleşik benchmark'ını (`7zz b 3`) çalıştırır. Aracı
cihaz internetten değil Ankamon'dan çeker — diğer araç/paket önbellekleri gibi: ikililer resmi GitHub sürümünden (ip7z/7zip)
indirilir, /data/sevenzip-cache altında tutulur ve nginx /ankamon-7zip/ ile düz HTTP'de sunulur. Aylık zamanlanmış görev
«7-Zip önbelleğini güncelle» (varsayılan 30 günde bir, göç 107) son sürümü denetler, değişmişse bütün ikilileri yeniler. Her
cihaz aynı sürümle ölçüldüğü için skorlar karşılaştırılabilir.

Düzen:
    /data/sevenzip-cache/index.json                      {"version": "26.06", "checked", "updated_at", "files": {anahtar: {...}}}
    /data/sevenzip-cache/<anahtar>/7zz | 7zr.exe          anahtar: linux-x64, linux-arm64, linux-arm, linux-x86, windows

Windows için tek ikili 7zr.exe (bağımsız konsol sürümü; 32 bit olduğundan x64 ve arm64 Windows'ta da çalışır).
Skor: «Avr» satırındaki sıkıştırma ve açma derecelerinin (MIPS) geometrik ortalaması — bkz. parse_benchmark.
"""

from __future__ import annotations

import datetime as _dt
import hashlib
import io
import json
import math
import os
import re
import tarfile
import urllib.request

from . import tools

DATA_DIR = "/data/sevenzip-cache"
URL_PATH = "/ankamon-7zip"
REPO = "ip7z/7zip"
INDEX_NAME = "index.json"
_MAX_BYTES = 16 << 20            # tek indirmenin üst sınırı (yanlış varlık koruması)
_TIMEOUT = 60

# anahtar → (sürüm varlığının adının SON EKİ ya da tam adı, önbellekteki dosya adı, arşivden çıkarılacak üye)
TARGETS: dict[str, tuple[str, str, str | None]] = {
    "linux-x64": ("-linux-x64.tar.xz", "7zz", "7zz"),
    "linux-arm64": ("-linux-arm64.tar.xz", "7zz", "7zz"),
    "linux-arm": ("-linux-arm.tar.xz", "7zz", "7zz"),
    "linux-x86": ("-linux-x86.tar.xz", "7zz", "7zz"),
    "windows": ("7zr.exe", "7zr.exe", None),
    # 7za.exe (AES şifreleme ve gizli dosya listesi -mhe destekler; 7zr.exe desteklemez) bu .7z paketinin içinde, cihazda 7zr.exe
    # ile açılır — Yedekle/Geri al ▸ Taşınabilir Disk (kullanıcı isteği 2026-12-22, bkz. executor/removable_backup.py).
    "windows-extra": ("-extra.7z", "7z-extra.7z", None),
}
_FAMILY_KEYS = {"linux": ("linux-x64", "linux-arm64", "linux-arm", "linux-x86"), "windows": ("windows",)}

# Ölçüm düzeni (cihaz betikleri de aynısını kullanır — actions/benchmark): 3 tur, bütün iş parçacıkları, sözlük en çok 2^22 (yavaş cihazlarda 2^24 ile ölçüm dakikalarca sürüyordu; 2026-12-13)
# (cihazın belleğine göre değişen otomatik sözlük skorları karşılaştırılamaz yapardı).
PASSES = 3
DICT_LOG2 = 22


def _read_index() -> dict:
    try:
        with open(os.path.join(DATA_DIR, INDEX_NAME), encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _intact(index: dict) -> dict[str, dict]:
    """Önbellekte diskteki dosyası dizindeki özetle tutan girdiler: {anahtar: {file, sha256, size}}."""
    out = {}
    for key, ent in (index.get("files") or {}).items():
        if key not in TARGETS or not isinstance(ent, dict):
            continue
        path = os.path.join(DATA_DIR, key, str(ent.get("file") or ""))
        try:
            if os.path.isfile(path) and _sha256(path) == ent.get("sha256"):
                out[key] = ent
        except OSError:
            pass
    return out


def _download(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "ankamon"})
    with urllib.request.urlopen(req, timeout=_TIMEOUT, context=tools._ssl_context()) as r:  # noqa: SLF001
        data = r.read(_MAX_BYTES + 1)
    if len(data) > _MAX_BYTES:
        raise RuntimeError("beklenenden büyük dosya")
    return data


def _extract(key: str, asset_name: str, blob: bytes) -> bytes:
    """İndirilen varlıktan çalıştırılacak ikiliyi çıkarır (Linux: tar.xz içindeki 7zz; Windows: dosyanın kendisi)."""
    _suffix, _file, member = TARGETS[key]
    if member is None and asset_name.endswith(".7z"):
        if blob[:6] != b"7z\xbc\xaf\x27\x1c":
            raise RuntimeError(f"{asset_name}: 7z arşivi değil")
        return blob
    if member is None:
        if blob[:2] != b"MZ":
            raise RuntimeError(f"{asset_name}: Windows çalıştırılabiliri değil")
        return blob
    with tarfile.open(fileobj=io.BytesIO(blob), mode="r:xz") as tar:
        ent = tar.getmember(member)
        if not ent.isfile():
            raise RuntimeError(f"{asset_name}: {member} düz dosya değil")
        data = tar.extractfile(ent).read()
    if data[:4] != b"\x7fELF":
        raise RuntimeError(f"{asset_name}: {member} ELF değil")
    return data


def update(say=lambda _kind, _msg: None) -> str:
    """Zamanlanmış görev «7-Zip önbelleğini güncelle»: son sürümü denetler, değişmişse ya da eksik/bozuk dosya varsa
    ikilileri indirip atomik olarak yerine koyar. Döner: özet; hiçbir ikili hazır değilse RuntimeError (eldeki kopya kalır)."""
    os.makedirs(DATA_DIR, mode=0o755, exist_ok=True)
    index = _read_index()
    have = _intact(index)
    try:
        release = json.loads(tools._api(f"/repos/{REPO}/releases/latest"))  # noqa: SLF001
        version = str(release.get("tag_name") or "").strip()
        assets = {a["name"]: a["browser_download_url"] for a in release.get("assets") or []}
        if not version or not assets:
            raise RuntimeError("son sürüm bilgisi okunamadı")
    except Exception as e:  # noqa: BLE001 — ağ, TLS, API sınırı
        if have:
            say("fail", f"Sürüm denetlenemedi ({e}); eldeki 7-Zip {index.get('version')} kopyası kullanılıyor")
            return f"7-Zip {index.get('version')} (denetlenemedi, eldeki kopya)"
        raise RuntimeError(f"7-Zip sürümü okunamadı ve önbellek boş: {e}") from e

    say("info", f"7-Zip son sürüm: {version} (önbellekte: {index.get('version') or 'yok'})")
    files: dict[str, dict] = {}
    failed: list[str] = []
    for key, (suffix, fname, _member) in TARGETS.items():
        if key in have and index.get("version") == version:
            files[key] = have[key]
            continue
        name = suffix if key == "windows" else next((n for n in assets if n.endswith(suffix)), None)
        try:
            if not name or name not in assets:
                raise RuntimeError("sürümde bu varlık yok")
            say("info", f"{key}: {name} indiriliyor…")
            data = _extract(key, name, _download(assets[name]))
            kdir = os.path.join(DATA_DIR, key)
            os.makedirs(kdir, mode=0o755, exist_ok=True)
            tmp = os.path.join(kdir, f".indiriliyor-{os.getpid()}")
            with open(tmp, "wb") as fh:
                fh.write(data)
            os.chmod(tmp, 0o755)
            os.replace(tmp, os.path.join(kdir, fname))
            files[key] = {"file": fname, "sha256": hashlib.sha256(data).hexdigest(), "size": len(data)}
            say("ok", f"{key}: {len(data) // 1024} KB")
        except Exception as e:  # noqa: BLE001 — biri başarısızsa öbürleri sürer; eldeki kopya kalır
            failed.append(key)
            say("fail", f"{key}: {e}")
            if key in have:
                files[key] = have[key]
    if not files:
        raise RuntimeError("Hiçbir 7-Zip ikilisi hazırlanamadı")
    now = _dt.datetime.now().isoformat(timespec="seconds")
    new = {"version": index.get("version") or version if failed else version, "checked": now,
           "updated_at": now if files != have else index.get("updated_at") or now, "files": files}
    path = os.path.join(DATA_DIR, INDEX_NAME)
    with open(path + ".tmp", "w", encoding="utf-8") as fh:
        json.dump(new, fh, ensure_ascii=False, indent=1)
    os.replace(path + ".tmp", path)
    summary = f"7-Zip {version}: {len(files)}/{len(TARGETS)} ikili hazır"
    if failed:
        summary += f"; indirilemeyen: {', '.join(failed)}"
    return summary


def action_env(family: str) -> dict[str, str]:
    """Hazır işlem benchmark'ın cihaz betiğine giden ortam: ANKAMON_7Z_DOSYALAR "<anahtar>=<sha256> …", ANKAMON_7Z_PORT (nginx'in
    düz HTTP portu; adres cihazın SSH_CONNECTION'ındaki Ankamon adresi), ANKAMON_7Z_YOL, ANKAMON_7Z_PASLAR, ANKAMON_7Z_SOZLUK.
    Önbellek boşsa bir kez doldurulmaya çalışılır; yine boşsa yalnız ölçüm ayarları gider (betik açık iletiyle durur)."""
    keys = _FAMILY_KEYS.get(family)
    if keys is None:
        return {}
    index = _read_index()
    have = _intact(index)
    if not any(k in have for k in keys):
        try:
            update()
            index = _read_index()
            have = _intact(index)
        except Exception:  # noqa: BLE001 — betik "önbellek boş" iletisini kendisi verir
            pass
    port = str(os.environ.get("HTTP_PORT") or "80").strip()
    env = {"ANKAMON_7Z_PASLAR": str(PASSES), "ANKAMON_7Z_SOZLUK": str(DICT_LOG2),
           "ANKAMON_7Z_PORT": port if port.isdigit() else "80", "ANKAMON_7Z_YOL": URL_PATH}
    files = [f"{k}={have[k]['sha256']}" for k in keys if k in have]
    if files:
        env["ANKAMON_7Z_DOSYALAR"] = " ".join(files)
        env["ANKAMON_7Z_SURUM"] = str(index.get("version") or "")
    return env


# --- Ölçüm çıktısı ---------------------------------------------------------------------------------------------------------

_AVR = re.compile(r"^\s*Avr:\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\|\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$", re.M)
_ROW = re.compile(r"^\s*\d+:\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\|\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$", re.M)
_RAM = re.compile(r"RAM size:\s*(\d+)\s*MB.*?# CPU hardware threads:\s*(\d+)", re.S)
_VERSION = re.compile(r"7-Zip[^\n]*?(\d+\.\d+)")


def parse_benchmark(text: str) -> dict | None:
    """7-Zip benchmark çıktısından skor: {"score", "compress", "decompress", "threads", "ram_mb", "version", "passes"}.
    compress/decompress: «Avr» satırındaki derecelendirme (MIPS; "Rating" sütunu); satır yoksa tur satırlarının ortalaması.
    score: ikisinin geometrik ortalaması (kullanıcı isteği 2026-12-13). Ayrıştırılamazsa None."""
    m = _AVR.search(text)
    if m:
        compress, decompress = int(m.group(4)), int(m.group(8))
    else:
        rows = _ROW.findall(text)
        if not rows:
            return None
        compress = round(sum(int(r[3]) for r in rows) / len(rows))
        decompress = round(sum(int(r[7]) for r in rows) / len(rows))
    if compress <= 0 or decompress <= 0:
        return None
    out = {"score": round(math.sqrt(compress * decompress)), "compress": compress, "decompress": decompress,
           "passes": PASSES, "rows": len(_ROW.findall(text))}
    r = _RAM.search(text)
    if r:
        out["ram_mb"], out["threads"] = int(r.group(1)), int(r.group(2))
    v = _VERSION.search(text)
    if v:
        out["version"] = v.group(1)
    return out


def store(conn, device_id: int, output: str) -> dict | None:
    """Ölçüm çıktısını ayrıştırıp devices.perf_* alanlarına yazar (göç 107). Döner: ayrıştırılan sonuç ya da None."""
    result = parse_benchmark(output or "")
    if result is None:
        return None
    conn.execute("UPDATE devices SET perf_score = %s, perf_at = now(), perf_detail = %s::jsonb WHERE id = %s",
                 (result["score"], json.dumps(result), device_id))
    # Açık Varlıklar / alt grup gridleri liste sürümünü yoklar (page.Network.__pollState): skor hemen görünsün (kullanıcı isteği 2026-12-14).
    conn.execute("UPDATE netscan_state SET version = version + 1 WHERE id = 1")
    return result
