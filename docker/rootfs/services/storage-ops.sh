#!/bin/sh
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

# Disk kullanımı penceresinin root yetkisi gerektiren kalıcı silmeleri (yedekler, rsyslog kuyruğu).
#
# PHP (nobody) bu dizinlere erişemez ve konteynerde sudo yoktur; bu yüzden API silinecekleri
# /run/ankamon/storage-ops/<kimlik>.req dosyasına yazar, bu döngü (root) 2 sn'de bir okur, adları KATI
# desenlerle doğrular (yalnız bilinen dosya/klasör adları — yol, joker kabul edilmez), siler ve silinen
# adedi <kimlik>.done'a yazar (bkz. backend Core\Storage::rootRequest). İstek biçimi:
#   1. satır: hedef — "backups", "homebackups", "logqueue" ya da "export" (indirme dosyası hazırla — bkz. export_files)
#   homebackups: satır başına görev dizini (job-<sayı>) ya da "*" (cihazların ev dizini yedekleri)
#   backups : satır başına dosya adı (config|full|grafana-YYYYMMDD-HHMMSS.dump, files-YYYYMMDD-HHMMSS.tar.gz),
#             "*" (tümü) ya da "<tür>:*" (o türün tümü, ör. "full:*")
#   logqueue: "live" (rsyslog'un bekleyen disk kuyruğu — rsyslog durdurulur, ankamon_pg.* silinir,
#             yeniden başlatılır; parça parça silmek kuyruğun konum dosyasını bozar) ya da
#             "bozuk-YYYYMMDD-HHMMSS" (rsyslog.sh'ın açılışta kenara aldığı bozuk kuyruk klasörü)
set -u

REQ=/run/ankamon/storage-ops
BACKUPS="${BACKUP_DIR:-/data/backups}"
SPOOL=/data/rsyslog
# İndirme dosyaları (export hedefi): nginx X-Accel-Redirect ile /_exports/'tan verir (bkz. nginx-default.conf,
# backend StorageExportApi); 60 dakikadan eski olanlar döngüde silinir.
EXPORTS=/data/.exports
# Yedek dosyası adları (bkz. docker/backup/backup.sh): veritabanı dökümleri .dump, dosya yedeği .tar.gz.
# pre-update-…: güncelleme öncesi yedekler (install.sh); other: dizinde duran, bunlara uymayan dosyalar.
BACKUP_RE='^((config|full|grafana|files)-[0-9]{8}-[0-9]{6}\.(dump|tar\.gz)|pre-update-[A-Za-z0-9-]+\.dump)$'
OTHER_RE='^[A-Za-z0-9][A-Za-z0-9._-]*$'
HOME_BACKUPS=/data/home-backups

log() { echo "$(date '+%F %T') storage-ops: $*"; }

