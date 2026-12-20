<?php
/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
 * Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com>
 * https://github.com/enseitankado/ankamon
 *
 * Bu program özgür yazılımdır: Free Software Foundation tarafından yayımlanan
 * GNU Affero Genel Kamu Lisansı'nın 3. sürümü ya da (tercihinize bağlı olarak)
 * daha sonraki herhangi bir sürümü koşulları altında yeniden dağıtabilir ve/veya
 * değiştirebilirsiniz.
 *
 * Bu program yararlı olması umuduyla dağıtılmaktadır, ancak HİÇBİR GARANTİSİ
 * YOKTUR; satılabilirlik veya belirli bir amaca uygunluk garantisi dahi
 * verilmez. Ayrıntılar için GNU Affero Genel Kamu Lisansı'na bakınız.
 *
 * Bu programla birlikte GNU Affero Genel Kamu Lisansı'nın bir kopyasını (LICENSE
 * dosyası) almış olmalısınız. Almadıysanız <https://www.gnu.org/licenses/>
 * adresine bakınız.
 *
 * Bu dosyadan (sınıf, işlev ya da işlev içi kod bloğu dahil) alınan her türlü
 * parça da AGPL-3.0-or-later ile lisanslıdır: parçayı kullanan türev eser aynı
 * lisansla yayımlanmalı, bu telif/atıf bildirimi ve değişiklik notu
 * korunmalıdır; değiştirilmiş sürüm ağ üzerinden hizmet olarak sunulursa
 * kullanıcılarına kaynak kodu sunulmalıdır (AGPLv3 madde 4, 5, 7(b) ve 13).
 */

declare(strict_types=1);

namespace Ankamon\Api;

use Ankamon\Core\Db;

/**
 * Giriş ekranının durum satırı (frontend ui/Login.js): oturum açmadan görülür, bu yüzden YALNIZ
 * sayılar döner — cihaz adı/IP'si, sorun ayrıntısı yok.
 *
 * Acil sorun: her cihazın EN SON başarılı otomatik sorun tespiti taramasının genel düzeyi "bad"
 * olan cihaz sayısı (bkz. worker executor/diagnose.py, tasks/diagnose_schedule.py). Elle yapılan
 * taramalar sayılmaz; cihaz başına yalnız son otomatik sonuç önemlidir (düzelen sorun kalkar).
 *
 * Çevrim içi / çevrim dışı (kullanıcı isteği 2026-12-09): sayılar YALNIZ yönetilebilir cihazlardan — arayüzdeki «Yönetilebilir:
 * Evet» ile aynı kural (page.Devices.manageableText): SSH güveninde onaylı, SSH kimliği değişmemiş; açık cihazda son 3
 * dakikada SSH ile oturum açılabilmiş (kullanıcı isteği 2026-12-11), kapalı cihazda ek olarak daha önce açılmış ve giriş
 * reddedilmiyor olması da yeter. «Çevrim içi» Genel bakış'taki ölçüt (DashboardApi:
 * SSH yanıtı, ağ taramasında MAC'i çevrim içi ya da taze log). all_online / all_offline: yönetilemeyenlerle birlikte bütün
 * cihazlar (Varlıklar'daki varlıklar + varlık satırı olmayan cihaz kayıtları) — giriş ekranında ipucunda gösterilir.
 */
final class LoginStatusApi
{
    /** GET /api/login-theme — giriş ekranının teması: sistem yöneticisinin (ankamon) seçtiği (kullanıcı isteği 2026-12-20). */
    public function theme(): array
    {
        return ['theme' => AuthApi::adminTheme()];
    }

    public function status(): array
    {
        $devices = Db::one(
            "WITH dev AS (
                 SELECT b.mac, b.wifi_mac,
                        (b.online OR EXISTS (SELECT 1 FROM net_devices nd
                                              WHERE (nd.mac = b.mac OR nd.mac = b.wifi_mac) AND nd.online
                                                AND (b.last_seen_at IS NULL OR nd.last_seen_at >= b.last_seen_at))
                                 OR EXISTS (SELECT 1 FROM logs l WHERE l.received_at > now() - interval '45 seconds'
                                              AND l.device_time > now() - interval '45 seconds'
                                              AND l.received_at - l.device_time < interval '1 minute'
                                              AND (lower(l.host) = lower(b.hostname) OR l.from_ip = host(b.ip)))) AS alive,
                        COALESCE(b.ssh_ok AND b.session_checked_at > now() - interval '3 minutes', false) AS live_login,
                        (COALESCE(t.auth, 'none') <> 'none' AND COALESCE(cardinality(t.pending_host_keys), 0) = 0
                         AND ((COALESCE(b.ssh_ok, false) AND b.session_checked_at > now() - interval '3 minutes')
                              OR (NOT COALESCE(b.ssh_ok, false) AND b.session_checked_at IS NOT NULL))) AS manageable
                   FROM devices b LEFT JOIN device_ssh_trust t ON t.device_id = b.id
             ),
             assets AS (
                 SELECT nd.online OR EXISTS (SELECT 1 FROM dev WHERE dev.alive AND nd.mac IN (dev.mac, dev.wifi_mac)) AS alive
                   FROM net_devices nd
                 UNION ALL
                 SELECT dev.alive FROM dev
                  WHERE NOT EXISTS (SELECT 1 FROM net_devices nd WHERE nd.mac IN (dev.mac, dev.wifi_mac))
             )
             SELECT (SELECT count(*) FROM dev WHERE manageable AND alive AND live_login) AS online,
                    (SELECT count(*) FROM dev WHERE manageable AND NOT alive) AS offline,
                    (SELECT count(*) FROM assets WHERE alive) AS all_online,
                    (SELECT count(*) FROM assets WHERE NOT alive) AS all_offline"
        );
        $urgent = Db::one(
            "SELECT count(*) FILTER (WHERE level = 'bad') AS devices, max(finished_at) AS last
             FROM (
                 SELECT DISTINCT ON (t.device_id) t.device_id,
                        CASE WHEN t.output ~ '^\\s*\\{' THEN t.output::jsonb->>'level' END AS level,
                        extract(epoch FROM j.finished_at)::bigint AS finished_at
                 FROM job_targets t JOIN jobs j ON j.id = t.job_id
                 JOIN devices b ON b.id = t.device_id
                 WHERE j.type = 'diagnose' AND t.status = 'ok' AND COALESCE((j.params->>'auto')::boolean, false)
                 ORDER BY t.device_id, j.id DESC
             ) last_scan"
        );
        return [
            'online' => (int) $devices['online'],
            'offline' => (int) $devices['offline'],
            'all_online' => (int) $devices['all_online'],
            'all_offline' => (int) $devices['all_offline'],
            'urgent' => (int) $urgent['devices'],
            'scanned_at' => $urgent['last'] !== null ? (int) $urgent['last'] : null,
        ];
    }
}
