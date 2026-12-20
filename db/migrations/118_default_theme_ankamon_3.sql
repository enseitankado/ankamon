-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Varsayılan tema Ankamon 3 (kullanıcı isteği 2026-12-20; önceki: göç 079, Fluent Açık): yeni açılan hesaplar (ilk kurulumdaki
-- ankamon dahil — göçler hesap oluşturulmadan önce çalışır) bu temayla başlar. Var olan kullanıcıların temasına dokunulmaz.
-- Arayüzde ve API'de aynı değer: frontend ankamon.theme.Registry.DEFAULT, backend Api\AuthApi::DEFAULT_THEME.
ALTER TABLE users ALTER COLUMN theme SET DEFAULT 'ankamon-3';
