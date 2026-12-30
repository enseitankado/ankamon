# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Ağ envanteri ▸ "Son log" sütunu: cihazın (IP'sinden) son log gönderme zamanı → net_devices.last_log_at.

Her turda (TICK_SECONDS) son birkaç dakikanın logları kaynak IP'ye göre toplanır ve aynı IP'deki cihaz(lar)a yazılır;
worker başladıktan sonraki ilk turda geriye doğru BACKFILL kadar bakılır (sıkıştırılmış eski bölümler pahalı — ötesi
tutulmaz). Arayüz sorgusu böylece logs tablosuna dokunmaz (bkz. backend NetworkApi::devices). Cihaza bağlı cihazda
API ayrıca devices.last_log_at'e de bakar (cihaz logu bilgisayar adıyla eşleşir, IP değişse de).
"""

import logging

log = logging.getLogger(__name__)

BACKFILL = "7 days"
WINDOW = "5 minutes"
_backfilled = False

# Satırlar kimlik sırasıyla kilitlenir: netscan'in ağ etkinliği/akış yazarlarıyla kilitlenmesin (bkz. netscan/store.py lock_in_order).
UPDATE = """
    WITH x AS MATERIALIZED (
        SELECT from_ip, max(received_at) AS at FROM logs
        WHERE received_at > now() - %s::interval AND from_ip ~ '^[0-9]{1,3}(\\.[0-9]{1,3}){3}$'
        GROUP BY from_ip
    ), kilit AS MATERIALIZED (
        SELECT d.id, x.at FROM net_devices d JOIN x ON d.ip = x.from_ip::inet
        WHERE d.last_log_at IS NULL OR d.last_log_at < x.at
        ORDER BY d.id FOR NO KEY UPDATE OF d
    )
    UPDATE net_devices d SET last_log_at = kilit.at FROM kilit WHERE d.id = kilit.id
"""


def run(conn) -> None:
    global _backfilled
    window = WINDOW if _backfilled else BACKFILL
    n = conn.execute(UPDATE, (window,)).rowcount
    _backfilled = True
    if n:
        log.debug("son log zamanı güncellendi: %d cihaz", n)
