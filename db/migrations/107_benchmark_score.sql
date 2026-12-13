-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Başarım skoru (kullanıcı isteği 2026-12-13): hazır komut «Başarım skorunu ölç» cihazda 7-Zip Benchmark'ı (3 tur, bütün
-- çekirdek/iş parçacığı) çalıştırır; sıkıştırma ve açma ortalamalarının geometrik ortalaması MIPS cinsinden skordur.
-- perf_score: skor (MIPS); perf_at: ölçüm anı; perf_detail: {compress, decompress, threads, ram_mb, cpu, version, passes}.
-- NULL = hiç ölçülmedi. Varlıklar ve grup grid'lerindeki başta gizli «Başarım» sütunu ile Cihaz ayrıntıları ▸ Genel ▸
-- Bilgiler'deki «Başarım skoru» satırı bunu gösterir.
ALTER TABLE devices ADD COLUMN IF NOT EXISTS perf_score integer;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS perf_at timestamptz;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS perf_detail jsonb;

-- 7-Zip önbelleğini (Linux/Windows ikilileri; /data/sevenzip-cache, nginx /ankamon-7zip/) ayda bir güncelleyen zamanlanmış görev.
-- Harici araç güncellemesidir: yalnız sistem sahibi ankamon görür ve değiştirir (backend Core\ExternalToolUpdates). Cihazsızdır
-- (target_mode none). İlk düzenli çalışma ertesi gece 06:00 (04:00–05:30 arası öteki önbellek görevleriyle çakışmasın), sonra
-- 30 günde bir; run_requested: önbellek yeni kurulumda boştur — görev bir kez hemen de çalışır. İSTENMİŞ varsayılandır; kullanıcı
-- kapatabilir, saatini değiştirebilir ya da silebilir (göç bir kez çalışır, silinen geri gelmez).
INSERT INTO user_schedules (name, enabled, job_type, job_title, job_params, job_request, target_mode, device_ids, repeat,
                            run_at, interval_minutes, run_requested)
SELECT '7-Zip önbelleğini güncelle', true, 'sevenzip_cache_update', '7-Zip önbelleğini güncelle',
       '{}'::jsonb, '{"type": "sevenzip_cache_update"}'::jsonb, 'none', '{}', 'interval',
       (current_date + 1 + time '06:00')::timestamptz, 30 * 24 * 60, true
WHERE NOT EXISTS (SELECT 1 FROM user_schedules WHERE job_type = 'sevenzip_cache_update');
