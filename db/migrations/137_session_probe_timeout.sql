-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Yavaş yanıt veren cihaz (kullanıcı isteği 2026-12-26): zayıf işlemcili bir Windows dizüstünde oturum yoklaması süresinde bitmiyor,
-- arayüz «anahtarı kabul etmiyor» diyordu.
--   session_probe_timeout — son yoklamada cihaz bağlantıyı kabul etti ama süresinde yanıt vermedi (worker executor/session_probe.py
--                           store_failure yazar, başarılı yoklama kaldırır)
--   netifs_at             — devices.netifs'in okunma anı: Windows'ta ağ kartı, USB, mikrofon ve kamera oturumdan daha seyrek okunur,
--                           session_checked_at artık onların tazeliğini göstermez
ALTER TABLE devices ADD COLUMN IF NOT EXISTS session_probe_timeout boolean NOT NULL DEFAULT false;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS netifs_at timestamptz;
UPDATE devices SET netifs_at = session_checked_at WHERE netifs IS NOT NULL AND netifs_at IS NULL;
