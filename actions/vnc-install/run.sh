# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Ekran istemcisi (x11vnc) kurulumu (bkz. action.json). Ekranlar sekmesi, x11vnc yoksa bunu ayara
# bağlı olarak kendiliğinden çalıştırır (bkz. worker/ankamon/screen/__main__.py). Eski "x11VNC kur"
# (screen-share) işleminin sshd/servis adımları da buradadır; o işlem kaldırıldı.
#
# Yalnız x11vnc ve eksik bağımlılıkları kurulur — sistem güncellemesi (upgrade) yapılmaz (kullanıcı isteği 2026-12-03).
# "İlerleme %<yüzde> (<aşama>)" satırlarını Ekranlar köprüsü okur ve izleme penceresinde sade bir ilerleme olarak
# gösterir (bkz. worker screen/__main__.py _install_progress, docker/rootfs/screen/index.html INSTALL_STAGES).
set -u
export DEBIAN_FRONTEND=noninteractive

ilerleme() { echo "İlerleme %$1 ($2)"; }

# apt'nin makine okunur durum satırları (APT::Status-Fd): "dlstatus:<n>:<yüzde>:<açıklama>" indirme,
# "pmstatus:<paket[:mimari]>:<yüzde>:<açıklama>" kurulum. Her aşama kendi aralığına ölçeklenir; 5 puandan küçük
# değişimler yazılmaz (iş çıktısı kalabalıklaşmasın).
durum_suzgeci() {
    local last=-5 p stage line
    while IFS= read -r line; do
        if [[ $line =~ ^(dl|pm)status:(.*):([0-9]+)(\.[0-9]+)?: ]]; then
            if [ "${BASH_REMATCH[1]}" = dl ]; then
                p=$((15 + BASH_REMATCH[3] * 45 / 100)); stage=indirme
            else
                p=$((60 + BASH_REMATCH[3] * 38 / 100)); stage=kurulum
            fi
            if [ "$p" -ge $((last + 5)) ]; then
                last=$p
                ilerleme "$p" "$stage"
            fi
        fi
    done
}

# apt çıktısı: kilit beklerken her saniye yazılan "Waiting for cache lock …" satırları tek bir açıklamaya indirilir.
cikti_suzgeci() {
    local waited=0 line
    while IFS= read -r line; do
        case $line in
            *"Waiting for cache lock"*|*"Could not get lock"*)
                if [ $waited = 0 ]; then
                    waited=1
                    echo "Cihazda başka bir paket işlemi sürüyor; bitmesi bekleniyor (en çok 10 dk)…"
                    ilerleme 10 bekleme
                fi ;;
            "") ;;
            # dpkg'nin "(Veritabanı okunuyor ... 35%" ara satırları (\r ile yazılır) — yalnız son satır kalır.
            "("*" ... "[0-9]*"%") ;;
            *) echo "$line" ;;
        esac
    done
}

# Başka bir apt/dpkg kurulumu sürüyorsa kilit 10 dk'ya kadar beklenir; soru sorulmaz.
APT=(apt-get -y -q -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold
     -o APT::Status-Fd=3)

apt_calistir() {
    local rc
    { "${APT[@]}" "$@" 3>&5 2>&1 | stdbuf -oL tr '\r' '\n' | cikti_suzgeci; rc=${PIPESTATUS[0]}; } 5> >(durum_suzgeci)
    wait $! 2>/dev/null
    return "$rc"
}

# Ankamon'un ekran istemcisi önbelleği (Sistem ▸ Zamanlanmış görevler ▸ «Ekran istemcisi paketlerini güncelle», haftada bir;
# kullanıcı isteği 2026-12-10: önce Ankamon'daki kopya, yoksa internet). Ankamon depo listesini ve her deponun Packages
# özetini bu işle birlikte uzaktan yönetim bağlantısından verir (ANKAMON_EKRAN_DEPOLARI "<ID>/<kod adı>/<mimari>=<sha256> …",
# ANKAMON_EKRAN_PORT, ANKAMON_EKRAN_YOL — worker executor/screen_client_cache.py). Paketler Ankamon'dan düz HTTP ile iner:
# Packages bu özetle, her .deb Packages'taki SHA-256 ile (apt) doğrulanır. apt yalnız bu geçici depoyu görür (sistemin depo
# listesi değişmez); kapanıştaki paketlerden yalnız eksik/eski olanlar iner ve kurulur.
# İndirme: curl → wget → python3 → apt'nin kendi indiricisi (apt-helper; en yalın Debian'da da vardır). apt-helper'da cihazın
# apt vekil sunucusu (Acquire::http::Proxy) Ankamon'un yerel adresi için devre dışı bırakılır.
ankamon_indir() {
    if command -v curl >/dev/null 2>&1; then curl -fsS --max-time 300 -o "$2" "$1"
    elif command -v wget >/dev/null 2>&1; then wget -q -T 300 -O "$2" "$1"
    elif command -v python3 >/dev/null 2>&1; then
        python3 -c 'import sys, urllib.request; open(sys.argv[2], "wb").write(urllib.request.urlopen(sys.argv[1], timeout=300).read())' "$1" "$2"
    elif [ -x /usr/lib/apt/apt-helper ]; then
        /usr/lib/apt/apt-helper -o "Acquire::http::Proxy::${3:-}=DIRECT" download-file "$1" "$2" >/dev/null
    else return 1
    fi
}

