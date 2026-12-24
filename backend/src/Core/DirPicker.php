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
 * Dizin seçici yetkisi (kullanıcı isteği 2026-12-24): cihazdaki dizinleri gezip yol seçtiren pencereler (ör. antivirüs
 * «Dizin tara») nginx /dirs-api/ üzerinden dosya servisinin yalnız-okuma /dirs ucunu kullanır (worker files listdirs: yalnız
 * alt dizin adları, dosya yok). Kapıyı dosya yöneticisi yetkisi açar; bir eklenti kendi yetkisini de ekleyebilir
 * (boot.php: DirPicker::allow('antivirus.scan', eklenti etkin mi)) — o yetkiyle tarama yolu seçen kullanıcı dosya yöneticisi yetkisi olmadan
 * da dizinleri görür. Cihaz (varlık grubu, "Yönetme") kapsamı dosya servisinde denetlenir.
 */
final class DirPicker
{
    /** @var array<string, callable|null> yetki => koşul (null = her zaman; ör. eklenti etkin mi — yalnız gerektiğinde sorulur) */
    private static array $features = ['filemanager' => null];

    public static function allow(string $feature, ?callable $when = null): void
    {
        if (preg_match('/^[a-z][a-z0-9_.-]{1,60}$/', $feature) === 1) {
            self::$features[$feature] = $when;
        }
    }

    /** @param array<string, mixed> $user */
    public static function can(array $user): bool
    {
        foreach (self::$features as $feature => $when) {
            if (Auth::can($user, $feature) && ($when === null || $when())) {
                return true;
            }
        }
        return false;
    }
}
