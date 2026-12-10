# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Ankamon'un kurduğu kilitler (Linux). Ekran kilidi bu betiğin ÖNÜNE worker'ca eklenen
# executor/screenlock.py _UNLOCK ile açılır (klavye düzeni geri yüklemesi dahil; tek kaynak — bkz. executor/client_unenroll.py
# _PREFIXES). Burada: giriş kilidi (executor/inputlock.py), ses sınırı (actions/sound-control) ve giriş ekranının Wi-Fi'yi
# açmasını engelleyen polkit kuralı (actions/wifi-off). Wi-Fi'nin ve ses düzeyinin o anki durumu değiştirilmez.
set -u
D=/var/lib/ankamon-input
U=ankamon-input-lock.service
if [ -e "/etc/systemd/system/$U" ] || [ -d "$D" ]; then
    systemctl disable --now "$U" >/dev/null 2>&1
    rm -f "/etc/systemd/system/$U"
    systemctl daemon-reload
    rm -rf "$D"
    echo "Klavye/fare/dokunmatik kilidi kaldırıldı."
fi
D=/var/lib/ankamon-sound-limit
U=ankamon-sound-limit.service
if [ -e "/etc/systemd/system/$U" ] || [ -d "$D" ]; then
    systemctl disable --now "$U" >/dev/null 2>&1
    rm -f "/etc/systemd/system/$U"
    systemctl daemon-reload
    rm -rf "$D"
    echo "Ses sınırı kaldırıldı (ses düzeyi değiştirilmedi)."
fi
K=/etc/polkit-1/rules.d/49-ankamon-wifi-off.rules
if [ -e "$K" ]; then
    rm -f "$K"
    echo "Wi-Fi'yi kapalı tutan kural kaldırıldı (Wi-Fi'nin o anki durumu değiştirilmedi)."
fi
echo "Ankamon'un kurduğu kilitler kaldırıldı."
