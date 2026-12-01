-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Giriş ekranı ▸ "İstemci ekle" komutunun IP bağlaması (kullanıcı isteği 2026-12-01). Senaryo: komut üretildiği sırada
-- o bilgisayarda bir RAT/keylogger varsa, panoya kopyalanan komut çalınıp saldırgan tarafından BİZDEN ÖNCE (başka bir
-- makinede) çalıştırılabilir; otomatik onay nedeniyle Ankamon güvenilir olmayan bir istemciyi bünyesine katabilir.
-- Önlem: komutu üreten tarayıcının IP adresi (Ankamon'un gördüğü kaynak adres) token'a yazılır. EnrollApi::done yalnız
-- aynı adresten gelen bildirime OTOMATİK onay verir; farklı adresten gelirse istek "Onay bekliyor" kalır (yönetici
-- inceler). Adres betiğe de gömülür (__ANKAMON_BIND_IP__): betik önce kendi adresini denetler, böylece çalınan betik
-- yamalanmadan doğrudan kullanılamaz. Yöneticinin arayüzden ürettiği komutlar (EnrollApi::create) bind_ip taşımaz.
ALTER TABLE device_enroll_tokens ADD COLUMN IF NOT EXISTS bind_ip inet;

COMMENT ON COLUMN device_enroll_tokens.bind_ip IS
    'Giriş ekranı komutunu üreten tarayıcının IP adresi (varsa); done() otomatik onayı yalnız aynı adresten gelirse verir.';
