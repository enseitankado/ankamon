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
 * Tesisin mesai saatleri (Sistem ▸ Ayarlar ▸ Kuruluş ▸ Mesai saatleri; kullanıcı isteği 2026-12-09) — settings.organization.work_hours:
 *   null                                                                      — tanımsız
 *   {mode: "same",  weekday: {open: "08:00", close: "17:00"}, weekend: null}  — her gün aynı saatler
 *   {mode: "split", weekday: {open, close}, weekend: {open, close} | null}    — hafta içi (Pzt–Cum) ve hafta sonu (Cmt–Paz)
 *                                                                               ayrı; hafta sonu null = kapalı
 * Açılış kapanıştan önce olmalı (gece yarısını aşan mesai yok). Açık kalan cihaz anomalisi bu saatlerin dışında çevrim içi
 * görülen varlıkları bulur (worker ankamon/facility_hours.py aynı biçimi okur; Api\AfterHoursWatchApi).
 */
final class FacilityWorkHours
{
    /**
     * İstekteki değeri doğrular ve saklanacak biçime getirir; null, boş dizi ya da mode "none" = tanımsız.
     * @throws ApiError geçersiz saat ya da açılış ≥ kapanış
     */
    public static function input(mixed $in): ?array
    {
        if ($in === null || $in === [] || !is_array($in) || ($in['mode'] ?? '') === 'none') {
            return null;
        }
        $mode = (string) ($in['mode'] ?? '');
        if (!in_array($mode, ['same', 'split'], true)) {
            throw ApiError::badRequest('Çalışma saatleri: geçersiz seçim.');
        }
        $weekday = self::span($in['weekday'] ?? null, $mode === 'same' ? 'Çalışma saatleri' : 'Hafta içi çalışma saatleri');
        $weekend = null;
        if ($mode === 'split' && ($in['weekend'] ?? null) !== null) {
            $weekend = self::span($in['weekend'], 'Hafta sonu mesai saatleri');
        }
        return ['mode' => $mode, 'weekday' => $weekday, 'weekend' => $weekend];
    }

    /** Kayıtlı mesai saatleri (doğrulanmış biçimde); tanımsız ya da bozuksa null. */
    public static function get(): ?array
    {
        try {
            return self::input(Settings::get('organization')['work_hours'] ?? null);
        } catch (ApiError) {
            return null;
        }
    }

    /** "Her gün 08:00–17:00" / "Hafta içi 08:00–17:00 · Hafta sonu kapalı" (worker facility_hours.describe_work_hours ile aynı). */
    public static function summary(?array $hours): string
    {
        if ($hours === null) {
            return '';
        }
        $text = static fn(?array $s) => $s === null ? 'kapalı' : $s['open'] . '–' . $s['close'];
        if ($hours['mode'] === 'same') {
            return 'Her gün ' . $text($hours['weekday']);
        }
        return 'Hafta içi ' . $text($hours['weekday']) . ' · Hafta sonu ' . $text($hours['weekend']);
    }

    /** {open, close} → "SS:DD" biçiminde, açılış < kapanış. */
    private static function span(mixed $in, string $label): array
    {
        if (!is_array($in)) {
            throw ApiError::badRequest("$label: açılış ve kapanış saatini girin.");
        }
        $open = self::clock($in['open'] ?? null);
        $close = self::clock($in['close'] ?? null);
        if ($open === null || $close === null) {
            throw ApiError::badRequest("$label: saatler SS:DD biçiminde olmalı (ör. 08:30).");
        }
        if ($open >= $close) {
            throw ApiError::badRequest("$label: açılış saati kapanıştan önce olmalı.");
        }
        return ['open' => $open, 'close' => $close];
    }

    /** "8:5" / "08:05" → "08:05"; geçersizse null. Aynı gün içinde karşılaştırılabilir metin döner. */
    private static function clock(mixed $value): ?string
    {
        if (!is_string($value) || !preg_match('/^\s*(\d{1,2}):(\d{1,2})\s*$/', $value, $m) || (int) $m[1] > 23 || (int) $m[2] > 59) {
            return null;
        }
        return sprintf('%02d:%02d', (int) $m[1], (int) $m[2]);
    }
}
