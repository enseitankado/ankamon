#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
# Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com>
# https://github.com/enseitankado/ankamon
#
# Bu program özgür yazılımdır: Free Software Foundation tarafından yayımlanan
# GNU Affero Genel Kamu Lisansı'nın 3. sürümü ya da (tercihinize bağlı olarak)
# daha sonraki herhangi bir sürümü koşulları altında yeniden dağıtabilir ve/veya
# değiştirebilirsiniz.
#
# Bu program yararlı olması umuduyla dağıtılmaktadır, ancak HİÇBİR GARANTİSİ
# YOKTUR; satılabilirlik veya belirli bir amaca uygunluk garantisi dahi
# verilmez. Ayrıntılar için GNU Affero Genel Kamu Lisansı'na bakınız.
#
# Bu programla birlikte GNU Affero Genel Kamu Lisansı'nın bir kopyasını (LICENSE
# dosyası) almış olmalısınız. Almadıysanız <https://www.gnu.org/licenses/>
# adresine bakınız.
#
# Bu dosyadan (sınıf, işlev ya da işlev içi kod bloğu dahil) alınan her türlü
# parça da AGPL-3.0-or-later ile lisanslıdır: parçayı kullanan türev eser aynı
# lisansla yayımlanmalı, bu telif/atıf bildirimi ve değişiklik notu
# korunmalıdır; değiştirilmiş sürüm ağ üzerinden hizmet olarak sunulursa
# kullanıcılarına kaynak kodu sunulmalıdır (AGPLv3 madde 4, 5, 7(b) ve 13).

# Ankamon kurulum ve güncelleme betiği.
#
#   İlk kurulum : README'deki tek komut (her ağda aynı): betiği indirir; MEB filtresi GitHub sertifikasını
#                 kestiği için ilk deneme düşerse MEB kökünü sertifika.meb.gov.tr'den alıp betiği onunla doğrulayarak
#                 yeniden indirir (curl -k yok), sonra «sudo bash ankamon-kurulum.sh». Filtreli ağda gerisini
#                 bu betik çözer (ensure_tls: MEB kökü sistemin güven deposuna).
#   Güncelleme  : sudo /opt/ankamon/install.sh --update
#   Ekran       : etkileşimli uçbirimde kutulu kurulum sihirbazı (ayrıntı /var/log/ankamon-kurulum.log);
#                 komut çıktılarını satır satır görmek için --duz.
#
# Gerekli her şey (Docker, kaynak kod, temel imajlar, kütüphaneler, temalar) kurulumda kendi asıl
# adreslerinden indirilir ve imaj bu makinede derlenir. Kuruluma özel her şey depo DIŞINDADIR:
#   .env   — ayarlar ve parolalar (yoksa .env.example'dan üretilir, parolalar rastgele doldurulur)
#   data/  — veritabanı, Grafana, sertifikalar, yedekler
# --update bunlara dokunmaz: önce veritabanı yedeği alır, yeni kodu çeker, .env'ye yalnız YENİ ayarları
# ekler, yeni imajı eski sistem çalışırken derler, sonra geçer; yeni sürüm sağlıklı açılmazsa önceki
# sürüme kendiliğinden döner.
set -euo pipefail
# Gövde tek bir blokta: bash bloğu ÇALIŞTIRMADAN önce sonuna kadar okur — "curl … | bash" ile çalışırken
# alt süreçlerin stdin'i okuması betiğin kalanını kesemez. Blok dosyanın son satırında kapanır.
{

REPO_URL="${TIHA_MON_REPO:-https://github.com/enseitankado/ankamon.git}"
BRANCH="${TIHA_MON_BRANCH:-main}"
INSTALL_DIR="${TIHA_MON_DIR:-/opt/ankamon}"
COMPOSE_VERSION="v2.40.3"
# Compose derlemeyi buildx'e devreder; v2.40 buildx 0.17+ ister. Dağıtımın buildx'i eskiyse bu sürüm indirilir (ensure_buildx).
BUILDX_VERSION="v0.39.1"
BUILDX_MIN="0.17.0"
PRE_UPDATE_KEEP=3

# ------------------------------------------------------------------ Kurulum sihirbazı (ekran)
# Etkileşimli uçbirimde kutulu sihirbaz çizilir (kullanıcı isteği 2026-12-11): adım listesi, ilerleme çubuğu, şu anki iş,
# durum ve geçen süre. Bu sırada komut çıktıları günlük dosyasına gider; ekranı arka planda tek bir çizici süreç yeniler
# (uzun derlemede süre ve ilerleme akar). Uçbirim yoksa, dar/kısaysa ya da --duz verilmişse eski düz satır çıktısı kullanılır.
# Betik depo indirilmeden tek başına çalıştığı için bu kod ayrı dosyaya alınamaz.
UI=0 UI_DIR= UI_LOG= UI_PID= UI_STEP=1 UI_PCT=0 UI_TASK="Hazırlanıyor" UI_STATE=run
UI_WATCH= UI_WATCH_TOTAL=0 UI_WATCH_HI=0
UI_STEPS=("Sistem denetimi" "Bağımlılıkların indirilmesi" "Bileşenlerin kurulumu" "Sistem yapılandırması" "Tamamlama")
UI_PHASES=("Sistem denetleniyor..." "Gerekli parçalar indiriliyor..." "Bileşenler kuruluyor..." "Sistem yapılandırılıyor..." "Son denetimler yapılıyor...")

say() {
    if [ "$UI" = 1 ]; then printf '==> %s\n' "$*"; UI_TASK=$*; ui_save
    else printf '\033[1;34m==>\033[0m %s\n' "$*"; fi
}
warn() {
    if [ "$UI" = 1 ]; then printf 'Uyarı: %s\n' "$*"; printf '%s\n' "$*" >> "$UI_DIR/notes"
    else printf '\033[1;33mUyarı:\033[0m %s\n' "$*" >&2; fi
}
die() {
    if [ "$UI" = 1 ]; then printf 'Hata: %s\n' "$*"; ui_finish error; fi
    printf '\033[1;31mHata:\033[0m %s\n' "$*" >&2
    exit 1
}
have() { command -v "$1" >/dev/null 2>&1; }

# Görünen uzunluk (UTF-8 devam baytları sayılmaz): yerel ayar C olsa da Türkçe harfler kutuyu kaydırmaz.
ui_len() { local LC_ALL=C; local s=$1; s=${s//[$'\x80'-$'\xBF']/}; UI_LEN=${#s}; }
ui_fit() {  # $1 metin, $2 en çok genişlik → UI_FIT (taşarsa "..."), UI_LEN
    local LC_ALL=C; local s=$1
    ui_len "$s"
    if [ "$UI_LEN" -gt "$2" ]; then
        while [ "$UI_LEN" -gt $(($2 - 3)) ]; do
            while [[ $s == *[$'\x80'-$'\xBF'] ]]; do s=${s%?}; done
            s=${s%?}
            ui_len "$s"
        done
        s="$s..."
        UI_LEN=$((UI_LEN + 3))
    fi
    UI_FIT=$s
}
ui_row() {  # $1 metin, $2 renk (SGR), $3 sol boşluk
    local pad=${3:-3} gap
    ui_fit "$1" $((54 - pad - 1))
    printf -v gap '%*s' $((54 - pad - UI_LEN)) ''
    printf -v pad '%*s' "$pad" ''
    UI_FRAME+="│$pad"$'\033['"${2:-0}m$UI_FIT"$'\033[0m'"$gap│"$'\033[K\n'
}
ui_blank() { [ "$UI_COMPACT" = 1 ] || ui_row ""; }
ui_rule() { UI_FRAME+="$1$UI_HLINE$2"$'\033[K\n'; }

ui_save() {
    [ -n "$UI_DIR" ] || return 0
    printf '%s\n' "$UI_STEP" "$UI_PCT" "$UI_STATE" "$UI_WATCH" "$UI_WATCH_TOTAL" "$UI_WATCH_HI" "${UI_TASK%…}" > "$UI_DIR/state.$BASHPID"
    mv -f "$UI_DIR/state.$BASHPID" "$UI_DIR/state"
}
ui_step() {  # $1 adım (1-5), $2 yüzde
    [ "$UI" = 1 ] || return 0
    UI_STEP=$1 UI_PCT=$2 UI_WATCH=
    ui_save
}

ui_draw() {
    local step pct state watch total hi task done_n last i bar t status color
    { read -r step; read -r pct; read -r state; read -r watch; read -r total; read -r hi; IFS= read -r task; } < "$UI_DIR/state" || return 0
    # İmaj derlemesi: ilerleme, derleyici çıktısında biten adım sayısından; şu anki iş son başlayan adımdan okunur.
    if [ -n "$watch" ] && [ -f "$watch" ] && [ "$state" = run ] && [ "$total" -gt 0 ]; then
        done_n=$(grep -aE '^#[0-9]+ (DONE|CACHED)' "$watch" 2>/dev/null | awk '{print $1}' | sort -u | wc -l)
        [ "$done_n" -le "$total" ] || done_n=$total
        pct=$((pct + (hi - pct) * done_n / total))
        last=$(tail -n 400 "$watch" 2>/dev/null | sed -n 's/^#[0-9]* \(\[.*\)/\1/p' | tail -n 1)
        [ -z "$last" ] || task=$last
    fi
    case "$state" in
        ok) status="TAMAMLANDI" color='1;32' ;;
        error) status="HATA" color='1;31' ;;
        cancel) status="İPTAL EDİLDİ" color='1;33' ;;
        *) status="ÇALIŞIYOR" color='1;36' ;;
    esac
    UI_FRAME=
    ui_rule "$UI_TL" "$UI_TR"
    ui_blank
    ui_row "ANKAMON" '1;36'
    ui_row "$([ "$MODE" = update ] && echo "Güncelleme Sihirbazı" || echo "Kurulum Sihirbazı")"
    ui_blank
    ui_rule "├" "┤"
    ui_blank
    for i in 1 2 3 4 5; do
        if [ "$i" -lt "$step" ] || [ "$state" = ok ]; then ui_row "[$UI_TICK] ${UI_STEPS[i-1]}" '32'
        elif [ "$i" -eq "$step" ]; then
            if [ "$state" = error ]; then ui_row "[x] ${UI_STEPS[i-1]}" '1;31'; else ui_row "[$UI_DOT] ${UI_STEPS[i-1]}" '1;36'; fi
        else ui_row "[ ] ${UI_STEPS[i-1]}" '2'; fi
    done
    ui_blank
    ui_rule "├" "┤"
    ui_blank
    ui_row "$([ "$MODE" = update ] && echo "GÜNCELLEME İLERLEMESİ" || echo "KURULUM İLERLEMESİ")" '1'
    ui_blank
    case "$state" in
        ok) ui_row "$([ "$MODE" = update ] && echo "Güncelleme tamamlandı." || echo "Kurulum tamamlandı.")" ;;
        error) ui_row "İşlem tamamlanamadı." ;;
        cancel) ui_row "İşlem yarıda kesildi." ;;
        *) ui_row "${UI_PHASES[step-1]}" ;;
    esac
    ui_blank
    [ "$state" != ok ] || pct=100
    bar=
    for ((i = 0; i < 24; i++)); do if [ "$i" -lt $((pct * 24 / 100)) ]; then bar+="█"; else bar+="░"; fi; done
    ui_row "$bar  $pct%" '36'
    ui_blank
    ui_row "Şu an: $task"
    ui_blank
    ui_rule "├" "┤"
    ui_row "DURUM: $status" "$color"
    t=$SECONDS
    printf -v t '%02d:%02d:%02d' $((t / 3600)) $((t % 3600 / 60)) $((t % 60))
    ui_row "Geçen süre: $t"
    ui_rule "$UI_BL" "$UI_BR"
    printf '\033[H%s\033[J' "$UI_FRAME" >&3
}

ui_loop() {
    set +e
    local n=0
    while kill -0 $$ 2>/dev/null; do
        ui_draw
        sleep 0.5
        n=$((n + 1))
        # sudo ile çalıştırılmadıysa parola sorusu ekranın ortasında çıkmasın: yetki süresi tazelenir.
        [ $((n % 100)) != 0 ] || [ "$(id -u)" = 0 ] || sudo -n true 2>/dev/null
    done
}

