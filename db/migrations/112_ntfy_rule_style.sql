-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Sağlık ▸ Bildirimler: kural başına mesaj biçimi (kullanıcı isteği 2026-12-14 — bkz. backend Api/NtfyApi.php, worker
-- tasks/ntfy_anomaly_text.py). 'simple': başlık + cihaz/konum + ne zaman/ölçüm + kısa öneri (varsayılan);
-- 'detailed': eski ayrıntılı metin (ne demek, bakılacak yer, kural adı...). Mevcut kurallar da varsayılanla basite geçer.
ALTER TABLE ntfy_rules ADD COLUMN IF NOT EXISTS style text NOT NULL DEFAULT 'simple' CHECK (style IN ('simple', 'detailed'));
