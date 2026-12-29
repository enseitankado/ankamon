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

# Rutin yedekleme döngüsü — plan Sistem ▸ Yedekler'den yönetilir (settings.backup_policy; her turda policy.py okur).
# Saklama her türde gündür; kurumun çalışmadığı günler sayılmaz (kullanıcı isteği 2026-12-30, yedek_noktasi.py saklanan_gunler).
#   config-*.dump   : logs/metrics verisi hariç her şey (kullanıcılar, cihazlar, ayarlar); N saatte bir.
#   grafana-*.dump  : Grafana veritabanı; yapılandırma yedeğiyle birlikte alınır, aynı günler saklanır.
#   full-*.dump     : loglar ve sensör verisi dahil tam veritabanı yedeği; seçili günlerde, belirlenen saatte.
#   files-*.tar.gz  : /data altındaki dosya depoları (TLS anahtarları, dosya yöneticisi, araçlar, ekran görüntüleri…);
#                     files-exclude.conf'takiler hariç — yeni açılan /data dizini kendiliğinden girer. Günde bir.
#   nokta-*.json    : yedek noktası bildirimi (kullanıcı isteği 2026-12-29, yedek_noktasi.py). Günlük tam yedek, aynı damgalı
#                     grafana-* ve files-* ile BİRLİKTE alınır, üçü de baştan sona okunup denetlenir; son sağlam nokta silinmez.
#                     Tam yedek kapalıysa dosya yedeği kendi saatinde tek başına alınır.
# Ev dizini yedeklerinin (/data/home-backups, "Yedekle/Geri al") saklama süresi de burada uygulanır (saatte bir).
# "Şimdi al" istekleri settings.backup_run'dan okunur (backend Api\BackupsApi::run). Son sonuçlar
# /run/ankamon/backup-status.json'a, yeniden başlatınca silinmesin diye $DIR/son-sonuclar.json'a da yazılır. Dosyalar önce .tmp olarak yazılır, diske eşitlenip yeniden adlandırılır:
# yarıda kesilen yedek geçerli görünmez.
set -u
umask 077   # dökümlerde parola özetleri ve anahtarlar var; arayüzün okuduğu durum dosyası açıkça 644 yapılır
export PGAPPNAME=ankamon-backup   # adı «psql» olan oturumun hatası log penceresine yazılmaz (logwatch/rules.py)

DIR="${BACKUP_DIR:-/backups}"
HERE=$(dirname "$0")
STATUS=/run/ankamon/backup-status.json
HOME_BACKUPS=/data/home-backups
SONUCLAR="$DIR/son-sonuclar.json"
# Geri dönüş motoruyla (worker/ankamon/restorepoint) ortak kilit: geri dönülürken yedek alınmaz, yedek alınırken geri dönülmez.
KILIT=/run/ankamon/backup.lock
mkdir -p "$DIR"

log() { echo "$(date '+%F %T') $*"; }

yedek_noktasi() { nice -n 10 python3 "$HERE/yedek_noktasi.py" "$@"; }

sql() { psql -d ankamon -X -Atq -c "$1" 2>/dev/null; }

read_policy() {
    eval "$(sql "SELECT json_build_object('plan', (SELECT value FROM settings WHERE key = 'backup_policy'),
        'saatler', (SELECT value->'work_hours' FROM settings WHERE key = 'organization'))::text" | python3 "$HERE/policy.py")"
}

# Tür başına son sonuç: <tür>_AT (epoch), <tür>_OK (1/0), <tür>_MSG; çalışan tür RUNNING.
# DONE_REQUEST: türlerinin hepsi biten son "Şimdi al" isteğinin kimliği (settings.backup_run.request) — isteyen (Sistem ▸ Kapat'ın
# kapatma yürütücüsü, worker/ankamon/shutdown) kendi isteğinin bittiğini buradan anlar; sonuç zamanına bakmak, o sırada biten
# zamanlanmış bir yedeği kendi isteği sanabiliyordu.
RUNNING=""
DONE_REQUEST=""
BUDAMA=1
for k in config full files home; do eval "${k}_AT=0 ${k}_OK=1 ${k}_MSG=''"; done

json_str() { printf '%s' "$1" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()), end="")'; }

