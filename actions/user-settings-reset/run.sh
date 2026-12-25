# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

set -u

# Kullanıcı ayarlarını varsayılana sıfırla (kullanıcı isteği 2026-12-03).
#
# Yöntem: yeni açılan bir hesabın aldığı varsayılanlar = /etc/skel (useradd -m bunu kopyalar) + sistem genelindeki
# varsayılanlar (/etc/xdg, gschema override'ları, dconf sistem veritabanları). Sistem geneline dokunulmaz; kullanıcıya
# özgü olan her şey ev dizininin gizli öğelerinde (~/.config, ~/.local/share, ~/.cache, ~/.mozilla, ~/.cinnamon,
# dconf veritabanı ~/.config/dconf/user …) ve AccountsService'te (/var/lib/AccountsService/users/<ad>: oturum türü,
# dil, giriş ekranı duvar kâğıdı) durur. Bunlar SİLİNMEZ: ev dizinindeki geri alma arşivine taşınır (aynı dosya
# sisteminde ad değiştirme — kopya yok, yer kaplamaz), sonra /etc/skel'in gizli öğeleri useradd -m gibi kullanıcı
# sahipliğinde yerleştirilir. Bir sonraki girişte masaüstü/panel/uygulamalar sistem varsayılanlarıyla başlar; ETAP
# varsayılan masaüstü kısayollarını (xdg-pardus-etap-desktops) eksikse yeniden ekler.
#
# Görünür dizinlere (Masaüstü, Belgeler, İndirilenler, ortak-alan …) ve içlerine hiç dokunulmaz. Hiçbir kapsamda
# taşınmayanlar: arşivin kendisi, çöp kutusu (silinen dosyalar), SSH/GPG anahtarları ve kullanıcının kendi kurduğu
# programlar (Flatpak, Wine, ~/.local/bin|lib). "tarayici-koru" kapsamında tarayıcı/e-posta profilleri, kişisel
# sertifika deposu ve parola anahtarlığı da kalır.
#
# Geri alma arşivi: ~/.ankamon-geri-al/<tarih-saat>-sifirlama/ — sahibi root, 0700 (meta dosyaları 0600). Kullanıcı
# arşivi okuyamaz/değiştiremez: "Kullanıcı ayarlarını geri al" root olarak arşivdeki listeye göre dosya taşır, liste
# kullanıcının elinde olsaydı root'a istediği yolu yazdırabilirdi. Arşivde: ev/ (taşınan öğeler, aynı göreli yollarla),
# sistem/ (AccountsService dosyaları), tasinan.lst0 / sistem.lst0 / eklenen.lst0 (NUL ayrılmış listeler), kapsam,
# tur ve okunur özet bilgi.txt. Geri yükleme: actions/user-settings-restore.
#
# Açık oturum: öntanımlı olarak o kullanıcı atlanır ("önce oturumu kapatın"); OTURUM=kapat ise önce oturum kapatılır
# (loginctl terminate-user, kalan süreçler SIGKILL — bkz. actions/user-delete).
LC_ALL=C.UTF-8
export LC_ALL
umask 077

[ "$(id -u)" = 0 ] || { echo "Bu işlem cihazda cihaz yönetici yetkisiyle çalışmalı." >&2; exit 2; }

# ---------------------------------------------------------------------------------------------------------------
# ORTAK BÖLÜM — actions/user-settings-restore/run.sh ile AYNI tutulur (hazır işlem betikleri tek gövde gönderilir,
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

SKEL=/etc/skel
KAPSAM=${KAPSAM:-tumu}
kapsam_ayarla "$KAPSAM" || { echo "Geçersiz kapsam: $KAPSAM" >&2; exit 2; }
ONIZLE=0
[ "${ONIZLEME:-hayir}" = evet ] && ONIZLE=1

