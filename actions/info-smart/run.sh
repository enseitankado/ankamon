#!/bin/bash
# SPDX-FileCopyrightText: 2026 Özgür Koca
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Disklerin SMART verisini oku (Linux; bkz. action.json). Cihazdaki bütün disklerin SMART verisini smartctl ile okur. smartctl
# kurulu değilse önce Ankamon'un önbelleğinden (nginx /ankamon-smart/apt/; Sistem ▸ Zamanlanmış görevler ▸ «SMART aracı
# önbelleğini güncelle», ayda bir), olmazsa cihazın kendi paket depolarından kurulur. Kurulu araç varsa hiçbir şey kurulmaz.
# Ortam (worker executor/smart_cache.py): ANKAMON_SMART_DEPOLARI "<ID>/<kod adı>/<mimari>=<Packages sha256> …",
# ANKAMON_SMART_PORT, ANKAMON_SMART_YOL. DISK (isteğe bağlı parametre; ör. sda, nvme0n1): yalnız bu disk okunur — Ekranlar'daki disk
# simgesinin sağ menüsü verir (kullanıcı isteği 2026-12-27). Çıkış kodu: 0 okundu (sağlıksız disk bulunsa da — sonuç metindedir),
# 1 araç kurulamadı ya da hiçbir disk okunamadı.
set -u
export DEBIAN_FRONTEND=noninteractive
export LC_ALL=C

# Seçilen disk (/dev/ öneki ve bölüm adı kabul edilir): araç kurulmadan önce denetlenir.
secilen=${DISK:-}
secilen=${secilen#/dev/}
if [ -n "$secilen" ]; then
    case $secilen in *[!A-Za-z0-9]*) echo "HATA: geçersiz disk adı: $secilen" >&2; exit 1 ;; esac
    ust=$(readlink -f "/sys/class/block/$secilen" 2>/dev/null)
    [ -n "$ust" ] && [ -e "$ust/partition" ] && secilen=$(basename "$(dirname "$ust")")
    if [ ! -e "/sys/block/$secilen" ]; then
        echo "HATA: «$secilen» adlı disk cihazda yok (çıkarılmış ya da adı değişmiş olabilir)." >&2
        exit 1
    fi
fi

smartctl_bul() {
    command -v smartctl 2>/dev/null && return 0
    local p
    for p in /usr/sbin/smartctl /usr/local/sbin/smartctl /sbin/smartctl /usr/bin/smartctl /usr/local/bin/smartctl; do
        [ -x "$p" ] && { echo "$p"; return 0; }
    done
    return 1
}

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

APT=(apt-get -y -q -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)

