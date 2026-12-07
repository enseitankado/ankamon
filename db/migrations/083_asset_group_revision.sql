-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Varlık grubu değişiklik sayacı (kullanıcı isteği 2026-12-07): bir varlık bir gruba eklenince ya da gruptan çıkarılınca,
-- grup açılınca/silinince/adı değişince, kullanıcının grup yetkileri ya da kapsam türü (users.asset_scope) değişince
-- sayaç ilerler. Açık bütün Ankamon oturumları sayacı alt çubuğun saniyelik yoklamasıyla okur (GET /api/system/stats
-- asset_groups_rev) ve değişince grupları, Varlıklar'ı ve grup listesini hemen tazeler: kısıtlı kullanıcının grid'ine
-- yetkili olduğu gruba eklenen varlık anında girer, çıkarılan anında düşer (bkz. ui.StatusBar __pollStats,
-- ui.network.Ops.MEMBERSHIP_CHANGED). Kapsamın kendisi zaten her istekte yeniden hesaplanır (Core\AssetGroupScope::apply);
-- sayaç yalnız arayüzün beklemeden tazelenmesi içindir, içerik taşımaz.
--
-- Satır düzeyinde tetikleyici: "INSERT … ON CONFLICT DO NOTHING" (otomatik üyelik, var olan üyeyi yeniden ekleme) satır
-- eklemezse sayaç ilerlemez — ağ taraması net_devices'ı sık güncellese de oturumlar boşuna tazelenmez. Varlık silinince
-- üyelik FK CASCADE ile düşer, tetikleyici o silmede de çalışır. SECURITY DEFINER: kısıtlı rol (ankamon_scoped) de üyelik
-- değiştirebilir; dizinin yazma yetkisine bağlı kalmasın.
CREATE SEQUENCE IF NOT EXISTS asset_group_revision;
-- Yeni dizide last_value 1'dir ve İLK nextval de 1 döndürür: ilk değişiklik okunan değeri değiştirmezdi. Başlangıç "çağrılmış"
-- sayılır, ilk değişiklik 2 yapar.
SELECT setval('asset_group_revision', 1, true) WHERE NOT (SELECT is_called FROM asset_group_revision);

CREATE OR REPLACE FUNCTION ankamon_asset_group_revision_bump() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
    PERFORM nextval('public.asset_group_revision');
    RETURN NULL;
END
$fn$;

DROP TRIGGER IF EXISTS asset_group_revision_members ON net_device_group_members;
CREATE TRIGGER asset_group_revision_members AFTER INSERT OR UPDATE OR DELETE ON net_device_group_members
    FOR EACH ROW EXECUTE FUNCTION ankamon_asset_group_revision_bump();

DROP TRIGGER IF EXISTS asset_group_revision_groups ON net_device_groups;
CREATE TRIGGER asset_group_revision_groups AFTER INSERT OR UPDATE OR DELETE ON net_device_groups
    FOR EACH ROW EXECUTE FUNCTION ankamon_asset_group_revision_bump();

DROP TRIGGER IF EXISTS asset_group_revision_grants ON user_asset_group_grants;
CREATE TRIGGER asset_group_revision_grants AFTER INSERT OR UPDATE OR DELETE ON user_asset_group_grants
    FOR EACH ROW EXECUTE FUNCTION ankamon_asset_group_revision_bump();

DROP TRIGGER IF EXISTS asset_group_revision_scope ON users;
CREATE TRIGGER asset_group_revision_scope AFTER UPDATE OF asset_scope ON users
    FOR EACH ROW WHEN (OLD.asset_scope IS DISTINCT FROM NEW.asset_scope)
    EXECUTE FUNCTION ankamon_asset_group_revision_bump();

-- Kısıtlı istek de (SET ROLE ankamon_scoped) sayacı okur; ankamon_scope_sync() (post.sql) her açılışta bütün dizilere
-- yetki verir, ilk açılışı beklemesin.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ankamon_scoped') THEN
        GRANT SELECT ON SEQUENCE asset_group_revision TO ankamon_scoped;
    END IF;
END $$;
