#!/bin/bash
# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ana makine yardımcılarını kurar/yeniler: ankamon-update (Sistem ▸ Güncelle ve Eklentiler) ve ankamon-disk (Sistem ▸ Yedekler ▸ Kopya
# yeri ▸ «Takılı disk» ve Harici disk; scripts/ankamon-disk-host.py).
# Kullanıcı isteği 2026-12-14: son kullanıcı sunucuda komut çalıştıramaz; yardımcı yoksa Ankamon kendisi kurmalı.
#
#   ankamon-yardimci-kur.sh <kurulum dizini> <hostctl dizini>      (root olarak)
#
# İki yerden çağrılır: install.sh (configure_update_helper) ve ana makinedeki ankamon-hostctl yardımcısı (arayüzün
# helper-request isteği; bkz. docker/rootfs/services/netif-ops.sh request_helper). Tek kaynak bu betiktir.
# Çalışan yardımcı betik bozulmasın diye yeni dosya olarak (mv) yerleştirilir.
set -u
export LC_ALL=C

INSTALL_DIR=${1:?kurulum dizini}
dir=${2:?hostctl dizini}
helper=/usr/local/sbin/ankamon-update
src="$INSTALL_DIR/scripts/ankamon-update-host.sh"
u=/etc/systemd/system

command -v systemctl >/dev/null 2>&1 || { echo "systemd yok; Sistem ▸ Güncelle çalışmayacak." >&2; exit 1; }
[ -f "$src" ] || { echo "$src yok; güncelleme yardımcısı kurulamadı." >&2; exit 1; }

want_path="[Unit]
Description=ankamon: Sistem ▸ Güncelle isteği (denetle / güncelle)

[Path]
PathExists=$dir/update-request

[Install]
WantedBy=paths.target"
want_svc="[Unit]
Description=ankamon: yeni sürüm denetimi ve güncelleme (Sistem ▸ Güncelle)

[Service]
Type=oneshot
TimeoutStartSec=infinity
ExecStart=$helper $INSTALL_DIR $dir"
want_timer="[Unit]
Description=ankamon: günlük yeni sürüm denetimi

[Timer]
OnCalendar=*-*-* 04:40:00
RandomizedDelaySec=45min
Persistent=true

[Install]
WantedBy=timers.target"

mkdir -p "$dir"

# Takılı disk yardımcısı. Güncelleme yardımcısından önce: o sırada güncelleme sürüyorsa bile kurulmuş olsun. python3 yoksa kurulmaz,
# arayüz bu seçeneği nedeniyle birlikte kapalı gösterir (disk-helper dosyası yok).
disk_src="$INSTALL_DIR/scripts/ankamon-disk-host.py"
disk_helper=/usr/local/sbin/ankamon-disk
want_disk_path="[Unit]
Description=ankamon: takılı disk isteği (Sistem ▸ Yedekler ▸ Kopya yeri)

[Path]
PathExists=$dir/disk-request

[Install]
WantedBy=paths.target"
want_disk_svc="[Unit]
Description=ankamon: takılı diskleri listeler, yedek kopyası için Ankamon'a bağlar
StartLimitIntervalSec=0

[Service]
Type=oneshot
TimeoutStartSec=300
ExecStart=/usr/bin/python3 -I $disk_helper $dir"
if [ -f "$disk_src" ] && [ -x /usr/bin/python3 ]; then
    if ! cmp -s "$disk_src" "$disk_helper" || [ "$(cat $u/ankamon-disk.path 2>/dev/null)" != "$want_disk_path" ] \
        || [ "$(cat $u/ankamon-disk.service 2>/dev/null)" != "$want_disk_svc" ]; then
        install -m 755 "$disk_src" "$disk_helper.new" && mv -f "$disk_helper.new" "$disk_helper" || exit 1
        printf '%s\n' "$want_disk_path" > $u/ankamon-disk.path
        printf '%s\n' "$want_disk_svc" > $u/ankamon-disk.service
        systemctl daemon-reload
    fi
    systemctl enable ankamon-disk.path >/dev/null 2>&1 || true
    if systemctl restart ankamon-disk.path; then
        # Sayı yardımcının sürümüdür: Ankamon daha yenisini isterse bu betiği yeniden çalıştırtır (restorepoint/disks.py HELPER).
        printf '2\n' > "$dir/disk-helper" && chmod 644 "$dir/disk-helper"
    else
        echo "ankamon-disk.path başlatılamadı (bkz. journalctl -u ankamon-disk)." >&2
    fi
fi

if ! cmp -s "$src" "$helper" || [ "$(cat $u/ankamon-update.path 2>/dev/null)" != "$want_path" ] \
    || [ "$(cat $u/ankamon-update.service 2>/dev/null)" != "$want_svc" ] || [ "$(cat $u/ankamon-update.timer 2>/dev/null)" != "$want_timer" ]; then
    echo "Güncelleme yardımcısı kuruluyor (ankamon-update — Sistem ▸ Güncelle)…"
    install -m 755 "$src" "$helper.new" && mv -f "$helper.new" "$helper" || exit 1
    printf '%s\n' "$want_path" > $u/ankamon-update.path
    printf '%s\n' "$want_svc" > $u/ankamon-update.service
    printf '%s\n' "$want_timer" > $u/ankamon-update.timer
    systemctl daemon-reload
fi
# Arayüzün "yardımcı kurulu" işareti (Core\UpdateControl).
printf '1\n' > "$dir/update-helper" && chmod 644 "$dir/update-helper"
systemctl enable ankamon-update.path ankamon-update.timer >/dev/null 2>&1 || true
systemctl restart ankamon-update.path || echo "ankamon-update.path başlatılamadı (bkz. journalctl -u ankamon-update)." >&2
systemctl start ankamon-update.timer >/dev/null 2>&1 || true
# İlk durum dosyası için bir denetim (arka planda; ağ yoksa çağıranı bekletmez).
systemctl start --no-block ankamon-update.service >/dev/null 2>&1 || true
