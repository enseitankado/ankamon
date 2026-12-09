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

"""Kapatmanın veritabanı adımları: açık oturumlar, oturum kapatma, kilit açma görevleri, görev bekleme, yedek isteği, kayıt."""

from __future__ import annotations

import json

# Açık oturum = belirteç geçerli + son istek 3 dk'dan taze (backend LoginSessionsApi::PRESENT ile aynı tanım).
PRESENT_SQL = """
    SELECT s.id FROM sessions s JOIN login_sessions ls ON ls.session_hash = s.id
     WHERE s.expires_at > now() AND coalesce(ls.last_seen_at, ls.started_at) > now() - interval '3 minutes'
       AND s.id IS DISTINCT FROM %s"""

# Kapatmadan önce açılan cihaz kilitleri: giriş aygıtı adı → görev başlığı (backend JobsApi::inputLockJob ile aynı).
INPUT_NAMES = {"keyboard": "Klavye", "mouse": "Fare", "touch": "Dokunmatik"}


def other_sessions(conn, keep: str) -> int:
    return conn.execute("SELECT count(*) AS n FROM (" + PRESENT_SQL + ") x", (keep,)).fetchone()["n"]


def revoke_sessions(conn, keep: str, by: str) -> int:
    """Kapatanın oturumu dışındaki bütün oturumları kapatır (Auth::revokeUserSessions'ın bütün kullanıcılar için olanı).

    Neden «shutdown|<yönetici>»: tarayıcının sonraki isteği 401 + Auth::revokedNotice iletisini alır, giriş ekranı nedeni söyler.
    """
    detail = "shutdown|" + by
    with conn.transaction():
        conn.execute(
            """INSERT INTO login_sessions (session_hash, user_id, username, ip, user_agent, started_at, last_seen_at, expires_at,
                                           ended_at, end_reason, end_detail)
               SELECT s.id, s.user_id, u.username, s.ip, s.user_agent, s.created_at, s.created_at, s.expires_at, now(),
                      'revoked', %s
                 FROM sessions s JOIN users u ON u.id = s.user_id
                WHERE s.id IS DISTINCT FROM %s
               ON CONFLICT (session_hash) DO UPDATE
                  SET end_reason = 'revoked', end_detail = excluded.end_detail, ended_at = now()
                WHERE login_sessions.ended_at IS NULL""",
            (detail, keep))
        return conn.execute("DELETE FROM sessions WHERE id IS DISTINCT FROM %s", (keep,)).rowcount


def lock_counts(conn) -> dict:
    return conn.execute(
        "SELECT count(*) FILTER (WHERE screen_locked) AS screen, count(*) FILTER (WHERE cardinality(input_locks) > 0) AS input"
        "  FROM devices").fetchone()


def queue_unlock_jobs(conn, user_id: int | None) -> list[int]:
    """Ankamon'un koyduğu ekran kilitleri ve giriş aygıtı kilitleri için açma görevleri (yürütücü hemen alır)."""
    jobs: list[tuple[str, str, dict, list[int]]] = []
    ids = [r["id"] for r in conn.execute("SELECT id FROM devices WHERE screen_locked ORDER BY id")]
    if ids:
        jobs.append(("screen_unlock", "Ekran kilidini aç", {}, ids))
    for dev, name in INPUT_NAMES.items():
        ids = [r["id"] for r in conn.execute("SELECT id FROM devices WHERE %s = ANY(input_locks) ORDER BY id", (dev,))]
        if ids:
            jobs.append(("input_lock", name + " kilidini aç", {"device": dev, "lock": False}, ids))
    out = []
    for jtype, title, params, ids in jobs:
        with conn.transaction():
            job_id = conn.execute(
                "INSERT INTO jobs (type, title, params, created_by) VALUES (%s, %s, %s::jsonb, %s) RETURNING id",
                (jtype, title + " (Ankamon kapatılırken)", json.dumps(params), user_id)).fetchone()["id"]
            conn.execute("INSERT INTO job_targets (job_id, device_id) SELECT %s, unnest(%s::int[])", (job_id, ids))
            conn.execute("SELECT pg_notify('ankamon_jobs', %s)", (str(job_id),))
        out.append(job_id)
    return out


def open_jobs(conn, only: list[int] | None = None) -> list[dict]:
    """Kuyrukta ya da çalışan görevler (only: yalnız bu kimlikler)."""
    sql = "SELECT id, title, status FROM jobs WHERE status IN ('queued', 'running')"
    if only is not None:
        if not only:
            return []
        return conn.execute(sql + " AND id = ANY(%s) ORDER BY id", (only,)).fetchall()
    return conn.execute(sql + " ORDER BY id").fetchall()


def fail_open_jobs(conn) -> int:
    """Bekleme süresinde bitmeyen görevler: yürütücü durunca yarıda kalırlar; nedeni görev geçmişinde görünsün."""
    with conn.transaction():
        conn.execute(
            """UPDATE job_targets SET status = 'failed', finished_at = now(),
                      output = output || E'\\n[Ankamon kapatıldığı için yarıda kaldı]'
                WHERE status IN ('queued', 'running')
                  AND job_id IN (SELECT id FROM jobs WHERE status IN ('queued', 'running'))""")
        return conn.execute(
            """UPDATE jobs SET status = 'failed', finished_at = now(),
                      summary = CASE WHEN summary = '' THEN 'Ankamon kapatıldığı için yarıda kaldı'
                                     ELSE summary || ' — Ankamon kapatıldığı için yarıda kaldı' END
                WHERE status IN ('queued', 'running')""").rowcount


def request_backups(conn, kinds: list[str], request_id: str) -> None:
    """Yedekleme servisine «Şimdi al» isteği (bkz. docker/backup/backup.sh — bitince durum dosyasına request yazar)."""
    with conn.transaction():
        row = conn.execute("SELECT value FROM settings WHERE key = 'backup_run' FOR UPDATE").fetchone()
        pending = row["value"] if row and isinstance(row["value"], dict) else {}
        merged = list(dict.fromkeys(list(pending.get("kinds") or []) + kinds))
        conn.execute(
            """INSERT INTO settings (key, value) VALUES ('backup_run', %s::jsonb)
               ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()""",
            (json.dumps({"kinds": merged, "request": request_id}),))


def backup_request_pending(conn) -> bool:
    """Yedekleme servisi «Şimdi al» isteğini henüz almadı mı (alınca satırı siler)."""
    return conn.execute("SELECT 1 FROM settings WHERE key = 'backup_run'").fetchone() is not None


def audit(conn, by: dict, action: str, target: str, detail: dict) -> None:
    conn.execute(
        "INSERT INTO audit_log (user_id, username, action, target, detail) VALUES (%s, %s, %s, %s, %s::jsonb)",
        (by.get("id"), by.get("username"), action, target, json.dumps(detail, ensure_ascii=False)))
