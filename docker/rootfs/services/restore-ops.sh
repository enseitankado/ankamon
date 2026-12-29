#!/bin/sh
# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Sistem ▸ Yedekler'in root işleri (kullanıcı isteği 2026-12-29): yedeğe dönüş, başka yerdeki kopya, şifreli indirme ve açma.
# PHP (nobody) isteği /run/ankamon/restore-ops/<kimlik>.json'a yazar (backend Core\RestoreOps), yanıt .done olur. Her istek ayrı
# süreçtir: uzun süren kopya gönderimi ötekileri bekletmez. Döngü yalnız kabuktur; Python boşta bellek tutmaz.
set -u
umask 077

REQ=/run/ankamon/restore-ops
export PG_HOST=127.0.0.1 PG_PORT=5432 PG_DB=ankamon PG_USER=ankamon PG_PASSWORD="$POSTGRES_PASSWORD"
export PYTHONUNBUFFERED=1
cd /opt/ankamon/worker || exit 1
ops() { python3 -m ankamon.restorepoint "$@"; }

# Bu hizmet geri dönüş sürerken öldüyse veritabanı hazır bayrağı yoktur; beklemeden önce yarım iş geri alınır.
[ -f /data/restore/gunluk.json ] && ops recover-live
. /opt/ankamon/services/wait-db.sh
ops init   # dizinleri açar, önceki çalışmadan kalan istekleri siler

tick=0
son_nokta=""
while true; do
    for req in "$REQ"/*.json; do
        [ -f "$req" ] || continue
        mv "$req" "${req%.json}.is" || continue
        # Motor süreci ölürse (bellek yetmedi) çıkış kodu sıfırdan farklıdır: yarım iş hemen geri alınır.
        ( ops handle "${req%.json}.is" || ops recover-live ) &
    done
    # Yeni yedek noktası gelince hemen, yoksa 10 dakikada bir (hedef kapalıysa açılınca gönderilsin).
    nokta=$(ls /data/backups/nokta-*.json 2>/dev/null | tail -n 1)
    if [ "$nokta" != "$son_nokta" ] || [ $((tick % 600)) -eq 0 ]; then
        son_nokta=$nokta
        [ -f /run/ankamon/db-ready ] && ops turn &
    fi
    tick=$((tick + 1))
    sleep 1
done
