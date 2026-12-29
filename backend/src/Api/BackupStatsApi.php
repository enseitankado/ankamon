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
    public const NAME = '/^(config|full|grafana|files)-[0-9]{8}-[0-9]{6}\.(dump|tar\.gz)$/';
    public const KINDS = ['full', 'config', 'grafana', 'files'];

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
            'kind' => strtok((string) $f['name'], '-'), // full | config | grafana | files
            'bytes' => (int) $f['bytes'],
            'mtime' => (int) $f['mtime'] * 1000,
            'protected' => isset($protected[$f['name']]),
        ], $data['files']);
        usort($files, fn($a, $b) => $b['mtime'] <=> $a['mtime']);
        return [
            'files' => $files,
            'total' => ['n' => count($files), 'bytes' => array_sum(array_column($files, 'bytes'))],
            'dir' => $data['dir'] ?? '/data/backups',
            'disk' => Storage::diskSpace(),
        ] + \Ankamon\Core\BackupPolicy::summaryFields(); // saklama sayıları Sistem ▸ Yedekler planından
    }

    /** Diskteki yedek dosyalarının adları; $kind verilirse yalnız o tür. @return list<string> */
    public static function names(?string $kind = null): array
    {
        $data = json_decode((string) @file_get_contents(self::SUMMARY), true);
        $names = array_map(static fn($f) => (string) $f['name'], is_array($data) ? ($data['files'] ?? []) : []);
        return array_values(array_filter($names, static fn($n) => preg_match(self::NAME, $n) && ($kind === null || str_starts_with($n, "$kind-"))));
    }

    /**
     * Kalıcı silme: names (virgüllü dosya adları), kind (full|config|grafana — o türün TÜM dosyaları;
     * servis o anki dosyaları siler, arayüzdeki liste eskimiş olsa bile) ya da all=1 (TÜM yedekler). Son sağlam yedek
     * noktasının dosyaları hiçbirinde silinmez. Geri alınamaz; audit_log'a yazılır.
     */
    public function delete(Request $request, array $user): array
    {
        AnomaliesApi::requireFacilityWide($user);
        $kind = $request->query('kind');
        if ($request->query('all') === '1') {
            $names = ['*'];
        } elseif ($kind !== null) {
            if (!in_array($kind, self::KINDS, true)) {
                throw ApiError::badRequest('Geçersiz yedek türü: ' . $kind);
            }
            $names = ["$kind:*"];
        } else {
            $names = array_values(array_unique(array_filter(explode(',', (string) $request->query('names', '')))));
            foreach ($names as $name) {
                if (!preg_match(self::NAME, $name)) {
                    throw ApiError::badRequest('Geçersiz yedek dosyası adı: ' . $name);
                }
            }
            if (!$names) {
                throw ApiError::badRequest('Silinecek yedek seçilmedi.');
            }
            $summary = json_decode((string) @file_get_contents(self::SUMMARY), true);
            if (!array_diff($names, is_array($summary) ? ($summary['korunan'] ?? []) : [])) {
                throw new ApiError(409, 'En yeni sağlam yedek silinmez: geri dönülebilecek son nokta odur. Yeni bir yedek alınınca silebilirsiniz.');
            }
        }

        $deleted = Storage::rootRequest('backups', $names);
        Audit::log($user, $request, 'backups.delete', '', ['names' => $names, 'deleted' => $deleted]);
        return ['ok' => true, 'deleted' => $deleted];
    }
}
