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

# LLMNR yanıtlayıcısı (llmnrd, GPL-2.0, ayrı program): Windows bilgisayarlar sunucuyu "<ad>" ve "<ad>.local" ile bulsun.
# Windows adı mDNS'in yanında LLMNR ile de (UDP 5355, 224.0.0.252) sorar; yalnız Avahi yanıtladığında, mDNS'in IPv4
# yayınını (224.0.0.251) süzen anahtarların arkasında ad çözülmüyordu (kullanıcı isteği 2026-12-01).
#
# Her ağ kartı için ayrı süreç çalışır: yanıt yalnız sorunun geldiği kartın adresleridir. Kartta IPv6 adresi varsa
# llmnrd -6 ile başlar: IPv6 üzerinden (ff02::1:3) sorulan ad da yanıtlanır, AAAA kaydı verilir (nginx [::]'de de dinler;
# kullanıcı isteği 2026-12-03). Kart takılıp çıkarılınca, IPv6 adresi gelip gidince ya da süreç düşünce 30 sn içinde
# eşitlenir; ad değişimini llmnrd kendisi izler.
# 5355'i host'ta başka bir servis (ör. systemd-resolved) tutuyorsa dokunulmaz: yanıtı o servis verir.
set -u

BIN=/opt/ankamon/llmnr/llmnrd
RUN=/run/ankamon/llmnr
say() { echo "$(date '+%F %T') llmnr: $*"; }

if [ ! -x "$BIN" ]; then
    say "llmnrd imajda yok (derlemede indirilemedi); Windows bilgisayarlar adı mDNS/NetBIOS ile arar."
    exec sleep infinity
fi
rm -rf "$RUN"
mkdir -p "$RUN"

llmnr_kartlari() {
    for d in /sys/class/net/*; do
        n=${d##*/}
        case "$n" in lo|docker*|br-*|veth*|virbr*|tun*|tap*) continue ;; esac
        ip -o addr show dev "$n" 2>/dev/null | grep -Eq ' inet6? ' && echo "$n"
    done
}

# Kartta IPv6 var mı (çekirdek IPv6'sız açıldıysa /proc/net/if_inet6 yoktur)? "6" ya da "4" yazar.
llmnr_kip() {
    if [ -e /proc/net/if_inet6 ] && ip -6 -o addr show dev "$1" 2>/dev/null | grep -q inet6; then echo 6; else echo 4; fi
}

# Port başkasında mı? Yalnız bizim süreçlerimiz yokken anlamlıdır.
llmnr_port_dolu() { ss -Hlun 2>/dev/null | grep -Eq ':5355[[:space:]]'; }

llmnr_dur() {
    for f in "$RUN"/*; do
        case "$f" in *.kip) continue ;; esac
        [ -f "$f" ] && kill "$(cat "$f")" 2>/dev/null
    done
    exit 0
}
trap llmnr_dur TERM INT

# Karta bağlanma (SO_BINDTODEVICE) 5.7 öncesi çekirdekte root ister.
ONEK="su-exec nobody"
case "$(uname -r)" in [1-4].*|5.[0-6].*) ONEK="" ;; esac

bildirildi=""
while :; do
    calisan=""
    for f in "$RUN"/*; do
        [ -f "$f" ] || continue
        case "$f" in *.kip) continue ;; esac
        if kill -0 "$(cat "$f")" 2>/dev/null; then calisan=1; else rm -f "$f" "$f.kip"; fi
    done
    if [ -z "$calisan" ] && llmnr_port_dolu; then
        [ -n "$bildirildi" ] || say "5355 portu sunucudaki başka bir serviste; LLMNR yanıtını o servis verir."
        bildirildi=1
    else
        bildirildi=""
        kartlar=$(llmnr_kartlari)
        for f in "$RUN"/*; do
            [ -f "$f" ] || continue
            case "$f" in *.kip) continue ;; esac
            n=${f##*/}
            # Kart gitti ya da IPv6 durumu değişti: süreç kapatılır, aşağıda doğru kiple yeniden açılır.
            if ! echo "$kartlar" | grep -qxF "$n" || [ "$(cat "$f.kip" 2>/dev/null)" != "$(llmnr_kip "$n")" ]; then
                kill "$(cat "$f")" 2>/dev/null; rm -f "$f" "$f.kip"
            fi
        done
        for n in $kartlar; do
            [ -f "$RUN/$n" ] && continue
            kip=$(llmnr_kip "$n")
            if [ "$kip" = 6 ]; then $ONEK "$BIN" -i "$n" -6 & else $ONEK "$BIN" -i "$n" & fi
            echo $! > "$RUN/$n"
            echo "$kip" > "$RUN/$n.kip"
        done
    fi
    sleep 30 &
    wait $!
done
