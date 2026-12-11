-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Zamanlanmış görevler (kullanıcı isteği 2026-12-11):
--  - target_os: «çalışma anında çevrimiçi olan bütün cihazlar» hedefinde işletim sistemi aileleri (boş = hepsi).
--  - builtin: Ankamon'un kendi kurduğu varsayılan görev (grid'de farklı satır rengi). Göçlerin eklediği satırlarda
--    oluşturan yoktur; eklenti göçleri bu göçten sonra da çalışabildiğinden işaret ekleme tetikleyicisiyle konur.
--    Kullanıcı silinince created_by boşalır (UPDATE) — o satır varsayılan görev sayılmaz.
--  - secrets_enc: hazır komutun parola türündeki parametreleri, pgp_sym_encrypt (anahtar /data/ssh/cred.key, göç 072 ile
--    aynı); job_params ve job_request'te yerlerinde '***' durur. Worker görevi kuyruğa yazarken çözer.
--  - required_features: görevi çalıştırmak için gereken yetki atomları; worker oluşturanın yetkisi sürüyor mu bakar.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE user_schedules ADD COLUMN IF NOT EXISTS target_os text[] NOT NULL DEFAULT '{}';
ALTER TABLE user_schedules ADD COLUMN IF NOT EXISTS builtin boolean NOT NULL DEFAULT false;
ALTER TABLE user_schedules ADD COLUMN IF NOT EXISTS secrets_enc bytea;
ALTER TABLE user_schedules ADD COLUMN IF NOT EXISTS required_features text[] NOT NULL DEFAULT '{}';

UPDATE user_schedules SET builtin = true WHERE created_by IS NULL;

CREATE OR REPLACE FUNCTION user_schedules_mark_builtin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.builtin := NEW.created_by IS NULL;
    RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS user_schedules_builtin ON user_schedules;
CREATE TRIGGER user_schedules_builtin BEFORE INSERT ON user_schedules
    FOR EACH ROW EXECUTE FUNCTION user_schedules_mark_builtin();
