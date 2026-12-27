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

"""Onaylı cihazları otomatik istemci yapma (kullanıcı isteği 2026-12-21; Ayarlar ▸ Cihaz erişimi ▸ Cihaz onayları ▸ «Onaylı
cihazlar otomatik olarak eklenir», settings.auto_enroll_approved — varsayılan açık).

Aday: onaylı (device_ssh_trust.auth <> 'none'), cihaz yönetim kimliği sabitlenmiş ve değişmemiş, şu an ağda ve yönetim servisi
açık ama yönetilemeyen cihaz — Ankamon'un anahtarını hiç almamış (auth = 'password') ya da anahtarı reddediliyor (imajı yenilenmiş,
KEY_REJECTED). Yalnız Linux ve Windows (katılım betiği olan aileler). Bu görev yalnız seçer ve kuyruğa «auto_client_enroll» işi
yazar; hesapları deneme ve katılım betiğini çalıştırma runner'da («İstemci kur» — executor/client_lifecycle.py) yapılır: betik dakikalar
sürebilir, hızlı döngü beklemez. İş Görevler listesinde görünür.

Başka bir Ankamon'un yönettiği cihaz aday değildir ve bu görev onu devralmaz (kullanıcı kararı 2026-12-27): iki Ankamon istemciyi
birbirinden geri alıp dururdu. Betik böyle bir cihazda durur (EnrollApi::precheck «BASKA-ANKAMON»), nedeni key_error'a yazılır.

Deneme aralığı deneme sayısıyla uzar (30 dk, 2 sa, 8 sa, sonra günde bir); başarıda sayaç sıfırlanır. Ayar kapalıyken eski
davranış sürer: Linux cihazlara birincil hesapla yalnız anahtar kurulur (ssh_trust_upkeep._upgrade).
"""

from __future__ import annotations

import json
import logging

from .. import activity
from ..executor.ssh_key_jobs import OTHER_ANKAMON

log = logging.getLogger(__name__)
BATCH = 8
JOB_TYPE = "auto_client_enroll"
# ssh_trust_upkeep.KEY_REJECTED ile aynı önek (içe aktarılmaz: o modül bu görevi içe aktarıyor).
_KEY_REJECTED = "Anahtar reddediliyor"


def enabled(conn) -> bool:
    row = conn.execute("SELECT value FROM settings WHERE key = 'auto_enroll_approved'").fetchone()
    return not (row and row["value"] is False)


def run(conn) -> None:
    if not enabled(conn):
        return
    # Aynı anda tek iş: Windows'ta bir cihaz 25 dakikaya dek sürebilir, runner'ın eşzamanlı görev yuvaları dolmasın.
    if conn.execute("SELECT 1 FROM jobs WHERE type = %s AND status IN ('queued', 'running') LIMIT 1", (JOB_TYPE,)).fetchone():
        return
    rows = conn.execute(
        """SELECT t.device_id, COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip)) AS name
             FROM device_ssh_trust t JOIN devices b ON b.id = t.device_id
            WHERE t.auth <> 'none' AND cardinality(t.host_keys) > 0 AND cardinality(t.pending_host_keys) = 0
              AND b.online AND b.ssh_ok AND b.ip IS NOT NULL
              AND (t.auth = 'password' OR t.key_error LIKE %(rejected)s) AND t.key_error NOT LIKE %(other)s
              AND COALESCE(device_os_family(b.id), 'linux') IN ('linux', 'windows')
              AND (t.auto_enroll_at IS NULL OR t.auto_enroll_at < now() - CASE
                     WHEN t.auto_enroll_tries <= 1 THEN interval '30 minutes' WHEN t.auto_enroll_tries = 2 THEN interval '2 hours'
                     WHEN t.auto_enroll_tries = 3 THEN interval '8 hours' ELSE interval '1 day' END)
            ORDER BY t.auto_enroll_at NULLS FIRST, t.device_id LIMIT %(batch)s""",
        {"rejected": _KEY_REJECTED + "%", "other": OTHER_ANKAMON + "%", "batch": BATCH}).fetchall()
    if not rows:
        return
    ids = [r["device_id"] for r in rows]
    conn.execute("""UPDATE device_ssh_trust SET auto_enroll_at = now(), auto_enroll_tries = auto_enroll_tries + 1
                     WHERE device_id = ANY(%s)""", (ids,))
    job_id = conn.execute(
        "INSERT INTO jobs (type, title, params, created_by) VALUES (%s, %s, %s::jsonb, NULL) RETURNING id",
        (JOB_TYPE, "Onaylı cihazı istemci yap (otomatik)", json.dumps({"auto": True}))).fetchone()["id"]
    conn.execute("INSERT INTO job_targets (job_id, device_id) SELECT %s, unnest(%s::int[])", (job_id, ids))
    conn.execute("SELECT pg_notify('ankamon_jobs', %s)", (str(job_id),))
    names = ", ".join(r["name"] for r in rows[:5]) + (f" ve {len(rows) - 5} cihaz daha" if len(rows) > 5 else "")
    activity.record(conn, f"Onaylı cihazlar istemci yapılıyor (otomatik): {names}")
    log.info("otomatik istemci ekleme #%s: %d cihaz", job_id, len(ids))