ui_start() {
    local rows cols
    [ -t 1 ] && [ "${TERM:-dumb}" != dumb ] && [ -z "${ANKAMON_DUZ:-}" ] || return 0
    read -r rows cols < <(stty size 2>/dev/null </dev/tty) || return 0
    [ "${cols:-0}" -ge 58 ] && [ "${rows:-0}" -ge 22 ] || return 0
    [ "$(id -u)" = 0 ] || sudo -v || die "Kurulum için yönetici (sudo) yetkisi gerekli."
    UI_COMPACT=0
    [ "$rows" -ge 28 ] || UI_COMPACT=1
    # Linux metin konsolunun yazı tipinde yuvarlak köşe, ✓ ve ● yoktur.
    if [ "$TERM" = linux ]; then UI_TL="┌" UI_TR="┐" UI_BL="└" UI_BR="┘" UI_TICK="+" UI_DOT="*"
    else UI_TL="╭" UI_TR="╮" UI_BL="╰" UI_BR="╯" UI_TICK="✓" UI_DOT="●"; fi
    printf -v UI_HLINE '%54s' ''
    UI_HLINE=${UI_HLINE// /─}
    UI_DIR=$(mktemp -d /tmp/ankamon-ekran.XXXXXX)
    : > "$UI_DIR/notes"
    # Günlük her çalıştırmada yeniden yazılır; yönetici parolası günlüğe girmez (özet doğrudan ekrana basılır).
    if [ "$(id -u)" = 0 ] && (umask 077; : > /var/log/ankamon-kurulum.log) 2>/dev/null; then UI_LOG=/var/log/ankamon-kurulum.log
    else UI_LOG=$(mktemp /tmp/ankamon-kurulum.XXXXXX); fi
    export GIT_TERMINAL_PROMPT=0
    exec 3>&1 4>&2
    exec >>"$UI_LOG" 2>&1
    UI=1
    SECONDS=0
    ui_save
    printf '\033[?25l\033[H\033[2J' >&3
    ui_loop &
    UI_PID=$!
}

ui_finish() {  # $1: ok | error | cancel — son görünüm çizilir, çıktı uçbirime döner, uyarılar listelenir
    [ "$UI" = 1 ] || return 0
    UI=0
    kill "$UI_PID" 2>/dev/null || true
    wait "$UI_PID" 2>/dev/null || true
    UI_PID=
    UI_STATE=$1
    [ "$1" = ok ] && UI_TASK="Bitti"
    ui_save
    ui_draw || true
    exec 1>&3 2>&4
    printf '\033[?25h\n'
    if [ -s "$UI_DIR/notes" ]; then
        local note
        while IFS= read -r note; do printf '\033[1;33mUyarı:\033[0m %s\n' "$note"; done < "$UI_DIR/notes"
        echo
    fi
    if [ "$1" != ok ]; then
        echo "Son günlük satırları:"
        grep -av '^Uyarı: \|^Hata: ' "$UI_LOG" | tail -n 15 | sed 's/^/    /' || true
        echo "Ayrıntılı günlük: $UI_LOG"
        echo
    fi
}

on_exit() {
    local rc=$?
    # die dışında bir komut hatasıyla (set -e) ya da Ctrl+C ile çıkılıyorsa ekran düzgün kapatılır.
    if [ "$UI" = 1 ]; then
        if [ "$rc" = 130 ]; then ui_finish cancel; else ui_finish error; fi
    fi
    [ -z "$UI_DIR" ] || rm -rf "$UI_DIR"
    [ -z "${build_log:-}" ] || rm -f "$build_log"
    [ -z "${TIHA_MON_REEXEC:-}" ] || rm -f "${BASH_SOURCE[0]}"
}
as_root() { if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi; }

usage() {
    # Başlıktaki kullanım notu (lisans bildiriminden sonraki yorum bloğu; sabit satır aralığı lisansa denk geliyordu).
    sed -n '/^# Ankamon kurulum ve güncelleme betiği/,/^set -euo/p' "${BASH_SOURCE[0]:-$0}" 2>/dev/null | sed '$d; s/^# \{0,1\}//'
    exit 0
}

MODE=install
LOCAL=   # --yerel: kodu uzaktan almadan olduğu gibi yeniden derler (Sistem ▸ Eklentiler: eklenti ekleme/silme)
for arg in "$@"; do
    case "$arg" in
        --update|-u) MODE=update ;;
        --yerel) MODE=update; LOCAL=1 ;;
        --help|-h) usage ;;
        --duz) ANKAMON_DUZ=1 ;;
        *) die "Bilinmeyen seçenek: $arg (kullanım: install.sh [--update | --yerel] [--duz])" ;;
    esac
done

# Güncelleme bu dosyanın kendisini de yeniler; bash betiği okurken dosya değişmesin diye güncelleme
# geçici bir kopyadan yürütülür (kurulum dizini ortam değişkeniyle taşınır).
if [ "$MODE" = update ] && [ -z "${TIHA_MON_REEXEC:-}" ] && [ -f "${BASH_SOURCE[0]:-}" ]; then
    self_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
    copy=$(mktemp /tmp/ankamon-install.XXXXXX)
    cp "${BASH_SOURCE[0]}" "$copy"
    [ -f "$self_dir/docker-compose.yml" ] && export TIHA_MON_DIR="$self_dir"
    TIHA_MON_REEXEC=1 exec bash "$copy" "$@"
fi
trap on_exit EXIT
trap 'exit 130' INT TERM

# ------------------------------------------------------------------ MEB filtresi (HTTPS kesme)
# Okul ağlarındaki MEB filtresi GitHub, Docker Hub vb. HTTPS bağlantılarını kendi kök sertifikasıyla
# yeniden imzalar. Sistem bu köke güvenmiyorsa ne git ne de Docker imaj çekebilir. Bu durum TESPİT
# EDİLİRSE (yalnız o zaman) aşağıdaki MEB kökü sistemin güven deposuna eklenir; filtresiz ağlarda
# hiçbir şey yapılmaz. (Aynı kök depoda docker/rootfs/certs/meb-ca.crt — imaj içindeki kullanım için.)
MEB_CA='-----BEGIN CERTIFICATE-----
MIIDfzCCAmegAwIBAgIQYazX7ESZkLxDARAO7Iyu2jANBgkqhkiG9w0BAQsFADBS
MRIwEAYKCZImiZPyLGQBGRYCdHIxEzARBgoJkiaJk/IsZAEZFgNnb3YxFTATBgoJ
kiaJk/IsZAEZFgVtZWJjYTEQMA4GA1UEAxMHZmF0aWhjYTAeFw0xNjAzMDkxNTM2
MjVaFw0zNjAzMDkxNTQ2MjVaMFIxEjAQBgoJkiaJk/IsZAEZFgJ0cjETMBEGCgmS
JomT8ixkARkWA2dvdjEVMBMGCgmSJomT8ixkARkWBW1lYmNhMRAwDgYDVQQDEwdm
YXRpaGNhMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwV3KFFTIoP3Q
j99VEocbGVYbRfAZ7i/tVsjeC7cdNc4m5UJginq68Pwu5Mk32G2Dy1zBoOJYyXyo
nf/KWnaMrp7N/5gCBLw7rNoSS8AXhmMQCw7AECDdcJT4jNIB2xuKY6+xq0SeqhB6
ZohFM/NIP9mEk1pa1RcM3BE/X8qLPxgqnJHCqceuqaut/J/dErcNW1WYjG7REf8G
v+h9bs+IDp0QUtXOt1/117c2aaGPUshXS5Vy4y3D61nDLQBF2sW+kjnVT8nheCkQ
4v5x4Aa9tT7IZJnWAaAAdRl61dZ3c2x+Lawd/47Jzwf3xGAowSV70ctteJ3vYp4O
xkMUa7vYFQIDAQABo1EwTzALBgNVHQ8EBAMCAYYwDwYDVR0TAQH/BAUwAwEB/zAd
BgNVHQ4EFgQU/vlLQqALawQN3grbFGcX13fSWkowEAYJKwYBBAGCNxUBBAMCAQAw
DQYJKoZIhvcNAQELBQADggEBAIEjFGJQjxqvATP9Lhq4TkuWcc6Pa0Nnc/fKVgsC
LASiDlF5HogcktDSjapO6w+oT3bHvUnEJVsr2TwW0YrdHbuD/ZEsmZ6dYTTPxZtQ
TFPFroMr8yAOs2F+rUOc2wVCmd7GmSz4TWWCsltl5kNrlHZ9/0aGwV2EXwBfmM9z
b8c4THA24LukeCrEGRPVb2IX4ZmG/a6pF1lBuFo27kh2nz98sB4H5sJG5SozWBF/
sfiOV5hYvXQpheBG8HaiMzhjekKgL0rQLno0fgasjrZX3KMkCcxPPoiitu0AFkEB
jB12iv+M0D3N9kmIxeFN6yH7k9rtHUUuXWTSjSB99Fdv6qA=
-----END CERTIFICATE-----'
MEB_CA_INSTALLED=

ensure_tls() {
    # Filtre her adresi kesmeyebilir (2026-12-02: github.com geçti, get.docker.com kesildi): kurulumun eriştiği bütün
    # adresler yoklanır; herhangi biri sertifika hatası (60) verirse kesme var sayılır.
    local rc probe found= tmp
    for probe in https://github.com https://get.docker.com https://registry-1.docker.io/v2/ https://dl-cdn.alpinelinux.org; do
        rc=0
        curl -sS -o /dev/null --max-time 20 "$probe" 2>/dev/null || rc=$?
        [ "$rc" != 60 ] || { found=$probe; break; }   # 60: sertifika doğrulanamadı — başka her durumda dokunma
    done
    [ -n "$found" ] || return 0
    probe=$found
    tmp=$(mktemp)
    printf '%s\n' "$MEB_CA" > "$tmp"
    if ! curl -sS -o /dev/null --max-time 20 --cacert "$tmp" "$probe" 2>/dev/null; then
        rm -f "$tmp"
        warn "HTTPS sertifikası doğrulanamıyor ve MEB kökü de çözmüyor; ağ/saat ayarlarını denetleyin."
        return 0
    fi
    say "MEB filtresi HTTPS'i kesiyor: MEB kök sertifikası sistemin güven deposuna ekleniyor…"
    if [ -d /usr/local/share/ca-certificates ] && have update-ca-certificates; then
        as_root install -m 644 "$tmp" /usr/local/share/ca-certificates/meb-fatihca.crt
        as_root update-ca-certificates >/dev/null
    elif [ -d /etc/pki/ca-trust/source/anchors ] && have update-ca-trust; then
        as_root install -m 644 "$tmp" /etc/pki/ca-trust/source/anchors/meb-fatihca.crt
        as_root update-ca-trust
    else
        rm -f "$tmp"
        die "MEB kök sertifikası bu sistemde güven deposuna eklenemedi; elle ekleyip yeniden deneyin."
    fi
    rm -f "$tmp"
    MEB_CA_INSTALLED=1
}

