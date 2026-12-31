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

"""Görev yürütücüsü süreci (supervisord: runner). Bkz. paket açıklaması."""

from __future__ import annotations

import json
import logging
import os
import re
import select
import subprocess
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor, as_completed

from .. import activity, db, speedtest_history
from ..executor import (accounts, action_records, backup, device_password, cast, diagnose, display, home_restore, hwfacts, hwphys, screenlock,
                        session_probe, soundstate, target_steps, tools, whoami, wol)
from ..anomaly import disk_health
from ..anomaly import after_hours_scan
from ..anomaly import scan as anomaly_scan_mod
from ..executor import auto_client_enroll, client_unenroll, components, first_metrics, linux_pkg_cache, pkg_track, screen_client_cache, sevenzip_cache, smart_cache, wol_upkeep
from ..executor.jobs import _action_dir, _device_access, _claim, _targets, _write_one, _write_results
from .. import platforms, unenroll_lock
from . import device_media_jobs, stream

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("ankamon.runner")


def _load_job_done_hooks() -> tuple[dict, dict]:
    """Eklentilerin iş-bitiş kancaları: ext/<ad>/worker/job_hooks.py içindeki
    JOB_DONE = {action_id: fn}: fn(conn, device, user, password, job_id, events) — ilgili işlem 'ok' bitince;
    JOB_FINISHED = {action_id: fn}: fn(conn, device, user, password, job_id, events, result) — betik cihazda
    çalışıp bittiğinde ('ok' ya da 'failed'; bağlanılamayan cihazda çağrılmaz). Cihazdaki aracın kendi çıkış
    kodunu taşıyan işlemler başarısızlıkta da sonuç dosyasını okuyabilsin diye. Çekirdek hiçbir eklentiyi
    adıyla bilmez; bir action id için kayıtlı callback varsa çalıştırır (ör. rapor okuyup yazma).
    """
    import glob
    import importlib.util
    import sys
    hooks: dict = {}
    finished: dict = {}
    for path in glob.glob("/opt/ankamon/ext/*/worker/job_hooks.py"):
        worker_dir = os.path.dirname(path)
        if worker_dir not in sys.path:
            sys.path.insert(0, worker_dir)
        try:
            spec = importlib.util.spec_from_file_location(
                "ext_job_hooks_" + os.path.basename(os.path.dirname(worker_dir)), path)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            hooks.update(getattr(mod, "JOB_DONE", {}) or {})
            finished.update(getattr(mod, "JOB_FINISHED", {}) or {})
        except Exception:
            log.exception("eklenti iş-bitiş kancası yüklenemedi: %s", path)
    return hooks, finished


_JOB_DONE_HOOKS, _JOB_FINISHED_HOOKS = _load_job_done_hooks()


# Eklenti sunucu görevinin sahibi eklenti ({tür: eklenti adı}; _load_ext_job_types doldurur): kapalı eklentinin zamanlanmış
# görevi çalışmaz (ör. kapalı Windows eklentisinin araçları indirilmez).
_SERVER_TYPE_EXT: dict[str, str] = {}
# Eklentilerin hazır işlem ortam sağlayıcıları (job_types.py SERVER_ENV = {ad: fn(aile) → {AD: değer}}; _load_ext_job_types
# doldurur): action.json "server_env" adını çekirdek sağlayıcılarıyla birlikte arar (_SERVER_ENV; çekirdeğinki önce gelir).
_EXT_SERVER_ENV: dict = {}
_EXT_ACTION_RUNNERS: dict = {}     # eklentinin yürüttüğü hazır işlemler (job_types.py ACTION_RUNNERS)


def _load_ext_job_types() -> tuple[dict, dict, dict, dict]:
    """Eklentilerin görev türleri: ext/<ad>/worker/job_types.py içindeki JOB_TYPES = {tür: fn(conn, job, hedef) → sonuç}
    ({status, rc, output}). Hedefler sırayla çalışır; uzun işi eklenti kendi sürecine bırakmalı (ör. kuyruğa ekleme). Türün
    API tarafı Core\\JobTypes'tır (eklentinin backend/boot.php'si). Eklentinin worker/ dizini import yoluna eklenir; çekirdek
    hiçbir eklentiyi adıyla bilmez. SERVER_JOB_TYPES = {tür: fn(conn, job, say) → özet}: cihazsız, Ankamon sunucusunda çalışan
    türler (JobTypes::add(..., ['server' => true]); say(kind, metin) işin genel satırına yazar). JOB_RUNNERS = {tür: fn(conn,
    job, hedefler, adlar, sonuçlar)}: bütün hedefleri eklenti birlikte yürütür (ör. kaynağı bir kez okuyup hedeflere paralel
    yazma — runner.device_media_jobs.parallel ile; her hedefin sonucunu yazar ve sonuçlar'a koyar).
    SERVER_JOB_PARTS = {çekirdek sunucu türü: fn(conn, job, say) → özet}: eklentinin ÇEKİRDEK bir sunucu görevine kattığı
    parça (ör. «Ekran istemcisi paketlerini güncelle»ye Windows eklentisinin UltraVNC paketleri); çekirdek kendi işinden sonra
    etkin eklentilerin parçalarını çağırır (_run_server_parts).
    SERVER_ENV = {ad: fn(aile) → {AD: değer}}: hazır işlemin action.json "server_env" sağlayıcısı (ör. Windows eklentisinin
    log istemcisi önbelleği — «Log sunucusunu ayarla»nın Windows betiğine paket adresi ve özetleri); _EXT_SERVER_ENV'e yazılır.
    ACTION_RUNNERS = {hazır işlem kimliği: fn(conn, job, hedef, user, password, body=, events=, run_action=) → sonuç}: tek bağlantıya
    sığmayan hazır işlemin (ör. bilgisayarı yeniden başlatıp süren kurulum) bir cihazdaki yürütmesini eklenti üstlenir; form, onay,
    zamanlama, süzgeç ve sonuç kaydı çekirdekte kalır (kullanıcı isteği 2026-12-27). body aile betiğidir; run_action(kimlik, değerler,
    başlarken) aynı işte başka bir hazır işlemi çalıştırır → (başlık, sonuç). Sonuçta "mark": False → bileşen sürüm izi yazılmaz.
    CLIENT_LIFECYCLE = {aile: {"install": fn(conn, hedef) → sonuç, "update": fn(conn, hedef) → sonuç, "detect": fn(ip) → bool}}:
    «İstemci kur» / «İstemci güncelle» hazır komutlarının o aileye özel uygulaması (kullanıcı isteği 2026-12-25; Windows'unki Windows
    eklentisinde) — executor.client_lifecycle.FAMILIES'e yazılır (sözleşme orada).
    Döner: (JOB_TYPES, SERVER_JOB_TYPES, JOB_RUNNERS, {tür: [(eklenti adı, fn), …]})."""
    import glob
    import importlib.util
    import sys
    from ..executor import client_lifecycle
    types: dict = {}
    server_types: dict = {}
    runners: dict = {}
    parts: dict = {}
    for path in sorted(glob.glob("/opt/ankamon/ext/*/worker/job_types.py")):
        worker_dir = os.path.dirname(path)
        if worker_dir not in sys.path:
            sys.path.insert(0, worker_dir)
        try:
            spec = importlib.util.spec_from_file_location(
                "ext_job_types_" + os.path.basename(os.path.dirname(worker_dir)), path)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            types.update(getattr(mod, "JOB_TYPES", {}) or {})
            server_types.update(getattr(mod, "SERVER_JOB_TYPES", {}) or {})
            for server_type in getattr(mod, "SERVER_JOB_TYPES", {}) or {}:
                _SERVER_TYPE_EXT[server_type] = os.path.basename(os.path.dirname(worker_dir))
            runners.update(getattr(mod, "JOB_RUNNERS", {}) or {})
            for core_type, fn in (getattr(mod, "SERVER_JOB_PARTS", {}) or {}).items():
                parts.setdefault(core_type, []).append((os.path.basename(os.path.dirname(worker_dir)), fn))
            _EXT_SERVER_ENV.update(getattr(mod, "SERVER_ENV", {}) or {})
            _EXT_ACTION_RUNNERS.update(getattr(mod, "ACTION_RUNNERS", {}) or {})
            for family, impl in (getattr(mod, "CLIENT_LIFECYCLE", {}) or {}).items():
                client_lifecycle.register(family, os.path.basename(os.path.dirname(worker_dir)), impl)
        except Exception:
            log.exception("eklenti görev türleri yüklenemedi: %s", path)
    return types, server_types, runners, parts


_EXT_JOB_TYPES, _EXT_SERVER_JOB_TYPES, _EXT_JOB_RUNNERS, _EXT_SERVER_JOB_PARTS = _load_ext_job_types()


def _run_server_parts(conn, job, say, core_summary: str | None, core_error: Exception | None) -> str:
    """Çekirdek sunucu görevinden sonra etkin eklentilerin o türe kattığı parçalar (SERVER_JOB_PARTS). Bir parçanın hatası
    ötekileri durdurmaz. Döner: birleşik özet; bütün parçalar (çekirdeğinki dahil) başarısızsa RuntimeError."""
    summaries = [core_summary] if core_summary else []
    errors = [str(core_error)] if core_error else []
    disabled = platforms.disabled_extensions(conn)
    for ext_name, fn in _EXT_SERVER_JOB_PARTS.get(job["type"], []):
        if ext_name in disabled:
            continue
        try:
            part = fn(conn, job, say)
            if part:
                summaries.append(str(part))
        except Exception as e:  # noqa: BLE001 — eklenti parçasının hatası işin geri kalanını düşürmesin
            log.exception("eklenti görev parçası hatası: %s (%s)", ext_name, job["type"])
            say("fail", f"{ext_name}: {e}"[:400])
            errors.append(f"{ext_name}: {e}")
    summary = "; ".join(summaries + [f"hata: {e}" for e in errors])[:400]
    if errors and not summaries:
        raise RuntimeError(summary or "görev başarısız")
    return summary