mkdir -p "$REQ" && chown nobody:nobody "$REQ" && chmod 700 "$REQ"
rm -f "$REQ"/*.req "$REQ"/*.done "$REQ"/*.tmp
mkdir -p "$EXPORTS" && rm -f "$EXPORTS"/* && chown root:nginx "$EXPORTS" && chmod 750 "$EXPORTS"

# Bir istek satırının (ad, "*" ya da "<tür>:*") karşılık geldiği yedek dosyalarını basar. Nokta bildirimleri ve son sonuçlar
# buradan silinmez: bildirim, parçaları silinince kendiliğinden gider (yedek_noktasi.py artik).
backup_files() {
    name=$1
    for f in "$BACKUPS"/*; do
        [ -f "$f" ] || continue
        b=$(basename "$f")
        case "$b" in nokta-*|son-sonuclar.json|*.tmp) continue ;; esac
        if ! echo "$b" | grep -Eq "$BACKUP_RE"; then
            echo "$b" | grep -Eq "$OTHER_RE" || continue
            case "$name" in "*"|"other:*"|"$b") echo "$f" ;; esac
            continue
        fi
        case "$name" in
            "*") echo "$f" ;;
            *:\*) case "$b" in "${name%:*}"-*) echo "$f" ;; esac ;;
            *) [ "$b" = "$name" ] && echo "$f" ;;
        esac
    done
}

# backups isteği: stdin'den adlar; silinen adedi basar. Son sağlam yedek noktasının dosyaları silinmez (kullanıcı isteği 2026-12-29).
delete_backups() {
    n=0
    korunan=$(python3 /opt/ankamon/backup/yedek_noktasi.py korunan "$BACKUPS")
    while read -r name; do
        for f in $(backup_files "$name"); do
            echo "$korunan" | grep -qxF "$(basename "$f")" && continue
            rm -f "$f" && n=$((n + 1)) && log "yedek silindi: $(basename "$f")" >&2
        done
    done
    python3 /opt/ankamon/backup/yedek_noktasi.py artik "$BACKUPS" >/dev/null
    sh /opt/ankamon/backup/summary.sh
    echo "$n"
}

# homebackups isteği: cihazların ev dizini yedekleri (Yedekle/Geri al), görev dizini başına bir satır; silinen adedi basar.
delete_home_backups() {
    n=0
    while read -r name; do
        for d in "$HOME_BACKUPS"/job-*; do
            [ -d "$d" ] && [ ! -L "$d" ] || continue
            b=$(basename "$d")
            echo "$b" | grep -Eq '^job-[0-9]+$' || continue
            [ "$name" = "*" ] || [ "$name" = "$b" ] || continue
            rm -r -f -- "$d" && n=$((n + 1)) && log "ev dizini yedeği silindi: $b" >&2
        done
    done
    sh /opt/ankamon/backup/summary.sh
    echo "$n"
}

# logqueue isteği: stdin'den adlar; silinen dosya adedini basar.
delete_logqueue() {
    n=0
    while read -r name; do
        if [ "$name" = live ]; then
            set -- "$SPOOL"/ankamon_pg.*
            [ -e "$1" ] || continue
            # rsyslog SIGKILL ile durur (bkz. supervisord.conf) — kuyruk dosyalarını yazarken silinmesin.
            supervisorctl stop rsyslog >&2
            for f in "$SPOOL"/ankamon_pg.*; do
                [ -f "$f" ] && rm -f "$f" && n=$((n + 1))
            done
            supervisorctl start rsyslog >&2
            log "rsyslog bekleyen kuyruğu silindi ($n dosya)" >&2
            continue
        fi
        echo "$name" | grep -Eq '^bozuk-[0-9]{8}-[0-9]{6}$' || continue
        [ -d "$SPOOL/$name" ] || continue
        c=$(find "$SPOOL/$name" -type f | wc -l)
        rm -rf "${SPOOL:?}/$name" && n=$((n + c)) && log "bozuk kuyruk klasörü silindi: $name ($c dosya)" >&2
    done
    echo "$n"
}

# export isteği (Disk kullanımı ▸ İndir): ilk satır tür (logqueue), kalanlar adlar (silmedeki biçim).
# İndirme dosyasını EXPORTS'a hazırlar ve adını basar; bir şey yoksa boş satır. Kuyruk tar.gz ile (dosyalar root'a ait, 0600). Yedekler
# buradan çıkmaz: kurtarma parolasıyla kilitlenerek restore-ops'ta hazırlanır (worker/ankamon/restorepoint/package.py).
export_files() {
    read -r kind
    id="$(date +%Y%m%d-%H%M%S)-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')"
    list=$(mktemp)
    case "$kind" in
        logqueue)
            while read -r name; do
                if [ "$name" = live ]; then
                    for f in "$SPOOL"/ankamon_pg.*; do [ -f "$f" ] && basename "$f"; done
                elif echo "$name" | grep -Eq '^bozuk-[0-9]{8}-[0-9]{6}$' && [ -d "$SPOOL/$name" ]; then
                    echo "$name"
                fi
            done | sort -u > "$list"
            if [ -s "$list" ]; then
                out="$id-log-kuyrugu.tar.gz"
                tar -czf "$EXPORTS/$out" -C "$SPOOL" -T "$list"
            fi
            ;;
    esac
    rm -f "$list"
    if [ -n "${out:-}" ] && [ -f "$EXPORTS/$out" ]; then
        chmod 644 "$EXPORTS/$out"
        log "indirme hazırlandı: $out" >&2
        echo "$out"
    else
        echo ""
    fi
}

while true; do
    find "$EXPORTS" -maxdepth 1 -type f -mmin +60 -delete 2>/dev/null
    for req in "$REQ"/*.req; do
        [ -f "$req" ] || continue
        target=$(head -n 1 "$req")
        case "$target" in
            backups) n=$(tail -n +2 "$req" | delete_backups) ;;
            homebackups) n=$(tail -n +2 "$req" | delete_home_backups) ;;
            logqueue) n=$(tail -n +2 "$req" | delete_logqueue) ;;
            export) n=$(tail -n +2 "$req" | export_files) ;;
            *) n=0; log "bilinmeyen hedef: $target" ;;
        esac
        rm -f "$req"
        out="${req%.req}.done"
        echo "${n:-0}" > "$out.tmp" && chmod 644 "$out.tmp" && mv "$out.tmp" "$out"
    done
    sleep 2
done
