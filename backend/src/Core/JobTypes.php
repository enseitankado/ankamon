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
 * Eklentilerin görev türleri (genel kanca; çekirdek eklentiyi adıyla bilmez). Eklenti backend/boot.php'den kaydeder;
 * JobsApi::spec bilinmeyen türü buraya sorar (elle /api/jobs ve zamanlanmış görev kaydı — SchedulesApi — aynı denetimden
 * geçer). Worker tarafında türü eklentinin worker/job_types.py'si yürütür (JOB_TYPES = {tür: fn(conn, iş, hedef) → sonuç},
 * bkz. worker runner). İşletim sistemine göre hangi cihazlarda çalıştığı eklentinin platforms.json'unda ("jobs").
 */
final class JobTypes
{
    /** @var array<string, array{spec: callable, schedule: ?string}> */
    private static array $types = [];

    /**
     * @param callable(Request $request, array $user): array $spec görev isteğini doğrular, yetkiyi tanımlar:
     *        [yetki, başlık, parametreler, cihaz gerekir mi] (JobsApi::spec biçimi; geçersiz istekte ApiError atar).
     * @param ?string $scheduleLabel zamanlanabiliyorsa Sistem ▸ Zamanlanmış görevler'deki adı (formu eklentinin hazır komut
     *        kaynağı verir — ankamon.ext.Extensions.addReadyCommandSource schedule); null: zamanlanamaz.
     */
    public static function add(string $type, callable $spec, ?string $scheduleLabel = null): void
    {
        self::$types[$type] = ['spec' => $spec, 'schedule' => $scheduleLabel];
    }

    /** @return ?array [yetki, başlık, parametreler, cihaz gerekir mi]; tür kayıtlı değilse null. */
    public static function spec(string $type, Request $request, array $user): ?array
    {
        return isset(self::$types[$type]) ? (self::$types[$type]['spec'])($request, $user) : null;
    }

    /** @return array<string, string> zamanlanabilen eklenti türleri: tür → ad. */
    public static function schedulable(): array
    {
        $out = [];
        foreach (self::$types as $type => $def) {
            if ($def['schedule'] !== null) {
                $out[$type] = $def['schedule'];
            }
        }
        return $out;
    }
}
