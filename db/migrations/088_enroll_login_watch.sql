-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Giriş ekranı ▸ İstemci ekle penceresinin canlı izlemesi (kullanıcı isteği 2026-12-07): komutu üreten tarayıcıya yalnız bir kez
-- 128 bit rastgele «izleme» değeri verilir (komut metninde ve token'ın secret'ında yoktur); burada yalnız SHA-256 özeti tutulur.
-- Pencere POST /api/enroll/login/watch {code, watch} ile katılımın durumunu sorar; bilgisayar başarıyla eklenince komut iptal
-- edilir (revoked) ve pencere «<istemci> başarıyla eklendi» görünümüne geçer (Api\EnrollApi::loginWatch).
ALTER TABLE device_enroll_tokens ADD COLUMN IF NOT EXISTS watch_hash text;
