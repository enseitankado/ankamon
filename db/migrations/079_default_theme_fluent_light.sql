-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Varsayılan tema Fluent Açık (Windows 11; kullanıcı isteği 2026-12-03): yeni açılan hesaplar (ilk kurulumdaki ankamon dahil —
-- göçler hesap oluşturulmadan önce çalışır) bu temayla başlar. Var olan kullanıcıların seçtiği temaya dokunulmaz.
-- Arayüzde ve API'de aynı değer: frontend ankamon.theme.Registry.DEFAULT, backend Api\AuthApi::DEFAULT_THEME.
ALTER TABLE users ALTER COLUMN theme SET DEFAULT 'fluent-light';
