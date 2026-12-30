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

# Postgres hazır olunca: veritabanı/rolleri (ilk açılış), şema göçlerini ve ankamon hesabını kurar,
# sonra /run/ankamon/db-ready bayrağını bırakır. Diğer servisler bu bayrağı bekler. Tek sefer çalışır.
set -eu

export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=ankamon PGPASSWORD="$POSTGRES_PASSWORD"
# Göç hataları log penceresinde görünsün: adı «psql» olan oturumlar elle açılmış sayılır (bkz. logwatch/rules.py MANUAL_APPS).
export PGAPPNAME=ankamon-dbinit

# Ani kapanıştan (elektrik kesintisi, yeniden başlatma) sonra PostgreSQL önce kurtarma yapar; yavaş diskte dakikalar
# sürebilir. Eski 60 sn sınırı aşılınca dbinit düşüyor (autorestart yok), db-ready bayrağı oluşmadığından php-fpm ve
# runner hiç başlamıyor, API 502 kalıyordu (2026-11-13, iki kez). Bu yüzden uzun bekler, ara ara durum yazar.
echo "ankamon: PostgreSQL bekleniyor…"
dbinit_pg_bekleme=1800
for dbinit_pg_saniye in $(seq 1 "$dbinit_pg_bekleme"); do
    pg_isready -q && break
    [ $((dbinit_pg_saniye % 30)) -eq 0 ] && echo "ankamon: PostgreSQL hâlâ açılıyor (kurtarma sürüyor olabilir), ${dbinit_pg_saniye} sn…"
    sleep 1
done
pg_isready -q || { echo "ankamon: PostgreSQL ${dbinit_pg_bekleme} sn içinde açılmadı." >&2; exit 1; }

# --- Yarım kalmış geri dönüş (Sistem ▸ Yedekler ▸ Geri dön, kullanıcı isteği 2026-12-29) ---
# Elektrik kesintisi veritabanı adları ve dizinler yer değiştirirken geldiyse önceki duruma dönülür. Veritabanı yoksa aşağıda boşu
# açıldığından ve servisler db-ready ile başladığından bundan ÖNCE çalışmalı; geri alınamazsa açılış durur (boş veriyle açılmasın).
# Geri dönüş motorunun kendisi de dbinit'i çalıştırır: o sırada motor yaşadığından bu adım bir şey yapmaz.
if [ -f /data/restore/gunluk.json ]; then
    (cd /opt/ankamon/worker && PG_HOST=127.0.0.1 PG_PORT=5432 PG_DB=ankamon PG_USER=ankamon PG_PASSWORD="$POSTGRES_PASSWORD" \
        python3 -m ankamon.restorepoint recover-boot) || { echo "ankamon: yarım kalan geri dönüş geri alınamadı; açılış durduruldu." >&2; exit 1; }
fi

# --- Eski ad göçü: tihamon -> ankamon (yeniden adlandırma; mevcut PGDATA'da BİR KEZ) ---
# Yeni kurulumda superuser zaten 'ankamon' (POSTGRES_USER); eski kurulumda 'tihamon'. Eskiyse, eski
# superuser'la bağlanıp rol+veritabanını yeniden adlandırırız. Kendi rolünü yeniden adlandıramadığından
# geçici superuser (ankamon_migrate) kullanılır; TimescaleDB arka plan işçileri yeniden bağlanmasın diye
# önce ALLOW_CONNECTIONS false + oturum kesme (bkz. not). SCRAM parola yeniden adlandırmada korunur.
# Önce 'ankamon' denenir: bağlanabiliyorsa göç çoktan bitmiştir. Eski adla her açılışta denemek PostgreSQL günlüğüne
# «password authentication failed for user "tihamon"» yazdırıyordu (log penceresi, 2026-12-25).
if ! psql -d postgres -tAc "SELECT 1" >/dev/null 2>&1 \
   && PGUSER=tihamon psql -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname='tihamon'" 2>/dev/null | grep -q 1 \
   && ! PGUSER=tihamon psql -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname='ankamon'" 2>/dev/null | grep -q 1; then
    echo "ankamon: eski 'tihamon' rol/veritabanı 'ankamon'a göç ediliyor…"
    PGUSER=tihamon psql -d postgres -q -v ON_ERROR_STOP=1 \
        -c "CREATE ROLE ankamon_migrate SUPERUSER LOGIN PASSWORD '$POSTGRES_PASSWORD'"
    PGUSER=ankamon_migrate psql -d postgres -q -v ON_ERROR_STOP=1 <<'SQL'
