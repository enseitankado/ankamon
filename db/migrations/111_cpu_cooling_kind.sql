-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- «İşlemci sıcaklığı yüksek» (cpu_temp_high: sıcaklık varlık grubunun ortalamasının %25 üzerinde) kaldırıldı; yerine
-- «İşlemci soğutması yetersiz» (cpu_cooling_weak: yük altındaki ısınma aynı işlemci modelinden / kendi geçmişinden
-- belirgin fazla ya da ısıl kısma — worker anomaly/cpu_cooling.py) geldi (kullanıcı isteği 2026-12-14).

-- Eski kural yükü bilmiyordu: kayıtlarının çoğu ağır iş yapan sağlam makinelerdi. Yeni türe taşınmaz, silinir.
DELETE FROM anomalies WHERE kind = 'cpu_temp_high';
DELETE FROM task_cursors WHERE name = 'anomaly.cpu_temp_high';

-- Eski türü seçmiş bildirim kuralları yenisini alsın.
UPDATE ntfy_rules SET kinds = array_replace(kinds, 'cpu_temp_high', 'cpu_cooling_weak')
 WHERE 'cpu_temp_high' = ANY(kinds);

-- Yöneticinin tür ayarından düzey ve tarama taşınır; sıklık taşınmaz (eski kural 60 sn'de, yenisi saatte bir hesaplar).
UPDATE settings
   SET value = (value - 'cpu_temp_high')
               || CASE WHEN (value->'cpu_temp_high') - 'every_s' = '{}'::jsonb THEN '{}'::jsonb
                       ELSE jsonb_build_object('cpu_cooling_weak', (value->'cpu_temp_high') - 'every_s') END
 WHERE key = 'anomaly_kind_overrides' AND jsonb_typeof(value) = 'object' AND value ? 'cpu_temp_high'
   AND jsonb_typeof(value->'cpu_temp_high') = 'object';
