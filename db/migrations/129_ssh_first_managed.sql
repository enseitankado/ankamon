-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- «Yeni istemci eklendi» bildirimi yalnız yönetilebilir istemcide (kullanıcı isteği 2026-12-23): Cihaz güveni'nden onay
-- verilen ama parolası/anahtarı tutmayan (henüz girilemeyen) istemci için de bildirim çıkıyordu. Onaydan sonraki İLK başarılı
-- oturum yoklaması (worker executor/session_probe.store — DevicesApi «manageable» ile aynı ölçüt) bu sütunu bir kez doldurur;
-- SshTrustApi::feed «eklendi» kartını o ana bağlar.
ALTER TABLE device_ssh_trust ADD COLUMN IF NOT EXISTS first_managed_at timestamptz;

-- Daha önce girilebilmiş cihazlar için eski bildirim yeniden çıkmasın.
UPDATE device_ssh_trust t SET first_managed_at = COALESCE(t.first_approved_at, now())
  FROM devices b
 WHERE b.id = t.device_id AND t.first_managed_at IS NULL AND t.first_approved_at IS NOT NULL AND b.session_checked_at IS NOT NULL;
