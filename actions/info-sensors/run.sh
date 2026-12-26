# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Sıcaklık ve disk sağlığı (Linux; bkz. action.json): lm-sensors okumaları ve disk başına kısa SMART özeti. Yalnız okur, bir şey kurmaz.
# DISK (isteğe bağlı parametre; ör. sda, nvme0n1): yalnız o diskin sıcaklığı ve sağlığı — Ekranlar'daki disk simgesinin sağ menüsü
# verir (kullanıcı isteği 2026-12-27).
export LC_ALL=C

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
elif command -v sensors >/dev/null 2>&1; then
    sensors
else
    echo "lm-sensors kurulu değil (\"Metrik izlemeyi kur\" işlemi kurar)."
fi

SC=$(command -v smartctl 2>/dev/null || ls /usr/sbin/smartctl /usr/local/sbin/smartctl /sbin/smartctl 2>/dev/null | head -n 1)
if [ -z "$SC" ]; then
    echo "Disk sağlığı okunamadı: smartmontools kurulu değil («Disklerin SMART verisini oku» hazır komutu kurar)."
    [ -z "$secilen" ]
    exit
fi

# disk_ozeti <aygıt> [-d tür …]: smartctl çıktısından diskin okunur özeti (SATA öznitelikleri, NVMe ve SCSI satırları). SMART
# yoksa nedeni yazılır.
disk_ozeti() {
    local aygit=$1 cikti d
    shift
    cikti=$("$SC" -i -H -A "$@" "$aygit" </dev/null 2>&1)
    # Tanınmayan USB kutu: içindeki disk çıkarılabilir değilse SATA komutları denenir (bkz. info-smart), flaş bellekte denenmez.
    if printf '%s\n' "$cikti" | grep -q 'specify device type with the -d option'; then
        for d in sat scsi; do
            [ $d = sat ] && [ "$(cat "/sys/block/${aygit#/dev/}/removable" 2>/dev/null)" != 0 ] && continue
            cikti=$("$SC" -i -H -A -d $d "$aygit" </dev/null 2>&1)
            [ $(($? & 3)) -eq 0 ] && break
        done
    fi
    printf '%s\n' "$cikti" | awk -v aygit="$aygit" '
        function deger() { sub(/^[^:]*:[ \t]*/, ""); return $0 }
        function sayi(m) { gsub(/,/, "", m); return m + 0 }
        /^(Device Model|Model Number|Product):/ { if (model == "") model = deger(); next }
        /^(User Capacity|Total NVM Capacity|Namespace 1 Size\/Capacity):/ { if (boy == "" && match($0, /\[[^]]*\]/)) boy = substr($0, RSTART + 1, RLENGTH - 2); next }
        /overall-health self-assessment test result:|^SMART Health Status:/ { saglik = deger(); next }
        /^SMART support is: *Unavailable/ { yok = 1; next }
        /^Current Drive Temperature:/ { isi = sayi($4); next }
        /^Temperature:/ { isi = sayi($2); next }
        /^Power On Hours:/ { saat = sayi($4); next }
        /^Percentage Used:/ { omur = 100 - sayi($3); if (omur < 0) omur = 0; next }
        /^Media and Data Integrity Errors:/ { hata = sayi($NF); next }
        /^Elements in grown defect list:/ { atanan = sayi($NF); next }
        /^Rotation Rate:.*Solid State/ { ssd = 1; next }
        $1 ~ /^[0-9]+$/ && $3 ~ /^0x/ && NF >= 10 {
            if ($1 == 194 || ($1 == 190 && isi == "")) isi = $10 + 0
            else if ($1 == 9) saat = $10 + 0
            else if ($1 == 5) atanan = $10 + 0
            else if ($1 == 197) bekleyen = $10 + 0
            else if ($1 == 198) bozuk = $10 + 0
            else if (ssd && ($1 == 173 || $1 == 177 || $1 == 202 || $1 == 231 || $1 == 233) && (omur == "" || $4 + 0 < omur)) omur = $4 + 0
        }
        END {
            printf "\n== %s%s%s\n", aygit, (model != "" ? " — " model : ""), (boy != "" ? " (" boy ")" : "")
            if (saglik == "" && isi == "" && saat == "") {
                print ((yok || model != "") ? "Bu disk SMART verisi sunmuyor (USB flaş bellek, sanal disk…): sıcaklığı ve sağlığı okunamaz." : "Diskin SMART verisi okunamadı.")
                exit
            }
            # Ciddi sorun sınırları anomali kuralıyla aynıdır (worker/ankamon/anomaly/disk_health.py).
            if (saglik != "" && saglik !~ /^(PASSED|OK)/) kotu = kotu ", SMART sağlık testi başarısız (" saglik ")"
            if (atanan + 0 >= 10) kotu = kotu ", " atanan " sektör yeniden atanmış"
            if (bekleyen + 0 > 0) kotu = kotu ", " bekleyen " okunamayan sektör var"
            if (bozuk + 0 > 0) kotu = kotu ", " bozuk " düzeltilemeyen sektör var"
            if (hata + 0 > 0) kotu = kotu ", " hata " veri bütünlüğü hatası var"
            if (omur != "" && omur <= 10) kotu = kotu ", SSD ömrünün %" omur " kadarı kaldı"
            if (isi + 0 >= 65) kotu = kotu ", çok sıcak (" isi " °C)"
            print (kotu == "" ? "Disk sağlığı: ciddi sorun görünmüyor" : "Disk sağlığı: CİDDİ SORUN — " substr(kotu, 3) ". Verileri yedekleyip diski değiştirmeyi planlayın.")
            print ((isi != "" && isi > 0) ? "Sıcaklık: " isi " °C" : "Sıcaklık: disk bildirmiyor")
            if (saat != "") printf "Çalışma süresi: %d saat (yaklaşık %.1f yıl)\n", saat, saat / 8760
            if (omur != "") print "Kalan SSD ömrü: %" (omur > 100 ? 100 : omur)
            if (atanan != "") print "Yeniden atanan sektör: " atanan
            if (bekleyen != "") print "Bekleyen (okunamayan) sektör: " bekleyen
            if (bozuk != "") print "Düzeltilemeyen sektör: " bozuk
            if (hata != "") print "Veri bütünlüğü hatası: " hata
        }'
}

if [ -n "$secilen" ]; then
    case $secilen in nvme*n*) secilen=${secilen%n*} ;; esac   # NVMe'de SMART denetleyiciden okunur (nvme0n1 → nvme0)
    disk_ozeti "/dev/$secilen"
else
    "$SC" --scan 2>/dev/null | sed 's/#.*//' | awk 'NF' | while read -r aygit tur; do
        [ "$tur" = "-d scsi" ] && tur=   # tarama SATA diski de scsi yazar; türü smartctl kendisi bulsun (bkz. info-smart)
        # shellcheck disable=SC2086 — tür bilinçli olarak sözcüklerine ayrılır (-d tür [-T …])
        disk_ozeti "$aygit" $tur
    done
fi
exit 0