# ------------------------------------------------------------------ Docker
install_docker() {
    say "Docker kuruluyor…"
    have apt-get || die "Docker kurulu değil ve bu sistemde apt yok. Docker'ı elle kurup betiği yeniden çalıştırın."
    as_root apt-get update -q
    # Önce Docker'ın kendi betiği; dağıtımı tanımazsa (ör. Pardus) dağıtımın paketine düş.
    # download.docker.com ara sıra geçici hata (503) verir (2026-12-02): bir kez daha denenir.
    if ! (curl -fsSL https://get.docker.com | as_root sh) && ! (sleep 15; curl -fsSL https://get.docker.com | as_root sh); then
        warn "get.docker.com betiği bu dağıtımda çalışmadı; dağıtım paketleri kuruluyor."
        as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y docker.io
    fi
    as_root systemctl enable --now docker
}

install_compose() {
    say "Docker Compose eklentisi kuruluyor…"
    # Sıra: Docker deposundaki eklenti → GitHub'daki sabit sürüm ($COMPOSE_VERSION) → dağıtımın docker-compose paketi
    # (Debian/Ubuntu/Pardus, docker.io ile gelir). Dağıtım paketi son çaredir: Debian 13'teki 2.26 iç içe değişken ifadesini
    # yanlış değerlendiriyordu (2026-12-02).
    compose_ok() { docker compose version >/dev/null 2>&1 || as_root docker compose version >/dev/null 2>&1; }
    if have apt-get && as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -q docker-compose-plugin >/dev/null 2>&1 \
        && compose_ok; then
        return
    fi
    local arch plugin_dir=/usr/local/lib/docker/cli-plugins
    case "$(uname -m)" in
        x86_64) arch=x86_64 ;;
        aarch64|arm64) arch=aarch64 ;;
        *) die "Desteklenmeyen mimari: $(uname -m)" ;;
    esac
    as_root mkdir -p "$plugin_dir"
    if as_root curl -fsSL --retry 3 -o "$plugin_dir/docker-compose.tmp" \
        "https://github.com/docker/compose/releases/download/$COMPOSE_VERSION/docker-compose-linux-$arch"; then
        as_root chmod +x "$plugin_dir/docker-compose.tmp"
        as_root mv "$plugin_dir/docker-compose.tmp" "$plugin_dir/docker-compose"
        compose_ok && return
    fi
    as_root rm -f "$plugin_dir/docker-compose.tmp"
    if have apt-get && as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -q docker-compose >/dev/null 2>&1 && compose_ok; then
        warn "Docker Compose dağıtım paketinden kuruldu (GitHub'dan indirilemedi)."
        return
    fi
    die "Docker Compose kurulamadı (github.com'a erişilemedi). İnternet bağlantısını ve saat ayarını denetleyip betiği yeniden çalıştırın."
}

ui_start
ui_step 1 2
UI_TASK="İşlemci, disk, bellek ve ağ denetimi"; ui_save
have curl || die "curl gerekli."
# İmaj yalnız 64 bit Intel/AMD (amd64) ve 64 bit ARM (arm64) için derlenebilir; 32 bit sistemde (ör. 32 bit Raspberry Pi OS)
# derleme çok sonra anlaşılmaz bir hatayla kırılırdı.
case "$(uname -m)" in
    x86_64) HOST_ARCH=amd64 ;;
    aarch64|arm64) HOST_ARCH=arm64 ;;
    *) die "Bu işlemci mimarisi ($(uname -m)) desteklenmiyor: 64 bit (amd64 ya da arm64) bir işletim sistemi gerekir." ;;
esac
[ "$(getconf LONG_BIT 2>/dev/null || echo 64)" = 64 ] \
    || die "İşletim sistemi 32 bit; Ankamon 64 bit işletim sistemi gerektirir (çekirdek 64 bit olsa da kullanıcı alanı 32 bit)."
# Disk: imaj (~3 GB) + derleme önbelleği + veri. Yer biterse derleme yarıda anlaşılmaz bir hatayla kırılır.
free_gb=$(df -Pk /var/lib 2>/dev/null | awk 'NR==2 {printf "%d", $4/1048576}')
if [ -n "$free_gb" ] && [ "$free_gb" -lt 6 ]; then
    die "Diskte yeterli boş yer yok (/var/lib: ${free_gb} GB boş, en az 6 GB gerekir; önerilen 20 GB ve üstü)."
elif [ -n "$free_gb" ] && [ "$free_gb" -lt 15 ]; then
    warn "Diskte ${free_gb} GB boş yer var; kurulum için yeter ama log ve sensör verisi için 20 GB ve üstü önerilir."
fi

# Bellek: imaj derlemesi (arayüz derleyicisi ~1,2 GB) ve çalışan yığın, 1–2 GB RAM'li sunucuda takassız (swap) bellek
# öldürücüsüne takılır. RAM + takas 3 GB'tan azsa eksik kadar (en çok 2 GB) kalıcı takas dosyası açılır; zaten yeterliyse
# ya da dosya sistemi takas dosyasını desteklemiyorsa (ör. btrfs) dokunulmaz.
ensure_swap() {
    local swapfile=/var/swap-ankamon mem_mb swap_mb need_mb
    grep -q "^$swapfile " /proc/swaps && return 0
    mem_mb=$(awk '/^MemTotal:/ {print int($2/1024)}' /proc/meminfo)
    swap_mb=$(awk '/^SwapTotal:/ {print int($2/1024)}' /proc/meminfo)
    need_mb=$((3072 - mem_mb - swap_mb))
    [ "$need_mb" -gt 256 ] || return 0
    [ "$need_mb" -le 2048 ] || need_mb=2048
    as_root rm -f "$swapfile"     # önceki kurulumdan kalan, etkin olmayan dosya yeniden oluşturulur
    say "Bellek az (RAM ${mem_mb} MB, takas ${swap_mb} MB): ${need_mb} MB takas dosyası açılıyor ($swapfile)…"
    if as_root fallocate -l "${need_mb}M" "$swapfile" 2>/dev/null || as_root dd if=/dev/zero of="$swapfile" bs=1M count="$need_mb" status=none; then
        as_root chmod 600 "$swapfile"
        if as_root mkswap "$swapfile" >/dev/null 2>&1 && as_root swapon "$swapfile" 2>/dev/null; then
            grep -q "^$swapfile " /etc/fstab || printf '%s none swap sw 0 0\n' "$swapfile" | as_root tee -a /etc/fstab >/dev/null
            return 0
        fi
    fi
    as_root rm -f "$swapfile"
    warn "Takas dosyası açılamadı; az bellekli sunucuda imaj derlemesi bellek yetersizliğinden kesilebilir."
}
ensure_swap || true
ensure_tls
ui_step 2 10
UI_TASK="Docker denetleniyor"; ui_save
have docker || install_docker
# Güven deposu az önce değiştiyse Docker servisi yeni kökü ancak yeniden başlayınca görür.
[ -z "$MEB_CA_INSTALLED" ] || as_root systemctl restart docker 2>/dev/null || true
docker compose version >/dev/null 2>&1 || as_root docker compose version >/dev/null 2>&1 || install_compose

# Docker'a erişimi olmayan kullanıcıda komutları sudo ile çalıştır.
if docker info >/dev/null 2>&1; then DOCKER=(docker); else DOCKER=(as_root docker); fi
"${DOCKER[@]}" info >/dev/null 2>&1 || die "Docker servisine erişilemiyor."
# Sunucu yeniden açıldığında (ör. elektrik kesintisi sonrası) yığın kendiliğinden kalksın.
as_root systemctl enable docker >/dev/null 2>&1 || warn "Docker açılışta başlayacak şekilde ayarlanamadı."

# ------------------------------------------------------------------ buildx (imaj derleyicisi)
# get.docker.com çalışmayınca (ör. MEB filtresi indirmeyi kesince) dağıtımın docker.io paketine düşülür; Debian 13'te onunla
# gelen buildx 0.13'tür. Compose ise GitHub'dan $COMPOSE_VERSION olarak gelir ve buildx $BUILDX_MIN+ ister: "compose build
# requires buildx 0.17 or later" ile derleme hiç başlamıyordu (Raspberry Pi 5, Debian 13 arm64, 2026-12-09). buildx eskiyse ya
# da yoksa sabit sürüm GitHub'dan /usr/local/lib/docker/cli-plugins'e indirilir: Docker bu dizini dağıtımın eklenti dizininden
# (/usr/libexec/docker/cli-plugins) önce arar. Docker'ın kendi paketleriyle kurulan sistemde buildx zaten yenidir; dokunulmaz.
buildx_version() { "${DOCKER[@]}" buildx version 2>/dev/null | awk '{print $2}' | sed 's/^v//; s/[+-].*//'; }
buildx_ok() {
    local v
    v=$(buildx_version)
    [ -n "$v" ] && [ "$(printf '%s\n' "$BUILDX_MIN" "$v" | sort -V | head -n 1)" = "$BUILDX_MIN" ]
}
ensure_buildx() {
    buildx_ok && return 0
    local old plugin_dir=/usr/local/lib/docker/cli-plugins
    old=$(buildx_version)
    say "Docker buildx ${old:-yok} (Compose $BUILDX_MIN+ ister): buildx $BUILDX_VERSION indiriliyor…"
    as_root mkdir -p "$plugin_dir"
    if as_root curl -fsSL --retry 3 -o "$plugin_dir/docker-buildx.tmp" \
        "https://github.com/docker/buildx/releases/download/$BUILDX_VERSION/buildx-$BUILDX_VERSION.linux-$HOST_ARCH"; then
        as_root chmod +x "$plugin_dir/docker-buildx.tmp"
        as_root mv "$plugin_dir/docker-buildx.tmp" "$plugin_dir/docker-buildx"
        buildx_ok && return 0
    fi
    as_root rm -f "$plugin_dir/docker-buildx.tmp"
    die "Docker buildx $BUILDX_MIN ya da üstü kurulamadı (şu an: ${old:-yok}; github.com'a erişilemedi). İnternet bağlantısını ve saat ayarını denetleyip betiği yeniden çalıştırın."
}
ensure_buildx

# ------------------------------------------------------------------ Docker imaj deposu (kesilen indirmeler)
# MEB filtresi bazı imaj katmanlarını içerik denetiminde yarıda bırakır (bağlantı açık kalır, veri gelmez). Docker'ın klasik
# deposu (overlay2) yeniden denemede katmanı KALDIĞI YERDEN sürdürür ve geçer; Docker 29'un yeni kurulumlarda varsayılanı olan
# containerd deposu her denemede baştan başlar ve aynı noktada takılır (ölçüm 2026-12-02, arm64 sınama sunucusu: clamav-debian katmanı
# hep ~6,5 MB'ta durdu, klasik depoda 214 sn'de indi). Bu yüzden Docker'da HENÜZ hiç imaj/konteyner yoksa (yeni kurulum)
# klasik depoya geçilir ve indirme deneme sayısı artırılır. İçinde imaj olan Docker'a ve elle yazılmış daemon.json'a dokunulmaz.
configure_docker_store() {
    local conf=/etc/docker/daemon.json
    "${DOCKER[@]}" info --format '{{.DriverStatus}}' 2>/dev/null | grep -q containerd.snapshotter || return 0
    [ -z "$("${DOCKER[@]}" images -aq 2>/dev/null)" ] && [ -z "$("${DOCKER[@]}" ps -aq 2>/dev/null)" ] || return 0
    if [ -s "$conf" ]; then
        warn "Docker containerd imaj deposunu kullanıyor ve $conf elle ayarlanmış; dokunulmadı. MEB ağında imaj indirme"
        warn "takılırsa bu dosyaya \"features\": {\"containerd-snapshotter\": false} ekleyip Docker'ı yeniden başlatın."
        return 0
    fi
    say "Docker imaj deposu klasik (overlay2) yapılıyor: kesilen indirmeler kaldığı yerden sürsün…"
    as_root mkdir -p /etc/docker
    printf '%s\n' '{ "features": { "containerd-snapshotter": false }, "max-download-attempts": 20 }' | as_root tee "$conf" >/dev/null
    as_root systemctl restart docker
    "${DOCKER[@]}" info >/dev/null 2>&1 || die "Docker yeniden başlatılamadı ($conf); dosyayı silip betiği yeniden çalıştırın."
}
configure_docker_store

