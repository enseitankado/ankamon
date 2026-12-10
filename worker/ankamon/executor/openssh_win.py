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

"""Windows katılımı için Ankamon'da tutulan OpenSSH kurulum paketinin güncellenmesi (kullanıcı isteği 2026-12-04).

Windows istemci katılım betiği OpenSSH sunucusunu Ankamon'daki kopyadan kurar (bkz. backend Api/EnrollApi.php sshZipSha,
nginx /ankamon-openssh-win64.zip). İki kopya vardır:

- İmajdaki kopya: /opt/ankamon/openssh — Dockerfile opensshwin aşaması build'de, Dockerfile'da sabitlenmiş sürümü indirir.
- Güncel kopya: /data/openssh-win — bu modül, GitHub'da daha yeni bir sürüm yayımlandıysa onu buraya indirir.

Güncel kopya varsa (zip + bilgi dosyası) o, yoksa imajdaki kullanılır. Bu yüzden güncel kopya imajdakinden ESKİ kalmamalı:
worker açılışında (her build'den sonra) prune_outdated() imajdaki sürüm aynı ya da daha yeniyse güncel kopyayı siler.

Güven: sürüm ve dosya özeti GitHub API'sinden (resmi PowerShell/Win32-OpenSSH deposu, en son kararlı sürüm) okunur; indirilen
dosyanın SHA-256'sı API'nin yayımladığı özetle (asset digest) tutmazsa ya da zip beklenen dosyaları (sshd.exe,
install-sshd.ps1) içermezse paket kurulmaz ve eldeki kopya aynen kalır. Katılım betiği de indirdiği dosyayı aynı özetle
doğrular. MEB filtresi HTTPS'i kestiğinden yalnız bu bağlantılarda MEB kök sertifikası eklenir (bkz. executor/tools.py).

Zamanlama: Sistem ▸ Zamanlanmış görevler'de varsayılan olarak etkin, 30 günde bir (göç 080). Görev cihazsızdır
(target_mode none); elle "Şimdi çalıştır" ile de çalışır.

Mimariler (kullanıcı isteği 2026-12-07, teshis.htm): x64 (OpenSSH-Win64.zip), x86 (OpenSSH-Win32.zip — 32 bit Windows),
arm64 (OpenSSH-ARM64.zip). Bilgi dosyası her birini "assets" altında tutar; üst düzey sha256/size Win64'tür (eski okuyucular
için). Katılım betiği bilgisayarın gerçek mimarisini yoklar, sunucu ona göre paketi seçer (backend Core/EnrollPlatform.php).
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import re
import ssl
import tempfile
import urllib.request
import zipfile

from .. import meb_tls

IMAGE_DIR = "/opt/ankamon/openssh"
DATA_DIR = "/data/openssh-win"
ZIP_NAME = "OpenSSH-Win64.zip"
ASSETS = {"x64": "OpenSSH-Win64.zip", "x86": "OpenSSH-Win32.zip", "arm64": "OpenSSH-ARM64.zip"}
META_NAME = "openssh-win.json"
REPO = "PowerShell/Win32-OpenSSH"
MEB_CA = "/opt/ankamon/certs/meb-ca.crt"
_HTTP_TIMEOUT = 30
_MAX_ZIP = 64 << 20          # resmi paket ~6 MB; bunun çok üstü beklenmez
_REQUIRED = ("sshd.exe", "install-sshd.ps1")


def _ssl_context() -> ssl.SSLContext:
    # MEB kökü + filtrenin AKI'siz sertifikaları için katılık ayarı (bkz. ankamon.meb_tls).
    return meb_tls.context(MEB_CA)


def _get(url: str, accept: str, limit: int) -> bytes:
    req = urllib.request.Request(url, headers={"Accept": accept})   # istemci kimliği: urllib'in genel Python-urllib başlığı
    with urllib.request.urlopen(req, timeout=_HTTP_TIMEOUT, context=_ssl_context()) as r:
        data = r.read(limit + 1)
    if len(data) > limit:
        raise RuntimeError("İndirilen dosya beklenenden büyük; güvenlik için kullanılmadı.")
    return data


def version_key(version: str) -> tuple[int, ...]:
    """"10.4.0.0p1-Preview" / "v9.8.3.0p2-Preview" → (10, 4, 0, 0, 1) — sürümleri sıralamak için."""
    return tuple(int(n) for n in re.findall(r"\d+", version or ""))


def _read_meta(directory: str) -> dict | None:
    """Klasördeki paketin bilgisi; zip ve geçerli bilgi dosyası birlikte yoksa None."""
    try:
        with open(os.path.join(directory, META_NAME), encoding="utf-8") as f:
            meta = json.load(f)
    except (OSError, ValueError):
        return None
    if not isinstance(meta, dict) or not re.fullmatch(r"[0-9a-f]{64}", str(meta.get("sha256", ""))):
        return None
    if not os.path.isfile(os.path.join(directory, ZIP_NAME)):
        return None
    return meta


def assets_of(directory: str, meta: dict | None) -> dict[str, dict]:
    """Klasördeki paketlerin mimariye göre bilgisi (yalnız dosyası diskte olanlar): {"x64": {"file", "sha256", "size"}, …}.
    "assets" alanı olmayan eski bilgi dosyasında üst düzey sha256 Win64'ündür."""
    if not meta:
        return {}
    raw = meta.get("assets")
    if not isinstance(raw, dict):
        raw = {"x64": {"file": ZIP_NAME, "sha256": meta.get("sha256"), "size": meta.get("size")}}
    out = {}
    for arch, fname in ASSETS.items():
        a = raw.get(arch)
        if (isinstance(a, dict) and a.get("file") == fname and re.fullmatch(r"[0-9a-f]{64}", str(a.get("sha256", "")))
                and os.path.isfile(os.path.join(directory, fname))):
            out[arch] = {"file": fname, "sha256": a["sha256"], "size": a.get("size")}
    return out


