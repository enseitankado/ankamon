# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemci devralma ▸ log hedefi (Linux): log iletimi önceki Ankamon'a gidiyorsa hedef bu Ankamon olur; kapsam, port ve protokol aynı
# kalır (actions/syslog-target'ın yazdığı dosya). Hedefin gerçekten bir Ankamon olduğuna worker bakar (executor/client_takeover.py):
# başka bir log sunucusuna giden ayara dokunulmaz. ANKAMON_ESKI_HEDEF: beklenen eski hedef.
set -u
CONF=/etc/rsyslog.d/90-tiha-remote.conf
grep -qF "target=\"$ANKAMON_ESKI_HEDEF\"" "$CONF" || { echo "Log hedefi bu arada değişmiş; dokunulmadı." >&2; exit 1; }
yeni=$ANKAMON_IP
for a in ${ANKAMON_NAMES:-}; do
    case $a in *.local) [ "$(getent ahostsv4 "$a" 2>/dev/null | awk 'NR == 1 { print $1 }')" = "$ANKAMON_IP" ] && yeni=$a ;; esac
done
[ -n "$yeni" ] || { echo "Ankamon'un adresi bilinmiyor." >&2; exit 1; }
yedek=$(mktemp) && cp -p "$CONF" "$yedek" || exit 1
awk -v e="target=\"$ANKAMON_ESKI_HEDEF\"" -v y="target=\"$yeni\"" '{ i = index($0, e); if (i) $0 = substr($0, 1, i - 1) y substr($0, i + length(e)); print }' "$yedek" > "$CONF"
if command -v rsyslogd >/dev/null 2>&1 && ! rsyslogd -N1 >/dev/null 2>&1; then
    cp -p "$yedek" "$CONF"; rm -f "$yedek"
    echo "Yeni log ayarı doğrulanamadı; eskisi geri kondu." >&2
    exit 1
fi
rm -f "$yedek"
systemctl restart rsyslog 2>/dev/null || service rsyslog restart >/dev/null 2>&1 || rc-service rsyslog restart >/dev/null 2>&1 || true
echo "HEDEF=$yeni"
exit 0
