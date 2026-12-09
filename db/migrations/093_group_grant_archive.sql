-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Silinen grubun kullanıcı yetkileri (kullanıcı isteği 2026-12-09): varlık grubu silinince ona verilmiş yetkiler (göç 063
-- user_asset_group_grants) FK CASCADE ile düşer — doğru davranış, yetki silinen gruba aittir. Yönetici aynı adla yeniden grup
-- kurunca Grup oluştur, «daha önce bu adlı grupta yetkisi olan N kullanıcıya aynı yetkiler tanımlansın mı?» diye sorar; bunun
-- için silinen grubun yetkileri grup adına (büyük/küçük harf ayrımsız) göre burada saklanır. Aynı adla grup kurulunca kayıtlar
-- kullanılır: onaylanırsa yeni gruba yazılır, onaylanmazsa silinir (bkz. Api\NetDeviceGroupsApi). Kullanıcı silinince kaydı da
-- silinir. Yalnız yönetici okur; kısıtlı rol (ankamon_scoped) bu tabloya erişemez — arşive tetikleyici yazar (SECURITY DEFINER).
CREATE TABLE IF NOT EXISTS asset_group_grant_archive (
    group_name text NOT NULL,
    user_id    int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    level      smallint NOT NULL CHECK (level BETWEEN 1 AND 3),
    granted_by text NOT NULL DEFAULT '',
    granted_at timestamptz,
    deleted_at timestamptz NOT NULL DEFAULT now(),
    deleted_by text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS asset_group_grant_archive_name_user ON asset_group_grant_archive (lower(group_name), user_id);
-- ankamon_scope_sync() (post.sql) bütün tablolara ankamon_scoped'a yazma/okuma izni verir; politikasız RLS kısıtlı rolün bu
-- tabloda hiçbir satır görmemesini sağlar (tablonun sahibi ve SECURITY DEFINER tetikleyici etkilenmez).
ALTER TABLE asset_group_grant_archive ENABLE ROW LEVEL SECURITY;

-- Grup silinmeden hemen önce yetkileri arşive (aynı ad + kullanıcı varsa en yenisi kalır). Silen kullanıcı adı isteğin
-- işlemine yazılan ankamon.actor ayarından (API set_config ile verir); yoksa boş.
CREATE OR REPLACE FUNCTION ankamon_group_grants_archive() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
    INSERT INTO asset_group_grant_archive (group_name, user_id, level, granted_by, granted_at, deleted_by)
    SELECT OLD.name, g.user_id, g.level, g.granted_by, g.granted_at, COALESCE(current_setting('ankamon.actor', true), '')
      FROM user_asset_group_grants g WHERE g.group_id = OLD.id
    ON CONFLICT (lower(group_name), user_id) DO UPDATE
       SET group_name = EXCLUDED.group_name, level = EXCLUDED.level, granted_by = EXCLUDED.granted_by,
           granted_at = EXCLUDED.granted_at, deleted_at = now(), deleted_by = EXCLUDED.deleted_by;
    RETURN OLD;
END
$fn$;

DROP TRIGGER IF EXISTS net_device_groups_grants_archive ON net_device_groups;
CREATE TRIGGER net_device_groups_grants_archive BEFORE DELETE ON net_device_groups
    FOR EACH ROW EXECUTE FUNCTION ankamon_group_grants_archive();
