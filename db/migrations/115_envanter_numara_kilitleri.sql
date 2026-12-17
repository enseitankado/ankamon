-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Envanter numara kilitleri (kullanıcı isteği 2026-12-17): «Demirbaş no değiştirme kilitli» ve «Tesis envanter no değiştirme
-- kilitli» tesisin tamamı için tek kayıttır (önceden Mimari'de bina başına ayardı). Mimari ▸ Dosya şeridinden açılıp kapanır.
-- Kilitliyken dolu numara hiçbir yoldan (çekirdek, eklenti, elle düzenleme) değişmez ve boşaltılmaz; numarası olmayan kayda
-- ilk numara yazılabilir (yeni katılan cihaz, kimlik birleştirme, MAC ile eşleme). Zorlama veritabanı tetikleyicisindedir:
-- hangi kod yazarsa yazsın ret aynı yerden gelir. SQLSTATE 'AK423' → API 423 (Core\EnvanterNumaraKilidi).
CREATE TABLE IF NOT EXISTS envanter_numara_kilitleri (
    kilit      text PRIMARY KEY CHECK (kilit IN ('demirbas_no', 'tesis_envanter_no')),
    kilitli    boolean NOT NULL DEFAULT false,
    degistiren text NOT NULL DEFAULT '',   -- kilitleyen / kilidi açan kullanıcı; eski bina ayarından devralındıysa boş
    degisti    timestamptz                 -- hiç kilitlenmediyse NULL
);
INSERT INTO envanter_numara_kilitleri (kilit) VALUES ('demirbas_no'), ('tesis_envanter_no') ON CONFLICT DO NOTHING;

-- Değer il.ilçe.tesis.bina.kat.salon kodu mu (ör. 55.11.165.02.K1.11)? Konum alanına serbest metin de yazılır («Lab-A 1.
-- Bilgisayar»); o metin numara değildir, kilide girmez. Öneksiz bina.kat.salon (02.K1.11) da koddur.
CREATE OR REPLACE FUNCTION tesis_envanter_no_bicimi(deger text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
    SELECT COALESCE(deger, '') ~* '^([0-9]+\.[0-9]+\.[0-9]+\.)?[0-9]+\.[KB]?[0-9]+\.[0-9]+[A-Z]?$'
$$;

-- Kilit yürürlükte mi. Mimari eklentisi kapatılmışsa kilit sayılmaz: kilidi açacak düğme ondadır, numaralar kilitli kalmasın.
CREATE OR REPLACE FUNCTION envanter_numarasi_kilitli(hangi text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM envanter_numara_kilitleri WHERE kilit = hangi AND kilitli)
       AND NOT EXISTS (SELECT 1 FROM settings WHERE key = 'ext.mimari.enabled' AND value = 'false'::jsonb)
$$;

-- Ret: kullanıcıya gösterilecek ileti (kim, ne zaman kilitledi, nereden açılır).
CREATE OR REPLACE FUNCTION envanter_numara_kilidi_ret(hangi text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    k envanter_numara_kilitleri%ROWTYPE;
BEGIN
    SELECT * INTO k FROM envanter_numara_kilitleri WHERE kilit = hangi;
    RAISE EXCEPTION '% kilitli%: var olan numara değiştirilemez ve silinemez. Kilit Mimari ▸ Dosya şeridinden açılır.',
        CASE hangi WHEN 'demirbas_no' THEN 'Demirbaş numaraları' ELSE 'Tesis envanter numaraları' END,
        CASE WHEN k.degisti IS NULL THEN ''
             ELSE ' (' || to_char(k.degisti, 'DD.MM.YYYY HH24:MI') || CASE WHEN k.degistiren <> '' THEN ', ' || k.degistiren ELSE '' END || ')' END
        USING ERRCODE = 'AK423', DETAIL = hangi;
END $$;

-- Cihazın ve ağ varlığının konumu (göç 054: ikisi eştir): tesis envanter no yazılıysa kilitliyken değişmez.
CREATE OR REPLACE FUNCTION konum_tesis_envanter_kilidi() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF envanter_numarasi_kilitli('tesis_envanter_no') THEN
        PERFORM envanter_numara_kilidi_ret('tesis_envanter_no');
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS konum_tesis_envanter_kilidi ON devices;
CREATE TRIGGER konum_tesis_envanter_kilidi BEFORE UPDATE OF location ON devices
    FOR EACH ROW WHEN (OLD.location IS DISTINCT FROM NEW.location AND tesis_envanter_no_bicimi(OLD.location))
    EXECUTE FUNCTION konum_tesis_envanter_kilidi();
DROP TRIGGER IF EXISTS konum_tesis_envanter_kilidi ON net_devices;
CREATE TRIGGER konum_tesis_envanter_kilidi BEFORE UPDATE OF location ON net_devices
    FOR EACH ROW WHEN (OLD.location IS DISTINCT FROM NEW.location AND tesis_envanter_no_bicimi(OLD.location))
    EXECUTE FUNCTION konum_tesis_envanter_kilidi();
