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

"""«Uzaktan açmayı (WoL) açık tut» görevinin hedefleri (kullanıcı isteği 2026-12-30; göç 146). Cihazda yapılan iş executor/wol_upkeep.py.

Görev Ankamon'un varsayılan zamanlamasıdır (user_schedules, builtin; 4 saatte bir) ve YALNIZ yönetilebilir cihazlarda çalışır: şu an
çevrim içi, onaylı ve son 3 dakikada Ankamon'un gerçekten bağlanabildiği cihaz (Varlıklar'daki «Yönetilebilir» ile aynı ölçüt).

Yeni eklenen cihaz 4 saati beklemez: görev açıkken her hızlı turda (10 sn), görevin henüz hiç çalışmadığı (device_wol_upkeep'te satırı
olmayan) ya da son çalışmadan sonra yeniden onaylanmış yönetilebilir cihazlar aranır ve onlar için hemen bir iş açılır. Aynı anda tek iş
yürür: sabah birer birer açılan yeni cihazlar görev yürütücüsünü doldurmaz, bir cihazın BIOS'una iki iş birden yazmaz.
"""

from __future__ import annotations

import logging
import time

from .. import ssh_trust
from ..executor.wol_upkeep import JOB_TYPE

log = logging.getLogger(__name__)

NO_TARGET = "Çalışma anında çevrimiçi yönetilebilir cihaz yoktu"
# Ankamon yeni açıldıysa «yönetilebilir» bilgisi eskidir (son bağlantı 3 dk'dan eski): zamanı gelen çalışma bu süre kadar bekletilir.
SETTLE_SECONDS = 180
_started = time.monotonic()


def settled() -> bool:
    return time.monotonic() - _started >= SETTLE_SECONDS


def manageable(conn, ids: list[int]) -> list[int]:
    """Verilen cihazlardan şu an yönetilebilir olanlar; bu görevin sürmekte olan bir işinde bekleyen ya da çalışan cihaz alınmaz."""
    if not ids:
        return []
    rows = conn.execute(
        f"""SELECT b.id FROM devices b
             WHERE b.id = ANY(%s::int[]) AND b.online AND b.ip IS NOT NULL AND NOT b.asset_only AND {ssh_trust.approved_sql("b")}
               AND COALESCE(b.ssh_ok AND b.session_checked_at > now() - interval '3 minutes', false)
               AND device_unenroll_job(b.id) IS NULL
               AND NOT EXISTS (SELECT 1 FROM job_targets jt JOIN jobs j ON j.id = jt.job_id
                                WHERE jt.device_id = b.id AND j.type = %s AND j.status IN ('queued', 'running')
                                  AND jt.status IN ('queued', 'running'))
             ORDER BY b.id""", (ids, JOB_TYPE)).fetchall()
    return [r["id"] for r in rows]


def mark(conn, job_id: int, ids: list[int]) -> None:
    """Görev bu cihazlar için kuyruğa yazıldı: artık yeni sayılmazlar."""
    conn.execute("""INSERT INTO device_wol_upkeep (device_id, queued_at, job_id) SELECT unnest(%s::int[]), now(), %s
                    ON CONFLICT (device_id) DO UPDATE SET queued_at = EXCLUDED.queued_at, job_id = EXCLUDED.job_id""", (ids, job_id))


def run_newcomers(conn, targets, fire) -> None:
    """Yeni eklenen cihazlarda görevi hemen çalıştırır. targets(conn, zamanlama) → görevin şu anki hedefleri (yönetilebilirler; görevin
    hedef ve işletim sistemi süzgeci de geçerli), fire(conn, zamanlama, manual, ids): ikisini de tasks/user_schedules.py verir."""
    s = conn.execute("SELECT * FROM user_schedules WHERE builtin AND enabled AND job_type = %s ORDER BY id LIMIT 1", (JOB_TYPE,)).fetchone()
    if s is None:
        return
    fresh = [r["id"] for r in conn.execute(
        """SELECT b.id FROM devices b JOIN device_ssh_trust t ON t.device_id = b.id LEFT JOIN device_wol_upkeep u ON u.device_id = b.id
            WHERE b.online AND b.ssh_ok AND t.auth <> 'none' AND (u.device_id IS NULL OR u.queued_at < t.approved_at)""").fetchall()]
    if not fresh or conn.execute("SELECT 1 FROM jobs WHERE type = %s AND status IN ('queued', 'running') LIMIT 1", (JOB_TYPE,)).fetchone():
        return
    ids = sorted(set(targets(conn, s)) & set(fresh))
    if ids:
        log.info("uzaktan açma: %d yeni cihaz", len(ids))
        fire(conn, s, manual=False, ids=ids)