def _legacy_target(t: dict) -> dict:
    """Eklenti kancalarına giden hedef: eski anahtar adları da (board_id/board_name — terim geçişi 2026-11-12)."""
    return {**t, "board_id": t.get("device_id"), "board_name": t.get("device_name", t.get("name"))}

JOB_THREADS = int(os.environ.get("RUNNER_JOB_THREADS", "8"))  # aynı anda çalışan görev
# Cihaz iş parçacıklarının (her biri kendi bağlantısı, SSH süresince tutar) TÜM görevler toplamında aynı anda
# tutabileceği veritabanı bağlantısı. Paralellik görev başına yüke göre 20'ye çıkar, görevler de 8'e kadar eşzamanlı:
# kotasız, açık cihazlarla 5 toplu işte tepe 89/100 ölçüldü (2026-11-05). Kota dolunca sıradaki cihaz bekler.
# Bütçe: 40 + görevlerin kendi bağlantıları (~16) + diğer servisler (~14) + PHP-FPM (12) < max_connections 100.
DEVICE_DB_SLOTS = int(os.environ.get("RUNNER_DEVICE_DB_SLOTS", "40"))
_device_db_slots = threading.BoundedSemaphore(DEVICE_DB_SLOTS)


def _device_conn():
    _device_db_slots.acquire()
    try:
        return db.connect()
    except BaseException:
        _device_db_slots.release()
        raise


def _device_conn_close(conn) -> None:
    try:
        conn.close()
    finally:
        _device_db_slots.release()
POLL_SECONDS = 3


def _command_for(params: dict, family: str) -> str | None:
    """Serbest komutun bu aile için metni: aile başına "commands" (Komut çalıştır'da her aileye ayrı kutu), yoksa eski
    tek "command" — yalnız bash kabuklu ailelerde (Linux/macOS); Windows'a bash komutu gönderilmez."""
    per = params.get("commands") or {}
    text = (per.get(family) or "").strip()
    if text:
        return text
    legacy = (params.get("command") or "").strip()
    return legacy if legacy and platforms.shell(family) == "bash" else None


def _job_text(job, family: str = "linux", disabled: frozenset[str] = frozenset()) -> tuple[str, dict | None, int]:
    """Görev türüne ve hedefin işletim sistemi ailesine göre cihazda çalışacak betik, ortam değişkenleri ve zaman aşımı
    (kullanıcı isteği 2026-11-12: işlev adı aynı, uygulaması aileye göre — run.sh | run.ps1 | run.macos.sh)."""
    params = job["params"] or {}
    if job["type"] == "command":
        return _command_for(params, family) or "", None, 120
    action_dir = _action_dir(params["action"])  # çekirdek ya da eklenti (ext/<ad>/actions)
    with open(os.path.join(action_dir, "action.json"), encoding="utf-8") as f:
        spec = json.load(f)
    timeout = int(spec.get("timeout", 120))
    path = platforms.action_script(action_dir, family, disabled)   # eklentinin sağladığı aile betiği dahil
    if path is None:
        raise ValueError(f"işlemin {platforms.label(family)} betiği yok")
    with open(path, encoding="utf-8") as f:
        script = pkg_track.for_action(spec, family, f.read())   # paket kuran işlem: kurduklarını cihazda kayda geçirir
    # «_» ile başlayan değerler sunucuda kalır, cihaza gitmez (komut satırına sığmayan uzun listeler; ör. Windows eklentisinin
    # _SECIM'i — cihaz listeyi OTURUM kimliğiyle sunucudan çeker; kullanıcı isteği 2026-12-15).
    env = {k: str(v) for k, v in (params.get("values") or {}).items() if not str(k).startswith("_")}
    for name in spec.get("server_env") or []:
        provider = _SERVER_ENV.get(name)
        if provider:
            try:
                env.update(provider(family))
            except Exception:  # noqa: BLE001 — sağlayıcı hatası işlemi düşürmesin (betik değişkensiz de çalışır)
                log.exception("server_env sağlayıcısı hatası: %s", name)
    return script, env, timeout


def _run_sub_action(conn, device: dict, user: str, password: str, family: str, disabled: frozenset[str], ev, action: str, values: dict,
                    on_start, prepared: dict | None = None) -> tuple[str, dict]:
    """Bir işin içinde, aynı cihazda çalıştırılan başka hazır işlem (eklentinin yürüttüğü işlem — ACTION_RUNNERS; «Uzaktan açmayı açık
    tut»un adımları — executor/wol_upkeep.py): betik, ortam, bileşen izi ve log denetimi tek başına çalıştırılmış gibidir. prepared:
    işlemden önce cihaza kopyalanacak, sunucuda hazır araçlar {ad: tools.ensure sonucu}. Döner: (işlemin adı, sonuç)."""
    spec = {"type": "action", "title": action, "params": {"action": action, "values": values}}
    definition = _action_def(spec)
    title = definition.get("title") or action
    on_start(title)
    for name, local in (prepared or {}).items():
        try:
            tools.upload(device, user, password, name, local, ev)
        except (tools.ToolError, OSError, subprocess.TimeoutExpired) as e:
            ev.add("fail", f"{tools.TOOLS[name]['title']} cihaza kopyalanamadı: {e}")
            return title, {"status": "unreachable", "rc": None, "output": f"Araç kopyalanamadı: {e}"}
    body, env, timeout = _job_text(spec, family, disabled)
    since = conn.execute("SELECT clock_timestamp() AS t").fetchone()["t"]
    result = stream.run(device, user, password, body=body, env=env, timeout=timeout, events=ev, shell=platforms.shell(family) or "bash")
    action_records.store(conn, device["device_id"], ev.job_id, title, definition.get("records"), result.get("records"))
    if result["status"] == "ok":
        comp = components.for_action(action, family, disabled)
        if comp and components.mark(device, user, password, comp, family, ev):
            components.store_mark(conn, device["device_id"], comp)
        if action in _LOG_ACTIONS:
            _report_log_arrival(conn, device, family, env, since, ev)
        if action == first_metrics.ACTION:
            first_metrics.measure(conn, device["device_id"], ev)
    return title, result


def _platform_skip(job, family: str, disabled: frozenset[str] = frozenset()) -> str | None:
    """Hedef bu ailede bu görevi çalıştıramıyorsa "Atlandı: …" metni; çalıştırabiliyorsa None."""
    params = job["params"] or {}
    if job["type"] == "command":
        if not platforms.job_supported("command", family):
            return platforms.unsupported_text("Serbest komut", family)
        if _command_for(params, family) is None:
            return (f"Atlandı: {platforms.label(family)} cihazları için komut yazılmadı "
                    f"(Komut çalıştır penceresinde {platforms.label(family)} kutusu).")
        return None
    if job["type"] == "action":
        try:
            path = platforms.action_script(_action_dir(params.get("action", "")), family, disabled)
        except OSError:
            path = None
        return None if path else platforms.unsupported_text(job["title"], family)
    return None if platforms.job_supported(job["type"], family) else platforms.unsupported_text(job["title"], family)


def _action_ext_off(job, disabled: frozenset[str]) -> str | None:
    """Hazır işlem kapalı ya da kaldırılmış bir eklentinin mi: öyleyse hiçbir cihazda çalıştırılmaz, "Atlandı: …" metni döner
    (kullanıcı isteği 2026-12-20: eklenti kapatılırken "bağlı zamanlanmış görevler çalışmayacak" diye uyarılır — önceden kapalı
    eklentinin zamanlanmış işlemi cihazda yine çalışıyordu)."""
    if job["type"] != "action":
        return None
    path = os.path.normpath(_action_dir((job["params"] or {}).get("action", "")))
    if not os.path.isdir(path):
        return "Atlandı: bu hazır işlem sunucuda yok (sağlayan eklenti kaldırılmış olabilir)."
    parent = os.path.dirname(os.path.dirname(path))     # ext/<ad>/actions/<kimlik> → ext/<ad>
    name = os.path.basename(parent)
    if os.path.basename(os.path.dirname(parent)) == "ext" and name in disabled:
        return f"Atlandı: {name} eklentisi devre dışı (Sistem ▸ Eklentiler)."
    return None


def _action_def(job) -> dict:
    """Hazır işlemin action.json tanımı (command görevlerinde boş)."""
    if job["type"] != "action":
        return {}
    with open(os.path.join(_action_dir((job["params"] or {})["action"]), "action.json"), encoding="utf-8") as f:
        return json.load(f)


