# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Log sunucusunu ayarla: TiHA m06 (Merkezi log sunucusu) ile aynı dosyayı aynı biçimde yazar; TiHA formu bu ayarı okuyabilir.
# Hedef varsayılan olarak Ankamon'un adı (<ad>.local) ve log portudur (backend Core\Actions "default_from"). ANKAMON_NAMES
# ("<ad> <ad>.local") formda alan değildir, backend JobsApi ekler: hedef Ankamon'un kendi adıysa ve cihaz bu adı çözemiyorsa
# Ankamon'un bu cihazdan görünen adresine düşülür (kullanıcı isteği 2026-12-09).
set -eu

# Ankamon'un bu cihazdan görünen adresi: bu yönetim bağlantısının geldiği adres.
SERVER_IP="${SSH_CONNECTION:-}"
SERVER_IP="${SERVER_IP%% *}"
HOST="${HOST:-}"
PORT="${PORT:-514}"
NOTE=

# Adres yapılandırma dosyasına tırnak içinde yazılır: yalnız ad / IPv4 / IPv6 karakterleri (sunucu da denetler).
case "$HOST" in
    *[!A-Za-z0-9.:-]*) echo "Geçersiz log sunucusu adresi: $HOST" >&2; exit 2 ;;
esac
case "$PORT" in
    ''|*[!0-9]*) echo "Geçersiz port: $PORT" >&2; exit 2 ;;
esac
if [ "${#PORT}" -gt 5 ] || [ "$PORT" -lt 1 ] || [ "$PORT" -gt 65535 ]; then
    echo "Geçersiz port: $PORT" >&2
    exit 2
fi

case "${PROFILE:-bakim}" in
    kapsamli) SELECTORS='*.*' ;;
    guvenlik) SELECTORS='auth,authpriv.* kern.err daemon.err' ;;
    *) PROFILE=bakim
       SELECTORS='auth,authpriv.* kern.warning daemon.notice syslog.* local0,local1,local2,local3,local4,local5,local6,local7.*' ;;
esac
# omfwd action() söz diziminde parametre TCP ve UDP için aynıdır: «UDP.RebindInterval» rsyslog 8.2302'de (Pardus ETAP 23) yok —
# yazıldığında aşağıdaki doğrulama hep düşüyor, UDP seçimi her seferinde geri dönüyordu (2026-12-07, cihazda rsyslogd -N1 ile).
[ "${PROTO:-tcp}" = udp ] || PROTO=tcp
REBIND='RebindInterval="60"'

# IPv4 ya da IPv6 yazımı mı (ad değil).
is_address() {
    case "$1" in
        *:*) return 0 ;;
        *[!0-9.]*) return 1 ;;
        *) return 0 ;;
    esac
}
# Hedef Ankamon'un kendi adı mı.
is_ankamon_name() {
    name=$(printf '%s' "$1" | LC_ALL=C tr '[:upper:]' '[:lower:]')
    for known in ${ANKAMON_NAMES:-}; do
        [ "$known" = "$name" ] && return 0
    done
    return 1
}
# TCP portu bu cihazdan açılıyor mu (en çok 5 sn). UDP'de bağlantı kurulmadığı için sınanamaz.
# shellcheck disable=SC2016  # $1/$2 iç bash'in konum parametreleri, bilerek tek tırnakta
port_open() {
    timeout 5 bash -c 'exec 3<>"/dev/tcp/$1/$2"' _ "$1" "$2" 2>/dev/null
}

if [ -z "$HOST" ]; then
    HOST=$SERVER_IP
    [ -n "$HOST" ] || { echo "Log sunucusu adresi belirlenemedi." >&2; exit 2; }
