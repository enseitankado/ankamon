-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Sistem ▸ Yedekler ▸ Harici disk (kullanıcı isteği 2026-12-30): takılı disklerdeki yedekleme noktaları. Disk dosya sisteminin kimliğiyle
-- tanınır; başka yuvaya takılınca da aynı kalır. İşi worker/ankamon/restorepoint/diskpoints.py yapar.
CREATE TABLE IF NOT EXISTS backup_disks (
    id         serial PRIMARY KEY,
    disk_id    text NOT NULL UNIQUE,                        -- dosya sistemi kimliği (UUID)
    name       text NOT NULL,                               -- diskin adı (takılı değilken de gösterilir)
    folder     text NOT NULL,                               -- diskteki klasör
    contents   text[] NOT NULL,                             -- neler gönderilir (restorepoint/contents.py anahtarları)
    keep_days  int NOT NULL DEFAULT 30 CHECK (keep_days BETWEEN 3 AND 3650),
    paused     boolean NOT NULL DEFAULT false,
    state      jsonb NOT NULL DEFAULT '{}',                 -- son gönderim, süren iş, diskteki noktalar ve içeriklerin boyutu
    gone       jsonb NOT NULL DEFAULT '{}',                 -- Ankamon'dan silinen dosya ilk ne zaman eksik görüldü (saklama günü bundan sayılır)
    created_by int REFERENCES users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
