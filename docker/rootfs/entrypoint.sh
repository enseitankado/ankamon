#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
# Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com>
# https://github.com/enseitankado/ankamon
#
# Bu program özgür yazılımdır: Free Software Foundation tarafından yayımlanan
# GNU Affero Genel Kamu Lisansı'nın 3. sürümü ya da (tercihinize bağlı olarak)
# daha sonraki herhangi bir sürümü koşulları altında yeniden dağıtabilir ve/veya
# değiştirebilirsiniz.
#
# Bu program yararlı olması umuduyla dağıtılmaktadır, ancak HİÇBİR GARANTİSİ
# YOKTUR; satılabilirlik veya belirli bir amaca uygunluk garantisi dahi
# verilmez. Ayrıntılar için GNU Affero Genel Kamu Lisansı'na bakınız.
#
# Bu programla birlikte GNU Affero Genel Kamu Lisansı'nın bir kopyasını (LICENSE
# dosyası) almış olmalısınız. Almadıysanız <https://www.gnu.org/licenses/>
# adresine bakınız.
#
# Bu dosyadan (sınıf, işlev ya da işlev içi kod bloğu dahil) alınan her türlü
# parça da AGPL-3.0-or-later ile lisanslıdır: parçayı kullanan türev eser aynı
# lisansla yayımlanmalı, bu telif/atıf bildirimi ve değişiklik notu
# korunmalıdır; değiştirilmiş sürüm ağ üzerinden hizmet olarak sunulursa
# kullanıcılarına kaynak kodu sunulmalıdır (AGPLv3 madde 4, 5, 7(b) ve 13).

# Tek konteynerin PID 1'i. Bağlı veri dizinlerini ve sahipliklerini hazırlar, sonra bütün süreçleri
# yöneten supervisord'yi devralır. Veritabanı ilklendirmesi ve göçler dbinit servisinde yapılır.
set -eu

for env_key in POSTGRES_PASSWORD; do
    eval "val=\${$env_key:-}"
    [ -n "$val" ] || { echo "Hata: $env_key tanımlı değil." >&2; exit 1; }
done

mkdir -p /data/postgres /data/grafana /data/rsyslog /data/telegraf /data/backups /data/files /run/ankamon
# Ekran görüntüleri: PHP (nobody) siler, nginx verir (bkz. worker executor/screenshot.py, ScreenshotsApi).
mkdir -p /data/screenshots && chown nobody:nginx /data/screenshots && chmod 0750 /data/screenshots
# Eklentilerin kalıcı dosyaları (ör. veri paketi yedekleri): /data/ext/<ad>/ — PHP (nobody) yazar/siler, worker (root)
# de yazabilir (dosyayı nobody'ye devreder). Çekirdek eklentiyi adıyla bilmez; alt dizini eklenti açar ve iznini kendi
# belirler (gizli olanı 0750/0700 açar). Diğerlerine yalnız GEÇİŞ (x, liste yok): eklentinin yetkisiz hesapla çalışan
# alt süreci (ör. dosya ayrıştıran bir motor) kendi alt dizinine ulaşabilsin — /data'nın geri kalanı zaten 0755.
mkdir -p /data/ext && chown nobody:nobody /data/ext && chmod 0751 /data/ext
# Yeniden başlatmada eski hazır bayrağı kalmasın; göçler yeniden denetlensin.
rm -f /run/ankamon/db-ready
# Kontrollü kapatmanın (Sistem ▸ Kapat) önceki açılıştan kalan durumu: kalırsa giriş «Ankamon kapatılıyor» diye engellenirdi.
# Host'a yazılmış ama alınmamış güç isteği de silinir (yardımcı zaten yalnız kendi açılışının isteğini uygular).
rm -rf /run/ankamon/shutdown /run/ankamon/shutdown-req
rm -f /data/hostctl/power /data/hostctl/power.tmp /data/hostctl/restart-notice

# Sistem ▸ Sunucu kabuğu: host'a SSH için konteynere özgü anahtar (yalnız root okur; webssh root çalışır). Genel kısmını
# install.sh host kullanıcısının authorized_keys'ine ekler ve /data/ssh/host-shell.conf'u yazar; o dosya yoksa kip kapalıdır.
mkdir -p /data/ssh && chown root:nobody /data/ssh && chmod 750 /data/ssh # PHP (nobody) host-shell.conf'u okur
if [ ! -s /data/ssh/host-shell ]; then
    rm -f /data/ssh/host-shell /data/ssh/host-shell.pub
    ssh-keygen -q -t ed25519 -N "" -C "ankamon-sunucu-kabugu" -f /data/ssh/host-shell
fi
chmod 600 /data/ssh/host-shell
chmod 644 /data/ssh/host-shell.pub

# PGDATA yalnız postgres kullanıcısına açık olmalı (initdb aksi halde reddeder).
chown postgres:postgres /data/postgres
chmod 700 /data/postgres
# -R: eski çok konteynerli kurulumdan kalan (uid 472) png/csv/pdf/plugins alt dizinleri de devralınır.
chown -R grafana:grafana /data/grafana

# Eski ad artıkları (tihamon -> ankamon). rsyslog'un disk kuyruğu dosya adı değişti (tihamon_pg ->
# ankamon_pg). Yeni kuyruk henüz yoksa eskisi bekleyen kayıtlarıyla devralınır: adlar eşit uzunlukta
# olduğundan .qi'deki uzunluk önekli alan bozulmadan değiştirilir. Yeni kuyruk zaten varsa eskisi boşsa
# silinir, kayıt bekliyorsa kenara alınır (kaybolmasın).
if [ -f /data/rsyslog/tihamon_pg.qi ]; then
    if [ ! -e /data/rsyslog/ankamon_pg.qi ]; then
        for f in /data/rsyslog/tihamon_pg.*; do mv "$f" "/data/rsyslog/ankamon_pg.${f##*/tihamon_pg.}"; done
        sed -i 's/:tihamon_pg:/:ankamon_pg:/' /data/rsyslog/ankamon_pg.qi
    elif grep -q '^+iQueueSize:2:1:0:$' /data/rsyslog/tihamon_pg.qi; then
        rm -f /data/rsyslog/tihamon_pg.*
    else
        mkdir -p /data/rsyslog/eski-tihamon_pg
        mv /data/rsyslog/tihamon_pg.* /data/rsyslog/eski-tihamon_pg/
    fi
fi
# Güncelleme öncesi yedekler: döndürme (install.sh, PRE_UPDATE_KEEP) yalnız *-ankamon.dump'ları sayar.
for f in /data/backups/pre-update-*-tihamon.dump; do
    if [ -e "$f" ]; then mv "$f" "${f%-tihamon.dump}-ankamon.dump"; fi
done
# rsyslog, telegraf hedef dosyası ve yedekler root süreçlerince yazılır.
chmod 755 /data/telegraf /data/files
chmod 700 /data/backups
[ -f /data/telegraf/targets.conf ] || echo '# ankamon worker tarafından üretilir' > /data/telegraf/targets.conf

exec /usr/bin/supervisord -c /opt/ankamon/supervisord.conf
