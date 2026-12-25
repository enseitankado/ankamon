# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

set -u

# Kullanıcı ayarlarını geri al (kullanıcı isteği 2026-12-03) — actions/user-settings-reset'in arşivini geri yükler.
#
# Arşivler: ~/.ankamon-geri-al/<tarih-saat>-<tür>/ (root:root 0700; ayrıntı: actions/user-settings-reset/run.sh).
# ARSIV boşsa en yeni, henüz geri yüklenmemiş arşiv seçilir. Geri yüklemeden önce o anki ayarlar (aynı kapsamla)
# yeni bir "<tarih-saat>-geri-alma-oncesi" arşivine taşınır: geri alma da geri alınabilir — ardından boş ARSIV ile
# yeniden çalıştırmak son geri almayı geri alır. Arşivdeki öğeler listelerine (tasinan.lst0, sistem.lst0) göre
# yerlerine taşınır; ev dizininde aynı adla öğe varsa üzerine yazılmaz, arşivde kalır. Geri yüklenen arşive
# "geri-yuklendi" işareti konur (özeti ve listeleri geçmiş olarak kalır). Açık oturum kuralı sıfırlamayla aynı.
LC_ALL=C.UTF-8
export LC_ALL
umask 077

[ "$(id -u)" = 0 ] || { echo "Bu işlem cihazda cihaz yönetici yetkisiyle çalışmalı." >&2; exit 2; }

# ---------------------------------------------------------------------------------------------------------------
# ORTAK BÖLÜM — actions/user-settings-reset/run.sh ile AYNI tutulur (hazır işlem betikleri tek gövde gönderilir,
# ortak dosya içe aktarılamaz).
# ---------------------------------------------------------------------------------------------------------------
GERI_AL_DIZINI=.ankamon-geri-al
# Hiçbir koşulda ayarı sıfırlanmayan/geri yüklenmeyen hesaplar (bkz. backend JobsApi::UNDELETABLE_USERS).
KORUNAN_HESAPLAR="root etapadmin ${SUDO_USER:-}"
# Hiçbir kapsamda taşınmayan yollar (ev dizinine göre): ayar değil, veri ya da program.
AYAR_DISI_HEP=".ankamon-geri-al .local/share/Trash .ssh .gnupg .local/share/flatpak .wine .local/bin .local/lib"
# "tarayici-koru" kapsamında ayrıca korunanlar: tarayıcı/e-posta profilleri (yer imleri, geçmiş, kayıtlı parolalar),
# kişisel sertifika deposu (.pki) ve parola anahtarlığı (Chrome kayıtlı parolalarının anahtarı orada).
AYAR_DISI_TARAYICI=".mozilla .thunderbird .pki .local/share/keyrings
 .config/google-chrome .config/google-chrome-beta .config/google-chrome-unstable .config/chromium
 .config/BraveSoftware .config/microsoft-edge .config/microsoft-edge-beta .config/opera .config/vivaldi
 .config/yandex-browser .cache/mozilla .cache/google-chrome .cache/chromium .cache/BraveSoftware
 .cache/microsoft-edge .cache/opera .cache/vivaldi .cache/yandex-browser
 .var/app/org.mozilla.firefox .var/app/com.google.Chrome .var/app/org.chromium.Chromium .var/app/com.brave.Browser
 .var/app/com.microsoft.Edge .var/app/org.mozilla.Thunderbird"

kapsam_ayarla() {   # $1: tumu | tarayici-koru → AYAR_DISI
    case "$1" in
        tumu) AYAR_DISI=$AYAR_DISI_HEP ;;
        tarayici-koru) AYAR_DISI="$AYAR_DISI_HEP $AYAR_DISI_TARAYICI" ;;
        *) return 1 ;;
    esac
}

kapsam_metni() {
    case "$1" in
        tumu) echo "her şey (tarayıcı profilleri ve kayıtlı parolalar dahil)" ;;
        tarayici-koru) echo "tarayıcı/e-posta profilleri ve kayıtlı parolalar korunarak" ;;
    esac
}