write_status() {
    {
        printf '{"updated":%s,"running":%s,"request":%s' "$(date +%s)" "$(json_str "$RUNNING")" "$(json_str "$DONE_REQUEST")"
        for k in config full files home; do
            eval "at=\$${k}_AT ok=\$${k}_OK msg=\$${k}_MSG"
            printf ',"%s":{"at":%s,"ok":%s,"message":%s}' "$k" "$at" "$([ "$ok" = 1 ] && echo true || echo false)" "$(json_str "$msg")"
        done
        printf '}\n'
    } > "$STATUS.tmp" && chmod 644 "$STATUS.tmp" && mv "$STATUS.tmp" "$STATUS"
    if [ -z "$RUNNING" ]; then cp "$STATUS" "$SONUCLAR.tmp" && mv "$SONUCLAR.tmp" "$SONUCLAR"; fi
}

result() { # result <tür> <1|0> <ileti>
    eval "${1}_AT=$(date +%s) ${1}_OK=$2"
    eval "${1}_MSG=\$3"
}

yerine_koy() { # yerine_koy <dosya> — .tmp'yi diske eşitleyip asıl adını verir
    sync "$1.tmp" 2>/dev/null || sync
    mv "$1.tmp" "$1" && return 0
    ERR="$(basename "$1") yerine konamadı"
    log "HATA: $ERR"
    rm -f "$1.tmp"
    return 1
}

dump() { # dump <çıktı dosyası> <veritabanı> [pg_dump seçenekleri…]
    out=$1; db=$2; shift 2
    if pg_dump -Fc -Z 6 -d "$db" "$@" -f "$out.tmp" 2>/tmp/pg_dump.err; then
        yerine_koy "$out" || return 1
        log "tamam: $(basename "$out") ($(du -h "$out" | cut -f1))"
    else
        ERR="$(basename "$out") alınamadı: $(tail -n 3 /tmp/pg_dump.err | tr '\n' ' ')"
        log "HATA: $ERR"
        rm -f "$out.tmp"
        return 1
    fi
}

prune() { # prune <önek> <saklanacak gün> <yeni alınanın damgası>
    yedek_noktasi buda "$DIR" "$1" "$2" "$3" "$KAPALI_GUNLER" | while read -r f; do
        [ -n "$f" ] && log "silindi: $f"
    done
}

newest() { # newest <önek> <uzantı> → en yeni dosyanın epoch zamanı (yoksa 0)
    f=$(ls -1t "$DIR"/"$1"-*."$2" 2>/dev/null | head -n 1)
    if [ -n "$f" ]; then stat -c %Y "$f"; else echo 0; fi
}

run() { # run <tür> — yedeği alır, sonucu kaydeder; başarıda 0 döner
    RUNNING=$1; write_status
    ERR=""
    rm -f /tmp/backup.msg
    if "${1}_backup"; then
        result "$1" 1 "$(cat /tmp/backup.msg 2>/dev/null)"
        rc=0
    else
        result "$1" 0 "${ERR:-bilinmeyen hata}"
        rc=1
    fi
    RUNNING=""; write_status
    return $rc
}

config_backup() {
    ts=$(date +%Y%m%d-%H%M%S)
    # Hypertable verisi _timescaledb_internal şemasındaki parçalarda durur; onları dışarıda bırakmak yeter.
    dump "$DIR/config-$ts.dump" ankamon --exclude-table-data='_timescaledb_internal.*' || return 1
    prune config "$CONFIG_DAYS" "$ts"
    dump "$DIR/grafana-$ts.dump" grafana || return 1
    prune grafana "$CONFIG_DAYS" "$ts"
    echo "config-$ts.dump + grafana-$ts.dump" > /tmp/backup.msg
}

# Tam yedek = yedek noktası: veritabanı + panolar + dosyalar aynı damgayla, sonra denetim ve bildirim. Dosya yedeğinin sonucu kendi
# türüne de yazılır (Sistem ▸ Kapat ve Zamanlanmış görevler türleri ayrı izler). Dosyalar alınamazsa döküm yine geçerlidir ama
# nokta sayılmaz: bildirimi yazılmaz. Budama sonuç ne olursa olsun çalışır: her gece bozulan yedekler diski doldurmasın.
full_backup() {
    ts=$(date +%Y%m%d-%H%M%S)
    yedek_noktasi_al "$ts"
    noktanin_sonucu=$?
    # Geri dönmeden önceki noktada budama yok: dönülmek istenen yedek en eskisiyse onu silerdi.
    [ "$BUDAMA" = 1 ] || return $noktanin_sonucu
    bozulan=$(yedek_noktasi yeniden-denetle "$DIR")
    [ -z "$bozulan" ] || log "HATA: $bozulan"
    prune full "$FULL_DAYS" "$ts"
    [ "$FILES_ON" != 1 ] || prune files "$FILES_DAYS" "$ts"   # eski sürümden kalan, noktaya bağlı olmayan arşivler
    return $noktanin_sonucu
}

