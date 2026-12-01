-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Cihaza özel uzak kullanıcı adı ve parola (kullanıcı isteği 2026-12-01; Cihaz ayrıntıları ▸ Uzak bağlantı, yalnız yönetici).
-- login_user boş = genel kullanıcı (settings.ssh_access). login_secret pgp_sym_encrypt, anahtar /data/ssh/cred.key.
ALTER TABLE device_ssh_trust ADD COLUMN IF NOT EXISTS login_user text NOT NULL DEFAULT '';
ALTER TABLE device_ssh_trust ADD COLUMN IF NOT EXISTS login_secret bytea;

SELECT ankamon_scope_sync();
