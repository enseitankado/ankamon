# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Uzaktan yönetim servisi (Linux; son adımlardan, bağlantı anahtarından önce). Servis bu bağlantıyı
# taşıdığından iş bağlantı kapandıktan sonra yapılır: ~60 sn sonra çalışan geçici systemd zamanlayıcısı (systemd-run; yoksa
# setsid ile ayrılmış kabuk) ssh/sshd servisini ve soketini durdurup açılışta başlamaz yapar (OpenRC'de rc-update del, systemd'siz Debian'da update-rc.d), katılımın
# güvenlik duvarına eklediği izni (ufw 22/tcp, firewalld ssh) kaldırır.
#
# SSH sunucusunu Ankamon kurduysa program da silinir, Ankamon kurmadıysa hiçbir şeyine dokunulmaz (kullanıcı kararı 2026-12-24).
# Kanıt katılım betiğinin cihazdaki kaydıdır (executor/pkg_track.py ENROLL_FN ankamon_ssh_isaret). Katılımdan eski sunucu ayarı ve
# sunucu anahtarları (önceden kurulup kaldırılmış SSH'den kalan) kullanıcınındır, bırakılır. Kayıt yoksa kimin kurduğu bilinemez:
# servis yalnız kapatılır, program kalır.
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
ankamon_ssh_isaret
sil=
if [ -s /etc/ssh/ankamon-ssh-kurdu ]; then
    paket=$(grep -oE '[a-z0-9][a-z0-9+._-]*' /etc/ssh/ankamon-ssh-kurdu | tr '\n' ' ')
    ref=/run/ankamon-kaldirma-ssh
    touch -r /etc/ssh/ankamon-ssh-kurdu "$ref"
    sil='
if command -v dpkg-query >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive; e=remove
    # Ayar dosyası bu kurulumda oluştuysa (oluşma anı; değişme anı paketin derlenme tarihidir) ayarlar da silinir; bilinmiyorsa kalır.
    [ "$(stat -c %W /etc/ssh/sshd_config 2>/dev/null || echo 0)" -ge "$(stat -c %Y '"$ref"')" ] && e=purge
    p="'"$paket"'"
    baska() { apt-get -q -s $e $p 2>/dev/null | awk "/^(Purg|Remv) / { print \$2 }" | while read -r x; do case " $p " in *" $x "*) ;; *) echo "$x";; esac; done; }
    [ -z "$(baska)" ] || p=openssh-server
    [ -z "$(baska)" ] && apt-get -q -y -o DPkg::Lock::Timeout=300 $e $p >/dev/null 2>&1
elif command -v rpm >/dev/null 2>&1; then for p in '"$paket"'; do rpm -e "$p" >/dev/null 2>&1; done
elif command -v apk >/dev/null 2>&1; then apk del -q '"$paket"' >/dev/null 2>&1
elif command -v pacman >/dev/null 2>&1; then for p in '"$paket"'; do pacman -R --noconfirm "$p" >/dev/null 2>&1; done
fi
if ! command -v sshd >/dev/null 2>&1 && [ ! -x /usr/sbin/sshd ]; then
    find /etc/ssh -maxdepth 1 -type f \( -name "ssh_host_*" -o -name "sshd_config.*" \) -newer '"$ref"' -exec rm -f {} +
fi
rm -f '"$ref"' /run/systemd/transient/ankamon-kaldirma-servis-*.timer'
fi
is='for s in ssh sshd; do systemctl disable --now "$s.socket" "$s.service" >/dev/null 2>&1; done
if command -v rc-update >/dev/null 2>&1; then rc-update del sshd default >/dev/null 2>&1; rc-service sshd stop >/dev/null 2>&1; fi
if ! command -v systemctl >/dev/null 2>&1 && command -v update-rc.d >/dev/null 2>&1; then update-rc.d ssh disable >/dev/null 2>&1; service ssh stop >/dev/null 2>&1; fi
if command -v ufw >/dev/null 2>&1; then ufw delete allow 22/tcp >/dev/null 2>&1; fi
if command -v firewall-cmd >/dev/null 2>&1; then firewall-cmd -q --permanent --remove-service=ssh && firewall-cmd -q --reload; fi'"$sil"
if command -v systemd-run >/dev/null 2>&1 && systemd-run --quiet --unit="ankamon-kaldirma-servis-$$" --on-active=60 \
        /bin/sh -c "$is" >/dev/null 2>&1; then
    :
else
    setsid nohup /bin/sh -c "sleep 60; $is" >/dev/null 2>&1 </dev/null &
fi
if [ -n "$sil" ]; then
    echo "Ankamon'un kurduğu SSH sunucusu, bu bağlantı kapandıktan yaklaşık bir dakika sonra programıyla birlikte kaldırılacak ($paket)."
else
    echo "Yönetim servisi bu bağlantı kapandıktan yaklaşık bir dakika sonra durdurulup kapatılacak, güvenlik duvarı izni kaldırılacak. Programı kimin kurduğu bu cihazda kayıtlı değil; program silinmedi."
fi
