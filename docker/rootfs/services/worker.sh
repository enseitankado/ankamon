#!/bin/sh
# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Arka plan işçisi: cihaz kaydı, erişilebilirlik yoklaması, Telegraf hedefleri ve arka plan görevleri.
set -eu

. /opt/ankamon/services/wait-db.sh

export PG_HOST=127.0.0.1 PG_PORT=5432 PG_DB=ankamon PG_USER=ankamon PG_PASSWORD="$POSTGRES_PASSWORD"
export TELEGRAF_TARGETS=/data/telegraf/targets.conf
export ACTIONS_DIR=/opt/ankamon/app/actions
export PYTHONUNBUFFERED=1
# Worker artık Ansible kullanmıyor (executor/ssh_script_batch, 2026-12-09). Yine de biri çağırırsa parolayı sshpass ile
# versin: ansible-core 2.19+ varsayılanı ssh_askpass, ssh'i doğrudan çalıştırır ve SSH güveni süzgecini atlar.
export ANSIBLE_SSH_PASSWORD_MECHANISM=sshpass ANSIBLE_HOST_KEY_CHECKING=False ANSIBLE_RETRY_FILES_ENABLED=False \
    ANSIBLE_LOCAL_TEMP=/tmp/ansible

cd /opt/ankamon/worker
exec python3 -m ankamon