ayar_disi_mi() {        # yol (ya da bir üst dizini) hiç taşınmayanlardan mı
    local k
    for k in $AYAR_DISI; do
        case "$1" in "$k"|"$k"/*) return 0 ;; esac
    done
    return 1
}

altinda_ayar_disi_var() {   # yolun altında taşınmayan bir yol var mı (varsa dizin bütün taşınmaz, içine inilir)
    local k
    for k in $AYAR_DISI; do
        case "$k" in "$1"/*) return 0 ;; esac
    done
    return 1
}

# Taşınacak (ayar) öğelerin ev dizinine göre yolları, NUL ayrılmış. $1: göreli dizin ("" = ev kökü: yalnız gizli öğeler).
ayar_yollari() {
    local rel=$1 ad r
    find "$EV${rel:+/$rel}" -mindepth 1 -maxdepth 1 -printf '%f\0' 2>/dev/null | sort -z |
    while IFS= read -r -d '' ad; do
        [ -n "$rel" ] || case "$ad" in .*) ;; *) continue ;; esac
        r=${rel:+$rel/}$ad
        ayar_disi_mi "$r" && continue
        if altinda_ayar_disi_var "$r" && [ -d "$EV/$r" ] && [ ! -L "$EV/$r" ]; then
            ayar_yollari "$r"
            continue
        fi
        printf '%s\0' "$r"
    done
}

sistem_yollari() {      # kullanıcıya özgü sistem dosyaları (AccountsService, LightDM oturum önbelleği)
    printf '%s\n' "/var/lib/AccountsService/users/$U" "/var/lib/AccountsService/icons/$U" "/var/cache/lightdm/dmrc/$U.dmrc"
}

# Hesabı denetler; uygunsa HUID, HGID, EV atanır. Dönüş: 0 uygun, 1 hata (✗ yazıldı), 2 atlandı (– yazıldı).
hesap_denetle() {
    local u=$1 satir
    case "$u" in
        [a-z_]*) ;;
        *) echo "✗ $u: geçersiz kullanıcı adı"; return 1 ;;
    esac
    case " $KORUNAN_HESAPLAR " in
        *" $u "*) echo "✗ $u: korunan hesap (cihaz yönetimi), dokunulmaz"; return 1 ;;
    esac
    satir=$(awk -F: -v u="$u" '$1 == u {print; exit}' /etc/passwd)
    if [ -z "$satir" ]; then
        if id -u -- "$u" >/dev/null 2>&1; then
            echo "✗ $u: yerel hesap değil (/etc/passwd'de yok), dokunulmaz"
            return 1
        fi
        echo "– $u: bu cihazda yok, atlandı"
        return 2
    fi
    HUID=$(printf '%s' "$satir" | cut -d: -f3)
    HGID=$(printf '%s' "$satir" | cut -d: -f4)
    EV=$(printf '%s' "$satir" | cut -d: -f6)
    if [ "$HUID" -lt 1000 ] || [ "$HUID" -ge 60000 ]; then
        echo "✗ $u: sistem hesabı (UID $HUID), dokunulmaz"
        return 1
    fi
    # Ev dizini yalnız kullanıcıya özgü, en az iki düzey derin, gerçek (bağlantı olmayan) ve kullanıcıya ait bir dizinse.
    case "$EV" in
        /*/*) ;;
        *) echo "✗ $u: ev dizini ($EV) kullanıcıya özgü değil, dokunulmaz"; return 1 ;;
    esac
    case "$EV" in
        *//*|*/./*|*/../*|*/.|*/..|/bin*|/boot*|/dev*|/etc*|/lib*|/opt|/proc*|/root*|/run*|/sbin*|/srv|/sys*|/usr*|/var|/var/lib|/var/lib/*)
            echo "✗ $u: ev dizini ($EV) kullanıcıya özgü değil, dokunulmaz"; return 1 ;;
    esac
    if [ "$(awk -F: -v h="$EV" '$6 == h' /etc/passwd | wc -l)" -gt 1 ]; then
        echo "✗ $u: ev dizini ($EV) başka bir hesapla ortak, dokunulmaz"
        return 1
    fi
    if [ ! -e "$EV" ]; then
        echo "– $u: ev dizini ($EV) yok, atlandı"
        return 2
    fi
    if [ -L "$EV" ] || [ ! -d "$EV" ] || [ "$(stat -c %u -- "$EV")" != "$HUID" ]; then
        echo "✗ $u: ev dizini ($EV) gerçek bir dizin değil ya da sahibi kullanıcı değil, dokunulmaz"
        return 1
    fi
    return 0
}

