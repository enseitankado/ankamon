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
 * Cihazlar ▸ Web sitesi aç ▸ Ön izle (kullanıcı isteği 2026-12-04): ön izlenecek adresi SUNUCUDAN okur — yanıt başlıkları
 * (site başka sayfanın çerçevesinde gösterilmeye izin veriyor mu) ve gerektiğinde sayfanın HTML'i (Ankamon üzerinden yalıtılmış
 * ön izleme, bkz. Api\WebsitePreviewApi).
 *
 * SSRF koruması — sunucu, kullanıcının kendi tarayıcısından ulaşamayacağı yerlere (konteynerin iç servisleri 127.0.0.1,
 * Docker/ana makine, Ankamon'un bağlı olduğu öteki ağlardaki cihazlar, bulut üst veri adresi 169.254.169.254…) istek ATMAZ.
 * Yalnız açıkça genel İnternet sitesi olan hedefler okunur:
 *  - şema http/https, kullanıcı adı/parola yok, port 80/443 ya da ≥ 1024 (posta vb. düşük portlara istek kaçmasın);
 *  - ana bilgisayar ya kesin noktalı dörtlü IPv4 ya da üst alan adı harfle başlayan DNS adı: tek etiketli yerel adlar,
 *    ondalık/onaltılık/sekizlik IP yazımları ve IPv6 değişmezleri reddedilir (PHP ile curl'ün adresi farklı anlamasına yer
 *    kalmaz); curl'e giden adres bileşenlerden yeniden kurulur;
 *  - adın çözüldüğü BÜTÜN IPv4 adresleri genel olmalı (biri bile özel/ayrılmış aralıktaysa ret); bağlantı denetlenen adrese
 *    SABİTLENİR (CURLOPT_RESOLVE — DNS yeniden bağlama ikinci bir çözüm kullanamaz), bağlanılan adres sonradan da karşılaştırılır;
 *  - yönlendirmeler curl'e bırakılmaz, elle ve her adımda aynı denetimle izlenir; ortamdaki vekil (http_proxy) kullanılmaz;
 *  - süre ve boyut sınırlı.
 * Reddedilen hedef LOCAL kodlu hatadır: ön yüz o adresi kullanıcının kendi tarayıcısında doğrudan dener (sunucu aracı olmaz).
 * TLS: sistem kökleri + MEB kökü (MEB filtresi HTTPS'i keser — bkz. OutboundTlsCa); doğrulama kapatılmaz.
 */
final class WebsitePreviewFetcher
{
    /** \RuntimeException kodları. */
    public const LOCAL = 1;    // yerel/özel ağ hedefi ya da sunucunun denetleyemeyeceği ad: sunucudan okunmaz
    public const INVALID = 2;  // geçersiz adres
    public const NETWORK = 3;  // ad çözülemedi, bağlanılamadı, TLS, zaman aşımı

    public const MAX_REDIRECTS = 5;
    /** Tarayıcının alacağı yanıta yakın olsun diye masaüstü Chrome kimliği; sonundaki ek site yöneticisine kaynağı söyler. */
    private const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Ankamon-onizleme';

    /** Genel olmayan IPv4 aralıkları (RFC 6890 "Global: False" olanlar + çok noktaya yayın ve ayrılmış blok). */
    private const BLOCKED_V4 = [
        ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
        ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
        ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
    ];
    /** Baştaki sıfırsız noktalı dörtlü (0177.0.0.1 gibi sekizlik okunabilecek yazımlar eşleşmez). */
    private const IPV4_RE = '/^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/D';
    /** En az iki etiket, üst alan adı harfle başlar (xn-- dahil): sayısal yazımlar ve tek etiketli yerel adlar eşleşmez. */
    private const DNS_RE = '/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/D';

    /**
     * Adresi okur; yönlendirmeleri (en çok MAX_REDIRECTS) izler.
     * @param int $maxBytes gövdeden en çok okunacak bayt (0 = yalnız başlıklar; fazlası kesilir, truncated = true)
     * @return array{status:int, headers:array<string,list<string>>, body:string, truncated:bool, url:string} url = son adres
     * @throws \RuntimeException kodu LOCAL | INVALID | NETWORK, iletisi Türkçe
     */
    public static function fetch(string $url, int $maxBytes, int $budgetSeconds = 12): array
    {
        $deadline = microtime(true) + $budgetSeconds;
        for ($hop = 0; $hop <= self::MAX_REDIRECTS; $hop++) {
            $target = self::target($url);
            $left = (int) floor($deadline - microtime(true));
            if ($left < 1) {
                throw new \RuntimeException('Site zamanında yanıt vermedi.', self::NETWORK);
            }
            $res = self::request($target, $maxBytes, $left);
            $location = self::header($res['headers'], 'location');
            if (in_array($res['status'], [301, 302, 303, 307, 308], true) && $location !== null) {
                $url = self::resolve($location, $url)
                    ?? throw new \RuntimeException('Site desteklenmeyen bir adrese yönlendiriyor.', self::INVALID);
                continue;
            }
            return $res + ['url' => $url];
        }
        throw new \RuntimeException('Site çok fazla yönlendirme yapıyor.', self::NETWORK);
    }

    /**
     * Adresi denetler ve çözer.
     * @return array{url:string, host:string, port:int, ip:string} url = bileşenlerden yeniden kurulmuş, curl'e verilecek adres
     */
    public static function target(string $url): array
    {
        // Yalnız yazdırılabilir ASCII (ön yüz adresi URL ayrıştırıcısından geçirip kodlar); ters bölü ayrıştırıcıları ayırır.
        if (!preg_match('/^[\x21-\x7e]{1,2000}$/D', $url) || str_contains($url, '\\')) {
            throw new \RuntimeException('Geçersiz adres.', self::INVALID);
        }
        $p = parse_url($url);
        if ($p === false || !isset($p['scheme'], $p['host'])) {
            throw new \RuntimeException('Geçersiz adres.', self::INVALID);
        }
        $scheme = strtolower($p['scheme']);
        if ($scheme !== 'http' && $scheme !== 'https') {
            throw new \RuntimeException('Yalnız http:// ve https:// adresleri ön izlenebilir.', self::INVALID);
        }
        if (isset($p['user']) || isset($p['pass'])) {
            throw new \RuntimeException('Kullanıcı adı ya da parola içeren adres ön izlenemez.', self::INVALID);
        }
        $port = (int) ($p['port'] ?? ($scheme === 'https' ? 443 : 80));
        $host = rtrim(strtolower($p['host']), '.');
        if (str_starts_with($host, '[')) {
            throw new \RuntimeException('IPv6 adresi sunucudan denetlenmez.', self::LOCAL);
        }
        if ($port !== 80 && $port !== 443 && $port < 1024) {
            throw new \RuntimeException("$port numaralı port sunucudan okunmaz.", self::LOCAL);
        }
        if (preg_match(self::IPV4_RE, $host)) {
            $ips = [$host];
        } elseif (preg_match(self::DNS_RE, $host)) {
            $ips = gethostbynamel($host);
            if ($ips === false || $ips === []) {
                throw new \RuntimeException("Sunucu «{$host}» adını çözemedi.", self::NETWORK);
            }
        } else {
            throw new \RuntimeException("«{$host}» yerel ağ adı; sunucudan denetlenmez.", self::LOCAL);
        }
        foreach ($ips as $ip) {
            if (!self::isPublicV4($ip)) {
                throw new \RuntimeException("«{$host}» yerel/özel ağ adresine ($ip) çıkıyor; sunucudan okunmaz.", self::LOCAL);
            }
        }
        $default = $port === ($scheme === 'https' ? 443 : 80);
        $rebuilt = "$scheme://$host" . ($default ? '' : ":$port") . (($p['path'] ?? '') !== '' ? $p['path'] : '/')
            . (isset($p['query']) ? '?' . $p['query'] : '');
        return ['url' => $rebuilt, 'host' => $host, 'port' => $port, 'ip' => $ips[0]];
    }

    public static function isPublicV4(string $ip): bool
    {
        $long = ip2long($ip);
        if ($long === false || filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) === false) {
            return false;
        }
        foreach (self::BLOCKED_V4 as [$net, $bits]) {
            $mask = (-1 << (32 - $bits)) & 0xFFFFFFFF;
            if (($long & $mask) === (ip2long($net) & $mask)) {
                return false;
            }
        }
        return true;
    }

    /** @return array{status:int, headers:array<string,list<string>>, body:string, truncated:bool} */
    private static function request(array $target, int $maxBytes, int $timeout): array
    {
        $status = 0;
        $headers = [];
        $body = '';
        $truncated = false;
        $curl = curl_init($target['url']);
        curl_setopt_array($curl, [
            CURLOPT_RESOLVE => ["{$target['host']}:{$target['port']}:{$target['ip']}"],
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROXY => '',
            CURLOPT_NOPROXY => '*',
            CURLOPT_CONNECTTIMEOUT => min(6, $timeout),
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_ENCODING => '',
            CURLOPT_USERAGENT => self::USER_AGENT,
            CURLOPT_HTTPHEADER => [
                'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language: tr-TR,tr;q=0.9,en;q=0.6',
            ],
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            // Ara (1xx) yanıtlar ve her durum satırı başlık listesini sıfırlar: son yanıtın başlıkları kalır.
            CURLOPT_HEADERFUNCTION => static function ($handle, string $line) use (&$status, &$headers): int {
                $text = trim($line);
                if (preg_match('~^HTTP/\S+\s+(\d{3})~', $text, $m)) {
                    $status = (int) $m[1];
                    $headers = [];
                } elseif (($colon = strpos($text, ':')) > 0) {
                    $headers[strtolower(substr($text, 0, $colon))][] = trim(substr($text, $colon + 1));
                }
                return strlen($line);
            },
            // Sınır dolunca 0 döner: curl aktarımı keser (CURLE_WRITE_ERROR), eldeki kısım kullanılır.
            CURLOPT_WRITEFUNCTION => static function ($handle, string $chunk) use (&$body, &$truncated, $maxBytes): int {
                $room = $maxBytes - strlen($body);
                if (strlen($chunk) > $room) {
                    $body .= substr($chunk, 0, max(0, $room));
                    $truncated = true;
                    return 0;
                }
                $body .= $chunk;
                return strlen($chunk);
            },
        ]);
        if (defined('CURLOPT_PROTOCOLS_STR')) {
            curl_setopt($curl, CURLOPT_PROTOCOLS_STR, 'http,https');
        } else {
            curl_setopt($curl, CURLOPT_PROTOCOLS, CURLPROTO_HTTP | CURLPROTO_HTTPS);
        }
        OutboundTlsCa::apply($curl);
        $ok = curl_exec($curl);
        $errno = curl_errno($curl);
        $error = curl_error($curl);
        $connected = (string) curl_getinfo($curl, CURLINFO_PRIMARY_IP);
        curl_close($curl);
        if ($connected !== '' && $connected !== $target['ip']) {
            throw new \RuntimeException('Bağlantı denetlenen adresten başka bir adrese gitti; ön izleme yapılmadı.', self::LOCAL);
        }
        if ($ok === false && !($errno === 23 && $truncated && $status > 0)) {
            throw new \RuntimeException(self::curlMessage($errno, $error), self::NETWORK);
        }
        return ['status' => $status, 'headers' => $headers, 'body' => $body, 'truncated' => $truncated];
    }

    private static function curlMessage(int $errno, string $error): string
    {
        return match (true) {
            $errno === 6 => 'Sunucu sitenin adını çözemedi.',
            $errno === 7 => 'Sunucu siteye bağlanamadı.',
            $errno === 28 => 'Site zamanında yanıt vermedi.',
            in_array($errno, [35, 51, 53, 54, 58, 59, 60, 64, 66, 77, 80, 82, 83, 90, 91], true)
                => 'Sitenin güvenli bağlantısı (TLS sertifikası) sunucuda doğrulanamadı.',
            default => "Site okunamadı (curl $errno" . ($error !== '' ? ": $error" : '') . ').',
        };
    }

    /** Başlığın son değeri (ad küçük harf); yoksa null. */
    public static function header(array $headers, string $name): ?string
    {
        $values = $headers[$name] ?? [];
        return $values ? (string) end($values) : null;
    }

    /**
     * Tarayıcı bu yanıtı başka kökenden bir sayfanın çerçevesinde (iframe) gösterir mi: engelliyorsa nedeni (Türkçe), gösterirse
     * null. CSP frame-ancestors varsa X-Frame-Options'a bakılmaz (tarayıcılar böyle davranır); yalnız uygulanan CSP sayılır
     * (Report-Only değil). Kaynak listesinde "*" ya da şema kaynağı yoksa Ankamon'un kökeni izinli sayılmaz.
     */
    public static function framingBlock(array $headers): ?string
    {
        $ancestors = false;
        foreach ($headers['content-security-policy'] ?? [] as $value) {
            foreach (explode(',', $value) as $policy) {
                foreach (explode(';', $policy) as $directive) {
                    $tokens = preg_split('/\s+/', trim($directive), -1, PREG_SPLIT_NO_EMPTY) ?: [];
                    if (strtolower($tokens[0] ?? '') !== 'frame-ancestors') {
                        continue;
                    }
                    $ancestors = true;
                    if (!array_intersect(array_map('strtolower', array_slice($tokens, 1)), ['*', 'https:', 'http:'])) {
                        return 'Site yalnız kendi belirlediği sayfaların kendisini çerçevede göstermesine izin veriyor (CSP frame-ancestors).';
                    }
                }
            }
        }
        if ($ancestors) {
            return null;
        }
        foreach ($headers['x-frame-options'] ?? [] as $value) {
            foreach (explode(',', $value) as $option) {
                $option = strtolower(trim($option));
                if ($option === 'deny' || $option === 'sameorigin' || str_starts_with($option, 'allow-from')) {
                    return 'Site başka sayfaların kendisini çerçevede göstermesini yasaklıyor (X-Frame-Options).';
                }
            }
        }
        return null;
    }

    /** Göreli adresi (Location, <base href>) temel adrese göre çözer (RFC 3986 5.2); sonuç http/https değilse null. */
    public static function resolve(string $ref, string $base): ?string
    {
        $ref = trim($ref);
        $b = parse_url($base);
        if ($b === false || !isset($b['scheme'], $b['host'])) {
            return null;
        }
        $origin = strtolower($b['scheme']) . '://' . $b['host'] . (isset($b['port']) ? ':' . $b['port'] : '');
        $basePath = ($b['path'] ?? '') !== '' ? $b['path'] : '/';
        $baseQuery = isset($b['query']) ? '?' . $b['query'] : '';
        if (preg_match('~^[a-z][a-z0-9+.-]*:~i', $ref)) {
            $abs = $ref;
        } elseif (str_starts_with($ref, '//')) {
            $abs = strtolower($b['scheme']) . ':' . $ref;
        } else {
            preg_match('~^([^?#]*)(\?[^#]*)?(#.*)?$~s', $ref, $m);
            [$path, $query, $fragment] = [$m[1] ?? '', $m[2] ?? '', $m[3] ?? ''];
            if ($path === '') {
                $abs = $origin . $basePath . ($query !== '' ? $query : $baseQuery) . $fragment;
            } elseif ($path[0] === '/') {
                $abs = $origin . self::removeDots($path) . $query . $fragment;
            } else {
                $abs = $origin . self::removeDots(substr($basePath, 0, (int) strrpos($basePath, '/') + 1) . $path) . $query . $fragment;
            }
        }
        $scheme = strtolower((string) parse_url($abs, PHP_URL_SCHEME));
        return ($scheme === 'http' || $scheme === 'https') && parse_url($abs, PHP_URL_HOST) ? $abs : null;
    }

    private static function removeDots(string $path): string
    {
        $segments = explode('/', $path);
        $out = [];
        foreach ($segments as $segment) {
            if ($segment === '.') {
                continue;
            }
            if ($segment === '..') {
                if (count($out) > 1) {
                    array_pop($out);
                }
                continue;
            }
            $out[] = $segment;
        }
        $result = implode('/', $out);
        if (in_array(end($segments), ['.', '..'], true)) {
            $result .= '/';
        }
        return str_starts_with($result, '/') ? $result : '/' . $result;
    }
}
