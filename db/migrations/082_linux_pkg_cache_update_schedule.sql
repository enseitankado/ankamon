-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Linux katılımının paket önbelleğini (OpenSSH sunucusu + ethtool ve bağımlılıkları; /data/apt-cache, nginx /ankamon-apt/)
-- ayda bir güncelleyen zamanlanmış görev (kullanıcı isteği 2026-12-04: "Ankamon'da Windows için OpenSSH sunucusu tamponlanıyor;
-- Linux için de ilgili paketleri tampona al, internete ulaşılamazsa buradan kullanılsın. Linux paketlerini ayda bir
-- güncelleyen zamanlanmış görev ekle."). Windows'unki gibi (göç 080) İSTENMİŞ varsayılandır: yeni kurulumda da açılır.
-- Kullanıcı kapatabilir, saatini değiştirebilir ya da silebilir (göç bir kez çalışır, silinen geri gelmez). Aynı türden bir
-- zamanlama zaten varsa yenisi eklenmez.
-- Görev cihazsızdır (target_mode none): Ankamon sunucusunda çalışır — worker executor/linux_pkg_cache.py. Düzenli çalışma
-- ertesi gece 04:00 (veritabanı saat dilimi = konteyner TZ), sonra 30 günde bir aynı saatte. run_requested: önbellek ilk
-- kurulumda/bu sürüme güncellemede boştur — internetsiz katılım ertesi geceyi beklemesin diye görev bir kez hemen de çalışır
-- (Sonuçlar'da "elle" çalıştırma olarak görünür; worker tasks/user_schedules.py).
INSERT INTO user_schedules (name, enabled, job_type, job_title, job_params, job_request, target_mode, device_ids, repeat,
                            run_at, interval_minutes, run_requested)
SELECT 'Linux paket önbelleğini güncelle', true, 'linux_pkg_cache_update', 'Linux paket önbelleğini güncelle', '{}'::jsonb,
       '{"type": "linux_pkg_cache_update"}'::jsonb, 'none', '{}', 'interval',
       (current_date + 1 + time '04:00')::timestamptz, 30 * 24 * 60, true
WHERE NOT EXISTS (SELECT 1 FROM user_schedules WHERE job_type = 'linux_pkg_cache_update');
