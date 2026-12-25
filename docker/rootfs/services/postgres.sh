#!/bin/sh
# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# PostgreSQL + TimescaleDB. İlk açılışta PGDATA'yı ilklendirir, sonra sunucuyu ön planda çalıştırır.
# Yalnız konteyner içine (127.0.0.1 + unix soketi) dinler; 5432 dışarı açılmaz.
set -eu

export PGDATA=/data/postgres
PWFILE=/run/ankamon/pg-pw

if [ ! -s "$PGDATA/PG_VERSION" ]; then
    echo "ankamon: PostgreSQL ilklendiriliyor…"
    printf '%s' "$POSTGRES_PASSWORD" > "$PWFILE"
    chown postgres "$PWFILE"
    su-exec postgres initdb --username=ankamon --pwfile="$PWFILE" \
        --data-checksums --encoding=UTF8 --locale=C
    rm -f "$PWFILE"
    {
        echo "local all all trust"
        echo "host all all 127.0.0.1/32 scram-sha-256"
        echo "host all all ::1/128 scram-sha-256"
    } > "$PGDATA/pg_hba.conf"
    chown postgres "$PGDATA/pg_hba.conf"
fi

# Güç kesintisi direnci: fsync/full_page_writes/synchronous_commit açık. Veri sayfası sağlama toplamları
# initdb'de etkinleştirildi. Yalnız yerel dinleme.
# recovery_init_sync_method=syncfs: ani kapanış sonrası kurtarmadan önceki "veri dizinini diske eşitle" adımı dosya
# dosya fsync yerine dosya sisteminde tek syncfs (aynı güvence, Linux). Dosya başına fsync yavaş diskte ~1,5 dk
# sürüyordu (2026-11-13) ve açılışı geciktiriyordu.
exec su-exec postgres postgres -D "$PGDATA" \
    -c listen_addresses=127.0.0.1 \
    -c max_connections=100 \
    -c fsync=on -c full_page_writes=on -c synchronous_commit=on \
    -c recovery_init_sync_method=syncfs \
    -c wal_compression=on -c max_wal_size=1GB -c checkpoint_timeout=5min \
    -c shared_preload_libraries=timescaledb \
    -c timescaledb.telemetry_level=off \
    -c log_line_prefix='%m [%p] app=%a ' \
    -c log_min_duration_statement=2000
