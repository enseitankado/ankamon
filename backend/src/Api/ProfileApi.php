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
use Ankamon\Core\Request;
use Ankamon\Core\SessionLock;

/**
 * Kullanıcının kendi profili ve oturum kilidi (kullanıcı isteği 2026-11-27): sağ üstteki kullanıcı menüsü ▸ Profil… /
 * Oturumu kilitle (frontend ui.profile.*). Kilidin kendisi Core\SessionLock'tadır; buradaki uçların kilit durumu/kilitle/kilidi
 * aç olanları 'locked' erişimlidir (kilitliyken de çalışır), ötekiler kilitliyken 423 alır.
 */
final class ProfileApi
{
    /** Ekran zaman aşımı için seçilebilecek en uzun süre (dakika; göç 071 CHECK ile aynı). */
    private const IDLE_MAX_MINUTES = 720;
    /** Dosya yöneticisinde (FileBrowser) yönetici hesabı sayılan adlar — bkz. AuthApi::filemanager. */
    private const RESERVED_USERNAMES = ['admin', 'ankamon-fb-admin', 'root', Auth::OLD_ADMIN_USERNAME];

    /** Kilit durumu (arayüz açılışta ve kilit ekranında sorar). */
    public function lockState(Request $request, array $user): array
    {
        return (SessionLock::current() ?? ['locked' => false]) + [
            'username' => $user['username'],
            'full_name' => $user['full_name'],
            'idle_lock_minutes' => (int) $user['idle_lock_minutes'],
            'idle_grace_seconds' => SessionLock::IDLE_GRACE_SECONDS,
        ];
    }

    /** Oturumu kilitler. reason: manual (menüden) | idle (arayüzün boşta sayacı doldu). */
    public function lock(Request $request, array $user): array
    {
        $reason = $request->input('reason') === 'idle' ? 'idle' : 'manual';
        SessionLock::lock($user, $reason);
        return ['ok' => true, 'locked' => true];
    }

    /** Kilit ekranı: parola doğruysa kilit kalkar; yanlışsa kalan deneme sayısı; sınırda oturum kapatılır (401 + revoked). */
    public function unlock(Request $request, array $user): array
    {
        if (empty($user['locked'])) {
            return ['ok' => true];
        }
        $result = SessionLock::unlock($user, (string) $request->input('password', ''), $request);
        if ($result['ok']) {
            return ['ok' => true];
        }
        if (!empty($result['closed'])) {
            throw new ApiError(401, (string) Auth::revokedNotice(), ['revoked' => true]);
        }
        $left = (int) $result['failures_left'];
        if (!empty($result['wait'])) {
            // Artan bekleme sürüyor (Core\PasswordRetryBackoff): parola denetlenmedi, kalan deneme hakkı azalmadı.
            $blocked = PasswordRetryBackoff::blocked((int) $result['wait']);
            throw new ApiError(429, $blocked->getMessage(), $blocked->extra + ['failures_left' => $left]);
        }
        $retry = (int) ($result['retry_after'] ?? 0);
        if ($retry > 0) {
            header('Retry-After: ' . $retry);
        }
        throw new ApiError(403, "Parola hatalı. Kalan deneme: {$left} — sonra güvenlik için oturum kapatılır."
            . ($retry > 0 ? ' Yeniden denemeden önce ' . PasswordRetryBackoff::text($retry) . ' bekleyin.' : ''),
            ['failures_left' => $left] + ($retry > 0 ? ['retry_after' => $retry] : []));
    }

    public function show(Request $request, array $user): array
    {
        $isOwner = $user['username'] === Auth::ADMIN_USERNAME;
        return [
            'id' => $user['id'],
            'username' => $user['username'],
            'full_name' => $user['full_name'],
            'is_admin' => $user['is_admin'],
            'idle_lock_minutes' => (int) $user['idle_lock_minutes'],
            'idle_max_minutes' => self::IDLE_MAX_MINUTES,
            // Sistem sahibi hesabın adı sabittir: kapsayıcı her açılışta bu adla hesap yoksa yeniden oluşturur (bin/bootstrap.php)
            // ve silinemezlik, bakım kipi kayıt kuralları bu ada bağlıdır.
            'can_rename' => !$isOwner,
            'rename_note' => $isOwner
                ? 'Sistem sahibi hesabın adı (' . Auth::ADMIN_USERNAME . ') değiştirilemez: sunucu her açılışta bu adlı hesabı arar, bulamazsa '
                  . 'kurulum parolasıyla yeniden oluşturur; silinemezlik ve bakım kaydı kuralları da bu ada bağlıdır.'
                : null,
        ];
    }

