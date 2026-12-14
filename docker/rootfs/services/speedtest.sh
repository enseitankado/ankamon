#!/bin/sh
# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Hız testi yürütücüsü (Ağlar ▸ Hız testi — bkz. worker/ankamon/speedtest.py, backend SpeedTestApi): PHP «Testi başlat»ta
# /tmp/ankamon-speedtest.req bırakır, bu servis görünce ölçümü yapar. Root çalışır: hız testiyle paralel ağ etkinliği
# ölçümü ham paket yakalar (AF_PACKET; Docker'ın varsayılan NET_RAW yetkisi yeterli). Boşta yarım saniyede bir dosyaya bakar.
set -eu

. /opt/ankamon/services/wait-db.sh

export PG_HOST=127.0.0.1 PG_PORT=5432 PG_DB=ankamon PG_USER=ankamon PG_PASSWORD="$POSTGRES_PASSWORD"
export PYTHONUNBUFFERED=1

cd /opt/ankamon/worker
exec python3 -m ankamon.speedtest --serve
