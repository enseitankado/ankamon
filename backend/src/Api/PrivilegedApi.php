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
use Ankamon\Core\PasswordRetryBackoff;
use Ankamon\Core\PrivilegedMode;
use Ankamon\Core\Request;

/**
 * Ayrıcalıklı kip ("godmode") — oturuma bağlı, süreli yükseltme (bkz. Core\PrivilegedMode, göç 105).
 *
 * Yetkinin kaynağı SUNUCUDADIR: unlock, girilen sırrı kuruluma özel karmayla (privileged_secret) doğrular ve başarılıysa
 * BU oturumun sessions.privileged_until'ini ileri alır. İstemci bu durumu ne görür ne değiştirebilir — "ayrıcalıklıyım"
 * iddiası istemciden kabul edilmez (yoksa herkes gizli cihazları açabilirdi). Eklenti (kullanıcının girdiği sırla) bu ucu
 * çağırır; godmode arayüzünü sunucunun yanıtına göre açar. Süre dolunca oturum kendiliğinden ayrıcalıksızlaşır.
 */
final class PrivilegedApi
{
    /** PasswordRetryBackoff anahtarı için sözde kullanıcı adı (gerçek bir hesap değil). */
    private const THROTTLE_USER = '#godmode';
    private const MIN_SECRET_LEN = 6;

    /** GET /api/privileged — eklentinin durum sorgusu: ayrıcalıklı mıyım, sır kurulu mu, kalan süre. */
    public function status(Request $request, array $user): array
    {
        $until = Db::value('SELECT extract(epoch FROM privileged_until)::bigint FROM sessions WHERE id = ? AND privileged_until > now()',
            [$user['session_id']]);
        return [
            'active' => Auth::privileged($user),
            'configured' => (bool) Db::value('SELECT 1 FROM privileged_secret WHERE id'),
            'until' => $until === null ? null : (int) $until,
            'ttl_minutes' => PrivilegedMode::TTL_MINUTES,
        ];
    }

    /** POST /api/privileged/unlock {secret} — sırrı doğrular ve bu oturumu TTL_MINUTES boyunca ayrıcalıklı yapar. */
    public function unlock(Request $request, array $user): array
    {
        // Yalnız sistem sahibi (ankamon) açabilir (kullanıcı isteği 2026-12-23); yükseltme yalnız BU oturuma (bu tarayıcıdaki
        // girişe — sessions satırı) yazılır, aynı anda başka yerden bağlı ankamon oturumları etkilenmez.
        self::ownerOnly($user);
        $keys = PasswordRetryBackoff::keys(self::THROTTLE_USER, $request->ip());
        $wait = PasswordRetryBackoff::remaining($keys);
        if ($wait > 0) {
            throw PasswordRetryBackoff::blocked($wait);
        }
        $secret = (string) $request->input('secret', '');
        $hash = (string) Db::value('SELECT secret_hash FROM privileged_secret WHERE id');
        // Sır kurulmadıysa da sabit bir doğrulama yapılır (zamanlama farkı sızdırmasın) ve generic hata döner.
        $ok = $hash !== '' && $secret !== '' && password_verify($secret, $hash);
        if (!$ok) {
            // Audit'e sır yazılmaz; yalnız başarısız deneme.
            Audit::log($user, $request, 'privileged.unlock.failed', (string) $user['username']);
            $wait = PasswordRetryBackoff::fail($keys);
            $message = 'Geçersiz.';
            if ($wait > 0) {
                header('Retry-After: ' . $wait);
                throw new ApiError(403, $message . ' Çok sayıda hatalı deneme: ' . PasswordRetryBackoff::text($wait) . ' bekleyin.',
                    ['retry_after' => $wait]);
            }
            throw new ApiError(403, $message);
        }
        PasswordRetryBackoff::clear(self::THROTTLE_USER, $request->ip());
        Db::exec('UPDATE sessions SET privileged_until = now() + make_interval(mins => ?) WHERE id = ?',
            [PrivilegedMode::TTL_MINUTES, $user['session_id']]);
        Audit::log($user, $request, 'privileged.unlock', (string) $user['username']);
        $until = (int) Db::value('SELECT extract(epoch FROM privileged_until)::bigint FROM sessions WHERE id = ?', [$user['session_id']]);
        return ['active' => true, 'until' => $until, 'ttl_minutes' => PrivilegedMode::TTL_MINUTES];
    }

    /** Ayrıcalıklı kipi yalnız sistem sahibi (Auth::ADMIN_USERNAME) kullanır; ötekine sıradan «yasak». */
    private static function ownerOnly(array $user): void
    {
        if ((string) ($user['username'] ?? '') !== Auth::ADMIN_USERNAME) {
            throw ApiError::forbidden();
        }
    }

    /** POST /api/privileged/lock — bu oturumun ayrıcalığını hemen bitirir. */
    public function lock(Request $request, array $user): array
    {
        Db::exec('UPDATE sessions SET privileged_until = NULL WHERE id = ?', [$user['session_id']]);
        Audit::log($user, $request, 'privileged.lock', (string) $user['username']);
        return ['active' => false];
    }

    /**
     * POST /api/privileged/secret {password, secret} — ayrıcalıklı kip sırrını kurar/değiştirir. YALNIZ sistem sahibi
     * (ankamon) ve kendi hesap parolasıyla; böylece ele geçmiş bir admin oturumu sırrı parola olmadan değiştiremez.
     */
    public function setSecret(Request $request, array $user): array
    {
        if ((string) $user['username'] !== Auth::ADMIN_USERNAME) {
            throw ApiError::forbidden('Ayrıcalıklı kip sırrını yalnız ' . Auth::ADMIN_USERNAME . ' hesabı ayarlayabilir.');
        }
        // Sahibin kendi hesap parolasıyla kimliğini doğrula (hız sınırı AuthApi::checkPassword'te).
        AuthApi::checkPassword($request, Auth::ADMIN_USERNAME, (string) $request->input('password', ''), 403);
        $secret = (string) $request->input('secret', '');
        if (mb_strlen($secret) < self::MIN_SECRET_LEN) {
            throw ApiError::badRequest('Sır en az ' . self::MIN_SECRET_LEN . ' karakter olmalı.');
        }
        Db::exec(
            'INSERT INTO privileged_secret (id, secret_hash, updated_by) VALUES (true, ?, ?)
             ON CONFLICT (id) DO UPDATE SET secret_hash = EXCLUDED.secret_hash, updated_by = EXCLUDED.updated_by, updated_at = now()',
            [password_hash($secret, PASSWORD_DEFAULT), $user['id']]
        );
        Audit::log($user, $request, 'privileged.secret.set', (string) $user['username']);
        return ['ok' => true];
    }
}
