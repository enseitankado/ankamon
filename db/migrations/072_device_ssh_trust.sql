-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- SSH güveni (kullanıcı isteği 2026-11-30): ortak root parolası ağa çıkmasın. Cihaza anahtarla bağlanılır; parola yalnız
-- yöneticinin onayladığı (auth = 'password') VE sunucu kimliği sabitlenmiş (host_keys) cihaza gönderilir. Kuralı uygulayan
-- tek geçit docker/rootfs/ankamon-sshpass.sh; dosyalarını worker ankamon/ssh_trust.py bu tablodan yazar.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- auth: none = onaysız (hiç bağlanılmaz) | password = parolaya izinli | key = yalnız anahtar (parolaya dönmez).
-- host_keys: "ssh-ed25519 AAAA…" satırları. pending_host_keys: cihazın şu an gösterdiği, sabitlenenle tutmayan kimlik.
-- root_secret: Ankamon'un verdiği cihaza özel rastgele root parolası (pgp_sym_encrypt, anahtar /data/ssh/cred.key).
CREATE TABLE IF NOT EXISTS device_ssh_trust (
    device_id         integer PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
    auth              text NOT NULL DEFAULT 'none' CHECK (auth IN ('none', 'password', 'key')),
    host_keys         text[] NOT NULL DEFAULT '{}',
    host_keys_at      timestamptz,
    pending_host_keys text[] NOT NULL DEFAULT '{}',
    pending_at        timestamptz,
    scanned_at        timestamptz,
    approved_by       text NOT NULL DEFAULT '',
    approved_at       timestamptz,
    key_ok_at         timestamptz,
    key_tried_at      timestamptz,
    key_error         text NOT NULL DEFAULT '',
    root_secret       bytea,
    root_rotated_at   timestamptz
);

-- Şimdiye dek parolayla girilmiş cihazlar parolaya izinli başlar (anahtara kendiliğinden geçer: tasks/ssh_trust_upkeep);
-- hiç girilmemiş olanlar onay bekler.
INSERT INTO device_ssh_trust (device_id, auth, approved_by, approved_at)
SELECT id, CASE WHEN session_checked_at IS NOT NULL THEN 'password' ELSE 'none' END, 'göç 072', now() FROM devices
ON CONFLICT DO NOTHING;

-- Katılım kodu: kaç cihaz katılabilir; secret yalnız komut satırında taşınır (Windows bildirimi HMAC ile doğrulanır).
ALTER TABLE device_enroll_tokens ADD COLUMN IF NOT EXISTS max_uses integer NOT NULL DEFAULT 1;
ALTER TABLE device_enroll_tokens ADD COLUMN IF NOT EXISTS secret text NOT NULL DEFAULT '';
UPDATE device_enroll_tokens SET revoked = true WHERE secret = '';  -- eski (parola taşıyan) komutlar geçersiz

-- Onay bekleyen cihazlar: katılım komutu (enroll) ya da ağda SSH'i açık bilinmeyen varlık (scan).
CREATE TABLE IF NOT EXISTS device_enroll_requests (
    id         serial PRIMARY KEY,
    source     text NOT NULL CHECK (source IN ('enroll', 'scan')),
    code       text,
    hostname   text NOT NULL DEFAULT '',
    os         text NOT NULL DEFAULT '',
    family     text,
    macs       text[] NOT NULL,
    wifi_macs  text[] NOT NULL DEFAULT '{}',
    ip         inet,
    host_keys  text[] NOT NULL DEFAULT '{}',
    key_ok     boolean NOT NULL DEFAULT false,
    status     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    decided_at timestamptz,
    decided_by text,
    device_id  integer REFERENCES devices(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS device_enroll_requests_status ON device_enroll_requests (status);

-- Web terminal: tarayıcıya parola yerine tek kullanımlık bilet gider (sha256'sı saklanır; docker/rootfs/webssh-hook.py).
ALTER TABLE webshell_sessions ADD COLUMN IF NOT EXISTS ticket_hash text;
ALTER TABLE webshell_sessions ADD COLUMN IF NOT EXISTS ticket_used_at timestamptz;

SELECT ankamon_scope_sync();
