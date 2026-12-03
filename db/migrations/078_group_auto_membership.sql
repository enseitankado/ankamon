-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Grup otomatik üyelik (kullanıcı isteği 2026-12-03): bir varlık grubu kurulurken, seçilen varlıklar bir ya da birden çok
-- varlık TÜRÜNÜN (ör. "Akıllı tahta") o anki TÜM varlıklarını kapsıyorsa, kullanıcıya "o tür(ler)den sonradan eklenecek
-- varlıklar da bu gruba otomatik eklensin mi?" sorulur. Onaylanan türler net_device_groups.auto_device_types'ta tutulur;
-- yeni bir net_devices eklenince ya da bir varlığın türü bu tür(ler)den birine DÖNÜŞÜNCE, aşağıdaki tetikleyici varlığı
-- eşleşen bütün otomatik gruplara ekler. Yalnız EKLER — tür bu listeden çıkacak şekilde değişirse üyelik elle çıkarılana
-- dek korunur (sürpriz çıkarma yok). Etkin tür her yerdeki kalıpla: COALESCE(NULLIF(device_type,''), type_auto).

ALTER TABLE net_device_groups ADD COLUMN IF NOT EXISTS auto_device_types text[] NOT NULL DEFAULT '{}';
COMMENT ON COLUMN net_device_groups.auto_device_types IS
    'Bu tür(ler)den sonradan eklenen/dönüşen varlıklar gruba otomatik eklenir (boş = kapalı). Bkz. göç 078.';

-- Tetikleyici: SECURITY DEFINER çünkü net_devices'a yazan rol kısıtlı (ankamon_scoped) olabilir; otomatik üyelik
-- grup yetkisinden bağımsız her zaman uygulanmalı (RLS'i aş). Sahip rolde çalışır → net_device_group_members RLS'ini aşar.
CREATE OR REPLACE FUNCTION ankamon_group_auto_membership() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER AS $fn$
DECLARE
    t text;
BEGIN
    t := NULLIF(btrim(COALESCE(NULLIF(NEW.device_type, ''), NEW.type_auto)), '');
    IF t IS NOT NULL THEN
        INSERT INTO net_device_group_members (group_id, device_id)
        SELECT g.id, NEW.id
        FROM net_device_groups g
        WHERE EXISTS (SELECT 1 FROM unnest(g.auto_device_types) x WHERE lower(x) = lower(t))
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS net_devices_auto_group ON net_devices;
CREATE TRIGGER net_devices_auto_group
    AFTER INSERT OR UPDATE OF device_type, type_auto ON net_devices
    FOR EACH ROW EXECUTE FUNCTION ankamon_group_auto_membership();
