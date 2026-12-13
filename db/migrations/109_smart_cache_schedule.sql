-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Disk SMART okuma aracı (kullanıcı isteği 2026-12-14): hazır komut «Disklerin SMART verisini oku» (actions/info-smart) cihazda
-- smartctl'yi çalıştırır; araç yoksa Ankamon'un önbelleğinden kurar (Linux: /data/smart-cache/apt, nginx /ankamon-smart/apt/;
-- Windows: /data/smart-cache/windows, nginx /ankamon-smart/windows/ — worker executor/smart_cache.py).
-- Bu önbelleği ayda bir güncelleyen zamanlanmış görev. Harici araç güncellemesidir: yalnız sistem sahibi ankamon görür ve
-- değiştirir (backend Core\ExternalToolUpdates). Cihazsızdır (target_mode none). İlk düzenli çalışma ertesi gece 06:30 (öteki
-- önbellek görevleriyle çakışmasın), sonra 30 günde bir; run_requested: önbellek yeni kurulumda boştur — görev bir kez hemen de
-- çalışır. İSTENMİŞ varsayılandır; kullanıcı kapatabilir, saatini değiştirebilir ya da silebilir (göç bir kez çalışır, silinen
-- geri gelmez).
INSERT INTO user_schedules (name, enabled, job_type, job_title, job_params, job_request, target_mode, device_ids, repeat,
                            run_at, interval_minutes, run_requested)
SELECT 'SMART aracı önbelleğini güncelle', true, 'smart_cache_update', 'SMART aracı önbelleğini güncelle',
       '{}'::jsonb, '{"type": "smart_cache_update"}'::jsonb, 'none', '{}', 'interval',
       (current_date + 1 + time '06:30')::timestamptz, 30 * 24 * 60, true
WHERE NOT EXISTS (SELECT 1 FROM user_schedules WHERE job_type = 'smart_cache_update');
