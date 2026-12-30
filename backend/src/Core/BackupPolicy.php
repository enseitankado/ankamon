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

namespace Ankamon\Core;

/**
 * Yedekleme planı (Sistem ▸ Yedekler ▸ Ayarlar): settings.backup_policy. Verilmeyen alan varsayılandır; yalnız ilk saat ve aralık kurulumdaki
 * .env'den gelir (BACKUP_FULL_AT, BACKUP_CONFIG_EVERY_HOURS). Saklama her türde gündür, varsayılanı 3; kurumun çalışmadığı günler sayılmaz
 * (kullanıcı isteği 2026-12-30). Planı yedekleme servisi uygular: docker/backup/policy.py — AYNI varsayılan ve sınırlar orada da; biri
 * değişirse öteki de.
 *
 *   config {enabled, every_hours, days}   full {enabled, at, week: [1=Pzt … 7=Paz], days}   files {enabled, at, days}
 *   copy {days}   home {days}   off {skip, dates: [{from, to, name}]}
 */
final class BackupPolicy
{
    /** Tür → [alan → [en az, en çok]] (öteki alanlar valid() içinde doğrulanır). */
    public const LIMITS = [
        'config' => ['every_hours' => [1, 168], 'days' => [1, 365]],
        'full' => ['days' => [1, 365]],
        'files' => ['days' => [1, 365]],
        'copy' => ['days' => [3, 365]],
        'home' => ['days' => [1, 90]],
    ];
    private const MAX_HOLIDAYS = 60;

    public static function defaults(): array
    {
        $every = getenv('BACKUP_CONFIG_EVERY_HOURS');
        $at = getenv('BACKUP_FULL_AT');
        return [
            'config' => ['enabled' => true, 'every_hours' => is_numeric($every) ? (int) $every : 6, 'days' => 3],
            'full' => ['enabled' => true, 'at' => is_string($at) && self::isClock($at) ? $at : '03:30', 'week' => [1, 2, 3, 4, 5, 6, 7], 'days' => 3],
            'files' => ['enabled' => true, 'at' => '04:00', 'days' => 3],
            'copy' => ['days' => 3],
            'home' => ['days' => 3],
            'off' => ['skip' => true, 'dates' => []],
        ];
    }

    /** Geçerli plan: kayıtlı değerler varsayılanların üstüne (geçersiz alan varsayılana düşer). */
    public static function get(): array
    {
        $saved = Settings::get('backup_policy');
        $policy = self::defaults();
        foreach ($policy as $kind => $fields) {
            foreach ($fields as $field => $default) {
                $value = is_array($saved) ? ($saved[$kind][$field] ?? null) : null;
                if ($value !== null && self::valid($kind, $field, $value)) {
                    $policy[$kind][$field] = $value;
                }
            }
        }
        return $policy;
    }

    public static function valid(string $kind, string $field, mixed $value): bool
    {
        if ($field === 'enabled' || $field === 'skip') {
            return is_bool($value);
        }
        if ($field === 'at') {
            return is_string($value) && self::isClock($value);
        }
        if ($field === 'week') {
            return is_array($value) && $value !== [] && array_is_list($value) && count($value) === count(array_unique($value, SORT_REGULAR))
                && array_filter($value, static fn($d) => !is_int($d) || $d < 1 || $d > 7) === [];
        }
        if ($field === 'dates') {
            return is_array($value) && array_is_list($value) && count($value) <= self::MAX_HOLIDAYS && array_filter($value, static fn($r) => !self::isHoliday($r)) === [];
        }
        [$min, $max] = self::LIMITS[$kind][$field] ?? [null, null];
        return $min !== null && is_int($value) && $value >= $min && $value <= $max;
    }

    public static function isClock(string $value): bool
    {
        return (bool) preg_match('/^([01][0-9]|2[0-3]):[0-5][0-9]$/', $value);
    }

    /** {from, to, name}: ilk ve son gün "YYYY-AA-GG", ad en çok 60 karakter. */
    private static function isHoliday(mixed $range): bool
    {
        $day = static fn(mixed $v): bool => is_string($v) && preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $v, $m) && checkdate((int) $m[2], (int) $m[3], (int) $m[1]);
        return is_array($range) && $day($range['from'] ?? null) && $day($range['to'] ?? null) && $range['from'] <= $range['to']
            && is_string($range['name'] ?? null) && mb_strlen($range['name']) <= 60 && array_diff_key($range, ['from' => 1, 'to' => 1, 'name' => 1]) === [];
    }

    /** Yeni plan daha az yedek mi saklar (silinen yedek geri gelmez; «copy» başka yerdekileri de siler). */
    public static function keepsLess(array $old, array $new): bool
    {
        return $new['full']['days'] < $old['full']['days'] || $new['copy']['days'] < $old['copy']['days'] || ($old['off']['skip'] && !$new['off']['skip']);
    }

    /** Hafta sonu kurum kapalı mı (policy.py closed ile aynı): çalışma saatleri girilmemişse kapalı sayılır. */
    public static function weekendClosed(): bool
    {
        $hours = FacilityWorkHours::get();
        return $hours === null || ($hours['mode'] === 'split' && $hours['weekend'] === null);
    }

    /** Sıradaki tam yedeğin zamanı (epoch); kapalıysa null. */
    public static function nextFull(array $policy): ?int
    {
        if (!$policy['full']['enabled']) {
            return null;
        }
        for ($day = 0; $day <= 7; $day++) {
            $at = strtotime("today +$day days {$policy['full']['at']}");
            if ($at > time() && in_array((int) date('N', $at), $policy['full']['week'], true)) {
                return $at;
            }
        }
        return null;
    }

    /** Bu kadar saniyedir sağlam yedek yoksa «alınamıyor» (policy.py late_hours ile aynı): seçilmeyen günler kadar uzar. */
    public static function lateSeconds(array $policy): int
    {
        $week = $policy['full']['week'];
        sort($week);
        $gap = 0;
        foreach ($week as $i => $day) {
            $gap = max($gap, ($week[$i + 1] ?? $week[0] + 7) - $day);
        }
        return ($gap + 1) * 86400;
    }

    /** Genel bakış ve Disk kullanımı ▸ Yedekler'in gösterdiği plan alanları (backups.json'a eklenir). */
    public static function summaryFields(): array
    {
        $p = self::get();
        return [
            'days_full' => $p['full']['days'],
            'days_config' => $p['config']['days'],
            'days_files' => $p['files']['enabled'] && $p['full']['enabled'] ? $p['full']['days'] : $p['files']['days'],
            'full_at' => $p['full']['at'],
            'files_at' => $p['files']['enabled'] && $p['full']['enabled'] ? $p['full']['at'] : $p['files']['at'],
            'config_every_hours' => $p['config']['every_hours'],
        ];
    }
}
