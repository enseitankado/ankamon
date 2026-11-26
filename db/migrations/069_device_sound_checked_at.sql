-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Ses durumu artık sürekli yoklanmıyor (kullanıcı isteği 2026-11-26): ses düzeyi/sessiz yalnız Yönet ▸ Ses kontrolü işleminden
-- sonra ve "Ses durumunu oku" ile okunur (worker executor/soundstate.py read/store). Okunma anı arayüzde "x önce okundu".
ALTER TABLE devices ADD COLUMN IF NOT EXISTS sound_checked_at timestamptz;
