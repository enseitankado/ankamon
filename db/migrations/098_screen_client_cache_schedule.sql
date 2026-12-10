-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Ekran izleme istemcisi paketlerini Ankamon önbelleğinde tutan haftalık zamanlanmış görev (kullanıcı isteği 2026-12-10:
-- "Windows ve Linux istemcileri için ekran izleme için gerekli olan paket haftada 1 kontrol edilecek şekilde ankamon
-- önbelleğinde tutulsun, kurulum aracı öncelikle bu bellekten çekilerek kullanılsın yoksa internete bağlansın (bu önbellekteki
-- araçları güncel tutmak için haftalık bir zamanlanmış görev kurulsun)."). Linux: x11vnc ve bağımlılıkları dağıtım/sürüm/mimari
-- başına düz apt deposu (/data/screen-client-cache/apt, nginx /ankamon-screen-apt/; worker executor/screen_client_cache.py);
-- Windows (eklenti etkinse): UltraVNC kurulum paketleri (ext/windows SERVER_JOB_PARTS — eskiden «Windows araçlarını
-- güncelle» ve ilk dolum görevindeydi). Hazır işlem vnc-install önce bu önbellekten kurar, yoksa cihaz internetten indirir.
-- Harici araç güncellemesidir: yalnız sistem sahibi ankamon görür ve değiştirir (backend Core\ExternalToolUpdates).
-- Görev cihazsızdır (target_mode none). İlk düzenli çalışma ertesi gece 05:30 (04:00 Linux paket önbelleği, 04:30 Windows
-- araçları, 05:00 cihaz araçlarıyla çakışmasın), sonra 7 günde bir. run_requested: önbellek yeni kurulumda/bu sürüme
-- güncellemede boştur — görev bir kez hemen de çalışır. İSTENMİŞ varsayılandır; kullanıcı kapatabilir, saatini değiştirebilir
-- ya da silebilir (göç bir kez çalışır, silinen geri gelmez). Aynı türden bir zamanlama zaten varsa yenisi eklenmez.
INSERT INTO user_schedules (name, enabled, job_type, job_title, job_params, job_request, target_mode, device_ids, repeat,
                            run_at, interval_minutes, run_requested)
SELECT 'Ekran istemcisi paketlerini güncelle', true, 'screen_client_cache_update', 'Ekran istemcisi paketlerini güncelle',
       '{}'::jsonb, '{"type": "screen_client_cache_update"}'::jsonb, 'none', '{}', 'interval',
       (current_date + 1 + time '05:30')::timestamptz, 7 * 24 * 60, true
WHERE NOT EXISTS (SELECT 1 FROM user_schedules WHERE job_type = 'screen_client_cache_update');
