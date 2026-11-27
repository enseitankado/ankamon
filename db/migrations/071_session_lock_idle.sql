-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Oturum kilidi ve ekran zaman aşımı (kullanıcı isteği 2026-11-27): sağ üstteki kullanıcı menüsünden «Oturumu kilitle» ya da
-- kullanıcının seçtiği süre boyunca arayüz kullanılmayınca oturum kilitlenir. Kilit sunucuda tutulur (Core\Auth, Core\SessionLock):
-- kilitli oturumun çereziyle kilit açma/çıkış dışındaki her istek 423 alır, nginx yetki uçları (auth_request) 401 döner, açık
-- WebSocket'ler (ekran, terminal, görev yöneticisi, sohbet) köprüler tarafından kesilir (worker ankamon/session_lock_guard.py).

-- sessions: kilit durumu + son KULLANICI eylemi (arka plan yoklamaları sayılmaz; arayüz son fare/klavye/dokunma etkinliğinin
-- yaşını X-Ankamon-Input-Age başlığıyla bildirir) + kilit ekranındaki hatalı parola sayısı (5'te oturum kapanır).
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS locked_at timestamptz;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS lock_reason text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_action_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS unlock_failures integer NOT NULL DEFAULT 0;

-- users: ekran zaman aşımı (dakika; 0 = kapalı). Varsayılan etkin, 15 dk.
ALTER TABLE users ADD COLUMN IF NOT EXISTS idle_lock_minutes integer NOT NULL DEFAULT 15;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_idle_lock_minutes_check;
ALTER TABLE users ADD CONSTRAINT users_idle_lock_minutes_check CHECK (idle_lock_minutes BETWEEN 0 AND 720);

-- login_sessions (oturum geçmişi): kaç kez kilitlendi, şu an kilitli mi; yeni bitiş nedeni «lock_failed»
-- (kilit ekranında art arda hatalı parola → oturum kapatıldı).
ALTER TABLE login_sessions ADD COLUMN IF NOT EXISTS lock_count integer NOT NULL DEFAULT 0;
ALTER TABLE login_sessions ADD COLUMN IF NOT EXISTS locked_at timestamptz;
ALTER TABLE login_sessions DROP CONSTRAINT IF EXISTS login_sessions_end_reason_check;
ALTER TABLE login_sessions ADD CONSTRAINT login_sessions_end_reason_check
    CHECK (end_reason IN ('logout', 'expired', 'revoked', 'replaced', 'lock_failed'));
