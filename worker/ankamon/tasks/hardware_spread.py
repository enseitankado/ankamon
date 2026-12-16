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

"""Zamanlanmış görevlerin «gün içine dağıtarak» yinelemesi (repeat 'spread', göç 114; kullanıcı isteği 2026-12-16): «Donanım
değişikliklerini tara». Her hedef cihaz günde bir kez, RASTGELE sırayla, pencere (time_of_day'den interval_minutes boyunca)
içine yayılarak okunur. Cihaz başına görev (jobs) açılmaz: listede tek zamanlama, Sonuçlar'da günde tek satır. O an kapalı
cihaz gün içinde açılınca okunur. «Şimdi çalıştır» olağan yoldan bütün hedeflerde bir görev başlatır (tasks/user_schedules).
"""

from __future__ import annotations

import datetime as dt
import logging
import math
import random
import time

from .. import ssh_trust
from ..executor import hwphys
from .user_schedules import _creator_check

log = logging.getLogger(__name__)

PER_TICK = 3   # bir turda en çok bu kadar cihaz (geride kalınan dilim birkaç turda kapanır, sunucu yüklenmez)


def due_count(total: int, start: dt.time, window_minutes: int, now: dt.datetime) -> int:
    """Şu ana dek okunmuş olması gereken cihaz sayısı."""
    elapsed = (now.hour * 60 + now.minute + now.second / 60) - (start.hour * 60 + start.minute)
    if elapsed < 0 or total <= 0:
        return 0
    return min(total, math.ceil(total * min(1.0, (elapsed + 1) / max(1, window_minutes))))


def _targets(conn, s: dict) -> list[dict]:
    where, args = "b.id = ANY(%s::int[])", [s["device_ids"] or []]
    if s["target_mode"] == "all_online":
        families = list(s.get("target_os") or [])
        where = "(cardinality(%s::text[]) = 0 OR coalesce(device_os_family(b.id), 'linux') = ANY(%s::text[]))"
        args = [families, families]
    return conn.execute(
        f"""SELECT b.id, host(b.ip) AS ip, b.online AND b.ssh_ok AS ready FROM devices b
            WHERE b.ip IS NOT NULL AND {ssh_trust.approved_sql("b")} AND {where}""", args).fetchall()


def _record(conn, s: dict, changed: int, total: int) -> None:
    """Günün tek Sonuçlar satırı."""
    key = f"spread:{s['id']}"
    row = conn.execute("SELECT id, run_count FROM user_schedule_runs WHERE system_key = %s AND fired_at >= current_date"
                       " ORDER BY id DESC LIMIT 1", (key,)).fetchone()
    done = conn.execute("SELECT cardinality(fired_device_ids) AS n FROM user_schedules WHERE id = %s", (s["id"],)).fetchone()["n"]
    if row is None:
        row = conn.execute("INSERT INTO user_schedule_runs (schedule_id, schedule_name, system_key, status, note, run_count)"
                           " VALUES (%s, %s, %s, 'ok', '', 0) RETURNING id, run_count", (s["id"], s["name"], key)).fetchone()
    changed += row["run_count"]     # bu satırda run_count = gün içinde donanımı değişen cihaz sayısı
    note = f"{done}/{total} cihaz tarandı" + (f", {changed} cihazda donanım değişikliği" if changed else ", değişiklik yok")
    conn.execute("UPDATE user_schedule_runs SET note = %s, run_count = %s WHERE id = %s", (note, changed, row["id"]))


def run(conn) -> None:
    now = dt.datetime.now().astimezone()
    for s in conn.execute("SELECT * FROM user_schedules WHERE enabled AND repeat = 'spread' ORDER BY id").fetchall():
        if now.isoweekday() not in (s["weekdays"] or range(1, 8)):
            continue
        if s["spread_day"] != now.date():
            conn.execute("UPDATE user_schedules SET spread_day = %s, fired_device_ids = '{}' WHERE id = %s", (now.date(), s["id"]))
            s = {**s, "spread_day": now.date(), "fired_device_ids": []}
        targets = _targets(conn, s)
        allowed, refused = _creator_check(conn, s, [t["id"] for t in targets])
        if refused:
            continue
        fired = set(s["fired_device_ids"] or [])
        due = due_count(len(allowed), s["time_of_day"] or dt.time(8, 0), s["interval_minutes"] or 540, now)
        waiting = [t for t in targets if t["ready"] and t["id"] in set(allowed) - fired]
        take = min(PER_TICK, due - len(fired & set(allowed)), len(waiting))
        if take <= 0:
            continue
        chosen = random.sample(waiting, take)
        # Önce işaretlenir: okuma başarısız olsa da aynı cihaz bugün yeniden denenmez.
        conn.execute("UPDATE user_schedules SET fired_device_ids = fired_device_ids || %s::int[], last_run_at = now() WHERE id = %s",
                     ([t["id"] for t in chosen], s["id"]))
        results = hwphys.scan(conn, chosen, int(time.time()))
        _record(conn, s, sum(1 for changes in results.values() if changes), len(allowed))
