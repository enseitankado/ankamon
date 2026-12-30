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

"""Kullanıcı tanımlı zamanlanmış görevler (Sistem ▸ Zamanlanmış görevler ▸ Görevler; göç 057, API SchedulesApi).

Zamanlama, JobsApi'nin kaydederken doğruladığı görev tanımını (tür/başlık/parametreler) saklar. Zamanı gelince bu
görev jobs + job_targets'a ELLE BAŞLATILANLA AYNI biçimde yazılır (pg_notify) — runner onu aynı yoldan çalıştırır,
sonuç olağan yerlerine yansır (SSH denetimi Sağlık ▸ Denetle/Durum, anomali taraması Sağlık, komut çıktısı görev
penceresi). Her çalıştırma user_schedule_runs'a yazılır (Sonuçlar listesi).

"Cihaz çevrimiçi olunca, bir kez" (repeat when_online — göç 061, kullanıcı isteği 2026-11-24; ör. Bakım ▸ Ahenk ▸ ETA
Kayıt güncelle'de çevrimdışı cihazlar için): saatle değil cihaz durumuyla tetiklenir. Her turda hedeflerden henüz
çalışmamış ve şimdi çevrimiçi + SSH'ı açık olanlara görev bir kez yazılır (fired_device_ids); hepsi çalışınca zamanlama
kendiliğinden SİLİNİR (tükenen tek görev; kullanıcı isteği 2026-12-14 — Komut çalıştır'da çevrimdışı varlıklar için sorulur).

Zaman: konteynerin yerel saati (TZ, varsayılan Europe/Istanbul). Worker kapalıyken kaçırılan çalıştırmalar
birikmez: açılınca bir kez çalışır, sonraki zaman şimdiden hesaplanır. Hızlı turda (10 sn) çalışır.

«Uzaktan açmayı (WoL) açık tut» (tasks/wol_upkeep.py, kullanıcı isteği 2026-12-30) yalnız yönetilebilir cihazlarda çalışır; yeni
eklenen cihazda zamanı beklemeden, kendi turunda kuyruğa yazılır.

Bildirim (notify — kullanıcı isteği 2026-12-20): işaretli görevin her çalıştırması bitince sonucu tek satırlık ntfy bildirimi
olarak Sağlık ▸ Bildirimler'deki konuya gider (_send_notifications). Konu tanımlı değilse gönderilmez.
"""

from __future__ import annotations

import datetime as dt
import json
import logging

from .. import activity, asset_scope_access, ssh_trust
from ..executor import ntfy
from . import wol_upkeep

log = logging.getLogger(__name__)


def _local_now() -> dt.datetime:
    return dt.datetime.now().astimezone()