# ------------------------------------------------------------------ Ad çözümü: mDNS (<ad>.local) ve LLMNR (<ad>)
# İstemciler sunucuya çoğunlukla https://<ad>.local ile ulaşır: Linux/macOS mDNS (Avahi, UDP 5353), Windows mDNS'in yanında
# LLMNR (UDP/TCP 5355; konteynerdeki llmnrd yanıtlar) ile sorar. İkisi de IPv4'te ve IPv6'da çalışır (kullanıcı isteği
# 2026-12-03): bazı ağlarda anahtar IPv4 mDNS yayınını (224.0.0.251) süzerken IPv6'yı (ff02::fb) geçiriyor (ölçüm 2026-12-01).
# Avahi varsayılan olarak adı TÜM arayüzlerden duyurur: Docker'ın sanal bağlantılarının (veth*, docker0, br-*) LAN'dan
# ulaşılamayan IPv6 adresleri de yayınlanır, tarayıcı o adreste takılıp kalırdı. Bu yüzden ad yalnız fiziksel ağ
# kartlarından (sysfs'te "device" bağı olanlar) duyurulur. Sunucuda IPv6 varsa (nginx [::]'de de dinler) A ve AAAA kayıtları
# iki taşıma üzerinden de yayımlanır: IPv6 mDNS ile soran istemci IPv4 adresini de öğrenir. IPv6 yoksa yalnız IPv4.
# Avahi yoksa hiçbir şey yapılmaz; ayar zaten doğruysa dosyaya dokunulmaz.
host_has_ipv6() {
    local d
    [ -e /proc/net/if_inet6 ] || return 1
    for d in /sys/class/net/*; do
        [ -e "$d/device" ] && ip -6 -o addr show dev "${d##*/}" 2>/dev/null | grep -q inet6 && return 0
    done
    return 1
}
physical_ifaces() {
    local d
    for d in /sys/class/net/*; do [ -e "$d/device" ] && printf '%s\n' "${d##*/}"; done
}
configure_avahi() {
    local conf=/etc/avahi/avahi-daemon.conf ifaces v6=no
    [ -f "$conf" ] || return 0
    ifaces=$(physical_ifaces | paste -sd, -)
    [ -n "$ifaces" ] || { warn "Fiziksel ağ kartı bulunamadı; Avahi ayarına dokunulmadı."; return 0; }
    host_has_ipv6 && v6=yes

    # anahtar=değer bölüm — publish-* anahtarları [publish], ötekiler [server] bölümündedir.
    local want="allow-interfaces=$ifaces server
use-ipv4=yes server
use-ipv6=$v6 server
publish-addresses=yes publish
publish-aaaa-on-ipv4=$v6 publish
publish-a-on-ipv6=$v6 publish"
    local have_now
    have_now=$(grep -E '^(allow-interfaces|use-ipv4|use-ipv6|publish-addresses|publish-aaaa-on-ipv4|publish-a-on-ipv6)=' "$conf" | sort)
    if [ "$have_now" != "$(printf '%s\n' "$want" | cut -d' ' -f1 | sort)" ]; then
        if [ "$v6" = yes ]; then
            say "Avahi (mDNS): $(hostname).local fiziksel kartlardan ($ifaces), IPv4 ve IPv6 ile duyurulacak…"
        else
            say "Avahi (mDNS): $(hostname).local fiziksel kartlardan ($ifaces) IPv4 ile duyurulacak (sunucuda IPv6 yok)…"
        fi
        as_root cp -n "$conf" "$conf.bak-ankamon"
        local line section key
        while read -r line section; do
            key=${line%%=*}
            if grep -qE "^#? *$key=" "$conf"; then
                as_root sed -i "s|^#\? *$key=.*|$line|" "$conf"
            elif grep -q "^\[$section\]" "$conf"; then
                as_root sed -i "/^\[$section\]/a $line" "$conf"
            else
                printf '\n[%s]\n%s\n' "$section" "$line" | as_root tee -a "$conf" >/dev/null
            fi
        done <<< "$want"
        as_root systemctl restart avahi-daemon 2>/dev/null || warn "avahi-daemon yeniden başlatılamadı."
    fi
    # Kurulu ama kapalı/devre dışı Avahi ad duyurmaz.
    as_root systemctl is-active --quiet avahi-daemon 2>/dev/null \
        || as_root systemctl enable --now avahi-daemon >/dev/null 2>&1 \
        || warn "avahi-daemon başlatılamadı (bkz. journalctl -u avahi-daemon); <ad>.local çözülmeyebilir."
}
# Avahi yoksa <ad>.local hiç duyurulmaz: kurulur (kullanıcı isteği 2026-12-01). 5353'ü başka bir servis dinliyorsa ya da
# paket yöneticisi apt değilse dokunulmaz; kurulum başarısız olsa da devam edilir (sunucuya IP adresiyle ulaşılır).
# Windows'un sorduğu LLMNR'ye konteynerdeki llmnrd yanıt verir (docker/rootfs/services/llmnr-yanitlayici.sh).
install_avahi() {
    [ ! -f /etc/avahi/avahi-daemon.conf ] || return 0
    have apt-get || { warn "Avahi kurulu değil; istemciler $(hostname).local yerine IP adresini kullanmalı."; return 0; }
    if have ss && ss -Hlun "sport = :5353" 2>/dev/null | grep -q .; then return 0; fi
    say "Avahi (mDNS) kuruluyor: ağdaki bilgisayarlar sunucuyu $(hostname).local adıyla bulsun…"
    as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -q avahi-daemon >/dev/null 2>&1 \
        || warn "Avahi kurulamadı; istemciler sunucuya IP adresiyle bağlanabilir."
    as_root systemctl enable --now avahi-daemon >/dev/null 2>&1 || true
}

# Sıcaklık sensörleri (kullanıcı isteği 2026-12-20): alt çubuktaki işlemci, disk ve anakart sıcaklıkları ana makinenin çekirdek
# sürücülerinden okunur (worker serversensors.py; konteyner /sys'i paylaşır). lm-sensors kurulur, sürücüler yüklenir ve açılışta
# yüklenecek biçimde /etc/modules-load.d/ankamon-sensors.conf'a yazılır: drivetemp (SATA disk), işlemcinin sürücüsü ve
# sensors-detect'in bulduğu anakart yongası. NVMe diskin ve ARM kartlarının sürücüsü çekirdekte hazırdır. Sanal makinede gerçek
# sensör olmadığından atlanır; sensör bulunamaması kurulumu durdurmaz.
configure_sensors() {
    local conf=/etc/modules-load.d/ankamon-sensors.conf mods="drivetemp" found="" m loaded=""
    if have systemd-detect-virt && systemd-detect-virt -q 2>/dev/null; then return 0; fi
    if ! have sensors && [ ! -x /usr/sbin/sensors-detect ] && have apt-get; then
        say "Sıcaklık sensörü araçları (lm-sensors) kuruluyor…"
        as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -q lm-sensors </dev/null >/dev/null 2>&1 \
            || warn "lm-sensors kurulamadı; anakart sıcaklığı görünmeyebilir."
    fi
    case "$(uname -m)" in
        x86_64|amd64|i?86)
            if grep -q GenuineIntel /proc/cpuinfo; then mods="$mods coretemp"; fi
            if grep -q AuthenticAMD /proc/cpuinfo; then mods="$mods k10temp"; fi
            if [ -f "$conf" ]; then
                # Önceki kurulumda bulunanlar: donanım her güncellemede yeniden taranmaz (yeniden taramak için dosyayı silin).
                found=$(grep -v '^#' "$conf" | tr '\n' ' ') || found=""
            elif [ -x /usr/sbin/sensors-detect ]; then
                # --auto yalnız güvenli soruları varsayılanla yanıtlar; bulunan sürücüler "#----cut here----" arasında listelenir.
                found=$(as_root /usr/sbin/sensors-detect --auto </dev/null 2>/dev/null \
                    | awk '/^#----cut here----/{on=!on; next} on && /^[a-z0-9_-]+$/ {print}' | sort -u | tr '\n' ' ') || found=""
            fi
            mods="$mods $found" ;;
    esac
    # shellcheck disable=SC2086 # sürücü listesi bilerek bölünür
    for m in $(printf '%s\n' $mods | awk 'NF && !seen[$0]++'); do
        if as_root modprobe "$m" >/dev/null 2>&1; then loaded="$loaded$m"$'\n'; fi
    done
    if [ -n "$loaded" ]; then
        printf '# ankamon (install.sh): sunucu sicaklik sensorleri\n%s' "$loaded" | as_root tee "$conf" >/dev/null
    fi
    return 0
}

# Sunucuda güvenlik duvarı (ufw ya da firewalld) etkinse ad çözümü sorguları içeri alınır: mDNS 5353/udp, LLMNR 5355/udp ve
# 5355/tcp (IPv4 ve IPv6; iki araç da kuralı iki aileye birden uygular). Etkin duvar yoksa ya da kural varsa dokunulmaz.
configure_name_firewall() {
    if have ufw && as_root ufw status 2>/dev/null | grep -q '^Status: active'; then
        local rule rules
        rules=$(as_root ufw status 2>/dev/null)
        for rule in 5353/udp 5355/udp 5355/tcp; do
            printf '%s\n' "$rules" | grep -q "^$rule .*ALLOW" && continue
            say "Güvenlik duvarı (ufw): ad çözümü için $rule açılıyor…"
            as_root ufw allow "$rule" comment 'ankamon: ad cozumu (mDNS/LLMNR)' >/dev/null 2>&1 \
                || as_root ufw allow "$rule" >/dev/null 2>&1 || warn "ufw kuralı eklenemedi: $rule"
        done
    fi
    if have firewall-cmd && as_root firewall-cmd --state >/dev/null 2>&1; then
        local changed= port
        as_root firewall-cmd --permanent --query-service=mdns >/dev/null 2>&1 \
            || { as_root firewall-cmd --permanent --add-service=mdns >/dev/null && changed=1; }
        for port in 5355/udp 5355/tcp; do
            as_root firewall-cmd --permanent --query-port="$port" >/dev/null 2>&1 \
                || { as_root firewall-cmd --permanent --add-port="$port" >/dev/null && changed=1; }
        done
        if [ -n "$changed" ]; then
            say "Güvenlik duvarı (firewalld): ad çözümü için mDNS ve 5355 (LLMNR) açıldı."
            as_root firewall-cmd --reload >/dev/null 2>&1 || warn "firewalld yeniden yüklenemedi."
        fi
    fi
}

# ------------------------------------------------------------------ Ağlar arası yalıtım
# Sunucu tahta ağına ve idari ağa ayrı kartlarla bağlı olabilir; bu ağlar switch'te yalıtılmıştır ve
# sunucu bu yalıtımı delmemelidir. Docker ip_forward'ı açar; bugün FORWARD zincirinin DROP politikası
# (Docker'ın koyduğu) korur, ama buna güvenilmez: fiziksel kartlar arasında yönlendirme kendi nftables
# tablomuzla açıkça düşürülür (Docker köprüleri — derleme/yardımcı konteynerler — muaf). Ankamon host
# ağında çalıştığı için yönlendirmeye hiç ihtiyaç duymaz. Ayrıca: aynı ağdaki iki kart birbirinin IP'si
# için ARP yanıtı vermesin (ARP flux) ve sunucu ICMP yönlendirme bildirimi (redirect) göndermesin.
# Kaldırmak için: sudo systemctl disable --now ankamon-netguard
configure_netguard() {
    # Eski ad (tiha-mon) artıklarını temizle — yeniden adlandırma göçü; --update'te eski unit/tablo/dosya kalmasın.
    if [ -e /etc/systemd/system/tihamon-netguard.service ] || [ -e /etc/tihamon/netguard.nft ] || [ -e /etc/sysctl.d/90-tihamon-net.conf ]; then
        as_root systemctl disable --now tihamon-netguard 2>/dev/null || true
        as_root rm -f /etc/systemd/system/tihamon-netguard.service /etc/tihamon/netguard.nft /etc/sysctl.d/90-tihamon-net.conf
        as_root rmdir /etc/tihamon 2>/dev/null || true
        [ -n "$(command -v nft || true)" ] && as_root nft delete table inet tihamon_guard 2>/dev/null || true
        as_root systemctl daemon-reload 2>/dev/null || true
    fi
    local sysctl_conf=/etc/sysctl.d/90-ankamon-net.conf
    local want_sysctl="# ankamon (install.sh): ARP yanıtı yalnız adresin sahibi karttan; ICMP redirect yok.
net.ipv4.conf.all.arp_ignore = 1
net.ipv4.conf.default.arp_ignore = 1
net.ipv4.conf.all.arp_announce = 2
net.ipv4.conf.default.arp_announce = 2
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.default.send_redirects = 0"
    if [ "$(cat "$sysctl_conf" 2>/dev/null)" != "$want_sysctl" ]; then
        printf '%s\n' "$want_sysctl" | as_root tee "$sysctl_conf" >/dev/null
        as_root sysctl -q -p "$sysctl_conf" >/dev/null || warn "Ağ sysctl ayarları uygulanamadı."
    fi

    local nft
    nft=$(command -v nft || true)
    if [ -z "$nft" ] && have apt-get; then
        as_root apt-get install -y -q nftables >/dev/null 2>&1 || true
        nft=$(command -v nft || true)
    fi
    [ -n "$nft" ] || { warn "nft bulunamadı; ağlar arası yönlendirme yalnız Docker'ın FORWARD politikasıyla engelli."; return 0; }

    local rules=/etc/ankamon/netguard.nft unit=/etc/systemd/system/ankamon-netguard.service
    local want_rules='# ankamon (install.sh): fiziksel ağ kartları arasında IP yönlendirmesi yok (tahta ağı <-> idari ağ).
# Docker köprüleri (docker0, br-*) muaf: derleme ve yardımcı konteynerler dışarı çıkabilsin.
table inet ankamon_guard
delete table inet ankamon_guard
table inet ankamon_guard {
    chain forward {
        type filter hook forward priority filter - 10; policy accept;
        iifname "docker0" accept
        iifname "br-*" accept
        oifname "docker0" accept
        oifname "br-*" accept
        counter drop
    }
}'
    local want_unit="[Unit]
Description=ankamon: ağ kartları arası yönlendirme engeli
After=network-pre.target
Wants=network-pre.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=$nft -f $rules
ExecStop=$nft delete table inet ankamon_guard

[Install]
WantedBy=multi-user.target"
    if [ "$(cat "$rules" 2>/dev/null)" != "$want_rules" ] || [ "$(cat "$unit" 2>/dev/null)" != "$want_unit" ]; then
        say "Ağlar arası yalıtım: fiziksel kartlar arasında yönlendirme engelleniyor (ankamon-netguard)…"
        as_root mkdir -p /etc/ankamon
        printf '%s\n' "$want_rules" | as_root tee "$rules" >/dev/null
        printf '%s\n' "$want_unit" | as_root tee "$unit" >/dev/null
        as_root systemctl daemon-reload
    fi
    as_root systemctl enable ankamon-netguard >/dev/null 2>&1 || true
    as_root systemctl restart ankamon-netguard || warn "ankamon-netguard başlatılamadı (bkz. journalctl -u ankamon-netguard)."
}

