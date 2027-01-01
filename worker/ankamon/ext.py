# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Eklentilerin (ext/<ad>) worker tarafındaki yardımcıları.

Ayarlar: değerler çekirdeğin settings tablosunda "ext.<ad>.<key>" anahtarlarıyla durur (bkz. backend
Core\\Extensions ve Api\\ExtensionsApi; arayüzde Sistem ▸ Eklentiler düzenler). Eklenti worker
görevi değeri şöyle okur:

    from ankamon.ext import setting
    enabled = setting(conn, "<ad>", "<key>", default=False)

Cihaz kimliği satırları (device_identity_rows): ext/<ad>/worker/device_identity.py içinde
ROWS(conn, device_ids) → {device_id: [[ad, değer], …]} tanımlayan eklenti, cihazın kilit ekranındaki kimlik
bilgisine satır ekler (ör. demirbaş numarası). Çekirdek hiçbir eklentiyi adıyla bilmez.

Cihaz yoklamalarına eklenti parçaları (ext/<ad>/worker/device_probes.py — hepsi isteğe bağlı):
  - ACCOUNT_PROBES = [{"marker", "shell", "fact", "parse"}]: hesap listesi betiğine (executor/accounts.py) eklenen kabuk
    parçası; çıktıda "marker" ile başlayan satırı parse(metin, USERNAME_RE) → (özet, {hesap adı: {alan: değer}}) | None
    çözer; özet devices.facts.<fact>'e yazılır, bayraklar hesap listesinin öğelerine eklenir.
  - SESSION_PARTS = [{"script", "shutdown", "netifs"}]: oturum yoklamasına (executor/session_probe.py) eklenen kabuk parçası;
    shutdown(çıktı) → otomatik kapanma geri sayımı ({"phase", "kind", "countdown", "dialog_at", "off_at"}) | None —
    Ekranlar önizlemesinin alt barı ve devices.autoshutdown. netifs(çıktı, netifs) → ağ arabirimi JSON'unu zenginleştirir
    (devices.netifs'e yazılır; ör. cihaza bağlı mikrofon/kamera aygıtları). Çekirdek bu alanları adıyla bilmez.
    Betik eklentinin kendi ekran kilidi açıkken "L 1" satırı yazarsa cihaz "Kilitli" görünür (çekirdeğin kilidiyle aynı satır).
  - UNLOCK_PARTS = [{"script"}]: Ekran ▸ "Kilidi aç" betiğine (executor/screenlock.py) eklenen kabuk parçası: eklentinin kendi
    ekran kilidini açar, açtıysa was=1 yapar ("Ekran kilidi açıldı" yazılsın). Eklenti kapalıyken de çalışır: kilit cihazda kalmış olabilir.
  - screen_routes.py (ayrı dosya): ROUTES(lookup, ssh_opts) ek WebSocket yolları + isteğe bağlı MANAGE_KINDS kümesi
    (o yolların 'yönetme' düzeyi isteyen tür adları; bkz. ext.manage_kinds, screen/scope_guard.py).
  - FACT_PARTS = [{"script", "keys"}]: donanım bilgisi betiğine (executor/hwfacts.py) eklenen kabuk parçası; "KEY=değer"
    satırları keys = {KEY: facts anahtarı} ile devices.facts'e yazılır.
Donanım kimliği (ext/<ad>/worker/hw_identity.py — lookup(mac), dedicated_oui(mac), resolve(mac, anakart)): MAC'in /
anakart modelinin bilinen bir cihaz sınıfına (ör. akıllı tahta modeli) düşüp düşmediği — ağ keşfi bununla karar verir
(bkz. netscan/hwclass.py). Eklenti devre dışıysa (ext.<ad>.enabled false) kimlik sağlayıcısı sorulmaz.
"""

from __future__ import annotations

import glob
import importlib.util
import json
import logging
import os
import time

log = logging.getLogger(__name__)

# dosya adı → [(eklenti adı, modül)] (bir kez yüklenir; hatalı eklenti atlanır).
_modules: dict[str, list] = {}
# eklenti adı → (etkin mi, okunma anı): her yoklamada ayarlar tablosuna gidilmesin.
_active_cache: dict[str, tuple[bool, float]] = {}
_ACTIVE_TTL = 60.0
# eklenti adı → kaydedilmemiş "enabled" ayarının varsayılanı (extension.json; kurulum değişince worker yeniden başlar).
_default_cache: dict[str, bool] = {}


def modules(filename: str) -> list[tuple[str, object]]:
    """ext/*/worker/<filename> modülleri: [(eklenti adı, modül)] — ada göre sıralı, bir kez yüklenir. Eklentinin worker/
    dizini import yoluna eklenir (kendi paketini taşıyabilsin)."""
    import sys

    if filename not in _modules:
        loaded = []
        for path in sorted(glob.glob(os.path.join(EXT_DIR, "*", "worker", filename))):
            name = os.path.basename(os.path.dirname(os.path.dirname(path)))
            worker_dir = os.path.dirname(path)
            if worker_dir not in sys.path:
                sys.path.insert(0, worker_dir)
            try:
                spec = importlib.util.spec_from_file_location(f"ext_{os.path.splitext(filename)[0]}_{name}", path)
                mod = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(mod)
                loaded.append((name, mod))
            except Exception:
                log.exception("eklenti modülü yüklenemedi: %s", path)
        _modules[filename] = loaded
    return _modules[filename]


def enabled_default(name: str) -> bool:
    """Hiç kaydedilmemiş "enabled" ayarının değeri: eklentinin extension.json'da bildirdiği varsayılan; yoksa etkin (backend
    Core\\Extensions::active ile aynı kural — kullanıcı bildirimi 2026-12-20)."""
    if name not in _default_cache:
        value = True
        try:
            with open(os.path.join(EXT_DIR, name, "extension.json"), encoding="utf-8") as f:
                for param in json.load(f).get("settings") or []:
                    if param.get("key") == "enabled":
                        value = param.get("default", True) is not False
        except (OSError, ValueError, AttributeError):
            pass
        _default_cache[name] = value
    return _default_cache[name]


def active(conn, name: str) -> bool:
    """Eklenti etkin mi (ext.<ad>.enabled; kaydedilmemişse enabled_default) — 60 sn önbellekli. conn yoksa etkin sayılır."""
    hit = _active_cache.get(name)
    if hit and time.monotonic() - hit[1] < _ACTIVE_TTL:
        return hit[0]
    if conn is None:
        return True
    try:
        value = setting(conn, name, "enabled", enabled_default(name)) is not False
    except Exception:  # noqa: BLE001 — ayar okunamazsa önceki değer, o da yoksa etkin
        return hit[0] if hit else True
    _active_cache[name] = (value, time.monotonic())
    return value


def _probe_parts(attr: str) -> list[dict]:
    out = []
    for name, mod in modules("device_probes.py"):
        for part in getattr(mod, attr, None) or []:
            if isinstance(part, dict):
                out.append(dict(part, ext=name))
    return out


def account_probes() -> list[dict]:
    """Hesap listesi betiğine eklenti parçaları (bkz. modül notu ACCOUNT_PROBES)."""
    return [p for p in _probe_parts("ACCOUNT_PROBES") if p.get("marker") and p.get("fact") and callable(p.get("parse"))]


def session_parts() -> list[dict]:
    """Oturum yoklamasına eklenti parçaları (bkz. modül notu SESSION_PARTS)."""
    return [p for p in _probe_parts("SESSION_PARTS") if isinstance(p.get("script"), str)]


def unlock_parts() -> list[dict]:
    """"Kilidi aç" betiğine eklenti parçaları (bkz. modül notu UNLOCK_PARTS)."""
    return [p for p in _probe_parts("UNLOCK_PARTS") if isinstance(p.get("script"), str)]


def fact_parts() -> list[dict]:
    """Donanım bilgisi betiğine eklenti parçaları (bkz. modül notu FACT_PARTS)."""
    return [p for p in _probe_parts("FACT_PARTS") if isinstance(p.get("script"), str) and isinstance(p.get("keys"), dict)]


def hw_identities(conn=None) -> list:
    """Etkin eklentilerin donanım kimliği modülleri (hw_identity.py) — bkz. netscan/hwclass.py."""
    return [mod for name, mod in modules("hw_identity.py") if active(conn, name)]

# Eklentilerin kurulu olduğu dizin (backend Core\Extensions::dir ile aynı).
EXT_DIR = os.environ.get("EXT_DIR", "/opt/ankamon/ext")

_identity_modules: list | None = None


def setting(conn, name: str, key: str, default=None):
    """settings tablosundaki ext.<name>.<key> değeri (jsonb olarak saklanır); yoksa default döner."""
    row = conn.execute(
        "SELECT value FROM settings WHERE key = %s", (f"ext.{name}.{key}",)
    ).fetchone()
    if row is None:
        return default
    value = row["value"]
    return default if value is None else value


def screen_routes(lookup, ssh_opts) -> list:
    """Ekran köprüsüne eklentilerin ek WebSocket yolları (ör. Wi-Fi Monitör — ankamon-wifi): her ext/<ad>/worker/screen_routes.py
    ROUTES(lookup, ssh_opts) → [(desen, handler, kwargs), …]. Eklentinin worker/ dizini import yoluna eklenir (paketini
    kendisi taşır). Hatalı eklenti atlanır; çekirdek hiçbir eklentiyi adıyla bilmez."""
    import sys

    routes: list = []
    for path in sorted(glob.glob(os.path.join(EXT_DIR, "*", "worker", "screen_routes.py"))):
        name = os.path.basename(os.path.dirname(os.path.dirname(path)))
        worker_dir = os.path.dirname(path)
        if worker_dir not in sys.path:
            sys.path.insert(0, worker_dir)
        try:
            spec = importlib.util.spec_from_file_location(f"ext_screen_routes_{name}", path)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            routes.extend(_only_when_active(name, route) for route in mod.ROUTES(lookup, ssh_opts))
        except Exception:
            log.exception("eklenti ekran köprüsü yolları yüklenemedi: %s", name)
    return routes


def _only_when_active(name: str, route: tuple) -> tuple:
    """Eklenti kapatılınca ekran köprüsü yeniden başlamaz: yol kayıtlı kalır, bağlantı anında eklentinin açık olduğuna bakılır
    (yetki denetimi 2026-12-24: kapalı eklentinin soketleri çalışmayı sürdürüyordu). Veritabanı okunamazsa reddedilir."""
    import asyncio

    import tornado.web

    def is_on() -> bool:
        from . import db
        with db.connect() as conn:
            return active(conn, name)

    async def prepare(self):
        try:
            on = await asyncio.to_thread(is_on)
        except Exception:
            log.exception("eklentinin açık olduğu okunamadı: %s", name)
            on = False
        if not on:
            raise tornado.web.HTTPError(404)

    pattern, handler, *rest = route
    return (pattern, type(handler.__name__, (handler,), {"prepare": prepare}), *rest)


def screen_source(family: str, ext_script: str, disabled) -> object | None:
    """Cihazın ANA ekran kaynağını sağlayan eklenti modülü (ör. Windows "RDP gölge" — ext/windows/worker/screen_source.py);
    yoksa None → çekirdek bugünkü VNC yolunu kullanır. Modül: enabled(family, ext_script) -> bool (ayar/koşul; veritabanına
    gidebilir, çağıran asyncio.to_thread ile sarar) ve async open(family, ext_script, target, env, ssh_base, password,
    control, attempt) -> handle|None. handle: .port (konteyner-içi RFB), .dim (str|None), .procs (list), async close(). attempt
    isteğe bağlıdır (screen/source_share.py Attempt): olmazsa yedek betiği aynı bağlantıda çalıştırmak ve reddi bildirmek için. İlk
    enabled() olan modül seçilir; devre dışı/eksik eklenti atlanır. Çekirdek hiçbir eklentiyi adıyla bilmez (bkz. screen/__main__.py)."""
    for name, mod in modules("screen_source.py"):
        if name in disabled:
            continue
        if not (callable(getattr(mod, "enabled", None)) and callable(getattr(mod, "open", None))):
            continue
        try:
            if mod.enabled(family, ext_script):
                return mod
        except Exception:
            log.exception("eklenti ekran kaynağı 'enabled' denetimi başarısız: %s", name)
    return None


def screen_kinds() -> dict:
    """Eklentilerin ekran köprüsü türleri: ext/<ad>/screen-kinds.json — {"<tür>": {"feature": "<yetki>", "consent": bool}}. Bu dosyada
    bildirilen tür "screen" yerine KENDİ yetkisini ister (backend Core\\\\ExtScreenKinds aynı dosyayı okur); consent: ekran izleme
    onayı (KVKK) gerekir mi — bildirilmezse gerekir; runs_while_locked: akış oturum kilitliyken de sürer mi — bildirilmezse kesilir."""
    global _screen_kinds
    if _screen_kinds is None:
        found: dict = {}
        for path in sorted(glob.glob(os.path.join(EXT_DIR, "*", "screen-kinds.json"))):
            try:
                with open(path, encoding="utf-8") as f:
                    for kind, spec in json.load(f).items():
                        if isinstance(spec, dict) and spec.get("feature"):
                            found.setdefault(kind, spec)
            except (OSError, ValueError, AttributeError):
                log.exception("eklentinin ekran köprüsü türleri okunamadı: %s", path)
        _screen_kinds = found
    return _screen_kinds


_screen_kinds: dict | None = None


def kind_features() -> dict:
    return {kind: spec["feature"] for kind, spec in screen_kinds().items()}


def no_consent_kinds() -> set:
    return {kind for kind, spec in screen_kinds().items() if spec.get("consent") is False}


def runs_while_locked_kinds() -> set:
    """Oturum kilitlenince KESİLMEYEN eklenti akışları (kullanıcı isteği 2026-12-29; bkz. session_lock_guard.runs_while_locked)."""
    return {kind for kind, spec in screen_kinds().items() if spec.get("runs_while_locked") is True}


def manage_kinds() -> set:
    """Ekran köprüsünde 'yönetme' (MANAGE) düzeyi isteyen eklenti uçlarının türleri (bkz. screen/scope_guard.py). Her
    ext/<ad>/worker/screen_routes.py modülü MANAGE_KINDS = {"mic", …} tanımlayabilir (ör. mikrofon/kamera); çekirdek
    bu türleri adıyla bilmez, tanınmayan uç yalnız Okuma ister."""
    kinds: set = set()
    for _name, mod in modules("screen_routes.py"):
        for kind in getattr(mod, "MANAGE_KINDS", None) or ():
            if isinstance(kind, str):
                kinds.add(kind)
    return kinds


def _load_identity_modules() -> list:
    """ext/*/worker/device_identity.py modülleri (bir kez yüklenir; hatalı eklenti atlanır)."""
    global _identity_modules
    if _identity_modules is None:
        _identity_modules = []
        for path in sorted(glob.glob(os.path.join(EXT_DIR, "*", "worker", "device_identity.py"))):
            name = os.path.basename(os.path.dirname(os.path.dirname(path)))
            try:
                spec = importlib.util.spec_from_file_location(f"ext_device_identity_{name}", path)
                mod = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(mod)
                if callable(getattr(mod, "ROWS", None)):
                    _identity_modules.append(mod)
            except Exception:
                log.exception("eklenti kimlik modülü yüklenemedi: %s", path)
    return _identity_modules


def device_identity_rows(conn, device_ids: list[int]) -> dict[int, list]:
    """Eklentilerin cihaz başına kimlik satırları: {device_id: [[ad, değer], …]} (boş değerler atlanır)."""
    out: dict[int, list] = {}
    for mod in _load_identity_modules():
        try:
            for device_id, rows in (mod.ROWS(conn, list(device_ids)) or {}).items():
                rows = [[str(k), str(v)] for k, v in rows if str(v or "").strip()]
                if rows:
                    out.setdefault(int(device_id), []).extend(rows)
        except Exception:
            log.exception("eklenti kimlik satırları alınamadı: %s", getattr(mod, "__file__", "?"))
    return out
