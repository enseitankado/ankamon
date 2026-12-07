-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Yanlış «elektrik kesintisi» kayıtlarının temizliği (kullanıcı isteği 2026-12-07). Algılayıcı (worker anomaly/power_loss.py)
-- rsyslog hizmetinin yeniden başlatılmasını (eski süreç «exiting on signal 15», aynı saniyede yenisi «start») cihaz açılışı
-- sayıyordu; iki satır aynı saniyede gelince sıralama rastgele olduğundan bazıları «kapanış logu gelmedi» diye kayda dönüyordu.
-- Örnek: Arge 2 (etap-92b257) 06.12 09:04 — cihaz 04.12'den beri açıktı (aynı boot_id 07.12'ye kadar yoklandı), SMART 235 artmadı.
-- Algılayıcı düzeltildi; bu göç var olan kayıtlardan kesin yanlış olanları siler. Kesin yanlış = açılış anında
--   (a) cihaz yoklaması bu andan önce başlamış açılışı (aynı boot_id) bu andan sonra da görmüş (arada açılış yok), ya da
--   (b) aynı cihazın rsyslogd'u açılıştan en çok 10 sn önce «exiting on signal» yazmış (hizmet yeniden başlatıldı).
-- (Göç yazılırken: son 30 gündeki 24 «olası» kaydın 6'sı — Arge 2'de 4, A Blok - 9G'de 1, A-1-MATBAA BİL.LAB'da 1; hepsinde iki
-- ölçüt de tutuyordu. SMART teyitli kayıtlarda hiçbiri tutmuyordu.)
DELETE FROM anomalies a
 WHERE a.kind IN ('power_loss', 'power_loss_possible') AND a.device_id IS NOT NULL AND a.ended_at IS NOT NULL
   AND (
        EXISTS (SELECT 1 FROM device_power_probes p
                 WHERE p.device_id = a.device_id
                   AND p.booted_at < a.ended_at - interval '3 minutes'
                   AND p.probed_at > a.ended_at + interval '3 minutes')
     OR EXISTS (SELECT 1 FROM logs l
                 WHERE l.host IN (a.host, (SELECT d.hostname FROM devices d WHERE d.id = a.device_id))
                   AND l.program = 'rsyslogd' AND l.message LIKE '%exiting on signal%'
                   AND l.received_at BETWEEN a.ended_at - interval '10 minutes' AND a.ended_at + interval '10 minutes'
                   AND l.device_time BETWEEN a.ended_at - interval '10 seconds' AND a.ended_at)
   );
