#!/bin/sh
# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Kontrollü kapatma yürütücüsü (Sistem ▸ Kapat): backend'in /run/ankamon/shutdown-req'e yazdığı isteği alır; oturumları,
# görevleri, yedekleri, servisleri, veritabanını sırayla kapatır, en sonda host'a güç kapatma isteği yazar (bkz.
# worker/ankamon/shutdown). Root çalışır: servisleri supervisorctl ile durdurur, /data/hostctl'e yazar.
set -eu

. /opt/ankamon/services/wait-db.sh

export PG_HOST=127.0.0.1 PG_PORT=5432 PG_DB=ankamon PG_USER=ankamon PG_PASSWORD="$POSTGRES_PASSWORD"
export PYTHONUNBUFFERED=1

cd /opt/ankamon/worker
exec python3 -m ankamon.shutdown
