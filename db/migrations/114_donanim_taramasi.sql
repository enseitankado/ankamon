-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- «Donanım değişikliklerini tara» sistem görevi (kullanıcı isteği 2026-12-16): yeni yineleme 'spread' — her hedef cihaz günde
-- bir kez, rastgele sırayla, time_of_day'den interval_minutes boyunca yayılarak okunur (worker tasks/hardware_spread). O günün
-- okunan cihazları fired_device_ids'te, günü spread_day'dedir. created_by boş → Ankamon'un varsayılan görevi (göç 102).
ALTER TABLE user_schedules DROP CONSTRAINT IF EXISTS user_schedules_repeat_check;
ALTER TABLE user_schedules ADD CONSTRAINT user_schedules_repeat_check
    CHECK (repeat IN ('once', 'interval', 'weekly', 'when_online', 'spread'));
ALTER TABLE user_schedules ADD COLUMN IF NOT EXISTS spread_day date;

INSERT INTO user_schedules (name, enabled, job_type, job_title, job_params, job_request, target_mode, device_ids, repeat,
                            time_of_day, interval_minutes, weekdays, run_requested)
SELECT 'Donanım değişikliklerini tara', true, 'action', 'Donanım değişikliklerini tara',
       '{"action": "hardware-scan", "values": {}}'::jsonb, '{"type": "action", "action": "hardware-scan", "values": {}}'::jsonb,
       'all_online', '{}', 'spread', '08:00', 540, '{1,2,3,4,5,6,7}', false
WHERE NOT EXISTS (SELECT 1 FROM user_schedules WHERE job_type = 'action' AND job_params->>'action' = 'hardware-scan');
