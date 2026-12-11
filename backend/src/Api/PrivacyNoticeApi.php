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
use Ankamon\Core\Db;
use Ankamon\Core\Request;

/**
 * Kişisel verilerin korunması (KVKK) ve yetki uyarı/beyanlarının kullanıcı başına kabul kaydı (göç 100, kullanıcı isteği
 * 2026-12-10/11). «screens-declaration»: Ekranlar görünümüne ilk geçişte istenen sorumluluk ve yetki beyanı
 * (frontend ui.devices.EkranlarKvkkUyarisi); eski «screens» satırları («bir daha gösterme») kabul sayılmaz.
 * Kullanıcı yalnız KENDİ kaydını yazar/siler; hangi uyarıları kapattığı /api/auth/me'nin privacy_notices_dismissed alanıyla gelir.
 * Kayıt ui_prefs'te değil ayrı tabloda tutulur: tercihlerin toptan yazılması/sıfırlanması onu silmesin, kabul anı saklansın.
 */
final class PrivacyNoticeApi
{
    /** Bilinen uyarılar (anahtar → audit hedefi). Yeni uyarı buraya ve arayüzdeki sınıfına eklenir. */
    public const PRIVACY_NOTICE_KEYS = ['screens-declaration' => 'Ekranlar sorumluluk ve yetki beyanı'];

    /**
     * Kullanıcının «bir daha gösterme» dediği uyarıların anahtarları.
     * @return list<string>
     */
    public static function dismissedFor(int $userId): array
    {
        return array_map('strval', array_column(
            Db::all('SELECT notice_key FROM privacy_notice_dismissals WHERE user_id = ? ORDER BY notice_key', [$userId]),
            'notice_key'
        ));
    }

    /**
     * PUT /api/auth/privacy-notice {key, dismissed}: dismissed=true «bir daha gösterme» kaydını yazar (zaman yenilenmez — ilk kabul
     * anı kalır), false siler (uyarı yeniden her açılışta gösterilir). Yanıt güncel liste.
     * @param array<string,mixed> $user
     */
    public function dismiss(Request $request, array $user): array
    {
        $key = $request->input('key');
        if (!is_string($key) || !array_key_exists($key, self::PRIVACY_NOTICE_KEYS)) {
            throw ApiError::badRequest('Bilinmeyen uyarı.');
        }
        $dismissed = $request->input('dismissed', true);
        if (!is_bool($dismissed)) {
            throw ApiError::badRequest('dismissed true ya da false olmalı.');
        }
        if ($dismissed) {
            $added = Db::exec(
                'INSERT INTO privacy_notice_dismissals (user_id, notice_key) VALUES (?, ?) ON CONFLICT (user_id, notice_key) DO NOTHING',
                [$user['id'], $key]
            );
        } else {
            $added = Db::exec('DELETE FROM privacy_notice_dismissals WHERE user_id = ? AND notice_key = ?', [$user['id'], $key]);
        }
        if ($added) {
            // Uyarının okunup «bir daha gösterme» denmesi (ya da geri alınması) işlem kaydında da görünsün.
            Audit::log($user, $request, $dismissed ? 'privacy_notice.dismiss' : 'privacy_notice.restore', self::PRIVACY_NOTICE_KEYS[$key]);
        }
        return ['ok' => true, 'dismissed' => self::dismissedFor((int) $user['id'])];
    }
}
