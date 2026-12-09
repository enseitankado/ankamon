-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Grup otomatik üyeliği markaya ve/veya türe göre (kullanıcı isteği 2026-12-09; göç 085 ve 089'un yerini alır). Grup oluştur
-- penceresinde işaretlilerin hepsi aynı türdense (ör. «Akıllı tahta») iki seçenek var:
--   * Markaya göre (auto_vendors): işaretlilerin markalarından (Marka (MAC), bir ya da birkaç) her varlık eklenir. Türe yalnız
--     elle seçilen tür bakımından bakılır: türü Varlıklar'da elle grubun türünden başka bir şey seçilmiş varlık eklenmez (göç 089).
--   * Türe göre (auto_type_rule): türü (elle seçilen, yoksa otomatik) grubun türü (auto_type) olan varlık eklenir. Marka da
--     seçiliyse ikisi birlikte aranır; yalnız tür seçiliyse markaya bakılmaz. Bir varlığın türü Varlıklar'da grubun türüne
--     çevrilince (ya da ağ taraması otomatik türünü öyle bulunca) varlık o an gruba girer; otomatik eklenmiş üyenin türü
--     değişince çıkar.
-- Kullanıcının gruptan elle çıkardığı varlık her durumda bir daha otomatik eklenmez (net_device_group_exclusions, göç 085).
-- Otomatik eklenen üyelik auto = true; kullanıcının eklediği üyeliğe (auto = false) kural değişikliği dokunmaz (göç 089).
ALTER TABLE net_device_groups ADD COLUMN IF NOT EXISTS auto_vendors text[];
ALTER TABLE net_device_groups ADD COLUMN IF NOT EXISTS auto_type_rule boolean NOT NULL DEFAULT false;

-- Eski tek markalı kural: aynı davranış «yalnız markaya göre» olarak sürer (grubun türü auto_type olduğu gibi kalır).
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'net_device_groups'::regclass AND attname = 'auto_vendor'
                                             AND NOT attisdropped) THEN
        EXECUTE 'UPDATE net_device_groups SET auto_vendors = ARRAY[auto_vendor]
                  WHERE auto_vendor IS NOT NULL AND auto_vendors IS NULL';
    END IF;
END $$;

DROP TRIGGER IF EXISTS net_device_groups_vendor_auto_fill_insert ON net_device_groups;
DROP TRIGGER IF EXISTS net_device_groups_vendor_auto_fill_update ON net_device_groups;
DROP TRIGGER IF EXISTS net_device_groups_auto_type ON net_device_groups;
DROP TRIGGER IF EXISTS net_devices_group_vendor_auto_insert ON net_devices;
DROP TRIGGER IF EXISTS net_devices_group_vendor_auto_update ON net_devices;
DROP TRIGGER IF EXISTS net_device_groups_auto_fill ON net_device_groups;
DROP TRIGGER IF EXISTS net_devices_group_auto_insert ON net_devices;
DROP TRIGGER IF EXISTS net_devices_group_auto_update ON net_devices;
DROP FUNCTION IF EXISTS ankamon_group_vendor_auto_fill_group();
DROP FUNCTION IF EXISTS ankamon_group_vendor_auto_add_device();
DROP INDEX IF EXISTS net_device_groups_auto_vendor;
ALTER TABLE net_device_groups DROP COLUMN IF EXISTS auto_vendor;

ALTER TABLE net_device_groups DROP CONSTRAINT IF EXISTS net_device_groups_auto_vendors_check;
ALTER TABLE net_device_groups ADD CONSTRAINT net_device_groups_auto_vendors_check
    CHECK (auto_vendors IS NULL OR (cardinality(auto_vendors) > 0 AND array_position(auto_vendors, NULL) IS NULL
                                    AND array_position(auto_vendors, '') IS NULL));
CREATE INDEX IF NOT EXISTS net_device_groups_auto_rules ON net_device_groups (id) WHERE auto_vendors IS NOT NULL OR auto_type_rule;

