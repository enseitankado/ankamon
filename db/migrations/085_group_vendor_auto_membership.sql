-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Marka grubuna otomatik üyelik (kullanıcı isteği 2026-12-07): üyelerinin hepsi aynı Marka (MAC) üreticisinden olan bir grupta
-- seçimlik (varsayılan kapalı) «bu markanın bütün istemcileri bu gruba kendiliğinden eklensin». Açıkken o üreticinin MAC'ine sahip
-- her varlık — yönetilebilir olsun olmasın — Varlıklar'a girdiği (ağ taraması, log, katılım, elle ekleme) ya da Marka (MAC)
-- bilgisi sonradan dolduğu an tetikleyiciyle gruba eklenir; üyelik sayacı (göç 083) açık oturumların grid'ini hemen tazeler.
--
-- Kullanıcının gruptan çıkardığı varlık bir daha otomatik eklenmez: çıkarılan MAC net_device_group_exclusions'a yazılır (varlık
-- Varlıklar'dan silinip yeniden bulunsa da MAC aynı kalır). Aynı varlık elle yeniden eklenirse dışlama kalkar
-- (bkz. Api\NetDeviceGroupsApi). Grup silinince dışlamaları da silinir.
ALTER TABLE net_device_groups ADD COLUMN IF NOT EXISTS auto_vendor text
    CHECK (auto_vendor IS NULL OR btrim(auto_vendor) <> '');
CREATE INDEX IF NOT EXISTS net_device_groups_auto_vendor ON net_device_groups (auto_vendor) WHERE auto_vendor IS NOT NULL;

CREATE TABLE IF NOT EXISTS net_device_group_exclusions (
    group_id    int NOT NULL REFERENCES net_device_groups(id) ON DELETE CASCADE,
    mac         macaddr NOT NULL,
    excluded_at timestamptz NOT NULL DEFAULT now(),
    excluded_by text NOT NULL DEFAULT '',
    PRIMARY KEY (group_id, mac)
);

-- Yeni ya da markası değişen varlık: auto_vendor'ı eşleşen ve onu dışlamamış gruplara eklenir. SECURITY DEFINER: varlığı yazan
-- kısıtlı rol (ankamon_scoped) de olabilir; üyelik tablosuna RLS'siz yazılır (kapsam genişletme yetkisi yalnız grubu açan
-- kısıtsız kullanıcıdadır — API denetler).
CREATE OR REPLACE FUNCTION ankamon_group_vendor_auto_add_device() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
    INSERT INTO net_device_group_members (group_id, device_id)
    SELECT g.id, NEW.id FROM net_device_groups g
     WHERE g.auto_vendor = NEW.vendor
       AND NOT EXISTS (SELECT 1 FROM net_device_group_exclusions x WHERE x.group_id = g.id AND x.mac = NEW.mac)
    ON CONFLICT DO NOTHING;
    RETURN NULL;
END
$fn$;

DROP TRIGGER IF EXISTS net_devices_group_vendor_auto_insert ON net_devices;
CREATE TRIGGER net_devices_group_vendor_auto_insert AFTER INSERT ON net_devices
    FOR EACH ROW WHEN (NEW.vendor <> '' AND NEW.mac IS NOT NULL)
    EXECUTE FUNCTION ankamon_group_vendor_auto_add_device();

DROP TRIGGER IF EXISTS net_devices_group_vendor_auto_update ON net_devices;
CREATE TRIGGER net_devices_group_vendor_auto_update AFTER UPDATE OF vendor, mac ON net_devices
    FOR EACH ROW WHEN (NEW.vendor <> '' AND NEW.mac IS NOT NULL
                       AND (OLD.vendor IS DISTINCT FROM NEW.vendor OR OLD.mac IS DISTINCT FROM NEW.mac))
    EXECUTE FUNCTION ankamon_group_vendor_auto_add_device();

-- Seçenek açılınca (grup kurulurken ya da sonradan) o markanın var olan bütün varlıkları — dışlananlar hariç — hemen eklenir.
CREATE OR REPLACE FUNCTION ankamon_group_vendor_auto_fill_group() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
    INSERT INTO net_device_group_members (group_id, device_id)
    SELECT NEW.id, d.id FROM net_devices d
     WHERE d.vendor = NEW.auto_vendor AND d.mac IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM net_device_group_exclusions x WHERE x.group_id = NEW.id AND x.mac = d.mac)
    ON CONFLICT DO NOTHING;
    RETURN NULL;
END
$fn$;

DROP TRIGGER IF EXISTS net_device_groups_vendor_auto_fill_insert ON net_device_groups;
CREATE TRIGGER net_device_groups_vendor_auto_fill_insert AFTER INSERT ON net_device_groups
    FOR EACH ROW WHEN (NEW.auto_vendor IS NOT NULL)
    EXECUTE FUNCTION ankamon_group_vendor_auto_fill_group();

DROP TRIGGER IF EXISTS net_device_groups_vendor_auto_fill_update ON net_device_groups;
CREATE TRIGGER net_device_groups_vendor_auto_fill_update AFTER UPDATE OF auto_vendor ON net_device_groups
    FOR EACH ROW WHEN (NEW.auto_vendor IS NOT NULL AND OLD.auto_vendor IS DISTINCT FROM NEW.auto_vendor)
    EXECUTE FUNCTION ankamon_group_vendor_auto_fill_group();

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ankamon_scoped') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON net_device_group_exclusions TO ankamon_scoped;
    END IF;
END $$;
