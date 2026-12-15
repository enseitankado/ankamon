-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Hız testi ▸ Geçmiş (kullanıcı isteği 2026-12-15): binlerce ölçümü gösterebilmek için geçmiş «settings.speedtest_history»
-- (en çok 50 kayıt) yerine tablolarda tutulur. Biten her ölçüm bir koşu (speedtest_runs) ve arabirim başına bir nokta
-- (speedtest_points) olarak eklenir — PHP Api\SpeedTestApi ve worker speedtest_history.py aynı tablolara «started» ile
-- tekil yazar (ON CONFLICT DO NOTHING). Grafik noktaları zaman kovalarına SQL'de toplanır (ortalama/en düşük/en yüksek).
-- activity (ağ etkinliği, büyük JSON) yalnız son günlerde tutulur; worker eski koşunun activity'sini boşaltır, 2 yıldan
-- eski koşuları siler (speedtest_history.prune).
CREATE TABLE IF NOT EXISTS speedtest_runs (
    started     bigint PRIMARY KEY,
    finished    bigint,
    interrupted boolean NOT NULL DEFAULT false,
    target      jsonb,
    activity    jsonb
);
CREATE TABLE IF NOT EXISTS speedtest_points (
    started   bigint NOT NULL REFERENCES speedtest_runs(started) ON DELETE CASCADE,
    name      text NOT NULL,
    ts        bigint NOT NULL,          -- ölçümün bitişi (yoksa başlangıcı); zaman ekseni
    kind      text,
    ip        text,
    link_mbps real,
    duplex    text,
    ping_ms   real,
    down_mbps real,
    up_mbps   real,
    remote_ip text,
    error     text,
    PRIMARY KEY (started, name)
);
CREATE INDEX IF NOT EXISTS speedtest_points_ts ON speedtest_points (ts);

-- Eski geçmiş (en çok 50 koşu) tablolara taşınır, ayar anahtarı silinir. Yalnız ilk çalışmada eski kayıt vardır.
INSERT INTO speedtest_runs (started, finished, interrupted, target, activity)
SELECT (h->>'started')::bigint, NULLIF(h->>'finished', '')::bigint, COALESCE((h->>'interrupted')::boolean, false), h->'target', h->'activity'
FROM settings s, jsonb_array_elements(CASE WHEN jsonb_typeof(s.value) = 'array' THEN s.value ELSE '[]'::jsonb END) h
WHERE s.key = 'speedtest_history' AND h ? 'started'
ON CONFLICT DO NOTHING;
INSERT INTO speedtest_points (started, name, ts, kind, ip, link_mbps, duplex, ping_ms, down_mbps, up_mbps, remote_ip, error)
SELECT (h->>'started')::bigint, r->>'name', COALESCE(NULLIF(h->>'finished', '')::bigint, (h->>'started')::bigint),
       r->>'kind', r->>'ip', NULLIF(r->>'link_mbps', '')::real, r->>'duplex', NULLIF(r->>'ping_ms', '')::real,
       NULLIF(r->>'down_mbps', '')::real, NULLIF(r->>'up_mbps', '')::real, r->>'remote_ip', r->>'error'
FROM settings s, jsonb_array_elements(CASE WHEN jsonb_typeof(s.value) = 'array' THEN s.value ELSE '[]'::jsonb END) h,
     jsonb_array_elements(COALESCE(h->'results', '[]'::jsonb)) r
WHERE s.key = 'speedtest_history' AND h ? 'started' AND r ? 'name' AND COALESCE(r->'skipped', 'false'::jsonb) IN ('false'::jsonb, 'null'::jsonb, '""'::jsonb)
ON CONFLICT DO NOTHING;
DELETE FROM settings WHERE key = 'speedtest_history';