yedek_noktasi_al() { # yedek_noktasi_al <damga>
    dump "$DIR/full-$ts.dump" ankamon || return 1
    parcalar="full-$ts.dump"
    dump "$DIR/grafana-$ts.dump" grafana || return 1
    if [ "$FILES_ON" = 1 ]; then
        if files_arsivle "$ts"; then
            result files 1 "$(cat /tmp/backup.msg)"
            parcalar="$parcalar + files-$ts.tar.gz"
        else
            result files 0 "$ERR"
            echo "$parcalar (dosya yedeği alınamadı; yedek noktası oluşmadı)" > /tmp/backup.msg
            return 0
        fi
    fi
    if ! ileti=$(yedek_noktasi yaz "$DIR" "$ts"); then
        ERR="yedek noktası $ts bozuk: $ileti"
        log "HATA: $ERR"
        return 1
    fi
    log "yedek noktası denetlendi: $ts"
    echo "$parcalar — denetlendi" > /tmp/backup.msg
}

# /data'nın dosya yedeğine girecek alt dizinleri (files-exclude.conf'takiler hariç; gizli dizinler dahil).
files_dirs() {
    for d in /data/* /data/.[!.]*; do
        [ -d "$d" ] || continue
        n=$(basename "$d")
        grep -q "^$n	" "$HERE/files-exclude.conf" 2>/dev/null && continue
        echo "$n"
    done
}

# Eklentilerin yedek dışı yolları (ext/<ad>/files-exclude.conf — aynı biçim, yol /data altına göre, ör. ext/<ad>/cache):
# tar --exclude seçenekleri. Çekirdek eklentiyi adıyla bilmez; /data/ext bütün olarak yedeğe girer, bunlar hariç.
ext_excludes() {
    for f in /opt/ankamon/ext/*/files-exclude.conf; do
        [ -f "$f" ] || continue
        grep -v '^#' "$f" | cut -f1 | while read -r p; do
            case "$p" in ''|/*|*..*|*' '*) continue ;; esac
            echo "--exclude=$p"
        done
    done
}

files_backup() {
    ts=$(date +%Y%m%d-%H%M%S)
    files_arsivle "$ts" && prune files "$FILES_DAYS" "$ts"
}

files_arsivle() { # files_arsivle <damga>
    ts=$1
    out="$DIR/files-$ts.tar.gz"
    list=$(files_dirs)
    if [ -z "$list" ]; then
        ERR="yedeklenecek dosya deposu yok"
        return 1
    fi
    # shellcheck disable=SC2086,SC2046
    if tar -czf "$out.tmp" $(ext_excludes) -C /data $list 2>/tmp/tar.err; then
        yerine_koy "$out" || return 1
        log "tamam: $(basename "$out") ($(du -h "$out" | cut -f1)): $(echo $list)"
    else
        ERR="files-$ts.tar.gz alınamadı: $(tail -n 3 /tmp/tar.err | tr '\n' ' ')"
        log "HATA: $ERR"
        rm -f "$out.tmp"
        return 1
    fi
    echo "files-$ts.tar.gz ($(echo $list))" > /tmp/backup.msg
}

# Ev dizini yedekleri: saklama süresini aşan görev dizinleri (worker executor/backup.py cleanup yalnız yeni yedek
# alınırken temizler; burada saatte bir). Yalnız HOME_BACKUPS altındaki job-<sayı> dizinleri.
home_backup() {
    n=0
    now=$(date +%s)
    for d in "$HOME_BACKUPS"/job-*; do
        [ -d "$d" ] || continue
        case "$(basename "$d")" in job-[0-9]*) ;; *) continue ;; esac
        if [ $((now - $(stat -c %Y "$d"))) -gt $((HOME_KEEP_HOURS * 3600)) ]; then
            rm -r -f -- "$d" && n=$((n + 1))
        fi
    done
    [ "$n" -gt 0 ] && log "ev dizini yedekleri: $n eski görev dizini silindi (${HOME_KEEP_HOURS} saatten eski)"
    echo "$n eski görev dizini silindi (${HOME_KEEP_HOURS} saatten eski)" > /tmp/backup.msg
}

# Yedekler sekmesinin okuduğu özet (/run/ankamon/backups.json; silen storage-ops servisi de aynı betiği çağırır).
write_summary() { sh "$HERE/summary.sh"; }

# backup.sh nokta geri-donus: geri dönmeden önce şu anki durumun yedek noktası (kullanıcı isteği 2026-12-29). Kilit çağıranda;
# dosya deposu yedeği planda kapalı olsa da alınır. Hata iletisi stderr'e, çıkış kodu 1.
if [ "${1:-}" = nokta ]; then
    export NOKTA_KAYNAK="${2:-geri-donus}"
    BUDAMA=0
    read_policy
    FILES_ON=1
    ERR=""
    full_backup && grep -q denetlendi /tmp/backup.msg
    nokta_sonucu=$?
    write_summary
    [ "$nokta_sonucu" = 0 ] || echo "${ERR:-$(cat /tmp/backup.msg)}" >&2
    exit "$nokta_sonucu"
fi
exec 9>"$KILIT"
flock 9
rm -f "$DIR"/*.tmp
chmod 600 "$DIR"/*.dump "$DIR"/*.tar.gz 2>/dev/null
if [ -f "$SONUCLAR" ]; then
    eval "$(yedek_noktasi durum "$SONUCLAR")"
else   # bu sürümün ilk açılışı: tam yedek hiç alınmamış sayılır, ilk yedek noktası hemen oluşur
    config_AT=$(newest config dump)
    files_AT=$(newest files tar.gz)
fi
last_home=0
read_policy
log "yedekleme başladı (yapılandırma: ${CONFIG_EVERY} saatte bir, yedek noktası: ${FULL_AT}, son ${FULL_DAYS} gün saklanır)"
write_status
flock -u 9
tick=0
while true; do
    flock -n 9 || { sleep 5; continue; }   # yedekten dönülüyor
    [ -f /run/ankamon/db-ready ] || { flock -u 9; sleep 5; continue; }
    read_policy
    # "Şimdi al" istekleri (Sistem ▸ Yedekler, Sistem ▸ Kapat): settings.backup_run = {"kinds": [...], "request": "<kimlik>"?}
    # — okunurken silinir. Kimlik varsa türlerin hepsi bitince durum dosyasına yazılır (DONE_REQUEST).
    pending=$(sql "DELETE FROM settings WHERE key = 'backup_run' RETURNING value::text")
    kinds=$(printf '%s' "$pending" | python3 -c '
import json, sys
t = sys.stdin.read().strip()
kinds = (json.loads(t).get("kinds") or []) if t else []
print(" ".join(k for k in kinds if k in ("config", "full", "files", "home")))' 2>/dev/null)
    request=$(printf '%s' "$pending" | python3 -c '
import json, re, sys
t = sys.stdin.read().strip()
r = str((json.loads(t).get("request") or "") if t else "")
print(r if re.fullmatch(r"[A-Za-z0-9-]{1,64}", r) else "")' 2>/dev/null)
    case " $kinds " in *" full "*) [ "$FILES_ON" = 1 ] && kinds=$(echo " $kinds " | sed 's/ files / /') ;; esac   # nokta dosyaları da alır
    for k in $kinds; do
        log "elle istenen yedek: $k"
        NOKTA_KAYNAK=elle; export NOKTA_KAYNAK
        run "$k"
        unset NOKTA_KAYNAK
        write_summary
    done
    if [ -n "$request" ]; then
        DONE_REQUEST=$request
        write_status
    fi
    if [ $((tick % 6)) -eq 0 ]; then
        now=$(date +%s)
        # Saat geri alındıysa (pili bitmiş anakart) ileri tarihli son deneme yedeği durdurmasın.
        if [ "$CONFIG_ON" = 1 ] && { [ $((now - config_AT)) -ge $((CONFIG_EVERY * 3600)) ] || [ "$config_AT" -gt $((now + 120)) ]; }; then
            run config   # hata da zamanı ilerletir (result): sonraki deneme bir aralık sonra, sonuç panelde
        fi
        # Sunucu o saatte kapalıysa açıldığında telafi edilir — akşam saatinde de (yedek_noktasi.py zamani).
        if [ "$FULL_ON" = 1 ] && yedek_noktasi zamani "$FULL_AT" "$full_AT" "$FULL_WEEK"; then
            run full
        fi
        if [ "$FILES_ON" = 1 ] && [ "$FULL_ON" != 1 ] && yedek_noktasi zamani "$FILES_AT" "$files_AT"; then
            run files
        fi
        if [ $((now - last_home)) -ge 3600 ]; then
            run home
            last_home=$now
        fi
        write_summary
    fi
    tick=$((tick + 1))
    flock -u 9
    sleep 10
done
