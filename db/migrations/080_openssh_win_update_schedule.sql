-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Windows katılımının OpenSSH paketini ayda bir güncelleyen zamanlanmış görev (kullanıcı isteği 2026-12-04: "varsayılan olarak
-- ankamon kopyasının ayda 1 kez güncellenmesi için zamanlanmış görev ekle, bu görev varsayılan olarak etkin olsun").
-- İSTENMİŞ varsayılandır: yeni kurulumda da açılır ("istenmemiş varsayılan kayıt yok" kuralının bilinçli istisnası). Görev
-- Sistem ▸ Zamanlanmış görevler ▸ Görevler'de görünür; kullanıcı kapatabilir, saatini değiştirebilir ya da silebilir (göç bir
-- kez çalışır, silinen geri gelmez). Aynı türden bir zamanlama zaten varsa yenisi eklenmez.
-- Görev cihazsızdır (target_mode none): Ankamon sunucusunda çalışır — worker executor/openssh_win.py. İlk çalışma ertesi gece
-- 03:30 (veritabanı saat dilimi = konteyner TZ), sonra 30 günde bir aynı saatte.
INSERT INTO user_schedules (name, enabled, job_type, job_title, job_params, job_request, target_mode, device_ids, repeat,
                            run_at, interval_minutes)
SELECT 'Windows OpenSSH paketini güncelle', true, 'openssh_win_update', 'Windows OpenSSH paketini güncelle', '{}'::jsonb,
       '{"type": "openssh_win_update"}'::jsonb, 'none', '{}', 'interval',
       (current_date + 1 + time '03:30')::timestamptz, 30 * 24 * 60
WHERE NOT EXISTS (SELECT 1 FROM user_schedules WHERE job_type = 'openssh_win_update');
