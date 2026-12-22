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
 * Sistem ▸ Ayarlar bölümlerinin yetkileri (kullanıcı isteği 2026-12-22): her bölüm kendi atomuyla açılır ("settings.<bölüm>"
 * görme, "settings.<bölüm>.manage" değiştirme — config/features.php). Kullanıcı yetkisi olmayan bölümü ne arayüzde görür ne de
 * uçtan okuyup yazabilir.
 *
 * Bu ayarlar bütün tesisi etkiler (cihaz yönetici hesapları, bağlantı onayları, sunucunun ağı); varlık erişimi gruplarla sınırlı
 * kullanıcıda (AssetGroupScope) atom verilmiş olsa da geçmez. Denetim tek yerdedir: Router "settings." düzeyli rotalarda,
 * SettingsApi istek alanı başına buradan sorar; /auth/me aynı kurala göre süzülmüş yetki listesi döner.
 */
final class SettingsAccess
{
    public const PREFIX = 'settings.';

    /** @param array<string,mixed> $user */
    public static function can(array $user, string $feature): bool
    {
        return Auth::can($user, $feature) && !AssetGroupScope::restricted($user);
    }

    /** @param array<string,mixed> $user */
    public static function need(array $user, string $feature): void
    {
        if (!self::can($user, $feature)) {
            throw ApiError::forbidden('Bu ayar için yetkiniz yok.');
        }
    }

    /**
     * Kullanıcının arayüze bildirilen yetkileri: gruplarla sınırlı kullanıcıda geçmeyen Ayarlar atomları çıkarılır.
     * @param array<string,mixed> $user
     * @param list<string> $features
     * @return list<string>
     */
    public static function visible(array $user, array $features): array
    {
        return AssetGroupScope::restricted($user)
            ? array_values(array_filter($features, static fn(string $f) => !str_starts_with($f, self::PREFIX)))
            : $features;
    }
}
