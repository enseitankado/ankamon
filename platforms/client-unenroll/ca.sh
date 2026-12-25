# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Ankamon güvenlik sertifikası (Linux): katılım betiğinin install_ca'sının tersi. Sistem deposundaki
# ankamon.crt (Debian/Pardus/Ubuntu, RHEL/Fedora, Arch, openSUSE yolları) silinip depo yenilenir; tarayıcıların NSS
# depolarından (Chromium ~/.pki/nssdb, Firefox profilleri) "Ankamon Yerel CA" takma adlı sertifika çıkarılır (certutil varsa).
set -u
sistem=
f=/usr/local/share/ca-certificates/ankamon.crt
[ -e "$f" ] && rm -f "$f" && update-ca-certificates >/dev/null 2>&1 && sistem=1
# update-ca-certificates silinen sertifikanın bağlarını (ankamon.pem ve <özet>.0) boşta bırakır; yalnız Ankamon'unkiler silinir.
for l in /etc/ssl/certs/*; do
    [ -L "$l" ] && [ ! -e "$l" ] || continue
    case "$(basename "$l") $(readlink "$l")" in *ankamon.pem*|*ankamon.crt*) rm -f "$l"; sistem=1 ;; esac
done
f=/etc/pki/ca-trust/source/anchors/ankamon.crt
[ -e "$f" ] && rm -f "$f" && update-ca-trust extract >/dev/null 2>&1 && sistem=1
f=/etc/ca-certificates/trust-source/anchors/ankamon.crt
[ -e "$f" ] && rm -f "$f" && trust extract-compat >/dev/null 2>&1 && sistem=1
f=/etc/pki/trust/anchors/ankamon.crt
[ -e "$f" ] && rm -f "$f" && update-ca-certificates >/dev/null 2>&1 && sistem=1
nss=0
if command -v certutil >/dev/null 2>&1; then
    for db in /root/.pki/nssdb /home/*/.pki/nssdb /root/.mozilla/firefox/* /home/*/.mozilla/firefox/*; do
        [ -d "$db" ] || continue
        case $db in *firefox*) [ -f "$db/cert9.db" ] || continue ;; esac
        i=0
        while [ "$i" -lt 5 ] && certutil -d "sql:$db" -D -n "Ankamon Yerel CA" >/dev/null 2>&1; do i=$((i + 1)); done
        [ "$i" -gt 0 ] && nss=$((nss + 1))
    done
fi
[ -n "$sistem" ] && echo "Ankamon sertifikası sistemin güvenilen sertifikalarından çıkarıldı."
[ "$nss" -gt 0 ] && echo "Ankamon sertifikası $nss tarayıcı deposundan çıkarıldı."
[ -z "$sistem" ] && [ "$nss" -eq 0 ] && echo "Cihazda Ankamon sertifikası yok."
exit 0