-- Varlık grubun otomatik kurallarına uyuyor mu (dışlama ayrıca sorulur). Kural yoksa false.
--   vendors/type_rule/group_type: grubun auto_vendors, auto_type_rule, auto_type'ı; d_*: varlığın vendor, device_type (elle seçilen),
--   type_auto (otomatik) alanları. Türe bakan kural Varlıklar'daki türü kullanır: COALESCE(NULLIF(elle, ''), otomatik).
CREATE OR REPLACE FUNCTION ankamon_group_auto_match(vendors text[], type_rule boolean, group_type text,
                                                    d_vendor text, d_manual_type text, d_auto_type text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $fn$
    SELECT (vendors IS NOT NULL OR type_rule)
       AND (vendors IS NULL OR d_vendor = ANY (vendors))
       AND CASE WHEN type_rule THEN group_type IS NOT NULL AND COALESCE(NULLIF(d_manual_type, ''), d_auto_type) = group_type
                ELSE ankamon_group_auto_type_ok(group_type, d_manual_type) END
$fn$;

-- Grubun türü: kural açılınca ya da değişince o anki üyelerin yarıdan çoğunun türü (göç 089 ankamon_group_majority_type);
-- kurallar kapanınca silinir.
CREATE OR REPLACE FUNCTION ankamon_group_auto_type_set() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
    IF NEW.auto_vendors IS NULL AND NOT NEW.auto_type_rule THEN
        NEW.auto_type := NULL;
    ELSIF TG_OP = 'INSERT' OR OLD.auto_vendors IS DISTINCT FROM NEW.auto_vendors
          OR OLD.auto_type_rule IS DISTINCT FROM NEW.auto_type_rule THEN
        NEW.auto_type := ankamon_group_majority_type(NEW.id);
    END IF;
    RETURN NEW;
END
$fn$;

CREATE TRIGGER net_device_groups_auto_type BEFORE INSERT OR UPDATE OF auto_vendors, auto_type_rule ON net_device_groups
    FOR EACH ROW EXECUTE FUNCTION ankamon_group_auto_type_set();

-- Kural açılınca/değişince: artık uymayan otomatik üyeler çıkar, uyan varlıklar (dışlananlar hariç) eklenir. Kurallar
-- kapatılınca hiçbir üye çıkmaz (yalnız yenisi eklenmez). SECURITY DEFINER: göç 085'teki gibi üyelik tablosuna RLS'siz yazar.
CREATE OR REPLACE FUNCTION ankamon_group_auto_fill_group() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        DELETE FROM net_device_group_members m USING net_devices d
         WHERE m.group_id = NEW.id AND m.auto AND d.id = m.device_id
           AND NOT ankamon_group_auto_match(NEW.auto_vendors, NEW.auto_type_rule, NEW.auto_type, d.vendor, d.device_type, d.type_auto);
    END IF;
    INSERT INTO net_device_group_members (group_id, device_id, auto)
    SELECT NEW.id, d.id, true FROM net_devices d
     WHERE d.mac IS NOT NULL
       AND ankamon_group_auto_match(NEW.auto_vendors, NEW.auto_type_rule, NEW.auto_type, d.vendor, d.device_type, d.type_auto)
       AND NOT EXISTS (SELECT 1 FROM net_device_group_exclusions x WHERE x.group_id = NEW.id AND x.mac = d.mac)
    ON CONFLICT DO NOTHING;
    RETURN NULL;
END
$fn$;

CREATE TRIGGER net_device_groups_auto_fill AFTER INSERT OR UPDATE OF auto_vendors, auto_type_rule ON net_device_groups
    FOR EACH ROW WHEN (NEW.auto_vendors IS NOT NULL OR NEW.auto_type_rule)
    EXECUTE FUNCTION ankamon_group_auto_fill_group();

-- Yeni varlık ya da markası/MAC'i/türü (elle ya da otomatik) değişen varlık: otomatik eklendiği ve artık kuralına uymadığı
-- gruplardan çıkar; kuralına uyduğu gruplara (onu dışlamamışlarsa) o an eklenir. MAC'siz varlık eklenmez: dışlama MAC'le tutulur.
CREATE OR REPLACE FUNCTION ankamon_group_auto_add_device() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        DELETE FROM net_device_group_members m USING net_device_groups g
         WHERE m.group_id = g.id AND m.device_id = NEW.id AND m.auto
           AND (g.auto_vendors IS NOT NULL OR g.auto_type_rule)
           AND NOT ankamon_group_auto_match(g.auto_vendors, g.auto_type_rule, g.auto_type, NEW.vendor, NEW.device_type, NEW.type_auto);
    END IF;
    IF NEW.mac IS NOT NULL THEN
        INSERT INTO net_device_group_members (group_id, device_id, auto)
        SELECT g.id, NEW.id, true FROM net_device_groups g
         WHERE ankamon_group_auto_match(g.auto_vendors, g.auto_type_rule, g.auto_type, NEW.vendor, NEW.device_type, NEW.type_auto)
           AND NOT EXISTS (SELECT 1 FROM net_device_group_exclusions x WHERE x.group_id = g.id AND x.mac = NEW.mac)
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN NULL;
END
$fn$;

CREATE TRIGGER net_devices_group_auto_insert AFTER INSERT ON net_devices
    FOR EACH ROW WHEN (NEW.mac IS NOT NULL)
    EXECUTE FUNCTION ankamon_group_auto_add_device();

CREATE TRIGGER net_devices_group_auto_update AFTER UPDATE OF vendor, mac, device_type, type_auto ON net_devices
    FOR EACH ROW WHEN (OLD.vendor IS DISTINCT FROM NEW.vendor OR OLD.mac IS DISTINCT FROM NEW.mac
                       OR OLD.device_type IS DISTINCT FROM NEW.device_type OR OLD.type_auto IS DISTINCT FROM NEW.type_auto)
    EXECUTE FUNCTION ankamon_group_auto_add_device();
