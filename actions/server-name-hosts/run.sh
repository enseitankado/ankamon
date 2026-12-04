# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Ankamon'un adını cihazın hosts dosyasına yazar (Ayarlar ▸ Ağ ▸ Bilgisayar adı; worker tasks/server_name_hosts.py yönetilen
# Linux cihazlarda kendiliğinden çalıştırır). Neden: bazı ağlar gerçek mDNS'i (UDP kaynak ve hedef portu 5353) süzer; Linux'ta
# Avahi/nss-mdns hep 5353'ten sorduğu ve LLMNR istemcisi olmadığı için cihaz sunucuyu ne <ad> ne <ad>.local ile bulur, TiHA log
# hedefi <ad>.local:514'e de loglar gitmez (2026-12-03 ölçümü; README ▸ Sunucuyu adıyla bulma).
#
# Ortam: ANKAMON_NAMES "<ad> <ad>.local", ANKAMON_MODE auto|always|off, ANKAMON_IP (boşsa SSH bağlantısının geldiği adres:
# çok kartlı sunucuda da cihazın ulaştığı adres).
#   auto   : <ad>.local yalnız mDNS ile (getent -s mdns4_minimal) bu adrese çözülüyorsa kayıt gerekmez (varsa kaldırılır),
#            çözülmüyorsa yazılır. always: her durumda yazılır. off: Ankamon'un yazdığı kayıt kaldırılır.
# Yalnız işaretli satıra dokunulur. Aynı adı başka adrese yönlendiren elle yazılmış satır değiştirilmez, uyarılır (glibc ilk
# eşleşen satırı kullanır). Hosts dosyasını cloud-init yönetiyorsa (manage_etc_hosts: her açılışta şablondan yeniden yazar,
# ör. Raspberry Pi) satır /etc/cloud/templates/hosts.*.tmpl şablonlarına da yazılır. Dosyanın kendisine yazılır (cat >):
# düğüm, izin ve bağlama bozulmaz.
# Son satır worker için: "DURUM=<yazildi|guncel|kaldirildi|mdns|yok> ADRES=<ip> CAKISMA=<0|1>".
set -eu

MARK='# ankamon-sunucu-adi'
# 2026-12-03'te rpi'ye elle yazılan satırın işareti: aynı işi görür, devralınır.
OLD_MARK='# ankamon sunucusu:'
MODE=${ANKAMON_MODE:-auto}
NAMES=${ANKAMON_NAMES:-}
IP=${ANKAMON_IP:-}
[ -n "$IP" ] || IP=${SSH_CONNECTION%% *}

case "$MODE" in auto|always|off) ;; *) echo "Geçersiz kip: $MODE" >&2; exit 2 ;; esac
[ -n "$NAMES" ] || { echo "Ad verilmedi." >&2; exit 2; }
for n in $NAMES; do
    echo "$n" | LC_ALL=C grep -Eq '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.local)?$' || { echo "Geçersiz ad: $n" >&2; exit 2; }
done
echo "$IP" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}$' || { echo "Ankamon'un adresi belirlenemedi." >&2; exit 2; }

LINE=$(printf '%s\t%s\t%s' "$IP" "$NAMES" "$MARK (Ankamon yazar; Ayarlar > Ağ > Bilgisayar adı)")

# Yazılmalı mı? auto'da <ad>.local'i yalnız mDNS ile sor: bu adrese çözülüyorsa ağ adı taşıyor, kayıt gereksiz.
want=1
local_name=
for n in $NAMES; do case $n in *.local) local_name=$n; break ;; esac; done
if [ "$MODE" = off ]; then
    want=
elif [ "$MODE" = auto ] && [ -n "$local_name" ]; then
    got=$(timeout 8 getent -s mdns4_minimal ahostsv4 "$local_name" 2>/dev/null | awk 'NR == 1 {print $1}') || got=
    if [ "$got" = "$IP" ]; then
        want=
        echo "$local_name bu cihazda ağdan bulunuyor ($IP); hosts kaydı gerekmiyor."
    elif [ -n "$got" ]; then
        echo "$local_name ağdan başka bir adrese ($got) çözülüyor; Ankamon'un bu cihazdan görünen adresi $IP yazılacak."
    else
        echo "$local_name bu cihazda ağdan bulunamıyor (ağ ad duyurularını engelliyor olabilir); hosts kaydı yazılacak."
    fi
