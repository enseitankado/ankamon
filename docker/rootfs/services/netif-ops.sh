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

#
# Ayarlar ▸ Ağ (eski adı Ağ arabirimleri): sunucunun ağ kartını kablo çıkarmadan ETKİN / PASİF yapma (kullanıcı isteği 2026-11-10).
#
# Konteyner host ağında çalışır (network_mode: host) ve NET_ADMIN yetkisiyle (docker-compose.yml cap_add) host'un kartını
# `ip link set dev <ad> up|down` ile açıp kapatır. PHP (nobody) bunu yapamaz; API isteği /run/ankamon/netif-ops/<kimlik>.req
# dosyasına yazar (1. satır: up|down, 2. satır: arabirim adı), bu döngü (root) okur, adı KATI doğrular (desen + host'ta var +
# Docker'ın kendi arabirimi değil), uygular ve sonucu <kimlik>.done'a yazar ("ok" ya da "hata: …").
# Pasif yapılan kartlar /data/netif/disabled'da saklanır: konteyner (ya da sunucu) yeniden başlayınca yine kapatılır —
# host'un ağ yöneticisi açılışta kartı açsa da Ankamon ayarı geçerli kalır. Bkz. backend Core\NetifControl, Api\SettingsApi.
set -u

REQ=/run/ankamon/netif-ops
STATE_DIR=/data/netif
STATE="$STATE_DIR/disabled"

log() { echo "$(date '+%F %T') netif-ops: $*"; }

