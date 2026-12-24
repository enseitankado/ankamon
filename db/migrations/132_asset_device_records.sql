-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Varlıklar grid'inde görünen her varlığın cihaz kaydı kendiliğinden açılır (kullanıcı isteği 2026-12-24). Önceden kayıt yalnız
-- akıllı tahtalara, log gönderenlere, onaylananlara ve elle eklenenlere açılıyordu; ağda görülen bir Windows bilgisayar kaydı
-- olmadığı için «İstemci kur» işine hedef seçilemiyordu.
--
-- asset_only: kayıt yalnız varlığın karşılığıdır, Ankamon onu YÖNETMEZ ve YOKLAMAZ. Ayrım zorunlu: device_status her kaydın 22 ve
-- 9100 portuna bağlanır, Telegraf 9100'den HTTP ile okur — yazıcılarda 9100 doğrudan baskı portudur (JetDirect), her istek
-- kâğıda basılır. Bu yüzden asset_only kaydın monitor_enabled'ı da kapalı açılır (sensör okuyan eklentiler ona bakar).
-- Kayıt şu anlarda olağan cihaz olur (asset_only = false, sensör toplama açılır): güven kaydı onaylanınca, log gönderince,
-- «Bu bir akıllı tahtadır» işaretlenince. Çevrim içi durumu ağ taramasından gelir (worker device_status).
ALTER TABLE devices ADD COLUMN IF NOT EXISTS asset_only boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS devices_asset_only_idx ON devices (mac) WHERE asset_only;

-- Kaydı olmayan varlıklara kayıt açar; açılan sayısını döner. Tek kaynak: worker (her tarama sonunda), NetworkApi::createDevice
-- ve bu göç. «İstemciyi kaldır» ile çıkarılmış MAC'e de açılır: engel (device_unenrolled) yeniden YÖNETİME almayadır, kayda değil.
CREATE OR REPLACE FUNCTION ensure_asset_devices() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE n integer;
BEGIN
    INSERT INTO devices (mac, ip, label, hostname, location, source, asset_only, monitor_enabled, online)
    SELECT d.mac, d.ip, COALESCE(NULLIF(d.label, ''), k.label, ''),
           NULLIF(CASE WHEN d.hostname = upper(d.hostname) THEN lower(d.hostname) ELSE d.hostname END, ''),
           d.location, 'scan', true, false, d.online
      FROM net_devices d LEFT JOIN net_known_aliases k ON k.mac = d.mac
     WHERE NOT EXISTS (SELECT 1 FROM devices b WHERE b.mac = d.mac OR b.wifi_mac = d.mac)
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END $fn$;

-- Bir bilgisayarın MAC'lerine (kablolu + Wi-Fi) ayrı ayrı açılmış varlık kayıtlarını tek kayda indirir ve kalanın kimliğini döner
-- (yoksa NULL). Olağan cihaz kaydı varsa o kalır; yoksa bildirilen adresteki varlık (uzaktan kurulum işi o kayda bağlıdır).
CREATE OR REPLACE FUNCTION claim_asset_device(p_macs text[], p_ip inet) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE keep integer;
BEGIN
    SELECT id INTO keep FROM devices
     WHERE COALESCE(mac::text, '') = ANY (p_macs) OR COALESCE(wifi_mac::text, '') = ANY (p_macs)
     ORDER BY asset_only, (ip IS NOT DISTINCT FROM p_ip) DESC, id LIMIT 1;
    DELETE FROM devices WHERE asset_only AND id <> keep AND mac::text = ANY (p_macs);
    RETURN keep;
END $fn$;

-- Onaylanan (güven kaydı auth <> none) kayıt olağan cihaz olur.
CREATE OR REPLACE FUNCTION asset_device_on_trust() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
    UPDATE devices SET asset_only = false, monitor_enabled = true WHERE id = NEW.device_id AND asset_only;
    RETURN NULL;
END $fn$;
DROP TRIGGER IF EXISTS asset_device_on_trust ON device_ssh_trust;
CREATE TRIGGER asset_device_on_trust AFTER INSERT OR UPDATE OF auth ON device_ssh_trust
    FOR EACH ROW WHEN (NEW.auth <> 'none') EXECUTE FUNCTION asset_device_on_trust();

