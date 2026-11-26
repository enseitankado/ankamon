-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Oturumun neden sonlandırıldığı (kullanıcı isteği 2026-11-26): yönetici bir kullanıcının parolasını değiştirince, hesabı devre
-- dışı bırakınca ya da silince o kullanıcının açık oturumları hemen kapatılır (sessions satırı silinir — trigger
-- login_sessions'a end_reason 'revoked' yazar). end_detail ayrıntıyı tutar: "<neden>|<yönetici>" (neden: password | disabled |
-- deleted); karşı uçtaki tarayıcının sonraki isteği 401 alırken bu ayrıntıyla bilgilendirilir (bkz. Auth::revokedNotice).
ALTER TABLE login_sessions ADD COLUMN IF NOT EXISTS end_detail text;
