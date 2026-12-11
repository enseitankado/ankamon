-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Kısıtlı kullanıcı alt grup kurar (kullanıcı isteği 2026-12-11): varlık erişimi gruplarla sınırlı kullanıcı (users.asset_scope =
-- 'groups') DEĞİŞTİRME yetkisi olduğu bir kök grubun altında alt grup kurabilir; kök grubu yine yalnız kısıtsız kullanıcı kurar.
-- RLS (göç 063 ankamon_scope_sync) net_device_groups'a eklemeyi yeni satırın id'si kullanıcının grp_w kümesinde olmadıkça reddeder;
-- yeni grubun id'si o kümede olamaz. Yetkiler kalıtılmadığından (göç 095) kuran da yeni alt grubu göremezdi. Bu işlev ikisini tek
-- adımda yapar: üst grupta Değiştirme yetkisini çağıranın kapsam kümesinden (AssetGroupScope::apply'ın oturum ayarı) denetler, alt
-- grubu yazar ve kurana alt grupta Değiştirme yetkisi verir. Kapsam genişlemez: üyeleri arka uç ayrıca RLS ile yazar (üyelik
-- tablosu varlıkta Değiştirme ister) — kullanıcının zaten Değiştirme yetkisi olmayan varlık alt gruba giremez.
-- Dönüş: yeni grubun id'si; üst grubun altında bu adla bir alt grup zaten varsa (kullanıcının göremediği dahil) NULL.
CREATE OR REPLACE FUNCTION ankamon_scoped_subgroup_create(p_parent int, p_name text, p_user int, p_by text) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
    new_id int;
BEGIN
    IF p_parent IS NULL OR NOT (p_parent = ANY (ankamon_scope_ids('grp_w'))) THEN
        RAISE EXCEPTION 'Bu grupta Değiştirme yetkiniz yok.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF EXISTS (SELECT 1 FROM net_device_groups WHERE parent_id = p_parent AND lower(name) = lower(p_name)) THEN
        RETURN NULL;
    END IF;
    -- Tek düzey güvencesi tetikleyicide (ankamon_group_one_level, göç 095).
    INSERT INTO net_device_groups (name, created_by, parent_id) VALUES (p_name, p_by, p_parent) RETURNING id INTO new_id;
    INSERT INTO user_asset_group_grants (user_id, group_id, level, granted_by) VALUES (p_user, new_id, 3, p_by);
    RETURN new_id;
END
$fn$;
