-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Yedek planında saklama artık her türde gündür (Sistem ▸ Yedekler ▸ Ayarlar; kullanıcı isteği 2026-12-30, docker/backup/policy.py). Elle
-- değiştirilmiş sayı güne çevrilip korunur (yapılandırma: adet × saat aralığı). Eski varsayılana eşit olan (tam 7, yapılandırma 28, dosya 7, ev
-- dizini 72 saat) seçim sayılmaz, silinir: yeni varsayılan (3 gün) geçerli olur. Yeniden çalıştırılabilir: çevrilmiş alana dokunmaz.
UPDATE settings SET updated_at = now(), value = value
    || CASE WHEN value->'full'->>'keep' = '7' THEN jsonb_build_object('full', (value->'full') - 'keep')
       WHEN value->'full'->'keep' IS NOT NULL THEN jsonb_build_object(
           'full', (value->'full') - 'keep' || jsonb_build_object('days', least(greatest((value->'full'->>'keep')::numeric::int, 1), 365)),
           'copy', jsonb_build_object('days', least(greatest((value->'full'->>'keep')::numeric::int, 3), 365)))
       ELSE '{}'::jsonb END
    || CASE WHEN value->'config'->>'keep' = '28' THEN jsonb_build_object('config', (value->'config') - 'keep')
       WHEN value->'config'->'keep' IS NOT NULL THEN jsonb_build_object(
           'config', (value->'config') - 'keep' || jsonb_build_object('days', least(greatest(
               ceil((value->'config'->>'keep')::numeric * coalesce((value->'config'->>'every_hours')::numeric, 6) / 24)::int, 1), 365)))
       ELSE '{}'::jsonb END
    || CASE WHEN value->'files'->>'keep' = '7' THEN jsonb_build_object('files', (value->'files') - 'keep')
       WHEN value->'files'->'keep' IS NOT NULL THEN jsonb_build_object(
           'files', (value->'files') - 'keep' || jsonb_build_object('days', least(greatest((value->'files'->>'keep')::numeric::int, 1), 365)))
       ELSE '{}'::jsonb END
    || CASE WHEN value->'home'->>'keep_hours' = '72' THEN jsonb_build_object('home', (value->'home') - 'keep_hours')
       WHEN value->'home'->'keep_hours' IS NOT NULL THEN jsonb_build_object(
           'home', (value->'home') - 'keep_hours' || jsonb_build_object('days', least(greatest(
               ceil((value->'home'->>'keep_hours')::numeric / 24)::int, 1), 90)))
       ELSE '{}'::jsonb END
 WHERE key = 'backup_policy' AND jsonb_typeof(value) = 'object';
