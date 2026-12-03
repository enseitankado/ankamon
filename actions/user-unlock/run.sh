# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

set -u

# Ankamon'un kilitlediği hesabın kilidini açar (bkz. actions/user-lock): kilit kaydındaki (/var/lib/ankamon/
# kilitli-hesaplar/<kullanıcı>) önceki durum geri getirilir:
#   - son kullanma tarihi kilitten önceki değerine (yoksa kaldırılır); kilitliyken başkası değiştirdiyse (alan artık 1
#     değilse) dokunulmaz,
#   - parola kilidi yalnız kilitten önce yoksa kaldırılır (usermod -U); kilitliyken USB girişi özeti yeniden yazdıysa
#     zaten "!" yoktur,
#   - Samba hesabı kilitle devre dışı bırakıldıysa yeniden etkinleşir.
# Kaydı olmayan hesaba (Ankamon kilitlemediyse) dokunulmaz: önceki durumu bilinmez.
ADLAR=$(printf '%s' "${KULLANICILAR:-}" | tr ',' ' ')
[ -n "$(printf '%s' "$ADLAR" | tr -d ' ')" ] || { echo "Kilidi açılacak kullanıcı verilmedi." >&2; exit 2; }
KAYIT=/var/lib/ankamon/kilitli-hesaplar
deger() { sed -n "s/^$1=//p" "$KAYIT/$U" | head -1; }

acilan=0
atlanan=0
hata=0
for U in $ADLAR; do
    case "$U" in
        [a-z_]*) ;;
        *) echo "✗ $U: geçersiz kullanıcı adı"; hata=$((hata + 1)); continue ;;
    esac
    if [ ! -f "$KAYIT/$U" ]; then
        echo "– $U: Ankamon'un kilitlediği bir hesap değil (kilit kaydı yok), dokunulmadı"
        atlanan=$((atlanan + 1))
        continue
    fi
    if ! id -u -- "$U" >/dev/null 2>&1; then
        rm -f "$KAYIT/$U"
        echo "– $U: hesap artık bu cihazda yok, kilit kaydı silindi"
        atlanan=$((atlanan + 1))
        continue
    fi
    if [ "$(deger uid)" != "$(id -u -- "$U")" ]; then
        rm -f "$KAYIT/$U"
        echo "– $U: kilitlenen hesap silinip aynı adla yeniden açılmış (UID farklı), eski kilit kaydı silindi; hesaba dokunulmadı"
        atlanan=$((atlanan + 1))
        continue
    fi
    son=$(deger son_kullanma)
    case "$son" in ''|-1|[0-9]*) ;; *) son="" ;; esac
    notlar=""
    if [ "$(getent shadow "$U" | cut -d: -f8)" = 1 ]; then
        if ! out=$(chage -E "${son:--1}" -- "$U" 2>&1); then
            echo "✗ $U: son kullanma tarihi geri getirilemedi — $out"
            hata=$((hata + 1))
            continue
        fi
    else
        notlar="$notlar; son kullanma tarihi kilitliyken değiştirilmiş, dokunulmadı"
    fi
    if [ "$(deger parola_kilitli)" = 0 ]; then
        case "$(getent shadow "$U" | cut -d: -f2)" in
            '!'*) usermod -U -- "$U" >/dev/null 2>&1 || notlar="$notlar; parola kilidi kaldırılamadı" ;;
        esac
    else
        notlar="$notlar; parolası kilitten önce de kilitliydi, öyle bırakıldı"
    fi
    [ "$(deger samba)" = etkin ] && command -v smbpasswd >/dev/null 2>&1 && smbpasswd -e "$U" >/dev/null 2>&1
    rm -f "$KAYIT/$U"
    sync "$KAYIT" 2>/dev/null
    logger -t ankamon-hesap-kilidi "$U hesabının kilidi açıldı (Ankamon)" 2>/dev/null
    echo "✓ $U kilidi açıldı${notlar:+ (${notlar#; })}"
    acilan=$((acilan + 1))
done

echo
echo "Özet: $acilan açıldı, $atlanan atlandı, $hata açılamadı."
[ "$hata" -eq 0 ]