def next_after(s: dict, after: dt.datetime) -> dt.datetime | None:
    """Zamanlamanın `after`'dan SONRAKİ ilk çalışma anı (yoksa None)."""
    repeat = s["repeat"]
    if repeat == "once":
        run_at = s["run_at"]
        return run_at if run_at and run_at > after else None
    if repeat == "interval":
        step = dt.timedelta(minutes=max(5, int(s["interval_minutes"] or 60)))
        start = s["run_at"] or s["created_at"]
        if after < start:
            return start
        return start + step * ((after - start) // step + 1)
    if repeat == "weekly":
        days = set(s["weekdays"] or []) or set(range(1, 8))
        at = s["time_of_day"] or dt.time(0, 0)
        local = after.astimezone()
        for offset in range(0, 8):
            day = local.date() + dt.timedelta(days=offset)
            if day.isoweekday() not in days:
                continue
            cand = dt.datetime.combine(day, at).astimezone()
            if cand > after:
                return cand
    return None


def _targets(conn, s: dict) -> list[int]:
    if s["repeat"] == "when_online":
        # Elle "Şimdi çalıştır": henüz çalışmamış bütün hedefler (ulaşılamayanlar görevde "ulaşılamadı" olur).
        fired = set(s.get("fired_device_ids") or [])
        rows = conn.execute("SELECT id FROM devices WHERE id = ANY(%s::int[]) ORDER BY id",
                            ([i for i in (s["device_ids"] or []) if i not in fired],)).fetchall()
    elif s["target_mode"] == "all_online":
        # target_os boşsa bütün işletim sistemleri (göç 102); ailesi bilinmeyen cihaz Linux sayılır (platforms/catalog.json).
        families = list(s.get("target_os") or [])
        rows = conn.execute(
            "SELECT id FROM devices WHERE online AND ip IS NOT NULL AND NOT asset_only AND (cardinality(%s::text[]) = 0"
            " OR coalesce(device_os_family(id), 'linux') = ANY(%s::text[])) ORDER BY id", (families, families)).fetchall()
    elif s["target_mode"] == "devices":
        rows = conn.execute("SELECT id FROM devices WHERE id = ANY(%s::int[]) ORDER BY id", (s["device_ids"] or [],)).fetchall()
    else:
        return []
    ids = [r["id"] for r in rows]
    return wol_upkeep.manageable(conn, ids) if s["job_type"] == wol_upkeep.JOB_TYPE else ids


def _creator_check(conn, s: dict, ids: list[int]) -> tuple[list[int], str | None]:
    """Görevi oluşturanın yetkisi ve varlık kapsamı çalışma anında da geçerli (kullanıcı isteği 2026-12-11):
    (çalışabilecek cihazlar, hiç çalışmayacaksa nedeni). Ankamon'un varsayılan görevlerinde (oluşturan yok) denetim yok."""
    if s.get("created_by") is None:
        # Oluşturanı olmayan satır ya Ankamon'un varsayılan görevidir ya da hesabı silinmiş kullanıcının görevidir (FK SET NULL):
        # ikincisi kimsenin yetkisiyle çalışmaz (yetki denetimi 2026-12-24). Yönetici görevi açıp kaydederse sahibi olur.
        return (ids, None) if s.get("builtin") else ([], "Görevi oluşturan hesap silinmiş")
    user = conn.execute("SELECT username, is_admin, is_active, features FROM users WHERE id = %s",
                        (s["created_by"],)).fetchone()
    if user is None or not user["is_active"]:
        return [], "Görevi oluşturan hesap kapalı"
    if user["is_admin"]:
        return ids, None
    features = user["features"] or []
    if isinstance(features, str):
        features = json.loads(features)
    if any(f not in features for f in (s.get("required_features") or [])):
        return [], "Görevi oluşturan hesabın bu işi çalıştırma yetkisi artık yok"
    if not ids:
        return ids, None
    denied = set(asset_scope_access.scope_denied_device_ids(conn, user["username"], ids))
    allowed = [i for i in ids if i not in denied]
    return allowed, None if allowed else "Hedef cihazlar görevi oluşturan hesabın yetkisi dışında"


def _params(conn, s: dict) -> dict:
    """Görev parametreleri; şifreli saklanan parola alanları burada çözülür (göç 102). Görev bitince yürütücü
    jobs.params'tan siler (runner _scrub_secrets)."""
    params = s["job_params"] or {}
    if not s.get("secrets_enc"):
        return params
    plain = conn.execute("SELECT pgp_sym_decrypt(%s::bytea, %s) AS v",
                         (s["secrets_enc"], ssh_trust.cred_key())).fetchone()["v"]
    return {**params, "values": {**(params.get("values") or {}), **json.loads(plain)}}


def _skip(conn, s: dict, manual: bool, note: str) -> None:
    conn.execute("INSERT INTO user_schedule_runs (schedule_id, schedule_name, manual, note, notify_pending) VALUES (%s, %s, %s, %s, %s)",
                 (s["id"], s["name"], manual, note, bool(s.get("notify"))))
    conn.execute("UPDATE user_schedules SET last_run_at = now(), last_job_id = NULL WHERE id = %s", (s["id"],))
    log.info("zamanlanmış görev #%s (%s) çalışmadı — %s", s["id"], s["name"], note)


def fire(conn, s: dict, manual: bool, ids: list[int] | None = None) -> int | None:
    """Zamanlamanın görevini kuyruğa yazar; döner: görev kimliği (hedef yoksa None — çalıştırma notla kaydedilir).
    ids verilirse hedefler onlardır (when_online: şimdi çevrimiçi olanlar)."""
    ids = _targets(conn, s) if ids is None else ids
    with conn.transaction():
        if s["target_mode"] != "none" and not ids:
            note = "Çalışma anında çevrimiçi cihaz yoktu" if s["target_mode"] == "all_online" else "Hedef cihazların hiçbiri artık kayıtlı değil"
            if s["job_type"] == wol_upkeep.JOB_TYPE:
                note = wol_upkeep.NO_TARGET
            _skip(conn, s, manual, note)
            return None
        ids, refused = _creator_check(conn, s, ids)
        if refused:
            _skip(conn, s, manual, refused)
            return None
        try:
            with conn.transaction():   # çözülemeyen parola dış işlemi bozmasın
                params = _params(conn, s)
        except Exception:  # noqa: BLE001 — anahtar değişmiş/yedekten dönmemiş olabilir
            log.exception("zamanlanmış görev #%s: kayıtlı parola çözülemedi", s["id"])
            _skip(conn, s, manual, "Kayıtlı parola çözülemedi; görevi açıp parolayı yeniden yazın")
            return None
        if s["job_type"] in ("client_install", "client_update", "auto_client_enroll"):
            params = {**params, "scheduled": True}   # başka bir Ankamon'un istemcisini devralmaz (client_lifecycle.Target.takeover)
        job_id = conn.execute(
            "INSERT INTO jobs (type, title, params, created_by) VALUES (%s, %s, %s::jsonb, %s) RETURNING id",
            (s["job_type"], f"{s['job_title']} (zamanlanmış: {s['name']})"[:200], json.dumps(params),
             s["created_by"]),
        ).fetchone()["id"]
        if ids:
            conn.execute("INSERT INTO job_targets (job_id, device_id) SELECT %s, unnest(%s::int[])", (job_id, ids))
            if s["job_type"] == wol_upkeep.JOB_TYPE:
                wol_upkeep.mark(conn, job_id, ids)
        conn.execute("INSERT INTO user_schedule_runs (schedule_id, schedule_name, job_id, manual, notify_pending) VALUES (%s, %s, %s, %s, %s)",
                     (s["id"], s["name"], job_id, manual, bool(s.get("notify"))))
        conn.execute("UPDATE user_schedules SET last_run_at = now(), last_job_id = %s WHERE id = %s", (job_id, s["id"]))
        conn.execute("SELECT pg_notify('ankamon_jobs', %s)", (str(job_id),))
    where = "Ankamon sunucusunda" if s["target_mode"] == "none" else f"{len(ids)} cihaz"
    activity.record(conn, f"Zamanlanmış görev çalıştı: {s['name']} ({where}{', elle' if manual else ''})")
    log.info("zamanlanmış görev #%s (%s) → iş #%s, %d cihaz%s", s["id"], s["name"], job_id, len(ids), " (elle)" if manual else "")
    return job_id


def _run_when_online(conn) -> None:
    """when_online zamanlamaları: çevrimiçi olan hedeflere görevi bir kez yazar; hepsi bitince kapatır."""
    for s in conn.execute("SELECT * FROM user_schedules WHERE enabled AND repeat = 'when_online' ORDER BY id").fetchall():
        fired = set(s["fired_device_ids"] or [])
        rows = conn.execute(
            "SELECT id, online AND ssh_ok AND ip IS NOT NULL AS ready FROM devices WHERE id = ANY(%s::int[]) ORDER BY id",
            ([i for i in (s["device_ids"] or []) if i not in fired],)).fetchall()
        if not rows:
            # Bekleyen hedef kalmadı (hepsi çalıştı ya da kayıtları silindi): tükenen görev silinir (Sonuçlar korunur).
            _exhausted(conn, s)
            continue
        ready = [r["id"] for r in rows if r["ready"]]
        if not ready:
            continue
        # Önce işaretlenir: görev yazılamasa da aynı cihaza her turda yeniden denenmesin.
        done = len(ready) == len(rows)
        conn.execute("UPDATE user_schedules SET fired_device_ids = fired_device_ids || %s::int[] WHERE id = %s",
                     (ready, s["id"]))
        try:
            fire(conn, s, manual=False, ids=ready)
        except Exception:  # noqa: BLE001
            log.exception("zamanlanmış görev #%s (çevrimiçi olunca) çalıştırılamadı", s["id"])
        if done:
            _exhausted(conn, s)


def _exhausted(conn, s: dict) -> None:
    """Hedef listesi tükenen when_online görevini siler (kullanıcı isteği 2026-12-14); user_schedule_runs.schedule_id
    SET NULL olduğundan Sonuçlar ve işler korunur."""
    conn.execute("DELETE FROM user_schedules WHERE id = %s", (s["id"],))
    activity.record(conn, f"Çevrimiçi olunca görevi tamamlandı ve silindi: {s['name']}")
    log.info("zamanlanmış görev #%s (%s): bütün hedeflerde çalıştı, silindi", s["id"], s["name"])


# Bir turda en çok bu kadar bildirim: ulaşılamayan ntfy sunucusu (15 sn zaman aşımı) hızlı turu uzatmasın.
NOTIFY_PER_TURN = 2
# Bundan eski bekleyen bildirim gönderilmez (worker uzun süre kapalıydı, iş hiç bitmedi).
NOTIFY_MAX_AGE = dt.timedelta(days=2)


def notify_text(run: dict) -> tuple[str, str, list[str]]:
    """Çalıştırma → (başlık, metin, simge): başlık görevin adı, metin tek satır sonuç — olabildiğince kısa."""
    ok = run["status"] == "done"
    text = (run["summary"] if run["status"] else run["note"]) or ("Tamamlandı" if ok else "Çalışmadı")
    return run["schedule_name"], " ".join(str(text).split())[:400], ["white_check_mark" if ok else "warning"]


def _send_notifications(conn) -> None:
    """Biten (ya da hiç başlayamayan) çalıştırmaların bekleyen bildirimleri; her biri bir kez denenir."""
    rows = conn.execute(
        """SELECT r.id, r.schedule_name, r.note, r.fired_at < now() - %s AS stale, j.status, j.summary
           FROM user_schedule_runs r LEFT JOIN jobs j ON j.id = r.job_id
           WHERE r.notify_pending AND (j.id IS NULL OR j.finished_at IS NOT NULL OR r.fired_at < now() - %s)
           ORDER BY r.id LIMIT %s""", (NOTIFY_MAX_AGE, NOTIFY_MAX_AGE, NOTIFY_PER_TURN)).fetchall()
    if not rows:
        return
    cfg = ntfy.config(conn)
    for r in rows:
        # Önce işaret kalkar: gönderilemeyen bildirim her turda yeniden denenmesin (hata Bildirimler listesinde görünür).
        conn.execute("UPDATE user_schedule_runs SET notify_pending = false WHERE id = %s", (r["id"],))
        if r["stale"] or not cfg["topic"]:
            continue
        title, body, tags = notify_text(r)
        ntfy.send_logged(conn, cfg, None, "Zamanlanmış görev", title, body, None, "schedule_result", tags)


def run(conn) -> None:
    try:
        _send_notifications(conn)
    except Exception:  # noqa: BLE001 — bildirim hatası görevleri durdurmasın
        log.exception("zamanlanmış görev bildirimi gönderilemedi")
    now = _local_now()
    # Yeni / düzenlenmiş zamanlamanın (next_run_at boş) ilk zamanı (when_online saatle değil cihaz durumuyla çalışır).
    for s in conn.execute("SELECT * FROM user_schedules WHERE enabled AND next_run_at IS NULL AND NOT run_requested"
                          " AND repeat NOT IN ('when_online', 'spread')").fetchall():
        nxt = next_after(s, now)
        if nxt is None:
            # Bir kezlik ve zamanı geçmiş (ör. hiç çalışmadan kapatılıp açıldı): kapatılır.
            conn.execute("UPDATE user_schedules SET enabled = false WHERE id = %s", (s["id"],))
        else:
            conn.execute("UPDATE user_schedules SET next_run_at = %s WHERE id = %s", (nxt, s["id"]))

    # "Şimdi çalıştır" (zamanlamaya dokunmaz; kapalı zamanlama da elle çalıştırılabilir).
    for s in conn.execute("SELECT * FROM user_schedules WHERE run_requested ORDER BY id").fetchall():
        conn.execute("UPDATE user_schedules SET run_requested = false WHERE id = %s", (s["id"],))
        try:
            fire(conn, s, manual=True)
        except Exception:  # noqa: BLE001 — bir zamanlamanın hatası diğerlerini durdurmasın
            log.exception("zamanlanmış görev #%s elle çalıştırılamadı", s["id"])

    _run_when_online(conn)
    try:
        wol_upkeep.run_newcomers(conn, _targets, fire)
    except Exception:  # noqa: BLE001 — zamanlanmış görevler sürsün
        log.exception("uzaktan açma görevi yeni cihazlar için açılamadı")
    # 'spread' (gün içine dağıtarak) burada değil, olağan turda: tasks/hardware_spread.

    # Zamanı gelenler.
    for s in conn.execute("SELECT * FROM user_schedules WHERE enabled AND next_run_at <= now() ORDER BY next_run_at").fetchall():
        if s["job_type"] == wol_upkeep.JOB_TYPE and not wol_upkeep.settled():
            continue
        nxt = next_after(s, now)
        # Önce sonraki zaman yazılır: görev yazılamasa da aynı zamanlama her turda yeniden denenmesin.
        conn.execute("UPDATE user_schedules SET next_run_at = %s, enabled = %s WHERE id = %s",
                     (nxt, nxt is not None, s["id"]))
        try:
            fire(conn, s, manual=False)
        except Exception:  # noqa: BLE001
            log.exception("zamanlanmış görev #%s çalıştırılamadı", s["id"])
