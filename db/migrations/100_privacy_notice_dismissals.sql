-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Kullanıcı başına «bir daha gösterme» kayıtları — kişisel verilerin korunması (KVKK) ve yetki uyarıları (kullanıcı isteği
-- 2026-12-10). İlk uyarı «screens»: grup sayfasının Ekranlar görünümü her açıldığında gösterilir (ui.devices.EkranlarKvkkUyarisi);
-- kullanıcı «Bir daha gösterme»yi işaretleyip kapatınca satır yazılır ve yalnız o kullanıcıya bir daha gösterilmez.
--
-- Neden ayrı tablo (users.ui_prefs değil): ui_prefs arayüz tercihidir, istemci her anahtarı PUT /api/auth/prefs ile yazıp
-- silebilir ve toptan geri yazılabilir (sınama/sıfırlama) — uyarının okunduğuna dair kayıt bunlarla kaybolmamalı; dismissed_at
-- uyarının kullanıcıya gösterilip kabul edildiği anın kaydıdır. Yalnız PrivacyNoticeApi yazar (kullanıcı yalnız kendi satırını),
-- hesap silinince satırlar da gider.
CREATE TABLE IF NOT EXISTS privacy_notice_dismissals (
    user_id      int  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    notice_key   text NOT NULL CHECK (notice_key ~ '^[a-z][a-z0-9_.-]{0,39}$'),
    dismissed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, notice_key)
);

-- Kısıtlı kullanıcının isteği ankamon_scoped rolüyle çalışır (AssetGroupScope::apply); ankamon_scope_sync() (post.sql) her açılışta
-- bütün tablolara yetki verir, ilk açılışı beklemesin. Tabloda cihaz sütunu yok, RLS gerekmez (satır sahibini uç süzer).
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ankamon_scoped') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON privacy_notice_dismissals TO ankamon_scoped;
    END IF;
END $$;