ALTER DATABASE tihamon WITH ALLOW_CONNECTIONS false;
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'tihamon' AND pid <> pg_backend_pid();
ALTER DATABASE tihamon RENAME TO ankamon;
ALTER DATABASE ankamon WITH ALLOW_CONNECTIONS true;
ALTER ROLE tihamon RENAME TO ankamon;
SQL
    PGUSER=ankamon_migrate psql -d postgres -q -c "ALTER ROLE tihamon_ro RENAME TO ankamon_ro" 2>/dev/null || true
    PGUSER=ankamon psql -d postgres -q -c "DROP ROLE ankamon_migrate" || true
    echo "ankamon: ad göçü tamam."
fi

# ankamon veritabanı yoksa oluştur (ilk açılış). psql -tc + gexec kalıbı.
if [ "$(psql -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='ankamon'")" != "1" ]; then
    echo "ankamon: ankamon veritabanı oluşturuluyor…"
    psql -d postgres -q -c "CREATE DATABASE ankamon"
fi
psql -d ankamon -q -c "CREATE EXTENSION IF NOT EXISTS timescaledb"
# İmaj yeni bir TimescaleDB getirdiyse veritabanındaki eklentiyi ona yükselt (imaj eski sürümlerin
# kitaplıklarını da taşıdığı için yükseltilmeden de açılır, ama yeni sürümün düzeltmeleri devreye girmez).
# Komut oturumun ilk komutu olmalı (-X: psqlrc yok). Başarısızlık açılışı durdurmaz; eski sürümle sürer.
if [ "$(psql -d ankamon -tAc "SELECT extversion <> default_version FROM pg_extension e
        JOIN pg_available_extensions a ON a.name = e.extname WHERE e.extname = 'timescaledb'")" = "t" ]; then
    echo "ankamon: TimescaleDB eklentisi yükseltiliyor…"
    psql -X -d ankamon -q -c "ALTER EXTENSION timescaledb UPDATE" \
        || echo "ankamon: UYARI: TimescaleDB eklentisi yükseltilemedi; eski sürümle devam ediliyor." >&2
fi

# TimescaleDB yalnız 'ankamon'da gerekir. Eski kurulumlarda imajın ilk açılış betiği onu postgres ve template1'e de kurmuş, grafana da
# template1'den kopyalanmış: yükseltilmediklerinden ilk günkü sürümde kalıyor, her birinin kendi zamanlayıcısı 6 saatte bir düşen bir iş
# çalıştırıyordu («cannot drop portal "" while it is being set up», log penceresi 2026-12-30). Hypertable varsa dokunulmaz.
for dbinit_fazla_db in template1 postgres grafana; do
    [ "$(psql -X -d "$dbinit_fazla_db" -tAc "SELECT 1 FROM pg_extension WHERE extname = 'timescaledb'" 2>/dev/null)" = "1" ] || continue
    [ "$(psql -X -d "$dbinit_fazla_db" -tAc "SELECT count(*) FROM _timescaledb_catalog.hypertable" 2>/dev/null)" = "0" ] || continue
    echo "ankamon: $dbinit_fazla_db veritabanındaki kullanılmayan TimescaleDB kaldırılıyor…"
    psql -X -d "$dbinit_fazla_db" -q -c "DROP EXTENSION timescaledb" \
        || echo "ankamon: UYARI: $dbinit_fazla_db veritabanındaki TimescaleDB kaldırılamadı." >&2