# Oturum/süreç durumu. Dönüş: 0 kapalı (süreç yok), 1 açık oturum, 2 oturum yok ama süreçleri çalışıyor.
oturum_durumu() {
    local _
    if [ -n "$(loginctl show-user "$HUID" -p Sessions --value 2>/dev/null)" ]; then
        return 1
    fi
    # Oturum yeni kapandıysa kullanıcı yöneticisi (systemd --user) birkaç saniye içinde kendiliğinden kapanır.
    for _ in $(seq 1 15); do
        pgrep -u "$HUID" >/dev/null 2>&1 || return 0
        sleep 1
    done
    return 2
}

oturumu_kapat() {       # 0: kullanıcının hiçbir süreci kalmadı
    local _
    loginctl terminate-user "$HUID" >/dev/null 2>&1 || true
    for _ in $(seq 1 10); do
        pgrep -u "$HUID" >/dev/null 2>&1 || return 0
        sleep 1
    done
    for _ in 1 2 3 4 5; do
        pgrep -u "$HUID" >/dev/null 2>&1 || return 0
        pkill -KILL -u "$HUID" 2>/dev/null || true
        sleep 1
    done
    ! pgrep -u "$HUID" >/dev/null 2>&1
}

# Açık oturum kuralı (OTURUM=atla|kapat). Dönüş: 0 devam, 1 hata, 2 atlandı. ACIK sayacını artırır.
oturum_kurali() {
    local d
    oturum_durumu
    d=$?
    [ "$d" -eq 0 ] && return 0
    if [ "${OTURUM:-atla}" != kapat ]; then
        if [ "$d" -eq 1 ]; then
            echo "– $U: oturumu açık, atlandı — önce oturumu kapatın ya da «Açık oturumu kapatıp…» seçeneğiyle çalıştırın"
        else
            echo "– $U: oturumu kapalı ama programları çalışıyor, atlandı — «Açık oturumu kapatıp…» seçeneğiyle çalıştırın"
        fi
        ACIK=$((ACIK + 1))
        return 2
    fi
    if ! oturumu_kapat; then
        echo "✗ $U: oturumu/programları kapatılamadı, dokunulmadı"
        return 1
    fi
    echo "  $U: açık oturumu kapatıldı"
    return 0
}

# Geri alma arşivlerinin kökü: KOK. Yoksa açılır (root:root 0700). Varsa root'a ait gerçek bir dizin olmalı — kullanıcı
# root sahipli dizin oluşturamaz, yani arşivin içeriği kullanıcı elinden çıkmamıştır.
arsiv_koku_hazirla() {
    KOK=$EV/$GERI_AL_DIZINI
    if [ -L "$KOK" ] || { [ -e "$KOK" ] && [ ! -d "$KOK" ]; }; then
        return 1
    fi
    if [ -d "$KOK" ]; then
        [ "$(stat -c %u -- "$KOK")" = 0 ] || return 1
    else
        mkdir -m 0700 -- "$KOK" || return 1
    fi
    chown root:root -- "$KOK" && chmod 0700 -- "$KOK"
}

yeni_arsiv() {          # $1: tür eki (sifirlama | geri-alma-oncesi) → ARS
    local ad n=1
    ad=$(date +%Y%m%d-%H%M%S)-$1
    ARS=$KOK/$ad
    while [ -e "$ARS" ] || [ -L "$ARS" ]; do
        n=$((n + 1))
        ARS=$KOK/$ad-$n
    done
    mkdir -m 0700 -- "$ARS" "$ARS/ev" "$ARS/sistem" || return 1
    : > "$ARS/tasinan.lst0"
    : > "$ARS/sistem.lst0"
    : > "$ARS/eklenen.lst0"
}