    /** {full_name?, idle_lock_minutes?, username? + current_password} */
    public function update(Request $request, array $user): array
    {
        $changed = [];
        if ($request->has('full_name')) {
            $name = mb_substr(trim((string) $request->input('full_name')), 0, 120);
            Db::exec('UPDATE users SET full_name = ? WHERE id = ?', [$name, $user['id']]);
            $changed[] = 'full_name';
        }
        if ($request->has('idle_lock_minutes')) {
            $minutes = filter_var($request->input('idle_lock_minutes'), FILTER_VALIDATE_INT);
            if ($minutes === false || $minutes < 0 || $minutes > self::IDLE_MAX_MINUTES) {
                throw ApiError::badRequest('Ekran zaman aşımı 1-' . self::IDLE_MAX_MINUTES . ' dakika olmalı (0 = kapalı).');
            }
            Db::exec('UPDATE users SET idle_lock_minutes = ? WHERE id = ?', [$minutes, $user['id']]);
            $changed[] = 'idle_lock_minutes';
        }
        if ($request->has('username')) {
            $username = strtolower(trim((string) $request->input('username')));
            if ($username !== $user['username']) {
                $this->rename($request, $user, $username);
                $changed[] = 'username';
            }
        }
        if ($changed) {
            Audit::log($user, $request, 'profile.update', (string) $user['username'], ['fields' => $changed]);
        }
        return ['ok' => true];
    }

    private function rename(Request $request, array $user, string $username): void
    {
        if ($user['username'] === Auth::ADMIN_USERNAME) {
            throw ApiError::badRequest('Sistem sahibi hesabın adı değiştirilemez.');
        }
        $hash = (string) Db::value('SELECT password_hash FROM users WHERE id = ?', [$user['id']]);
        if (!password_verify((string) $request->input('current_password', ''), $hash)) {
            throw ApiError::badRequest('Kullanıcı adını değiştirmek için mevcut parolanız gerekli (hatalı).');
        }
        // UsersApi::create ile aynı kural.
        if (!preg_match('/^[a-z0-9][a-z0-9._-]{2,31}$/', $username)) {
            throw ApiError::badRequest('Kullanıcı adı 3-32 karakter olmalı; küçük harf, rakam, nokta, tire içerebilir.');
        }
        if ($username === Auth::ADMIN_USERNAME || in_array($username, self::RESERVED_USERNAMES, true)) {
            throw ApiError::badRequest('Bu kullanıcı adı ayrılmıştır.');
        }
        if (Db::value('SELECT 1 FROM users WHERE username = ? AND id <> ?', [$username, $user['id']])) {
            throw ApiError::badRequest('Bu kullanıcı adı zaten kullanılıyor.');
        }
        Db::exec('UPDATE users SET username = ? WHERE id = ?', [$username, $user['id']]);
        Audit::log($user, $request, 'profile.username', $username, ['old' => $user['username'], 'new' => $username]);
    }

    /** Kullanıcının kendi oturum geçmişi (login_sessions): giriş/çıkış, süre, IP/tarayıcı, çıkış nedeni, kilit sayısı. */
    public function sessions(Request $request, array $user): array
    {
        $days = $request->queryInt('days', 90, 1, 365);
        $rows = Db::all(
            "SELECT ls.id, ls.ip, ls.user_agent, ls.end_reason, ls.end_detail, ls.lock_count,
                    (ls.session_hash = ?) AS current,
                    (extract(epoch FROM ls.started_at) * 1000)::bigint AS started_ts,
                    (extract(epoch FROM ls.last_seen_at) * 1000)::bigint AS last_seen_ts,
                    (extract(epoch FROM ls.ended_at) * 1000)::bigint AS ended_ts,
                    CASE WHEN ls.ended_at IS NOT NULL THEN ls.end_reason
                         WHEN s.id IS NULL THEN coalesce(ls.end_reason, 'revoked')
                         WHEN s.expires_at <= now() THEN 'expired'
                         WHEN s.locked_at IS NOT NULL THEN 'locked'
                         WHEN coalesce(ls.last_seen_at, ls.started_at) < now() - interval '3 minutes' THEN 'gone'
                         ELSE 'open' END AS status,
                    (SELECT count(*) FROM audit_log a WHERE a.login_session_id = ls.id) AS actions
               FROM login_sessions ls
               LEFT JOIN sessions s ON s.id = ls.session_hash
              WHERE ls.user_id = ? AND ls.started_at > now() - make_interval(days => ?)
              ORDER BY ls.started_at DESC LIMIT 1000",
            [$user['session_id'], $user['id'], $days]
        );
        return ['sessions' => $rows];
    }
}
