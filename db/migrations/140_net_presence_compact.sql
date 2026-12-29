-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Çevrim içi/dışı kaydı: yanlış kopuklukları tolere eden, en az yer kaplayan yapı (kullanıcı isteği 2026-12-29). Göç 126'nın
-- yerine geçer; kaynak yine yalnız ağ tarayıcısıdır (net_devices.online).
--
-- Yanlış «çevrim dışı» üç yerden geliyordu:
--   1) Tarama cihazı arada kaçırıyor. Eskiden yalnız 3 dakikadan kısa kopukluk yutuluyordu; makine yoğunken tarama aralığı 5 dakikaya
--      çıktığından iki kaçırma 10 dakikayı geçip kayda giriyordu. Artık süreye ek olarak KAÇIRILAN TARAMA SAYISINA bakılır: en çok
--      MISS_TOLERANCE taramada görünmeyen cihaz hiç kopmamış sayılır (net_devices.misses çevrim dışıyken de sayılır, bkz. worker
--      netscan/store.py TOLERATED_MISSES). Üst sınır yine PRESENCE_STALE'dir.
--   2) Tarama kaçırırken cihaz yönetim bağlantısına yanıt veriyor: store.apply_sweep onu görülmüş sayar.
--   3) Ankamon kapalı ya da tarama ertelenmiş: durum BİLİNMİYOR, ama aralığın kapanması «çevrim dışı» çiziliyordu. Taranmayan
--      süreler net_scan_gaps'te ağ başına bir satırdır; çizelge o süreyi renksiz/«bilinmiyor» gösterir.
--
-- Yer: aralık başına bir satır, anahtar (mac, started_at). Sıra numarası sütunu ve onun dizini, bir de aralık dizini kaldırıldı
-- (satır sayısı binlerle ölçülür; okuyan zaten cihazın MAC'iyle sorar). Taranmayan süre yalnız tarama yeniden başlayınca, bir kez yazılır.
-- Tek işlem: göç yarıda kesilirse (elektrik) eski tablo yerinde kalır; yeniden çalıştırılabilir.
BEGIN;
CREATE TABLE net_presence_compact (
    mac        macaddr     NOT NULL,
    started_at timestamptz NOT NULL,
    ended_at   timestamptz,           -- NULL: sürüyor
    PRIMARY KEY (mac, started_at)
);
INSERT INTO net_presence_compact (mac, started_at, ended_at)
SELECT DISTINCT ON (mac, started_at) mac, started_at, ended_at FROM net_presence
 WHERE ended_at IS NULL OR ended_at > started_at
 ORDER BY mac, started_at, ended_at DESC NULLS FIRST;
DROP TABLE net_presence;
ALTER TABLE net_presence_compact RENAME TO net_presence;
ALTER INDEX net_presence_compact_pkey RENAME TO net_presence_pkey;
-- Bir MAC'in en çok bir açık aralığı olur.
CREATE UNIQUE INDEX net_presence_open ON net_presence (mac) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS net_scan_gaps (
    network_id integer     NOT NULL REFERENCES net_networks(id) ON DELETE CASCADE,
    started_at timestamptz NOT NULL,  -- kesintiden önceki son tarama
    ended_at   timestamptz NOT NULL,  -- kesintiden sonraki ilk tarama
    PRIMARY KEY (network_id, started_at)
);

-- Geçmiş: sunucunun kendi kartı (source = 'self') tarama sürdükçe hep çevrim içidir; onun aralıkları arasındaki boşluk taranmayan süredir.
INSERT INTO net_scan_gaps (network_id, started_at, ended_at)
SELECT g.network_id, g.a, g.b
  FROM (SELECT d.network_id, p.ended_at AS a, lead(p.started_at) OVER (PARTITION BY p.mac ORDER BY p.started_at) AS b
          FROM net_presence p JOIN net_devices d ON d.mac = p.mac WHERE d.source = 'self') g
 WHERE g.b - g.a > interval '10 minutes'
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION ankamon_net_scan_gap() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
    INSERT INTO net_scan_gaps (network_id, started_at, ended_at) VALUES (NEW.id, OLD.last_scan_at, NEW.last_scan_at)
    ON CONFLICT DO NOTHING;
    DELETE FROM net_scan_gaps WHERE ended_at < now() - interval '400 days';
    RETURN NULL;
END
$fn$;
DROP TRIGGER IF EXISTS net_scan_gap ON net_networks;
-- 10 dakika = PresenceApi::BLIND_SECONDS: en uzun tarama aralığının (5 dk) iki katı.
CREATE TRIGGER net_scan_gap AFTER UPDATE OF last_scan_at ON net_networks
    FOR EACH ROW WHEN (NEW.last_scan_at - OLD.last_scan_at > interval '10 minutes') EXECUTE FUNCTION ankamon_net_scan_gap();

CREATE OR REPLACE FUNCTION ankamon_net_presence() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
    merge constant interval := interval '3 minutes';   -- PRESENCE_MERGE
    stale constant interval := interval '20 minutes';  -- PRESENCE_STALE
    tolerance constant integer := 3;                   -- MISS_TOLERANCE (worker netscan/store.py TOLERATED_MISSES ile aynı)
    seen timestamptz := COALESCE(NEW.last_seen_at, now());
    last_start timestamptz;
    last_end timestamptz;
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.mac IS DISTINCT FROM NEW.mac THEN
        -- MAC değişmez (tekil anahtar); olursa eski MAC'in açık aralığı kapanır, yenisi aşağıda açılır.
        UPDATE net_presence SET ended_at = GREATEST(started_at, COALESCE(OLD.last_seen_at, now())) WHERE mac = OLD.mac AND ended_at IS NULL;
    ELSIF TG_OP = 'UPDATE' AND OLD.online AND NOT NEW.online THEN
        -- Bitiş, cihazın görüldüğü son andır: çevrim dışı kararı birkaç tarama sonra verilir.
        UPDATE net_presence SET ended_at = GREATEST(started_at, COALESCE(OLD.last_seen_at, now()))
         WHERE mac = NEW.mac AND ended_at IS NULL;
        RETURN NULL;
    ELSIF TG_OP = 'UPDATE' AND OLD.online AND NEW.online THEN
        -- Yalnız tarama kesintisinden sonra (tetikleyicinin WHEN koşulu): eski aralık son görüldüğü anda kapanır.
        UPDATE net_presence SET ended_at = GREATEST(started_at, OLD.last_seen_at) WHERE mac = NEW.mac AND ended_at IS NULL;
    END IF;
    IF NOT NEW.online OR EXISTS (SELECT 1 FROM net_presence WHERE mac = NEW.mac AND ended_at IS NULL) THEN
        RETURN NULL;
    END IF;
    SELECT started_at, ended_at INTO last_start, last_end FROM net_presence WHERE mac = NEW.mac ORDER BY started_at DESC LIMIT 1;
    IF last_start IS NOT NULL AND NOT (TG_OP = 'UPDATE' AND OLD.online)
       AND (seen - last_end < merge OR (TG_OP = 'UPDATE' AND OLD.misses <= tolerance AND seen - last_end < stale)) THEN
        UPDATE net_presence SET ended_at = NULL WHERE mac = NEW.mac AND started_at = last_start;
    ELSE
        INSERT INTO net_presence (mac, started_at) VALUES (NEW.mac, seen) ON CONFLICT (mac, started_at) DO UPDATE SET ended_at = NULL;
        DELETE FROM net_presence WHERE mac = NEW.mac AND ended_at < now() - interval '400 days';
    END IF;
    RETURN NULL;
END
$fn$;

-- Kısıtlı rol yalnız okur; kapsamı API cihaz tablolarıyla birleştirerek uygular (göç 126'daki gibi).
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ankamon_scoped') THEN
        GRANT SELECT ON net_presence, net_scan_gaps TO ankamon_scoped;
    END IF;
END $$;
COMMIT;
