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

/** Oturum (çerez + sessions tablosu) ve özellik yetkileri. */
final class Auth
{
    public const COOKIE = 'ankamon_sid';
    public const ADMIN_USERNAME = 'ankamon';
    /** Sistem sahibinin 2026-12-01'den önceki adı (açılışta yenisine çevrilir: bin/bootstrap.php). */
    public const OLD_ADMIN_USERNAME = 'etapadmin';
    private const SESSION_HOURS = 12;
    /** Oturum geçmişi (login_sessions, göç 019) bu kadar gün tutulur. */
    private const HISTORY_DAYS = 365;

    /** Bu istekte başlatılan oturumun login_sessions kimliği (giriş kaydı için; bkz. Audit::log). */
    private static ?int $startedLoginSession = null;

    /**
     * Çerezdeki oturumun sahibi; oturum yoksa ya da KİLİTLİYSE null (kullanıcı isteği 2026-11-27 — bkz. SessionLock: kilitli
     * oturumla bütün uçlar ve nginx yetki uçları reddedilir; Router kilidi SessionLock::current() ile 423'e çevirir).
     * @param bool $allowLocked kilitli oturum da kabul edilir (yalnız kilit durumu/kilitle/kilidi aç ve çıkış uçları)
     * @return array<string,mixed>|null
     */
    public static function user(bool $allowLocked = false): ?array
    {
        $token = $_COOKIE[self::COOKIE] ?? '';
        if (!is_string($token) || $token === '') {
            return null;
        }
        $row = Db::one(
            'SELECT u.id, u.username, u.full_name, u.is_admin, u.theme, to_json(u.features) AS features,
                    u.nav_order, u.screen_order, u.ui_prefs,
                    s.id AS session_id, s.expires_at < now() + interval \'6 hours\' AS renew,
                    s.privileged_until > now() AS priv_active,
                    ls.id AS login_session_id,
                    (ls.last_seen_at IS NULL OR ls.last_seen_at < now() - interval \'1 minute\') AS seen_stale,
                    s.locked_at, s.lock_reason, s.unlock_failures, u.idle_lock_minutes,
                    extract(epoch FROM now() - s.last_action_at) AS action_age
             FROM sessions s JOIN users u ON u.id = s.user_id
             LEFT JOIN login_sessions ls ON ls.session_hash = s.id
             WHERE s.id = ? AND s.expires_at > now() AND u.is_active',
            [hash('sha256', $token)]
        );
        if ($row === null) {
            return null;
        }
        if ($row['login_session_id'] !== null && $row['seen_stale']) {
            // "Son etkinlik" (Kullanıcılar ▸ Oturumlar): dakikada en çok bir yazma. Kilitliyken de (sekme açık).
            Db::exec('UPDATE login_sessions SET last_seen_at = now() WHERE id = ?', [$row['login_session_id']]);
        }
        // Oturum kilidi / ekran zaman aşımı (kullanıcı isteği 2026-11-27): kilitliyken oturum uzamaz.
        $locked = SessionLock::evaluate($row);
        if ($locked && !$allowLocked) {
            return null;
        }
        if ($row['renew'] && !$locked) {
            // Kullanıldıkça uzayan oturum.
            Db::exec('UPDATE sessions SET expires_at = now() + make_interval(hours => ?) WHERE id = ?',
                [self::SESSION_HOURS, $row['session_id']]);
            self::setCookie($token);
        }
        $row['locked'] = $locked;
        // Ayrıcalıklı kip (bkz. Core\PrivilegedMode): yalnız doğru sırrı girip süresi (privileged_until) dolmamış oturum
        // ayrıcalıklıdır; kilitli oturum asla. Karar istemciden gelen hiçbir şeye değil, bu sunucu durumuna dayanır.
        // Yalnız sistem sahibinin oturumu (kullanıcı isteği 2026-12-23): başka hesapta privileged_until kalmış olsa da sayılmaz.
        $row['privileged'] = !$locked && $row['username'] === self::ADMIN_USERNAME
            && in_array($row['priv_active'] ?? null, [true, 't', 1, '1'], true);
        unset($row['priv_active']);
        unset($row['locked_at'], $row['unlock_failures'], $row['action_age']);
        $row['login_session_id'] = $row['login_session_id'] === null ? null : (int) $row['login_session_id'];
        unset($row['seen_stale']);
        $row['features'] = json_decode((string) $row['features'], true) ?: [];
        $row['nav_order'] = json_decode((string) $row['nav_order'], true) ?: [];
        $row['screen_order'] = json_decode((string) $row['screen_order'], true) ?: [];
        $row['ui_prefs'] = json_decode((string) $row['ui_prefs'], true) ?: [];
        unset($row['renew']);
        return $row;
    }

    /**
     * Bir kullanıcının açık oturumlarını hemen kapatır (kullanıcı isteği 2026-11-26: yönetici parolasını değiştirince, hesabı devre
     * dışı bırakınca ya da silince). Önce oturum geçmişine neden yazılır (login_sessions.end_detail "<neden>|<yönetici>", göç
     * 064), sonra sessions satırları silinir — karşı uçtaki tarayıcının sonraki isteği (alt çubuk saniyede bir sorar) 401 alır ve
     * revokedNotice() iletisini gösterir. @param string $reason password | disabled | deleted | admin (yönetici yalnız oturumu kapattı)
     * @param string|null $keepSessionId bu oturum kapatılmaz (yöneticinin kendi parolasını değiştirdiği oturum)
     * @param string|null $ip verilirse yalnız bu adresteki oturumlar (kullanıcı isteği 2026-12-25)
     * @return int kapatılan oturum sayısı
     */
    public static function revokeUserSessions(int $userId, string $reason, string $by, ?string $keepSessionId = null, ?string $ip = null): int
    {
        // Geçmiş satırı arayüz ilk yoklamayı yapınca açılır (LoginSessionsApi::active): henüz yoksa burada açılır ki neden yazılsın.
        Db::exec("INSERT INTO login_sessions (session_hash, user_id, username, ip, user_agent, started_at, last_seen_at, expires_at,
                                              ended_at, end_reason, end_detail)
                  SELECT s.id, s.user_id, u.username, s.ip, s.user_agent, s.created_at, s.created_at, s.expires_at, now(), 'revoked', ?
                    FROM sessions s JOIN users u ON u.id = s.user_id
                   WHERE s.user_id = ? AND s.id IS DISTINCT FROM ? AND (?::text IS NULL OR s.ip = ?::text)
                  ON CONFLICT (session_hash) DO UPDATE
                     SET end_reason = 'revoked', end_detail = excluded.end_detail, ended_at = now()
                   WHERE login_sessions.ended_at IS NULL",
            [$reason . '|' . $by, $userId, $keepSessionId, $ip, $ip]);
        return Db::exec('DELETE FROM sessions WHERE user_id = ? AND id IS DISTINCT FROM ? AND (?::text IS NULL OR ip = ?::text)',
            [$userId, $keepSessionId, $ip, $ip]);
    }

