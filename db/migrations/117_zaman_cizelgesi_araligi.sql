-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Zaman çizelgesi yalnız görünen tarih aralığıyla kesişen oturumları yükler (ended_at >= … OR ended_at IS NULL).
CREATE INDEX IF NOT EXISTS device_sessions_ended_idx ON device_sessions (ended_at);
CREATE INDEX IF NOT EXISTS webshell_sessions_ended_idx ON webshell_sessions (ended_at);
