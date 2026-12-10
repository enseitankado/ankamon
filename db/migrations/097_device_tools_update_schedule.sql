-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Cihazlara taşınan harici araçların (eklentilerin worker/tools.json'u: GitHub'daki betikler ve sürüm arşivleri; sunucuda
-- /data/tools/<ad>/) güncelliğini denetleyen zamanlanmış görev (kullanıcı isteği 2026-12-10: "ankamon tarafından birçok harici
-- araç kullanılıyor (çoğunluğu github üzerinde), bunların belli periyotlarda güncel tutulması için dahili kurallar var. ankamon'a
-- gömülmüş olan bu işlevleri ayır ve zamanlanmış görev olarak ekle, bunları sadece ankamon kullanıcısı görebilir ve
-- değiştirebilir."). Eskiden worker executor/tools.py her aracı günün ilk kullanımında kendiliğinden GitHub'da denetliyordu; bu
-- gömülü kural kaldırıldı, tek tetikleyici bu görevdir (araç sunucuda hiç yoksa ilk kullanımda yine indirilir; her
-- kullanımda denetlenmesi tanımında istenen araç — check_every_run — öyle kalır). Varsayılan aynı sıklık: günde bir, gece 05:00
-- (veritabanı saat dilimi = konteyner TZ). Görev cihazsızdır (target_mode none): Ankamon sunucusunda çalışır.
-- Görünürlük: harici araç güncelleme görevleri (bu, 080 openssh_win_update, 082 linux_pkg_cache_update, 098
-- screen_client_cache_update ve eklentilerin owner_only türleri) yalnız sistem sahibi ankamon hesabına görünür; başka
-- yöneticiler listede, sonuçlarda ve görev kayıtlarında görmez, değiştiremez, çalıştıramaz (backend Core\ExternalToolUpdates).
-- İSTENMİŞ varsayılandır: yeni kurulumda da açılır; kullanıcı kapatabilir, saatini değiştirebilir ya da silebilir (göç bir kez
-- çalışır, silinen geri gelmez). Aynı türden bir zamanlama zaten varsa yenisi eklenmez.
INSERT INTO user_schedules (name, enabled, job_type, job_title, job_params, job_request, target_mode, device_ids, repeat,
                            run_at, interval_minutes, run_requested)
SELECT 'Cihaz araçlarını güncelle', true, 'device_tools_update', 'Cihaz araçlarını güncelle', '{}'::jsonb,
       '{"type": "device_tools_update"}'::jsonb, 'none', '{}', 'interval',
       (current_date + 1 + time '05:00')::timestamptz, 24 * 60, false
WHERE NOT EXISTS (SELECT 1 FROM user_schedules WHERE job_type = 'device_tools_update');
