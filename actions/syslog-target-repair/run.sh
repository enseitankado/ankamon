# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Eski TiHA m06 (Merkezi log sunucusu, Kasım 2026 öncesi; TiHA 047185b'de düzeltildi) 90-tiha-remote.conf'a rsyslog
# 8.2302'nin (Pardus ETAP 23) tanımadığı iki parametre yazıyordu; tahta imajlarında bu dosya hâlâ eski haliyle duruyor:
#   action.resumeintervalmultiplier="2"  → yok (silinir)
#   UDP.RebindInterval="60" (UDP seçildiyse) → omfwd action() söz diziminde TCP ve UDP için RebindInterval
# rsyslog bunları yok sayıp çalışır ama her başlangıçta «parameter … not known» basar ve tam `rsyslogd -N1` hep hata verir
# (kullanıcı isteği 2026-12-07: Arge 2'deki yanlış «elektrik kesintisi» kaydının incelemesinde görüldü; 30 günde 58 cihaz).
set -eu

CONF=/etc/rsyslog.d/90-tiha-remote.conf
command -v rsyslogd >/dev/null 2>&1 || { echo "Cihazda rsyslog yok; onarılacak bir şey yok."; exit 0; }
[ -f "$CONF" ] || { echo "Merkezi log ayarı ($CONF) yok; onarılacak bir şey yok."; exit 0; }

BAD='action\.resumeintervalmultiplier="[^"]*"'
if ! grep -Eq "$BAD|UDP\.RebindInterval=" "$CONF"; then
    echo "Ayar zaten düzgün: rsyslog'un tanımadığı parametre yok."
    exit 0
fi

BACKUP=$(mktemp)
cp -p "$CONF" "$BACKUP"
# Yalnız o parametreyi taşıyan satır silinir; aynı satırda başka şey varsa (ör. kapanan parantez) yalnız parametre çıkar.
sed -i -E \
    -e "/^[[:space:]]*$BAD[[:space:]]*\$/d" \
    -e "s/[[:space:]]*$BAD//g" \
    -e 's/(^|[[:space:]])UDP\.RebindInterval=/\1RebindInterval=/g' \
    "$CONF"

# Dosya TEK başına doğrulanır (başka bir ayar dosyasındaki hata bu onarımı geri döndürmesin).
CHECK=$(mktemp)
printf 'include(file="%s")\n' "$CONF" > "$CHECK"
OK=1
rsyslogd -N1 -f "$CHECK" >/dev/null 2>&1 || OK=0
rm -f "$CHECK"
if [ "$OK" = 0 ]; then
    cp -p "$BACKUP" "$CONF"
    rm -f "$BACKUP"
    echo "Düzeltilmiş ayar doğrulanamadı; önceki duruma dönüldü." >&2
    exit 1
fi
rm -f "$BACKUP"

systemctl restart rsyslog
systemctl is-active --quiet rsyslog
if rsyslogd -N1 >/dev/null 2>&1; then
    echo "Onarıldı: rsyslog'un tanımadığı parametre kaldırıldı, yapılandırma doğrulaması temiz; rsyslog yeniden başlatıldı."
else
    echo "Onarıldı: 90-tiha-remote.conf temiz; rsyslog yeniden başlatıldı (başka bir ayar dosyası hâlâ doğrulama hatası veriyor: rsyslogd -N1)."
fi
