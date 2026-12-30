-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Varlık silme (kullanıcı isteği 2026-12-30): silinen cihaz hem cihaz kaydından hem ağ envanterinden düşer, log ve ölçüm geçmişi
-- arka planda toplu temizlenir; kullanıcı kendi eklediği varlığı bulunduğu alt grupta gerçekten silebilir.

-- Silinen ama hâlâ ağda duran cihaz: tarayıcı onu bir sonraki turda (≤30 sn) yeniden ekliyordu, «silinmedi» görünüyordu. Cihaz ağdan bir
-- kez ayrılana dek (misses, bkz. worker netscan/store.py) yeniden listelenmez. Kalıcı engel değildir (kullanıcı kararı 2026-10-22):
-- yeniden bağlanınca, elle/katılım komutuyla eklenince ya da «Şimdi tara» denince listeye döner. network_id boşsa cihaz ağ envanterinde
-- hiç yoktu (yalnız log gönderiyordu): ayrıldığı görülemeyeceğinden bir gün sonra kendiliğinden kalkar.
CREATE TABLE IF NOT EXISTS asset_deletions (
    mac        macaddr PRIMARY KEY,
    network_id int REFERENCES net_networks(id) ON DELETE SET NULL,
    misses     smallint NOT NULL DEFAULT 0,
    deleted_by text NOT NULL DEFAULT '',
    deleted_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION asset_deleted(p_mac macaddr) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$fn$ SELECT EXISTS (SELECT 1 FROM asset_deletions WHERE mac = p_mac AND (network_id IS NOT NULL OR deleted_at > now() - interval '1 day')) $fn$;

-- Kaydı açan her yol (elle ekleme, katılım onayı, uzaktan kurulum hedefi) açık yeniden eklemedir: tarayıcı ve log izleyici silinmiş
-- MAC'i eklemeden önce kendileri eler, buraya yalnız bilerek yapılan ekleme gelir.
CREATE OR REPLACE FUNCTION asset_deletion_lift() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
    IF TG_TABLE_NAME = 'devices' THEN
        DELETE FROM asset_deletions WHERE mac IN (NEW.mac, NEW.wifi_mac);
    ELSE
        DELETE FROM asset_deletions WHERE mac = NEW.mac;
    END IF;
    RETURN NULL;
END $fn$;
DROP TRIGGER IF EXISTS asset_deletion_lift ON devices;
CREATE TRIGGER asset_deletion_lift AFTER INSERT ON devices FOR EACH ROW EXECUTE FUNCTION asset_deletion_lift();
DROP TRIGGER IF EXISTS asset_deletion_lift ON net_devices;
CREATE TRIGGER asset_deletion_lift AFTER INSERT ON net_devices FOR EACH ROW EXECUTE FUNCTION asset_deletion_lift();

-- Varlığı Ankamon'a ilk ekleyen kullanıcı (elle ya da ürettiği katılım komutuyla). Taramayla ya da logla bulunanın ekleyeni yoktur.
CREATE TABLE IF NOT EXISTS asset_adders (
    mac      macaddr PRIMARY KEY,
    user_id  int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    added_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS asset_adders_user ON asset_adders (user_id);

CREATE OR REPLACE FUNCTION asset_record_adder(p_macs text[], p_user int) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS
$fn$
    INSERT INTO asset_adders (mac, user_id)
    SELECT DISTINCT m::macaddr, p_user FROM unnest(p_macs) m WHERE COALESCE(m, '') <> '' AND EXISTS (SELECT 1 FROM users WHERE id = p_user)
    ON CONFLICT (mac) DO NOTHING
$fn$;

-- Kullanıcının kendi ekledikleri. Erişimi gruplarla sınırlı kullanıcıda, başkasının elle kendi grubuna aldığı varlık artık yalnız onun
-- değildir: Yönetme yetkisi olmayan bir grupta elle üyeyse listeden düşer. Otomatik üyelik (tür kuralı) ve üst grup engel sayılmaz.
CREATE OR REPLACE FUNCTION asset_own_macs(p_user int) RETURNS SETOF macaddr LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$fn$
    SELECT a.mac FROM asset_adders a JOIN users u ON u.id = a.user_id
     WHERE a.user_id = p_user
       AND (u.is_admin OR u.asset_scope <> 'groups' OR NOT EXISTS (
            SELECT 1 FROM net_devices d JOIN net_device_group_members m ON m.device_id = d.id
             WHERE d.mac = a.mac AND NOT m.auto
               AND NOT EXISTS (SELECT 1 FROM user_asset_group_grants g JOIN net_device_groups k ON k.id = g.group_id
                                WHERE g.user_id = p_user AND ((g.group_id = m.group_id AND g.level >= 2) OR k.parent_id = m.group_id))))
$fn$;

-- Bugüne dek eklenenler: elle eklemeler denetim kaydından, katılımlar isteğin geldiği komutun sahibinden.
INSERT INTO asset_adders (mac, user_id, added_at)
SELECT DISTINCT ON (x.mac) x.mac, x.user_id, x.at
  FROM (SELECT right(a.target, 17)::macaddr AS mac, a.user_id, a.time AS at FROM audit_log a
         WHERE a.action IN ('network.device.create', 'device.create') AND right(a.target, 17) ~ '^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$'
        UNION ALL
        SELECT m::macaddr, t.created_by, r.decided_at FROM device_enroll_requests r JOIN device_enroll_tokens t ON t.code = r.code,
               unnest(r.macs) m
         WHERE r.status = 'approved' AND m ~ '^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$') x
  JOIN users u ON u.id = x.user_id
 WHERE EXISTS (SELECT 1 FROM net_devices d WHERE d.mac = x.mac) OR EXISTS (SELECT 1 FROM devices b WHERE x.mac IN (b.mac, b.wifi_mac))
 ORDER BY x.mac, x.at
ON CONFLICT (mac) DO NOTHING;

-- Silinen cihazların log ve ölçüm temizliği (worker asset_purge.py). Sütun adlarında device_id yok: cihaz artık yoktur, satırı yalnız
-- işi başlatan ve yöneticiler görür (AssetRemovalApi::progress).
CREATE TABLE IF NOT EXISTS asset_purges (
    id              bigserial PRIMARY KEY,
    batch           uuid NOT NULL,
    created_by      int REFERENCES users(id) ON DELETE SET NULL,
    former_id       int,
    name            text NOT NULL DEFAULT '',
    hostname        text NOT NULL DEFAULT '',
    state           text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'done', 'failed')),
    step            text NOT NULL DEFAULT '',
    steps_done      int NOT NULL DEFAULT 0,
    steps_total     int NOT NULL DEFAULT 0,
    logs_deleted    bigint NOT NULL DEFAULT 0,
    metrics_deleted bigint NOT NULL DEFAULT 0,
    note            text NOT NULL DEFAULT '',
    error           text NOT NULL DEFAULT '',
    attempts        smallint NOT NULL DEFAULT 0,
    created_at      timestamptz NOT NULL DEFAULT now(),
    finished_at     timestamptz
);
CREATE INDEX IF NOT EXISTS asset_purges_open ON asset_purges (id) WHERE state IN ('queued', 'running');
CREATE INDEX IF NOT EXISTS asset_purges_batch ON asset_purges (batch);