def current() -> tuple[str, dict | None]:
    """Katılımda kullanılan paket: (kaynak, bilgi). kaynak 'data' (güncellenmiş) | 'image' (imajdaki) | 'none'."""
    meta = _read_meta(DATA_DIR)
    if meta:
        return "data", meta
    meta = _read_meta(IMAGE_DIR)
    return ("image", meta) if meta else ("none", None)


def _remove_data_copy() -> None:
    # Önce zipler, sonra bilgi dosyası: arada okuyan (nginx/EnrollApi) zipi bulamaz ve ikisi de imajdaki kopyaya döner.
    for name in (*ASSETS.values(), META_NAME):
        try:
            os.remove(os.path.join(DATA_DIR, name))
        except FileNotFoundError:
            pass


def prune_outdated(log=lambda _m: None) -> bool:
    """İmajdaki sürüm güncel kopyayla aynı ya da daha yeniyse VE imaj güncel kopyadaki bütün mimarileri içeriyorsa güncel
    kopyayı siler (build sonrası). Sildiyse True. (Yalnız Win64'lü eski imajla aynı sürümdeki Win32/ARM64 kopyası korunur.)"""
    data, image = _read_meta(DATA_DIR), _read_meta(IMAGE_DIR)
    if data and image and version_key(image.get("version", "")) >= version_key(data.get("version", "")) \
            and set(assets_of(IMAGE_DIR, image)) >= set(assets_of(DATA_DIR, data)):
        _remove_data_copy()
        log(f"Windows yönetim servisi paketi: imajdaki {image['version']} güncel kopyadan ({data['version']}) eski değil; güncel kopya kaldırıldı.")
        return True
    return False


def _latest() -> tuple[str, dict[str, tuple[str, str, int]]]:
    """GitHub'daki en son kararlı sürüm: (sürüm, {mimari: (indirme adresi, sha256, boyut)}). Win64 zorunlu; Win32/ARM64
    özeti yayımlanmışsa eklenir."""
    rel = json.loads(_get(f"https://api.github.com/repos/{REPO}/releases/latest", "application/vnd.github+json", 4 << 20))
    tag = str(rel.get("tag_name") or "")
    if not tag or rel.get("draft") or rel.get("prerelease"):
        raise RuntimeError("GitHub'da yönetim servisinin kararlı bir sürümü bulunamadı.")
    found: dict[str, tuple[str, str, int]] = {}
    for arch, fname in ASSETS.items():
        asset = next((a for a in rel.get("assets") or [] if a.get("name") == fname), None)
        m = re.fullmatch(r"sha256:([0-9a-f]{64})", str((asset or {}).get("digest") or ""))
        if asset and m:
            found[arch] = (str(asset["browser_download_url"]), m.group(1), int(asset.get("size") or 0))
        elif arch == "x64":
            raise RuntimeError(f"{tag} sürümünde {fname} ya da GitHub dosya özeti (SHA-256) yok; doğrulanamayan paket kurulmaz.")
    return tag, found


def _check_zip(path: str) -> None:
    with zipfile.ZipFile(path) as z:
        if z.testzip() is not None:
            raise RuntimeError("İndirilen paket bozuk.")
        names = {os.path.basename(n).lower() for n in z.namelist()}
    missing = [n for n in _REQUIRED if n.lower() not in names]
    if missing:
        raise RuntimeError("İndirilen pakette beklenen dosyalar yok: " + ", ".join(missing))


