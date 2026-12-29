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
 * Oturum kilidi ve ekran zaman aşımı (kullanıcı isteği 2026-11-27; göç 071).
 *
 * Kilit sunucudadır: sessions.locked_at doluysa Auth::user() o oturumu (kilit açma/çıkış gibi 'locked' erişimli uçlar dışında)
 * TANIMAZ — Router 423 döner, nginx yetki uçları (auth_request: ekran, terminal, dosya yöneticisi, Grafana…) 401 alır, açık
 * WebSocket'leri köprüler keser (worker ankamon/session_lock_guard.py aynı ölçütü okur). Tarayıcıda kilit ekranını gizlemek ya da
 * çerezi curl ile kullanmak bu yüzden işe yaramaz. Tek istisna: kilitliyken sürmesi istenen eklenti akışı (ExtScreenKinds
 * «runs_while_locked», kullanıcı isteği 2026-12-29) — kilitlenmeden önce açtığı bağlantıyı sürdürür, yenisini açamaz.
 *
 * Ekran zaman aşımı (users.idle_lock_minutes, 0 = kapalı) da sunucuda uygulanır: ölçüt sessions.last_action_at — yalnız KULLANICI
 * kaynaklı etkinlikle ilerler. Arayüz her isteğe son fare/klavye/dokunma etkinliğinin yaşını (ms) INPUT_AGE_HEADER ile koyar;
 * arka plan yoklamaları (alt çubuk, sayfa tazeleme) kullanıcı dokunmadıkça eski yaşı taşır ve süreyi uzatmaz. Arayüzün kendi boşta
 * sayacı kilidi süre dolunca hemen ister; sunucu sınırı (süre + IDLE_GRACE_SECONDS) arayüz çalışmasa da (sekme kısılmış, betik
 * değiştirilmiş) kesin sınırdır.
 */
final class SessionLock
{
    /** Kilit ekranında bu kadar hatalı paroladan sonra oturum tamamen kapatılır (kaba kuvvet koruması). */
    public const MAX_UNLOCK_FAILURES = 5;
    /** Sunucu sınırı arayüz sayacından bu kadar sonra devreye girer (yoklama aralığı, saat kayması payı). */
    public const IDLE_GRACE_SECONDS = 60;
    /** Arayüzün bildirdiği son kullanıcı etkinliğinin yaşı (ms). */
    public const INPUT_AGE_HEADER = 'X-Ankamon-Input-Age';
    /** Bundan eski etkinlik bildirimi yok sayılır (yoklama kullanıcı dokunmadan süreyi uzatamasın). */
    private const INPUT_AGE_MAX_MS = 60000;
    /** last_action_at en çok bu aralıkla yazılır (her istekte değil). */
    private const ACTION_WRITE_SECONDS = 10;

    /** Bu istekteki kilitli oturumun bilgisi (Router 423 gövdesi için); kilitli değilse null. @var array<string,mixed>|null */
    private static ?array $locked = null;

    /** @return array<string,mixed>|null */
    public static function current(): ?array
    {
        return self::$locked;
    }

    /**
     * Auth::user() satırını değerlendirir: süre dolduysa kilitler, değilse kullanıcı etkinliğini işler.
     * Satırda beklenen alanlar: session_id, login_session_id, locked_at, lock_reason, idle_lock_minutes, action_age.
     * @param array<string,mixed> $row
     * @return bool oturum kilitli mi
     */
    public static function evaluate(array $row): bool
    {
        self::$locked = null;
        $locked = $row['locked_at'] !== null;
        $idle = (int) $row['idle_lock_minutes'];
        $actionAge = (float) $row['action_age'];
        if (!$locked && $idle > 0 && $actionAge > $idle * 60 + self::IDLE_GRACE_SECONDS) {
            // Sunucu sınırı: kullanıcı süre boyunca hiçbir şeye dokunmadı (yoklamalar sayılmaz).
            $locked = self::lock($row, 'idle_server');
            $row['lock_reason'] = 'idle_server';
        }
        if ($locked) {
            self::$locked = [
                'locked' => true,
                'username' => $row['username'],
                'full_name' => $row['full_name'],
                'reason' => $row['lock_reason'],
                'failures_left' => max(0, self::MAX_UNLOCK_FAILURES - (int) ($row['unlock_failures'] ?? 0)),
                // Hatalı parola beklemesi sürüyorsa kalan saniye (sayfa yeniden yüklense de kilit ekranı geri sayımı sürdürür).
                'retry_after' => PasswordRetryBackoff::remaining(
                    PasswordRetryBackoff::keys((string) $row['username'], (new Request())->ip(), false)),
            ];
            return true;
        }
        $header = $_SERVER['HTTP_' . strtoupper(str_replace('-', '_', self::INPUT_AGE_HEADER))] ?? '';
        if (is_string($header) && ctype_digit($header) && (int) $header < self::INPUT_AGE_MAX_MS) {
            $age = (int) $header / 1000;
            if ($actionAge - $age > self::ACTION_WRITE_SECONDS) {
                Db::exec('UPDATE sessions SET last_action_at = now() - make_interval(secs => ?) WHERE id = ?',
                    [$age, $row['session_id']]);
            }
        }
        return false;
    }

