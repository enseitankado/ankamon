-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Hatalı parola sonrası artan bekleme (kullanıcı isteği 2026-12-07): giriş ekranında ve kilit ekranında yanlış parola girilince
-- ilk 3 denemeden sonra her yeni hatada bekleme süresi iki katına çıkar (5 sn, 10 sn, 20 sn … en çok 30 dk). Bekleme sunucuda
-- tutulur (Core\PasswordRetryBackoff); arayüz kalan süreyi geri sayar. Anahtar:
--   user:<kullanıcı adı>|<ip>  — giriş, kilit açma ve giriş ekranındaki «İstemci ekle» parolası ortak sayar; başka adresten gelen
--                                 deneme bu sayacı büyütmez (bir saldırgan gerçek kullanıcıyı uzun süre dışarıda bırakamaz)
--   ip:<ip>                    — aynı adresten farklı kullanıcı adlarıyla deneme (parola püskürtme); ilk 10 hata serbest
-- Başarılı girişte kullanıcı anahtarı silinir; 1 saat hata gelmeyen anahtar sıfırdan sayar (eski satırlar yazarken temizlenir).
CREATE TABLE IF NOT EXISTS auth_password_backoff (
    key             text PRIMARY KEY CHECK (length(key) <= 300),
    failures        int NOT NULL DEFAULT 0,
    last_failure_at timestamptz NOT NULL DEFAULT now(),
    blocked_until   timestamptz
);
CREATE INDEX IF NOT EXISTS auth_password_backoff_last ON auth_password_backoff (last_failure_at);

-- Kilitli oturum kısıtlı kullanıcınınsa istek ankamon_scoped rolüyle çalışır; ankamon_scope_sync() (post.sql) her açılışta bütün
-- tablolara yetki verir, ilk açılışı beklemesin.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ankamon_scoped') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON auth_password_backoff TO ankamon_scoped;
    END IF;
END $$;
