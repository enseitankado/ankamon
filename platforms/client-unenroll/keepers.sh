# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Hazır tutma hizmetleri (Linux): katılım betiğinin (backend/config/enroll, wol_setup ve WoL hazır tutma)
# kurduğu ankamon-wol-hazir-tut.service + /usr/local/sbin/ankamon-wol-hazir-tut, systemd uyku kancası (ankamon-wol) ve udev
# kuralı (81-ankamon-wol.rules) kaldırılır. Ağ kartının o anki uzaktan açma ayarı (ethtool / NetworkManager) değiştirilmez.
set -u
bulundu=
U=ankamon-wol-hazir-tut.service
if [ -e "/etc/systemd/system/$U" ]; then
    systemctl disable --now "$U" >/dev/null 2>&1
    rm -f "/etc/systemd/system/$U"
    systemctl daemon-reload
    bulundu=1
fi
for f in /usr/local/sbin/ankamon-wol-hazir-tut /usr/lib/systemd/system-sleep/ankamon-wol /lib/systemd/system-sleep/ankamon-wol; do
    [ -e "$f" ] && rm -f "$f" && bulundu=1
done
R=/etc/udev/rules.d/81-ankamon-wol.rules
if [ -e "$R" ]; then
    rm -f "$R"
    udevadm control --reload 2>/dev/null
    bulundu=1
fi
if [ -n "$bulundu" ]; then
    echo "Uzaktan açma ayarını hazır tutan hizmet, uyku kancası ve aygıt kuralı kaldırıldı (kartın o anki ayarı değişmedi)."
else
    echo "Cihazda hazır tutma hizmeti yok."
fi
