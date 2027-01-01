-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Onaylı cihazların otomatik istemci yapılması (kullanıcı isteği 2026-12-21; Ayarlar ▸ Cihaz erişimi ▸ Cihaz onayları ▸
-- «Onaylı cihazlar otomatik olarak eklenir»). Onaylı ama yönetilemeyen cihaz, cihaz yönetici hesaplarıyla sırayla denenir;
-- giren hesapla katılım betiği o bilgisayarda çalıştırılır ve cihaz anahtarlı olur (worker tasks/auto_client_enroll.py →
-- runner executor/auto_client_enroll.py).
--   device_enroll_tokens.auto_client — Ankamon'un kendi ürettiği tek kullanımlık komut («İstemci ekle» penceresinde listelenmez).
--   device_ssh_trust.auto_enroll_*    — son deneme zamanı, sayısı ve notu (deneme aralığı sayıyla uzar; başarıda sıfırlanır).
ALTER TABLE device_enroll_tokens ADD COLUMN IF NOT EXISTS auto_client boolean NOT NULL DEFAULT false;
ALTER TABLE device_ssh_trust ADD COLUMN IF NOT EXISTS auto_enroll_at timestamptz;
ALTER TABLE device_ssh_trust ADD COLUMN IF NOT EXISTS auto_enroll_tries int NOT NULL DEFAULT 0;
ALTER TABLE device_ssh_trust ADD COLUMN IF NOT EXISTS auto_enroll_note text NOT NULL DEFAULT '';
