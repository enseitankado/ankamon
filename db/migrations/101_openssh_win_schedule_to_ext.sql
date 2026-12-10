-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Windows katılım parçaları Windows eklentisine taşındı (kullanıcı isteği 2026-12-10): Windows istemci eklerken kurulan yönetim
-- servisi (OpenSSH) paketlerinin kopyası ve onu güncelleyen «Windows yönetim servisi paketini güncelle» görevi
-- (openssh_win_update, göç 080) artık çekirdekte değil. Çekirdeğin açtığı zamanlama silinir: eklenti yokken sahipsiz bir tür
-- olarak kalmasın. Eklenti yüklüyse kendi göçü (ext:windows:004, çekirdek göçlerinden sonra çalışır) aynı varsayılanla yeniden
-- açar. Geçmiş çalıştırma kayıtları (user_schedule_runs) zamanlama adıyla kalır (schedule_id ON DELETE SET NULL).
DELETE FROM user_schedules WHERE job_type = 'openssh_win_update';
