-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Kullanıcı ekleyebilir yetkisi (users.create — kullanıcı isteği 2026-12-07): yönetici olmayan bir kullanıcı Sistem ▸ Kullanıcılar ▸
-- Hesaplar'dan yeni Ankamon kullanıcısı ekleyebilir; yalnız kendi eklediği hesapları görür (Api\UsersApi::index). Hesabı kimin
-- eklediği burada tutulur (kullanıcı adı; ankamon'un eklediklerinde 'ankamon', bu göçten önceki hesaplarda boş).
ALTER TABLE users ADD COLUMN IF NOT EXISTS created_by text NOT NULL DEFAULT '';
