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

use Ankamon\Core\Auth;
use Ankamon\Core\Db;
use Ankamon\Core\ExternalToolUpdates;
use Ankamon\Core\Request;

/** Genel bakış sayfasının özet verisi. */
final class DashboardApi
{
    public function summary(Request $request, array $user): array
    {
        // Log içeriği yalnız Loglar ▸ Sistem logları yetkisiyle ("logs.system" — 2026-12-10 sekme başına yetki; GET /api/logs ile
        // aynı); görev listesi yöneticide herkesinki, diğerlerinde yalnız kendininki (JobsApi::index ile aynı kural) — "dashboard"
        // tek başına bunları açmasın.
        $canLogs = Auth::can($user, 'logs.system');
        // Gizli cihazlar panoda da ayrıcalıklı olmayan kullanıcıya görünmez/sayılmaz (bkz. Core\PrivilegedMode): cihaz
        // sayıları, log histogramı/son hatalar ve çalışan görev hedefleri gizli cihazı ele vermez.
        $pm = \Ankamon\Core\PrivilegedMode::class;
        $exDev = $pm::excludeWhere($user, $pm::pDeviceId('b.id'));
        $exLog = $pm::excludeWhere($user, $pm::pHostname('host') . ' OR ' . $pm::pIp('from_ip'));
        $exLogL = $pm::excludeWhere($user, $pm::pHostname('l.host') . ' OR ' . $pm::pIp('l.from_ip'));
        $exJob = $pm::excludeWhere($user, $pm::pDeviceId('t.device_id'));
        return [
            // "online" Akıllı Tahtalar'daki "Çevrimiçi" ile aynı: ağda canlı (DevicesApi alive — SSH yanıtı ya da ağ
            // taramasında MAC çevrim içi); "manageable" = SSH ile oturum açılabiliyor (DevicesApi manageable). Grid ile tutarsızlık olmasın.
            'devices' => Db::one(
                "SELECT count(*) AS total,
                        count(*) FILTER (WHERE b.online OR EXISTS (SELECT 1 FROM net_devices nd
                                                  WHERE (nd.mac = b.mac OR nd.mac = b.wifi_mac) AND nd.online
                                                    AND (b.last_seen_at IS NULL OR nd.last_seen_at >= b.last_seen_at))
                                           -- taze log (DevicesApi rl.fresh ile aynı ölçüt — 2026-11-13)
                                           OR EXISTS (SELECT 1 FROM logs l WHERE l.received_at > now() - interval '45 seconds'
                                                    AND l.device_time > now() - interval '45 seconds'
                                                    AND l.received_at - l.device_time < interval '1 minute'
                                                    AND (lower(l.host) = lower(b.hostname) OR l.from_ip = host(b.ip)))) AS online,
                        count(*) FILTER (WHERE b.ssh_ok AND b.session_checked_at > now() - interval '3 minutes') AS manageable,
                        count(*) FILTER (WHERE b.exporter_ok) AS exporter_ok,
                        count(*) FILTER (WHERE b.last_log_at > now() - interval '24 hours') AS logging
                 FROM devices b WHERE NOT b.asset_only" . ($exDev ? " AND $exDev" : '')
            ),
            // Son 24 saat, saatlik: toplam ve hata düzeyi (severity ≤ 3) log sayıları.
            'log_histogram' => !$canLogs ? [] : Db::all(
                "SELECT extract(epoch FROM time_bucket(INTERVAL '1 hour', received_at))::bigint AS time,
                        count(*) AS total,
                        count(*) FILTER (WHERE severity <= 3) AS errors
                 FROM logs WHERE received_at > now() - interval '24 hours'" . ($exLog ? " AND $exLog" : '') . "
                 GROUP BY 1 ORDER BY 1"
            ),
            'recent_errors' => !$canLogs ? [] : Db::all(
                "SELECT (extract(epoch FROM received_at) * 1000)::bigint AS ts, host, bm.device_id, bm.device_label,
                        severity, program, ltrim(message) AS message
                 FROM logs l
                 LEFT JOIN LATERAL (SELECT b.id AS device_id, NULLIF(b.label, '') AS device_label FROM devices b
                     WHERE lower(b.hostname) = lower(l.host) OR host(b.ip) = l.from_ip LIMIT 1) bm ON true
                 WHERE received_at > now() - interval '24 hours' AND severity <= 3" . ($exLogL ? " AND $exLogL" : '') . "
                 ORDER BY received_at DESC LIMIT 15"
            ),
            // Hedef cihazlar ([{id, name}]): satır sağ menüsündeki "Hata loglarını göster" için.
            'recent_jobs' => array_map(
                fn($job) => ['targets' => json_decode((string) $job['targets'], true) ?: []] + $job,
                Db::all(
                    "SELECT j.id, j.title, j.status, j.summary, extract(epoch FROM j.created_at)::bigint AS created_at,
                            COALESCE((SELECT json_agg(json_build_object('id', b.id,
                                          'name', COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip))) ORDER BY b.label, b.hostname)
                                      FROM job_targets t JOIN devices b ON b.id = t.device_id WHERE t.job_id = j.id"
                                      . ($exJob ? " AND $exJob" : '') . "), '[]') AS targets
                     FROM jobs j WHERE (?::boolean OR j.created_by = ?) AND j.type <> ALL(?::text[])
                     ORDER BY j.id DESC LIMIT 8",
                    // Harici araç güncelleme görevleri yalnız sistem sahibine (Core\ExternalToolUpdates).
                    [(bool) $user['is_admin'], $user['id'], ExternalToolUpdates::sqlArray(ExternalToolUpdates::hiddenFor($user))]
                )
            ),
            'database_bytes' => (int) Db::value("SELECT pg_database_size('ankamon')"),
            // Sensör verisinin miktarı ve boyutu (worker.ankamon.tasks.telegraf_targets'ın
            // Telegraf'a sürekli yazdırdığı metrics hypertable'ı — bkz. db/migrations/001_core.sql).
            // Satır sayısı approximate_row_count ile alınır: büyük hypertable'larda tam count(*)
            // tam tablo taraması gerektirir, bu TimescaleDB fonksiyonu istatistiklerden anında döner.
            'metrics_rows' => (int) Db::value("SELECT approximate_row_count('metrics')"),
            'metrics_bytes' => (int) Db::value("SELECT hypertable_size('metrics'::regclass)"),
            'log_queue' => self::logQueue(),
            'backups' => self::backups(),
            'storage' => self::storage(),
        ];
    }