# Ankamon önbelleğinden kurulum (vnc-install ile aynı düzen): depo listesi ve Packages özeti uzaktan yönetim bağlantısıyla gelir;
# Packages bu özetle, her .deb Packages'taki SHA-256 ile (apt) doğrulanır. apt yalnız bu geçici depoyu görür; kapanıştaki
# paketlerden yalnız eksik/eski olanlar iner ve kurulur.
ankamon_onbellekten_kur() {
    local id cn arch key want d ipr ip base T need p fn rc=1
    command -v apt-get >/dev/null 2>&1 && command -v dpkg >/dev/null 2>&1 || return 1
    [ -n "${ANKAMON_SMART_DEPOLARI:-}" ] || { echo "Ankamon önbelleğinde smartmontools paketi yok; cihazın paket depoları kullanılacak."; return 1; }
    id=$(. /etc/os-release 2>/dev/null; echo "${ID:-}")
    cn=$(. /etc/os-release 2>/dev/null; echo "${VERSION_CODENAME:-}")
    arch=$(dpkg --print-architecture 2>/dev/null)
    key="$id/$cn/$arch"
    want=
    for d in $ANKAMON_SMART_DEPOLARI; do
        [ "${d%%=*}" = "$key" ] && want=${d#*=}
    done
    if [ -z "$want" ]; then
        echo "Ankamon önbelleğinde bu sistem için ($key) paket yok; cihazın paket depoları kullanılacak."
        return 1
    fi
    ipr=${SSH_CONNECTION%% *}
    ip=$ipr
    case $ip in *:*) ip="[$ip]" ;; esac
    base="http://$ip:${ANKAMON_SMART_PORT:-80}${ANKAMON_SMART_YOL:-/ankamon-smart}/apt/$key"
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
    if apt-get "${yerel[@]}" -q update </dev/null >/dev/null 2>&1; then
        # Kurulacaklar (benzetim): yalnız onların .deb'leri Ankamon'dan iner. Inst satırı ad + sürüm + mimariyle (parantez
        # İÇİNDEN) eşlenir — Multi-Arch kitaplıklarda aynı adlı başka mimari kaydı olabilir.
        need=$(apt-get "${yerel[@]}" -s --no-install-recommends install smartmontools 2>/dev/null | awk '/^Inst / {
            n = $2; sub(/:.*/, "", n); p = $0; sub(/^[^(]*\(/, "", p); sub(/\).*/, "", p)
            v = p; sub(/ .*/, "", v); a = p; sub(/.*\[/, "", a); sub(/\].*/, "", a); print n "|" v "|" a }')
        if [ -n "$need" ]; then
            rc=0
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
                "${APT[@]}" "${yerel[@]}" install --no-install-recommends smartmontools </dev/null 2>&1 | tail -n 15
                rc=${PIPESTATUS[0]}
            fi
        else
            echo "Ankamon önbelleğindeki depoda smartmontools kurulamıyor (bağımlılıklar çözülemedi); cihazın paket depoları kullanılacak."
        fi
    else
        echo "Ankamon önbelleğindeki depo okunamadı; cihazın paket depoları kullanılacak."
    fi
    rm -rf "$T"
    [ "$rc" = 0 ] && smartctl_bul >/dev/null
}

# Cihazın kendi paket depolarından (internet / yerel yansı) kurulum: önbellek kullanılamadığında.
dagitim_deposundan_kur() {
    if command -v apt-get >/dev/null 2>&1; then
        "${APT[@]}" install --no-install-recommends smartmontools </dev/null 2>&1 | tail -n 15 && [ "${PIPESTATUS[0]}" = 0 ] && return 0
        echo "Paket listeleri yenilenip yeniden deneniyor (apt-get update — yalnız liste, güncelleme kurulmaz)…"
        "${APT[@]}" update </dev/null 2>&1 | tail -n 5
        "${APT[@]}" install --no-install-recommends smartmontools </dev/null 2>&1 | tail -n 15
        return "${PIPESTATUS[0]}"
    elif command -v dnf >/dev/null 2>&1; then dnf -y -q install smartmontools </dev/null
    elif command -v yum >/dev/null 2>&1; then yum -y -q install smartmontools </dev/null
    elif command -v zypper >/dev/null 2>&1; then zypper -n -q install smartmontools </dev/null
    elif command -v pacman >/dev/null 2>&1; then pacman -Sy --noconfirm --needed smartmontools </dev/null
    elif command -v apk >/dev/null 2>&1; then apk add -q smartmontools </dev/null
    else echo "Bu dağıtımın paket yöneticisi tanınmadı."; return 1
    fi
}

SC=$(smartctl_bul)
if [ -n "$SC" ]; then
    echo "smartctl kurulu: $("$SC" --version 2>/dev/null | head -n 1)"
else
    if [ "$(id -u)" != 0 ]; then
        echo "HATA: smartctl kurulu değil ve kurmak için yönetici (root) yetkisi gerekir." >&2
        exit 1
    fi
    echo "smartctl (smartmontools) kurulu değil; kuruluyor…"
    # Cihazın arka plan güncelleme İNDİRMESİ (apt-daily) dpkg kilidini uzun süre tutabilir (bkz. vnc-install): yalnız indirme
    # yaptığı için geçici durdurulur, zamanlayıcısı sonra yeniden çalıştırır.
    if systemctl is-active --quiet apt-daily.service 2>/dev/null; then
        echo "Cihazın arka plandaki güncelleme indirmesi geçici olarak durduruluyor (yalnız indirme yapıyordu)."
        systemctl stop apt-daily.service 2>/dev/null || true
    fi
    if ankamon_onbellekten_kur; then
        echo "smartmontools Ankamon önbelleğinden kuruldu."
    elif ! { dagitim_deposundan_kur && smartctl_bul >/dev/null; }; then
        echo "HATA: smartmontools kurulamadı (paket deposuna erişimi ve disk alanını denetleyin)." >&2
        exit 1
    else
        echo "smartmontools cihazın paket depolarından kuruldu."
    fi
    SC=$(smartctl_bul) || { echo "HATA: kurulum bitti ama smartctl bulunamadı." >&2; exit 1; }
    # Paket smartd arka plan servisini de başlatır (e-posta/izleme); yalnız okuma istendiğinden servis kapatılır.
    for u in smartmontools.service smartd.service; do
        systemctl disable --now "$u" >/dev/null 2>&1 || true
    done
    echo "smartctl kuruldu: $("$SC" --version 2>/dev/null | head -n 1) (smartd arka plan servisi kapatıldı)"
fi
echo

if [ "$(id -u)" != 0 ]; then
    echo "Uyarı: root olmadan disklere erişim kısıtlıdır; okuma başarısız olabilir."
fi

# Disk listesi: "/dev/sda -d scsi # /dev/sda, SCSI device" — yorumdan önceki kısım smartctl'ye aynen verilecek bağımsız değişkenlerdir.
if [ -n "$secilen" ]; then
    case $secilen in nvme*n*) scan=/dev/${secilen%n*} ;; *) scan=/dev/$secilen ;; esac   # NVMe'de SMART denetleyiciden okunur (nvme0n1 → nvme0)
else
    scan=$("$SC" --scan 2>/dev/null | sed 's/#.*//' | awk 'NF')
fi
if [ -z "$scan" ]; then
    echo "SMART okunabilen disk bulunamadı (sanal makine, SMART sunmayan disk ya da SD kart olabilir)."
    exit 0
fi

