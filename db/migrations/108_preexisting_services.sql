-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Katılımdan ÖNCE cihazda zaten var olan ve Ankamon'un kurmadığı bileşenler (kullanıcı isteği 2026-12-13): katılım betiği bildirir
-- (POST /k/<kod>/done "onceden"), onayda devices'a kopyalanır. İstemci kaldırılırken bu maddeler (devices'ın değerleri:
-- 'service' = yönetim servisi, 'screen_program' = ekran paylaşım programı) onay penceresinde sunulmaz ve worker tarafından
-- çalıştırılmaz: kullanıcının kendi kurduğu servis Ankamon'la birlikte yok edilmesin. Boş = bilinmiyor ya da yoktu.
ALTER TABLE devices ADD COLUMN IF NOT EXISTS preexisting text[] NOT NULL DEFAULT '{}';
ALTER TABLE device_enroll_requests ADD COLUMN IF NOT EXISTS preexisting text[] NOT NULL DEFAULT '{}';
