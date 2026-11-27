-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Elektrik kesintisi iki türe ayrıldı (kullanıcı isteği 2026-11-27: teyitli fişten çekmeler için bildirim kuralı; worker
-- anomaly/power_loss.py): «power_loss» = SMART ani güç kaybı sayacıyla teyitli, «power_loss_possible» = SMART teyidi
-- olmayan ani kapanma (olası). Bildirim kuralları türe göre süzer; ayrım kayıt ayrıntısında (detail.confirm) kalsaydı
-- teyitli olanlar ayrıca seçilemezdi.

-- Mevcut olası kayıtlar yeni türe.
UPDATE anomalies SET kind = 'power_loss_possible'
 WHERE kind = 'power_loss' AND COALESCE(detail->>'confirm', 'log') <> 'smart';

-- power_loss'u seçmiş bildirim kuralları eskisi gibi olası kayıtları da almaya devam etsin.
UPDATE ntfy_rules SET kinds = array_append(kinds, 'power_loss_possible')
 WHERE 'power_loss' = ANY(kinds) AND NOT ('power_loss_possible' = ANY(kinds));

-- Yeni türün imleci power_loss'unkinden başlar (ilk çalışmada geçmişi baştan taramasın).
INSERT INTO task_cursors (name, value, updated_at)
SELECT 'anomaly.power_loss_possible', value, now() FROM task_cursors WHERE name = 'anomaly.power_loss'
ON CONFLICT (name) DO NOTHING;