mkdir -p "$REQ" && chown nobody:nobody "$REQ" && chmod 700 "$REQ"
rm -f "$REQ"/*.req "$REQ"/*.done "$REQ"/*.tmp
mkdir -p "$STATE_DIR" && touch "$STATE" && chmod 644 "$STATE"

valid() {
    echo "$1" | grep -Eq '^[A-Za-z0-9_.:@-]{1,15}$' || return 1
    case "$1" in lo|docker*|br-*|veth*) return 1 ;; esac
    [ -e "/sys/class/net/$1" ]
}

# Bilgisayar adı (Ayarlar ▸ Ağ; kullanıcı isteği 2026-11-26): isteğin 1. satırı "hostname", 2. satırı yeni ad. Konteynerin
# kendi UTS ad alanı vardır (network_mode: host yalnız ağı paylaşır) — host'un adını buradan değiştiremeyiz. İstek host'taki
# ankamon-hostctl yardımcısına (install.sh kurar; systemd ankamon-hostctl.path, $HOSTCTL/request varken tetiklenir) iletilir:
# yardımcı adı doğrular, hostnamectl + /etc/hosts 127.0.1.1 + avahi-daemon yeniden başlatma uygular, sonucu $HOSTCTL/result'a,
# host'un güncel adını $HOSTCTL/current'a yazar. Başarılıysa konteynerin adı da (SYS_ADMIN ile kendi UTS'si) değişir, TLS
# sertifikası yeni adla (SAN <ad>.local — tls.sh) yeniden üretilir ve nginx yeniden yüklenir; CA aynı kaldığından CA'yı
# kurmuş tarayıcılarda yeniden bir şey gerekmez.
HOSTCTL=/data/hostctl
HOSTNAME_RE='^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'

# Konteyner yeniden kurulmadan yeniden başlarsa Docker eski adı verir: host'un güncel adını (yardımcının dosyası) uygula.
sync_container_hostname() {
    cur=$(head -n 1 "$HOSTCTL/current" 2>/dev/null || true)
    if echo "$cur" | LC_ALL=C grep -Eqi "$HOSTNAME_RE" && [ "$cur" != "$(hostname)" ]; then
        hostname "$cur" && log "konteyner adı host'la eşlendi: $cur"
    fi
}

set_hostname() {
    name=$1
    # LC_ALL=C: Türkçe yerel ayarda [a-z] "i"yi kapsamaz (host'taki yardımcıda görüldü, 2026-11-26).
    echo "$name" | LC_ALL=C grep -Eq "$HOSTNAME_RE" || { echo "hata: geçersiz ad"; return; }
    [ -s "$HOSTCTL/current" ] || { echo "hata: sunucudaki ad değiştirme yardımcısı (ankamon-hostctl) kurulu değil — install.sh --update çalıştırın"; return; }
    rm -f "$HOSTCTL/result"
    printf '%s\n' "$name" > "$HOSTCTL/request.tmp" && mv "$HOSTCTL/request.tmp" "$HOSTCTL/request"
    i=0
    while [ ! -f "$HOSTCTL/result" ] && [ $i -lt 30 ]; do sleep 1; i=$((i + 1)); done
    if [ ! -f "$HOSTCTL/result" ]; then
        rm -f "$HOSTCTL/request"
        echo "hata: sunucudaki yardımcı (ankamon-hostctl) 30 sn içinde yanıt vermedi — systemctl status ankamon-hostctl.path"
        return
    fi
    res=$(head -n 1 "$HOSTCTL/result"); rm -f "$HOSTCTL/result"
    [ "$res" = ok ] || { echo "$res"; return; }
    hostname "$name" || log "konteyner adı değiştirilemedi (host değişti)" >&2
    log "bilgisayar adı: $name" >&2
    if [ "${HTTPS_PORT:-443}" != 0 ]; then
        { /opt/ankamon/services/tls.sh && nginx -s reload; } >&2 2>&1 || log "TLS sertifikası/nginx yenilenemedi" >&2
    fi
    echo ok
}

# Güncelleme yardımcısını ana makinede kurdurur (kullanıcı isteği 2026-12-14: son kullanıcı sunucuda komut çalıştıramaz).
# ankamon-hostctl (zaten kurulu, root) $HOSTCTL/helper-request'i görünce depodaki scripts/ankamon-yardimci-kur.sh'i çalıştırır,
# sonucu helper-result'a yazar. Yardımcı varsa ya da hostctl bu işi bilmiyorsa (features'ta "helper" yok — eski kurulum) kurmaz.
request_helper() {
    [ ! -f "$HOSTCTL/update-helper" ] || { echo ok; return; }
    grep -qw helper "$HOSTCTL/features" 2>/dev/null || { echo "hata: sunucudaki yardımcı bu işi bilmiyor — sunucuyu bir kez yönetici olarak yeniden kurun/güncelleyin"; return; }
    [ ! -f "$HOSTCTL/helper-request" ] || { echo "hata: önceki istek henüz işlenmedi"; return; }
    rm -f "$HOSTCTL/helper-result"
    printf '1\n' > "$HOSTCTL/helper-request.tmp" && chmod 644 "$HOSTCTL/helper-request.tmp" \
        && mv "$HOSTCTL/helper-request.tmp" "$HOSTCTL/helper-request"
    local i=0
    while [ ! -f "$HOSTCTL/helper-result" ] && [ $i -lt 40 ]; do sleep 1; i=$((i + 1)); done
    if [ ! -f "$HOSTCTL/helper-result" ]; then rm -f "$HOSTCTL/helper-request"; echo "hata: ana makine yardımcısı yanıt vermedi"; return; fi
    local res; res=$(head -n 1 "$HOSTCTL/helper-result"); rm -f "$HOSTCTL/helper-result"
    log "güncelleme yardımcısı kurulum isteği: $res" >&2
    if [ "$res" = ok ] && [ -f "$HOSTCTL/update-helper" ]; then echo ok; else echo "${res:-hata: yardımcı kurulamadı}"; fi
}

# Sistem ▸ Güncelle (kullanıcı isteği 2026-12-12): "update-check" / "update-apply" isteği ana makinedeki ankamon-update
# yardımcısına $HOSTCTL/update-request dosyasıyla iletilir (systemd ankamon-update.path tetiklenir). Sonuç ve ilerleme asenkron:
# update-status / update-run / update.log (bkz. backend Core\UpdateControl). Güncelleme isteğinde durum hemen "çalışıyor"
# yazılır: yardımcı dosyayı almadan önceki aralıkta arayüz "boşta" görmesin.
request_update() {
    [ -f "$HOSTCTL/update-helper" ] || { echo "hata: sunucudaki güncelleme yardımcısı (ankamon-update) kurulu değil — arayüzde Sistem ▸ Güncelle'den kurulabilir"; return; }
    [ ! -f "$HOSTCTL/update-request" ] || { echo "hata: önceki istek henüz işlenmedi"; return; }
    if [ "$1" = apply ]; then
        printf 'state=running\nstarted=%s\nfinished=\nmessage=Güncelleme başlatılıyor\n' "$(date +%s)" > "$HOSTCTL/update-run.tmp" \
            && chmod 644 "$HOSTCTL/update-run.tmp" && mv "$HOSTCTL/update-run.tmp" "$HOSTCTL/update-run"
    fi
    printf '%s\n' "$1" > "$HOSTCTL/update-request.tmp" && chmod 644 "$HOSTCTL/update-request.tmp" \
        && mv "$HOSTCTL/update-request.tmp" "$HOSTCTL/update-request"
    log "ana makine güncelleme isteği: $1" >&2
    echo ok
}

# Sistem ▸ Eklentiler (kullanıcı isteği 2026-12-12): "ext-remove" / "ext-install" — istek satırları: işlem, eklenti adı, işlemi
# başlatan kullanıcı kimliği. ext-install'da PHP'nin $REQ/stage-<ad>/ altına hazırladığı eklenti dosyaları (yalnız root'un
# aktarabileceği) hostctl/ext-in/<ad>'a alınır; gerisini ana makine yardımcısı yapar (silme/yerleştirme, imaj derleme, yeniden başlatma).
request_ext() {  # $1 işlem, $2 ad, $3 kullanıcı kimliği
    local op=$1 name=$2 by=${3:-0}
    printf '%s' "$name" | grep -Eq '^[a-z0-9][a-z0-9_-]{0,40}$' || { echo "hata: geçersiz eklenti adı"; return; }
    case "$by" in ''|*[!0-9]*) by=0 ;; esac
    [ -f "$HOSTCTL/update-helper" ] || { echo "hata: sunucudaki güncelleme yardımcısı (ankamon-update) kurulu değil — arayüzde Sistem ▸ Güncelle'den kurulabilir"; return; }
    [ ! -f "$HOSTCTL/update-request" ] || { echo "hata: önceki istek henüz işlenmedi"; return; }
    if [ "$op" = ext-install ]; then
        [ -d "$REQ/stage-$name" ] || { echo "hata: yüklenecek eklenti dosyaları bulunamadı"; return; }
        rm -rf "$HOSTCTL/ext-in/$name"; mkdir -p "$HOSTCTL/ext-in"
        cp -a "$REQ/stage-$name" "$HOSTCTL/ext-in/$name" || { echo "hata: eklenti dosyaları aktarılamadı"; return; }
        rm -rf "$REQ/stage-$name"
        chown -R root:root "$HOSTCTL/ext-in/$name" 2>/dev/null
        chmod -R u+rwX,go+rX "$HOSTCTL/ext-in/$name"
    fi
    printf 'state=running\nstarted=%s\nfinished=\nmessage=İşlem başlatılıyor\n' "$(date +%s)" > "$HOSTCTL/update-run.tmp" \
        && chmod 644 "$HOSTCTL/update-run.tmp" && mv "$HOSTCTL/update-run.tmp" "$HOSTCTL/update-run"
    : > "$HOSTCTL/update.log"; chmod 644 "$HOSTCTL/update.log"
    printf '%s %s %s\n' "$op" "$name" "$by" > "$HOSTCTL/update-request.tmp" && chmod 644 "$HOSTCTL/update-request.tmp" \
        && mv "$HOSTCTL/update-request.tmp" "$HOSTCTL/update-request"
    log "ana makine eklenti isteği: $op $name" >&2
    echo ok
}

sync_container_hostname

# Açılışta: kayıtlı pasif kartları yeniden kapat (yoksa — kart çıkarılmış — atla).
while read -r name; do
    [ -n "$name" ] && valid "$name" && ip link set dev "$name" down 2>/dev/null && log "pasif (kayıtlı): $name"
done < "$STATE"

# Güncelleme yardımcısı yoksa (ör. bu özellikten önce kurulmuş sistem) Ankamon kendisi kurdurur; kullanıcıdan komut istenmez.
# Arka planda ve açılıştan biraz sonra: hostctl'in features dosyasını yazmış olması beklenir. Sonuç yalnız günlüğe yazılır.
if [ ! -f "$HOSTCTL/update-helper" ]; then
    ( sleep 20; r=$(request_helper); [ "$r" = ok ] || log "güncelleme yardımcısı kendiliğinden kurulamadı: $r" ) &
fi

while true; do
    for req in "$REQ"/*.req; do
        [ -f "$req" ] || continue
        action=$(sed -n 1p "$req")
        name=$(sed -n 2p "$req")
        extra=$(sed -n 3p "$req")
        rm -f "$req"
        result="ok"
        if [ "$action" = hostname ]; then
            result=$(set_hostname "$name")
        elif [ "$action" = ext-remove ] || [ "$action" = ext-install ]; then
            result=$(request_ext "$action" "$name" "$extra")
        elif [ "$action" = helper-install ]; then
            result=$(request_helper)
        elif [ "$action" = update-check ] || [ "$action" = update-apply ]; then
            result=$(request_update "${action#update-}")
        elif ! valid "$name"; then
            result="hata: geçersiz ya da bulunamayan arabirim"
        elif [ "$action" = down ] || [ "$action" = up ]; then
            if out=$(ip link set dev "$name" "$action" 2>&1); then
                grep -vxF "$name" "$STATE" > "$STATE.tmp" || true
                [ "$action" = down ] && echo "$name" >> "$STATE.tmp"
                mv "$STATE.tmp" "$STATE" && chmod 644 "$STATE"
                log "$name: $action"
            else
                result="hata: $out"
                log "$name: $action başarısız: $out"
            fi
        else
            result="hata: bilinmeyen işlem"
        fi
        done_file="${req%.req}.done"
        printf '%s\n' "$result" > "$done_file.tmp" && chmod 644 "$done_file.tmp" && mv "$done_file.tmp" "$done_file"
    done
    sleep 1
done
