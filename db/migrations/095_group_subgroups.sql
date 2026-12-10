-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Alt gruplar (kullanıcı isteği 2026-12-10): bir varlık grubunun altına YALNIZ BİR DÜZEY alt grup açılabilir. net_device_groups'a
-- parent_id eklenir; üyelik tablosu (net_device_group_members) değişmez — alt grup da düz bir üye listesidir, sol menüde üst
-- grubunun altında kendi Oturumlar/Ligler/Sensörler düğümleriyle görünür. Üst grup silinince alt grupları da silinir (CASCADE;
-- arayüz silmeden önce söyler). Yetkiler kalıtılmaz: RLS (göç 063 ankamon_scope_sync) grubu kendi id'siyle (grp_r) süzer,
-- parent_id sütununu taramaz — alt grubu görmek için ona ayrıca yetki verilir (üstü görünmeyen alt grup kökte görünür).

ALTER TABLE net_device_groups ADD COLUMN IF NOT EXISTS parent_id int REFERENCES net_device_groups(id) ON DELETE CASCADE;
COMMENT ON COLUMN net_device_groups.parent_id IS
    'Alt grupsa üst grubun id''si (yalnız bir düzey; NULL = kök grup). Bkz. göç 095.';
CREATE INDEX IF NOT EXISTS net_device_groups_parent ON net_device_groups (parent_id) WHERE parent_id IS NOT NULL;

-- Ad tekilliği ÜST GRUBA GÖRE: kök gruplar kendi aralarında (parent_id NULL → 0 kovası; serial id >= 1), alt gruplar aynı
-- üst grubun içinde tekil. Farklı üst gruplarda aynı adlı alt grup olabilir.
DROP INDEX IF EXISTS net_device_groups_name;
CREATE UNIQUE INDEX IF NOT EXISTS net_device_groups_name ON net_device_groups (COALESCE(parent_id, 0), lower(name));

-- Tek düzey güvencesi (CHECK alt sorgu yapamaz → tetikleyici): üst grup kök olmalı, grup kendinin üstü olamaz, alt grubu olan grup
-- başka bir grubun altına alınamaz — böylece alt grubun altına grup açılamaz ve döngü kurulamaz. SECURITY DEFINER: kısıtlı
-- kullanıcının RLS'i üst grubu gizlese de denetim bütün tabloyu görür.
CREATE OR REPLACE FUNCTION ankamon_group_one_level() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
    IF NEW.parent_id IS NOT NULL THEN
        IF NEW.parent_id = NEW.id THEN
            RAISE EXCEPTION 'Bir grup kendisinin alt grubu olamaz.' USING ERRCODE = 'check_violation';
        END IF;
        IF (SELECT parent_id FROM net_device_groups WHERE id = NEW.parent_id) IS NOT NULL THEN
            RAISE EXCEPTION 'Yalnız bir alt düzey desteklenir: alt grubun altına grup açılamaz.' USING ERRCODE = 'check_violation';
        END IF;
        IF EXISTS (SELECT 1 FROM net_device_groups WHERE parent_id = NEW.id) THEN
            RAISE EXCEPTION 'Alt grupları olan bir grup başka bir grubun altına alınamaz.' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS net_device_groups_one_level ON net_device_groups;
CREATE TRIGGER net_device_groups_one_level
    BEFORE INSERT OR UPDATE OF parent_id ON net_device_groups
    FOR EACH ROW EXECUTE FUNCTION ankamon_group_one_level();

-- Silinen grubun yetki arşivi (göç 093) alt gruplarda «Üst / Alt» adıyla tutulur: aynı adlı alt grup başka üst grupların altında
-- da olabilir. Üst grup silinirken alt grupları CASCADE ile silinir; o anda alt grubun tetikleyicisi üstünü artık göremez — bu
-- yüzden üst grubun tetikleyicisi alt gruplarının yetkilerini de kendi adıyla birlikte arşivler.
CREATE OR REPLACE FUNCTION ankamon_group_grants_archive() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
    qname text;
BEGIN
    IF OLD.parent_id IS NULL THEN
        qname := OLD.name;
    ELSE
        SELECT p.name || ' / ' || OLD.name INTO qname FROM net_device_groups p WHERE p.id = OLD.parent_id;
        IF qname IS NULL THEN
            RETURN OLD; -- üst grup aynı işlemde silindi: yetkileri onun tetikleyicisi arşivledi
        END IF;
    END IF;
    INSERT INTO asset_group_grant_archive (group_name, user_id, level, granted_by, granted_at, deleted_by)
    SELECT qname, g.user_id, g.level, g.granted_by, g.granted_at, COALESCE(current_setting('ankamon.actor', true), '')
      FROM user_asset_group_grants g WHERE g.group_id = OLD.id
    ON CONFLICT (lower(group_name), user_id) DO UPDATE
       SET group_name = EXCLUDED.group_name, level = EXCLUDED.level, granted_by = EXCLUDED.granted_by,
           granted_at = EXCLUDED.granted_at, deleted_at = now(), deleted_by = EXCLUDED.deleted_by;
    IF OLD.parent_id IS NULL THEN
        INSERT INTO asset_group_grant_archive (group_name, user_id, level, granted_by, granted_at, deleted_by)
        SELECT DISTINCT ON (lower(OLD.name || ' / ' || c.name), g.user_id)
               OLD.name || ' / ' || c.name, g.user_id, g.level, g.granted_by, g.granted_at,
               COALESCE(current_setting('ankamon.actor', true), '')
          FROM net_device_groups c JOIN user_asset_group_grants g ON g.group_id = c.id
         WHERE c.parent_id = OLD.id
        ON CONFLICT (lower(group_name), user_id) DO UPDATE
           SET group_name = EXCLUDED.group_name, level = EXCLUDED.level, granted_by = EXCLUDED.granted_by,
               granted_at = EXCLUDED.granted_at, deleted_at = now(), deleted_by = EXCLUDED.deleted_by;
    END IF;
    RETURN OLD;
END
$fn$;