def _os_match_skips(conn, job, device_ids: list[int]) -> dict[int, str]:
    """Hazır işlemin action.json "os_match" süzgeci (büyük/küçük harf duyarsız düzenli ifade; "os_label" gösterilecek ad —
    ör. yalnız Pardus ETAP'ta anlamlı işlemler, kullanıcı isteği 2026-12-07): işletim sistemi adı (facts.os_name) BİLİNEN ve
    eşleşmeyen cihaz çalıştırılmaz → {cihaz: "Atlandı: …"}. Adı bilinmeyen cihaz engellenmez (betik kendisi denetler).
    Komut çalıştır listesi de aynı süzgeçle gösterir (ui.devices.ReadyCommandCatalog). Süzgeç göreve özel de olabilir: eklentinin
    görev doğrulaması params.os_match / os_label yazar (backend Core\\Actions::addJobCheck — kullanıcı isteği 2026-12-20)."""
    try:
        spec = _action_def(job)
    except (OSError, ValueError, KeyError):
        return {}
    params = job["params"] or {}
    if params.get("os_match"):
        spec = {"os_match": params["os_match"], "os_label": params.get("os_label")}
    pattern = str(spec.get("os_match") or "").strip()
    if not pattern or not device_ids:
        return {}
    try:
        rx = re.compile(pattern, re.I)
    except re.error:
        log.warning("geçersiz os_match: %s (%s)", pattern, job["title"])
        return {}
    label = str(spec.get("os_label") or pattern)
    out = {}
    for row in conn.execute("SELECT id, facts->>'os_name' AS os FROM devices WHERE id = ANY(%s)", (device_ids,)).fetchall():
        name = (row["os"] or "").strip()
        if name and not rx.search(name):
            out[row["id"]] = f"Atlandı: bu işlem yalnız {label} cihazlarda çalışır (bu cihaz: {name})."
    return out


def _scrub_secrets(conn, job) -> None:
    """"password" türündeki parametre değerlerini (ör. BIOS parolası) görev bitince jobs.params'tan siler:
    yalnız görev beklerken/çalışırken saklanır (API ve audit_log zaten maskeli görür — Core\\Actions::redactParams)."""
    try:
        keys = [p["key"] for p in _action_def(job).get("params", []) if p.get("type") == "password"]
    except (OSError, ValueError, KeyError):
        return
    for key in keys:
        conn.execute(
            """UPDATE jobs SET params = jsonb_set(params, ARRAY['values', %s], '"***"')
               WHERE id = %s AND COALESCE(params->'values'->>%s, '') <> ''""",
            (key, job["id"], key))


def _device_event(conn, job_id: int, device_id: int, kind: str, text: str) -> None:
    """Paralel çalışan dallarda (whoami/login/logout) canlı pencereye cihaz başına satır yazar —
    yoksa bu görevlerin penceresi boş kalıyordu (kullanıcı bildirdi). Ana iş parçacığında çağrılır."""
    ev = stream.Events(conn, job_id, device_id)
    ev.add(kind, text)
    ev.close()


# Cihazda değil Ankamon sunucusunda çalışan görev türleri (backend SchedulesApi::serverTypes() ile aynı): çekirdeğinkiler +
# eklentilerin sunucu görevleri (SERVER_JOB_TYPES).
_SERVER_JOB_TYPES = ("linux_pkg_cache_update", "screen_client_cache_update",
                     "device_tools_update", "sevenzip_cache_update", "smart_cache_update", "speedtest_run", "after_hours_scan") + tuple(_EXT_SERVER_JOB_TYPES)

# action.json "server_env": ["<sağlayıcı>"] — sunucunun hazır işleme verdiği ortam değişkenleri (cihaza uzaktan yönetim
# bağlantısıyla, güvenilir kanaldan gider). Sağlayıcı fn(aile) → {AD: değer}; ör. vnc-install'a ekran istemcisi önbelleğinin
# depo listesi ve özetleri (executor/screen_client_cache.py). Eklentilerin sağlayıcıları (job_types.py SERVER_ENV) da burada;
# aynı adda çekirdeğinki geçerlidir.
_SERVER_ENV = {**_EXT_SERVER_ENV,
               "screen_client_cache": screen_client_cache.action_env, "sevenzip": sevenzip_cache.action_env,
               "smart": smart_cache.action_env}


# Kullanıcı/oturum menüsünün hazır işlemleri (Parola ayarla, Kullanıcı ekle/sil, Hesabı kilitle, Kilitli hesaplar): Linux'ta
# Ansible kapısından çalışır (runner/stream.run_gate — kullanıcı isteği 2026-12-10). Öteki hazır işlemler ve Komut çalıştır canlı
# akışta (stream.run) kalır.
_GATE_ACTIONS = frozenset({"user-add", "user-delete", "user-password", "user-lock", "user-unlock", "user-lock-list"})


def _use_gate(action, family: str) -> bool:
    """Hazır işlem Ansible kapısından mı çalışsın: yalnız Linux'un Kullanıcı/oturum işlemleri. Windows'ta her hazır komut canlı
    akar (kullanıcı isteği 2026-12-20: "komutun çalışması bitmeden diğer süreç satırları gelmiyor, her adımda süreç satırı
    gelsin"); komut satırına sığmayan ya da parola taşıyan betik de standart girdiden gider (stream.remote_command)."""
    return action in _GATE_ACTIONS and platforms.shell(family) != "powershell"


# Log iletimini kuran/deneyen işlemler: cihazın logu Ankamon'a gerçekten ulaştı mı, iş bitmeden bakılır.
_LOG_ACTIONS = frozenset({"syslog-target", "syslog-test"})
_LOG_WAIT_SECONDS = 40      # Windows istemcisi 3 sn'de bir okur, 5 sn'de bir gönderir; yeniden başlayan rsyslog da bu sürede bağlanır


def _report_log_arrival(conn, device: dict, family: str, env: dict | None, since, ev) -> None:
    """Log iletimi kurulduktan ya da deneme logu yazıldıktan sonra cihazın logu bekler ve sonucu satır olarak yazar (kullanıcı
    isteği 2026-12-20: "log gönderimi kuruluyor fakat ankamon'a hiç log gelmiyor"). Hedef başka bir log sunucusuysa bakılmaz."""
    env = env or {}
    host = str(env.get("HOST") or "").strip().lower()
    names = str(env.get("ANKAMON_NAMES") or "").lower().split()
    if host and names and host not in names:
        return
    ev.add("info", "Logun Ankamon'a ulaşması bekleniyor…")
    ev.flush()
    # Windows'ta betiğin yazdığı «Ankamon» kaydı aranır; Linux'ta cihazdan gelen herhangi bir satır yeter.
    only = " AND program = 'Ankamon'" if family == "windows" else ""
    deadline = time.monotonic() + _LOG_WAIT_SECONDS
    while True:
        row = conn.execute("SELECT message FROM logs WHERE received_at > %s AND from_ip = %s" + only +
                           " ORDER BY received_at DESC LIMIT 1", (since, device["ip"])).fetchone()
        if row:
            ev.add("ok", "Log Ankamon'a ulaştı: " + str(row["message"] or "").strip()[:200])
            return
        if time.monotonic() >= deadline:
            break
        time.sleep(1)
    ev.add("err", f"{_LOG_WAIT_SECONDS} sn içinde bu cihazdan log gelmedi. Cihazla Ankamon arasındaki güvenlik duvarını (514/TCP) "
                  "denetleyin; log iletimi kurulu değilse önce «Log sunucusunu ayarla» çalıştırılmalı.")


