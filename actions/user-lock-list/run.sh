# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

set -u

# Kilitlenebilir hesaplar ve kilit durumları — sağ menü Kullanıcı/oturum ▸ Hesabı kilitle… ve Kilitli hesaplar…
# pencereleri okur (bkz. frontend ui/devices/AccountLock.js). Satır biçimi (sekmeyle ayrılmış, makine okur):
#   @hesap  <ad>  <tam ad>  <durum>  <tarih>  <oturum>
#   durum: acik | kilitli (Ankamon kilitledi; tarih = kilit zamanı, ISO 8601) | dis (Ankamon dışında: son kullanma
#          tarihi geçmiş; tarih = YYYY-MM-DD)
#   oturum: 1 = açık oturumu var
# Kilitliler en sonda: çıktı kısaltılırsa (görev çıktısı sondan saklanır) önce açık hesaplar düşer.
# Korunan hesaplar (root, etapadmin, Ankamon'un bağlandığı hesap, UID 1000'in altı) listelenmez — bkz. actions/user-lock.
KAYIT=/var/lib/ankamon/kilitli-hesaplar
YONETIM=$(id -un)
BUGUN=$(( $(date +%s) / 86400 ))
OTURUMLAR=" $(loginctl list-users --no-legend 2>/dev/null | awk '{printf "%s ", $2}') "
SEKME=$(printf '\t')

satirlar() {
    getent passwd | while IFS=: read -r ad _ uid _ gecos _ kabuk; do
        [ "$uid" -ge 1000 ] 2>/dev/null && [ "$uid" -lt 60000 ] || continue
        case "$ad" in root|etapadmin|"$YONETIM"|"${SUDO_USER:-root}") continue ;; esac
        grep -q "^$ad:" /etc/passwd || continue
        durum=acik
        tarih=""
        if [ -f "$KAYIT/$ad" ] && [ "$(sed -n 's/^uid=//p' "$KAYIT/$ad" | head -1)" = "$uid" ]; then
            durum=kilitli
            tarih=$(sed -n 's/^tarih=//p' "$KAYIT/$ad" | head -1)
        else
            son=$(getent shadow "$ad" | cut -d: -f8)
            if [ -n "$son" ] && [ "$son" -le "$BUGUN" ] 2>/dev/null; then
                durum=dis
                tarih=$(date -u -d "@$((son * 86400))" +%F 2>/dev/null)
            fi
        fi
        case "$kabuk" in */nologin|*/false) [ "$durum" = kilitli ] || continue ;; esac
        oturum=0
        case "$OTURUMLAR" in *" $ad "*) oturum=1 ;; esac
        sira=0
        [ "$durum" = acik ] || sira=1
        printf '%s\t@hesap\t%s\t%s\t%s\t%s\t%s\n' "$sira" "$ad" "${gecos%%,*}" "$durum" "$tarih" "$oturum"
    done
}

# Son satır "@son <hesap sayısı>": ön yüz çıktının eksiksiz geldiğini bununla anlar.
liste=$(satirlar | sort -t "$SEKME" -k1,1n -k3,3 | cut -f2-)
[ -n "$liste" ] && printf '%s\n' "$liste"
echo "@son $(printf '%s' "$liste" | grep -c '^@hesap')"
