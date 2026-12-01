-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Antivirüs taraması (kullanıcı isteği 2026-12-01; worker ankamon/antivirus, backend Api\AntivirusApi, Sağlık ▸ Antivirüs).
-- Cihaza bağlı tablolar device_id taşır: varlık grubu kapsamı (göç 063) kendiliğinden uygulanır. Kullanıcı alanının
-- özetleri ortak havuza (av_pool) girmez; dosya yolları saklama süresi dolunca taramayla birlikte silinir.

CREATE TABLE IF NOT EXISTS av_scans (
    id               serial PRIMARY KEY,
    device_id        integer NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    kind             text NOT NULL CHECK (kind IN ('dir', 'full', 'reference')),
    paths            text[] NOT NULL DEFAULT '{}',
    engine           text NOT NULL DEFAULT 'auto' CHECK (engine IN ('auto', 'central', 'local', 'defender')),
    engine_reason    text NOT NULL DEFAULT '',
    status           text NOT NULL DEFAULT 'queued'
                     CHECK (status IN ('queued', 'running', 'paused', 'device_off', 'partial', 'done', 'error', 'cancelled')),
    note             text NOT NULL DEFAULT '',
    control          text CHECK (control IN ('pause', 'resume', 'cancel')),
    level            smallint NOT NULL DEFAULT 2 CHECK (level BETWEEN 1 AND 5),
    level_effective  smallint,
    level_reason     text NOT NULL DEFAULT '',
    off_lesson       boolean NOT NULL DEFAULT false,
    batch            text NOT NULL DEFAULT '',
    phase            text NOT NULL DEFAULT '',
    area             text NOT NULL DEFAULT '',
    current_path     text NOT NULL DEFAULT '',
    files_total      bigint NOT NULL DEFAULT 0,
    files_done       bigint NOT NULL DEFAULT 0,
    bytes_done       bigint NOT NULL DEFAULT 0,
    pool_hits        bigint NOT NULL DEFAULT 0,
    found            integer NOT NULL DEFAULT 0,
    skipped_big      integer NOT NULL DEFAULT 0,
    skipped_encrypted integer NOT NULL DEFAULT 0,
    skipped_error    integer NOT NULL DEFAULT 0,
    skipped_limit    integer NOT NULL DEFAULT 0,
    areas            jsonb NOT NULL DEFAULT '[]',
    engine_version   text NOT NULL DEFAULT '',
    sig_version      text NOT NULL DEFAULT '',
    progress_offset  bigint NOT NULL DEFAULT 0,   -- cihazdaki sonuç dosyasından okunan bayt
    created_by       integer REFERENCES users(id) ON DELETE SET NULL,
    created_by_name  text NOT NULL DEFAULT '',
    created_at       timestamptz NOT NULL DEFAULT now(),
    started_at       timestamptz,
    heartbeat_at     timestamptz,
    finished_at      timestamptz
);
-- Cihaz başına tek tarama kilidi: bitmemiş ikinci tarama açılamaz.
CREATE UNIQUE INDEX IF NOT EXISTS av_scans_one_per_device ON av_scans (device_id)
    WHERE status IN ('queued', 'running', 'paused', 'device_off');
CREATE INDEX IF NOT EXISTS av_scans_created ON av_scans (created_at DESC);
CREATE INDEX IF NOT EXISTS av_scans_status ON av_scans (status);

CREATE TABLE IF NOT EXISTS av_findings (
    id            serial PRIMARY KEY,
    scan_id       integer REFERENCES av_scans(id) ON DELETE SET NULL,
    device_id     integer NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    path          text NOT NULL,
    area          text NOT NULL DEFAULT 'user' CHECK (area IN ('user', 'system')),
    package       boolean NOT NULL DEFAULT false,
    sha256        text NOT NULL DEFAULT '',
    size          bigint,
    signature     text NOT NULL,
    engine        text NOT NULL DEFAULT '',
    status        text NOT NULL DEFAULT 'reported'
                  CHECK (status IN ('reported', 'ignored', 'quarantining', 'quarantined', 'restoring', 'restored', 'gone')),
    status_note   text NOT NULL DEFAULT '',
    decided_by    text NOT NULL DEFAULT '',
    decided_at    timestamptz,
    first_seen_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (device_id, path, signature)
);
CREATE INDEX IF NOT EXISTS av_findings_scan ON av_findings (scan_id);
CREATE INDEX IF NOT EXISTS av_findings_sha ON av_findings (sha256) WHERE sha256 <> '';

-- Taranamayanlar (100 MB üstü, parolalı arşiv, sınır aşımı, okuma hatası): tarama başına örnek liste.
CREATE TABLE IF NOT EXISTS av_unscanned (
    scan_id   integer NOT NULL REFERENCES av_scans(id) ON DELETE CASCADE,
    device_id integer NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    reason    text NOT NULL CHECK (reason IN ('big', 'encrypted', 'limit', 'error')),
    path      text NOT NULL,
    detail    text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS av_unscanned_scan ON av_unscanned (scan_id);

-- Özet havuzu: yalnız Ankamon'un kendi özetlediği ve kendi motoruyla taradığı SİSTEM dosyaları.
CREATE TABLE IF NOT EXISTS av_pool (
    sha256         bytea PRIMARY KEY,
    size           bigint NOT NULL,
    verdict        text NOT NULL CHECK (verdict IN ('clean', 'bad')),
    signature      text NOT NULL DEFAULT '',
    engine_version text NOT NULL,
    sig_version    text NOT NULL,
    settings_key   text NOT NULL,
    verified_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS av_pool_verified ON av_pool (verified_at);

-- Zararlı çıkan sistem içeriğinin görüldüğü cihazlar (cihaz özet envanterinden; "hangi cihazlarda var?").
CREATE TABLE IF NOT EXISTS av_hash_sightings (
    sha256    text NOT NULL,
    device_id integer NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    seen_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (sha256, device_id)
);

-- Motor ve imza durumu (tek satır; worker yazar).
CREATE TABLE IF NOT EXISTS av_engine_state (
    id               integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    engine_version   text NOT NULL DEFAULT '',
    sig_version      text NOT NULL DEFAULT '',
    sig_built_at     timestamptz,
    sig_count        bigint NOT NULL DEFAULT 0,
    sig_checked_at   timestamptz,
    sig_updated_at   timestamptz,
    update_error     text NOT NULL DEFAULT '',
    update_running   boolean NOT NULL DEFAULT false,
    device_bundle    text NOT NULL DEFAULT '',
    central_state    text NOT NULL DEFAULT 'kapalı',
    pool_total       bigint NOT NULL DEFAULT 0,
    pool_valid       bigint NOT NULL DEFAULT 0,
    pool_recheck     bigint NOT NULL DEFAULT 0,
    updated_at       timestamptz NOT NULL DEFAULT now()
);
INSERT INTO av_engine_state (id) VALUES (1) ON CONFLICT DO NOTHING;

-- Cihaz başına yerel motor durumu (Cihazdan kaldır, sürüm sütunu).
CREATE TABLE IF NOT EXISTS av_device_engine (
    device_id      integer PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
    bundle_version text NOT NULL DEFAULT '',
    sig_version    text NOT NULL DEFAULT '',
    request        text CHECK (request IN ('uninstall')),
    note           text NOT NULL DEFAULT '',
    updated_at     timestamptz NOT NULL DEFAULT now()
);

SELECT ankamon_scope_sync();