# Hesap varsayılanlarda mı: taşınacak her öğe /etc/skel'deki karşılığıyla aynı, skel'in (korunmayan) gizli öğelerinin
# hepsi yerinde ve kullanıcıya özgü sistem dosyası yok (ör. hiç oturum açmamış ya da yeni sıfırlanmış hesap).
varsayilanda_mi() {
    local r p
    while IFS= read -r p; do
        [ -e "$p" ] || [ -L "$p" ] && return 1
    done < <(sistem_yollari)
    for r in "${AYAR[@]}"; do
        [ -e "$SKEL/$r" ] || [ -L "$SKEL/$r" ] || return 1
        diff -rq --no-dereference -- "$EV/$r" "$SKEL/$r" >/dev/null 2>&1 || return 1
    done
    while IFS= read -r -d '' r; do
        ayar_disi_mi "$r" && continue
        [ -e "$EV/$r" ] || [ -L "$EV/$r" ] || return 1
    done < <(cd "$SKEL" && find . -mindepth 1 -path './.*' -printf '%P\0')
    return 0
}

# /etc/skel'in gizli öğelerini, kullanıcı sahipliğine çevrilmiş hazırlık kopyasından ($ISK) eksik olan yerlere taşır
# (useradd -m'nin yaptığı gibi). Var olan öğenin üzerine yazılmaz; taşınmayan (korunan) yolların içine girilmez.
iskelet_birlestir() {
    local rel=$1 ad r
    find "$ISK${rel:+/$rel}" -mindepth 1 -maxdepth 1 -printf '%f\0' | sort -z |
    while IFS= read -r -d '' ad; do
        r=${rel:+$rel/}$ad
        ayar_disi_mi "$r" && continue
        if [ ! -e "$EV/$r" ] && [ ! -L "$EV/$r" ]; then
            mv -T -- "$ISK/$r" "$EV/$r" && printf '%s\0' "$r" >> "$ARS/eklenen.lst0"
        elif [ -d "$EV/$r" ] && [ ! -L "$EV/$r" ] && [ -d "$ISK/$r" ] && [ ! -L "$ISK/$r" ]; then
            iskelet_birlestir "$r"
        fi
    done
}

iskeleti_yerlestir() {
    ISK=$ARS/.iskelet
    mkdir -m 0700 -- "$ISK" || return 1
    if find "$SKEL" -mindepth 1 -maxdepth 1 -name '.*' -exec cp -a -t "$ISK" -- {} + &&
        chown -R -h "$HUID:$HGID" -- "$ISK"; then
        iskelet_birlestir ""
        rm -rf -- "$ISK"        # yalnız /etc/skel kopyasının yerleşmeyen artığı
        return 0
    fi
    rm -rf -- "$ISK"
    return 1
}

