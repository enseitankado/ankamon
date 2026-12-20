-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Zamanlanmış görev bitince ntfy bildirimi (kullanıcı isteği 2026-12-20): görevdeki işaret ve çalıştırmanın bekleyen
-- bildirimi (worker tasks/user_schedules.py iş bitince gönderir ve işareti kaldırır).
ALTER TABLE user_schedules ADD COLUMN IF NOT EXISTS notify boolean NOT NULL DEFAULT false;
ALTER TABLE user_schedule_runs ADD COLUMN IF NOT EXISTS notify_pending boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS user_schedule_runs_notify_idx ON user_schedule_runs (id) WHERE notify_pending;