def _run_job(job) -> None:
    conn = db.connect()
    general = stream.Events(conn, job["id"], None)
    try:
        targets = _targets(conn, job["id"])
        names = {t["device_id"]: t["name"] for t in targets}
        where = "Ankamon sunucusunda" if job["type"] in _SERVER_JOB_TYPES else f"{len(targets)} cihaz"
        general.add("info", f"Görev başladı: {job['title']} — {where}")
        # İşletim sistemine göre (kullanıcı isteği 2026-11-12; platforms/README.md): işlevin hedefin ailesinde uygulaması
        # yoksa o hedef çalıştırılmaz, "Atlandı" yazılır; kalanlar aşağıdaki dallarda kendi ailelerine göre çalışır.
        families = platforms.families(conn, [t["device_id"] for t in targets])
        disabled = platforms.disabled_extensions(conn)   # kapalı eklentinin sağladığı aile betiği kullanılmaz
        skipped_results: dict[int, dict] = {}
        runnable = []
        ext_off = _action_ext_off(job, disabled)
        os_skips = _os_match_skips(conn, job, [t["device_id"] for t in targets])
        family_skipped: set[int] = set()
        for t in targets:
            text = None if ext_off else _platform_skip(job, families[t["device_id"]], disabled)
            if ext_off:
                text = ext_off
            elif text is not None:
                family_skipped.add(t["device_id"])
            else:
                text = os_skips.get(t["device_id"])
            if text is None:
                runnable.append(t)
                continue
            ev = stream.Events(conn, job["id"], t["device_id"])
            ev.add("info", text)
            ev.close()
            skipped_results[t["device_id"]] = {"status": "skipped", "rc": None, "output": text}
            _write_one(conn, job, t["device_id"], skipped_results[t["device_id"]], names.get(t["device_id"], ""))
        # Kaldırılmakta olan istemcide başka işlem başlamaz (kullanıcı isteği 2026-12-28): zamanlanmış ve kendiliğinden açılan görevler
        # dahil. İkinci kaldırma görevi de reddedilir (kilit ilk görevindir).
        locked = unenroll_lock.jobs_of(conn, [t["device_id"] for t in runnable])
        for t in [t for t in runnable if locked.get(t["device_id"], job["id"]) != job["id"]]:
            runnable.remove(t)
            _device_event(conn, job["id"], t["device_id"], "fail", unenroll_lock.TEXT)
            skipped_results[t["device_id"]] = {"status": "failed", "rc": None, "output": unenroll_lock.TEXT}
            _write_one(conn, job, t["device_id"], skipped_results[t["device_id"]], names.get(t["device_id"], ""))
        if family_skipped:
            by_family: dict[str, int] = {}
            for bid in family_skipped:
                by_family[families[bid]] = by_family.get(families[bid], 0) + 1
            general.add("info", "İşletim sistemine göre atlanan: " + ", ".join(
                f"{n} {platforms.label(f)}" for f, n in by_family.items()) + " cihaz (bu işlevin o sistemde uygulaması yok)")
        os_skipped = sum(r["status"] == "skipped" for r in skipped_results.values()) - len(family_skipped)
        if os_skipped > 0:
            general.add("info", f"İşletim sistemi adına göre atlanan: {os_skipped} cihaz "
                        "(işlem o sistem için değil)")
        targets = runnable
        general.flush()
        # Komut/hazır işlemde cihazlar grup grup çalışır: sıra gelene kadar "queued" kalır, her cihaz
        # kendi işi başlarken "running" olur (canlı pencerede çalışan/sırada/biten ayrımı — bkz. ui/Jobs.js).
        if job["type"] not in ("command", "action", wol_upkeep.JOB_TYPE):
            conn.execute("UPDATE job_targets SET status = 'running', started_at = now() WHERE job_id = %s AND device_id = ANY(%s)",
                         (job["id"], [t["device_id"] for t in targets]))
        results: dict[int, dict] = dict(skipped_results)

        if job["type"] == "wol":
            for t in targets:
                ev = stream.Events(conn, job["id"], t["device_id"])
                ev.add("info", f"Uyandırma paketi gönderiliyor: MAC {t['mac'] or '—'}")
                ok, msg = wol.wake(t["mac"], t["ip"])
                ev.add("ok" if ok else "fail", msg)
                ev.close()
                results[t["device_id"]] = {"status": "ok" if ok else "failed", "rc": 0 if ok else None, "output": msg}
                _write_one(conn, job, t["device_id"], results[t["device_id"]], names.get(t["device_id"], ""))
        elif job["type"] in ("command", "action"):
            user, password = _device_access(conn)
            if not password:
                raise RuntimeError("Cihaz yönetici parolası tanımlı değil (Sistem ▸ Ayarlar ▸ Cihaz erişimi).")
            # Betik/komut hedefin ailesine göre (Linux: bash run.sh, Windows: PowerShell run.ps1, macOS: bash run.macos.sh).
            texts = {f: _job_text(job, f, disabled) for f in {families[t["device_id"]] for t in targets}}
            env = next(iter(texts.values()))[1] if texts else None
            # SSH etkinlik kaydında (alt çubuk ▸ SSH) "password" türü parametrelerin değerleri görünmesin: komut satırında
            # export AD='değer' olarak gider; sshpass sarmalayıcısı bunları kayda yazmadan önce *** yapar.
            try:
                secret_keys = [p["key"] for p in _action_def(job).get("params", []) if p.get("type") == "password"]
            except (OSError, ValueError, KeyError):
                secret_keys = []
            secrets = [env[k] for k in secret_keys if env and env.get(k)]
            # Cihaza taşınacak dış araçlar (action.json "tools", ör. eta-112): sunucu kopyası bir kez
            # hazırlanır (günün ilk kullanımında sürüm denetimi), her cihaza gerekirse Ansible (copy) ile gider.
            try:
                # Dış araçlar Linux ikilileridir (ör. eta-112): yalnız Linux hedef varsa hazırlanır ve yalnız onlara gider.
                need_tools = any(families[t["device_id"]] == "linux" for t in targets)
                prepared = {name: tools.ensure(name, general) for name in _action_def(job).get("tools", [])} if need_tools else {}
            except tools.ToolError as e:
                raise RuntimeError(str(e)) from e

            # Cihazlar PARALEL çalışır, aynı anda en çok `n` cihaz (kullanıcı isteği): n konteynerin o anki
            # CPU/RAM boşluğuna göre (whoami.dynamic_concurrency) — kaynak azsa cihazlar grup grup işlenir,
            # biten cihazın yerine sıradaki başlar. Her iş parçacığı KENDİ veritabanı bağlantısını açar:
            # tek bağlantının iş parçacıkları arasında paylaşılması güvenli değildi (eskiden bu yüzden
            # sıralıydı — birden fazla cihazda yalnız biri tamamlanıyordu). Çıktı cihaz başına ayrı tutulur
            # (job_events.device_id), pencerede cihaz seçilerek okunur.
            action = (job["params"] or {}).get("action") if job["type"] == "action" else None

            def work(t):
                wconn = _device_conn()
                try:
                    wconn.execute("UPDATE job_targets SET status = 'running', started_at = now() WHERE job_id = %s AND device_id = %s",
                                  (job["id"], t["device_id"]))
                    ev = stream.Events(wconn, job["id"], t["device_id"])
                    try:
                        if not t["ip"]:
                            ev.add("fail", "Cihazın IP adresi yok.")
                            result = {"status": "unreachable", "rc": None, "output": "Cihazın IP adresi yok."}
                        else:
                            result = None
                            family = families[t["device_id"]]
                            body, env, timeout = texts[family]
                            for name, local in (prepared.items() if family == "linux" else ()):
                                try:
                                    tools.upload(t, user, password, name, local, ev)
                                except (tools.ToolError, OSError, subprocess.TimeoutExpired) as e:
                                    ev.add("fail", f"{tools.TOOLS[name]['title']} cihaza kopyalanamadı: {e}")
                                    result = {"status": "unreachable", "rc": None, "output": f"Araç kopyalanamadı: {e}"}
                                    break
                            started_at = wconn.execute("SELECT clock_timestamp() AS t").fetchone()["t"]
                            if result is None and action in _EXT_ACTION_RUNNERS:
                                # Yürütmeyi eklenti üstlenir (bkz. _load_ext_job_types ACTION_RUNNERS)
                                result = _EXT_ACTION_RUNNERS[action](
                                    wconn, job, t, user, password, body=body, events=ev,
                                    run_action=lambda a, v, s: _run_sub_action(wconn, t, user, password, family, disabled, ev, a, v, s))
                            if result is None and _use_gate(action, family):
                                # Kullanıcı/oturum'un hazır işlemleri Ansible kapısından, betik standart girdiden (parola
                                # komut satırına düşmez) — kullanıcı isteği 2026-12-10.
                                result = stream.run_gate(t, user, password, body=body, env=env, timeout=timeout,
                                                         events=ev, secrets=secrets, family=family)
                            if result is None:
                                result = stream.run(t, user, password, body=body, env=env, timeout=timeout, events=ev,
                                                    secrets=secrets, shell=platforms.shell(family) or "bash")
                                # İşlem bitiş kancaları (eklenti-farkında): bir eklenti worker'ı bir action id
                                # için callback kaydettiyse 'ok' bitişte çalıştırılır (ör. rapor okuyup tabloya
                                # yazma). Çekirdek hiçbir eklentiyi adıyla bilmez (bkz. _JOB_DONE_HOOKS).
                                # Kapatma cihazda başarıyla bitti: SSH'e ulaşılamayınca cihaz beklemeden çevrim dışı
                                # sayılsın (bkz. tasks/device_status SHUTDOWN_GRACE, DevicesApi alive; göç 051).
                                if result["status"] == "ok" and action == "shutdown":
                                    wconn.execute("UPDATE devices SET shutdown_at = now() WHERE id = %s", (t["device_id"],))
                                if result["status"] == "ok" and action in _JOB_DONE_HOOKS:
                                    try:
                                        _JOB_DONE_HOOKS[action](wconn, _legacy_target(t), user, password, job["id"], ev)
                                    except Exception:
                                        log.exception("işlem bitiş kancası hatası: %s", action)
                                if result["status"] in ("ok", "failed") and action in _JOB_FINISHED_HOOKS:
                                    try:
                                        _JOB_FINISHED_HOOKS[action](wconn, _legacy_target(t), user, password, job["id"], ev, result)
                                    except Exception:
                                        log.exception("işlem bitiş kancası hatası: %s", action)
                        # Betiğin cihazdan teyit ettiği değerler cihaz kaydına (kullanıcı isteği 2026-12-30; executor/action_records.py).
                        # Başarısız işte de: yarıda kalan yazma «teyit bekliyor» olarak görünür, eski değer korunur.
                        if result.get("records") and action:
                            action_records.store(wconn, t["device_id"], job["id"], job["title"], _action_def(job).get("records"),
                                                 result["records"])
                        # İstemci bileşeninin sürüm izi (kullanıcı isteği 2026-12-21; executor/components.py): işlem bir bileşen
                        # kuruyorsa (katalogdaki "action") cihaza sürüm/tarih izi yazılır, ilgili eklenti ▸ İstemci sekmesi okur.
                        if result["status"] == "ok" and result.get("mark", True):
                            comp = components.for_action(action, family, disabled)
                            if comp and components.mark(t, user, password, comp, family, ev):
                                components.store_mark(wconn, t["device_id"], comp)
                            gone = components.for_remove_action(action, family, disabled)
                            if gone and components.unmark(t, user, password, gone, family):
                                components.drop_mark(wconn, t["device_id"], gone)
                        if result["status"] == "ok" and action in _LOG_ACTIONS:
                            _report_log_arrival(wconn, t, family, env, started_at, ev)
                        # Metrik izleme kuruldu: ilk ölçümler beklenmeden alınır (kullanıcı isteği 2026-12-31).
                        if result["status"] == "ok" and action == first_metrics.ACTION:
                            first_metrics.measure(wconn, t["device_id"], ev)
                        # Donanım değişikliklerini tara (hazır komut, Donanım sekmesindeki «Güncelle», «Şimdi çalıştır»): okunan
                        # değerler cihaz kaydına yazılır (executor/hwphys; kullanıcı isteği 2026-12-16).
                        if result["status"] == "ok" and action == hwphys.ACTION:
                            found = hwphys.parse(result.get("full") or result["output"], families[t["device_id"]])
                            if found:
                                changes = hwphys.store(wconn, t["device_id"], found, int(time.time()))
                                hwphys.record_changes(wconn, t["device_id"], changes)
                                ev.add("ok", "Donanım bilgisi güncellendi" + (": " + "; ".join(changes) if changes else
                                                                              " (değişiklik yok)."))
                            else:
                                ev.add("fail", "Donanım bilgisi okunamadı.")
                                result = {**result, "status": "failed"}
                        # Başarım skorunu ölç: 7-Zip çıktısındaki «Avr» derecelerinden skor hesaplanıp cihaz kaydına yazılır
                        # (kullanıcı isteği 2026-12-13; bkz. executor/sevenzip_cache.py).
                        if result["status"] == "ok" and action == "benchmark":
                            score = sevenzip_cache.store(wconn, t["device_id"], result["output"])
                            if score:
                                ev.add("ok", f"Başarım skoru: {score['score']} MIPS (sıkıştırma {score['compress']}, "
                                             f"açma {score['decompress']}; geometrik ortalama)")
                            else:
                                ev.add("fail", "Ölçüm çıktısından başarım skoru okunamadı.")
                    except Exception as e:  # tek cihazın beklenmedik hatası diğerlerini durdurmasın
                        log.exception("görev #%s cihaz %s", job["id"], t["device_id"])
                        ev.add("fail", f"Beklenmeyen hata: {e}")
                        result = {"status": "failed", "rc": None, "output": f"Beklenmeyen hata: {e}"}
                    finally:
                        ev.close()
                    _write_one(wconn, job, t["device_id"], result, names.get(t["device_id"], ""))
                    # Disklerin SMART verisini oku (elle ya da «Disk sağlığı denetimi» zamanlanmış görevi; Linux + Windows, kapı
                    # yolu dahil): tam çıktı çözümlenip cihazın son disk sağlığı okuması yazılır; ciddi sorunu anomali kuralı
                    # (anomaly/disk_health.py) «Disk arızası riski» olarak raporlar.
                    if action == "info-smart" and result["status"] == "ok":
                        try:
                            disk_health.store(wconn, t["device_id"], result.get("full") or result["output"],
                                              one_disk=bool(((job["params"] or {}).get("values") or {}).get("DISK")))
                        except Exception:  # noqa: BLE001 — analiz hatası görevi bozmasın
                            log.exception("disk sağlığı çözümlenemedi: cihaz %s", t["device_id"])
                    # Wi-Fi aç/kapat: grid'in "Wi-Fi" sütunu ve Bilgi kartı yeni durumu hemen göstersin.
                    if action in hwfacts.WIFI_ACTIONS and result["status"] == "ok":
                        hwfacts.mark_wifi_radio(wconn, t["device_id"], hwfacts.WIFI_ACTIONS[action])
                    # Ses kontrolü (her işlem ve "Ses durumunu oku"): ses durumu yalnız bu anda okunur — sürekli yoklanmaz
                    # (kullanıcı isteği 2026-11-26; bkz. executor/soundstate.py, göç 069).
                    if action == "sound-control" and result["status"] in ("ok", "failed"):
                        soundstate.store(wconn, t["device_id"], soundstate.read(t, user, password, family=families[t["device_id"]],
                                                                             disabled=disabled))
                    # Kullanıcı ekle/sil/kilitle/kilidini aç: "Oturum aç"/"Yedekle"/"Kullanıcı sil" listeleri güncel hesapları
                    # (ve kilit işaretini — bkz. executor/accounts.py) göstersin (kısmi başarıda da).
                    if action in ("user-add", "user-delete", "user-lock", "user-unlock"):
                        accounts.invalidate(wconn, t["device_id"])
                    # Parola ayarla ile root değişti: Ankamon'un bağlantısı kopmasın, cihaza özel kaydedilir.
                    if action == "user-password" and result["status"] == "ok" and user == "root":
                        values = (job["params"] or {}).get("values") or {}
                        if "root" in str(values.get("KULLANICILAR", "")).split():
                            device_password.remember_root(wconn, t, str(values.get("PAROLA", "")), password)
                    return result
                finally:
                    _device_conn_close(wconn)

            n = max(1, min(whoami.dynamic_concurrency(), len(targets)))
            if len(targets) > 1:
                general.add("info", f"{len(targets)} cihazda paralel çalışıyor — aynı anda en çok {n} cihaz"
                            + (" (sistem kaynaklarına göre; diğerleri sırada bekler)" if n < len(targets) else ""))
                general.flush()
            with ThreadPoolExecutor(max_workers=n) as pool:
                futures = {pool.submit(work, t): t for t in targets}
                for future in as_completed(futures):
                    results[futures[future]["device_id"]] = future.result()
        elif job["type"] == "whoami":
            user, password = _device_access(conn)
            if not password:
                raise RuntimeError("Cihaz yönetici parolası tanımlı değil (Sistem ▸ Ayarlar ▸ Cihaz erişimi).")
            # Burada (command/action'ın aksine) cihazlar PARALEL sorgulanır: her cihaz bağımsız,
            # tek satırlık bir sonuç üretir — sırayla okunacak bir çıktı akışı yok, önizleme
            # kutucuklarının hepsi aynı anda "sorgulanıyor" göstermesi de bunu gerektiriyor (bkz.
            # frontend). Eşzamanlılık konteynerin o anki CPU/RAM yüküne göre dinamik (kullanıcı
            # isteği — bkz. whoami.dynamic_concurrency). Yalnız asıl SSH alt süreçleri iş
            # parçacıklarında çalışır; `conn`'a dokunan her şey (_write_one) ana iş parçacığında
            # SIRAYLA yapılır — tek bağlantının iş parçacıkları arasında eşzamanlı paylaşılması
            # command/action'da (bkz. yukarıdaki not) güvenli değildi, burada da aynı kısıtlama geçerli.
            for t in targets:
                _device_event(conn, job["id"], t["device_id"], "info", f"Oturumlar sorgulanıyor: {t['ip'] or '—'} …")
            n = whoami.dynamic_concurrency()
            with ThreadPoolExecutor(max_workers=max(1, min(n, len(targets)))) as pool:
                futures = {pool.submit(whoami.query, t, user, password, family=families[t["device_id"]], disabled=disabled): t
                           for t in targets}
                for future in as_completed(futures):
                    t = futures[future]
                    result = future.result()
                    if result.get("offline"):
                        # Ağda yanıt yok (kapalı teyidi, kullanıcı isteği 2026-11-26): listeler hemen çevrim dışı göstersin.
                        # Sonuçtan ÖNCE yazılır: ön yüz sonucu görünce listeyi tazeler, cihaz o an çevrim dışı olmalı.
                        whoami.mark_device_offline(conn, t["device_id"])
                    _write_one(conn, job, t["device_id"], result, names.get(t["device_id"], ""))
                    results[t["device_id"]] = result
                    if result.get("offline"):
                        _device_event(conn, job["id"], t["device_id"], "fail", result["output"])
                    elif result["status"] != "ok":
                        _device_event(conn, job["id"], t["device_id"], "fail", f"Sorgulanamadı: {result['output']}")
                    elif result["output"]:
                        _device_event(conn, job["id"], t["device_id"], "ok", f"Açık oturum: {result['output']}")
                    else:
                        _device_event(conn, job["id"], t["device_id"], "ok", "Açık kullanıcı oturumu yok (cihaz giriş ekranında).")
                    if result["status"] == "ok":   # grid'in "Oturum" sütunu (kilidi `who` bilmez: None)
                        session_probe.store(conn, t["device_id"], result["output"], None)
        elif job["type"] in _EXT_JOB_TYPES:
            # Eklentinin görev türü (bkz. _load_ext_job_types): hedef başına eklentinin işlevi; bir hedefin hatası ötekileri durdurmaz.
            run_one = _EXT_JOB_TYPES[job["type"]]
            for t in targets:
                try:
                    result = run_one(conn, job, _legacy_target(t))
                except Exception as e:  # noqa: BLE001
                    log.exception("eklenti görevi %s: cihaz %s", job["type"], t["device_id"])
                    result = {"status": "failed", "rc": None, "output": f"Eklenti hatası: {e}"}
                _write_one(conn, job, t["device_id"], result, names.get(t["device_id"], ""))
                results[t["device_id"]] = result
        elif job["type"] == "anomaly_scan":
            # Anomaliler ▸ Tarama (bkz. anomaly/scan.py): seçilen kurallar seçilen cihazlarda anlık yoklanır.
            # whoami/facts deseni: cihazlar PARALEL (dinamik eşzamanlılık); her iş parçacığı evaluate'in
            # okumaları için kendi bağlantısını açar, job_targets'a yazmak ana iş parçacığında sırayla.
            user, password = _device_access(conn)
            if not password:
                raise RuntimeError("Cihaz yönetici parolası tanımlı değil (Sistem ▸ Ayarlar ▸ Cihaz erişimi).")
            kinds = list((job["params"] or {}).get("kinds") or [])
            hostnames = {r["id"]: r["hostname"] for r in conn.execute(
                "SELECT id, hostname FROM devices WHERE id = ANY(%s)", ([t["device_id"] for t in targets],)).fetchall()}

            def anomaly_scan(t):
                wconn = _device_conn()
                try:
                    steps = target_steps.TargetSteps(wconn, job["id"], t["device_id"], anomaly_scan_mod.step_count(kinds))
                    return anomaly_scan_mod.run(wconn, dict(t, hostname=hostnames.get(t["device_id"])), kinds, user, password,
                                                steps=steps)
                except Exception as e:  # noqa: BLE001 — bir cihazın hatası diğerlerini düşürmesin
                    log.exception("anomali taraması: cihaz %s", t["device_id"])
                    return {"status": "failed", "rc": None, "output": f"Hata: {e}"}
                finally:
                    _device_conn_close(wconn)

            n = whoami.dynamic_concurrency()
            with ThreadPoolExecutor(max_workers=max(1, min(n, len(targets)))) as pool:
                futures = {pool.submit(anomaly_scan, t): t for t in targets}
                for future in as_completed(futures):
                    t = futures[future]
                    result = future.result()
                    _write_one(conn, job, t["device_id"], result, names.get(t["device_id"], ""))
                    results[t["device_id"]] = result
        elif job["type"] == "facts":
            # "Bilgi kartı": cihaz başına 60dk önbellek (bkz. hwfacts.CACHE_SECONDS) — önbellekte
            # taze bir değer varsa SSH'a hiç gidilmez, hemen o değer yazılır. Geri kalanlar whoami ile
            # aynı desende PARALEL toplanır (bağımsız, kısa, tek betiklik sorgular).
            now_ts = int(time.time())
            cutoff = now_ts - hwfacts.CACHE_SECONDS
            # refresh: önbelleği atla (ilgili eklenti ▸ İstemci sekmesi «Cihazdan yeniden oku» — kullanıcı isteği 2026-12-21).
            fresh = (job["params"] or {}).get("refresh") is True
            pending = []
            for t in targets:
                cached = None if fresh else hwfacts.cached(conn, t["device_id"], cutoff)
                if cached is None:
                    pending.append(t)
                    continue
                result = {"status": "ok", "rc": 0, "output": json.dumps(cached, ensure_ascii=False)}
                _write_one(conn, job, t["device_id"], result, names.get(t["device_id"], ""))
                results[t["device_id"]] = result
            if pending:
                user, password = _device_access(conn)
                if not password:
                    raise RuntimeError("Cihaz yönetici parolası tanımlı değil (Sistem ▸ Ayarlar ▸ Cihaz erişimi).")
                n = whoami.dynamic_concurrency()
                with ThreadPoolExecutor(max_workers=max(1, min(n, len(pending)))) as pool:
                    futures = {pool.submit(hwfacts.query, dict(t, family=families[t["device_id"]], disabled=disabled), user, password): t
                               for t in pending}
                    for future in as_completed(futures):
                        t = futures[future]
                        result = future.result()
                        if result["status"] == "ok":
                            hwfacts.store(conn, t["device_id"], json.loads(result["output"]), now_ts)
                        _write_one(conn, job, t["device_id"], result, names.get(t["device_id"], ""))
                        results[t["device_id"]] = result
        elif job["type"] == "accounts":
            # "Oturum aç" alt menüsünün hesap listesi (bkz. executor/accounts.py): 24 saat önbellek. "refresh" (ör. Cihaz
            # ayrıntıları'ndaki eklenti bölümünün Yenile'si) önbelleği atlar, cihazdan yeniden okur.
            now_ts = int(time.time())
            refresh = (job["params"] or {}).get("refresh") is True
            for t in targets:
                listed = None if refresh else accounts.cached(conn, t["device_id"], now_ts - accounts.CACHE_SECONDS)
                if listed is not None:
                    result = {"status": "ok", "rc": 0, "output": json.dumps(listed, ensure_ascii=False)}
                else:
                    user, password = _device_access(conn)
                    if not password:
                        raise RuntimeError("Cihaz yönetici parolası tanımlı değil (Sistem ▸ Ayarlar ▸ Cihaz erişimi).")
                    result = accounts.list_accounts(t, user, password, families[t["device_id"]], disabled)
                    extra = result.pop("extra_facts", None)
                    if result["status"] == "ok":
                        accounts.store(conn, t["device_id"], json.loads(result["output"]), now_ts, extra)
                _write_one(conn, job, t["device_id"], result, names.get(t["device_id"], ""))
                results[t["device_id"]] = result
        elif job["type"] in ("login", "logout", "lock", "wake", "sleep", "screen_lock", "screen_unlock"):
            # Seçilen hesapla oturum açma / açık oturumu kapatma ya da kilitleme — cihazlar bağımsız,
            # PARALEL (whoami deseni). logout/lock'ta username isteğe bağlı (Oturumlar grid'i belirli
            # kullanıcıyı hedefler; boşsa cihazdaki etkin oturum).
            username = (job["params"] or {}).get("username", "")
            user, password = _device_access(conn)
            if not password:
                raise RuntimeError("Cihaz yönetici parolası tanımlı değil (Sistem ▸ Ayarlar ▸ Cihaz erişimi).")
            # Linux dışı aileler (Windows) eklentinin oturum betikleriyle (executor/session_family; kullanıcı isteği 2026-12-10).
            if job["type"] == "login":
                def work(t):
                    return accounts.login(t, user, password, username, families[t["device_id"]], disabled,
                                          (job["params"] or {}).get("new") or "")
            elif job["type"] == "logout":
                def work(t):
                    return accounts.logout(t, user, password, username, families[t["device_id"]], disabled)
            elif job["type"] == "lock":
                def work(t):
                    return accounts.lock(t, user, password, username, families[t["device_id"]], disabled)
            elif job["type"] == "screen_lock":
                # Ekran ▸ Kilitle: "Kilidi aç"a dek tam ekran "Kilitli", giriş yakalanır (bkz. executor/screenlock.py).
                # Kilit ekranı cihazın kimliğini de yazar (takma ad, bilgisayar adı, ETAP, MAC, IP).
                identities = screenlock.identities(conn, [t["device_id"] for t in targets])

                def work(t):
                    return screenlock.lock(t, user, password, identities.get(t["device_id"]))
            elif job["type"] == "screen_unlock":
                def work(t):
                    return screenlock.unlock(t, user, password)
            elif job["type"] == "wake":
                # Ekran ▸ Uyandır: güç tasarrufundaki ekranı uyandırır (bkz. executor/display.py).
                def work(t):
                    return display.wake(t, user, password, families[t["device_id"]], disabled)
            else:
                # Ekran ▸ Uyut: ekranı DPMS ile kapatır (dokunulunca açılır).
                def work(t):
                    return display.sleep(t, user, password)
            who = f"{username} oturumu" if username else "Açık oturum"
            start = {"login": f"{username} hesabıyla oturum açılıyor…",
                     "logout": f"{who} kapatılıyor…", "lock": f"{who} kilitleniyor…",
                     "wake": "Ekran uyandırılıyor…", "sleep": "Ekran uyutuluyor…",
                     "screen_lock": "Ekran kilitleniyor…", "screen_unlock": "Ekran kilidi açılıyor…"}[job["type"]]
            for t in targets:
                _device_event(conn, job["id"], t["device_id"], "info", f"Bağlanılıyor: {t['ip'] or '—'} — {start}")
            n = whoami.dynamic_concurrency()
            with ThreadPoolExecutor(max_workers=max(1, min(n, len(targets)))) as pool:
                futures = {pool.submit(work, t): t for t in targets}
                for future in as_completed(futures):
                    t = futures[future]
                    result = future.result()
                    _write_one(conn, job, t["device_id"], result, names.get(t["device_id"], ""))
                    results[t["device_id"]] = result
                    ev = stream.Events(conn, job["id"], t["device_id"])
                    for line in (result["output"] or "").splitlines():
                        if line.strip():
                            ev.add("out", line)
                    ev.add("ok" if result["status"] == "ok" else "fail",
                           "Bitti." if result["status"] == "ok" else f"Başarısız ({result['status']}).")
                    ev.close()
                    # Cihazlar grid'inin "Oturum" sütunu hemen güncellensin (bkz. executor/session_probe.py).
                    if result["status"] == "ok" and job["type"] in ("wake", "sleep"):
                        # Ekranlar'daki "güç tasarrufu" yazısı bir sonraki yoklamayı beklemeden kalksın / çıksın.
                        session_probe.store_display(conn, t["device_id"], "On" if job["type"] == "wake" else "Off")
                    elif result["status"] == "ok" and job["type"] in ("screen_lock", "screen_unlock"):
                        # "Oturum" hücresindeki "/ Kilitli" bir sonraki yoklamayı beklemeden.
                        session_probe.store_screen_lock(conn, t["device_id"], job["type"] == "screen_lock")
                        if job["type"] == "screen_lock":
                            session_probe.store_display(conn, t["device_id"], "On")  # kilitleme ekranı uyandırır
                    elif result["status"] == "ok":
                        if job["type"] == "login":
                            session_probe.store(conn, t["device_id"], username, False)
                        else:
                            # Kapatılan/kilitlenen oturum etkin olan olmayabilir (arka planda başka
                            # oturumlar kalabilir): tahmin etmek yerine gerçek durumu yeniden yokla.
                            st = session_probe.probe(t, user, password, family=families[t["device_id"]], disabled=disabled)
                            if st["ok"]:
                                session_probe.store(conn, t["device_id"], st["user"], st["locked"])
                                session_probe.store_display(conn, t["device_id"], st["display"])
        elif job["type"] == "backup_home":
            # "Yedekle/Geri al" ▸ Yedekle: cihazlar SIRAYLA (command/action gibi) — her cihazın canlı raporu ve ilerlemesi
            # okunaklı aksın, aynı anda onlarca cihazın ağ/disk yükü birikmesin; `conn` da yalnız bu
            # iş parçacığında kullanılır (bkz. yukarıdaki not). Eski yedekler önce temizlenir.
            usernames = (job["params"] or {}).get("usernames") or []
            user, password = _device_access(conn)
            if not password:
                raise RuntimeError("Cihaz yönetici parolası tanımlı değil (Sistem ▸ Ayarlar ▸ Cihaz erişimi).")
            keep = backup.keep_hours(conn)
            removed = backup.cleanup(keep_job=keep)
            if removed:
                general.add("info", f"{removed} eski yedek dizini silindi ({keep} saatten eski).")
            for t in targets:
                ev = stream.Events(conn, job["id"], t["device_id"])
                try:
                    parts = [backup.backup(dict(t, family=families[t["device_id"]], disabled=disabled), user, password, name,
                                           job["id"], ev, (i, len(usernames)))
                             for i, name in enumerate(usernames)]
                finally:
                    ev.close()
                result = home_restore.merge_home_backup_results(parts)
                _write_one(conn, job, t["device_id"], result, names.get(t["device_id"], ""))
                results[t["device_id"]] = result
        elif job["type"] == "restore_home":
            # "Yedekle/Geri al" ▸ Geri al: yüklenen yedekten hesap + ev dizini + PIN anahtarı, cihazlar SIRAYLA.
            params = job["params"] or {}
            user, password = _device_access(conn)
            if not password:
                raise RuntimeError("Cihaz yönetici parolası tanımlı değil (Sistem ▸ Ayarlar ▸ Cihaz erişimi).")
            backup.cleanup(keep_job=backup.keep_hours(conn))
            try:
                row = conn.execute("SELECT is_admin FROM users WHERE username = %s", (job["username"],)).fetchone()
                archive, meta = home_restore.prepare_home_restore(
                    params.get("token", ""), job["username"], bool(row and row["is_admin"]))
                for t in targets:
                    ev = stream.Events(conn, job["id"], t["device_id"])
                    try:
                        result = home_restore.restore_home(dict(t, family=families[t["device_id"]], disabled=disabled), user,
                                                           password, archive, meta, bool(params.get("overwrite")), ev)
                    finally:
                        ev.close()
                    accounts.invalidate(conn, t["device_id"])
                    _write_one(conn, job, t["device_id"], result, names.get(t["device_id"], ""))
                    results[t["device_id"]] = result
            except home_restore.HomeRestoreRefused as exc:
                raise RuntimeError(str(exc))
            finally:
                home_restore.discard_upload(params.get("token", ""))
        elif job["type"] in ("cast_start", "cast_stop", "cast_volume"):
            # "Ekranımı yansıt" (bkz. executor/cast.py): cihazlar bağımsız, PARALEL (login deseni) —
            # yayın bütün sınıflarda aynı anda başlasın. conn yalnız bu iş parçacığında kullanılır.
            params = job["params"] or {}
            user, password = _device_access(conn)
            if not password:
                raise RuntimeError("Cihaz yönetici parolası tanımlı değil (Sistem ▸ Ayarlar ▸ Cihaz erişimi).")
            if job["type"] == "cast_start":
                def work(t):
                    return cast.start(t, user, password, params.get("stream", ""), bool(params.get("audio")),
                                      params.get("volume"))
            elif job["type"] == "cast_volume":
                def work(t):
                    return cast.volume(t, user, password, int(params.get("volume", 100)))
            else:
                def work(t):
                    return cast.stop(t, user, password)
            n = whoami.dynamic_concurrency()
            with ThreadPoolExecutor(max_workers=max(1, min(n, len(targets)))) as pool:
                futures = {pool.submit(work, t): t for t in targets}
                for future in as_completed(futures):
                    t = futures[future]
                    result = future.result()
                    ev = stream.Events(conn, job["id"], t["device_id"])
                    for line in (result.get("output") or "").splitlines():
                        ev.add("out", line)
                    ev.add("ok" if result["status"] == "ok" else "fail",
                           "Tamam." if result["status"] == "ok" else "Başarısız.")
                    ev.close()
                    _write_one(conn, job, t["device_id"], result, names.get(t["device_id"], ""))
                    results[t["device_id"]] = result
        elif job["type"] in device_media_jobs.TYPES:
            device_media_jobs.run(conn, job, targets, names, results)
        elif job["type"] in _EXT_JOB_RUNNERS:
            # Eklentinin toplu görev türü (bkz. _load_ext_job_types JOB_RUNNERS): hedefleri eklenti birlikte yürütür.
            _EXT_JOB_RUNNERS[job["type"]](conn, job, targets, names, results)
        elif job["type"] in _EXT_SERVER_JOB_TYPES:
            # Eklentinin cihazsız görevi (ör. Windows eklentisinin haftalık araç güncellemesi ve aylık yönetim servisi paketi
            # güncellemesi — openssh_win_update, 2026-12-10'a dek çekirdekteydi): özetini kendisi verir.
            def say(kind, msg):
                general.add(kind, msg)
                general.flush()
            ext_name = _SERVER_TYPE_EXT.get(job["type"])
            if ext_name and ext_name in platforms.disabled_extensions(conn):
                job["summary"] = f"{ext_name} eklentisi devre dışı (Sistem ▸ Eklentiler); görev çalıştırılmadı"
                say("info", job["summary"])
            else:
                job["summary"] = _EXT_SERVER_JOB_TYPES[job["type"]](conn, job, say)
        elif job["type"] == "screen_client_cache_update":
            # Cihazsız (Sistem ▸ Zamanlanmış görevler, haftalık — göç 098): ekran izleme istemcisi paketleri. Çekirdek Linux
            # x11vnc deposunu (/data/screen-client-cache, nginx /ankamon-screen-apt/) günceller, sonra etkin eklentiler kendi
            # parçalarını (ör. Windows: UltraVNC) — bkz. executor/screen_client_cache.py, _run_server_parts.
            def say(kind, msg):
                general.add(kind, msg)
                general.flush()
            say("info", "Linux: x11vnc ve bağımlılıkları denetleniyor…")
            try:
                core_summary, core_error = "Linux: " + screen_client_cache.update_linux(conn, say), None
            except Exception as e:  # noqa: BLE001 — eklenti parçaları yine çalışsın
                core_summary, core_error = None, RuntimeError(f"Linux: {e}")
                say("fail", f"Linux: {e}"[:400])
            job["summary"] = _run_server_parts(conn, job, say, core_summary, core_error)
        elif job["type"] == "device_tools_update":
            # Cihazsız (günlük — göç 097): cihazlara taşınan GitHub araçlarının (eklenti tools.json) sunucu kopyaları.
            # Eskiden günün ilk kullanımında kendiliğinden denetleniyordu; artık tek tetikleyici bu zamanlanmış görev.
            def say(kind, msg):
                general.add(kind, msg)
                general.flush()
            job["summary"] = tools.update_all(say, platforms.disabled_extensions(conn))
        elif job["type"] == "sevenzip_cache_update":
            # Cihazsız (aylık — göç 107): başarım ölçümünün 7-Zip ikilileri (/data/sevenzip-cache, nginx /ankamon-7zip/).
            def say(kind, msg):
                general.add(kind, msg)
                general.flush()
            job["summary"] = sevenzip_cache.update(say)
        elif job["type"] == "smart_cache_update":
            # Cihazsız (aylık — göç 109): disk SMART aracının (smartmontools) Linux apt deposu ve Windows kurulum paketi
            # (/data/smart-cache, nginx /ankamon-smart/).
            def say(kind, msg):
                general.add(kind, msg)
                general.flush()
            job["summary"] = smart_cache.update(conn, say)
        elif job["type"] == "speedtest_run":
            # Cihazsız (kullanıcı isteği 2026-12-15; Hız testi ▸ Geçmiş ▸ «Zamanlanmış görev ekle»): ölçümü root servise istetir,
            # bitmesini bekler, sonucu geçmişe yazar (bkz. speedtest_history.py).
            def say(kind, msg):
                general.add(kind, msg)
                general.flush()
            job["summary"] = speedtest_history.run_scheduled(conn, say)
        elif job["type"] == "after_hours_scan":
            # Cihazsız (kullanıcı isteği 2026-12-20): mesai dışında açık kalan cihazlar Ankamon'un kendi kayıtlarından bulunur.
            def say(kind, msg):
                general.add(kind, msg)
                general.flush()
            job["summary"] = after_hours_scan.run(conn, job["params"] or {}, say)
        elif job["type"] == "linux_pkg_cache_update":
            # Cihazsız (Sistem ▸ Zamanlanmış görevler, aylık): Linux katılımının OpenSSH/ethtool paket önbelleğini
            # (/data/apt-cache, nginx /ankamon-apt/) üst depolardan günceller; iş alt süreçte (bkz. executor/linux_pkg_cache.py).
            def say(kind, msg):
                general.add(kind, msg)
                general.flush()
            job["summary"] = linux_pkg_cache.run_job(conn, say)
        elif job["type"] == "diagnose":
            # "Bakım" taraması (bkz. executor/diagnose.py; elle "Şimdi tara" ya da haftalık otomatik): cihazlar
            # PARALEL, aynı anda en çok `n` cihaz — n konteynerin o anki CPU/RAM boşluğuna göre
            # (whoami.dynamic_concurrency, kullanıcı isteği); biten cihazın yerine sıradaki başlar. Her
            # cihaz bitince sonucu hemen yazılır (arayüzdeki ilerleme çubuğu job_targets durumlarından
            # ilerler). Her iş parçacığı KENDİ veritabanı bağlantısını açar (command/action'daki not).
            user, password = _device_access(conn)
            if not password:
                raise RuntimeError("Cihaz yönetici parolası tanımlı değil (Sistem ▸ Ayarlar ▸ Cihaz erişimi).")
            # Görev başında hepsi "running" işaretlendi; sırası gelmeyenler "Sırada" görünsün. Yalnız onlar: yukarıda atlanan cihazın
            # bitmiş satırı da kuyruğa dönüyor, bir daha kapanmıyor, sonraki açılışta «başarısız» sayılıyordu (2026-12-30).
            conn.execute("UPDATE job_targets SET status = 'queued' WHERE job_id = %s AND status = 'running'", (job["id"],))

            def scan(t):
                wconn = _device_conn()
                try:
                    wconn.execute("UPDATE job_targets SET status = 'running' WHERE job_id = %s AND device_id = %s",
                                  (job["id"], t["device_id"]))
                    ev = stream.Events(wconn, job["id"], t["device_id"])
                    try:
                        ev.add("info", "Denetleniyor…")
                        ev.flush()
                        try:
                            steps = target_steps.TargetSteps(wconn, job["id"], t["device_id"],
                                                             diagnose.step_count(families[t["device_id"]], disabled))
                            result = diagnose.run(wconn, dict(t, family=families[t["device_id"]], disabled=disabled), user, password,
                                                  steps=steps)
                        except Exception as e:  # bir cihazın hatası diğerlerinin taramasını düşürmesin
                            log.exception("bakım taraması: cihaz %s", t["device_id"])
                            result = {"status": "failed", "rc": None, "output": f"Denetim hatası: {e}"}
                        if result["status"] == "ok":
                            report = json.loads(result["output"])
                            bad = sum(c["level"] == "bad" for c in report["checks"])
                            warn = sum(c["level"] == "warn" for c in report["checks"])
                            ev.add("ok", f"Bitti: {bad} acil, {warn} dikkat gerektiren bulgu.")
                        else:
                            ev.add("fail", result["output"])
                    finally:
                        ev.close()
                    _write_one(wconn, job, t["device_id"], result, names.get(t["device_id"], ""))
                    return result
                finally:
                    _device_conn_close(wconn)

            n = max(1, min(whoami.dynamic_concurrency(), len(targets)))
            if len(targets) > 1:
                general.add("info", f"{len(targets)} cihaz paralel denetleniyor — aynı anda en çok {n} cihaz"
                            + (" (sistem kaynaklarına göre; diğerleri sırada bekler)" if n < len(targets) else ""))
                general.flush()
            with ThreadPoolExecutor(max_workers=n) as pool:
                futures = {pool.submit(scan, t): t for t in targets}
                for future in as_completed(futures):
                    results[futures[future]["device_id"]] = future.result()
        elif job["type"] == wol_upkeep.JOB_TYPE:
            # Uzaktan açmayı (WoL) açık tut (kullanıcı isteği 2026-12-30; executor/wol_upkeep.py, göç 146): cihaz başına önce BIOS, sonra
            # işletim sistemi adımı; adımlar hazır komutlardır.
            user, password = _device_access(conn)
            if not password:
                raise RuntimeError("Cihaz yönetici parolası tanımlı değil (Sistem ▸ Ayarlar ▸ Cihaz erişimi).")
            wol_upkeep.run(conn, job, targets, names, results, families, disabled, general, access=(user, password),
                           run_action=lambda c, t, family, ev, action, values, prepared: _run_sub_action(
                               c, t, user, password, family, disabled, ev, action, values, lambda _title: None, prepared),
                           write_one=_write_one, open_conn=_device_conn, close_conn=_device_conn_close,
                           new_events=lambda c, device_id: stream.Events(c, job["id"], device_id))
        elif job["type"] == client_unenroll.JOB_TYPE:
            # İstemciyi kaldır (kullanıcı isteği 2026-12-10; bkz. executor/client_unenroll.py, göç 096): seçilen izler cihazdan
            # kaldırılır, sonra cihaz kaydı silinir (job_targets satırı CASCADE gider; sonuç device_unenrollments'ta).
            client_unenroll.run(conn, job, targets, names, results, families, disabled,
                                write_one=_write_one, open_conn=_device_conn, close_conn=_device_conn_close)
        else:
            raise RuntimeError(f"Bilinmeyen görev türü: {job['type']}")

        summary = _write_results(conn, job, results, targets)
        general.add("info", f"Görev bitti: {summary}")
    except Exception as exc:
        log.exception("görev #%s hatası", job["id"])
        conn.execute("UPDATE jobs SET status = 'failed', finished_at = now(), summary = %s WHERE id = %s",
                     (f"Hata: {exc}"[:200], job["id"]))
        conn.execute("UPDATE job_targets SET status = 'failed', finished_at = now() WHERE job_id = %s"
                     " AND status IN ('queued', 'running')", (job["id"],))
        general.add("fail", f"Görev hatası: {exc}")
        # Ankamon logs: görev başlığıyla tek kayıt, traceback ayrıntıda (stderr'deki kopyası logwatch'ta atlanır).
        activity.record(conn, f"Görev hatası: {job['title']} — {exc}"[:200], "error", "runner", traceback.format_exc())
    finally:
        _scrub_secrets(conn, job)
        device_media_jobs.scrub(conn, job)
        general.close()
        conn.close()