SIFIRLANAN=0
VARSAYILAN=0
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
    mapfile -d '' -t AYAR < <(ayar_yollari "")
    # Zaten varsayılandaysa açık oturumu da kapatılmaz.
    if varsayilanda_mi; then
        echo "= $U: zaten varsayılan ayarlarda, dokunulmadı"
        VARSAYILAN=$((VARSAYILAN + 1))
        continue
    fi
    if [ "$ONIZLE" = 1 ]; then
        durum="oturum kapalı"
        oturum_durumu
        case $? in
            1) durum="OTURUMU AÇIK" ;;
            2) durum="oturum kapalı, programları çalışıyor" ;;
        esac
        mapfile -t SISTEM < <(sistem_yollari | while IFS= read -r p; do [ -e "$p" ] && printf '%s\n' "$p"; done)
        echo "◦ $U ($durum): $((${#AYAR[@]} + ${#SISTEM[@]})) öğe arşive taşınacak, yerine /etc/skel varsayılanları konacak:"
        [ "${#AYAR[@]}" -eq 0 ] || printf '  ~/%s\n' "${AYAR[@]}"
        [ "${#SISTEM[@]}" -eq 0 ] || printf '  %s\n' "${SISTEM[@]}"
        continue
    fi
    oturum_kurali
    case $? in
        1) HATA=$((HATA + 1)); continue ;;
        2) ATLANAN=$((ATLANAN + 1)); continue ;;
    esac
    # Oturum kapandıysa (OTURUM=kapat) çıkışta yazılan dosyalar da listeye girsin.
    mapfile -d '' -t AYAR < <(ayar_yollari "")
    if ! arsiv_koku_hazirla; then
        echo "✗ $U: ~/$GERI_AL_DIZINI cihaz yönetici hesabına ait bir dizin değil (değiştirilmiş olabilir) — güvenlik için sıfırlanmadı, dizini inceleyin"
        HATA=$((HATA + 1))
        continue
    fi
    if ! yeni_arsiv sifirlama; then
        echo "✗ $U: geri alma arşivi açılamadı (disk dolu olabilir), dokunulmadı"
        HATA=$((HATA + 1))
        continue
    fi
    if ! ayarlari_tasi; then
        # Taşınanlar geri kondu; arşivde bir şey kalmadıysa arşiv kaldırılır (rm -r yok: kalan öğe asla silinmez).
        find "$ARS/ev" "$ARS/sistem" -depth -type d -empty -delete 2>/dev/null
        if [ -e "$ARS/ev" ] || [ -e "$ARS/sistem" ]; then
            arsiv_bilgisi_yaz sifirlama "Tür: YARIM sıfırlama — taşıma hatası; buradaki öğeler yerine konamadı."
            echo "✗ $U: ayarlar arşive taşınamadı; bazı öğeler yerine konamadı, ~/$GERI_AL_DIZINI/$(basename -- "$ARS") arşivinde"
        else
            rm -f -- "$ARS"/*.lst0 "$ARS/.hata"
            rmdir -- "$ARS" 2>/dev/null
            echo "✗ $U: ayarlar arşive taşınamadı, hiçbir şey değiştirilmedi"
        fi
        HATA=$((HATA + 1))
        continue
    fi
    if ! iskeleti_yerlestir; then
        echo "  $U: /etc/skel varsayılanları yerleştirilirken hata oluştu"
    fi
    arsiv_bilgisi_yaz sifirlama "Tür: sıfırlama — bu arşiv sıfırlamadan önceki ayarlardır."
    eklenen=$(tr -cd '\0' < "$ARS/eklenen.lst0" | wc -c)
    echo "✓ $U: ayarlar varsayılana döndü — $TASINAN öğe arşive taşındı ($(boyut "$ARS/ev")), $eklenen varsayılan öğe yerleştirildi; geri alma: ~/$GERI_AL_DIZINI/$(basename -- "$ARS")"
    SIFIRLANAN=$((SIFIRLANAN + 1))
done 3< <(hedef_kullanicilar)

if [ "$KISI" -eq 0 ]; then
    if [ "${HEDEF:-liste}" = hepsi ]; then
        echo "Bu cihazda oturum açabilen (korunan hesaplar dışında) kullanıcı yok."
        exit 0
    fi
    echo "Kullanıcı adı verilmedi (ya da «Cihazdaki bütün kullanıcılar»ı seçin)." >&2
    exit 2
fi

# AccountsService değerleri (oturum türü, dil, giriş ekranı duvar kâğıdı) belleğinde de tutar: dosyası taşınınca
# yeniden okunsun, yoksa ilk kayıtta eski değerleri geri yazar.
if [ "$SISTEM_DEGISTI" = 1 ] && systemctl is-active --quiet accounts-daemon.service 2>/dev/null; then
    systemctl try-restart accounts-daemon.service >/dev/null 2>&1 &&
        echo "  AccountsService yeniden yüklendi (oturum türü / dil / giriş ekranı bilgisi varsayılana döndü)"
fi

echo
if [ "$ONIZLE" = 1 ]; then
    echo "Önizleme: hiçbir değişiklik yapılmadı."
    exit 0
fi
echo "Özet: $SIFIRLANAN sıfırlandı, $VARSAYILAN zaten varsayılandaydı, $ATLANAN atlandı ($ACIK açık oturum nedeniyle), $HATA başarısız."
[ "$HATA" -eq 0 ] && [ "$ACIK" -eq 0 ]
