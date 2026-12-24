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
 *
 * Sunucu görevi (cihazsız; kullanıcı isteği 2026-12-04 — ör. eklentinin araçlarını haftada bir güncelleyen zamanlanmış görev):
 * add(..., ['server' => true, 'hint' => '…']) — hedef seçilmez (SchedulesApi target_mode none, yalnız yönetici), worker'da
 * eklentinin job_types.py'sindeki SERVER_JOB_TYPES = {tür: fn(conn, iş, say) → özet} çalışır; 'hint' Zamanlanmış görevler
 * penceresinde türün açıklamasıdır (formu olmayan türde gösterilen tek bilgi).
 *
 * Hedef süzgeci: add(..., ['targets' => fn(array $deviceIds, array $params): array]) — görev yazılmadan önce seçilen cihaz
 * kimliklerini düzeltir (ör. kaynak cihazı hedeflerden çıkarmak); boş dönerse "en az bir hedef" hatası verilir.
 */
final class JobTypes
{
    /** @var array<string, array{spec: callable, schedule: ?string, server: bool, hint: string, targets: ?callable, owner_only: bool, ext: string}> */
    private static array $types = [];

    /** boot.php'si o an yüklenen eklentinin adı (public/index.php yazar): kaydedilen türün sahibi. */
    public static string $loading = '';

    /**
     * @param callable(Request $request, array $user): array $spec görev isteğini doğrular, yetkiyi tanımlar:
     *        [yetki, başlık, parametreler, cihaz gerekir mi] (JobsApi::spec biçimi; geçersiz istekte ApiError atar).
     * @param ?string $scheduleLabel zamanlanabiliyorsa Sistem ▸ Zamanlanmış görevler'deki adı (formu eklentinin hazır komut
     *        kaynağı verir — ankamon.ext.Extensions.addReadyCommandSource schedule); null: zamanlanamaz.
     * @param array{server?: bool, hint?: string, targets?: callable, owner_only?: bool} $options server: cihazda değil Ankamon
     *        sunucusunda çalışır (hedefsiz); hint: Zamanlanmış görevler'de türün açıklaması; targets: hedef süzgeci (bkz. sınıf
     *        notu); owner_only: harici araç güncelleme görevi — yalnız sistem sahibi (ankamon) görür ve çalıştırır
     *        (bkz. Core\ExternalToolUpdates).
     */
    public static function add(string $type, callable $spec, ?string $scheduleLabel = null, array $options = []): void
    {
        self::$types[$type] = ['spec' => $spec, 'schedule' => $scheduleLabel, 'server' => !empty($options['server']),
            'hint' => (string) ($options['hint'] ?? ''),
            'targets' => isset($options['targets']) && is_callable($options['targets']) ? $options['targets'] : null,
            'owner_only' => !empty($options['owner_only']), 'ext' => self::$loading];
    }

    /**
     * Bir eklentinin kaydettiği görev türleri — eklenti kapatılır/kaldırılırken ona bağlı zamanlanmış görevler bununla bulunur
     * (Core\ExtensionSchedules, kullanıcı isteği 2026-12-20).
     * @return list<string>
     */
    public static function ofExtension(string $name): array
    {
        return array_map('strval', array_keys(array_filter(self::$types, static fn(array $def): bool => $def['ext'] === $name)));
    }

    /**
     * Eklenti türünün hedef süzgecinden geçmiş cihaz kimlikleri (süzgeç yoksa aynen).
     * @param list<int> $deviceIds
     * @return list<int>
     */
    public static function targets(string $type, array $deviceIds, array $params): array
    {
        $filter = self::$types[$type]['targets'] ?? null;
        return $filter === null ? $deviceIds : array_values(array_map('intval', $filter($deviceIds, $params)));
    }

    /** @return list<string> sunucuda (cihazsız) çalışan eklenti türleri. */
    public static function serverTypes(): array
    {
        return array_keys(array_filter(self::$types, static fn(array $def): bool => $def['server']));
    }

    /** @return list<string> yalnız sistem sahibine açık eklenti türleri (harici araç güncellemeleri — Core\ExternalToolUpdates). */
    public static function ownerOnlyTypes(): array
    {
        return array_keys(array_filter(self::$types, static fn(array $def): bool => $def['owner_only']));
    }

    /** @return array<string, string> zamanlanabilen eklenti türlerinin açıklamaları: tür → açıklama (boşlar yok). */
    public static function hints(): array
    {
        $out = [];
        foreach (self::$types as $type => $def) {
            if ($def['schedule'] !== null && $def['hint'] !== '') {
                $out[$type] = $def['hint'];
            }
        }
        return $out;
    }

    /** Türün sahibi eklenti kapalıysa tür yok sayılır (yetki denetimi 2026-12-24: kapalı eklentinin görevi başlatılabiliyordu). */
    private static function usable(string $type): bool
    {
        $ext = self::$types[$type]['ext'] ?? '';
        return $ext === '' || Extensions::active($ext);
    }

    /** @return ?array [yetki, başlık, parametreler, cihaz gerekir mi]; tür kayıtlı değilse ya da eklentisi kapalıysa null. */
    public static function spec(string $type, Request $request, array $user): ?array
    {
        return isset(self::$types[$type]) && self::usable($type) ? (self::$types[$type]['spec'])($request, $user) : null;
    }

    /** @return array<string, string> zamanlanabilen eklenti türleri: tür → ad. */
    public static function schedulable(): array
    {
        $out = [];
        foreach (self::$types as $type => $def) {
            if ($def['schedule'] !== null && self::usable((string) $type)) {
                $out[$type] = $def['schedule'];
            }
        }
        return $out;
    }
}