# Ayar öğelerini ve sistem dosyalarını ARS'ye taşır (AYAR listesi önceden doldurulur). Bir taşıma başarısız olursa o
# ana kadar taşınanlar yerine geri konur ve 1 döner (yarım sıfırlama kalmaz). TASINAN: taşınan öğe sayısı.
ayarlari_tasi() {
    local r p evdev
    TASINAN=0
    evdev=$(stat -c %d -- "$EV")
    for r in "${AYAR[@]}"; do
        # Ayrı dosya sistemi (bağlama noktası) ad değiştirmeyle taşınamaz, kopyalanması da istenmez: dokunulmaz.
        if [ "$(stat -c %d -- "$EV/$r" 2>/dev/null)" != "$evdev" ]; then
            echo "  $U: ~/$r ayrı bir dosya sistemi (bağlama noktası), dokunulmadı"
            continue
        fi
        mkdir -p -- "$ARS/ev/$(dirname -- "$r")" &&
            mv -T -- "$EV/$r" "$ARS/ev/$r" 2>"$ARS/.hata" || {
            echo "  $U: ~/$r taşınamadı — $(tr '\n' ' ' < "$ARS/.hata")"
            rm -f -- "$ARS/.hata"
            arsivden_geri_tasi "$ARS" >/dev/null
            return 1
        }
        printf '%s\0' "$r" >> "$ARS/tasinan.lst0"
        TASINAN=$((TASINAN + 1))
    done
    rm -f -- "$ARS/.hata"
    while IFS= read -r p; do
        [ -e "$p" ] || [ -L "$p" ] || continue
        mkdir -p -- "$ARS/sistem$(dirname -- "$p")" && mv -T -- "$p" "$ARS/sistem$p" || {
            echo "  $U: $p taşınamadı"
            arsivden_geri_tasi "$ARS" >/dev/null
            return 1
        }
        printf '%s\0' "$p" >> "$ARS/sistem.lst0"
        TASINAN=$((TASINAN + 1))
        SISTEM_DEGISTI=1
    done < <(sistem_yollari)
    return 0
}

# Göreli üst dizin zincirini hazırlar: her parça gerçek dizin olmalı (bağlantı izlenmez); eksikse kullanıcı sahipliğinde açılır.
ust_hazirla() {
    local yol=$EV parca
    local -a parcalar
    [ "$1" = . ] && return 0
    IFS=/ read -r -a parcalar <<< "$1"
    for parca in "${parcalar[@]}"; do
        yol=$yol/$parca
        if [ -L "$yol" ]; then
            return 1
        elif [ ! -e "$yol" ]; then
            mkdir -m 0755 -- "$yol" && chown "$HUID:$HGID" -- "$yol" || return 1
        elif [ ! -d "$yol" ]; then
            return 1
        fi
    done
}

