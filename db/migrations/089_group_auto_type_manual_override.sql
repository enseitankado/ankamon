-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Elle seçilen varlık türü bütün otomatik kuralları ezer (kullanıcı isteği 2026-12-07): marka grubuna otomatik üyelik (göç 085)
-- açık olsa bile Varlıklar'da türü kullanıcı tarafından elle başka bir şey seçilmiş varlık o gruba otomatik girmez. Örnek:
-- «Akıllı Tahtalar» (otomatik üyelik: Vestel) grubu Vestel kartlı ama türü elle «Bilgisayar» yapılmış varlığı da almış, Varlıklar'da
-- «Akıllı tahta» süzgecinde görünmeyen bu varlık grupta görünüyordu.
--
-- Grubun türü (auto_type): otomatik üyelik açıldığı an grubun üyelerinin yarıdan çoğunun Varlıklar'daki türü (elle seçilen, yoksa
-- otomatik); öyle bir tür yoksa NULL (tür denetimi yapılmaz). Varlığın elle seçilmiş türü varsa ve grubun türünden farklıysa varlık
-- otomatik eklenmez; türü sonradan elle başka bir şeye çevrilirse otomatik eklendiği gruplardan çıkar, elle türü kaldırılınca ya da
-- grubun türüne çevrilince yeniden girer. Türü elle seçilmemiş varlıkta marka kuralı eskisi gibi işler.
--
-- Üyeliğin kaynağı (net_device_group_members.auto): tetikleyicinin eklediği üye true, kullanıcının eklediği (Grup oluştur, Gruba
-- ekle) false. Tür değişince yalnız otomatik eklenen üyelik düşer; kullanıcının bilerek gruba koyduğu varlığa dokunulmaz.
ALTER TABLE net_device_groups ADD COLUMN IF NOT EXISTS auto_type text;
ALTER TABLE net_device_group_members ADD COLUMN IF NOT EXISTS auto boolean NOT NULL DEFAULT false;

-- Grubun üyelerinin yarıdan çoğunun türü (Varlıklar'daki gibi: elle seçilen, yoksa otomatik); yoksa NULL.
CREATE OR REPLACE FUNCTION ankamon_group_majority_type(gid int) RETURNS text
LANGUAGE sql STABLE SET search_path = public AS $fn$
    SELECT s.t FROM (
        SELECT COALESCE(NULLIF(d.device_type, ''), d.type_auto) AS t, count(*) AS n, sum(count(*)) OVER () AS total
          FROM net_device_group_members m JOIN net_devices d ON d.id = m.device_id
         WHERE m.group_id = gid
         GROUP BY 1
    ) s
     WHERE s.t IS NOT NULL AND s.t <> '' AND s.n * 2 > s.total
$fn$;

-- Elle seçilmiş tür (manual_type) grubun türüyle (group_type) çelişmiyor mu: elle tür yok, grubun türü yok ya da ikisi aynı.
CREATE OR REPLACE FUNCTION ankamon_group_auto_type_ok(group_type text, manual_type text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $fn$
    SELECT group_type IS NULL OR NULLIF(manual_type, '') IS NULL OR manual_type = group_type
$fn$;

-- Var olan otomatik üyelikli gruplar: türü bugünkü üyelerden. Üyeliklerin hangisini tetikleyicinin eklediği bilinmediği için
-- hepsi kullanıcınınki sayılır (auto = false); yalnız grubun markasından olup türü elle grubun türünden başka seçilmiş üyeler
-- çıkarılır — bunlar göç 085'in dolduran tetikleyicisiyle girmiş olanlardır (dışlama yazılmaz: türü geri alınınca yeniden girer).
UPDATE net_device_groups SET auto_type = ankamon_group_majority_type(id) WHERE auto_vendor IS NOT NULL;
DELETE FROM net_device_group_members m USING net_device_groups g, net_devices d
 WHERE m.group_id = g.id AND d.id = m.device_id AND g.auto_vendor IS NOT NULL AND d.vendor = g.auto_vendor
   AND NOT ankamon_group_auto_type_ok(g.auto_type, d.device_type);

-- Otomatik üyelik açılınca (ya da markası değişince) grubun türü o anki üyelerden hesaplanır; kapanınca silinir.
CREATE OR REPLACE FUNCTION ankamon_group_auto_type_set() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
    IF NEW.auto_vendor IS NULL THEN
        NEW.auto_type := NULL;
    ELSIF TG_OP = 'INSERT' OR OLD.auto_vendor IS DISTINCT FROM NEW.auto_vendor THEN
        NEW.auto_type := ankamon_group_majority_type(NEW.id);
    END IF;
    RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS net_device_groups_auto_type ON net_device_groups;
CREATE TRIGGER net_device_groups_auto_type BEFORE INSERT OR UPDATE OF auto_vendor ON net_device_groups
    FOR EACH ROW EXECUTE FUNCTION ankamon_group_auto_type_set();

-- Seçenek açılınca markanın var olan varlıkları — dışlananlar ve türü elle grubun türünden başka seçilenler hariç — eklenir.
CREATE OR REPLACE FUNCTION ankamon_group_vendor_auto_fill_group() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
    INSERT INTO net_device_group_members (group_id, device_id, auto)
    SELECT NEW.id, d.id, true FROM net_devices d
     WHERE d.vendor = NEW.auto_vendor AND d.mac IS NOT NULL
       AND ankamon_group_auto_type_ok(NEW.auto_type, d.device_type)
       AND NOT EXISTS (SELECT 1 FROM net_device_group_exclusions x WHERE x.group_id = NEW.id AND x.mac = d.mac)
    ON CONFLICT DO NOTHING;
    RETURN NULL;
END
$fn$;

-- Yeni varlık ya da markası/MAC'i/elle türü değişen varlık: türü elle grubun türünden başka bir şeye çevrildiyse otomatik
-- eklendiği gruplardan çıkar; uyan otomatik üyelikli gruplara (dışlamamışlarsa) eklenir.
CREATE OR REPLACE FUNCTION ankamon_group_vendor_auto_add_device() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        DELETE FROM net_device_group_members m USING net_device_groups g
         WHERE m.group_id = g.id AND m.device_id = NEW.id AND m.auto AND g.auto_vendor IS NOT NULL
           AND NOT ankamon_group_auto_type_ok(g.auto_type, NEW.device_type);
    END IF;
    IF NEW.vendor <> '' AND NEW.mac IS NOT NULL THEN
        INSERT INTO net_device_group_members (group_id, device_id, auto)
        SELECT g.id, NEW.id, true FROM net_device_groups g
         WHERE g.auto_vendor = NEW.vendor
           AND ankamon_group_auto_type_ok(g.auto_type, NEW.device_type)
           AND NOT EXISTS (SELECT 1 FROM net_device_group_exclusions x WHERE x.group_id = g.id AND x.mac = NEW.mac)
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN NULL;
END
$fn$;

DROP TRIGGER IF EXISTS net_devices_group_vendor_auto_update ON net_devices;
CREATE TRIGGER net_devices_group_vendor_auto_update AFTER UPDATE OF vendor, mac, device_type ON net_devices
    FOR EACH ROW WHEN (OLD.vendor IS DISTINCT FROM NEW.vendor OR OLD.mac IS DISTINCT FROM NEW.mac
                       OR OLD.device_type IS DISTINCT FROM NEW.device_type)
    EXECUTE FUNCTION ankamon_group_vendor_auto_add_device();
