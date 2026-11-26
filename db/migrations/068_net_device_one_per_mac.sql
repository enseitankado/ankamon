-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Varlıklar: bir MAC adresi = tek varlık (kullanıcı isteği 2026-11-26).
--
-- Eskiden tekillik (network_id, mac) idi: tahta kablosu Tahta Ağı'ndan İdari Ağ'a takılınca (ya da DHCP onu başka ağa
-- verince) tarama yeni ağda AYNI MAC için yeni bir varlık satırı açıyor, eski satır çevrim dışı kalıyordu — Varlıklar
-- grid'inde aynı MAC'li iki kayıt (ör. 00:09:df:9f:02:31). Artık tarama satırı yeni ağa taşır (worker netscan/store.py
-- apply_sweep); aynı anda iki ağda görünen cihaz (iki VLAN'a bacaklı yönlendirici, sunucunun kendisi) ilk ağında kalır.
--
-- Mevcut çift kayıtlar birleştirilir: elle girilmiş bilgisi (ad, not, konum, tür, model), grubu olan ve en son görülen
-- satır kalır; diğerinin boş olmayan elle girilmiş alanları ve grup üyelikleri kalana aktarılır, sonra silinir
-- (servis/paylaşım tarama sonuçları kendiliğinden yeniden toplanır).

WITH ranked AS (
    SELECT d.id, d.mac,
           row_number() OVER (PARTITION BY d.mac ORDER BY
               (d.label <> '' OR d.notes <> '' OR d.location <> '' OR d.device_type <> '' OR d.model <> '') DESC,
               EXISTS (SELECT 1 FROM net_device_group_members m WHERE m.device_id = d.id) DESC,
               d.online DESC, d.last_seen_at DESC NULLS LAST, d.id) AS rn
    FROM net_devices d
    WHERE d.mac IN (SELECT mac FROM net_devices GROUP BY mac HAVING count(*) > 1)
), pairs AS (
    SELECT k.id AS keep_id, l.id AS lose_id
    FROM ranked k JOIN ranked l ON l.mac = k.mac AND l.rn > 1
    WHERE k.rn = 1
), groups_moved AS (
    INSERT INTO net_device_group_members (group_id, device_id, added_at)
    SELECT m.group_id, p.keep_id, m.added_at FROM pairs p JOIN net_device_group_members m ON m.device_id = p.lose_id
    ON CONFLICT DO NOTHING
    RETURNING 1
), filled AS (
    UPDATE net_devices k SET
        label = CASE WHEN k.label = '' THEN COALESCE((SELECT l.label FROM pairs p JOIN net_devices l ON l.id = p.lose_id
                     WHERE p.keep_id = k.id AND l.label <> '' ORDER BY l.last_seen_at DESC NULLS LAST LIMIT 1), '') ELSE k.label END,
        notes = CASE WHEN k.notes = '' THEN COALESCE((SELECT l.notes FROM pairs p JOIN net_devices l ON l.id = p.lose_id
                     WHERE p.keep_id = k.id AND l.notes <> '' ORDER BY l.last_seen_at DESC NULLS LAST LIMIT 1), '') ELSE k.notes END,
        location = CASE WHEN k.location = '' THEN COALESCE((SELECT l.location FROM pairs p JOIN net_devices l ON l.id = p.lose_id
                     WHERE p.keep_id = k.id AND l.location <> '' ORDER BY l.last_seen_at DESC NULLS LAST LIMIT 1), '') ELSE k.location END,
        device_type = CASE WHEN k.device_type = '' THEN COALESCE((SELECT l.device_type FROM pairs p JOIN net_devices l ON l.id = p.lose_id
                     WHERE p.keep_id = k.id AND l.device_type <> '' ORDER BY l.last_seen_at DESC NULLS LAST LIMIT 1), '') ELSE k.device_type END,
        model = CASE WHEN k.model = '' THEN COALESCE((SELECT l.model FROM pairs p JOIN net_devices l ON l.id = p.lose_id
                     WHERE p.keep_id = k.id AND l.model <> '' ORDER BY l.last_seen_at DESC NULLS LAST LIMIT 1), '') ELSE k.model END,
        hostname = CASE WHEN k.hostname = '' THEN COALESCE((SELECT l.hostname FROM pairs p JOIN net_devices l ON l.id = p.lose_id
                     WHERE p.keep_id = k.id AND l.hostname <> '' ORDER BY l.last_seen_at DESC NULLS LAST LIMIT 1), '') ELSE k.hostname END,
        first_seen_at = LEAST(k.first_seen_at, (SELECT min(l.first_seen_at) FROM pairs p JOIN net_devices l ON l.id = p.lose_id
                     WHERE p.keep_id = k.id))
    WHERE k.id IN (SELECT keep_id FROM pairs)
    RETURNING 1
)
DELETE FROM net_devices WHERE id IN (SELECT lose_id FROM pairs)
  AND (SELECT count(*) FROM groups_moved) >= 0 AND (SELECT count(*) FROM filled) >= 0;

ALTER TABLE net_devices DROP CONSTRAINT IF EXISTS net_devices_network_id_mac_key;
DROP INDEX IF EXISTS net_devices_mac_idx;
CREATE UNIQUE INDEX IF NOT EXISTS net_devices_mac_key ON net_devices (mac);
