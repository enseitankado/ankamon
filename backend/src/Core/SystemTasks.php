<?php
/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

declare(strict_types=1);

namespace Ankamon\Core;

/**
 * Sistem görevleri (kullanıcı isteği 2026-12-11): eski «Sistem işleri» sekmesinin veritabanı bakım işleri ve rutin yedekleri,
 * Zamanlanmış görevler ▸ Görevler'de öteki görevlerle aynı biçimde. İşi yine kendi zamanlayıcıları yapar (veritabanı;
 * docker/backup/backup.sh) — burada tek kaynak değişmez: veritabanı işinin aralığı/açıklığı veritabanı zamanlayıcısında
 * (açılışta saklama işleri yeniden kurulduğundan settings.system_task_overrides'ta da tutulur, worker geri uygular),
 * yedek planı Sistem ▸ Yedekler'le ortak settings.backup_policy'de. Çalışma sonuçları user_schedule_runs'a yazılır
 * (worker tasks/system_task_results.py; elle çalıştırılan veritabanı işi burada). Değiştirmek yalnız sistem sahibinde.
 * Anahtar: "db:<iş>:<tablo>" ya da "backup:<tür>" — worker ile aynı.
 */
final class SystemTasks
{
    public const OVERRIDES = 'system_task_overrides';
    private const BACKUP_STATUS = '/run/ankamon/backup-status.json';

    private const DB_NAMES = [
        'policy_compression:logs' => 'Log kayıtlarını sıkıştır',
        'policy_compression:metrics' => 'Sensör verisini sıkıştır',
        'policy_refresh_continuous_aggregate:metrics_5m' => 'Sensör verisinin 5 dakikalık özetini yenile',
        'policy_refresh_continuous_aggregate:metrics_1h' => 'Sensör verisinin saatlik özetini yenile',
        'policy_retention:logs' => 'Saklama süresi dolan logları sil',
        'policy_retention:metrics' => 'Saklama süresi dolan sensör verisini sil',
        'policy_retention:metrics_5m' => 'Saklama süresi dolan 5 dakikalık özetleri sil',
        'policy_retention:metrics_1h' => 'Saklama süresi dolan saatlik özetleri sil',
    ];

    private const BACKUPS = [
        'config' => ['Yapılandırma yedeği al', 'Ayarlar, kullanıcılar ve cihaz kayıtları (log ve sensör verisi hariç)'],
        'full' => ['Tam yedek al', 'Loglar ve sensör verisi dahil bütün veritabanı'],
        'files' => ['Dosya yedeği al', 'Sunucudaki dosya depoları'],
    ];

    /** @return list<array<string,mixed>> Görevler grid'inin sistem satırları. */
    public static function all(bool $editable): array
    {
        $rows = [];
        foreach (self::dbJobs() as $job) {
            $rows[] = [
                'key' => $job['key'], 'kind' => 'db', 'name' => self::dbName($job), 'detail' => self::dbDetail($job['config']),
                'enabled' => (bool) $job['scheduled'], 'every_minutes' => max(1, (int) round($job['seconds'] / 60)),
                'time_of_day' => null, 'next_run_at' => $job['next_start'], 'last_run_at' => $job['last_run'],
                'last_ok' => $job['last_run_status'] === null ? null : $job['last_run_status'] === 'Success',
                'last_summary' => '', 'editable' => $editable,
            ];
        }
        $policy = BackupPolicy::get();
        $status = json_decode((string) @file_get_contents(self::BACKUP_STATUS), true) ?: [];
        foreach (self::BACKUPS as $kind => [$name, $detail]) {
            $p = $policy[$kind];
            // Tam yedek açıkken dosyalar onunla birlikte alınır: tek yedek noktası (kullanıcı isteği 2026-12-29).
            $withFull = $kind === 'files' && $p['enabled'] && $policy['full']['enabled'];
            if ($withFull) {
                $p['at'] = $policy['full']['at'];
                $p['keep'] = $policy['full']['keep'];
                $detail .= ' · tam yedekle birlikte alınır';
            }
            $last = $status[$kind] ?? [];
            $at = (int) ($last['at'] ?? 0);
            $next = null;
            if ($p['enabled']) {
                if (isset($p['every_hours'])) {
                    $next = $at ? $at + $p['every_hours'] * 3600 : time();
                } else {
                    $next = (int) strtotime('today ' . $p['at']);
                    if ($next <= time()) {
                        $next = (int) strtotime('tomorrow ' . $p['at']);
                    }
                }
            }
            $rows[] = [
                'key' => "backup:$kind", 'kind' => 'backup', 'name' => $name, 'detail' => $detail . " · son {$p['keep']} yedek saklanır",
                'enabled' => $p['enabled'], 'every_minutes' => isset($p['every_hours']) ? $p['every_hours'] * 60 : null,
                'time_of_day' => $p['at'] ?? null, 'next_run_at' => $next, 'last_run_at' => $at ?: null,
                'last_ok' => $at ? (bool) ($last['ok'] ?? true) : null, 'last_summary' => (string) ($last['message'] ?? ''),
                'running' => ($status['running'] ?? '') === $kind, 'editable' => $editable,
            ];
        }
        return $rows;
    }