fi

# cloud-init /etc/hosts'u yönetiyorsa yalnız bu dağıtımın şablonu (cloud-init'in seçtiği ad: hosts.<dağıtım>.tmpl) yazılır;
# öteki dağıtımların şablonlarına dokunulmaz (paket güncellemesinde gereksiz "değiştirilmiş yapılandırma" sorusu çıkmasın).
TMPL=
if grep -q manage_etc_hosts /etc/hosts 2>/dev/null; then
    for d in $( (. /etc/os-release && echo "${ID:-} ${ID_LIKE:-}") 2>/dev/null); do
        case $d in
            ubuntu|raspbian|linuxmint|pardus) d=debian ;;
            fedora|centos|rhel|rocky|almalinux|ol) d=redhat ;;
            opensuse*|sles|sled) d=suse ;;
        esac
        if [ -f "/etc/cloud/templates/hosts.$d.tmpl" ]; then TMPL=/etc/cloud/templates/hosts.$d.tmpl; break; fi
    done
fi

written=
removed=
# sync_file <dosya> <yazılsın mı (boş = hayır)>: işaretli satırı yazar ya da kaldırır; değiştiyse written/removed'a ekler.
sync_file() {
    local f=$1 w=$2 marked tmp
    [ -f "$f" ] || return 0
    marked=$(grep -cF -e "$MARK" -e "$OLD_MARK" "$f" || true)
    # Tek ve aynı satır zaten varsa dosyaya dokunma (satır sonda olmasa da).
    if [ -n "$w" ] && [ "$marked" = 1 ] && grep -qxF "$LINE" "$f"; then
        return 0
    fi
    [ -z "$w" ] && [ "$marked" = 0 ] && return 0
    tmp=$(mktemp)
    grep -vF -e "$MARK" -e "$OLD_MARK" "$f" > "$tmp" || true
    [ -n "$w" ] && printf '%s\n' "$LINE" >> "$tmp"
    if ! cat "$tmp" > "$f"; then
        rm -f "$tmp"
        echo "$f yazılamadı." >&2
        exit 1
    fi
    rm -f "$tmp"
    if [ -n "$w" ]; then written="$written $f"; else removed="$removed $f"; fi
}
sync_file /etc/hosts "$want"
[ -z "$TMPL" ] || sync_file "$TMPL" "$want"
# Başka şablonlarda kalmış işaretli satırlar (önceki sürüm ya da dağıtım değişikliği) kaldırılır.
for t in /etc/cloud/templates/hosts.*.tmpl; do
    [ -f "$t" ] && [ "$t" != "$TMPL" ] && grep -qF -e "$MARK" -e "$OLD_MARK" "$t" && sync_file "$t" ""
done

# Aynı adı başka adrese yönlendiren elle yazılmış satır (glibc ilk eşleşeni kullanır): değiştirilmez, bildirilir.
conflict=0
for n in $NAMES; do
    other=$(awk -v n="$n" -v ip="$IP" -v m="$MARK" -v o="$OLD_MARK" '
        index($0, m) || index($0, o) { next }
        { sub(/[ \t]*#.*/, "") }
        NF >= 2 { for (i = 2; i <= NF; i++) if (tolower($i) == n && $1 != ip) { print; exit } }' /etc/hosts)
    if [ -n "$other" ]; then
        conflict=1
        echo "Uyarı: /etc/hosts'taki elle yazılmış \"$other\" satırı $n adını başka adrese yönlendiriyor; o satırı düzeltin ya da silin."
    fi
done

if [ -n "$written$removed" ]; then
    command -v nscd >/dev/null 2>&1 && nscd -i hosts 2>/dev/null || true
fi
[ -z "$removed" ] || echo "Ankamon'un yazdığı kayıt kaldırıldı:$removed"
if [ -n "$want" ]; then
    if [ -n "$written" ]; then state=yazildi; echo "Kayıt yazıldı:$written → $IP $NAMES"; else state=guncel; echo "Kayıt güncel: $IP $NAMES"; fi
elif [ "$MODE" = auto ]; then
    state=mdns
elif [ -n "$removed" ]; then
    state=kaldirildi
else
    state=yok
fi
echo "DURUM=$state ADRES=$IP CAKISMA=$conflict"
