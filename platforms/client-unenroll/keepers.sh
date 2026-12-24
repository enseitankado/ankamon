# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Hazır tutma hizmetleri (Linux): katılım betiğinin (backend/config/enroll, wol_setup ve WoL hazır tutma)
# kurduğu ankamon-wol-hazir-tut.service + /usr/local/sbin/ankamon-wol-hazir-tut, systemd uyku kancası (ankamon-wol) ve udev
# kuralı (81-ankamon-wol.rules) kaldırılır. Ağ kartının o anki uzaktan açma ayarı (ethtool) değiştirilmez: yeniden başlayınca
# cihazın kendi ayarı geçerli olur. Aynı hizmet, NetworkManager bağlantı profiline de «wake-on-lan = magic» yazar; profil katılım
# başladıktan sonra değişmişse varsayılana döndürülür. Daha önce açılmışsa hizmet profile dokunmamıştır (dosya eskidir): bırakılır.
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
bas=$(tr '\r' '\n' 2>/dev/null < /var/log/ankamon-katilim.log | sed -n '1s/^\(20[0-9-]* [0-9:]*\) .*/\1/p')
bas=$(date -d "${bas:-yok}" +%s 2>/dev/null)
if [ -n "$bulundu" ] && [ -n "$bas" ] && command -v nmcli >/dev/null 2>&1; then
    for u in $(nmcli -t -f UUID,TYPE connection show 2>/dev/null | sed -n 's/:802-3-ethernet$//p'); do
        [ "$(nmcli -g 802-3-ethernet.wake-on-lan connection show "$u" 2>/dev/null)" = magic ] || continue
        f=$(nmcli -t -f UUID,FILENAME connection show 2>/dev/null | sed -n "s/^$u://p" | sed 's/\\:/:/g')
        [ -f "$f" ] && [ "$(stat -c %Y "$f")" -ge "$bas" ] || continue
        nmcli connection modify "$u" 802-3-ethernet.wake-on-lan default 2>/dev/null \
            && echo "Bağlantı profilindeki uzaktan açma ayarı varsayılana döndü: ${f##*/}"
    done
fi
if [ -n "$bulundu" ]; then
    echo "Uzaktan açma ayarını hazır tutan hizmet, uyku kancası ve aygıt kuralı kaldırıldı (kartın o anki ayarı değişmedi)."
else
    echo "Cihazda hazır tutma hizmeti yok."
fi
