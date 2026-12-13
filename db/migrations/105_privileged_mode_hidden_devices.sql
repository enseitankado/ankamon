-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Ayrıcalıklı kip ("godmode") — oturuma bağlı yükseltme + "gizli yönetilen" cihazlar.
-- Amaç: ayrıcalıklı kipte eklenen istemcilerin YÖNETİLEBİLİRLİĞİ ve ona bağlı işlevleri, ayrıcalıklı olmayan
-- oturumlardan (ankamon ve yöneticiler dahil) gizlenir — cihaz grid'de sıradan, "yönetilemez" görünür.
-- Mantık ve uygulama: Core\PrivilegedMode, Api\PrivilegedApi; gizleme sunucu tarafında yapılır (arayüze güvenilmez).

-- Oturumun ayrıcalıklı olduğu ana kadar (sudo gibi süreli). NULL = ayrıcalıklı değil. Auth::user okur, Api\PrivilegedApi yazar.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS privileged_until timestamptz;

-- Ayrıcalıklı kibi açan sır (kuruluma özel, tek satır). Yalnız password_hash saklanır ve YALNIZ sunucuda doğrulanır;
-- hiçbir uç bu karmayı dışarı vermez. Kullanıcının girdiği değer Api\PrivilegedApi::unlock ile karşılaştırılır.
CREATE TABLE IF NOT EXISTS privileged_secret (
    id          boolean PRIMARY KEY DEFAULT true CHECK (id),
    secret_hash text NOT NULL,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    updated_by  integer REFERENCES users(id) ON DELETE SET NULL
);

-- Yönetilebilirliği ayrıcalıklı olmayan kullanıcılardan gizlenen cihazların MAC'leri (kablolu ve/veya kablosuz; küçük harf).
-- Katılım komutu ayrıcalıklı kipte üretildiyse (device_enroll_tokens.hidden) cihaz onaylanınca MAC(ler)i buraya yazılır
-- (Api\SshTrustApi::approveRequest). Ortak anahtar MAC'tir: varlık grid'i de cihaz grid'i de MAC ile eşler.
CREATE TABLE IF NOT EXISTS hidden_devices (
    mac        text PRIMARY KEY,
    created_by integer REFERENCES users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Katılım komutu ayrıcalıklı kipte mi üretildi (öyleyse betikle gelip eklenen cihaz "gizli yönetilen" olur).
ALTER TABLE device_enroll_tokens ADD COLUMN IF NOT EXISTS hidden boolean NOT NULL DEFAULT false;

-- Kısıtlı (asset_scope=groups) kullanıcıların grid okumaları bu iki tabloyu da okuyabilmeli (ankamon_scoped rolü;
-- göç 063'teki toplu GRANT bu tablolar sonradan eklendiği için kapsamıyor). Cihaza bağlı veri olmadığından RLS gerekmez;
-- karma/MAC listesi arayüze hiç dönmez, yalnız sunucuda süzme için okunur.
DO $$ BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'ankamon_scoped') THEN
        EXECUTE 'GRANT SELECT ON hidden_devices, privileged_secret TO ankamon_scoped';
    END IF;
END $$;
