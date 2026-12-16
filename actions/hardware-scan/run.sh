#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com>

# Donanım değişikliklerini tara (Linux, root; bkz. action.json — Windows karşılığı Windows eklentisinin run.ps1'i). Cihazda değişiklik
# yapmaz. Çıktıyı worker executor/hwphys.py ayrıştırır: "HS_DISK_RAW=…", "HS_RAM=MB|tür|hız|ayarlı hız|üretici", "HS_MEMKB=<kB>",
# "HS_F_<devices.facts anahtarı>=<değer>", "HS_NET=1" (ağ kartları okunabildi). Anahtarların anlamı executor/hwfacts.py ile aynıdır.

export LC_ALL=C
lsblk -b -d -n -P -o NAME,SIZE,ROTA,TRAN,RM,TYPE,MODEL -e 1,2,7,11 2>/dev/null | while IFS= read -r l; do echo "HS_DISK_RAW=$l"; done
dmidecode -t 17 2>/dev/null | awk -F': ' '
    function flush() {
        if (inmod && size ~ /^[0-9]+ (MB|GB|TB)$/) {
            split(size, a, " ")
            mb = (a[2] == "TB" ? a[1] * 1048576 : a[2] == "GB" ? a[1] * 1024 : a[1])
            print "HS_RAM=" mb "|" type "|" spd "|" cfg "|" mfr
        }
        inmod = 0; size = ""; type = ""; spd = ""; cfg = ""; mfr = ""
    }
    /^Memory Device/ { flush(); inmod = 1 }
    /^$/ { flush() }
    /^\tSize:/ { size = $2 }
    /^\tType:/ { type = $2 }
    /^\tSpeed:/ { spd = $2 }
    /^\tConfigured (Memory|Clock) Speed:/ { cfg = $2 }
    /^\tManufacturer:/ { mfr = $2 }
    END { flush() }'
awk '/^MemTotal/{print "HS_MEMKB=" $2}' /proc/meminfo

f() { [ -n "$2" ] && echo "HS_F_$1=$2"; }
dmi() { cat "/sys/class/dmi/id/$1" 2>/dev/null; }
f product "$(echo "$(dmi sys_vendor) $(dmi product_name)" | sed 's/^ *//; s/ *$//')"
f serial "$(dmi product_serial)"
f board_serial "$(dmi board_serial)"
f bios_vendor "$(dmi bios_vendor)"
f bios_version "$(dmi bios_version)"
f bios_date "$(dmi bios_date)"
f cpu_model "$(awk -F: '/model name/{gsub(/^ +/,"",$2); print $2; exit}' /proc/cpuinfo)"
f cpu_cores "$(nproc 2>/dev/null)"
# Fiziksel çekirdek: (çekirdek, soket) çiftlerinin sayısı; lscpu yoksa /proc/cpuinfo.
phys=$(lscpu -p=CORE,SOCKET 2>/dev/null | grep -v '^#' | sort -u | wc -l)
[ "$phys" -gt 0 ] || phys=$(awk -F: '/^physical id/{p=$2} /^core id/{print p ":" $2}' /proc/cpuinfo | sort -u | wc -l)
[ "$phys" -gt 0 ] && f cpu_phys_cores "$phys"

eth=""; wifi=""
for d in /sys/class/net/*; do
    [ -e "$d/device" ] || continue
    if [ -e "$d/wireless" ] || [ -e "$d/phy80211" ]; then [ -n "$wifi" ] || wifi=${d##*/}; else [ -n "$eth" ] || eth=${d##*/}; fi
done
# Kartın marka/modeli: PCI'de lspci, USB'de aygıtın üretici + ürün adı.
chip() {
    dev=$(readlink -f "/sys/class/net/$1/device")
    name=$(lspci -s "$(basename "$dev")" 2>/dev/null | sed 's/^[^ ]* [^:]*: //')
    [ -n "$name" ] || name="$(cat "$dev/../manufacturer" 2>/dev/null) $(cat "$dev/../product" 2>/dev/null)"
    echo "$name" | sed 's/^ *//; s/ *$//'
}
if [ -n "$eth" ]; then
    f eth_chip "$(chip "$eth")"
    f eth_speed_mbps "$(cat /sys/class/net/$eth/speed 2>/dev/null | awk '$1>0{printf "%.0f", $1}')"
    # Kartın desteklediği en yüksek hız (bağlantı hızından bağımsız): ethtool "Supported link modes" bloğu.
    f eth_max_mbps "$(ethtool "$eth" 2>/dev/null | awk '/Supported link modes:/{on=1} /Supported pause|Supports auto/{on=0}
        on { while (match($0, /[0-9]+base/)) { v = substr($0, RSTART, RLENGTH - 4) + 0; if (v > m) m = v; $0 = substr($0, RSTART + RLENGTH) } }
        END { if (m) print m }')"
fi
if [ -n "$wifi" ]; then
    wmac=$(cat /sys/class/net/$wifi/phy80211/macaddress 2>/dev/null)
    f wifi_mac "${wmac:-$(cat /sys/class/net/$wifi/address 2>/dev/null)}"
    f wifi_driver "$(basename "$(readlink /sys/class/net/$wifi/device/driver 2>/dev/null)" 2>/dev/null)"
    f wifi_chip "$(chip "$wifi")"
    props=$(nmcli -t -f WIFI-PROPERTIES device show "$wifi" 2>/dev/null)
    bands=""
    echo "$props" | grep -q '2GHZ:yes' && bands="2.4"
    echo "$props" | grep -q '5GHZ:yes' && bands="${bands:+$bands,}5"
    if [ -z "$bands" ] && command -v iw >/dev/null 2>&1; then
        info=$(iw phy "$(basename "$(readlink /sys/class/net/$wifi/phy80211 2>/dev/null)")" info 2>/dev/null)
        echo "$info" | grep -q 'Band 1:' && bands="2.4"
        echo "$info" | grep -q 'Band 2:' && bands="${bands:+$bands,}5"
        echo "$info" | grep -q 'Band 4:' && bands="${bands:+$bands,}6"
    fi
    f wifi_bands "$bands"
fi
echo "HS_NET=1"