ankamon_onbellekten_kur() {
    local id cn arch key want d ipr ip base T need p fn rc=1
    [ -n "${ANKAMON_EKRAN_DEPOLARI:-}" ] || { echo "Ankamon önbelleğinde ekran istemcisi paketi yok; cihazın paket depoları kullanılacak."; return 1; }
    id=$(. /etc/os-release 2>/dev/null; echo "${ID:-}")
    cn=$(. /etc/os-release 2>/dev/null; echo "${VERSION_CODENAME:-}")
    arch=$(dpkg --print-architecture 2>/dev/null)
    key="$id/$cn/$arch"
    want=
    for d in $ANKAMON_EKRAN_DEPOLARI; do
        [ "${d%%=*}" = "$key" ] && want=${d#*=}
    done
    if [ -z "$want" ]; then
        echo "Ankamon önbelleğinde bu sistem için ($key) paket yok; cihazın paket depoları kullanılacak."
        return 1
    fi
    ipr=${SSH_CONNECTION%% *}
    ip=$ipr
    case $ip in *:*) ip="[$ip]" ;; esac
    base="http://$ip:${ANKAMON_EKRAN_PORT:-80}${ANKAMON_EKRAN_YOL:-/ankamon-screen-apt}/$key"
    T=$(mktemp -d) || return 1
    chmod 755 "$T"   # apt indirmeyi ayrıcalıksız _apt hesabıyla yapar; okuyamazsa uyarıp root olarak sürdürür
    if ! ankamon_indir "$base/Packages" "$T/Packages" "$ipr" 2>/dev/null; then
        echo "Ankamon önbelleğine ulaşılamadı ($base); cihazın paket depoları kullanılacak."
        rm -rf "$T"; return 1
    fi
    if [ "$(sha256sum "$T/Packages" | cut -d' ' -f1)" != "$want" ]; then
        echo "Ankamon önbelleğindeki paket listesi doğrulanamadı (özet tutmadı); cihazın paket depoları kullanılacak."
        rm -rf "$T"; return 1
    fi
    printf 'deb [trusted=yes] file:%s ./\n' "$T" > "$T/sources.list"
    mkdir -p "$T/lists/partial" "$T/archives/partial"
    local yerel=(-o Dir::Etc::SourceList="$T/sources.list" -o Dir::Etc::SourceParts=/nonexistent
                 -o Dir::State::Lists="$T/lists" -o Dir::Cache::Archives="$T/archives" -o APT::Get::List-Cleanup=0)
    if apt-get "${yerel[@]}" -q update >/dev/null 2>&1; then
        # Kurulacaklar (benzetim): yalnız onların .deb'leri Ankamon'dan iner. Inst satırı "Inst ad[:mimari] [eski] (sürüm
        # kaynak [mimari]) [ek]" ad + sürüm + mimariyle (parantez İÇİNDEN) eşlenir — Pardus amd64 deposunda aynı adlı i386
        # kaydı da vardır (Multi-Arch: same kitaplıklar); yalnız adla eşlemek yanlış .deb'i seçerdi.
        need=$(apt-get "${yerel[@]}" -s --no-install-recommends install x11vnc 2>/dev/null | awk '/^Inst / {
            n = $2; sub(/:.*/, "", n); p = $0; sub(/^[^(]*\(/, "", p); sub(/\).*/, "", p)
            v = p; sub(/ .*/, "", v); a = p; sub(/.*\[/, "", a); sub(/\].*/, "", a); print n "|" v "|" a }')
        if [ -n "$need" ]; then
            rc=0
            ilerleme 20 indirme
            for p in $need; do
                fn=$(awk -v want="$p" 'BEGIN { RS = "" } {
                    pk = ve = ar = fl = ""; k = split($0, L, "\n")
                    for (i = 1; i <= k; i++) {
                        if (L[i] ~ /^Package: /) pk = substr(L[i], 10); else if (L[i] ~ /^Version: /) ve = substr(L[i], 10)
                        else if (L[i] ~ /^Architecture: /) ar = substr(L[i], 15); else if (L[i] ~ /^Filename: /) fl = substr(L[i], 11)
                    }
                    if (pk "|" ve "|" ar == want) { print fl; exit } }' "$T/Packages")
                fn=${fn#./}
                case "$fn" in ''|*..*|*/*) echo "Ankamon önbelleğinde ${p%%|*} için dosya yok."; rc=1; break ;; esac
                ankamon_indir "$base/$fn" "$T/$fn" "$ipr" 2>/dev/null || { echo "Ankamon önbelleğinden $fn indirilemedi."; rc=1; break; }
            done
            if [ "$rc" = 0 ]; then
                echo "Paketler Ankamon önbelleğinden kuruluyor ($(echo "$need" | wc -w) paket)…"
                apt_calistir "${yerel[@]}" install --no-install-recommends x11vnc || rc=1
            fi
        else
            echo "Ankamon önbelleğindeki depoda x11vnc kurulamıyor (bağımlılıklar çözülemedi); cihazın paket depoları kullanılacak."
        fi
    else
        echo "Ankamon önbelleğindeki depo okunamadı; cihazın paket depoları kullanılacak."
    fi
    rm -rf "$T"
    [ "$rc" = 0 ] && command -v x11vnc >/dev/null 2>&1
}

if command -v x11vnc >/dev/null 2>&1; then
    echo "x11vnc zaten kurulu ($(dpkg-query -W -f='${Version}' x11vnc 2>/dev/null || echo 'sürüm bilinmiyor'))."
else
    ilerleme 5 hazirlik
    # Cihazın kendi arka plan güncelleme İNDİRMESİ (apt-daily.service: apt update + unattended-upgrade --download-only)
    # dpkg kilidini saatlerce tutabiliyor (MEB ağında yavaş indirme — 2026-12-03 Metal Dış: kurulum 10 dk kilit bekleyip
    # düşüyor, ekran "İstemci yükleniyor…"da kalıyordu). O hizmet yalnız paket İNDİRİR, sistemi değiştirmez: durdurulur,
    # zamanlayıcısı (apt-daily.timer) sonra kendiliğinden yeniden çalıştırır. Paket KURAN otomatik güncelleme
    # (apt-daily-upgrade) ya da elle başlatılmış bir kurulum yarıda kesilmez; kilidi bırakması beklenir.
    if systemctl is-active --quiet apt-daily.service 2>/dev/null; then
        echo "Cihazın arka plandaki güncelleme indirmesi geçici olarak durduruluyor (yalnız indirme yapıyordu; zamanlayıcısı sonra yeniden başlatır)."
        systemctl stop apt-daily.service 2>/dev/null || true
    fi

    echo "x11vnc kuruluyor (yalnız x11vnc ve eksik bağımlılıkları)…"
    if ankamon_onbellekten_kur; then
        echo "x11vnc Ankamon önbelleğinden kuruldu."
    elif ! apt_calistir install --no-install-recommends x11vnc; then
        # Paket listesi eski olabilir (paket bulunamadı / sürüm artık depoda yok): yalnız listeler yenilenip bir kez daha.
        echo "Paket listeleri yenilenip yeniden deneniyor (apt-get update — yalnız liste, güncelleme kurulmaz)…"
        ilerleme 12 liste
        apt_calistir update || echo "Uyarı: bazı paket depolarına ulaşılamadı."
        if ! apt_calistir install --no-install-recommends x11vnc; then
            echo "HATA: x11vnc kurulamadı (paket deposuna erişimi ve disk alanını denetleyin)." >&2
            exit 1
        fi
    fi
    if ! command -v x11vnc >/dev/null 2>&1; then
        echo "HATA: kurulum bitti ama x11vnc bulunamadı." >&2
        exit 1
    fi
    echo "x11vnc kuruldu: $(dpkg-query -W -f='${Version}' x11vnc 2>/dev/null)"
fi

# Paket kendi başına bir servis başlatmaz/etkinleştirmez; yine de emin olunur (ağa açık port olmasın).
systemctl disable --now x11vnc.service >/dev/null 2>&1 || true

# Ankamon x11vnc'ye "ssh -W 127.0.0.1:<port>" tüneliyle bağlanır; sshd'de TCP yönlendirme gerekir.
if [ "$(sshd -T 2>/dev/null | awk 'tolower($1) == "allowtcpforwarding" { print $2 }')" = "no" ]; then
    echo "AllowTcpForwarding local" > /etc/ssh/sshd_config.d/90-ankamon-screen.conf
    if sshd -t; then
        systemctl reload ssh 2>/dev/null || systemctl reload sshd
    else
        rm -f /etc/ssh/sshd_config.d/90-ankamon-screen.conf
        echo "sshd yapılandırması doğrulanamadı; değişiklik geri alındı." >&2
        exit 1
    fi
    echo "sshd: yerel TCP yönlendirme açıldı (/etc/ssh/sshd_config.d/90-ankamon-screen.conf)."
fi
ilerleme 100 bitti
