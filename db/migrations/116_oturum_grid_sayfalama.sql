-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Oturumlar / Hareketler / Sohbet geçmişi grid'leri sunucuda sayfalanır, süzülür ve sıralanır (bkz. Core\SessionGridQuery).

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Süzgeç karşılaştırma biçimi: küçük harf, I/ı/İ/i ayrımsız (arayüzdeki Base.filterText ile aynı).
CREATE OR REPLACE FUNCTION ankamon_grid_fold(text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT replace(lower(translate($1, 'Iİı', 'iii')), U&'\0307', '') $$;

-- Varsayılan sıralama ve tarih aralığı süzgeci
CREATE INDEX IF NOT EXISTS device_sessions_started_idx ON device_sessions (started_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS webshell_sessions_device_idx ON webshell_sessions (device_id, started_at DESC);
CREATE INDEX IF NOT EXISTS webshell_sessions_user_idx ON webshell_sessions (username, started_at DESC);
CREATE INDEX IF NOT EXISTS session_activity_page_idx ON session_activity (at DESC, id DESC);
DROP INDEX IF EXISTS session_activity_at_idx;
CREATE INDEX IF NOT EXISTS session_activity_kind_idx ON session_activity (kind, at DESC);
CREATE INDEX IF NOT EXISTS chat_messages_page_idx ON chat_messages (sent_at DESC, id DESC);

-- "İçerir" süzgeçleri (LIKE '%…%') için trigram indeksleri
CREATE INDEX IF NOT EXISTS device_sessions_user_trgm ON device_sessions USING gin (ankamon_grid_fold(username) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS session_activity_summary_trgm ON session_activity USING gin (ankamon_grid_fold(summary) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS session_activity_detail_trgm ON session_activity USING gin (ankamon_grid_fold(detail) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS session_activity_device_trgm ON session_activity USING gin (ankamon_grid_fold(device_name) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS session_activity_user_trgm ON session_activity USING gin (ankamon_grid_fold(username) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS chat_messages_body_trgm ON chat_messages USING gin (ankamon_grid_fold(body) gin_trgm_ops);

-- Sayım / hazır değer listesi önbelleğinin geçersizleme damgaları: tablo değişince sayaç ilerler (satır kilidi yok).
CREATE OR REPLACE FUNCTION ankamon_grid_rev_bump() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM nextval(('grid_rev_' || TG_ARGV[0])::regclass);
    RETURN NULL;
END $$;

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['device_sessions', 'webshell_sessions', 'session_activity', 'chat_messages', 'devices', 'hidden_devices'] LOOP
        EXECUTE format('CREATE SEQUENCE IF NOT EXISTS %I', 'grid_rev_' || t);
        EXECUTE format('GRANT SELECT ON SEQUENCE %I TO PUBLIC', 'grid_rev_' || t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['device_sessions', 'webshell_sessions', 'session_activity', 'chat_messages', 'hidden_devices'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS grid_rev ON %I', t);
        EXECUTE format('CREATE TRIGGER grid_rev AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON %I
            FOR EACH STATEMENT EXECUTE FUNCTION ankamon_grid_rev_bump(%L)', t, t);
    END LOOP;
END $$;

-- devices sürekli güncellenir (durum yoklaması): yalnız grid'de görünen ad değişince ya da cihaz silinince.
DROP TRIGGER IF EXISTS grid_rev ON devices;
CREATE TRIGGER grid_rev AFTER UPDATE OF label ON devices
    FOR EACH ROW WHEN (OLD.label IS DISTINCT FROM NEW.label) EXECUTE FUNCTION ankamon_grid_rev_bump('devices');
DROP TRIGGER IF EXISTS grid_rev_del ON devices;
CREATE TRIGGER grid_rev_del AFTER DELETE ON devices
    FOR EACH STATEMENT EXECUTE FUNCTION ankamon_grid_rev_bump('devices');
