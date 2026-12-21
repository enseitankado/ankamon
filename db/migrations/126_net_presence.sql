-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Ağdaki varlıkların çevrim içi aralıkları (kullanıcı isteği 2026-12-21): Oturumlar ▸ Zaman çizelgesi'nde cihaz satırlarının
-- altındaki ince bar (çevrim içi / çevrim dışı, renkle). Kaynak ağ tarayıcısının Varlıklar grid'ini besleyen net_devices.online
-- alanıdır (worker netscan/store.py: görülen cihaz online, MISSES_BEFORE_OFFLINE tarama üst üste görülmeyen offline).
--
-- Her tarama sonucu SATIR OLARAK TUTULMAZ (disk ve IO yükü): yalnız durum DEĞİŞİNCE yazılır — çevrim içi olunca bir satır açılır
-- (ended_at NULL), çevrim dışı olunca o satır kapanır. Tarama başına net_devices'a zaten yapılan güncellemenin dışında yazma yok;
-- tetikleyicinin WHEN koşulu online değişmeyen (olağan) güncellemelerde işlevi hiç çağırmaz.
--   - Bitiş anı, cihazın görüldüğü son andır (OLD.last_seen_at): çevrim dışı kararı iki tarama sonra verilir, arası çevrim dışı.
--   - Kısa kopukluk özetlenir: çevrim dışı kalış PRESENCE_MERGE'den (3 dk) kısaysa önceki aralık yeniden açılır, yeni satır yok
--     (uykuya geçip uyanan telefonlar, tek tarama kaçırılması).
--   - Tarayıcı uzun süre çalışmadıysa (worker durdu/makine kapalıydı) cihaz kayıtta «online» kalır; ilk taramada son görülme
--     PRESENCE_STALE'den (20 dk) eskiyse eski aralık son görüldüğü anda kapatılır, yenisi açılır — kesinti çevrim içi sayılmaz.
--   - Saklama: cihaz yeniden çevrim içi olurken o MAC'in 400 günden eski aralıkları silinir (ayrı temizlik görevi gerekmez).
-- Okuyan: backend Api\PresenceApi (GET /api/device-presence); cihazla eşleşme devices.mac / devices.wifi_mac üzerinden.
CREATE TABLE IF NOT EXISTS net_presence (
    id         bigserial PRIMARY KEY,
    mac        macaddr     NOT NULL,
    started_at timestamptz NOT NULL,
    ended_at   timestamptz            -- NULL: sürüyor
);
CREATE INDEX IF NOT EXISTS net_presence_mac_start ON net_presence (mac, started_at);
CREATE INDEX IF NOT EXISTS net_presence_range ON net_presence (started_at, ended_at);
-- Bir MAC'in en çok bir açık aralığı olur.
CREATE UNIQUE INDEX IF NOT EXISTS net_presence_open ON net_presence (mac) WHERE ended_at IS NULL;

CREATE OR REPLACE FUNCTION ankamon_net_presence() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
    merge constant interval := interval '3 minutes';   -- PRESENCE_MERGE
    stale constant interval := interval '20 minutes';  -- PRESENCE_STALE
    seen timestamptz := COALESCE(NEW.last_seen_at, now());
    last_id bigint;
    last_end timestamptz;
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.mac IS DISTINCT FROM NEW.mac THEN
        -- MAC değişmez (tekil anahtar); olursa eski MAC'in açık aralığı kapanır, yenisi aşağıda açılır.
        UPDATE net_presence SET ended_at = COALESCE(OLD.last_seen_at, now()) WHERE mac = OLD.mac AND ended_at IS NULL;
    ELSIF TG_OP = 'UPDATE' AND OLD.online AND NOT NEW.online THEN
        UPDATE net_presence SET ended_at = GREATEST(started_at, COALESCE(OLD.last_seen_at, now()))
         WHERE mac = NEW.mac AND ended_at IS NULL;
        RETURN NULL;
    ELSIF TG_OP = 'UPDATE' AND OLD.online AND NEW.online THEN
        -- Yalnız tarama kesintisinden sonra (WHEN koşulu): eski aralık son görüldüğü anda kapanır.
        UPDATE net_presence SET ended_at = GREATEST(started_at, OLD.last_seen_at) WHERE mac = NEW.mac AND ended_at IS NULL;
    END IF;
    IF NOT NEW.online THEN
        RETURN NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM net_presence WHERE mac = NEW.mac AND ended_at IS NULL) THEN
        RETURN NULL;
    END IF;
    SELECT id, ended_at INTO last_id, last_end FROM net_presence WHERE mac = NEW.mac ORDER BY started_at DESC LIMIT 1;
    IF last_id IS NOT NULL AND seen - last_end < merge AND NOT (TG_OP = 'UPDATE' AND OLD.online) THEN
        UPDATE net_presence SET ended_at = NULL WHERE id = last_id;
    ELSE
        INSERT INTO net_presence (mac, started_at) VALUES (NEW.mac, seen);
        DELETE FROM net_presence WHERE mac = NEW.mac AND ended_at < now() - interval '400 days';
    END IF;
    RETURN NULL;
END
$fn$;

DROP TRIGGER IF EXISTS net_presence_ins ON net_devices;
CREATE TRIGGER net_presence_ins AFTER INSERT ON net_devices
    FOR EACH ROW WHEN (NEW.online) EXECUTE FUNCTION ankamon_net_presence();
DROP TRIGGER IF EXISTS net_presence_upd ON net_devices;
CREATE TRIGGER net_presence_upd AFTER UPDATE ON net_devices
    FOR EACH ROW WHEN (OLD.online IS DISTINCT FROM NEW.online OR OLD.mac IS DISTINCT FROM NEW.mac
                       OR (OLD.online AND NEW.online AND NEW.last_seen_at - OLD.last_seen_at > interval '20 minutes'))
    EXECUTE FUNCTION ankamon_net_presence();

-- Bilginin başladığı an: bundan önce durum bilinmez (çizelgede renksiz). Şu an çevrim içi olanların aralığı, en son çevrim içi
-- oluşlarından (state_changed_at) açılır.
INSERT INTO task_cursors (name, value) VALUES ('net_presence.since', now()) ON CONFLICT (name) DO NOTHING;
INSERT INTO net_presence (mac, started_at)
SELECT d.mac, LEAST(now(), COALESCE(d.state_changed_at, d.first_seen_at, now()))
  FROM net_devices d
 WHERE d.online AND NOT EXISTS (SELECT 1 FROM net_presence p WHERE p.mac = d.mac AND p.ended_at IS NULL);

-- Kısıtlı rol (ankamon_scoped) yalnız okur; tabloda cihaz sütunu yok, kapsamı API cihaz tablolarıyla birleştirerek uygular.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ankamon_scoped') THEN
        GRANT SELECT ON net_presence TO ankamon_scoped;
    END IF;
END $$;
