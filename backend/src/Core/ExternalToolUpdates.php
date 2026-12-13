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
 * Harici araç güncelleme görevleri — yalnız sistem sahibi (Auth::ADMIN_USERNAME, «ankamon») görür ve değiştirir
 * (kullanıcı isteği 2026-12-10: «ankamon'a gömülmüş [harici araçları güncel tutma] işlevlerini ayır ve zamanlanmış görev
 * olarak ekle, bunları sadece ankamon kullanıcısı görebilir ve değiştirebilir»).
 *
 * Ankamon'un internetten indirip güncel tuttuğu araçlar (Windows OpenSSH paketi, Linux paket önbellekleri, ekran istemcisi
 * paketleri, cihazlara taşınan GitHub araçları, eklentilerin araçları ve verileri — Windows bakım araçları, antivirüs
 * imzaları…) eskiden kısmen kodun içindeki sabit aralıklarla güncelleniyordu; artık her biri Sistem ▸ Zamanlanmış görevler'de cihazsız bir sunucu görevidir ve tek tetikleyici
 * o zamanlamadır. Bu görevler başka yöneticiler dahil hiçbir kullanıcıya görünmez: zamanlama listesi, Sonuçlar, görev
 * türü listesi, kaydetme/durdurma/silme/şimdi çalıştırma (SchedulesApi) ve görev başlatma/görüntüleme (JobsApi) satır satır
 * bu sınıfla süzülür — Zamanlanmış görevler ekranının kime açık olduğundan (rota yetkisi) bağımsız olarak.
 *
 * Eklenti türü: Core\JobTypes::add(tür, spec, ad, ['server' => true, 'owner_only' => true, …]).
 */
final class ExternalToolUpdates
{
    /** Çekirdeğin harici araç güncelleme görevleri (worker runner'da aynı adlar — runner/__main__.py _SERVER_JOB_TYPES). */
    public const CORE_TYPES = [
        'linux_pkg_cache_update',      // Linux katılımının paket önbelleği (göç 082, aylık)
        'screen_client_cache_update',  // ekran izleme istemcisi paketleri (göç 098, haftalık)
        'device_tools_update',         // cihazlara taşınan GitHub araçları (eklentilerin tools.json'u; göç 097, günlük)
        'sevenzip_cache_update',       // başarım ölçümünün 7-Zip ikilileri (göç 107, aylık)
        'smart_cache_update',          // disk SMART okuma aracı smartmontools (Linux deposu + Windows paketi; göç 109, aylık)
    ];

    /** Sistem sahibi mi (yalnız «ankamon» hesabı; başka yöneticiler değil). */
    public static function isOwner(array $user): bool
    {
        return ($user['username'] ?? null) === Auth::ADMIN_USERNAME;
    }

    /** @return list<string> sahibe özel bütün türler: çekirdeğinkiler + eklentilerin owner_only türleri. */
    public static function types(): array
    {
        return array_values(array_unique(array_merge(self::CORE_TYPES, JobTypes::ownerOnlyTypes())));
    }

    /** @return list<string> bu kullanıcıdan gizlenen türler (sahipte boş). */
    public static function hiddenFor(array $user): array
    {
        return self::isOwner($user) ? [] : self::types();
    }

    /** Zamanlama/iş satırı bu kullanıcıya görünür mü ($row['job_type'] ya da $row['type']) — SchedulesApi::rowVisibleTo. */
    public static function rowVisible(array $row, array $user): bool
    {
        return !self::hides((string) ($row['job_type'] ?? $row['type'] ?? ''), $user);
    }

    /** Tür bu kullanıcıya gizli mi. */
    public static function hides(string $type, array $user): bool
    {
        return in_array($type, self::hiddenFor($user), true);
    }

    /** PostgreSQL dizi metni (SQL'de `<> ALL(?::text[])` ile kullanılır; boş dizi her şeyi geçirir). */
    public static function sqlArray(array $types): string
    {
        return '{' . implode(',', array_map(static fn(string $t): string => '"' . addcslashes($t, '"\\') . '"', $types)) . '}';
    }
}