done

# Göçler (migrations + roller + saklama süreleri) ve ankamon hesabı. İkisi de yeniden çalıştırılabilir.
export PGDATABASE=ankamon
PG_GRAFANA_PASSWORD="$PG_GRAFANA_PASSWORD" PG_READONLY_PASSWORD="$PG_READONLY_PASSWORD" \
    METRICS_RAW_DAYS="$METRICS_RAW_DAYS" METRICS_5M_DAYS="$METRICS_5M_DAYS" \
    METRICS_1H_DAYS="$METRICS_1H_DAYS" LOG_DAYS="$LOG_DAYS" \
    sh /opt/ankamon/db/migrate.sh

PG_HOST=127.0.0.1 PG_PORT=5432 PG_DB=ankamon PG_USER=ankamon PG_PASSWORD="$POSTGRES_PASSWORD" \
    php /opt/ankamon/app/bin/bootstrap.php

# --- Eski ad artıkları (tihamon -> ankamon; yeniden çalıştırılabilir, artık yoksa bir şey yapmaz) ---
# Grafana'nın eski veri kaynağı (uid tihamon, ad TihaMon): provisioning aynı adla uid ankamon isteyince
# Grafana "data source not found" ile açılmaz. Grafana başlamadan (db-ready'yi bekler) eski kayıt, izinleri
# ve şifreli parolası silinir; provisioning "Ankamon" veri kaynağını yeniden kurar. Eski panolar (sağlayıcı
# "tiha-mon") Grafana'nın sahipsiz provisioning temizliğiyle gider; boş kalan klasör grafana.sh'de silinir.
if [ "$(psql -d grafana -tAc "SELECT 1 FROM data_source WHERE uid = 'tihamon'" 2>/dev/null)" = "1" ]; then
    echo "ankamon: Grafana'daki eski 'tihamon' veri kaynağı kaldırılıyor…"
    psql -d grafana -q -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
DELETE FROM permission WHERE scope = 'datasources:uid:tihamon';
DELETE FROM secrets WHERE type = 'datasource' AND namespace = 'TihaMon';
DELETE FROM data_source WHERE uid = 'tihamon';
COMMIT;
SQL
fi
# Ara sürümde (ad değişmeden önce) uid ankamon "TihaMon" adıyla kurulmuş olabilir: provisioning veri
# kaynağını adıyla arar; bulamayıp aynı uid'le yenisini eklemeye kalkmasın diye ad önceden düzeltilir.
psql -d grafana -q -c "UPDATE secrets SET namespace = 'Ankamon' WHERE type = 'datasource' AND namespace = 'TihaMon';
    UPDATE data_source SET name = 'Ankamon' WHERE uid = 'ankamon' AND name <> 'Ankamon'" 2>/dev/null || true
# Grafana'nın yönetici kullanıcısı da etapadmin → ankamon (kullanıcı isteği 2026-12-01): tercihleri korunsun, ikinci kullanıcı açılmasın.
psql -d grafana -q -c "UPDATE user_auth SET auth_id = 'ankamon' WHERE auth_module = 'authproxy' AND auth_id = 'etapadmin';
    UPDATE \"user\" SET login = 'ankamon', name = CASE WHEN name = 'etapadmin' THEN 'ankamon' ELSE name END,
                      email = CASE WHEN email = 'etapadmin' THEN 'ankamon' ELSE email END
     WHERE login = 'etapadmin' AND NOT EXISTS (SELECT 1 FROM \"user\" WHERE login = 'ankamon')" 2>/dev/null || true
# Ağ envanterinde sunucunun kendi kaydı (otomatik tür) eski adla kalmasın.
psql -d ankamon -q -c "UPDATE net_devices SET type_auto = 'Ankamon sunucusu' WHERE type_auto = 'Tiha-Mon sunucusu'"

touch /run/ankamon/db-ready
echo "ankamon: veritabanı hazır."
