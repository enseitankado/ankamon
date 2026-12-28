-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Kaldırılan istemcide başka işlem başlatılamaz (kullanıcı isteği 2026-12-28): «İstemciyi kaldır» görevi (jobs.type 'client_unenroll')
-- sırada ya da çalışırken istemci kilitlidir. Durum ayrı bir sütunda tutulmaz, görevden türer: görev biterse ya da yürütücü yeniden
-- başlayıp onu yarım kalmış diye kapatırsa kilit kendiliğinden kalkar.
-- Dönüş: istemciyi kaldıran görevin kimliği (birden çoksa ilki; ikinci kaldırma görevi de reddedilir), kaldırılmıyorsa NULL.
-- Soranlar: Core\ClientUnenrolling (yeni görev, terminal, dosya yöneticisi…), worker ankamon/unenroll_lock.py (görev yürütücüsü, ekran
-- köprüsü), docker/rootfs/webssh-hook.py. SECURITY DEFINER: görevi başkası başlatmış olsa da kısıtlı kullanıcının isteği kilidi görür.
CREATE OR REPLACE FUNCTION device_unenroll_job(p_device int) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
    SELECT min(j.id) FROM job_targets t JOIN jobs j ON j.id = t.job_id
     WHERE t.device_id = p_device AND j.type = 'client_unenroll'
       AND t.status IN ('queued', 'running') AND j.status IN ('queued', 'running')
$fn$;
