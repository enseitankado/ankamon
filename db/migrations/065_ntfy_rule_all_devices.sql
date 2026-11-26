-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Sağlık ▸ Bildirimler: "Tüm cihazlar" seçeneği (kullanıcı isteği 2026-11-26 — bkz. backend Api/NtfyApi.php, worker
-- tasks/ntfy_notify.py). Kimlik listesi değil bayrak: kural kurulduktan sonra eklenen cihazlar da kapsanır. Eskiden boş
-- device_ids "tümü" demekti; o kurallar bayrağa çevrilir, artık boş liste + bayraksız kural hiçbir cihazı kapsamaz.
ALTER TABLE ntfy_rules ADD COLUMN IF NOT EXISTS all_devices boolean NOT NULL DEFAULT false;
UPDATE ntfy_rules SET all_devices = true WHERE device_ids = '{}' AND NOT all_devices;
