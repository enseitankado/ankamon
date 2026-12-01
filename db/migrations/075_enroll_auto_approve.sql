-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Giriş ekranı ▸ "İstemci ekle" ile üretilen katılım komutlarının otomatik güvenilir-istemci onayı (kullanıcı isteği
-- 2026-12-01). Sistem sahibinin (ankamon) parolasıyla üretilen bu komut tek kullanımlık ve kısa ömürlüdür; cihaz
-- komutu çalıştırıp Ankamon'un anahtarını kurduğunu bildirince (EnrollApi::done) yöneticiyi beklemeden satır içinde
-- onaylanır (SshTrustApi::approveRequest). Yöneticinin arayüzden ürettiği komutlar (EnrollApi::create) bu bayrağı
-- taşımaz: onlar her zaman elle onaylanır. Otomatik onay herhangi bir nedenle gerçekleşmezse cihaz "Onay bekliyor"
-- olarak kalır ve Varlıklar grid'inden elle onaylanabilir.
ALTER TABLE device_enroll_tokens ADD COLUMN IF NOT EXISTS auto_approve boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN device_enroll_tokens.auto_approve IS
    'true ise bu komutla katılan cihaz EnrollApi::done içinde satır içi otomatik onaylanır (giriş ekranı İstemci ekle).';
