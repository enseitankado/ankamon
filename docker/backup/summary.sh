#!/bin/sh
# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Yedek dosyalarının özeti → /run/ankamon/backups.json. Yedek dizini bilerek root'a özel (700 —
# dökümlerde parola özetleri var) olduğundan PHP (nobody) dizini okuyamaz; içerik yerine yalnız
# ad/boyut/zaman listesi herkesin okuyabileceği bir dosyaya yazılır (bkz. backend DashboardApi::backups,
# BackupStatsApi). Çağıranlar: backup.sh (her tur) ve storage-ops.sh (yedek sildikten sonra).
set -u

DIR="${BACKUP_DIR:-/data/backups}"
SUMMARY=/run/ankamon/backups.json

{
    printf '{"updated":%s,"dir":"%s","files":[' "$(date +%s)" "$DIR"
    sep=""
    for f in "$DIR"/*.dump "$DIR"/*.tar.gz; do
        [ -f "$f" ] || continue
        set -- $(stat -c '%s %Y' "$f")
        printf '%s{"name":"%s","bytes":%s,"mtime":%s}' "$sep" "$(basename "$f")" "$1" "$2"
        sep=","
    done
    # Yedek noktaları ve silinemeyecek dosyalar (bkz. yedek_noktasi.py ozet)
    noktalar=$(python3 "$(dirname "$0")/yedek_noktasi.py" ozet "$DIR") || noktalar='"noktalar":[],"korunan":[]'
    # Dökümlerin dışındakiler: ev dizini yedekleri, geri dönmek için açılanlar, tanınmayanlar (yedek_noktasi.py diger)
    diger=$(python3 "$(dirname "$0")/yedek_noktasi.py" diger "$DIR") || diger='"diger":[]'
    printf '],%s,%s}\n' "$noktalar" "$diger"
} > "$SUMMARY.tmp" && chmod 644 "$SUMMARY.tmp" && mv "$SUMMARY.tmp" "$SUMMARY"
