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

use Ankamon\Core\ApiError;
use Ankamon\Core\Audit;
use Ankamon\Core\Db;
use Ankamon\Core\Request;
use Ankamon\Core\Storage;

/**
 * Yedek dosyaları (Disk kullanımı penceresinin "Yedekler" sekmesi) ve kalıcı silme.
 *
 * Yedek dizini bilerek root'a özel (700 — dökümlerde parola özetleri var), PHP (nobody) onu ne
 * okuyabilir ne de silebilir. Liste, yedek servisinin her dakika (ve her silmeden sonra) yazdığı
 * özetten okunur (bkz. docker/backup/summary.sh); silme root çalışan storage-ops servisine yaptırılır
 * (bkz. Core\Storage::rootRequest). Boyutlar gerçektir, tahmin değildir.
 */
final class BackupStatsApi
{
    private const SUMMARY = '/run/ankamon/backups.json';
    /** Veritabanı dökümleri ve dosya yedekleri: indirilebilen ve silinebilen adlar (pre-update: güncelleme öncesi, install.sh). */
    public const NAME = '/^(?:(?:config|full|grafana|files)-[0-9]{8}-[0-9]{6}\.(?:dump|tar\.gz)|pre-update-[0-9]{8}-[0-9]{6}-[A-Za-z0-9-]+\.dump)$/';
    public const KINDS = ['full', 'config', 'grafana', 'files', 'pre'];
    /** Yedek dizininde duran, yukarıdakilere uymayan dosya (ör. eski bir aracın veritabanı kopyası); yalnız silinir. */
    private const OTHER = '/^(?!nokta-|son-sonuclar\.json$)[A-Za-z0-9][A-Za-z0-9._-]*$/';
    private const HOME = '/^job-([0-9]{1,18})$/';

    public function stats(Request $request): array
    {
        $raw = @file_get_contents(self::SUMMARY);
        $data = $raw === false ? null : json_decode($raw, true);
        if (!is_array($data) || !isset($data['files'])) {
            throw ApiError::notFound('Yedek özeti bulunamadı (yedekleme servisi çalışmıyor olabilir).');
        }
        // Son sağlam yedek noktasının dosyaları: silinemez (kullanıcı isteği 2026-12-29; servis de atlar).
        $protected = array_flip($data['korunan'] ?? []);
        $files = array_map(fn(array $f) => [
            'name' => (string) $f['name'],
            'kind' => preg_match(self::NAME, (string) $f['name']) ? strtok((string) $f['name'], '-') : 'other', // full | config | grafana | files | pre
            'bytes' => (int) $f['bytes'],
            'mtime' => (int) $f['mtime'] * 1000,
            'protected' => isset($protected[$f['name']]) || !preg_match(self::OTHER, (string) $f['name']),
        ], $data['files']);
        // Dökümlerin dışındakiler (kullanıcı isteği 2026-12-30; bkz. yedek_noktasi.py diger): nokta bildirimleri, ev dizini
        // yedekleri, geri dönmek için açılanlar, tanınmayan dosyalar.
        $homes = self::homeJobs(array_column(array_filter($data['diger'] ?? [], static fn($f) => $f['tur'] === 'home'), 'name'));
        foreach ($data['diger'] ?? [] as $f) {
            $name = (string) $f['name'];
            $files[] = [
                'name' => $name, 'kind' => (string) $f['tur'], 'bytes' => (int) $f['bytes'], 'mtime' => (int) $f['mtime'] * 1000,
                'protected' => match ($f['tur']) {
                    'home' => !empty($homes[$name]['running']),   // yedek şu an alınıyor
                    'other' => !preg_match(self::OTHER, $name),
                    default => true,                              // bildirim parçalarıyla, açılan yedek süresi dolunca gider
                },
            ] + ($homes[$name] ?? []);
        }
        usort($files, fn($a, $b) => $b['mtime'] <=> $a['mtime']);
        return [
            'files' => $files,
            'points' => array_map(static fn($p) => ['stamp' => $p['damga'], 'at' => (int) $p['alindi'] * 1000, 'source' => $p['kaynak'], 'healthy' => $p['saglam']], $data['noktalar'] ?? []),
            'total' => ['n' => count($files), 'bytes' => array_sum(array_column($files, 'bytes'))],
            'dir' => $data['dir'] ?? '/data/backups',
            'disk' => Storage::diskSpace(),
        ] + \Ankamon\Core\BackupPolicy::summaryFields(); // saklama günleri Sistem ▸ Yedekler planından
    }

