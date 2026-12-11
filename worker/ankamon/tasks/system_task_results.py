# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Sistem görevlerinin sonuçları (Sistem ▸ Zamanlanmış görevler ▸ Sonuçlar — kullanıcı isteği 2026-12-11; backend
Core\\SystemTasks). Veritabanı bakım işlerini veritabanının zamanlayıcısı, yedekleri docker/backup/backup.sh çalıştırır;
burada biten her çalışma user_schedule_runs'a yazılır. Aynı günün başarılı çalışmaları tek satırda sayılır (5 dakikalık
özet yenileme günde ~288 satır olurdu); hata her seferinde ayrı satırdır. Açılışta yeniden kurulan veritabanı işlerine
kullanıcının seçtiği aralık/kapalılık (settings.system_task_overrides) geri uygulanır.
"""

from __future__ import annotations

import datetime as dt
import json
import logging

log = logging.getLogger(__name__)

BACKUP_STATUS = "/run/ankamon/backup-status.json"
KEEP_DAYS = 30
# Backend Core\SystemTasks DB_NAMES / BACKUPS ile aynı adlar.
DB_NAMES = {
    "policy_compression:logs": "Log kayıtlarını sıkıştır",
    "policy_compression:metrics": "Sensör verisini sıkıştır",
    "policy_refresh_continuous_aggregate:metrics_5m": "Sensör verisinin 5 dakikalık özetini yenile",
    "policy_refresh_continuous_aggregate:metrics_1h": "Sensör verisinin saatlik özetini yenile",
    "policy_retention:logs": "Saklama süresi dolan logları sil",
    "policy_retention:metrics": "Saklama süresi dolan sensör verisini sil",
    "policy_retention:metrics_5m": "Saklama süresi dolan 5 dakikalık özetleri sil",
    "policy_retention:metrics_1h": "Saklama süresi dolan saatlik özetleri sil",
}
BACKUP_NAMES = {"config": "Yapılandırma yedeği al", "full": "Tam yedek al", "files": "Dosya yedeği al"}


def _is_new(conn, key: str, at: dt.datetime) -> bool:
    """Bu bitiş henüz yazılmadıysa imleci ilerletir ve True döner."""
    return conn.execute(
        "INSERT INTO task_cursors (name, value) VALUES (%s, %s) ON CONFLICT (name) DO UPDATE"
        " SET value = excluded.value, updated_at = now() WHERE task_cursors.value < excluded.value RETURNING name",
        (f"system_task.{key}", at)).fetchone() is not None


def record(conn, key: str, name: str, at: dt.datetime, ok: bool, note: str) -> None:
    if ok:
        row = conn.execute(
            "UPDATE user_schedule_runs SET fired_at = %s, run_count = run_count + 1,"
            " note = 'Bu gün ' || (run_count + 1) || ' kez başarıyla çalıştı'"
            " WHERE id = (SELECT id FROM user_schedule_runs WHERE system_key = %s AND status = 'ok' AND NOT manual"
            "             AND fired_at::date = (%s::timestamptz)::date ORDER BY fired_at DESC LIMIT 1) RETURNING id",
            (at, key, at)).fetchone()
        if row:
            return
    conn.execute(
        "INSERT INTO user_schedule_runs (schedule_name, system_key, fired_at, status, note) VALUES (%s, %s, %s, %s, %s)",
        (name, key, at, "ok" if ok else "failed", note[:300] or None))


def _apply_overrides(conn, jobs: list) -> None:
    row = conn.execute("SELECT value FROM settings WHERE key = 'system_task_overrides'").fetchone()
    overrides = (row or {}).get("value") or {}
    if not isinstance(overrides, dict):
        return
    for job in jobs:
        own = overrides.get(job["key"]) or {}
        if "enabled" in own and bool(own["enabled"]) != job["scheduled"]:
            conn.execute("SELECT alter_job(%s, scheduled => %s)", (job["job_id"], bool(own["enabled"])))
        minutes = own.get("every_minutes")
        if minutes and int(minutes) * 60 != job["seconds"]:
            conn.execute("SELECT alter_job(%s, schedule_interval => make_interval(mins => %s::int))",
                         (job["job_id"], int(minutes)))


def _db_jobs(conn) -> None:
    jobs = conn.execute(
        "SELECT j.job_id, j.proc_name, coalesce(j.hypertable_name, '') AS hypertable, j.scheduled,"
        "       extract(epoch FROM j.schedule_interval)::bigint AS seconds, s.last_run_status,"
        "       CASE WHEN isfinite(s.last_run_started_at) THEN s.last_run_started_at END AS last_run"
        " FROM timescaledb_information.jobs j LEFT JOIN timescaledb_information.job_stats s USING (job_id)"
        " WHERE j.job_id >= 1000").fetchall()
    for job in jobs:
        job["key"] = f"db:{job['proc_name']}:{job['hypertable']}"
    _apply_overrides(conn, jobs)
    for job in jobs:
        # Süren çalışmanın sonucu henüz yoktur: bitince (Success/Failed) yazılır.
        if job["last_run"] is None or job["last_run_status"] not in ("Success", "Failed"):
            continue
        with conn.transaction():
            if not _is_new(conn, job["key"], job["last_run"]):
                continue
            ok = job["last_run_status"] == "Success"
            note = ""
            if not ok:
                error = conn.execute("SELECT err_message FROM timescaledb_information.job_errors WHERE job_id = %s"
                                     " ORDER BY start_time DESC LIMIT 1", (job["job_id"],)).fetchone()
                note = (error or {}).get("err_message") or "Hata ayrıntısı yok"
            name = DB_NAMES.get(f"{job['proc_name']}:{job['hypertable']}",
                                f"Veritabanı bakımı: {job['proc_name']} {job['hypertable']}".strip())
            record(conn, job["key"], name, job["last_run"], ok, note)


def _backups(conn) -> None:
    try:
        with open(BACKUP_STATUS, encoding="utf-8") as f:
            status = json.load(f)
    except (OSError, ValueError):
        return
    for kind, name in BACKUP_NAMES.items():
        last = status.get(kind) or {}
        if not last.get("at"):
            continue
        at = dt.datetime.fromtimestamp(int(last["at"]), dt.timezone.utc)
        with conn.transaction():
            if _is_new(conn, f"backup:{kind}", at):
                ok = bool(last.get("ok", True))
                note = str(last.get("message") or "")
                # Yedeklerin her biri ayrı satır: hangi dosyanın alındığı görünsün.
                conn.execute(
                    "INSERT INTO user_schedule_runs (schedule_name, system_key, fired_at, status, note)"
                    " VALUES (%s, %s, %s, %s, %s)", (name, f"backup:{kind}", at, "ok" if ok else "failed", note[:300] or None))


def run(conn) -> None:
    for step in (_db_jobs, _backups):
        try:
            step(conn)
        except Exception:  # noqa: BLE001 — biri ötekini durdurmasın
            log.exception("sistem görevi sonuçları okunamadı (%s)", step.__name__)
    conn.execute("DELETE FROM user_schedule_runs WHERE system_key IS NOT NULL"
                 " AND fired_at < now() - make_interval(days => %s)", (KEEP_DAYS,))
