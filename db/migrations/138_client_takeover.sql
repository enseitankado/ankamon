-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- İstemci devralma (kullanıcı kararı 2026-12-27): bir istemciyi tek Ankamon yönetir. Katılım komutu, daha önce başka bir Ankamon'un
-- yönettiği bilgisayarda çalışınca yönetim yeni Ankamon'a geçer: yeni Ankamon kendi anahtarıyla girebildiğini gördükten sonra öncekinin
-- izlerini siler (worker executor/client_takeover.py). Ankamon'un kendiliğinden çalıştırdığı kurulum başkasının istemcisini devralmaz.
--   device_enroll_tokens.takeover  — bu komut devralabilir mi (elle üretilen komut: evet; otomatik ve zamanlanmış kurulum: hayır)
--   device_ssh_trust.takeover_due  — önceki Ankamon'un izleri silinecek (tamamlanınca false)
--   device_ssh_trust.takeover_from — önceki Ankamon'ların anahtar adları («ankamon:<ad>:<kimlik>» ya da eski sürümde «ankamon»)
ALTER TABLE device_enroll_tokens ADD COLUMN IF NOT EXISTS takeover boolean NOT NULL DEFAULT true;
ALTER TABLE device_ssh_trust ADD COLUMN IF NOT EXISTS takeover_due boolean NOT NULL DEFAULT false;
ALTER TABLE device_ssh_trust ADD COLUMN IF NOT EXISTS takeover_from text NOT NULL DEFAULT '';
ALTER TABLE device_ssh_trust ADD COLUMN IF NOT EXISTS takeover_tried_at timestamptz;
ALTER TABLE device_ssh_trust ADD COLUMN IF NOT EXISTS taken_over_at timestamptz;