# Arşivdeki öğeleri ($1) listelerine göre yerlerine taşır. Ev dizininde aynı adla öğe varsa üzerine yazılmaz, arşivde
# kalır. GERI: geri konan, CAKISMA: arşivde kalan öğe sayısı.
arsivden_geri_tasi() {
    local a=$1 r p
    GERI=0
    CAKISMA=0
    while IFS= read -r -d '' r; do
        case "/$r/" in
            *"/../"*|*"/./"*|*"//"*) CAKISMA=$((CAKISMA + 1)); continue ;;
        esac
        case "$r" in
            "$GERI_AL_DIZINI"|"$GERI_AL_DIZINI"/*) continue ;;
        esac
        [ -e "$a/ev/$r" ] || [ -L "$a/ev/$r" ] || continue
        # Yerinde yalnız boş klasörlerden oluşan bir kap varsa (ör. arşivde bağlantı olarak duran ~/.local'ın yerine
        # konup içine inilerek boşaltılmış dizin) kaldırılır; içinde tek bir dosya/bağlantı varsa dokunulmaz.
        if [ -d "$EV/$r" ] && [ ! -L "$EV/$r" ] && [ -z "$(find "$EV/$r" -mindepth 1 ! -type d -print -quit 2>/dev/null)" ]; then
            find "$EV/$r" -depth -type d -empty -delete 2>/dev/null
        fi
        if [ -e "$EV/$r" ] || [ -L "$EV/$r" ] || ! ust_hazirla "$(dirname -- "$r")"; then
            echo "  $U: ~/$r yerinde aynı adla bir öğe var, arşivde bırakıldı"
            CAKISMA=$((CAKISMA + 1))
            continue
        fi
        if mv -T -- "$a/ev/$r" "$EV/$r"; then
            GERI=$((GERI + 1))
        else
            CAKISMA=$((CAKISMA + 1))
        fi
    done < "$a/tasinan.lst0"
    while IFS= read -r -d '' p; do
        # Yalnız bu kullanıcıya ait bilinen sistem dosyaları.
        sistem_yollari | grep -qxF -- "$p" || continue
        [ -e "$a/sistem$p" ] || [ -L "$a/sistem$p" ] || continue
        if [ -e "$p" ] || [ -L "$p" ]; then
            echo "  $U: $p yerinde bir dosya var, arşivde bırakıldı"
            CAKISMA=$((CAKISMA + 1))
            continue
        fi
        if [ -d "$(dirname -- "$p")" ] && mv -T -- "$a/sistem$p" "$p"; then
            GERI=$((GERI + 1))
            SISTEM_DEGISTI=1
        else
            CAKISMA=$((CAKISMA + 1))
        fi
    done < "$a/sistem.lst0"
}

boyut() {
    du -sh -- "$1" 2>/dev/null | cut -f1
}

liste_yaz() {           # NUL ayrılmış listeyi satır satır, girintili
    tr '\0' '\n' < "$1" | sed 's/^/  /'
}

# Arşivin okunur özeti ve makine dosyaları (kapsam, tur). $1: tür, $2: açıklama satırı.
arsiv_bilgisi_yaz() {
    printf '%s\n' "$KAPSAM" > "$ARS/kapsam"
    printf '%s\n' "$1" > "$ARS/tur"
    {
        echo "Ankamon — kullanıcı ayarları geri alma arşivi"
        echo "Arşiv: $(basename -- "$ARS")"
        echo "$2"
        echo "Kullanıcı: $U (UID $HUID), ev dizini $EV"
        echo "Cihaz: $(hostname 2>/dev/null || uname -n)"
        echo "Tarih: $(date '+%Y-%m-%d %H:%M:%S %z')"
        echo "Kapsam: $KAPSAM — $(kapsam_metni "$KAPSAM")"
        echo "Taşınan öğeler (ev dizinine göre; ev/ altında):"
        liste_yaz "$ARS/tasinan.lst0"
        echo "Taşınan sistem dosyaları (sistem/ altında):"
        liste_yaz "$ARS/sistem.lst0"
        echo "Yerine konan varsayılanlar (/etc/skel):"
        liste_yaz "$ARS/eklenen.lst0"
        echo "Geri almak için: Ankamon ▸ Komut çalıştır ▸ «Kullanıcı ayarlarını geri al» (Arşiv: $(basename -- "$ARS"))."
    } > "$ARS/bilgi.txt"
    find "$ARS" -maxdepth 1 -type f -exec chmod 0600 {} +
    chown root:root -- "$ARS" "$ARS"/* 2>/dev/null
    chmod 0700 -- "$ARS" "$ARS/ev" "$ARS/sistem"
}

hedef_kullanicilar() {
    if [ "${HEDEF:-liste}" = hepsi ]; then
        # Oturum açabilen bütün yerel hesaplar: UID 1000–59999, geçerli kabuk; korunanlar hesap_denetle'de elenir.
        awk -F: '$3 >= 1000 && $3 < 60000 && $7 !~ /(nologin|false|sync)$/ && $7 != "" {print $1}' /etc/passwd |
            while IFS= read -r u; do
                case " $KORUNAN_HESAPLAR " in *" $u "*) continue ;; esac
                printf '%s\n' "$u"
            done
    else
        printf '%s' "${KULLANICILAR:-}" | tr ', ' '\n\n' | awk 'NF && !s[$0]++'
    fi
}

# Aynı cihazda aynı anda tek sıfırlama/geri alma çalışsın.
exec 9> /run/ankamon-kullanici-ayarlari.lock
flock -w 120 9 || { echo "Bu cihazda başka bir ayar sıfırlama/geri alma işlemi sürüyor; daha sonra yeniden deneyin." >&2; exit 2; }
# ---------------------------------------------------------------------------------------------------------------
# ORTAK BÖLÜM SONU
# ---------------------------------------------------------------------------------------------------------------

ARSIV=${ARSIV:-}
case "$ARSIV" in
    '') ;;
    */*|*..*) echo "Geçersiz arşiv adı: $ARSIV" >&2; exit 2 ;;
    [0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]-*) ;;
    *) echo "Geçersiz arşiv adı: $ARSIV (ör. 20261203-154012-sifirlama)" >&2; exit 2 ;;
esac
LISTELE=0
[ "${ISLEM:-geri-yukle}" = listele ] && LISTELE=1

# Geçerli arşiv: root'a ait gerçek dizin, kapsamı ve listeleri var (kullanıcı root sahipli dizin oluşturamaz).
arsiv_gecerli() {
    [ -d "$1" ] && [ ! -L "$1" ] && [ "$(stat -c %u -- "$1")" = 0 ] &&
        [ -f "$1/kapsam" ] && [ -f "$1/tasinan.lst0" ] && [ -f "$1/sistem.lst0" ]
}

