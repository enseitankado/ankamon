-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Ekran izleme onayı tek yerde ve kullanıcı başına (kullanıcı isteği 2026-12-22): onay yalnız Ayarlar ▸ Cihaz erişimi ▸ Ekran
-- izleme'den verilir, privacy_notice_dismissals'a «screen-monitoring» anahtarıyla yazılır (Api\PrivacyNoticeApi) ve ekran
-- bağlantısı kurulurken sunucuda aranır. Önceki iki onayın yerini alır: kurum onayı (settings.screen_kvkk_ack — bir kişinin
-- onayı herkese sayılıyordu) ve Ekranlar'a ilk geçişteki beyan («screens-declaration»).
--
-- Yalnız iki metni de kendisi onaylamış kullanıcının onayı taşınır; ötekilere Ayarlar'da yeniden sorulur. Eski beyan
-- satırları kayıt olarak kalır, artık onay sayılmaz.
INSERT INTO privacy_notice_dismissals (user_id, notice_key, dismissed_at)
SELECT u.id, 'screen-monitoring', to_timestamp((s.value->>'at')::bigint)
  FROM settings s
  JOIN users u ON u.username = s.value->>'by'
  JOIN privacy_notice_dismissals d ON d.user_id = u.id AND d.notice_key = 'screens-declaration'
 WHERE s.key = 'screen_kvkk_ack' AND s.value->>'accepted' = 'true' AND COALESCE((s.value->>'at')::bigint, 0) > 0
ON CONFLICT (user_id, notice_key) DO NOTHING;

DELETE FROM settings WHERE key = 'screen_kvkk_ack';