    /**
     * Çerezdeki oturum yönetici tarafından kapatıldıysa (revokeUserSessions) kullanıcıya gösterilecek ileti; değilse null.
     * Yalnız son 24 saatte kapatılanlar (eski sekme günler sonra açılınca yine söylemesin).
     */
    public static function revokedNotice(): ?string
    {
        $token = $_COOKIE[self::COOKIE] ?? '';
        if (!is_string($token) || $token === '') {
            return null;
        }
        $row = Db::one("SELECT end_detail FROM login_sessions WHERE session_hash = ? AND end_reason IN ('revoked', 'lock_failed')
                         AND end_detail IS NOT NULL AND ended_at > now() - interval '1 day'", [hash('sha256', $token)]);
        if ($row === null) {
            return null;
        }
        [$reason, $by] = array_pad(explode('|', (string) $row['end_detail'], 2), 2, '');
        $who = $by !== '' ? " ({$by})" : '';
        return match ($reason) {
            'password' => "Parolanız bir yönetici{$who} tarafından değiştirildi; bu oturum kapatıldı. Yeni parolanızla yeniden giriş yapın.",
            'disabled' => "Hesabınız bir yönetici{$who} tarafından devre dışı bırakıldı; bu oturum kapatıldı.",
            'deleted' => "Hesabınız bir yönetici{$who} tarafından silindi; bu oturum kapatıldı.",
            // Kontrollü kapatma (Sistem ▸ Kapat, kullanıcı isteği 2026-12-09): geri sayım bitince kapatma yürütücüsü
            // (worker/ankamon/shutdown) kapatanınki dışındaki bütün oturumları bu nedenle kapatır.
            'shutdown' => "Ankamon bir yönetici{$who} tarafından kapatıldığı için bu oturum kapatıldı. Ankamon yeniden açıldığında "
                . 'giriş yapabilirsiniz.',
            // Kilit ekranında art arda hatalı parola (SessionLock::unlock, kullanıcı isteği 2026-11-27).
            'lock_failed' => 'Kilit ekranında ' . SessionLock::MAX_UNLOCK_FAILURES
                . ' kez hatalı parola girildi; güvenlik için oturum kapatıldı. Yeniden giriş yapın.',
            default => "Oturumunuz bir yönetici{$who} tarafından kapatıldı.",
        };
    }

    /** @param array<string,mixed> $user */
    public static function can(array $user, string $feature): bool
    {
        return $user['is_admin'] || in_array(self::feature($feature), $user['features'], true);
    }

    /**
     * Oturum şu an ayrıcalıklı kipte mi ("godmode"; bkz. Core\PrivilegedMode). is_admin'den BAĞIMSIZDIR: godmode'da
     * olmayan yönetici de ayrıcalıklı değildir (gizli cihazları o da yönetilemez görür). Auth::user hesaplar.
     * @param array<string,mixed>|null $user
     */
    public static function privileged(?array $user): bool
    {
        return !empty($user['privileged']);
    }

    /**
     * Eski yetki adını yenisine çevirir (terim geçişi 2026-11-12: "boards…" → "devices…", bkz. göç 053). Eklentiler
     * (ext/<ad>/features.php, feature_deps.php, Auth::can çağrıları) eski adı kullanmaya devam edebilir.
     */
    public static function feature(string $feature): string
    {
        return preg_match('/^boards(\.|$)/', $feature) ? 'devices' . substr($feature, 6) : $feature;
    }

    public static function start(int $userId, Request $request): void
    {
        // Aynı tarayıcı çıkış yapmadan yeniden giriş yapıyorsa eski belirteç burada biter ('replaced', göç
        // 021): çerez yenisiyle değişeceğinden eskisi bir daha kullanılamaz — yoksa 12 sa "açık" kalıp oturum
        // geçmişinde aynı kişinin art arda açık kayıtları birikiyordu (kullanıcı bildirdi).
        $old = $_COOKIE[self::COOKIE] ?? '';
        if (is_string($old) && $old !== '') {
            Db::exec("UPDATE login_sessions SET end_reason = 'replaced', ended_at = now() WHERE session_hash = ? AND ended_at IS NULL",
                [hash('sha256', $old)]);
            Db::exec('DELETE FROM sessions WHERE id = ?', [hash('sha256', $old)]);
        }
        $token = bin2hex(random_bytes(32));
        Db::exec(
            'INSERT INTO sessions (id, user_id, expires_at, ip, user_agent)
             VALUES (?, ?, now() + make_interval(hours => ?), ?, ?)',
            [hash('sha256', $token), $userId, self::SESSION_HOURS, $request->ip(),
             mb_substr($request->header('User-Agent'), 0, 250)]
        );
        Db::exec('DELETE FROM sessions WHERE expires_at < now()');
        $id = Db::value('SELECT id FROM login_sessions WHERE session_hash = ?', [hash('sha256', $token)]);
        self::$startedLoginSession = $id === null ? null : (int) $id;
        Db::exec('DELETE FROM login_sessions WHERE started_at < now() - make_interval(days => ?) AND ended_at IS NOT NULL',
            [self::HISTORY_DAYS]);
        self::setCookie($token);
    }

    /** Bu istekte Auth::start ile açılan oturumun login_sessions kimliği (yoksa null). */
    public static function startedLoginSession(): ?int
    {
        return self::$startedLoginSession;
    }

    public static function end(): void
    {
        $token = $_COOKIE[self::COOKIE] ?? '';
        if (is_string($token) && $token !== '') {
            // Önce neden yazılır: silme tetikleyicisi (göç 019) boş nedeni "revoked/expired" sayar.
            Db::exec("UPDATE login_sessions SET end_reason = 'logout', ended_at = now() WHERE session_hash = ? AND ended_at IS NULL",
                [hash('sha256', $token)]);
            Db::exec('DELETE FROM sessions WHERE id = ?', [hash('sha256', $token)]);
        }
        setcookie(self::COOKIE, '', ['expires' => 1, 'path' => '/', 'httponly' => true, 'samesite' => 'Lax']);
    }

    private static function setCookie(string $token): void
    {
        setcookie(self::COOKIE, $token, [
            'expires' => time() + self::SESSION_HOURS * 3600,
            'path' => '/',
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
    }
}
