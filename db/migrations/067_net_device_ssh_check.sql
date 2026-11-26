-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Varlık ilk görüldüğünde yönetilebilir mi (kullanıcı isteği 2026-11-26): cihaz kaydı olmayan çevrim içi varlığa worker
-- (tasks/asset_ssh_check) bir kez SSH portunu ve Ayarlar ▸ SSH erişimi bilgileriyle root girişini dener; giriş başarılıysa
-- cihaz kaydı açılır (Yönetilebilir: Evet). Sonuç burada tutulur, aynı varlık günde birden çok denenmez.
--   ssh_checked_at: son deneme zamanı; ssh_check: 'closed' (22 kapalı) | 'denied' (giriş reddedildi/zaman aşımı) | 'ok'.
ALTER TABLE net_devices ADD COLUMN IF NOT EXISTS ssh_checked_at timestamptz;
ALTER TABLE net_devices ADD COLUMN IF NOT EXISTS ssh_check text;
