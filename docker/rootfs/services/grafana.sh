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

# Grafana: sensör grafikleri. Durumunu da Postgres'te tutar; oturum nginx auth_request ile devralınır.
# Yapılandırmanın tamamı ortam değişkenleriyle (GF_*) verilir.
set -eu

. /opt/ankamon/services/wait-db.sh

export \
    GF_PATHS_DATA=/data/grafana \
    GF_PATHS_PROVISIONING=/etc/ankamon/grafana/provisioning \
    GF_SERVER_HTTP_ADDR=127.0.0.1 \
    GF_SERVER_HTTP_PORT=3000 \
    GF_SERVER_ROOT_URL="http://localhost/grafana/" \
    GF_SERVER_SERVE_FROM_SUB_PATH=true \
    GF_DATABASE_TYPE=postgres \
    GF_DATABASE_HOST=127.0.0.1:5432 \
    GF_DATABASE_NAME=grafana \
    GF_DATABASE_USER=grafana \
    GF_DATABASE_PASSWORD="$PG_GRAFANA_PASSWORD" \
    GF_DATABASE_SSL_MODE=disable \
    GF_SECURITY_ADMIN_USER=ankamon \
    GF_SECURITY_ADMIN_PASSWORD="$GRAFANA_ADMIN_PASSWORD" \
    GF_SECURITY_ALLOW_EMBEDDING=true \
    GF_AUTH_PROXY_ENABLED=true \
    GF_AUTH_PROXY_HEADER_NAME=X-WEBAUTH-USER \
    GF_AUTH_PROXY_HEADER_PROPERTY=username \
    GF_AUTH_PROXY_AUTO_SIGN_UP=true \
    GF_AUTH_PROXY_HEADERS=Role:X-WEBAUTH-ROLE \
    GF_AUTH_DISABLE_LOGIN_FORM=true \
    GF_AUTH_DISABLE_SIGNOUT_MENU=true \
    GF_USERS_ALLOW_SIGN_UP=false \
    GF_USERS_DEFAULT_THEME=light \
    GF_USERS_DEFAULT_LANGUAGE=tr-TR \
    GF_ANALYTICS_REPORTING_ENABLED=false \
    GF_ANALYTICS_CHECK_FOR_UPDATES=false \
    GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES=false \
    GF_NEWS_NEWS_FEED_ENABLED=false \
    GF_PLUGINS_PREINSTALL_DISABLED=true \
    GF_DASHBOARDS_DEFAULT_HOME_DASHBOARD_PATH=/etc/ankamon/grafana/dashboards/cihaz-genel-bakis.json \
    ANKAMON_RO_PASSWORD="$PG_READONLY_PASSWORD"

# Eski ad artığı (tihamon -> ankamon): eski panolar sahipsiz provisioning temizliğiyle silinince "Tiha-Mon" klasörü boş kalır.
# Grafana AÇILMADAN, kendi veritabanından silinir: kayıt başka bir Grafana sürümünün biçimiyle (folder.grafana.app/v1) yazılmışsa
# kurulu sürüm onu API'den ne okuyabilir ne silebilir ("no kind Folder is registered", 500; 2026-12-27). İçinde herhangi bir şey
# varsa dokunulmaz; tablo ya da klasör yoksa hiçbir şey yapmaz. Hata Grafana'nın açılmasını engellemez.
PGAPPNAME=ankamon-grafana PGPASSWORD="$PG_GRAFANA_PASSWORD" psql -h 127.0.0.1 -U grafana -d grafana -qAtX -v ON_ERROR_STOP=1 <<'SQL' || echo "grafana: eski Tiha-Mon klasörü temizlenemedi" >&2
DO $eski$
DECLARE k text;
BEGIN
    IF to_regclass('resource') IS NULL OR to_regclass('resource_history') IS NULL OR to_regclass('dashboard') IS NULL THEN
        RETURN;
    END IF;
    FOR k IN SELECT r.name FROM resource r
              WHERE r."group" = 'folder.grafana.app' AND r.resource = 'folders'
                AND r.value::jsonb #>> '{spec,title}' = 'Tiha-Mon'
                AND r.value::jsonb #>> '{metadata,annotations,grafana.app/managedBy}' = 'classic-file-provisioning'
                AND NOT EXISTS (SELECT 1 FROM resource i WHERE i.folder = r.name)
                AND NOT EXISTS (SELECT 1 FROM dashboard d WHERE d.folder_uid = r.name)
    LOOP
        DELETE FROM resource_history WHERE "group" = 'folder.grafana.app' AND resource = 'folders' AND name = k;
        DELETE FROM resource WHERE "group" = 'folder.grafana.app' AND resource = 'folders' AND name = k;
        RAISE NOTICE 'eski Tiha-Mon klasörü kaldırıldı';
    END LOOP;
END $eski$;
SQL

exec grafana server --homepath=/usr/share/grafana --config=/etc/grafana.ini
