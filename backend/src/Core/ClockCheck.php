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
 * Sunucu saati ile gerçek saat arasındaki fark (kullanıcı isteği 2026-12-24): alt çubuğun en sağındaki saatin ipucu, Ankamon
 * sunucusunun saati gerçek saatten kaymışsa uyarır. Gerçek saat önce SNTP ile (pool.ntp.org, UDP 123), ulaşılamazsa bir web
 * sunucusunun HTTP «Date» başlığıyla (±1 sn) alınır. /system/stats saniyede bir sorulduğundan sonuç dosyada saklanır ve en çok
 * CHECK_EVERY saniyede bir yenilenir. Ölçülemezse de saklanır (yeniden deneme FAIL_EVERY sonra).
 *
 * Hiçbir istek ölçümü beklemez (kullanıcı isteği 2026-12-27): status() saklanan sonucu verir, süresi dolduysa ölçüm yanıt
 * tarayıcıya gittikten sonra yapılır (refresh). İnternetsiz sunucuda dört adresin ad çözümü ve zaman aşımı ~20 sn sürüyor, o
 * süre boyunca bir /system/stats isteği yanıtsız kalıyordu. Ölçüm worker'a bilerek konmadı: oradaki görevler sırayla çalışır,
 * aynı bekleme cihaz durumlarını geciktirirdi.
 */
final class ClockCheck
{
    private const FILE = '/run/ankamon/php/clock-check.json';
    private const CHECK_EVERY = 900;
    private const FAIL_EVERY = 300;
    private const NTP_HOSTS = ['pool.ntp.org', 'time.google.com'];
    private const HTTP_URLS = ['http://www.google.com/generate_204', 'http://detectportal.firefox.com/success.txt'];
    /** 1900 ile 1970 arasındaki saniye (NTP zaman ölçeği → Unix). */
    private const NTP_EPOCH = 2208988800;
    private static bool $refreshPlanned = false;

    /**
     * @return array{offset: float|null, source: string|null, checked_at: int|null}
     *   offset: sunucu saati − gerçek saat (sn; artı: sunucu ileri), ölçülemediyse null
     */
    public static function status(): array
    {
        $cached = self::read();
        if (!self::$refreshPlanned && self::isDue($cached)) {
            self::$refreshPlanned = true;
            register_shutdown_function(self::refresh(...));
        }
        return $cached ?? ['offset' => null, 'source' => null, 'checked_at' => null];
    }

    /** Ölçüm yok ya da süresi dolmuş mu? Sunucu saati geri alındıysa eski ölçüm «gelecekte» kalır: o da yenilenir. */
    private static function isDue(?array $cached): bool
    {
        if ($cached === null) {
            return true;
        }
        $age = time() - (int) $cached['checked_at'];
        return $age < 0 || $age >= ($cached['offset'] === null ? self::FAIL_EVERY : self::CHECK_EVERY);
    }

    /** Yanıtı tarayıcıya gönderip bağlantıyı kapatır, sonra ölçer. Aynı anda tek istek ölçer (kilit), ötekiler hemen biter. */
    private static function refresh(): void
    {
        if (function_exists('fastcgi_finish_request')) {
            fastcgi_finish_request();
        }
        $lock = @fopen(self::FILE . '.lock', 'c');
        if (!$lock) {
            return;
        }
        // Kilit alınana dek başka bir istek ölçmüş olabilir: yeniden bak.
        if (flock($lock, LOCK_EX | LOCK_NB) && self::isDue(self::read())) {
            @file_put_contents(self::FILE, json_encode(self::measure()), LOCK_EX);
        }
        fclose($lock); // kilidi de bırakır
    }

    private static function read(): ?array
    {
        $raw = @file_get_contents(self::FILE);
        $data = $raw === false ? null : json_decode($raw, true);
        return is_array($data) && array_key_exists('offset', $data) && isset($data['checked_at']) ? $data : null;
    }

    /** @return array{offset: float|null, source: string|null, checked_at: int} */
    private static function measure(): array
    {
        foreach (self::NTP_HOSTS as $host) {
            $offset = self::sntp($host);
            if ($offset !== null) {
                return ['offset' => round($offset, 2), 'source' => "NTP ($host)", 'checked_at' => time()];
            }
        }
        foreach (self::HTTP_URLS as $url) {
            $offset = self::httpDate($url);
            if ($offset !== null) {
                return ['offset' => round($offset, 1), 'source' => 'web (' . parse_url($url, PHP_URL_HOST) . ')', 'checked_at' => time()];
            }
        }
        return ['offset' => null, 'source' => null, 'checked_at' => time()];
    }

    /** SNTP (RFC 4330) istemci isteği: sunucu − yerel farkı, gidiş-dönüşün yarısı düzeltilerek. */
    private static function sntp(string $host): ?float
    {
        $sock = @stream_socket_client("udp://$host:123", $errno, $error, 1.0);
        if (!$sock) {
            return null;
        }
        stream_set_timeout($sock, 1);
        $sent = microtime(true);
        // LI=0, VN=4, Mode=3 (istemci).
        if (@fwrite($sock, "\x23" . str_repeat("\0", 47)) !== 48) {
            fclose($sock);
            return null;
        }
        $reply = @fread($sock, 48);
        $received = microtime(true);
        fclose($sock);
        if (!is_string($reply) || strlen($reply) < 48) {
            return null;
        }
        // Gönderim (transmit) zaman damgası: 40. bayttan 32 bit saniye + 32 bit kesir.
        $parts = unpack('Nsec/Nfrac', substr($reply, 40, 8));
        if (!$parts || $parts['sec'] === 0) {
            return null;
        }
        $server = $parts['sec'] - self::NTP_EPOCH + $parts['frac'] / 4294967296;
        $local = ($sent + $received) / 2;
        return $local - $server;
    }

    /** Web sunucusunun «Date» başlığı: saniye çözünürlüklü; yarım saniye düzeltmesiyle. */
    private static function httpDate(string $url): ?float
    {
        $ctx = stream_context_create(['http' => ['method' => 'HEAD', 'timeout' => 2, 'ignore_errors' => true, 'follow_location' => 0]]);
        $sent = microtime(true);
        $fp = @fopen($url, 'r', false, $ctx);
        $received = microtime(true);
        if (!$fp) {
            return null;
        }
        $headers = stream_get_meta_data($fp)['wrapper_data'] ?? [];
        fclose($fp);
        foreach ((array) $headers as $line) {
            if (is_string($line) && stripos($line, 'Date:') === 0) {
                $at = strtotime(trim(substr($line, 5)));
                if ($at !== false) {
                    return ($sent + $received) / 2 - ($at + 0.5);
                }
            }
        }
        return null;
    }

    /** Ana makinenin açık kalma süresi (sn): konteyner çekirdeği paylaştığından /proc/uptime ana makineninkidir. */
    public static function hostUptime(): ?int
    {
        $raw = @file_get_contents('/proc/uptime');
        return $raw === false ? null : (int) explode(' ', trim($raw))[0];
    }
}
