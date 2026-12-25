-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Katılım kodunun kullanım sayacı (kullanıcı isteği 2026-12-25): «Ankamon istemcisi ekle» penceresinde n istemci için üretilen
-- kodla her istemci eklendiğinde kalan sayı bildirilir; son istemci de eklenince kod biter, hiçbir oturumda listelenmez ve bir
-- daha kullanılamaz (yeni istemci için yeni kod üretilir).
--   joined_count — bu kodla ONAYLANAN (eklenen) istemci sayısı (göç 062'den kalan, kullanılmayan jsonb «joined» sütunundan ayrı)
--   finished_at  — joined_count, max_uses'a ulaştığı an; kod o an iptal edilir (revoked)
-- Sayı isteklerden (device_enroll_requests) her seferinde hesaplanmaz: istemci sonradan kaldırılınca isteği silinir (worker
-- executor/client_unenroll.py) ve bitmiş kod listeye geri dönerdi.
ALTER TABLE device_enroll_tokens ADD COLUMN IF NOT EXISTS joined_count integer NOT NULL DEFAULT 0;
ALTER TABLE device_enroll_tokens ADD COLUMN IF NOT EXISTS finished_at timestamptz;

-- Tetikleyici: onayın iki yolu var (SshTrustApi::approveRequest ve göç 131'in kapsamlı onayı), ikisi de aynı satırı günceller.
-- Ankamon'un kendi ürettiği tek kullanımlık kod (auto_client, göç 123) sayılmaz: onu üreten görev kendisi iptal eder.
CREATE OR REPLACE FUNCTION enroll_token_joined() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
    -- Aynı bilgisayarın aynı kodla ikinci isteği (yarıda kalan katılım yinelendi; onayda eskisi de kapanır) yeni istemci değildir.
    IF EXISTS (SELECT 1 FROM device_enroll_requests r
                WHERE r.code = NEW.code AND r.status = 'approved' AND r.id <> NEW.id AND r.macs && NEW.macs) THEN
        RETURN NULL;
    END IF;
    UPDATE device_enroll_tokens
       SET joined_count = joined_count + 1,
           finished_at = CASE WHEN joined_count + 1 >= max_uses THEN COALESCE(finished_at, now()) ELSE finished_at END,
           revoked = revoked OR joined_count + 1 >= max_uses
     WHERE code = NEW.code AND NOT auto_client;
    RETURN NULL;
END
$fn$;

DROP TRIGGER IF EXISTS enroll_token_joined_upd ON device_enroll_requests;
CREATE TRIGGER enroll_token_joined_upd AFTER UPDATE OF status ON device_enroll_requests
    FOR EACH ROW WHEN (NEW.code IS NOT NULL AND NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved')
    EXECUTE FUNCTION enroll_token_joined();
DROP TRIGGER IF EXISTS enroll_token_joined_ins ON device_enroll_requests;
CREATE TRIGGER enroll_token_joined_ins AFTER INSERT ON device_enroll_requests
    FOR EACH ROW WHEN (NEW.code IS NOT NULL AND NEW.status = 'approved') EXECUTE FUNCTION enroll_token_joined();

-- Güncelleme anında açık olan kodlar: o ana dek eklenenler sayılır, dolmuş olanlar biter.
UPDATE device_enroll_tokens t SET joined_count = r.n
  FROM (SELECT code, count(*) AS n FROM device_enroll_requests WHERE status = 'approved' AND code IS NOT NULL GROUP BY code) r
 WHERE r.code = t.code AND t.joined_count = 0 AND NOT t.auto_client;
UPDATE device_enroll_tokens SET finished_at = now(), revoked = true
 WHERE finished_at IS NULL AND joined_count >= max_uses AND NOT auto_client AND NOT revoked AND expires_at > now();
