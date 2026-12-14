-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Disk sağlığı denetimi (kullanıcı isteği 2026-12-14): «Disklerin SMART verisini oku» hazır komutu (actions/info-smart; Linux +
-- Windows) günde bir kez bütün AÇIK cihazlarda çalışır; son çıktıyı worker/ankamon/anomaly/disk_health.py okur, sözel rapora
-- çevirir ve ciddi sorun (SMART başarısız, bekleyen/düzeltilemeyen sektör, ömrü biten SSD…) varsa «Disk arızası riski»
-- (disk_health_bad) anomalisi yazar: Sağlık ▸ Geçmiş, Genel bakış ve giriş ekranındaki anomali listesinde diğerleri gibi görünür.
-- Cihaz hedeflidir (all_online; kapalı cihaz o gün atlanır, ertesi gün yakalanır). İlk çalışma ertesi gün 07:00 (önbellek görevleri
-- 06:00-06:30'da; smartctl önbellekte olsun diye sonra); run_requested kapalı — SMART önbelleği henüz boş olabilir.
-- İSTENMİŞ varsayılandır; kullanıcı kapatabilir, saatini değiştirebilir ya da silebilir (göç bir kez çalışır, silinen geri gelmez).
INSERT INTO user_schedules (name, enabled, job_type, job_title, job_params, job_request, target_mode, device_ids, repeat,
                            run_at, interval_minutes, run_requested)
SELECT 'Disk sağlığı denetimi', true, 'action', 'Disklerin SMART verisini oku',
       '{"action": "info-smart", "values": {}}'::jsonb, '{"type": "action", "action": "info-smart", "values": {}}'::jsonb,
       'all_online', '{}', 'interval', (current_date + 1 + time '07:00')::timestamptz, 24 * 60, false
WHERE NOT EXISTS (SELECT 1 FROM user_schedules WHERE job_type = 'action' AND job_params->>'action' = 'info-smart');

-- Cihaz başına SON disk sağlığı okuması (worker anomaly/disk_health.py store/detect). Hazır komutun çıktısı job_targets'a yalnız
-- son 8000 karakterle yazıldığından analiz tam çıktıdan runner'da yapılıp burada tutulur. readable false yazılmaz (okunamayan okuma
-- önceki okumanın üzerine geçmez). bad: ciddi sorun var (anomali); summary/detail: sözel rapor ve diskler.
CREATE TABLE IF NOT EXISTS device_disk_health (
    device_id  integer PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
    checked_at timestamptz NOT NULL DEFAULT now(),
    readable   boolean NOT NULL DEFAULT true,
    bad        boolean NOT NULL DEFAULT false,
    summary    text NOT NULL DEFAULT '',
    detail     jsonb NOT NULL DEFAULT '{}'::jsonb
);