# ------------------------------------------------------------------ Kaynak kod
ui_step 2 24
UI_TASK="Kaynak kod denetleniyor"; ui_save
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || true)"
if [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/docker-compose.yml" ]; then
    INSTALL_DIR="$SCRIPT_DIR"     # betik bir kurulum/çalışma dizininden çalıştırıldı
fi

if [ ! -f "$INSTALL_DIR/docker-compose.yml" ]; then
    [ "$MODE" = install ] || die "$INSTALL_DIR altında kurulum yok; önce --update OLMADAN kurun."
    have git || as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y git
    say "Kaynak kod indiriliyor: $REPO_URL → $INSTALL_DIR"
    if [ -n "$(as_root ls -A "$INSTALL_DIR" 2>/dev/null)" ]; then
        # Dizin var ama kurulum yok: önceki kurulumdan kalan ankamon-hostctl birimi her açılışta <dizin>/data/hostctl'i yeniden
        # oluşturuyor; /opt/ankamon silinip yeniden kurulunca "git clone" dolu dizine klonlayamıyordu (2026-12-11). Kod yerinde
        # indirilir: data/ ve .env depo dışında (.gitignore) olduğundan dokunulmaz.
        say "$INSTALL_DIR boş değil (ör. önceki kurulumdan data/); kod yerinde indiriliyor…"
        as_root git -C "$INSTALL_DIR" init -q
        as_root git -C "$INSTALL_DIR" remote remove origin 2>/dev/null || true
        as_root git -C "$INSTALL_DIR" remote add origin "$REPO_URL"
        as_root git -C "$INSTALL_DIR" fetch -q --depth 1 origin "$BRANCH"
        as_root git -C "$INSTALL_DIR" checkout -q -B "$BRANCH" FETCH_HEAD
        as_root git -C "$INSTALL_DIR" branch -q --set-upstream-to="origin/$BRANCH" "$BRANCH" 2>/dev/null || true
    else
        as_root git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$INSTALL_DIR"
    fi
elif [ "$MODE" = install ]; then
    say "Mevcut kurulum bulundu: $INSTALL_DIR (kod güncellemek için: $INSTALL_DIR/install.sh --update)"
fi
cd "$INSTALL_DIR"
# Dizin başka kullanıcıya aitse (ör. /opt altında) dosya işlemleri root ile yapılır.
if [ -w . ]; then run() { "$@"; }; else run() { as_root "$@"; }; fi
git_() { run git -c safe.directory="$INSTALL_DIR" "$@"; }
# stdin kapalı: "curl … | bash" ile çalışırken docker betiğin kalanını stdin'den yutmasın.
compose() { "${DOCKER[@]}" compose "$@" </dev/null; }
stack_running() { [ -n "$(compose ps -q 2>/dev/null)" ]; }

OLD_REV=
NEW_REV=
if [ "$MODE" = update ]; then
    [ -d .git ] || die "$INSTALL_DIR bir git deposu değil; --update yalnız install.sh ile kurulmuş dizinlerde çalışır."
    # Depodaki dosyalar elle değiştirilmişse ÜZERİNE YAZILMAZ: kullanıcı bilerek karar versin.
    changed=$(git_ status --porcelain --untracked-files=no)
    if [ -n "$changed" ]; then
        printf '%s\n' "$changed" >&2
        die "Yukarıdaki dosyalar bu sunucuda elle değiştirilmiş; güncelleme bunları silerdi. Değişiklikleri geri alın (git -C $INSTALL_DIR checkout -- .) ya da başka yere kaydedip yeniden deneyin."
    fi
    OLD_REV=$(git_ rev-parse HEAD)
    if [ -n "$LOCAL" ]; then
        NEW_REV=$OLD_REV
        say "Yerel yeniden derleme: kod uzaktan alınmıyor; imaj şimdiki kodla (eklentiler dahil) yeniden derlenecek."
    else
        say "Yeni sürüm denetleniyor ($BRANCH)…"
        git_ fetch --depth 1 origin "$BRANCH"
        NEW_REV=$(git_ rev-parse FETCH_HEAD)
        if [ "$OLD_REV" = "$NEW_REV" ]; then
            say "Kod zaten güncel ($(git_ log -1 --format='%h %s' HEAD)); imaj ve servisler denetleniyor."
        fi
    fi
fi

# ------------------------------------------------------------------ .env (kuruluma özel ayarlar)
random() { head -c 48 /dev/urandom | od -An -tx1 | tr -d ' \n' | cut -c1-"$1"; }
env_value() { grep "^$1=" .env | head -n 1 | cut -d= -f2-; }

prepare_env() {
    if [ ! -f .env ]; then
        say ".env oluşturuluyor (varsayılan ayarlar + rastgele parolalar)…"
        run cp .env.example .env
        run chmod 600 .env
    else
        # Yönetici hesabı etapadmin → ankamon (2026-12-01): ayarın değeri korunur.
        grep -q '^ANKAMON_ADMIN_PASSWORD=' .env || run sed -i 's/^ETAPADMIN_PASSWORD=/ANKAMON_ADMIN_PASSWORD=/' .env
        # Yeni sürümde eklenen ayarlar varsayılan değerleriyle sona eklenir; mevcut değerlere dokunulmaz.
        local key line added=""
        while IFS= read -r line; do
            key=${line%%=*}
            grep -q "^$key=" .env || { printf '%s\n' "$line" | run tee -a .env >/dev/null; added="$added $key"; }
        done < <(grep -E '^[A-Z0-9_]+=' .env.example)
        [ -z "$added" ] || say ".env'ye yeni ayarlar eklendi:$added"
    fi
    NEW_ADMIN_PASSWORD=
    local k value
    for k in POSTGRES_PASSWORD PG_GRAFANA_PASSWORD PG_READONLY_PASSWORD GRAFANA_ADMIN_PASSWORD ANKAMON_ADMIN_PASSWORD; do
        if grep -q "^$k=\$" .env; then
            if [ "$k" = ANKAMON_ADMIN_PASSWORD ]; then value=$(random 12); NEW_ADMIN_PASSWORD=$value; else value=$(random 36); fi
            run sed -i "s|^$k=\$|$k=$value|" .env
        fi
    done
    # Parolayı kurulum ürettiyse işaretlenir (AuthApi::initialPassword): girişteki «kurulumdaki rastgele parolayı değiştirin»
    # sorusu yalnız bu durumda çıkar — elle yazılmış parolada yanlış uyarı vermesin (kullanıcı isteği 2026-12-10).
    if [ -n "$NEW_ADMIN_PASSWORD" ]; then
        if grep -q '^ANKAMON_ADMIN_PASSWORD_GENERATED=' .env; then
            run sed -i 's/^ANKAMON_ADMIN_PASSWORD_GENERATED=.*/ANKAMON_ADMIN_PASSWORD_GENERATED=1/' .env
        else
            printf 'ANKAMON_ADMIN_PASSWORD_GENERATED=1\n' | run tee -a .env >/dev/null
        fi
    fi
    # İmajın derleneceği mimari (Dockerfile ANKAMON_ARCH); sunucu değiştirilip veri taşınmışsa da doğru değer yazılır.
    if [ "$(env_value ANKAMON_ARCH)" != "$HOST_ARCH" ]; then
        if grep -q '^ANKAMON_ARCH=' .env; then
            run sed -i "s/^ANKAMON_ARCH=.*/ANKAMON_ARCH=$HOST_ARCH/" .env
        else
            printf 'ANKAMON_ARCH=%s\n' "$HOST_ARCH" | run tee -a .env >/dev/null
        fi
    fi
    if grep -q '^BOARD_SSH_PASSWORD=$' .env; then
        warn "Cihazlara SSH erişim parolası (.env → BOARD_SSH_PASSWORD) boş. Kurulumdan sonra arayüzde Ayarlar'dan girebilirsiniz."
    fi
}

# ------------------------------------------------------------------ Güncelleme öncesi yedek
# Çalışan sistemden veritabanı yedeği (kullanıcılar, tahtalar, ayarlar, Grafana; log/sensör ham verisi
# hariç — o veri data/ altında yerinde kalır, ayrıca günlük tam yedek alınır). Yedek alınamazsa
# güncelleme yapılmaz. Son PRE_UPDATE_KEEP adet saklanır.
pre_update_backup() {
    stack_running || { warn "Sistem çalışmıyor; güncelleme öncesi yedek atlandı (veriler data/ altında yerinde)."; return 0; }
    # Yedeğe dönüş sürerken (Sistem ▸ Yedekler) konteyner değişirse iş yarıda kalır.
    if grep -qE '"evre": "(hazirlik|takas|acilis)"' "$INSTALL_DIR/data/restore/gunluk.json" 2>/dev/null; then
        die "Ankamon şu an bir yedeğe dönüyor; güncelleme yapılmadı. Bitince (Sistem ▸ Yedekler) yeniden deneyin."
    fi
    local ts dir=/data/backups
    ts=$(date +%Y%m%d-%H%M%S)
    say "Güncelleme öncesi yedek alınıyor: data/backups/pre-update-$ts-*.dump"
    compose exec -T ankamon sh -c "
        set -e
        export PGHOST=127.0.0.1 PGUSER=ankamon PGPASSWORD=\"\$POSTGRES_PASSWORD\"
        mkdir -p $dir
        pg_dump -Fc -Z 6 -d ankamon --exclude-table-data='_timescaledb_internal.*' -f $dir/pre-update-$ts-ankamon.dump.tmp
        pg_dump -Fc -Z 6 -d grafana -f $dir/pre-update-$ts-grafana.dump.tmp
        for f in $dir/pre-update-$ts-*.dump.tmp; do chmod 600 \"\$f\"; mv \"\$f\" \"\${f%.tmp}\"; done
        ls -1t $dir/pre-update-*-ankamon.dump | tail -n +$((PRE_UPDATE_KEEP + 1)) | while read -r f; do
            rm -f \"\$f\" \"\${f%-ankamon.dump}-grafana.dump\"
        done
    " || die "Güncelleme öncesi yedek alınamadı; güncelleme yapılmadı (sistem olduğu gibi çalışıyor)."
}

# ------------------------------------------------------------------ Port denetimi (yalnız ilk başlatma)
check_ports() {
    HTTP_PORT=$(env_value HTTP_PORT); HTTP_PORT=${HTTP_PORT:-80}
    SYSLOG_PORT=$(env_value SYSLOG_PORT); SYSLOG_PORT=${SYSLOG_PORT:-514}
    HTTPS_PORT=$(env_value HTTPS_PORT); HTTPS_PORT=${HTTPS_PORT:-443}
    CAST_RTSP_PORT=$(env_value CAST_RTSP_PORT); CAST_RTSP_PORT=${CAST_RTSP_PORT:-8554}
    stack_running && return 0
    local port
    port_busy() { have ss && ss -Htln "sport = :$1" 2>/dev/null | grep -q .; }
    for port in "$HTTP_PORT" "$SYSLOG_PORT" "$CAST_RTSP_PORT" $([ "$HTTPS_PORT" = 0 ] || echo "$HTTPS_PORT"); do
        if port_busy "$port"; then
            die "$port numaralı port başka bir servis tarafından kullanılıyor. O servisi durdurun ya da $INSTALL_DIR/.env içinde portu değiştirip betiği yeniden çalıştırın."
        fi
    done
}

wait_healthy() {
    local _
    for _ in $(seq 1 80); do
        curl -fsS -o /dev/null "http://127.0.0.1:$HTTP_PORT/api/health" 2>/dev/null && return 0
        sleep 3
    done
    return 1
}

# ------------------------------------------------------------------ Eklentiler (ext/<ad>/)
# Her eklenti ext/<ad>/ altında ayrı bir git deposudur (bu depoya girmez, bkz. ext/README.md). --update çekirdekle birlikte
# eklentileri de izledikleri dalın son hâline getirir (kullanıcı isteği 2026-12-11: «update'ten sonra GitHub main kodları
# çalışan kopyada koşmalı» — önceden yalnız çekirdek güncelleniyor, imaj eklentilerin eski kopyasıyla derleniyordu). Kural
# çekirdekle aynı: elle değiştirilmiş eklentinin üzerine yazılmaz (uyarıyla atlanır), yalnız ileri sarma (fast-forward) yapılır.
# Özel (private) eklenti depoları çoğu kurulumda SSH adresiyle klonlanmıştır ve root'un GitHub anahtarı yoktur: root ile
# alınamazsa betiği sudo ile çalıştıran kullanıcının SSH anahtarlarıyla yeniden denenir. Alınamayan eklenti güncellemeyi
# durdurmaz, uyarı verilir. Derleme ya da açılış başarısız olursa güncellenen eklentiler de önceki sürümlerine döner (EXT_OLD).
EXT_OLD=()
ext_git() { local d=$1; shift; run git -c safe.directory="$d" -C "$d" "$@"; }
ext_fetch() {
    local d=$1 home key keys=()
    GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15" ext_git "$d" fetch -q origin >/dev/null 2>&1 && return 0
    [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ] || return 1
    home=$(getent passwd "$SUDO_USER" | cut -d: -f6)
    for key in "$home/.ssh/id_ed25519" "$home/.ssh/id_ecdsa" "$home/.ssh/id_rsa"; do [ -r "$key" ] && keys+=(-i "$key"); done
    [ ${#keys[@]} -gt 0 ] || return 1
    GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15 -o IdentitiesOnly=yes ${keys[*]} -o UserKnownHostsFile=$home/.ssh/known_hosts -o StrictHostKeyChecking=accept-new" \
        ext_git "$d" fetch -q origin >/dev/null 2>&1
}
update_extensions() {
    local d name old new upstream summary=""
    for d in "$INSTALL_DIR"/ext/*/; do
        d=${d%/}; name=${d##*/}
        [ -d "$d/.git" ] || continue
        if [ -n "$(ext_git "$d" status --porcelain --untracked-files=no 2>/dev/null)" ]; then
            warn "Eklenti «$name» bu sunucuda elle değiştirilmiş; güncellenmedi (git -C $d status)."; continue
        fi
        upstream=$(ext_git "$d" rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null) \
            || { warn "Eklenti «$name» bir uzak dalı izlemiyor; güncellenmedi."; continue; }
        if ! ext_fetch "$d"; then
            warn "Eklenti «$name» GitHub'dan alınamadı (erişim ya da ağ); eski sürümüyle derlenecek."; continue
        fi
        old=$(ext_git "$d" rev-parse HEAD); new=$(ext_git "$d" rev-parse "$upstream")
        [ "$old" != "$new" ] || continue
        if ! ext_git "$d" merge -q --ff-only "$upstream" >/dev/null 2>&1; then
            warn "Eklenti «$name» ileri sarılamadı (yerelde başka commit'ler var); güncellenmedi."; continue
        fi
        EXT_OLD+=("$d $old")
        summary="$summary $name ($(ext_git "$d" log -1 --format=%h "$old") → $(ext_git "$d" log -1 --format=%h HEAD))"
    done
    if [ -n "$summary" ]; then say "Eklentiler güncellendi:$summary"; else say "Eklentiler güncel."; fi
}
# Kod değişti mi (çekirdek ya da eklenti): geri dönüş yalnız o zaman anlamlı.
code_changed() { [ "$OLD_REV" != "$NEW_REV" ] || [ ${#EXT_OLD[@]} -gt 0 ]; }
rollback_code() {
    local e
    [ "$OLD_REV" = "$NEW_REV" ] || git_ reset -q --hard "$OLD_REV"
    for e in "${EXT_OLD[@]}"; do ext_git "${e%% *}" reset -q --hard "${e##* }"; done
}

# ------------------------------------------------------------------ Akış
if [ "$MODE" = update ]; then
    pre_update_backup
    if [ "$OLD_REV" != "$NEW_REV" ]; then
        say "Kod güncelleniyor: $(git_ log -1 --format='%h' "$OLD_REV") → $(git_ log -1 --format='%h %s' "$NEW_REV")"
        # .env ve data/ depo dışındadır (.gitignore) — reset onlara dokunmaz.
        git_ reset -q --hard "$NEW_REV"
    fi
    [ -n "$LOCAL" ] || update_extensions
fi
prepare_env
check_ports

# ------------------------------------------------------------------ Bilgisayar adı yardımcısı (ankamon-hostctl)
# Ayarlar ▸ Ağ'da sunucunun bilgisayar adı değiştirilebilir (kullanıcı isteği 2026-11-26). Konteynerin kendi UTS ad alanı
# vardır; host'un adını, /etc/hosts'u ve Avahi'yi (<ad>.local duyurusu) yalnız host değiştirebilir. Konteynerdeki root
# netif-ops servisi isteği <DATA_DIR>/hostctl/request dosyasına yazar; bu systemd path birimi tetiklenir, yardımcı adı KATI
# doğrular (RFC 1123 etiketi, küçük harf, ≤63), uygular, sonucu result'a yazar. Yardımcı açılışta da çalışır ve host'un
# güncel adını current'a yazar (Ankamon adı buradan okur; dosya yoksa ad arayüzde değiştirilemez).
# Kontrollü kapatma (Sistem ▸ Kapat, kullanıcı isteği 2026-12-09): Ankamon servislerini ve veritabanını temiz kapattıktan sonra
# <DATA_DIR>/hostctl/power'a "poweroff <boot_id>" yazar; yardımcı YALNIZ kimlik bu açılışınkiyle eşleşirse bilgisayarı kapatır
# (kapanırken diske kalmış istek sonraki açılışta yeniden kapatamaz), sonucu power-result'a yazar. Desteklediği işler features'ta.
# Kaldırmak için: sudo systemctl disable --now ankamon-hostctl.path ankamon-hostctl.service
configure_hostctl() {
    local data_dir dir helper=/usr/local/sbin/ankamon-hostctl
    local path_unit=/etc/systemd/system/ankamon-hostctl.path svc_unit=/etc/systemd/system/ankamon-hostctl.service
    have systemctl || { warn "systemd yok; bilgisayar adı arayüzden değiştirilemeyecek."; return 0; }
    data_dir=$(env_value DATA_DIR); data_dir=${data_dir:-./data}
    case "$data_dir" in /*) ;; *) data_dir="$INSTALL_DIR/${data_dir#./}" ;; esac
    dir="$data_dir/hostctl"
    local want_helper
    want_helper='#!/bin/sh
# ankamon (install.sh): Ayarlar ▸ Ağ ▸ Bilgisayar adı ve Sistem ▸ Kapat güç kapatma isteğini uygular. $1 = <DATA_DIR>/hostctl.
set -u
# Türkçe yerel ayarda (LC_CTYPE=tr_TR) grep [a-z] "i"yi kapsamaz: "istiklal" gibi adlar geçersiz sayılıyordu.
export LC_ALL=C
D=$1
I=${2:-}
mkdir -p "$D" && chmod 755 "$D"
if [ -f "$D/request" ]; then
    name=$(head -n 1 "$D/request"); rm -f "$D/request"
    if echo "$name" | grep -Eq "^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\$"; then
        if command -v hostnamectl >/dev/null 2>&1 && hostnamectl set-hostname "$name" 2>/dev/null; then :; else
            printf "%s\n" "$name" > /etc/hostname && hostname "$name"
        fi
        if grep -q "^127\.0\.1\.1[[:space:]]" /etc/hosts; then
            sed -i "s/^127\.0\.1\.1[[:space:]].*/127.0.1.1\t$name/" /etc/hosts
        else
            printf "127.0.1.1\t%s\n" "$name" >> /etc/hosts
        fi
        systemctl try-restart avahi-daemon 2>/dev/null || true
        if [ "$(hostname)" = "$name" ]; then res=ok; else res="hata: ad uygulanamadı (şu an: $(hostname))"; fi
    else
        res="hata: geçersiz ad"
    fi
    printf "%s\n" "$res" > "$D/result.tmp" && mv "$D/result.tmp" "$D/result"
fi
hostname > "$D/current.tmp" && chmod 644 "$D/current.tmp" && mv "$D/current.tmp" "$D/current"
printf "hostname poweroff helper\n" > "$D/features.tmp" && chmod 644 "$D/features.tmp" && mv "$D/features.tmp" "$D/features"
if [ -f "$D/power" ]; then
    act=""; bid=""
    read -r act bid rest < "$D/power" || true
    rm -f "$D/power"
    if [ "$act" = poweroff ] && [ -n "$bid" ] && [ "$bid" = "$(cat /proc/sys/kernel/random/boot_id)" ]; then
        printf "ok\n" > "$D/power-result.tmp" && mv "$D/power-result.tmp" "$D/power-result"
        sync
        systemctl --no-block poweroff
    else
        printf "hata: geçersiz ya da eski güç isteği\n" > "$D/power-result.tmp" && mv "$D/power-result.tmp" "$D/power-result"
    fi
fi
# Güncelleme yardımcısını kur/yenile (arayüz isteği; kullanıcı isteği 2026-12-14 — son kullanıcı sunucuda komut çalıştıramaz).
if [ -f "$D/helper-request" ]; then
    rm -f "$D/helper-request"
    if [ -n "$I" ] && [ -f "$I/scripts/ankamon-yardimci-kur.sh" ] && bash "$I/scripts/ankamon-yardimci-kur.sh" "$I" "$D" >"$D/helper-install.log" 2>&1; then
        res=ok
    else
        res="hata: güncelleme yardımcısı kurulamadı"
    fi
    printf "%s\n" "$res" > "$D/helper-result.tmp" && mv "$D/helper-result.tmp" "$D/helper-result"
fi'
    local want_path="[Unit]
Description=ankamon: bilgisayar adı değiştirme ve güç kapatma isteği (Ayarlar ▸ Ağ, Sistem ▸ Kapat)

[Path]
PathExists=$dir/request
PathExists=$dir/power
PathExists=$dir/helper-request

[Install]
WantedBy=paths.target"
    local want_svc="[Unit]
Description=ankamon: bilgisayar adı ve güç yardımcısı (hostname, /etc/hosts, Avahi, kontrollü kapatma)

[Service]
Type=oneshot
ExecStart=$helper $dir $INSTALL_DIR

[Install]
WantedBy=multi-user.target"
    as_root mkdir -p "$dir"
    if [ "$(cat "$helper" 2>/dev/null)" != "$want_helper" ] || [ "$(cat "$path_unit" 2>/dev/null)" != "$want_path" ] \
        || [ "$(cat "$svc_unit" 2>/dev/null)" != "$want_svc" ]; then
        say "Bilgisayar adı yardımcısı kuruluyor (ankamon-hostctl — Ayarlar ▸ Ağ)…"
        printf '%s\n' "$want_helper" | as_root tee "$helper" >/dev/null
        as_root chmod 755 "$helper"
        printf '%s\n' "$want_path" | as_root tee "$path_unit" >/dev/null
        printf '%s\n' "$want_svc" | as_root tee "$svc_unit" >/dev/null
        as_root systemctl daemon-reload
    fi
    as_root systemctl enable ankamon-hostctl.service ankamon-hostctl.path >/dev/null 2>&1 || true
    as_root systemctl start ankamon-hostctl.service >/dev/null 2>&1 || true
    as_root systemctl restart ankamon-hostctl.path || warn "ankamon-hostctl.path başlatılamadı (bkz. journalctl -u ankamon-hostctl)."
}

# ------------------------------------------------------------------ Güncelleme yardımcısı (ankamon-update)
# Sistem ▸ Güncelle (kullanıcı isteği 2026-12-12): arayüz yeni sürüm olup olmadığını gösterir ve yöneticinin isteğiyle
# Ankamon'u ve eklentileri uzak depodan güncelleyip canlıya alır. Konteyner depoyu ve git'i göremez; istek <DATA_DIR>/hostctl/
# update-request dosyasına (netif-ops yazar) düşer, systemd ankamon-update.path yardımcıyı (scripts/ankamon-update-host.sh)
# çalıştırır: denetim → update-status, güncelleme → install.sh --update (günlük update.log, durum update-run). ankamon-update.timer
# her gün yeni sürümü denetler. Yardımcı betik çalışırken değişirse bozulmasın diye yeni dosya olarak (mv) yerleştirilir.
# Kaldırmak için: sudo systemctl disable --now ankamon-update.path ankamon-update.timer
configure_update_helper() {
    local data_dir
    have systemctl || { warn "systemd yok; Sistem ▸ Güncelle çalışmayacak."; return 0; }
    data_dir=$(env_value DATA_DIR); data_dir=${data_dir:-./data}
    case "$data_dir" in /*) ;; *) data_dir="$INSTALL_DIR/${data_dir#./}" ;; esac
    # Asıl iş tek betikte: aynısını arayüz de (ankamon-hostctl helper-request) çağırır — son kullanıcı komut çalıştırmaz.
    as_root bash "$INSTALL_DIR/scripts/ankamon-yardimci-kur.sh" "$INSTALL_DIR" "$data_dir/hostctl" \
        || { warn "Güncelleme yardımcısı kurulamadı."; return 0; }
}

# Temel imajlar derlemeden ÖNCE docker pull ile çekilir: klasik depoda yarıda kesilen katman yeniden denemede kaldığı yerden
# sürer (derleyicinin kendi çekişi bunu yapmaz). Yalnız bu makinenin mimarisine ait aşamalar (Dockerfile'da "-amd64"/"-arm64"
# ile biten aşama adları) çekilir. Çekilemeyen imajı derleme kendisi yeniden dener.
pull_base_images() {
    local arch=$HOST_ARCH img stage n
    awk 'toupper($1)=="FROM" && $2 !~ /\$/ {print $2, (toupper($3)=="AS" ? $4 : "")}' Dockerfile | sort -u | while read -r img stage; do
        case "$stage" in *-amd64|*-arm64) [ "${stage##*-}" = "$arch" ] || continue ;; esac
        # Aynı dosyadaki bir aşamanın adıysa (FROM <aşama>) çekilecek imaj değildir.
        grep -qiE "^FROM .* AS $img\$" Dockerfile && continue
        [ "$UI" != 1 ] || { UI_PCT=$((UI_PCT < 38 ? UI_PCT + 2 : 38)); UI_TASK="İndiriliyor: ${img%%@*}"; ui_save; }
        for n in 1 2 3; do
            "${DOCKER[@]}" pull -q "$img" >/dev/null 2>&1 && break
            if [ "$n" = 3 ]; then warn "$img çekilemedi; derleme yeniden deneyecek."; else warn "$img çekilirken bağlantı kesildi; yeniden deneniyor ($n/3)…"; fi
            sleep 5
        done
    done
}

# Sistem ▸ Eklentiler'in "yüklenme tarihi / kaynak / kod" bilgisi: her eklenti dizinine .installed (JSON) yazılır; imajla birlikte
# konteynere girer (Core\Extensions okur). İlk görüldüğü an korunur; kod (git kısa kodu) her derlemede tazelenir.
stamp_extensions() {
    local d name old at src rev
    for d in "$INSTALL_DIR"/ext/*/; do
        d=${d%/}; name=${d##*/}
        [ -d "$d" ] || continue
        old=$(cat "$d/.installed" 2>/dev/null || true)
        at=$(printf '%s' "$old" | sed -n 's/.*"installed_at": *\([0-9]\+\).*/\1/p')
        src=$(printf '%s' "$old" | sed -n 's/.*"source": *"\([a-z]*\)".*/\1/p')
        # İlk damgada gerçek yüklenme anına en yakın değer: dizinin oluşma (yoksa değişiklik) zamanı.
        [ -n "$at" ] || at=$(stat -c %W "$d" 2>/dev/null || echo 0)
        [ "${at:-0}" -gt 0 ] 2>/dev/null || at=$(stat -c %Y "$d" 2>/dev/null || date +%s)
        [ -n "$src" ] || { [ -d "$d/.git" ] && src=git || src=manual; }
        rev=
        [ ! -d "$d/.git" ] || rev=$(ext_git "$d" log -1 --format=%h 2>/dev/null || true)
        printf '{"installed_at": %s, "source": "%s", "commit": "%s"}\n' "$at" "$src" "$rev" | run tee "$d/.installed" >/dev/null || true
    done
}
# Yeniden başlamadan hemen önce bağlı kullanıcılara haber (Core\RestartNotice; arayüz 15 sn'de bir yoklar): hostctl/restart-notice =
# "<başlama anı epoch> <işlemi başlatan kullanıcı kimliği>"; kısa bir bekleme verilir ki herkes görsün. Yeniden başlatmayı
# başlatan kullanıcı (ANKAMON_NOTICE_BY) uyarılmaz: kendi penceresinde adım adım izler.
announce_restart() {
    local dir
    dir=$(env_value DATA_DIR); dir=${dir:-./data}
    case "$dir" in /*) ;; *) dir="$INSTALL_DIR/${dir#./}" ;; esac
    [ -d "$dir/hostctl" ] || return 0
    stack_running || return 0
    printf '%s %s\n' "$(( $(date +%s) + 20 ))" "${ANKAMON_NOTICE_BY:-0}" | as_root tee "$dir/hostctl/restart-notice" >/dev/null
    as_root chmod 644 "$dir/hostctl/restart-notice"
    say "Bağlı kullanıcılara yeniden başlatma uyarısı veriliyor (20 sn)…"
    sleep 20
}
stamp_extensions

# Yeni imaj, ESKİ sistem çalışırken derlenir: derleme başarısız olursa çalışan sisteme hiç dokunulmaz.
say "Temel imajlar indiriliyor (yavaş ya da filtreli ağda birkaç dakika sürebilir)…"
pull_base_images
say "İmaj derleniyor (bağımlılıklar asıl kaynaklarından indirilir; ilk kurulum birkaç dakika sürer)…"
# Yalnız ağ kaynaklı kesintide yeniden denenir (tamamlanan adımlar önbellekte kalır); kalıcı hatada üç kez beklemek boşa olur.
build_ok=
build_log=$(mktemp /tmp/ankamon-build.XXXXXX)
ui_step 3 40
UI_WATCH=$build_log UI_WATCH_HI=80
UI_WATCH_TOTAL=$(grep -cE '^(FROM|RUN|COPY|ADD|WORKDIR) ' Dockerfile || true)
ui_save
for attempt in 1 2 3; do
    if compose build 2>&1 | tee "$build_log"; [ "${PIPESTATUS[0]}" = 0 ]; then build_ok=1; break; fi
    [ "$attempt" != 3 ] || break
    grep -qiE 'timed? ?out|timeout|connection (reset|refused|closed)|could not resolve|temporary failure|unexpected EOF|TLS handshake|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|failed to (copy|fetch|do request)' "$build_log" || break
    warn "Derleme ağ kesintisi yüzünden yarıda kaldı; tamamlanan adımlar korunarak yeniden deneniyor ($attempt/3)…"
    sleep 10
done
rm -f "$build_log"
if [ -z "$build_ok" ]; then
    if [ "$MODE" = update ] && code_changed; then
        rollback_code
        die "Yeni sürüm derlenemedi; kod (ve güncellenen eklentiler) önceki sürüme ($(git_ log -1 --format='%h' HEAD)) döndürüldü, çalışan sistem etkilenmedi."
    fi
    die "İmaj derlenemedi (yukarıdaki çıktıya bakın)."
fi
ui_step 4 80
# Ad çözümü, güvenlik duvarı, ağ yalıtımı ve bilgisayar adı yardımcısı (işlevleri yukarıda) servisler açılmadan ayarlanır.
UI_TASK="Ağ ve sistem ayarları yapılıyor"; ui_save
install_avahi || true
configure_avahi || warn "Avahi ayarlanamadı; istemciler sunucuya IP adresiyle bağlanabilir."
configure_sensors || warn "Sıcaklık sensörleri ayarlanamadı; alt çubuktaki sıcaklıklar eksik olabilir."
configure_name_firewall || warn "Güvenlik duvarında ad çözümü portları açılamadı; istemciler sunucuya IP adresiyle bağlanabilir."
configure_netguard || warn "Ağlar arası yalıtım ayarlanamadı."
configure_hostctl || warn "Bilgisayar adı yardımcısı kurulamadı; ad arayüzden değiştirilemeyecek."
configure_update_helper || warn "Güncelleme yardımcısı kurulamadı; Sistem ▸ Güncelle çalışmayacak."
announce_restart
say "Servisler başlatılıyor…"
compose up -d --remove-orphans

ui_step 5 90
say "Servislerin hazır olması bekleniyor…"
if ! wait_healthy; then
    if [ "$MODE" = update ] && code_changed; then
        warn "Yeni sürüm sağlıklı açılmadı; önceki sürüme dönülüyor…"
        rollback_code
        compose build && compose up -d --remove-orphans && wait_healthy \
            && die "Önceki sürüme ($(git_ log -1 --format='%h' HEAD)) dönüldü, sistem çalışıyor. Yeni sürümün günlükleri için: cd $INSTALL_DIR && docker compose logs --tail=100"
        die "Önceki sürüme dönüldü ama sistem yine açılmadı. Günlükler: cd $INSTALL_DIR && docker compose logs --tail=100 — güncelleme öncesi yedek: data/backups/pre-update-*"
    fi
    die "Arayüz yanıt vermiyor. Günlükler: cd $INSTALL_DIR && docker compose logs --tail=50"
fi
# Yeniden derlemelerden kalan adsız (dangling) imaj katmanları disk doldurmasın.
"${DOCKER[@]}" image prune -f >/dev/null 2>&1 || true

# ------------------------------------------------------------------ Sunucu kabuğu (Komut istemi)
# Kullanıcı isteği 2026-12-15: hata ayıklarken ana makineye (konteynerin dışına) arayüzden kabuk açılabilsin; yalnız sistem sahibi
# ankamon, ek parola sormadan. Konteyner açılışta kendi ed25519 anahtarını üretir (<DATA_DIR>/ssh/host-shell); burada genel kısmı
# bu betiği çalıştıran kullanıcının authorized_keys dosyasına SADECE yerel bağlantı (from="127.0.0.1,::1") koşuluyla eklenir ve
# <DATA_DIR>/ssh/host-shell.conf ("<kullanıcı> <port>") yazılır; konteyner o dosya varsa kabuğu açar. Kaldırmak için o dosyayı sil
# ve authorized_keys'ten "ankamon-sunucu-kabugu" satırını çıkar. Ana makinede SSH sunucusu yoksa kurulur ve açılışta başlayacak
# biçimde etkinleştirilir (kullanıcı isteği 2026-12-17); kurulu ama kapalıysa (ör. Raspberry Pi OS) da etkinleştirilir.
ensure_ssh_server() {
    if ! have sshd && [ ! -x /usr/sbin/sshd ]; then
        have apt-get || { warn "Ana makinede SSH sunucusu yok ve apt bulunamadı; openssh-server'ı elle kurup betiği yeniden çalıştırın."; return 1; }
        say "SSH sunucusu (openssh-server) kuruluyor (Komut istemi)…"
        { as_root apt-get update -q && as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -q openssh-server; } </dev/null \
            || { warn "openssh-server kurulamadı; Komut istemi çalışmayacak."; return 1; }
    fi
    have systemctl || return 0
    # Soket etkinleştirmeli sistemlerde (Ubuntu) ssh.service boşta durur; soket dinliyorsa dokunulmaz.
    systemctl is-active --quiet ssh.socket || systemctl is-active --quiet ssh || systemctl is-active --quiet sshd && return 0
    say "SSH sunucusu etkinleştiriliyor…"
    as_root systemctl enable --now ssh >/dev/null 2>&1 || as_root systemctl enable --now sshd >/dev/null 2>&1 \
        || { warn "SSH sunucusu başlatılamadı (bkz. systemctl status ssh)."; return 1; }
}
configure_host_shell() {
    local data_dir pub user home port keyblob ak conf
    data_dir=$(env_value DATA_DIR); data_dir=${data_dir:-./data}
    case "$data_dir" in /*) ;; *) data_dir="$INSTALL_DIR/${data_dir#./}" ;; esac
    pub="$data_dir/ssh/host-shell.pub"; conf="$data_dir/ssh/host-shell.conf"
    as_root test -s "$pub" || { warn "Sunucu kabuğu anahtarı henüz yok ($pub); kurulum betiğini yeniden çalıştırın."; return 1; }
    ensure_ssh_server || return 1
    user=${SUDO_USER:-}; { [ -n "$user" ] && [ "$user" != root ]; } || user=$(id -un)
    home=$(getent passwd "$user" | cut -d: -f6); [ -d "$home" ] || { warn "«$user» kullanıcısının ev dizini yok; sunucu kabuğu ayarlanamadı."; return 1; }
    port=$(as_root /usr/sbin/sshd -T 2>/dev/null | awk '$1=="port"{print $2; exit}'); port=${port:-22}
    keyblob=$(as_root awk '{print $2}' "$pub")
    ak="$home/.ssh/authorized_keys"
    if ! as_root grep -qF "$keyblob" "$ak" 2>/dev/null; then
        as_root install -d -m 700 -o "$user" -g "$(id -gn "$user")" "$home/.ssh"
        { printf 'from="127.0.0.1,::1" '; as_root cat "$pub"; } | as_root tee -a "$ak" >/dev/null
        as_root chown "$user:$(id -gn "$user")" "$ak"; as_root chmod 600 "$ak"
    fi
    # Okuma izni konteynerdeki PHP'ye (nobody = 65534) verilir: kurulu olup olmadığını o söyler.
    printf '%s %s\n' "$user" "$port" | as_root tee "$conf" >/dev/null
    as_root chown 0:65534 "$conf"; as_root chmod 640 "$conf"
    say "Sunucu kabuğu hazır: Komut istemi («$user» kullanıcısı, ana makine SSH portu $port)."
}

# Ad çözümü denetimi: sunucu kendi adını her fiziksel kartta mDNS (<ad>.local) ve LLMNR (<ad>) ile, IPv4 ve IPv6 üzerinden
# sorar (docker/rootfs/services/ankamon-ad-cozumu-denetimi.py). Yanıt gelmeyen yol için neden aranacağı yazılır. Bu denetim
# sunucunun yanıt verdiğini kanıtlar; anahtarın çok noktaya yayını süzmesi gibi ağ sorunlarını göremez (README ▸ Sunucuyu
# adıyla bulma). llmnrd ve Avahi yeni açılmış olabilir: yanıtsız yol varsa iki kez daha denenir.
NAME_STATUS=
check_name_resolution() {
    local ifaces out n v6=1 paths="mdns4 llmnr4"
    ifaces=$(physical_ifaces | tr '\n' ' ')
    [ -n "$ifaces" ] || return 0
    if host_has_ipv6; then paths="$paths mdns6 llmnr6"; else v6=; fi
    for n in 1 2 3; do
        # shellcheck disable=SC2086 # kart listesi bilerek bölünür
        out=$(compose exec -T ankamon python3 /opt/ankamon/services/ankamon-ad-cozumu-denetimi.py "$(hostname)" $ifaces 2>/dev/null) || out=
        [ -n "$out" ] || break
        printf '%s\n' "$out" | grep -E "^($(echo $paths | tr ' ' '|')) yok" -q || break
        [ "$n" = 3 ] || sleep 10
    done
    [ -n "$out" ] || { NAME_STATUS="denetlenemedi"; return 0; }
    mark() {
        if printf '%s\n' "$out" | grep -q "^$1 ok"; then echo "✓"
        elif [ -z "$v6" ] && [ "${1: -1}" = 6 ]; then echo "— (sunucuda IPv6 yok)"
        else echo "✗"; fi
    }
    NAME_STATUS="mDNS ($(hostname).local) IPv4 $(mark mdns4), IPv6 $(mark mdns6) · LLMNR ($(hostname), Windows) IPv4 $(mark llmnr4), IPv6 $(mark llmnr6)"
    if printf '%s\n' "$out" | grep -qE "^mdns4 yok" || { [ -n "$v6" ] && printf '%s\n' "$out" | grep -qE "^mdns6 yok"; }; then
        warn "mDNS yanıtı yok: Avahi çalışıyor mu (systemctl status avahi-daemon), 5353/udp'yi başka servis mi tutuyor (ss -ulpn 'sport = :5353')?"
    fi
    if printf '%s\n' "$out" | grep -qE "^llmnr4 yok" || { [ -n "$v6" ] && printf '%s\n' "$out" | grep -qE "^llmnr6 yok"; }; then
        warn "LLMNR yanıtı yok: cd $INSTALL_DIR && docker compose logs ankamon | grep llmnr; 5355'i tutan servis: ss -ulpn 'sport = :5355'"
    fi
}
UI_TASK="Sunucu kabuğu hazırlanıyor"; ui_save
configure_host_shell || true
ui_step 5 95
UI_TASK="Ad çözümü denetleniyor"; ui_save
check_name_resolution || true

# Ağ, sunucunun adını taşıyor mu (kullanıcı isteği 2026-12-04)? Yukarıdaki denetim yalnız sunucunun yanıt verdiğini gösterir.
# Bu denetim ağdaki komşulara aynı soruyu gerçek mDNS (5353 portundan) ve legacy yoluyla sorar
# (docker/rootfs/services/ankamon-mdns-ag-denetimi.py): bazı ağ cihazları gerçek mDNS'i süzer; o ağdaki Linux istemciler sunucuyu
# ne <ad> ne <ad>.local ile bulur (2026-12-03 ölçümü). Çare kurulumdan sonra kendiliğinden işler: Ankamon yönettiği Linux
# cihazların hosts dosyasına adını yazar, ad ya da adres değişince günceller (Ayarlar ▸ Ağ ▸ Bilgisayar adı; worker
# tasks/server_name_hosts). Komşu yoksa (yeni kurulum, boş ağ) sonuç "belirlenemedi"dir; Ankamon denetimi 6 saatte bir yineler.
NET_STATUS=
check_name_network() {
    local ifaces out line iface status legacy filtered text blocked=
    ifaces=$(physical_ifaces | tr '\n' ' ')
    [ -n "$ifaces" ] || return 0
    # shellcheck disable=SC2086 # kart listesi bilerek bölünür
    out=$(compose exec -T ankamon python3 /opt/ankamon/services/ankamon-mdns-ag-denetimi.py $ifaces 2>/dev/null) || out=
    [ -n "$out" ] || return 0
    while read -r line; do
        # shellcheck disable=SC2086 # satır alanlara bilerek bölünür
        set -- $line
        [ "${1:-}" = ag ] || continue
        iface=${2:-} status=${4:-} legacy=${5:-} filtered=${7:-}
        legacy=${legacy#legacy=} filtered=${filtered#suzulen_sayi=}
        case "$status" in
            tasiyor) text="$iface ✓" ;;
            kismen) text="$iface ⚠ kısmen engelliyor ($filtered/$legacy cihaz adı ağdan öğrenemiyor)"; blocked=1 ;;
            suzuyor) text="$iface ✗ engelliyor ($filtered/$legacy cihaz)"; blocked=1 ;;
            *) text="$iface — belirlenemedi (yanıt veren cihaz yok)" ;;
        esac
        NET_STATUS="${NET_STATUS:+$NET_STATUS · }$text"
    done <<< "$out"
    if [ -n "$blocked" ]; then
        warn "Ağ, bilgisayarların ad duyurularını (mDNS) engelliyor: o ağdaki Linux istemciler sunucuyu adıyla bulamaz. Ankamon yönettiği Linux cihazların hosts dosyasına adını kendisi yazar (Ayarlar ▸ Ağ ▸ Bilgisayar adı); yönetilmeyen istemciler için README ▸ Sunucuyu adıyla bulma."
    fi
}
check_name_network || true

ADDRESS=$( (hostname -I 2>/dev/null || ip -4 -o route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p') | awk '{print $1}' || true)
URL="http://${ADDRESS:-localhost}$([ "$HTTP_PORT" = 80 ] || echo ":$HTTP_PORT")"
CA_URL="$URL/ankamon-ca.crt"
[ "$HTTPS_PORT" = 0 ] || URL="https://${ADDRESS:-localhost}$([ "$HTTPS_PORT" = 443 ] || echo ":$HTTPS_PORT")"
ui_finish ok
echo
if [ "$MODE" = update ]; then
    say "Güncelleme tamam: $(git_ log -1 --format='%h %s (%cd)' --date=short HEAD)"
    echo "    Arayüz        : $URL"
    [ -z "$NAME_STATUS" ] || echo "    Ad çözümü     : $NAME_STATUS"
    [ -z "$NET_STATUS" ] || echo "    Ağda ad       : $NET_STATUS"
    echo "    Önceki yedek  : $INSTALL_DIR/data/backups/pre-update-*"
    exit 0
fi
say "Ankamon hazır."
echo "    Arayüz        : $URL"
if [ -f /etc/avahi/avahi-daemon.conf ] && [ "$HTTPS_PORT" != 0 ]; then
    echo "                    https://$(hostname).local$([ "$HTTPS_PORT" = 443 ] || echo ":$HTTPS_PORT")  (ağdaki bilgisayarlardan adla)"
fi
[ "$HTTPS_PORT" = 0 ] || echo "    Sertifika     : $CA_URL — yönetici bilgisayarına \"güvenilen kök\" olarak kurun (tarayıcı uyarısı kalkar)"
echo "    Kullanıcı     : ankamon"
if [ -n "$NEW_ADMIN_PASSWORD" ]; then
    echo "    Parola        : $NEW_ADMIN_PASSWORD   (ilk girişten sonra değiştirin)"
else
    echo "    Parola        : ilk kurulumda belirlenen (ilk değer: $INSTALL_DIR/.env → ANKAMON_ADMIN_PASSWORD)"
fi
[ -z "$NAME_STATUS" ] || echo "    Ad çözümü     : $NAME_STATUS"
[ -z "$NET_STATUS" ] || echo "    Ağda ad       : $NET_STATUS"
echo "    Ad çözülmezse : yönetilen Linux cihazlara Ankamon adını kendisi yazar; diğerleri için README ▸ Sunucuyu adıyla bulma"
# Sunucu birden çok ağa bağlıysa (tahta + idari) her kartın adresi; tahtalar kendi ağındakini kullanır.
ADDRESSES=$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9]+(\.[0-9]+){3}$' | grep -v -E '^172\.(1[6-9]|2[0-9]|3[01])\.' | paste -sd ' ' - || true)
echo "    Log sunucusu  : ${ADDRESSES:-${ADDRESS:-bu sunucu}} — port $SYSLOG_PORT (TCP/UDP); TiHA'nın \"Merkezi log sunucusu\" adımına tahtaların ağındaki adresi yazın"
echo "    Veri ve yedek : $INSTALL_DIR/data"
echo "    Eski yedekten : önceki Ankamon'unuzun yedeği varsa arayüzde Sistem ▸ Yedekler ▸ Geri dön"
echo "    Güncelleme    : sudo $INSTALL_DIR/install.sh --update"
exit 0
}
