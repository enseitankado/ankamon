#!/bin/bash
# SPDX-FileCopyrightText: 2026 Özgür Koca
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Başarım skorunu ölç (Linux): 7-Zip'in yerleşik benchmark'ını (3 tur, bütün iş parçacıkları) çalıştırır. 7-Zip internetten değil
# Ankamon'un önbelleğinden (nginx /ankamon-7zip/) çekilir ve SHA-256 özetiyle doğrulanır. Çıktı aynen yazılır; skoru (sıkıştırma
# ve açma derecelerinin geometrik ortalaması) worker hesaplar (executor/sevenzip_cache.py parse_benchmark).
# Ortam: ANKAMON_7Z_DOSYALAR "<anahtar>=<sha256> …", ANKAMON_7Z_PORT, ANKAMON_7Z_YOL, ANKAMON_7Z_PASLAR, ANKAMON_7Z_SOZLUK.

case "$(uname -m)" in
    x86_64|amd64)       key=linux-x64 ;;
    aarch64|arm64)      key=linux-arm64 ;;
    armv7*|armv6*|armhf|arm) key=linux-arm ;;
    i?86)               key=linux-x86 ;;
    *) echo "Bu işlemci mimarisi ($(uname -m)) için 7-Zip ikilisi yok."; exit 1 ;;
esac

want=""
for kv in $ANKAMON_7Z_DOSYALAR; do
    [ "${kv%%=*}" = "$key" ] && want=${kv#*=}
done
if [ -z "$want" ]; then
    echo "Ankamon'un 7-Zip önbelleğinde $key ikilisi yok. Sistem ▸ Zamanlanmış görevler ▸ «7-Zip önbelleğini güncelle» görevini çalıştırın (ankamon hesabı)."
    exit 1
fi

ipr=${SSH_CONNECTION%% *}
ip=$ipr
case $ip in *:*) ip="[$ip]" ;; esac
url="http://$ip:${ANKAMON_7Z_PORT:-80}${ANKAMON_7Z_YOL:-/ankamon-7zip}/$key/7zz"

indir() {
    if command -v curl >/dev/null 2>&1; then curl -fsS --max-time 120 -o "$2" "$1"
    elif command -v wget >/dev/null 2>&1; then wget -q -T 120 -O "$2" "$1"
    else echo "curl ya da wget gerekir."; return 1; fi
}

T=""
for base in /tmp /var/tmp /dev/shm "$HOME"; do
    [ -d "$base" ] && [ -w "$base" ] || continue
    d=$(mktemp -d "$base/ankamon-7z.XXXXXX" 2>/dev/null) || continue
    # noexec bağlı bölümlerde çalıştırılamaz: dene, olmazsa sıradakine geç.
    if indir "$url" "$d/7zz" 2>"$d/err" && chmod 755 "$d/7zz" && "$d/7zz" i >/dev/null 2>&1; then T=$d; break; fi
    [ -s "$d/err" ] && cat "$d/err"
    rm -rf "$d"
done
if [ -z "$T" ]; then
    echo "7-Zip Ankamon'dan indirilemedi ya da bu cihazda çalıştırılamadı ($url)."
    exit 1
fi
trap 'rm -rf "$T"' EXIT

if [ "$(sha256sum "$T/7zz" | cut -d' ' -f1)" != "$want" ]; then
    echo "İndirilen 7-Zip'in SHA-256 özeti Ankamon'un bildirdiğiyle tutmadı; ölçüm yapılmadı."
    exit 1
fi

passes=${ANKAMON_7Z_PASLAR:-3}
dict=${ANKAMON_7Z_SOZLUK:-24}
echo "Ölçüm başlıyor: 7-Zip (Ankamon önbelleği), $passes tur, bütün işlemci çekirdekleri/iş parçacıkları; sürüm $ANKAMON_7Z_SURUM"
"$T/7zz" b "$passes" "-md=$dict" 2>&1
rc=$?
if [ $rc -ne 0 ]; then
    echo "7-Zip benchmark çıkış kodu: $rc"
    exit $rc
fi