    /** Ev dizini yedeği dizinleri (job-<görev>) → görevi başlatan, görev no ve sürüyor mu. @param list<string> $dirs */
    private static function homeJobs(array $dirs): array
    {
        $ids = [];
        foreach ($dirs as $dir) {
            if (preg_match(self::HOME, (string) $dir, $m)) {
                $ids[$m[1]] = (string) $dir;
            }
        }
        $out = [];
        foreach ($ids ? Db::all("SELECT j.id, u.username, j.status IN ('queued', 'running') AS running FROM jobs j LEFT JOIN users u ON u.id = j.created_by
                                 WHERE j.id = ANY(?::bigint[])", ['{' . implode(',', array_keys($ids)) . '}']) : [] as $row) {
            $out[$ids[$row['id']]] = ['job' => (int) $row['id'], 'by' => $row['username'], 'running' => (bool) $row['running']];
        }
        return $out;
    }

    /** Silinebilecek ev dizini yedekleri: şu an alınmakta olanlar dışındakiler. @return list<string> */
    private static function homeDirs(): array
    {
        $dirs = array_map('basename', glob('/data/home-backups/job-*', GLOB_ONLYDIR) ?: []);
        $jobs = self::homeJobs($dirs);
        return array_values(array_filter($dirs, static fn($dir) => preg_match(self::HOME, $dir) && empty($jobs[$dir]['running'])));
    }

    /** Diskteki yedek dosyalarının adları; $kind verilirse yalnız o tür. @return list<string> */
    public static function names(?string $kind = null): array
    {
        $data = json_decode((string) @file_get_contents(self::SUMMARY), true);
        $names = array_map(static fn($f) => (string) $f['name'], is_array($data) ? ($data['files'] ?? []) : []);
        return array_values(array_filter($names, static fn($n) => preg_match(self::NAME, $n) && ($kind === null || str_starts_with($n, "$kind-"))));
    }

    /**
     * Kalıcı silme: names (virgüllü dosya adları; job-<görev> ev dizini yedeğidir), kind (bir türün TÜM dosyaları;
     * servis o anki dosyaları siler, arayüzdeki liste eskimiş olsa bile) ya da all=1 (TÜM yedekler). Son sağlam yedek
     * noktasının dosyaları hiçbirinde silinmez; süren ev dizini yedeği de. Geri alınamaz; audit_log'a yazılır.
     */
    public function delete(Request $request, array $user): array
    {
        AnomaliesApi::requireFacilityWide($user);
        $kind = $request->query('kind');
        $homes = [];
        if ($request->query('all') === '1') {
            $names = ['*'];
            $homes = self::homeDirs();
        } elseif ($kind === 'home') {
            $names = [];
            $homes = self::homeDirs();
        } elseif ($kind !== null) {
            if (!in_array($kind, [...self::KINDS, 'other'], true)) {
                throw ApiError::badRequest('Geçersiz yedek türü: ' . $kind);
            }
            $names = ["$kind:*"];
        } else {
            $names = array_values(array_unique(array_filter(explode(',', (string) $request->query('names', '')))));
            foreach ($names as $name) {
                if (!preg_match(self::NAME, $name) && !preg_match(self::OTHER, $name)) {
                    throw ApiError::badRequest('Geçersiz yedek dosyası adı: ' . $name);
                }
            }
            if (!$names) {
                throw ApiError::badRequest('Silinecek yedek seçilmedi.');
            }
            $homes = array_values(preg_grep(self::HOME, $names));
            $names = array_values(array_diff($names, $homes));
            $running = array_filter(self::homeJobs($homes), static fn($job) => $job['running']);
            if ($running) {
                throw new ApiError(409, 'Bu ev dizini yedeği şu an alınıyor. Bitince silebilirsiniz.');
            }
            $summary = json_decode((string) @file_get_contents(self::SUMMARY), true);
            if (!$homes && !array_diff($names, is_array($summary) ? ($summary['korunan'] ?? []) : [])) {
                throw new ApiError(409, 'En yeni sağlam yedek silinmez: geri dönülebilecek son nokta odur. Yeni bir yedek alınınca silebilirsiniz.');
            }
        }

        $deleted = ($names ? Storage::rootRequest('backups', $names) : 0) + ($homes ? Storage::rootRequest('homebackups', $homes) : 0);
        Audit::log($user, $request, 'backups.delete', '', ['names' => [...$names, ...$homes], 'deleted' => $deleted]);
        return ['ok' => true, 'deleted' => $deleted];
    }
}
