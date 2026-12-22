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

use Ankamon\Api\PrivacyNoticeApi;

/**
 * Ekran izleme onayının (KVKK bildirimi) sunucudaki TEK kapısı (kullanıcı isteği 2026-12-23): cihaz ekranını gösteren her yol
 * need() çağırır — canlı ekran, ses, kamera, mikrofon (AuthApi::screen), ekran görüntüsü alma ve ekranı başka bilgisayara
 * aktarma (JobsApi::spec), alınmış görüntüler (ScreenshotsApi) ve toplu indirmeleri (StorageExportApi). Onay kişiseldir: hesaba bağlıdır,
 * yöneticininki dahil hiç kimsenin onayı başkasına sayılmaz (PrivacyNoticeApi, göç 128). Arayüzdeki eşi: ui.devices.EkranIzlemeKvkk.
 *
 * Ekran gösteren yeni bir uç eklenince: burayı çağır; ekranı "screen" dışında bir yetki açıyorsa onu VIEW_FEATURES'a (ve arayüzdeki
 * eşine) ekle ki o yetkinin sahibi onay bölümünü de görebilsin.
 */
final class ScreenConsent
{
    /**
     * Cihaz ekranı gösterebilen yetkiler; biri olan kullanıcı kendi onayını Ayarlar ▸ Cihaz erişimi ▸ Ekran izleme'den verebilir.
     * logs: Oturumlar ▸ Zaman çizelgesi'ndeki ekran görüntüleri; logs.manage: Disk kullanımı ▸ Ekran görüntüleri ▸ indirme.
     */
    public const VIEW_FEATURES = ['screen', 'logs', 'logs.manage'];

    /** @param array<string,mixed> $user */
    public static function accepted(array $user): bool
    {
        return PrivacyNoticeApi::acceptedAt((int) $user['id'], PrivacyNoticeApi::SCREEN_MONITORING) !== null;
    }

    /** Kullanıcı bildirimi kendisi onaylamadıysa 403. @param array<string,mixed> $user */
    public static function need(array $user): void
    {
        if (!self::accepted($user)) {
            throw ApiError::forbidden('Ekran izleme bildirimini onaylamadınız (Ayarlar ▸ Cihaz erişimi ▸ Ekran izleme).');
        }
    }
}
