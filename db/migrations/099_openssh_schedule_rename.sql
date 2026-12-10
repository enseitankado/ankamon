-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Görünen metinde «SSH» geçmez (kullanıcı isteği 2026-12-10, terim taraması 413641d): göç 080'in açtığı aylık zamanlanmış
-- görevin adı ve iş başlığı «Windows OpenSSH paketini güncelle» → «Windows yönetim servisi paketini güncelle» (JobsApi'deki iş
-- başlığıyla aynı). Yalnız kullanıcı adı değiştirmemişse yeniden adlandırılır; geçmiş işlerin başlıkları (jobs) olduğu gibi kalır.
-- Yeni kurulumda 080'den hemen sonra çalışır, sonuç aynı.
UPDATE user_schedules SET name = 'Windows yönetim servisi paketini güncelle'
 WHERE job_type = 'openssh_win_update' AND name = 'Windows OpenSSH paketini güncelle';
UPDATE user_schedules SET job_title = 'Windows yönetim servisi paketini güncelle'
 WHERE job_type = 'openssh_win_update' AND job_title = 'Windows OpenSSH paketini güncelle';
