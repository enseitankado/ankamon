-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Ekran ve sekme başına yetki düzeyi (kullanıcı isteği 2026-12-10): yönetici her ekran/sekme için Yok / Görür / Yönetir seçer.
-- Görür = X, Yönetir = X.manage (bkz. backend/config/features.php, feature_deps.php; Kullanıcılar penceresi
-- ui.users.FeatureRolePicker çifti tek satırda gösterir). Var olan yetki anahtarları silinmez ve yeniden adlandırılmaz.
--
-- Bu göç yeni, ince yetkileri o erişimi bugüne dek veren geniş yetkinin sahiplerine verir: göçten hemen sonra herkesin
-- erişimi aynıdır; bundan sonra sekmeleri ince yetkiler açar (sekme yetkisi kaldırılınca sekme de, API'si de kapanır).
--   Sağlık:  anomalies | diagnose → anomalies.status, anomalies.reports, anomalies.reports.manage, anomalies.kinds
--            anomalies           → anomalies.history, anomalies.notify (artık Bildirimler'i GÖRME yetkisi)
--            anomalies.notify    → anomalies.notify.manage (göçten önce bu anahtar düzenleme yetkisiydi)
--   Loglar:  logs                → logs.system, logs.command
--   Disk kullanımı: logs.manage  → diskusage (logs.manage bundan sonra Disk kullanımı'nın «Yönetir»i)
-- Eskiden yalnız yöneticiye açık Sistem ekranlarının yetkileri (system.*, infra.*, backups*, anomalies.kinds.manage)
-- kimseye verilmez: yönetici (is_admin) hepsine zaten yetkilidir.
--
-- Göç bir kez çalışır (schema_migrations); anomalies.notify'ın anlamı değiştiğinden YENİDEN çalıştırılmamalı — ikinci
-- çalıştırmada yalnız görme yetkisi verilmiş kullanıcıya düzenleme yetkisi de geçerdi. Sıra önemli: notify.manage, notify
-- genişletilmeden ÖNCE verilir.

-- Yardımcı: features dizisinde verilen yetkilerden biri varsa eklenecekleri (tekrarsız, sıra korunarak) ekler. Eklenti göçleri de
-- kullanabilir (ör. SELECT ankamon_feature_grant(ARRAY['eski'], ARRAY['eski.sekme', 'eski.sekme.manage']);).
CREATE OR REPLACE FUNCTION ankamon_feature_grant(p_have text[], p_add text[]) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
    n integer;
BEGIN
    UPDATE users u
       SET features = u.features || ARRAY(SELECT a FROM unnest(p_add) WITH ORDINALITY AS x(a, i)
                                           WHERE NOT a = ANY (u.features) ORDER BY i)
     WHERE u.features && p_have
       AND NOT u.features @> p_add;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END;
$$;

SELECT ankamon_feature_grant(ARRAY['anomalies.notify'], ARRAY['anomalies.notify.manage']);
SELECT ankamon_feature_grant(ARRAY['anomalies', 'diagnose'],
                             ARRAY['anomalies.status', 'anomalies.reports', 'anomalies.reports.manage', 'anomalies.kinds']);
SELECT ankamon_feature_grant(ARRAY['anomalies'], ARRAY['anomalies.history', 'anomalies.notify']);
SELECT ankamon_feature_grant(ARRAY['logs'], ARRAY['logs.system', 'logs.command']);
SELECT ankamon_feature_grant(ARRAY['logs.manage'], ARRAY['diskusage']);
