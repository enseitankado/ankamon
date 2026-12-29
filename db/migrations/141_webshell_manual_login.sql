-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Yönetilemeyen (çevrim içi, «Yönetilebilir: Hayır») cihazda web terminali: kullanıcı adı ve parolayı kullanıcı yazar (kullanıcı isteği
-- 2026-12-29). manual_user dolu bilet «elle giriş» biletidir: kanca (docker/rootfs/webssh-hook.py) o adla ve yalnız kullanıcının
-- yazdığı parolayla bağlanır, Ankamon'un anahtarını ya da kayıtlı parolalarını hiç kullanmaz. Parola saklanmaz.
-- manual_new_identity: cihazın yönetim kimliği değişmişken kullanıcı bunu görüp yine de bağlanmayı seçti.
ALTER TABLE webshell_sessions ADD COLUMN IF NOT EXISTS manual_user text;
ALTER TABLE webshell_sessions ADD COLUMN IF NOT EXISTS manual_new_identity boolean NOT NULL DEFAULT false;
