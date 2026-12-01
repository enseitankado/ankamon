-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- İlk onayda SSH kimliği yenilenir (kullanıcı isteği 2026-12-01): aynı imajdan çıkan tahtaların kimliği kopyadır. Onaylayan yer
-- (SshTrustApi, DevicesApi) first_approved_at boşken hostkey_renew_due koyar; cihaz çevrimiçi olunca worker yeniler
-- (tasks/ssh_trust_upkeep → executor/ssh_key_jobs.renew_hostkey). Daha önce onaylanmışlara dokunulmaz.
ALTER TABLE device_ssh_trust ADD COLUMN IF NOT EXISTS first_approved_at timestamptz;
ALTER TABLE device_ssh_trust ADD COLUMN IF NOT EXISTS hostkey_renew_due boolean NOT NULL DEFAULT false;
ALTER TABLE device_ssh_trust ADD COLUMN IF NOT EXISTS hostkey_renew_tried_at timestamptz;
UPDATE device_ssh_trust SET first_approved_at = COALESCE(approved_at, now()) WHERE auth <> 'none' AND first_approved_at IS NULL;
