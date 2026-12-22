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
use Ankamon\Core\Auth;
use Ankamon\Core\Db;
use Ankamon\Core\Request;
use Ankamon\Core\ScreenConsent;

/**
 * Kişisel verilerin korunması (KVKK) bildirimlerinin kullanıcı başına onay kaydı (göç 100 tablosu, göç 128). Tek bildirim:
 * ekran izleme. Onay yalnız Ayarlar ▸ Cihaz erişimi ▸ Ekran izleme'den verilir (kullanıcı isteği 2026-12-22; arayüz
 * ui.devices.EkranIzlemeKvkk) ve hesaba bağlıdır: bir kullanıcının onayı başkası için geçmez. Onaysız kullanıcıya ekran
 * bağlantısı açılmaz, ekran görüntüsü alınmaz ve gösterilmez (tek kapı: Core\ScreenConsent). Kullanıcı yalnız KENDİ kaydını
 * yazar ya da geri alır.
 */
final class PrivacyNoticeApi
{
    public const SCREEN_MONITORING = 'screen-monitoring';

    /** Bilinen bildirimler: anahtar → [audit hedefi, onaylayabilmek için bunlardan biri gereken yetkiler]. */
    private const PRIVACY_NOTICES = [self::SCREEN_MONITORING => ['Ekran izleme KVKK bildirimi', ScreenConsent::VIEW_FEATURES]];

    /** Kullanıcının bildirimi onayladığı an (epoch sn); onaylamadıysa null. */
    public static function acceptedAt(int $userId, string $key): ?int
    {
        $at = Db::value(
            'SELECT extract(epoch FROM dismissed_at)::bigint FROM privacy_notice_dismissals WHERE user_id = ? AND notice_key = ?',
            [$userId, $key]
        );
        return $at === null || $at === false ? null : (int) $at;
    }

    /**
     * PUT /api/auth/privacy-notice {key, accepted}: true onayı yazar (ilk onay anı korunur), false geri alır.
     * @param array<string,mixed> $user
     */
    public function save(Request $request, array $user): array
    {
        $key = $request->input('key');
        if (!is_string($key) || !array_key_exists($key, self::PRIVACY_NOTICES)) {
            throw ApiError::badRequest('Bilinmeyen bildirim.');
        }
        [$target, $features] = self::PRIVACY_NOTICES[$key];
        if (!array_filter($features, static fn(string $f): bool => Auth::can($user, $f))) {
            throw ApiError::forbidden();
        }
        $accepted = $request->input('accepted');
        if (!is_bool($accepted)) {
            throw ApiError::badRequest('accepted true ya da false olmalı.');
        }
        $changed = $accepted
            ? Db::exec(
                'INSERT INTO privacy_notice_dismissals (user_id, notice_key) VALUES (?, ?) ON CONFLICT (user_id, notice_key) DO NOTHING',
                [$user['id'], $key]
            )
            : Db::exec('DELETE FROM privacy_notice_dismissals WHERE user_id = ? AND notice_key = ?', [$user['id'], $key]);
        if ($changed) {
            Audit::log($user, $request, $accepted ? 'privacy_notice.accept' : 'privacy_notice.withdraw', $target);
        }
        return ['ok' => true, 'accepted_at' => self::acceptedAt((int) $user['id'], $key)];
    }
}