    /**
     * Sistem görevinin zamanlaması / açık-kapalılığı. $changes: enabled?, every_minutes?, time_of_day?.
     * @param array<string,mixed> $changes
     * @return string görev adı (denetim kaydı için)
     */
    public static function update(string $key, array $changes): string
    {
        $enabled = array_key_exists('enabled', $changes) ? (bool) $changes['enabled'] : null;
        $every = isset($changes['every_minutes']) ? (int) $changes['every_minutes'] : null;
        if (str_starts_with($key, 'backup:')) {
            $kind = substr($key, 7);
            $name = self::BACKUPS[$kind][0] ?? throw ApiError::notFound();
            $policy = BackupPolicy::get();
            if ($enabled !== null) {
                $policy[$kind]['enabled'] = $enabled;
            }
            if ($every !== null && isset($policy[$kind]['every_hours'])) {
                $hours = intdiv($every, 60);
                if ($every % 60 !== 0 || !BackupPolicy::valid($kind, 'every_hours', $hours)) {
                    throw ApiError::badRequest('Yapılandırma yedeğinin aralığı tam saat olmalı (1 saat – 7 gün).');
                }
                $policy[$kind]['every_hours'] = $hours;
            }
            if (isset($changes['time_of_day']) && isset($policy[$kind]['at'])) {
                $at = (string) $changes['time_of_day'];
                if (!BackupPolicy::isClock($at)) {
                    throw ApiError::badRequest('Saat SS:DD biçiminde olmalı.');
                }
                if ($kind === 'files' && $policy['full']['enabled'] && $at !== $policy['full']['at']) {
                    throw ApiError::badRequest('Dosya yedeği tam yedekle birlikte alınıyor; saatini «Tam yedek al» görevinden değiştirin.');
                }
                $policy[$kind]['at'] = $at;
            }
            Settings::set('backup_policy', $policy);
            return $name;
        }
        $job = self::dbJob($key);
        if ($every !== null && ($every < 5 || $every > 60 * 24 * 31)) {
            throw ApiError::badRequest('Aralık 5 dakika ile 31 gün arasında olmalı.');
        }
        $overrides = Settings::get(self::OVERRIDES);
        $overrides = is_array($overrides) ? $overrides : [];
        $own = $overrides[$key] ?? [];
        if ($enabled !== null) {
            $own['enabled'] = $enabled;
            Db::exec('SELECT alter_job(?::int, scheduled => ?::boolean)', [$job['job_id'], $enabled ? 'true' : 'false']);
        }
        if ($every !== null) {
            $own['every_minutes'] = $every;
            Db::exec('SELECT alter_job(?::int, schedule_interval => make_interval(mins => ?::int))', [$job['job_id'], $every]);
        }
        $overrides[$key] = $own;
        Settings::set(self::OVERRIDES, $overrides);
        return self::dbName($job);
    }

