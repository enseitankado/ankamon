# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Kurulum kayıtları ve yedek dosyaları (Linux): katılım kaydı (/var/log/ankamon-katilim.log), Sistem
# güncelle'nin kaydı ve durum dosyaları (actions/system-update; güncelleme sürüyorsa bırakılır), metrik izleme kaldırmanın
# /etc/modules yedeği ve yarıda kalmış oturum açmanın LightDM ayarı (executor/accounts.py) silinir; /var/lib/ankamon boşaldıysa
# o da. Yönetim servisi ayarının yedeği (sshd_config.ankamon-yedek) bağlantı anahtarı maddesindedir.
set -u
n=0
sil() { for f in "$@"; do [ -e "$f" ] && rm -f "$f" && n=$((n + 1)); done; return 0; }
# Katılımın kurduğu paketler (cihazda yoksa kurar: ethtool). SSH sunucusunu da o kurduysa paket adları servis maddesine bırakılır:
# kayıt burada silinir, servis bu bağlantıyı taşıdığından en son kaldırılır (service.sh).
p=$(ankamon_katilim_paketleri)
for x in $p; do ankamon_tek_paket "$x" | grep -v '^Bırakıldı'; done
for x in $p; do ankamon_tek_paket "$x"; done   # ikinci tur: ilkinde kaldırılanın bağımlılıkları
ankamon_ssh_isaret
sil /var/log/ankamon-katilim.log /etc/modules.ankamon-yedek /etc/lightdm/lightdm.conf.d/99-ankamon-oturum-ac.conf
if systemctl is-active --quiet ankamon-sistem-guncelle 2>/dev/null; then
    echo "Sistem güncellemesi sürüyor; kaydı ve durum dosyaları bırakıldı."
else
    sil /var/log/ankamon-sistem-guncelle.log /var/lib/ankamon/sistem-guncelle.rc /var/lib/ankamon/sistem-guncelle.sh
fi
# Bileşen sürüm izleri (kullanıcı isteği 2026-12-21; worker executor/components.py).
for f in /var/lib/ankamon/bilesenler/*; do sil "$f"; done
# Katılımın Ankamon paket önbelleğini depo olarak kullanırken paket yöneticisinin bıraktığı kopyalar (dnf, yum, zypper).
for d in /var/cache/libdnf5/ankamon-* /var/cache/dnf/ankamon-* /var/cache/yum/*/*/ankamon-* /var/cache/zypp/*/ankamon-*; do
    [ -e "$d" ] && rm -rf "$d" && n=$((n + 1))
done
# Ankamon'un kurduğu paketlerin artık gerekmeyen bağımlılıkları; kayıt boşaldıysa silinir (executor/pkg_track).
ankamon_paket_artik
rmdir /var/lib/ankamon/kilitli-hesaplar /var/lib/ankamon/bilesenler /var/lib/ankamon 2>/dev/null
if [ "$n" -gt 0 ]; then
    echo "$n kayıt/yedek dosyası silindi."
else
    echo "Silinecek kayıt ya da yedek dosyası yok."
fi
