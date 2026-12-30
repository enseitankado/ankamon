-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- «Uzaktan açmayı (WoL) açık tut» sistem görevi (kullanıcı isteği 2026-12-30): çevrim içi olan YÖNETİLEBİLİR cihazlarda ağdan
-- uyandırmayı önce BIOS'ta, sonra işletim sisteminde açar (adımlar sırayla; desteklemeyen cihazda o adım atlanır). Varsayılan ETKİN;
-- anahtarı Ayarlar ▸ Cihaz erişimi ▸ «Uzaktan açma (WoL)» aynı satırın enabled sütunudur (Core\WolUpkeep) — ayrı bir ayar kaydı yoktur.
-- Rutin: 4 saatte bir, bugünün 00:30'undan sayılır (00:30, 04:30, 08:30, 12:30, 16:30, 20:30); BIOS'tan kapatılmış ya da işletim
-- sisteminde bozulmuş ayar böylece geri gelir. Yeni eklenen cihaz sırayı beklemez (worker tasks/wol_upkeep.py, ≤10 sn).
-- created_by boş → Ankamon'un varsayılan görevi: silinmez, yalnız ankamon hesabı düzenler (göç 102).
INSERT INTO user_schedules (name, enabled, job_type, job_title, job_params, job_request, target_mode, device_ids, repeat,
                            run_at, interval_minutes, run_requested)
SELECT 'Uzaktan açmayı (WoL) açık tut', true, 'wol_upkeep', 'Uzaktan açmayı (WoL) açık tut',
       '{}'::jsonb, '{"type": "wol_upkeep"}'::jsonb,
       'all_online', '{}', 'interval', (current_date + time '00:30')::timestamptz, 4 * 60, false
WHERE NOT EXISTS (SELECT 1 FROM user_schedules WHERE job_type = 'wol_upkeep');

-- Görevin kuyruğa yazıldığı cihazlar. Satırı olmayan ya da queued_at'ten sonra yeniden onaylanmış (imajı yenilenip yeniden eklenmiş)
-- cihaz «yeni» sayılır ve beklemeden işlenir. Cihaz kaydı silinince satır da gider: yeniden eklenen cihaz yine yenidir.
CREATE TABLE IF NOT EXISTS device_wol_upkeep (
    device_id integer PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
    queued_at timestamptz NOT NULL DEFAULT now(),
    job_id    bigint
);
