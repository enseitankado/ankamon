# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Log yönlendirmesi (Linux): Log sunucusunu ayarla (actions/syslog-target) ve TiHA'nın merkezi log adımının
# (m06) yazdığı /etc/rsyslog.d/90-tiha-remote.conf yalnız hedefi Ankamon'sa — adı, .local adı, o cihazdan görünen adresi ya da
# bu bağlantının geldiği adres — kaldırılır; başka bir log sunucusuna gönderen ayara dokunulmaz. Yeni yapılandırma rsyslogd -N1
# ile doğrulanmazsa dosya geri konur. Kuyruk dosyaları (tiha_remote*) gönderilmeyi bekleyen loglardır, silinir.
set -u
CONF=/etc/rsyslog.d/90-tiha-remote.conf
if [ ! -e "$CONF" ]; then
    echo "Cihazda Ankamon'a log gönderen ayar yok."
    ankamon_paket_kaldir rsyslog   # ayar yazılamadan kalmış kurulum (yalnız Ankamon kurduysa)
    exit 0
fi
hedef=$(sed -n 's/.*target="\([^"]*\)".*/\1/p' "$CONF" | head -n 1 | LC_ALL=C tr '[:upper:]' '[:lower:]')
ankamon=
gelen=${SSH_CONNECTION:-}
for a in ${ANKAMON_NAMES:-} ${ANKAMON_IP:-} ${gelen%% *}; do
    [ -n "$hedef" ] && [ "$hedef" = "$a" ] && ankamon=1
done
if [ -z "$ankamon" ]; then
    echo "Log yönlendirmesinin hedefi (${hedef:-okunamadı}) Ankamon değil; dokunulmadı."
    exit 0
fi
yedek=$(mktemp)
cp -p "$CONF" "$yedek"
rm -f "$CONF"
if command -v rsyslogd >/dev/null 2>&1 && ! rsyslogd -N1 >/dev/null 2>&1; then
    cp -p "$yedek" "$CONF"
    rm -f "$yedek"
    echo "Log ayarı kaldırılınca log servisinin yapılandırması doğrulanamadı; ayar geri kondu." >&2
    exit 1
fi
rm -f "$yedek"
systemctl restart rsyslog 2>/dev/null || service rsyslog restart >/dev/null 2>&1 || true
for d in /var/lib/rsyslog /var/spool/rsyslog; do
    rm -f "$d"/tiha_remote* 2>/dev/null
done
echo "Ankamon'a ($hedef) log gönderen ayar kaldırıldı; gönderilmeyi bekleyen loglar silindi."
# Log servisini Ankamon kurduysa (executor/pkg_track kaydı) o da kaldırılır; önceden varsa kayıtta yoktur, dokunulmaz.
ankamon_paket_kaldir rsyslog
# Kuyruk dizinini de log ayarı açmıştı: boşsa ve hiçbir paketin değilse silinir.
if command -v dpkg >/dev/null 2>&1 && ! dpkg -S /var/lib/rsyslog >/dev/null 2>&1; then rmdir /var/lib/rsyslog 2>/dev/null; fi
exit 0