def update(say=lambda _kind, _msg: None) -> str:
    """GitHub'daki en yeni sürüm katılımda kullanılan kopyadan yeniyse indirir, doğrular ve güncel kopya yapar.
    say(tür, ileti): görev penceresine satır ('info' | 'ok' | 'fail'). Döner: görev özeti. Hata RuntimeError yükseltir;
    hata durumunda eldeki kopyaya dokunulmaz."""
    prune_outdated(lambda m: say("info", m))
    source, meta = current()
    have = (meta or {}).get("version", "")
    where = {"data": "güncellenmiş kopya", "image": "kurulumla gelen kopya", "none": "kopya yok"}[source]
    say("info", f"Ankamon'daki paket: {have or '—'} ({where})")
    say("info", "GitHub'daki en son sürüm soruluyor…")
    have_assets = set(assets_of(DATA_DIR if source == "data" else IMAGE_DIR, meta))
    try:
        tag, found = _latest()
    except RuntimeError:
        raise
    except Exception as e:  # noqa: BLE001 — ağ/TLS/JSON hataları tek iletiyle
        raise RuntimeError(f"GitHub'a ulaşılamadı: {e}") from e
    say("info", f"GitHub'daki en son sürüm: {tag} ({', '.join(ASSETS[a] for a in found)})")
    if have and version_key(tag) <= version_key(have) and set(found) <= have_assets:
        _touch_checked(source)
        return f"Güncel: {have} (GitHub'daki en son sürüm {tag}; {', '.join(sorted(have_assets))})."
    if have and version_key(tag) <= version_key(have):
        say("info", f"Eksik mimari paketi var ({', '.join(sorted(set(found) - have_assets))}); hepsi güncel kopyaya indirilecek.")

    os.makedirs(DATA_DIR, mode=0o755, exist_ok=True)
    tmp: dict[str, str] = {}
    tmp_meta = os.path.join(DATA_DIR, f".bilgi-indiriliyor-{os.getpid()}.json")
    assets: dict[str, dict] = {}
    try:
        for arch, (url, sha, size) in found.items():
            fd, path = tempfile.mkstemp(prefix=".indiriliyor-", suffix=".zip", dir=DATA_DIR)
            os.close(fd)
            tmp[arch] = path
            say("info", f"İndiriliyor: {url} ({size / 1048576:.1f} MB)")
            try:
                data = _get(url, "application/octet-stream", _MAX_ZIP)
            except RuntimeError:
                raise
            except Exception as e:  # noqa: BLE001
                raise RuntimeError(f"Paket indirilemedi ({ASSETS[arch]}): {e}") from e
            got = hashlib.sha256(data).hexdigest()
            if got != sha:
                raise RuntimeError(f"{ASSETS[arch]}: dosya özeti tutmadı (beklenen {sha[:12]}…, gelen {got[:12]}…); paket kullanılmadı.")
            with open(path, "wb") as f:
                f.write(data)
            _check_zip(path)
            os.chmod(path, 0o644)
            assets[arch] = {"file": ASSETS[arch], "sha256": sha, "size": len(data), "source": url}
            say("ok", f"Doğrulandı: {ASSETS[arch]} SHA-256 {sha[:12]}… GitHub'ın yayımladığı özetle aynı, paket içeriği tam.")
        now = dt.datetime.now().astimezone().isoformat(timespec="seconds")
        with open(tmp_meta, "w", encoding="utf-8") as f:
            json.dump({"version": tag, "sha256": assets["x64"]["sha256"], "size": assets["x64"]["size"],
                       "source": assets["x64"]["source"], "downloaded_at": now, "checked_at": now, "assets": assets},
                      f, ensure_ascii=False)
        os.chmod(tmp_meta, 0o644)
        # Yerine koyma sırası: eski zipler kalkar (okuyanlar imajdaki kopyaya döner), yeni bilgi, sonra yeni zipler — bir
        # mimarinin zipi henüz yerinde değilse nginx de EnrollApi de o mimari için imajdaki kopyayı kullanır (özet tutarlı).
        _remove_data_copy()
        os.replace(tmp_meta, os.path.join(DATA_DIR, META_NAME))
        for arch, path in tmp.items():
            os.replace(path, os.path.join(DATA_DIR, ASSETS[arch]))
    finally:
        for path in (*tmp.values(), tmp_meta):
            try:
                os.remove(path)
            except FileNotFoundError:
                pass
    return f"Güncellendi: {have or '—'} → {tag} ({', '.join(ASSETS[a] for a in assets)}). Yeni katılımlar bu sürümü kurar."


def _touch_checked(source: str) -> None:
    """Güncel kopyanın bilgi dosyasına son denetim zamanı (imajdaki kopya salt okunurdur, ona yazılmaz)."""
    if source != "data":
        return
    path = os.path.join(DATA_DIR, META_NAME)
    try:
        with open(path, encoding="utf-8") as f:
            meta = json.load(f)
        meta["checked_at"] = dt.datetime.now().astimezone().isoformat(timespec="seconds")
        fd, tmp = tempfile.mkstemp(prefix=".bilgi-", dir=DATA_DIR)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False)
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)
    except (OSError, ValueError):
        pass
