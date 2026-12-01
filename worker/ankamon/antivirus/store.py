# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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

"""av_* tablolarına yazma (tarama ilerlemesi, bulgular, taranamayanlar)."""

from __future__ import annotations

import json
import re

from .. import activity

_CTRL = re.compile(r"[\x00-\x1f\x7f]")
COUNTERS = ("files_total", "files_done", "bytes_done", "pool_hits", "found", "skipped_big", "skipped_encrypted",
            "skipped_error", "skipped_limit")
SKIP_COLUMN = {"big": "skipped_big", "encrypted": "skipped_encrypted", "error": "skipped_error", "limit": "skipped_limit"}
FINAL = ("partial", "done", "error", "cancelled")


def clean(text: str, limit: int = 4096) -> str:
    return _CTRL.sub("�", text or "")[:limit]


def update(conn, scan_id: int, **values) -> None:
    if not values:
        return
    if "areas" in values:
        values["areas"] = json.dumps(values["areas"], ensure_ascii=False)
    for k in ("current_path", "note", "area", "phase", "engine_reason", "level_reason"):
        if k in values:
            values[k] = clean(values[k])
    cols = ", ".join(f"{k} = %s" for k in values)
    extra = ", finished_at = now(), control = NULL, current_path = ''" if values.get("status") in FINAL else ""
    conn.execute(f"UPDATE av_scans SET {cols}, heartbeat_at = now(){extra} WHERE id = %s", (*values.values(), scan_id))


def finding(conn, scan: dict, *, path: str, area: str, package: bool, sha256: str, size: int, signature: str) -> int:
    """Bulguyu yazar; aynı dosya yeniden bulunursa kaydı tazeler (yok sayılan kalır, geri gelen yeniden bildirilir)."""
    row = conn.execute(
        """INSERT INTO av_findings (scan_id, device_id, path, area, package, sha256, size, signature, engine)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (device_id, path, signature) DO UPDATE SET scan_id = EXCLUDED.scan_id, last_seen_at = now(),
             sha256 = EXCLUDED.sha256, size = EXCLUDED.size, area = EXCLUDED.area, package = EXCLUDED.package,
             status = CASE WHEN av_findings.status IN ('gone', 'quarantined')
                                OR (av_findings.status IN ('ignored', 'restored') AND av_findings.sha256 <> EXCLUDED.sha256)
                           THEN 'reported' ELSE av_findings.status END
           RETURNING id, (xmax = 0) AS fresh""",
        (scan["id"], scan["device_id"], clean(path), area, package, sha256, size, clean(signature, 200),
         scan.get("engine_version") or "")).fetchone()
    if row["fresh"]:
        # Ankamon logs herkese açık: dosya yolu (kişisel veri) yazılmaz.
        activity.record(conn, f"Antivirüs: {scan['name']} cihazında zararlı bulundu ({clean(signature, 80)})", "error", "antivirus")
    return row["id"]


def unscanned(conn, scan: dict, reason: str, path: str, detail: str = "") -> None:
    conn.execute("""INSERT INTO av_unscanned (scan_id, device_id, reason, path, detail)
                    SELECT %s, %s, %s, %s, %s WHERE (SELECT count(*) FROM av_unscanned WHERE scan_id = %s AND reason = %s) < 500""",
                 (scan["id"], scan["device_id"], reason, clean(path), clean(detail, 200), scan["id"], reason))


def get(conn, scan_id: int) -> dict | None:
    row = conn.execute(
        """SELECT s.*, host(d.ip) AS ip, d.online, d.ssh_ok, device_os_family(d.id) AS family,
                  COALESCE(NULLIF(d.label, ''), d.hostname, host(d.ip)) AS name
           FROM av_scans s JOIN devices d ON d.id = s.device_id WHERE s.id = %s""", (scan_id,)).fetchone()
    return dict(row) if row else None


def enqueue(conn, device_id: int, kind: str, paths: list[str], level: int, engine: str, off_lesson: bool, batch: str,
            user_id: int | None, user_name: str) -> tuple[int | None, str]:
    """Kuyruğa ekler; cihazda bitmemiş tarama varsa eklemez. Döner: (tarama kimliği | None, neden)."""
    row = conn.execute(
        """INSERT INTO av_scans (device_id, kind, paths, level, engine, off_lesson, batch, created_by, created_by_name)
           SELECT %s, %s, %s, %s, %s, %s, %s, %s, %s WHERE EXISTS (SELECT 1 FROM devices WHERE id = %s)
           ON CONFLICT (device_id) WHERE status IN ('queued', 'running', 'paused', 'device_off') DO NOTHING RETURNING id""",
        (device_id, kind, paths, level, engine, off_lesson, batch, user_id, user_name, device_id)).fetchone()
    if not row:
        return None, "Cihazda bitmemiş bir tarama var."
    conn.execute("SELECT pg_notify('ankamon_antivirus', 'queue')")
    return row["id"], ""
