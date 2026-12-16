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

"""Cihaz İLK KEZ yönetilebilir olduğunda donanımını okur (kullanıcı isteği 2026-12-15): executor/hwphys — «Donanım
değişikliklerini tara» hazır işleminin betiği (Linux + Windows). Sonraki okumalar günlük taramadadır (tasks/hardware_spread).
Okunamayan cihaz RETRY_SECONDS sonra yeniden denenir.
"""

from __future__ import annotations

import logging
import time

from .. import ssh_trust
from ..executor import hwphys

log = logging.getLogger(__name__)

RETRY_SECONDS = 1800
BATCH = 20   # bir turda en çok bu kadar cihaz (ilk kurulumda yüzlerce cihaz tek turu uzatmasın)


def run(conn) -> None:
    now = int(time.time())
    devices = conn.execute(
        f"""SELECT b.id, host(b.ip) AS ip FROM devices b
           WHERE b.ssh_ok AND b.ip IS NOT NULL AND {ssh_trust.approved_sql("b")}
             AND b.facts->>'phys_at' IS NULL
             AND COALESCE((b.facts->>'phys_failed_at')::bigint, 0) < %s
           ORDER BY b.id LIMIT {BATCH}""", (now - RETRY_SECONDS,)).fetchall()
    if not devices:
        return
    results = hwphys.scan(conn, [dict(d) for d in devices], now)
    for device_id, changes in results.items():
        if changes is None:
            conn.execute("UPDATE devices SET facts = facts || jsonb_build_object('phys_failed_at', %s::bigint) WHERE id = %s",
                         (now, device_id))
        else:
            log.info("cihaz #%s donanımı ilk kez okundu", device_id)
