-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Cihazda grafik oturum (X sunucusu) yok — masaüstüsüz sunucu / Lite imaj (kullanıcı isteği 2026-12-13). Oturum yoklaması
-- (worker executor/session_probe.py) yazar; true iken Kullanıcı/oturum menüsünde grafik oturum işlevleri devre dışıdır ve
-- Oturum sütunu «Grafik oturum mevcut değil» gösterir. NULL = bilinmiyor (yoklanmadı ya da Linux dışı).
ALTER TABLE devices ADD COLUMN IF NOT EXISTS no_graphics boolean;