def main() -> None:
    listen = db.connect()
    listen.execute("LISTEN ankamon_jobs")
    unenroll_lock.clear()   # yarım kalan kaldırmanın kilidi: görevi aşağıda başarısız sayılır
    with db.connect() as conn:
        # Yürütücü bir görevin ortasında durduysa (yeniden başlatma) o görev sonsuza dek "çalışıyor" kalmasın.
        n = conn.execute(
            "UPDATE jobs SET status = 'failed', finished_at = now(), summary = 'Yürütücü yeniden başladı; görev yarıda kaldı.',"
            " params = params - 'current' - 'new'"     # tek kullanımlık parolalar yarım kalan görevde de saklanmasın
            " WHERE status = 'running'").rowcount
        if n:
            log.warning("%d yarım görev başarısız işaretlendi", n)
        # Cihaz satırları da kapatılır: yoksa görev "başarısız" olsa da satır sonsuza dek "running" kalıyor,
        # Bakım raporu cihazı "Denetleniyor…" gösteriyordu (2026-10-16, yeniden build sırasında yaşandı).
        # Yürütücü yeni açıldı: biten (kuyrukta olmayan) görevlerin queued/running satırları kesinlikle yarımdır.
        n = conn.execute(
            "UPDATE job_targets t SET status = 'failed', finished_at = coalesce(t.finished_at, now()),"
            " output = coalesce(nullif(t.output, ''), 'Yürütücü yeniden başladı; bu cihazda görev yarıda kaldı.')"
            " FROM jobs j WHERE j.id = t.job_id AND j.status NOT IN ('queued', 'running')"
            " AND t.status IN ('queued', 'running')").rowcount
        if n:
            log.warning("%d yarım cihaz sonucu başarısız işaretlendi", n)
        # Eski görev olayları birikmesin (görevin kendisi ve cihaz sonuçları kalır).
        conn.execute("DELETE FROM job_events WHERE job_id IN (SELECT id FROM jobs WHERE created_at < now() - interval '30 days')")
    log.info("görev yürütücüsü hazır (LISTEN ankamon_jobs; %d görev eşzamanlı)", JOB_THREADS)

    pool = ThreadPoolExecutor(max_workers=JOB_THREADS)
    while True:
        with db.connect() as conn:
            while True:
                job = _claim(conn)
                if job is None:
                    break
                log.info("görev alındı: #%s (%s)", job["id"], job["type"])
                pool.submit(_run_job, job)
        # Yeni görev bildirimi ya da POLL_SECONDS (yedek yoklama) beklenir.
        readable, _, _ = select.select([listen.fileno()], [], [], POLL_SECONDS)
        if readable:
            listen.execute("SELECT 1")  # bekleyen bildirimleri tüket (yoksa soket okunur kalır)


if __name__ == "__main__":
    main()
