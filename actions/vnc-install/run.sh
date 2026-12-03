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
    if ! apt_calistir install --no-install-recommends x11vnc; then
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
if [ "$(sshd -T 2>/dev/null | awk '/^allowtcpforwarding /{print $2}')" = "no" ]; then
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