# Bir diski okur: diskoku <aygıt> [-d tür …] → cikti, rc, tur (okunduğu tür). --scan aygıtı açmadan listeler ve SATA diski de
# «-d scsi» yazar; o türle okunan SATA diskin SMART'ı yok görünür (2026-12-27) — bu yüzden scsi yazılmışsa türü smartctl kendisi
# bulur. Tanımadığı USB kutuda, içindeki disk çıkarılabilir değilse SATA komutları denenir (udev'in ölçüsü); flaş bellekte denenmez.
diskoku() {
    local aygit=$1 d
    shift
    [ "$*" = "-d scsi" ] && shift 2
    tur=$*
    cikti=$("$SC" -i -H -A "$@" "$aygit" </dev/null 2>&1)
    rc=$?
    [ -z "$tur" ] && printf '%s\n' "$cikti" | grep -q 'specify device type with the -d option' || return 0
    for d in sat scsi; do
        [ $d = sat ] && [ "$(cat "/sys/block/${aygit#/dev/}/removable" 2>/dev/null)" != 0 ] && continue
        tur="-d $d"
        cikti=$("$SC" -i -H -A -d $d "$aygit" </dev/null 2>&1)
        rc=$?
        [ $((rc & 3)) -eq 0 ] && return 0
    done
    return 0
}

ozet=""
okunan=0
toplam=0
while IFS= read -r satir; do
    [ -n "$satir" ] || continue
    # shellcheck disable=SC2086 — satır bilinçli olarak sözcüklerine ayrılır (aygıt + -d tür [-T ...])
    set -- $satir
    dev=$1
    shift
    toplam=$((toplam + 1))
    diskoku "$dev" "$@"
    echo "══════ $dev${tur:+ ($tur)} ══════"
    # Başlık (sürüm/telif) satırları atılır; geri kalan aynen yazılır.
    printf '%s\n' "$cikti" | grep -Ev '^(smartctl [0-9]|Copyright \(C\)|$)' | sed 's/^=== START OF \(.*\) ===$/-- \1 --/'
    echo
    # smartctl çıkış kodu bit maskesidir: bit0 komut satırı, bit1 aygıt açılamadı → okunamadı.
    if [ $((rc & 3)) -ne 0 ]; then
        ozet="${ozet}${dev}|-|OKUNAMADI|-|-|⚠ aygıt açılamadı ya da SMART sunmuyor"$'\n'
        continue
    fi
    okunan=$((okunan + 1))
    model=$(printf '%s\n' "$cikti" | awk -F: '/^(Device Model|Model Number|Product|Model Family):/ {sub(/^[ \t]+/, "", $2); print $2; exit}')
    saglik=$(printf '%s\n' "$cikti" | awk -F: '/overall-health self-assessment test result|SMART Health Status/ {gsub(/[ \t]/, "", $2); print $2; exit}')
    sicak=$(printf '%s\n' "$cikti" | awk '$1 == "194" || $1 == "190" {print $10 " °C"; exit} /^Temperature:/ {print $2 " °C"; exit} /^Current Drive Temperature:/ {print $4 " °C"; exit}')
    saat=$(printf '%s\n' "$cikti" | awk '$2 == "Power_On_Hours" {print $10 " sa"; exit} /^Power On Hours:/ {gsub(/,/, "", $4); print $4 " sa"; exit}')
    [ "$saglik" ] || saglik="bilinmiyor"
    uyari=""
    if printf '%s\n' "$cikti" | grep -q '^SMART support is: *Unavailable'; then
        uyari="disk SMART verisi sunmuyor (USB flaş bellek, sanal disk…)"
    elif [ $((rc & 8)) -ne 0 ] || printf '%s' "$saglik" | grep -qi "fail"; then
        uyari="⚠ DİSK ARIZALI (SMART sağlık testi başarısız)"
    elif [ $((rc & 16)) -ne 0 ]; then
        uyari="⚠ bir öznitelik eşiğin altında"
    elif [ $((rc & 32)) -ne 0 ]; then
        uyari="⚠ bir öznitelik geçmişte eşiğin altına düşmüş"
    elif [ $((rc & 64)) -ne 0 ]; then
        uyari="⚠ aygıt hata günlüğünde kayıt var"
    elif [ $((rc & 128)) -ne 0 ]; then
        uyari="⚠ kendi kendine sınama günlüğünde hata var"
    fi
    ozet="${ozet}${dev}|${model:--}|${saglik}|${sicak:--}|${saat:--}|${uyari}"$'\n'
done <<EOF
$scan
EOF

echo "══════ ÖZET ══════"
printf '%-12s %-30s %-11s %-8s %-10s %s\n' DİSK MODEL SAĞLIK SICAKLIK ÇALIŞMA UYARI
printf '%s' "$ozet" | awk -F'|' '{printf "%-12s %-30s %-11s %-8s %-10s %s\n", $1, substr($2, 1, 30), $3, $4, $5, $6}'
echo "$okunan/$toplam disk okundu."
[ "$okunan" -gt 0 ] || exit 1
exit 0
