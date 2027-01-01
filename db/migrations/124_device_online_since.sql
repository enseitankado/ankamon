-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Yönetilebilir cihaz etkin olunca (açılıp ağda görününce) ses durumu bir kez okunur (kullanıcı isteği 2026-12-21). Ses düzeyi
-- sürekli yoklanmaz (kullanıcı isteği 2026-11-26, göç 069); okunmamış cihazda Ses sütunu ve Ekranlar'daki hoparlör simgesi
-- «bilinmiyor» kalıyordu.
--   devices.online_since — cihazın son çevrim dışı → çevrim içi geçişi (worker tasks/device_status.py; çevrim dışıyken NULL).
--   Bu andan sonra ses okunmamışsa (sound_checked_at) oturum yoklaması bir kez okur (worker tasks/session_probe.py).
ALTER TABLE devices ADD COLUMN IF NOT EXISTS online_since timestamptz;
-- Şu an açık olan cihazlar: geçiş anı bilinmiyor, göçün anı yazılır (ses bir kez okunur).
UPDATE devices SET online_since = now() WHERE online AND online_since IS NULL;