    /**
     * Oturumu kilitler (zaten kilitliyse dokunmaz). @param string $reason manual | idle (arayüz sayacı) | idle_server
     * @param array<string,mixed> $user Auth::user() satırı (session_id, login_session_id, id, username)
     * @return bool kilitli (her durumda true)
     */
    public static function lock(array $user, string $reason): bool
    {
        $changed = Db::value("UPDATE sessions SET locked_at = now(), lock_reason = ?, unlock_failures = 0
                               WHERE id = ? AND locked_at IS NULL RETURNING 1", [$reason, $user['session_id']]);
        if ($changed) {
            Db::exec('UPDATE login_sessions SET lock_count = lock_count + 1, locked_at = now() WHERE session_hash = ?',
                [$user['session_id']]);
            Audit::log($user, new Request(), 'session.lock', '', ['reason' => $reason]);
        }
        return true;
    }

    /**
     * Bir kullanıcının açık oturumlarını yönetici adına kilitler (kullanıcı isteği 2026-12-25): karşı uçtaki tarayıcı sonraki
     * isteğinde 423 alır ve kilit ekranını açar; oturum kapanmaz, kullanıcı kendi parolasıyla sürdürür. Kilitli olana dokunulmaz.
     * Denetim kaydını çağıran yazar (işlemi yapan kilitlenen değil, yöneticidir).
     * @param string|null $ip verilirse yalnız bu adresteki oturumlar
     * @param string|null $keepSessionId bu oturum kilitlenmez (yöneticinin kendisi)
     * @return int kilitlenen oturum sayısı
     */
    public static function lockUserSessions(int $userId, ?string $ip = null, ?string $keepSessionId = null): int
    {
        return Db::transaction(static function () use ($userId, $ip, $keepSessionId): int {
            $ids = array_column(Db::all(
                "UPDATE sessions SET locked_at = now(), lock_reason = 'admin', unlock_failures = 0
                  WHERE user_id = ? AND locked_at IS NULL AND expires_at > now() AND (?::text IS NULL OR ip = ?::text)
                    AND id IS DISTINCT FROM ? RETURNING id",
                [$userId, $ip, $ip, $keepSessionId]), 'id');
            if ($ids) {
                Db::exec('UPDATE login_sessions SET lock_count = lock_count + 1, locked_at = now() WHERE session_hash = ANY(?::text[])',
                    [Db::textArray($ids)]);
            }
            return count($ids);
        });
    }

    /**
     * Kilit ekranındaki parola denemesi. Doğruysa kilit kalkar; yanlışsa sayaç artar, MAX_UNLOCK_FAILURES'ta oturum kapatılır.
     * Artan bekleme (kullanıcı isteği 2026-12-07): giriş ekranıyla aynı sayaç (kullanıcı adı + adres — Core\PasswordRetryBackoff);
     * ilk 3 hata serbest, sonra her hata beklemeyi iki katına çıkarır. Bekleme sürerken gelen deneme parolası denetlenmeden ve
     * kapatma sayacına eklenmeden reddedilir (wait).
     * @param array<string,mixed> $user Auth::user(true) satırı
     * @return array{ok:bool, closed?:bool, failures_left?:int, wait?:int, retry_after?:int}
     */
    public static function unlock(array $user, string $password, Request $request): array
    {
        $keys = PasswordRetryBackoff::keys((string) $user['username'], $request->ip(), false);
        $wait = PasswordRetryBackoff::remaining($keys);
        if ($wait > 0) {
            $used = (int) Db::value('SELECT unlock_failures FROM sessions WHERE id = ?', [$user['session_id']]);
            return ['ok' => false, 'wait' => $wait, 'failures_left' => max(0, self::MAX_UNLOCK_FAILURES - $used)];
        }
        $hash = (string) Db::value('SELECT password_hash FROM users WHERE id = ?', [$user['id']]);
        if ($password !== '' && password_verify($password, $hash)) {
            PasswordRetryBackoff::clear((string) $user['username'], $request->ip());
            Db::exec('UPDATE sessions SET locked_at = NULL, lock_reason = NULL, unlock_failures = 0, last_action_at = now()
                      WHERE id = ?', [$user['session_id']]);
            Db::exec('UPDATE login_sessions SET locked_at = NULL WHERE session_hash = ?', [$user['session_id']]);
            Audit::log($user, $request, 'session.unlock');
            return ['ok' => true];
        }
        $failures = (int) Db::value('UPDATE sessions SET unlock_failures = unlock_failures + 1 WHERE id = ? RETURNING unlock_failures',
            [$user['session_id']]);
        Audit::log($user, $request, 'session.unlock_failed', '', ['failures' => $failures]);
        $retry = PasswordRetryBackoff::fail($keys);
        if ($failures >= self::MAX_UNLOCK_FAILURES) {
            // Önce neden yazılır (silme tetikleyicisi boş nedeni 'revoked' sayar); geçmiş satırı yoksa açılır.
            Db::exec("INSERT INTO login_sessions (session_hash, user_id, username, ip, user_agent, started_at, last_seen_at, expires_at,
                                                  ended_at, end_reason, end_detail)
                      SELECT s.id, s.user_id, ?, s.ip, s.user_agent, s.created_at, now(), s.expires_at, now(), 'lock_failed', 'lock_failed|'
                        FROM sessions s WHERE s.id = ?
                      ON CONFLICT (session_hash) DO UPDATE
                         SET end_reason = 'lock_failed', end_detail = 'lock_failed|', ended_at = now(), locked_at = NULL
                       WHERE login_sessions.ended_at IS NULL",
                [$user['username'], $user['session_id']]);
            Audit::log($user, $request, 'session.lock_closed', '', ['failures' => $failures]);
            Db::exec('DELETE FROM sessions WHERE id = ?', [$user['session_id']]);
            return ['ok' => false, 'closed' => true];
        }
        return ['ok' => false, 'failures_left' => self::MAX_UNLOCK_FAILURES - $failures, 'retry_after' => $retry];
    }
}