-- Log gönderen ya da akıllı tahta işaretlenen kayıt da olağan cihaz olur (önceden kayıt zaten o an açılıyordu).
CREATE OR REPLACE FUNCTION asset_device_promote() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
    NEW.asset_only := false;
    NEW.monitor_enabled := true;
    RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS asset_device_promote ON devices;
CREATE TRIGGER asset_device_promote BEFORE UPDATE OF last_log_at, smart_board ON devices
    FOR EACH ROW WHEN (OLD.asset_only AND NEW.asset_only AND (NEW.last_log_at IS NOT NULL OR NEW.smart_board))
    EXECUTE FUNCTION asset_device_promote();

-- Bir cihazın Wi-Fi/kablolu MAC'i sonradan öğrenilince o MAC'e açılmış ayrı varlık kaydı gereksizdir (Varlıklar satırı asıl
-- cihaza bağlansın). BEFORE: olağan kayıt aynı MAC'le açılırken tekillik kuralına takılmasın.
CREATE OR REPLACE FUNCTION asset_device_absorb() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
    DELETE FROM devices WHERE asset_only AND id <> NEW.id AND mac IN (NEW.mac, NEW.wifi_mac);
    RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS asset_device_absorb_ins ON devices;
CREATE TRIGGER asset_device_absorb_ins BEFORE INSERT ON devices
    FOR EACH ROW WHEN (NOT NEW.asset_only) EXECUTE FUNCTION asset_device_absorb();
DROP TRIGGER IF EXISTS asset_device_absorb_upd ON devices;
CREATE TRIGGER asset_device_absorb_upd BEFORE UPDATE OF mac, wifi_mac ON devices
    FOR EACH ROW WHEN (NEW.mac IS DISTINCT FROM OLD.mac OR NEW.wifi_mac IS DISTINCT FROM OLD.wifi_mac)
    EXECUTE FUNCTION asset_device_absorb();

-- Varlık kaydı varlığın aynasıdır: takma ad, bilgisayar adı ve adres değişince kayda da geçer; varlık silinince kayıt da silinir
-- (yetim kayıt Akıllı Tahtalar listesinde görünürdü). Olağan cihaz kaydına dokunulmaz.
CREATE OR REPLACE FUNCTION asset_device_mirror() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
    IF TG_OP = 'DELETE' THEN
        DELETE FROM devices WHERE asset_only AND mac = OLD.mac;
        RETURN NULL;
    END IF;
    -- Yalnız değişen alan: kayda bilinen takma addan (net_known_aliases) gelmiş ad, varlığın boş adıyla ezilmesin.
    UPDATE devices SET updated_at = now(), ip = NEW.ip,
           label = CASE WHEN NEW.label IS DISTINCT FROM OLD.label THEN NEW.label ELSE label END,
           hostname = CASE WHEN NEW.hostname IS NOT DISTINCT FROM OLD.hostname THEN hostname
                           WHEN NEW.hostname = upper(NEW.hostname) THEN NULLIF(lower(NEW.hostname), '')
                           ELSE NEW.hostname END
     WHERE asset_only AND mac = NEW.mac;
    RETURN NULL;
END $fn$;
DROP TRIGGER IF EXISTS asset_device_mirror_upd ON net_devices;
CREATE TRIGGER asset_device_mirror_upd AFTER UPDATE OF label, hostname, ip ON net_devices
    FOR EACH ROW WHEN (NEW.label IS DISTINCT FROM OLD.label OR NEW.hostname IS DISTINCT FROM OLD.hostname OR NEW.ip IS DISTINCT FROM OLD.ip)
    EXECUTE FUNCTION asset_device_mirror();
DROP TRIGGER IF EXISTS asset_device_mirror_del ON net_devices;
CREATE TRIGGER asset_device_mirror_del AFTER DELETE ON net_devices FOR EACH ROW EXECUTE FUNCTION asset_device_mirror();

SELECT ensure_asset_devices();
