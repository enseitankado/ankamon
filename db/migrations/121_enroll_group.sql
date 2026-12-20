-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Katılım komutunun hedef varlık grubu (kullanıcı isteği 2026-12-20): grup sayfasından ya da erişimi gruplarla sınırlı
-- kullanıcının ürettiği komutla eklenen istemci bu gruba konur (Api\SshTrustApi::approveRequest). Grup silinirse komut grupsuz
-- kalır; gruplarla sınırlı kullanıcının komutu o zaman çalışmaz (Api\EnrollApi::creator).
ALTER TABLE device_enroll_tokens ADD COLUMN IF NOT EXISTS group_id integer REFERENCES net_device_groups(id) ON DELETE SET NULL;
