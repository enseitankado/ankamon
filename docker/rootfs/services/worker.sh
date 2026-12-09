#!/bin/sh
# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Arka plan işçisi: cihaz kaydı, erişilebilirlik yoklaması, Telegraf hedefleri ve arka plan görevleri (Ansible).
set -eu

. /opt/ankamon/services/wait-db.sh

export PG_HOST=127.0.0.1 PG_PORT=5432 PG_DB=ankamon PG_USER=ankamon PG_PASSWORD="$POSTGRES_PASSWORD"
export TELEGRAF_TARGETS=/data/telegraf/targets.conf
export ACTIONS_DIR=/opt/ankamon/app/actions
export PYTHONUNBUFFERED=1
# Ansible ayarı /etc/ansible/ansible.cfg'de (ssh süzgeçten geçer; bkz. executor/ansible_gate.py). Burada ANSIBLE_*
# verilmez: ortam değişkeni ayar dosyasını ezer.

cd /opt/ankamon/worker
exec python3 -m ankamon
