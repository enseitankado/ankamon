# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Uzaktan yönetim servisi (Linux; son adımlardan, bağlantı anahtarından önce). Servis bu bağlantıyı
# taşıdığından iş bağlantı kapandıktan sonra yapılır: ~60 sn sonra çalışan geçici systemd zamanlayıcısı (systemd-run; yoksa
# setsid ile ayrılmış kabuk) ssh/sshd servisini ve soketini durdurup açılışta başlamaz yapar (OpenRC'de rc-update del, systemd'siz Debian'da update-rc.d), katılımın
# güvenlik duvarına eklediği izni (ufw 22/tcp, firewalld ssh) kaldırır. Program kaldırılmaz.
set -u
if ! { command -v sshd >/dev/null 2>&1 || [ -x /usr/sbin/sshd ]; }; then
    echo "Cihazda yönetim servisi yok."
    exit 0
fi
# Servis katılımdan önce de çalışıyordu (katılım betiği işaretledi): Ankamon'un kurmadığı servise dokunulmaz.
if [ -e /etc/ssh/ankamon-ssh-onceden ]; then
    rm -f /etc/ssh/ankamon-ssh-onceden
    echo "Yönetim servisi katılımdan önce de çalışıyordu; açık bırakıldı (yalnız Ankamon'un anahtarı kaldırılır)."
    exit 0
fi
is='for s in ssh sshd; do systemctl disable --now "$s.socket" "$s.service" >/dev/null 2>&1; done
if command -v rc-update >/dev/null 2>&1; then rc-update del sshd default >/dev/null 2>&1; rc-service sshd stop >/dev/null 2>&1; fi
if ! command -v systemctl >/dev/null 2>&1 && command -v update-rc.d >/dev/null 2>&1; then update-rc.d ssh disable >/dev/null 2>&1; service ssh stop >/dev/null 2>&1; fi
if command -v ufw >/dev/null 2>&1; then ufw delete allow 22/tcp >/dev/null 2>&1; fi
if command -v firewall-cmd >/dev/null 2>&1; then firewall-cmd -q --permanent --remove-service=ssh && firewall-cmd -q --reload; fi'
if command -v systemd-run >/dev/null 2>&1 && systemd-run --quiet --unit="ankamon-kaldirma-servis-$$" --on-active=60 \
        /bin/sh -c "$is" >/dev/null 2>&1; then
    :
else
    setsid nohup /bin/sh -c "sleep 60; $is" >/dev/null 2>&1 </dev/null &
fi
echo "Yönetim servisi bu bağlantı kapandıktan yaklaşık bir dakika sonra durdurulup kapatılacak, güvenlik duvarı izni kaldırılacak."
