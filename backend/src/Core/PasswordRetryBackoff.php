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
 * Hatalı parola sonrası artan bekleme (kullanıcı isteği 2026-12-07; göç 086): giriş ekranında, kilit ekranında ve giriş ekranındaki
 * «İstemci ekle» parolasında ilk FREE_ATTEMPTS hata serbesttir; sonraki her hata bekleme süresini iki katına çıkarır
 * (5 sn, 10 sn, 20 sn, 40 sn … en çok MAX_SECONDS). Bekleme sürerken gelen deneme parolası denetlenmeden reddedilir ve sayaca
 * eklenmez (429 + retry_after + Retry-After başlığı); arayüz kalan süreyi saniye saniye geri sayar (ui.PasswordRetryWait).
 *
 * Sayaç kullanıcı adı + istemci adresi başınadır: başka adresten yapılan denemeler gerçek kullanıcının sayacını büyütmez. Aynı
 * adresten farklı kullanıcı adlarıyla deneme (parola püskürtme) ayrıca adres anahtarıyla sayılır (ilk IP_FREE_ATTEMPTS serbest).
 */
final class PasswordRetryBackoff
{
    /** Beklemesiz deneme sayısı (kullanıcı isteği: ilk 3 denemede uygulanmaz). */
    public const FREE_ATTEMPTS = 3;
    /** Adres anahtarında (bütün kullanıcı adları) beklemesiz hata sayısı. */
    public const IP_FREE_ATTEMPTS = 10;
    /** İlk bekleme (sn); her yeni hatada iki katı. */
    public const BASE_SECONDS = 5;
    /** En uzun bekleme (sn). */
    public const MAX_SECONDS = 1800;
    /** Bu kadar süre hata gelmeyen anahtar sıfırdan sayar (sn). */
    private const FORGET_SECONDS = 3600;

    /**
     * Denenecek anahtarlar: [anahtar => beklemesiz hata sayısı].
     * @param bool $withIp adres anahtarı da sayılsın mı (kullanıcı adının değişebildiği giriş ekranı; kilit ekranında ad sabittir)
     * @return array<string,int>
     */
    public static function keys(string $username, string $ip, bool $withIp = true): array
    {
        $keys = ['user:' . mb_substr(strtolower($username), 0, 120) . '|' . $ip => self::FREE_ATTEMPTS];
        if ($withIp && $ip !== '') {
            $keys['ip:' . $ip] = self::IP_FREE_ATTEMPTS;
        }
        return $keys;
    }

    /** n. hatadan sonraki bekleme (sn); serbest hatalarda 0. */
    public static function delayAfter(int $failures, int $free = self::FREE_ATTEMPTS): int
    {
        if ($failures < $free) {
            return 0;
        }
        $exp = min(30, $failures - $free);
        return (int) min(self::MAX_SECONDS, self::BASE_SECONDS * (2 ** $exp));
    }

    /** Anahtarların en uzun kalan beklemesi (sn, yukarı yuvarlanır); bekleme yoksa 0. @param array<string,int> $keys */
    public static function remaining(array $keys): int
    {
        if (!$keys) {
            return 0;
        }
        $secs = Db::value(
            'SELECT ceil(EXTRACT(EPOCH FROM max(blocked_until) - now())) FROM auth_password_backoff
             WHERE key = ANY(?::text[]) AND blocked_until > now()',
            [self::pgArray(array_keys($keys))]
        );
        return max(0, (int) ($secs ?? 0));
    }

    /**
     * Hatalı denemeyi işler: her anahtarın sayacı artar, bekleme gerekiyorsa bitiş anı yazılır.
     * @param array<string,int> $keys
     * @return int bundan sonraki en uzun bekleme (sn; 0 = hemen yeniden denenebilir)
     */
    public static function fail(array $keys): int
    {
        Db::exec('DELETE FROM auth_password_backoff WHERE last_failure_at < now() - make_interval(secs => ?)
                    AND (blocked_until IS NULL OR blocked_until < now())', [self::FORGET_SECONDS]);
        $wait = 0;
        foreach ($keys as $key => $free) {
            $failures = (int) Db::value(
                'INSERT INTO auth_password_backoff AS b (key, failures, last_failure_at) VALUES (?, 1, now())
                 ON CONFLICT (key) DO UPDATE SET failures = b.failures + 1, last_failure_at = now()
                 RETURNING failures',
                [$key]
            );
            $delay = self::delayAfter($failures, $free);
            if ($delay > 0) {
                Db::exec('UPDATE auth_password_backoff SET blocked_until = now() + make_interval(secs => ?) WHERE key = ?',
                    [$delay, $key]);
                $wait = max($wait, $delay);
            }
        }
        return $wait;
    }

    /** Doğru paroladan sonra kullanıcı anahtarını siler (adres anahtarı kendi süresiyle unutulur). */
    public static function clear(string $username, string $ip): void
    {
        Db::exec('DELETE FROM auth_password_backoff WHERE key = ?', [array_key_first(self::keys($username, $ip, false))]);
    }

    /** Okunur süre: "5 sn", "1 dk 20 sn", "30 dk". */
    public static function text(int $seconds): string
    {
        $m = intdiv($seconds, 60);
        $s = $seconds % 60;
        return $m ? $m . ' dk' . ($s ? " $s sn" : '') : "$s sn";
    }

    /** 429 + Retry-After: bekleme bitmeden gelen deneme. */
    public static function blocked(int $seconds): ApiError
    {
        header('Retry-After: ' . $seconds);
        return new ApiError(429, 'Çok sayıda hatalı parola denemesi. Güvenlik için ' . self::text($seconds)
            . ' sonra yeniden deneyin.', ['retry_after' => $seconds]);
    }

    /** @param list<string> $values */
    private static function pgArray(array $values): string
    {
        return '{' . implode(',', array_map(static fn(string $v) => '"' . addcslashes($v, '"\\') . '"', $values)) . '}';
    }
}
