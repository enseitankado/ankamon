-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Her başlatmada çalışır: roller, yetkiler ve .env'deki saklama süreleri.
-- psql değişkenleri migrate.sh tarafından verilir.

-- Grafana'nın kendi veritabanı ve rolü.
SELECT 'CREATE ROLE grafana LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'grafana') \gexec
ALTER ROLE grafana PASSWORD :'grafana_password';
SELECT 'CREATE DATABASE grafana OWNER grafana' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'grafana') \gexec

-- Grafana veri kaynağı için salt-okunur rol: yalnız izleme verisi, kullanıcı/oturum/ayar tabloları değil.
SELECT 'CREATE ROLE ankamon_ro LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ankamon_ro') \gexec
ALTER ROLE ankamon_ro PASSWORD :'readonly_password';
GRANT CONNECT ON DATABASE ankamon TO ankamon_ro;
GRANT USAGE ON SCHEMA public TO ankamon_ro;
GRANT SELECT ON metrics, metrics_tag, metrics_5m, metrics_1h,
                v_metrics, v_metrics_5m, v_metrics_1h, v_devices TO ankamon_ro;
-- Loglar bu rolde YOK (yetki denetimi 2026-12-24): Grafana'yı «Sensörler» (metrics) yetkisi açar ve Grafana'da her izleyici veri
-- kaynağına serbest sorgu yazabilir — sistem loglarını görme yetkisi (logs.system) olmayan kullanıcı bütün logları okuyabiliyordu.
REVOKE ALL ON logs FROM ankamon_ro;
-- v_devices çağıranın yetkisiyle çalışır (göç 063 security_invoker): alttaki tabloda yalnız görünümün sütunları okunur. Bu yetki
-- yokken Grafana panoları boş kalıyordu (kullanıcı bildirimi 2026-12-01).
GRANT SELECT (id, label, hostname, ip, mac, location, online, exporter_ok, last_seen_at) ON devices TO ankamon_ro;
-- Sensör panosunun grup süzgeci (göç 133): grup tablolarının kendisi okunmaz, yalnız bu işlev çağrılır.
GRANT EXECUTE ON FUNCTION ankamon_group_devices(text) TO ankamon_ro;

-- Saklama süreleri: ham veri → 5 dk özet → saatlik özet; loglar. İlke yalnız yoksa ya da süresi değiştiyse yeniden kurulur: yeni ilke
-- hemen çalışır, her açılışta kurulunca aşağıdaki yetki komutlarıyla aynı anda aynı tablolara dokunup «tuple concurrently updated» /
-- «deadlock detected» ile düşüyordu (log penceresi, 2026-12-30).
SELECT k.komut
FROM (VALUES ('metrics', :metrics_raw_days), ('metrics_5m', :metrics_5m_days), ('metrics_1h', :metrics_1h_days), ('logs', :log_days)) AS s(ad, gun)
CROSS JOIN LATERAL (VALUES (1, format('SELECT remove_retention_policy(%L, if_exists => TRUE)', s.ad)),
                           (2, format('SELECT add_retention_policy(%L, make_interval(days => %s))', s.ad, s.gun))) AS k(sira, komut)
WHERE NOT EXISTS (SELECT 1 FROM timescaledb_information.jobs j
                  WHERE j.proc_name = 'policy_retention' AND j.hypertable_schema = 'public' AND j.hypertable_name = s.ad
                    AND (j.config->>'drop_after')::interval = make_interval(days => s.gun))
ORDER BY s.ad, k.sira \gexec

-- Varlık grubu yetkileri (göç 063): yeni eklenen çekirdek/eklenti tablolarına da kapsam ilkeleri/gölge görünümleri.
SELECT ankamon_scope_sync();
-- Yalnız varlığı temsil eden cihaz kayıtları (asset_only, göç 132: yazıcı, telefon, yönetilmeyen bilgisayar) ağ envanteridir; «Ağ»
-- yetkisi ister (yetki denetimi 2026-12-25). Eklentilerin istekleri `devices` adıyla bu süzülmüş görünümü okur (Core\ManagedDevices):
-- hiçbiri bu kayıtları tanımaz, Demirbaş/Ahenk/Wi-Fi listelerine düşüyorlardı. Her açılışta yeniden kurulur ki yeni sütunları da
-- taşısın; devices'in bir sütununu silen ya da türünü değiştiren göç önce bu görünümü siler (DROP VIEW IF EXISTS ankamon_managed.boards, ankamon_managed.devices).
CREATE SCHEMA IF NOT EXISTS ankamon_managed;
DROP VIEW IF EXISTS ankamon_managed.boards, ankamon_managed.devices;
CREATE VIEW ankamon_managed.devices WITH (security_invoker = true) AS SELECT * FROM public.devices WHERE NOT asset_only;
-- Eski ad (göç 053): Demirbaş eklentisi cihazları `boards` ile okur; her telefona bir demirbaş kartı açıyordu.
CREATE VIEW ankamon_managed.boards WITH (security_invoker = true) AS SELECT * FROM ankamon_managed.devices;
GRANT USAGE ON SCHEMA ankamon_managed TO ankamon_scoped;
GRANT SELECT, INSERT, UPDATE, DELETE ON ankamon_managed.devices, ankamon_managed.boards TO ankamon_scoped;
-- Grafana («Sensörler» yetkisi): yönetilmeyen varlıkların adı ve adresi panolarda da serbest sorguda da görünmez.
DROP POLICY IF EXISTS ankamon_ro_managed ON devices;
CREATE POLICY ankamon_ro_managed ON devices AS RESTRICTIVE FOR SELECT TO ankamon_ro USING (NOT asset_only);
-- Derinlemesine savunma (kullanıcı isteği 2026-11-27): varlık erişimi gruplarla sınırlı kullanıcının veritabanı rolü kendi
-- (ve başkasının) grup yetkilerini hiçbir kod yolundan yazamasın — yalnız yönetici (Kullanıcılar ▸ Hesaplar) yazar. Cihaz
-- sütunu olmayan diğer tablolar (users, settings, sessions …) uygulama yolları gerektirdiğinden kapsamlı role açık kalır;
-- onları rota erişim düzeyleri korur (bkz. scripts/ankamon-rota-yetki-denetimi.py).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON user_asset_group_grants FROM ankamon_scoped;
-- «Kim ekledi» ve silme kayıtları (göç 143) da kısıtlı rolün doğrudan yazmasına kapalı: yalnız asset_record_adder / asset_remove yazar.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON asset_adders, asset_deletions FROM ankamon_scoped;
REVOKE UPDATE, DELETE, TRUNCATE ON asset_purges FROM ankamon_scoped;
-- Yedek diskleri (göç 145) sistem ayarıdır: gruba sınırlı kullanıcının rolü değiştiremez.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON backup_disks FROM ankamon_scoped;
