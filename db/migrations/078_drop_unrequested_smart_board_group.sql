-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Göç 058'in kendiliğinden açtığı "Akıllı Tahtalar" grubu yeni kurulumlarda istenmeden çıkıyordu (kullanıcı isteği
-- 2026-12-03: kurulum kullanıcının istemediği grup açmasın). 058 artık grubu yalnız eski kurulumlardan geçişte (o anda akıllı
-- tahta kaydı varken) açar. Daha önce boş açılmış grup burada silinir: yalnız 058'in açtığı (created_by = 'göç 058') ve hiç
-- üyesi olmayan, hiçbir kullanıcıya yetki olarak verilmemiş grup — kullanıcının kurduğu, içine cihaz eklediği ya da
-- yetkilendirdiği gruba dokunulmaz.
DELETE FROM net_device_groups g
WHERE g.created_by = 'göç 058'
  AND NOT EXISTS (SELECT 1 FROM net_device_group_members m WHERE m.group_id = g.id)
  AND NOT EXISTS (SELECT 1 FROM user_asset_group_grants u WHERE u.group_id = g.id);
