-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Oturum kaydının kaynağı (kullanıcı isteği 2026-12-20: Oturumlar ▸ Zaman çizelgesi boş geliyordu).
-- device_sessions yalnız lightdm'in PAM loglarından doluyordu: log göndermeyen cihazın (Windows, log yönlendirmesi
-- kurulmamış ya da giriş ekranı lightdm olmayan Linux) oturumu hiç kaydedilmiyordu. Artık periyodik oturum yoklamasının
-- gördüğü oturum da kaydedilir (worker tasks/device_sessions.py from_probe).
--   'log'   — PAM açılış/kapanış satırından (kapanış saati kesin);
--   'probe' — yoklamadan (kapanış, yoklama aralığı kadar sapabilir).
-- Yeni kapanış nedeni 'device_off': Linux dışı cihaz açık oturumla çevrimdışı oldu; nasıl kapandığı cihazdan okunamaz
-- (Linux'ta 'offline' olarak kalır, tasks/session_end.py açılış günlüğünden netleştirir).
ALTER TABLE device_sessions ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'log';