    /** «Şimdi çalıştır»: veritabanı işi hemen (sonucu Sonuçlar'a yazılır), yedek yedekleme servisine istek olarak. */
    public static function run(string $key): string
    {
        if (str_starts_with($key, 'backup:')) {
            $kind = substr($key, 7);
            $name = self::BACKUPS[$kind][0] ?? throw ApiError::notFound();
            // Bekleyen istekler ve kimliği (Sistem ▸ Kapat'ın yedek isteği) korunur — BackupsApi::run ile aynı.
            $pending = Settings::get('backup_run');
            $kinds = array_values(array_unique(array_merge(is_array($pending) ? ($pending['kinds'] ?? []) : [], [$kind])));
            $request = is_array($pending) && isset($pending['request']) ? ['request' => $pending['request']] : [];
            Settings::set('backup_run', ['kinds' => $kinds] + $request);
            return $name;
        }
        $job = self::dbJob($key);
        $name = self::dbName($job);
        set_time_limit(300);
        $record = static fn(string $status, string $note) => Db::exec(
            'INSERT INTO user_schedule_runs (schedule_name, system_key, manual, status, note) VALUES (?, ?, true, ?, ?)',
            [$name, $key, $status, $note]
        );
        $started = microtime(true);
        try {
            Db::exec('CALL run_job(?::int)', [$job['job_id']]);
        } catch (\Throwable $e) {
            $record('failed', mb_substr($e->getMessage(), 0, 300));
            throw ApiError::badRequest("$name çalıştırılamadı: " . mb_substr($e->getMessage(), 0, 200));
        }
        $record('ok', round(microtime(true) - $started, 1) . ' sn sürdü');
        return $name;
    }

    /** @return list<array<string,mixed>> elle çalıştırılabilen veritabanı işleri (<1000: veritabanının kendi iç işleri). */
    private static function dbJobs(): array
    {
        $rows = Db::all(
            "SELECT j.job_id, j.proc_name, COALESCE(j.hypertable_name, '') AS hypertable, j.config::text AS config, j.scheduled,
                    extract(epoch FROM j.schedule_interval)::bigint AS seconds,
                    CASE WHEN j.scheduled AND isfinite(s.next_start) THEN extract(epoch FROM s.next_start)::bigint END AS next_start,
                    CASE WHEN isfinite(s.last_run_started_at) THEN extract(epoch FROM s.last_run_started_at)::bigint END AS last_run,
                    s.last_run_status
             FROM timescaledb_information.jobs j
             LEFT JOIN timescaledb_information.job_stats s USING (job_id)
             WHERE j.job_id >= 1000
             ORDER BY j.proc_name, j.hypertable_name"
        );
        return array_map(static function (array $r): array {
            $r['key'] = "db:{$r['proc_name']}:{$r['hypertable']}";
            $r['config'] = json_decode((string) $r['config'], true) ?: [];
            return $r;
        }, $rows);
    }

    private static function dbJob(string $key): array
    {
        foreach (self::dbJobs() as $job) {
            if ($job['key'] === $key) {
                return $job;
            }
        }
        throw ApiError::notFound();
    }

    private static function dbName(array $job): string
    {
        return self::DB_NAMES["{$job['proc_name']}:{$job['hypertable']}"]
            ?? trim("Veritabanı bakımı: {$job['proc_name']} {$job['hypertable']}");
    }

    private static function dbDetail(array $c): string
    {
        $tr = static fn(string $v): string => preg_replace(
            ['/\byears?\b/', '/\bmons?\b|\bmonths?\b/', '/\bdays?\b/', '/^00:(\d\d):00$/', '/^0?(\d+):00:00$/'],
            ['yıl', 'ay', 'gün', '$1 dakika', '$1 saat'],
            $v
        );
        if (isset($c['drop_after'])) {
            return $tr((string) $c['drop_after']) . ' sonra silinir';
        }
        if (isset($c['compress_after'])) {
            return $tr((string) $c['compress_after']) . ' sonra sıkıştırılır';
        }
        if (isset($c['start_offset'])) {
            return 'Son ' . $tr((string) $c['start_offset']) . ' yeniden hesaplanır';
        }
        return '';
    }
}
