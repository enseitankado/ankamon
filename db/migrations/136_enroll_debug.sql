-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Debug'lı katılım kodu (kullanıcı isteği 2026-12-25; «Ankamon istemcisi ekle» penceresindeki «Debug» kutusu). true: yükleme
-- betiği her adımı, durumu ve bulguyu ekrana yazar. false (varsayılan): tek ilerleme satırı ve sonuç; ayrıntı yalnız kayıt
-- dosyasındadır (Linux) ya da yazılmaz (Windows). Betiğin içine gömülür (EnrollApi::scriptBody), komutun özetine girer.
ALTER TABLE device_enroll_tokens ADD COLUMN IF NOT EXISTS debug boolean NOT NULL DEFAULT false;
