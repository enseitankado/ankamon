# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

set -u
umask 077

# Kullanıcı hesabını kilitler: hiçbir yoldan (parola, PIN, USB anahtarı, QR kod, otomatik oturum, SSH) oturum açılamaz.
#
# Yöntem (Pardus ETAP 23'te sınandı, 2026-12-03): hesabın son kullanma tarihi geçmişe çekilir (shadow 8. alan = 1, yani
# 1970-01-02) ve parola kilitlenir (usermod -L: özetin başına "!"). ETAP'ta bütün giriş yolları PAM "account" aşamasından
# (common-account → pam_unix) geçer: parola pam_unix ile, PIN pam_otp.py ile, USB ve QR pam_etap.py (/run/etap/user) ile
# doğrulansa da lightdm ardından hesap aşamasını çalıştırır, süresi dolmuş hesabı reddeder. Parola kilidi tek başına
# yetmez: USB girişi (eta-usb-login update_passwd → usermod -p) parola özetini yeniden yazar, "!" silinir; son kullanma
# tarihine dokunmaz. Samba hesabı varsa o da devre dışı bırakılır (smbpasswd -d).
#
# Kilit kaydı /var/lib/ankamon/kilitli-hesaplar/<kullanıcı>: kilit tarihi ve kilitten ÖNCEKİ durum (son kullanma tarihi,
# parola zaten kilitli miydi, Samba hesabı). Kilidi açan işlem (actions/user-unlock) önceki durumu bu kayıttan geri
# getirir; Kilitli hesaplar penceresi (actions/user-lock-list) kaydı okur.
#
# Korunan hesaplar kilitlenmez: root, etapadmin, Ankamon'un bu cihaza bağlandığı hesap ve UID 1000'in altı (API de
# reddeder — bkz. JobsApi::UNLOCKABLE_USERS).
ADLAR=$(printf '%s' "${KULLANICILAR:-}" | tr ',' ' ')
KAPAT=0
[ "${OTURUM:-koru}" = "kapat" ] && KAPAT=1
[ -n "$(printf '%s' "$ADLAR" | tr -d ' ')" ] || { echo "Kilitlenecek kullanıcı verilmedi." >&2; exit 2; }
KAYIT=/var/lib/ankamon/kilitli-hesaplar
YONETIM=$(id -un)

acik_oturum() {
    loginctl list-users --no-legend 2>/dev/null | awk '{print $2}' | grep -qx "$1"
}

# Açık oturumu kapatır: kullanıcının bütün oturumları (loginctl), ardından kalan süreçleri.
oturumu_kapat() {
    if acik_oturum "$1"; then
        loginctl terminate-user "$1" 2>/dev/null || true
        echo "  $1: açık oturumu kapatıldı"
    fi
    for i in 1 2 3 4 5 6 7 8; do
        pgrep -u "$2" >/dev/null 2>&1 || return 0
        [ "$i" -ge 4 ] && pkill -KILL -u "$2" 2>/dev/null
        sleep 1
    done
    pgrep -u "$2" >/dev/null 2>&1 && echo "  $1: bazı süreçleri sonlandırılamadı"
    return 0
}

