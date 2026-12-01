#!/bin/sh
# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Antivirüs taramaları (Sağlık ▸ Antivirüs; bkz. worker/ankamon/antivirus): tarama kuyruğu, imza güncelleme
# (freshclam), istendiğinde açılan merkezi motor (clamd) ve cihazlardaki taramaların izlenmesi.
set -eu

. /opt/ankamon/services/wait-db.sh

export PG_HOST=127.0.0.1 PG_PORT=5432 PG_DB=ankamon PG_USER=ankamon PG_PASSWORD="$POSTGRES_PASSWORD"
export PYTHONUNBUFFERED=1

cd /opt/ankamon/worker
exec nice -n 10 python3 -m ankamon.antivirus