    /**
     * "Veri nerede saklanıyor" ağacı için (arayüzde kartların ipucu): tabloların güncel boyut/satır
     * sayısı ve TimescaleDB sıkıştırma/saklama politikaları. Hypertable'larda satır sayısı
     * approximate_row_count ile alınır (tam count(*) büyük tabloda pahalı); küçük tablolarda tam sayılır.
     */
    private static function storage(): array
    {
        $tables = [];
        foreach (['logs', 'metrics'] as $t) {
            $tables[$t] = [
                'bytes' => (int) Db::value("SELECT hypertable_size(?::regclass)", [$t]),
                'rows' => (int) Db::value("SELECT approximate_row_count(?::regclass)", [$t]),
            ];
        }
        foreach (['command_log', 'job_events', 'device_sessions', 'activity_log', 'audit_log'] as $t) {
            $tables[$t] = [
                'bytes' => (int) Db::value("SELECT pg_total_relation_size(?::regclass)", [$t]),
                'rows' => (int) Db::value("SELECT count(*) FROM $t"), // $t sabit listeden, kullanıcı girdisi değil
            ];
        }
        $policies = [];
        foreach (Db::all(
            "SELECT hypertable_name AS t, proc_name AS p,
                    COALESCE(config->>'drop_after', config->>'compress_after') AS after
             FROM timescaledb_information.jobs
             WHERE proc_name IN ('policy_retention', 'policy_compression')"
        ) as $row) {
            $policies[$row['t']][$row['p'] === 'policy_retention' ? 'drop_after' : 'compress_after'] = $row['after'];
        }
        return ['tables' => $tables, 'policies' => $policies];
    }

    /**
     * Yedek dosyaları özeti. Yedek dizini bilerek root'a özel (700 — dökümlerde parola özetleri var),
     * PHP (nobody) onu okuyamaz; bu yüzden yedek servisi her dakika ad/boyut/zaman listesini herkesin
     * okuyabileceği bir dosyaya yazar (bkz. docker/backup/backup.sh write_summary).
     */
    private static function backups(): ?array
    {
        $raw = @file_get_contents(self::BACKUP_SUMMARY);
        $data = $raw === false ? null : json_decode($raw, true);
        if (!is_array($data) || !isset($data['files'])) {
            return null;
        }
        $latest = [];
        $byKind = [];
        $total = 0;
        foreach ($data['files'] as $f) {
            $kind = strtok((string) $f['name'], '-'); // full | config | grafana
            $total += (int) $f['bytes'];
            $byKind[$kind]['files'] = ($byKind[$kind]['files'] ?? 0) + 1;
            $byKind[$kind]['bytes'] = ($byKind[$kind]['bytes'] ?? 0) + (int) $f['bytes'];
            if (!isset($latest[$kind]) || $f['mtime'] > $latest[$kind]['mtime']) {
                $latest[$kind] = ['name' => $f['name'], 'bytes' => (int) $f['bytes'], 'mtime' => (int) $f['mtime']];
            }
        }
        return [
            'dir' => $data['dir'] ?? '/data/backups',
            'files' => count($data['files']),
            'bytes' => $total,
            'kinds' => $byKind,
            'latest' => $latest,
            'updated' => (int) ($data['updated'] ?? 0),
        ] + \Ankamon\Core\BackupPolicy::summaryFields(); // plan Sistem ▸ Yedekler'den (settings.backup_policy)
    }

    private const BACKUP_SUMMARY = '/run/ankamon/backups.json';

    /**
     * rsyslog'un disk kuyruğu (bkz. docker/rootfs/services/rsyslog.sh, SPOOL): veritabanı
     * yazamadığında gelen loglar burada birikir — büyüyorsa log akışı Postgres'e ulaşmıyor demektir.
     */
    private static function logQueue(): array
    {
        $bytes = 0;
        $files = 0;
        foreach (@scandir(self::LOG_QUEUE_DIR) ?: [] as $name) {
            $path = self::LOG_QUEUE_DIR . '/' . $name;
            if (is_file($path)) {
                $files++;
                $bytes += (int) @filesize($path);
            }
        }
        return ['bytes' => $bytes, 'files' => $files];
    }

    private const LOG_QUEUE_DIR = '/data/rsyslog';
}