arsivler() {            # geçerli arşiv adları, yeniden eskiye
    local ad
    find "$KOK" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*-[0-9]*-*' -printf '%f\n' | sort -r |
    while IFS= read -r ad; do
        arsiv_gecerli "$KOK/$ad" && printf '%s\n' "$ad"
    done
}

tur_metni() {
    case "$(cat -- "$1/tur" 2>/dev/null)" in
        sifirlama) echo "sıfırlama öncesi ayarlar" ;;
        geri-alma-oncesi) echo "geri alma öncesi ayarlar" ;;
        *) echo "?" ;;
    esac
}

oge_sayisi() {
    cat -- "$1/tasinan.lst0" "$1/sistem.lst0" 2>/dev/null | tr -cd '\0' | wc -c
}

arsivleri_listele() {
    local ad secilecek="" durum
    local -a adlar
    mapfile -t adlar < <(arsivler)
    if [ "${#adlar[@]}" -eq 0 ]; then
        echo "– $U: geri alma arşivi yok"
        return
    fi
    for ad in "${adlar[@]}"; do
        [ -e "$KOK/$ad/geri-yuklendi" ] || { secilecek=$ad; break; }
    done
    echo "• $U: ${#adlar[@]} arşiv (~/$GERI_AL_DIZINI):"
    for ad in "${adlar[@]}"; do
        if [ -e "$KOK/$ad/geri-yuklendi" ]; then
            durum="geri yüklendi $(sed -n 's/^Geri yüklendi: //p' "$KOK/$ad/geri-yuklendi" | head -1)"
        elif [ "$ad" = "$secilecek" ]; then
            durum="bekliyor — «Saklanan ayarların adı» boş bırakılırsa bu geri yüklenir"
        else
            durum="bekliyor"
        fi
        printf '  %s · %s · %s öğe · %s · kapsam %s · %s\n' "$ad" "$(tur_metni "$KOK/$ad")" "$(oge_sayisi "$KOK/$ad")" \
            "$(boyut "$KOK/$ad")" "$(cat -- "$KOK/$ad/kapsam")" "$durum"
    done
}

GERI_YUKLENEN=0
ATLANAN=0
ACIK=0
HATA=0
SISTEM_DEGISTI=0
KISI=0