-- Kayıtları tek işlemde siler. Kapsamlı rolün satır ilkeleri kendi eklediği varlıkta yetmez (grupta Yönetme düzeyi): yetki burada
-- yeniden denetlenir — kısıtlı kullanıcı yalnız Değiştirme kapsamındakini ya da kendi eklediğini siler, biri bile dışındaysa hiçbiri silinmez.
CREATE OR REPLACE FUNCTION asset_remove(p_user int, p_by text, p_devices int[], p_nets int[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
    gone macaddr[];
    nets int[];
BEGIN
    IF EXISTS (SELECT 1 FROM users WHERE id = p_user AND NOT is_admin AND asset_scope = 'groups') AND (
           EXISTS (SELECT 1 FROM devices b WHERE b.id = ANY (p_devices) AND NOT (b.id = ANY (ankamon_scope_ids('dev_w')))
                      AND NOT COALESCE(COALESCE(b.mac, b.wifi_mac) IN (SELECT asset_own_macs(p_user)), false))
        OR EXISTS (SELECT 1 FROM net_devices d WHERE d.id = ANY (p_nets) AND NOT (d.id = ANY (ankamon_scope_ids('net_w')))
                      AND d.mac NOT IN (SELECT asset_own_macs(p_user))
                      AND NOT EXISTS (SELECT 1 FROM devices b WHERE b.id = ANY (p_devices) AND d.mac IN (b.mac, b.wifi_mac)))) THEN
        RAISE EXCEPTION 'Bu varlığı silme yetkiniz yok.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT COALESCE(array_agg(DISTINCT m), '{}') INTO gone FROM (
        SELECT mac AS m FROM devices WHERE id = ANY (p_devices) UNION SELECT wifi_mac FROM devices WHERE id = ANY (p_devices)
        UNION SELECT mac FROM net_devices WHERE id = ANY (p_nets)) x WHERE m IS NOT NULL;
    -- Cihazın öteki kartının (Wi-Fi) envanter satırı kısıtlı kullanıcıya görünmüyor olabilir: o da cihazla gider.
    SELECT COALESCE(array_agg(id), '{}') INTO nets FROM net_devices
     WHERE id = ANY (p_nets) OR mac IN (SELECT unnest(ARRAY[mac, wifi_mac]) FROM devices WHERE id = ANY (p_devices));
    INSERT INTO asset_deletions (mac, network_id, deleted_by)
    SELECT d.mac, d.network_id, p_by FROM net_devices d WHERE d.mac = ANY (gone) AND d.source <> 'self'
    ON CONFLICT (mac) DO UPDATE SET network_id = EXCLUDED.network_id, misses = 0, deleted_by = EXCLUDED.deleted_by, deleted_at = now();
    -- Ağ envanterinde satırı olmayan (yalnız log gönderen) cihaz da log izleyiciyle hemen geri gelmesin.
    INSERT INTO asset_deletions (mac, deleted_by) SELECT m, p_by FROM unnest(gone) m ON CONFLICT (mac) DO NOTHING;
    DELETE FROM device_enroll_requests WHERE device_id = ANY (p_devices) OR (status = 'pending' AND macs && (gone::text[]));
    DELETE FROM devices WHERE id = ANY (p_devices);
    DELETE FROM net_devices WHERE id = ANY (nets);
    DELETE FROM asset_adders WHERE mac = ANY (gone);
END $fn$;

-- Cihaz silinirken yabancı anahtarın taradığı, cihaz sütunu dizinsiz tablolar.
CREATE INDEX IF NOT EXISTS job_targets_device ON job_targets (device_id);
CREATE INDEX IF NOT EXISTS session_league_parts_device ON session_league_parts (device_id);
CREATE INDEX IF NOT EXISTS break_league_days_device ON break_league_days (device_id);
CREATE INDEX IF NOT EXISTS break_league_user_days_device ON break_league_user_days (device_id);
CREATE INDEX IF NOT EXISTS device_enroll_requests_device ON device_enroll_requests (device_id);
