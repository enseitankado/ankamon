-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Alt gruplar (kullanıcı isteği 2026-12-03): bir varlık grubu kullanıcı isterse 1 alt düzey alt gruplara ayrılabilir.
-- net_device_groups'a parent_id eklenir; yalnız TEK düzey desteklenir (bir alt grubun altına grup eklenemez). Üyelik
-- tablosu (net_device_group_members) değişmez — alt grup da düz bir üye listesidir, yalnız sol menüde parent'ının
-- altında görünür. RLS (göç 063 ankamon_scope_sync) yalnız 'id'/'device_id' gibi belirli sütun adlarını tarar;
-- parent_id göz ardı edilir (grup görünürlüğü yine kendi id'sinin grp_r kapsamında olmasına bağlıdır — kalıtım yok).

ALTER TABLE net_device_groups ADD COLUMN IF NOT EXISTS parent_id int REFERENCES net_device_groups(id) ON DELETE CASCADE;
COMMENT ON COLUMN net_device_groups.parent_id IS
    'Alt grupsa üst grubun id''si (yalnız 1 düzey; NULL = kök grup). Bkz. göç 079.';
CREATE INDEX IF NOT EXISTS net_device_groups_parent ON net_device_groups (parent_id);

-- Ad tekilliği artık ÜST GRUBA GÖRE: kök gruplar kendi aralarında (parent_id NULL → bucket 0), alt gruplar aynı üst
-- grubun içinde tekil. (serial id>=1 olduğundan COALESCE(parent_id,0)=0 kovası yalnız kökleri toplar.)
DROP INDEX IF EXISTS net_device_groups_name;
CREATE UNIQUE INDEX IF NOT EXISTS net_device_groups_name ON net_device_groups (COALESCE(parent_id, 0), lower(name));

-- 1 düzey güvencesi (CHECK altsorgu yapamadığından tetikleyici): parent kök olmalı, kendine/alt gruba parent olunamaz,
-- çocuğu olan grup başkasının altına alınamaz.
CREATE OR REPLACE FUNCTION ankamon_group_one_level() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
    IF NEW.parent_id IS NOT NULL THEN
        IF NEW.parent_id = NEW.id THEN
            RAISE EXCEPTION 'Grup kendi alt grubu olamaz.';
        END IF;
        IF (SELECT parent_id FROM net_device_groups WHERE id = NEW.parent_id) IS NOT NULL THEN
            RAISE EXCEPTION 'Yalnız bir alt düzey desteklenir: bir alt grubun altına grup eklenemez.';
        END IF;
        IF EXISTS (SELECT 1 FROM net_device_groups WHERE parent_id = NEW.id) THEN
            RAISE EXCEPTION 'Alt grupları olan bir grup başka bir grubun altına alınamaz.';
        END IF;
    END IF;
    RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS net_device_groups_one_level ON net_device_groups;
CREATE TRIGGER net_device_groups_one_level
    BEFORE INSERT OR UPDATE OF parent_id ON net_device_groups
    FOR EACH ROW EXECUTE FUNCTION ankamon_group_one_level();