while IFS= read -r U <&3; do
    KISI=$((KISI + 1))
    hesap_denetle "$U"
    case $? in
        1) HATA=$((HATA + 1)); continue ;;
        2) ATLANAN=$((ATLANAN + 1)); continue ;;
    esac
    if [ ! -e "$EV/$GERI_AL_DIZINI" ] && [ ! -L "$EV/$GERI_AL_DIZINI" ]; then
        echo "– $U: geri alma arşivi yok (ayarları hiç sıfırlanmamış), atlandı"
        ATLANAN=$((ATLANAN + 1))
        continue
    fi
    if ! arsiv_koku_hazirla; then
        echo "✗ $U: ~/$GERI_AL_DIZINI cihaz yönetici hesabına ait bir dizin değil (değiştirilmiş olabilir) — güvenlik için geri yüklenmedi"
        HATA=$((HATA + 1))
        continue
    fi
    if [ "$LISTELE" = 1 ]; then
        arsivleri_listele
        continue
    fi
    if [ -n "$ARSIV" ]; then
        SRC=$KOK/$ARSIV
        if ! arsiv_gecerli "$SRC"; then
            echo "– $U: «$ARSIV» arşivi yok, atlandı"
            ATLANAN=$((ATLANAN + 1))
            continue
        fi
        if [ -e "$SRC/geri-yuklendi" ]; then
            echo "✗ $U: «$ARSIV» zaten geri yüklendi ($(sed -n 's/^Geri yüklendi: //p' "$SRC/geri-yuklendi" | head -1)) — o geri almayı geri almak için «Saklanan ayarların adı» kutusunu boş bırakın"
            HATA=$((HATA + 1))
            continue
        fi
    else
        SRC=""
        while IFS= read -r ad; do
            [ -e "$KOK/$ad/geri-yuklendi" ] || { SRC=$KOK/$ad; break; }
        done < <(arsivler)
        if [ -z "$SRC" ]; then
            echo "– $U: geri yüklenecek arşiv yok (hepsi geri yüklenmiş), atlandı"
            ATLANAN=$((ATLANAN + 1))
            continue
        fi
    fi
    KAPSAM=$(cat -- "$SRC/kapsam")
    if ! kapsam_ayarla "$KAPSAM"; then
        echo "✗ $U: «$(basename -- "$SRC")» arşivinin kapsamı tanınmıyor ($KAPSAM), dokunulmadı"
        HATA=$((HATA + 1))
        continue
    fi
    oturum_kurali
    case $? in
        1) HATA=$((HATA + 1)); continue ;;
        2) ATLANAN=$((ATLANAN + 1)); continue ;;
    esac
    # O anki ayarlar (arşivle aynı kapsam) önce yeni bir arşive: geri alma da geri alınabilsin.
    mapfile -d '' -t AYAR < <(ayar_yollari "")
    if ! yeni_arsiv geri-alma-oncesi; then
        echo "✗ $U: geri alma arşivi açılamadı (disk dolu olabilir), dokunulmadı"
        HATA=$((HATA + 1))
        continue
    fi
    if ! ayarlari_tasi; then
        find "$ARS/ev" "$ARS/sistem" -depth -type d -empty -delete 2>/dev/null
        if [ -e "$ARS/ev" ] || [ -e "$ARS/sistem" ]; then
            arsiv_bilgisi_yaz geri-alma-oncesi "Tür: YARIM geri alma — taşıma hatası; buradaki öğeler yerine konamadı."
            echo "✗ $U: o anki ayarlar arşive taşınamadı; bazı öğeler yerine konamadı, ~/$GERI_AL_DIZINI/$(basename -- "$ARS") arşivinde"
        else
            rm -f -- "$ARS"/*.lst0 "$ARS/.hata"
            rmdir -- "$ARS" 2>/dev/null
            echo "✗ $U: o anki ayarlar arşive taşınamadı, hiçbir şey değiştirilmedi"
        fi
        HATA=$((HATA + 1))
        continue
    fi
    arsiv_bilgisi_yaz geri-alma-oncesi \
        "Tür: geri alma öncesi — «$(basename -- "$SRC")» geri yüklenmeden önceki ayarlar; bunu geri yüklemek o geri almayı geri alır."
    arsivden_geri_tasi "$SRC"
    {
        echo "Geri yüklendi: $(date '+%Y-%m-%d %H:%M:%S %z')"
        echo "Önceki durum: $(basename -- "$ARS")"
        [ "$CAKISMA" -eq 0 ] || echo "Yerine konamayan öğe: $CAKISMA (bu arşivde kaldı)"
    } > "$SRC/geri-yuklendi"
    chmod 0600 -- "$SRC/geri-yuklendi"
    find "$SRC/ev" "$SRC/sistem" -mindepth 1 -depth -type d -empty -delete 2>/dev/null
    onceki="önceki durum ~/$GERI_AL_DIZINI/$(basename -- "$ARS") arşivinde"
    if [ "$CAKISMA" -eq 0 ]; then
        echo "✓ $U: «$(basename -- "$SRC")» geri yüklendi — $GERI öğe yerine kondu; $onceki"
        GERI_YUKLENEN=$((GERI_YUKLENEN + 1))
    else
        echo "✗ $U: «$(basename -- "$SRC")» kısmen geri yüklendi — $GERI öğe yerine kondu, $CAKISMA öğe arşivde kaldı; $onceki"
        HATA=$((HATA + 1))
    fi
done 3< <(hedef_kullanicilar)

if [ "$KISI" -eq 0 ]; then
    if [ "${HEDEF:-liste}" = hepsi ]; then
        echo "Bu cihazda oturum açabilen (korunan hesaplar dışında) kullanıcı yok."
        exit 0
    fi
    echo "Kullanıcı adı verilmedi (ya da «Cihazdaki bütün kullanıcılar»ı seçin)." >&2
    exit 2
fi

# AccountsService değerleri belleğinde de tutar: geri konan dosya yeniden okunsun (bkz. user-settings-reset).
if [ "$SISTEM_DEGISTI" = 1 ] && systemctl is-active --quiet accounts-daemon.service 2>/dev/null; then
    systemctl try-restart accounts-daemon.service >/dev/null 2>&1 &&
        echo "  AccountsService yeniden yüklendi (oturum türü / dil / giriş ekranı bilgisi geri yüklendi)"
fi

[ "$LISTELE" = 1 ] && exit 0
echo
echo "Özet: $GERI_YUKLENEN geri yüklendi, $ATLANAN atlandı ($ACIK açık oturum nedeniyle), $HATA başarısız."
[ "$HATA" -eq 0 ] && [ "$ACIK" -eq 0 ]