elif ! is_address "$HOST"; then
    # rsyslog adı kendisi çözer; çözemediği hedefe hiç göndermez, loglar cihazda birikir. Bazı ağlar ad duyurularını (mDNS)
    # süzer: Ankamon adını Linux cihazların hosts dosyasına yazar (actions/server-name-hosts), ama o henüz yapılmadıysa ad
    # çözülmez. Bu yüzden ad önce cihazın kendisinde, rsyslog'un kullandığı yolla (getaddrinfo — getent ahosts) çözülür.
    # Ad küçük harfe çevrilir: hosts dosyasındaki küçük harfli kayıt büyük harfli adla getaddrinfo'da bulunmuyor (sınandı).
    HOST=$(printf '%s' "$HOST" | LC_ALL=C tr '[:upper:]' '[:lower:]')
    ADDR=$(timeout 10 getent ahosts "$HOST" 2>/dev/null | awk 'NR == 1 {print $1}')
    if [ -z "$ADDR" ]; then
        if is_ankamon_name "$HOST" && [ -n "$SERVER_IP" ]; then
            NOTE="«$HOST» adı bu cihazda çözülemedi (ağ ad duyurularını engelliyor olabilir); bunun yerine Ankamon'un bu cihazdan görünen adresi $SERVER_IP yazıldı. Ankamon'un IP adresi değişirse bu işlem yeniden çalıştırılmalıdır."
            HOST=$SERVER_IP
        else
            echo "«$HOST» adı bu cihazda çözülemiyor; bu hedefe log gönderilemez. Ad yerine IP adresi yazın." >&2
            exit 2
        fi
    elif [ "$PROTO" = tcp ] && is_ankamon_name "$HOST" && [ -n "$SERVER_IP" ] && [ "$ADDR" != "$SERVER_IP" ] \
            && ! port_open "$ADDR" "$PORT" && port_open "$SERVER_IP" "$PORT"; then
        NOTE="«$HOST» bu cihazda $ADDR adresine çözülüyor ama o adresin $PORT portuna bağlanılamadı; Ankamon'un bu cihazdan görünen adresi $SERVER_IP yazıldı. Ankamon'un IP adresi değişirse bu işlem yeniden çalıştırılmalıdır."
        HOST=$SERVER_IP
    fi
fi

command -v rsyslogd >/dev/null 2>&1 || DEBIAN_FRONTEND=noninteractive apt-get install -y -o DPkg::Lock::Timeout=90 rsyslog
mkdir -p /var/lib/rsyslog
chown -R syslog:adm /var/lib/rsyslog 2>/dev/null || true

CONF=/etc/rsyslog.d/90-tiha-remote.conf
BACKUP=
[ -f "$CONF" ] && BACKUP=$(mktemp) && cp -p "$CONF" "$BACKUP"

{
    cat <<CONF_EOF
# TiHA - Dayanıklı merkezi log iletimi
# Profil: $PROFILE (Ankamon tarafından yazıldı)
# TIHA_PROFILE=$PROFILE
#
# Uzak sunucu offline olduğunda loglar kaybolmaz - diskte sıralanır.
# Sunucu geri geldiğinde birikmiş loglar otomatik gönderilir.

\$CreateDirs on
\$Umask 0000

ruleset(name="tiha_remote"
        queue.filename="tiha_remote"
        queue.type="LinkedList"
        queue.saveonshutdown="on"
        queue.maxdiskspace="2g"
        queue.size="100000"
        queue.discardseverity="0"
        queue.checkpointinterval="10") {
    action(type="omfwd"
           target="$HOST"
           port="$PORT"
           protocol="$PROTO"
           $REBIND
           action.resumeretrycount="-1"
           action.resumeinterval="30"
           action.resumeintervalmax="600")
}

# Profile göre iletilen olaylar
CONF_EOF
    for selector in $SELECTORS; do
        printf '%-60s call tiha_remote\n' "$selector"
    done
} > "$CONF"
chmod 644 "$CONF"

# Bozuk yapılandırma rsyslog'u (ve yerel kayıtları) durdurur: doğrula, olmadıysa eskiye dön.
# (TiHA'nın yazdığı action.resumeintervalmultiplier ETAP'taki rsyslog 8.2302'de yok → burada yazılmaz;
# yazılırsa -N1 her seferinde hata verir ve bu işlem hep geri dönerdi.)
# action.resumeintervalmax eski rsyslog'da yok (CentOS/RHEL 7'nin 8.24'ü; VM'de ölçüldü, 2026-12-25): o zaman bu satır olmadan denenir.
if ! rsyslogd -N1 >/dev/null 2>&1; then
    sed -i 's/^ *action\.resumeintervalmax="600")/           )/' "$CONF"
fi
if ! HATA=$(rsyslogd -N1 2>&1); then
    printf '%s\n' "$HATA" | grep -i error | head -n 2 >&2 || true
    if [ -n "$BACKUP" ]; then cp -p "$BACKUP" "$CONF"; else rm -f "$CONF"; fi
    echo "Yeni yapılandırma doğrulanamadı; önceki duruma dönüldü." >&2
    exit 1
fi
[ -n "$BACKUP" ] && rm -f "$BACKUP"

systemctl restart rsyslog
systemctl is-active --quiet rsyslog
if [ -n "$NOTE" ]; then
    echo "$NOTE"
fi
# TCP'de hedefe şu an bağlanılamıyorsa söylenir; ayar yine kalır, loglar cihazda birikir, bağlantı gelince gönderilir.
if [ "$PROTO" = tcp ] && ! port_open "$HOST" "$PORT"; then
    echo "Uyarı: $HOST:$PORT adresine şu an bağlanılamıyor; loglar cihazda birikir, bağlantı kurulunca gönderilir."
fi
echo "Loglar $HOST:$PORT/$PROTO adresine gönderiliyor (profil: $PROFILE)."
