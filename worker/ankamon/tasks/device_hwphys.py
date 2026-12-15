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

"""Cihaz İLK KEZ yönetilebilir olduğunda takılı fiziksel disk (üretici kapasitesi) ve RAM (miktar, DDR türü, hız) bilgisini okur
(kullanıcı isteği 2026-12-15). Okuma işletim sistemine göre yapılır (executor/hwphys: Linux lsblk + dmidecode, Windows CIM);
sonuç devices.facts'te phys_* anahtarlarında kalır ve Varlıklar'ın Disk/RAM sütunlarını besler. Bir kez okunur — donanım değişince
Bilgi kartı yenilemesi bunu etkilemez. Okunamayan cihaz RETRY_SECONDS sonra yeniden denenir.
"""

from __future__ import annotations

import logging
import time

from .. import platforms, ssh_trust
from ..executor import ansible_gate, hwphys
from ..executor.jobs import _device_access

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
    families = platforms.families(conn, [d["id"] for d in devices])
    for family in sorted(set(families.values())):
        if family not in ("linux", "windows"):
            continue   # macOS / bilinmeyen: okuma betiği yok
        hosts = [dict(d) for d in devices if families[d["id"]] == family]
        user, password = ssh_trust.admin_access(conn, family) if family == "windows" else _device_access(conn)
        if not password:
            continue
        cmd, stdin = hwphys.command(family)
        results = ansible_gate.run(hosts, user, password, command=cmd, stdin=stdin, timeout=60, connect_timeout=8,
                                   forks=min(len(hosts), 10))
        for host in hosts:
            res = results.get(host["id"], {})
            facts = hwphys.parse(res.get("stdout") or "", family) if res.get("rc") == 0 else {}
            if facts:
                hwphys.store(conn, host["id"], facts, now)
                log.info("cihaz #%s fiziksel donanım okundu: %s", host["id"], facts)
            else:
                conn.execute("UPDATE devices SET facts = facts || jsonb_build_object('phys_failed_at', %s::bigint) WHERE id = %s",
                             (now, host["id"]))