kilitlenen=0
atlanan=0
hata=0
for U in $ADLAR; do
    case "$U" in
        [a-z_]*) ;;
        *) echo "✗ $U: geçersiz kullanıcı adı"; hata=$((hata + 1)); continue ;;
    esac
    case "$U" in
        root|etapadmin|"$YONETIM"|"${SUDO_USER:-root}")
            echo "✗ $U: korunan hesap (cihaz yönetimi için), kilitlenmez"; hata=$((hata + 1)); continue ;;
    esac
    if ! uid=$(id -u -- "$U" 2>/dev/null); then
        echo "– $U: bu cihazda yok, atlandı"
        atlanan=$((atlanan + 1))
        continue
    fi
    if [ "$uid" -lt 1000 ] || [ "$uid" -ge 60000 ]; then
        echo "✗ $U: sistem hesabı (UID $uid), kilitlenmez"
        hata=$((hata + 1))
        continue
    fi
    golge=$(getent shadow "$U")
    if ! grep -q "^$U:" /etc/passwd || [ -z "$golge" ]; then
        echo "✗ $U: yerel hesap değil (/etc/passwd ya da /etc/shadow'da yok), kilitlenmez"
        hata=$((hata + 1))
        continue
    fi
    # Aynı adla yeniden açılmış hesabın eski (silinmiş hesaptan kalan) kaydı geçersizdir.
    [ -f "$KAYIT/$U" ] && [ "$(sed -n 's/^uid=//p' "$KAYIT/$U" | head -1)" != "$uid" ] && rm -f "$KAYIT/$U"
    if [ -f "$KAYIT/$U" ]; then
        echo "= $U: zaten kilitli ($(sed -n 's/^tarih=//p' "$KAYIT/$U" | head -1) tarihinden beri)"
        [ "$KAPAT" = 1 ] && oturumu_kapat "$U" "$uid"
        kilitlenen=$((kilitlenen + 1))
        continue
    fi

    # Önceki durum: son kullanma (shadow 8. alan, gün; boş = yok), parola kilidi ("!" öneki), Samba hesabı.
    onceki_son=$(printf '%s' "$golge" | cut -d: -f8)
    onceki_kilit=0
    case "$(printf '%s' "$golge" | cut -d: -f2)" in '!'*) onceki_kilit=1 ;; esac
    samba=yok
    if command -v pdbedit >/dev/null 2>&1 && pdbedit -u "$U" >/dev/null 2>&1; then
        samba=etkin
        pdbedit -v -u "$U" 2>/dev/null | sed -n 's/^Account Flags:[[:space:]]*\[\(.*\)\].*/\1/p' | grep -q D && samba=kapali
    fi

    # Kayıt kilitten ÖNCE ve atomik yazılır: kilit yarıda kalsa (elektrik kesintisi) da önceki durum kaybolmaz.
    # Üst dizin (/var/lib/ankamon, başka işlemler de kullanır) olağan izinle; kayıt dizini yalnız root'a açık.
    (umask 022; mkdir -p "$KAYIT") && chmod 700 "$KAYIT"
    if ! printf 'tarih=%s\nuid=%s\nson_kullanma=%s\nparola_kilitli=%s\nsamba=%s\n' \
            "$(date -Iseconds)" "$uid" "$onceki_son" "$onceki_kilit" "$samba" > "$KAYIT/.$U.yeni" \
        || ! sync "$KAYIT/.$U.yeni" || ! mv -f "$KAYIT/.$U.yeni" "$KAYIT/$U"; then
        rm -f "$KAYIT/.$U.yeni"
        echo "✗ $U: kilit kaydı yazılamadı ($KAYIT), kilitlenmedi"
        hata=$((hata + 1))
        continue
    fi
    sync "$KAYIT"

    out=$(usermod -L -e 1 -- "$U" 2>&1)
    if [ "$(getent shadow "$U" | cut -d: -f8)" != 1 ]; then
        echo "✗ $U: kilitlenemedi — ${out:-son kullanma tarihi yazılamadı}"
        chage -E "${onceki_son:--1}" -- "$U" 2>/dev/null
        [ "$onceki_kilit" = 0 ] && usermod -U -- "$U" >/dev/null 2>&1
        rm -f "$KAYIT/$U"
        hata=$((hata + 1))
        continue
    fi
    [ "$samba" = etkin ] && smbpasswd -d "$U" >/dev/null 2>&1
    logger -t ankamon-hesap-kilidi "$U hesabı kilitlendi (Ankamon)" 2>/dev/null
    echo "✓ $U kilitlendi (parola, PIN, USB ve QR ile oturum açamaz)"
    if [ "$KAPAT" = 1 ]; then
        oturumu_kapat "$U" "$uid"
    elif acik_oturum "$U"; then
        echo "  $U: açık oturumu sürüyor (kapatılmadı); oturum kapanınca yeniden açamaz"
    fi
    kilitlenen=$((kilitlenen + 1))
done

echo
echo "Özet: $kilitlenen kilitli, $atlanan bu cihazda yoktu, $hata kilitlenemedi."
[ "$hata" -eq 0 ]
