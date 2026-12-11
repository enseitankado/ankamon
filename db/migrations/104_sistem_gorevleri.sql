-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Sistem görevleri (kullanıcı isteği 2026-12-11): eski «Sistem işleri» sekmesindeki veritabanı bakımı (sıkıştırma, saklama,
-- özet yenileme) ve rutin yedekleme artık Zamanlanmış görevler ▸ Görevler'de varsayılan görevlerdir, çalışmaları da
-- Sonuçlar'dadır. İşi yine veritabanının zamanlayıcısı ve yedekleme servisi yapar; sonuçlarını worker
-- (tasks/system_task_results.py) bu tabloya yazar.
--  - system_key: sistem görevinin anahtarı (db:<iş>:<tablo> / backup:<tür>); zamanlanmış görev satırı değildir.
--  - status: cihaz görevi (jobs) olmayan sistem çalıştırmasının sonucu ('ok' / 'failed').
--  - run_count: sık yinelenen görevin (5 dakikalık özet gibi) bir güne ait başarılı çalışmaları tek satırda sayılır.
ALTER TABLE user_schedule_runs ADD COLUMN IF NOT EXISTS system_key text;
ALTER TABLE user_schedule_runs ADD COLUMN IF NOT EXISTS status text;
ALTER TABLE user_schedule_runs ADD COLUMN IF NOT EXISTS run_count integer NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS user_schedule_runs_system_idx ON user_schedule_runs (system_key, fired_at DESC)
    WHERE system_key IS NOT NULL;
