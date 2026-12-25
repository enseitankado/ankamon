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
use Ankamon\Core\AssetGroupScope;
use Ankamon\Core\Auth;
use Ankamon\Core\Db;
use Ankamon\Core\PrivilegedMode;
use Ankamon\Core\Request;

/**
 * Varlıklar ▸ "Web arayüzünü aç" (kullanıcı isteği 2026-11-10): arayüzü kullanan tarayıcı varlıkla AYNI ağdaysa (istemcinin
 * IP'si varlığın ağının CIDR'ında) varlığın adresi doğrudan yeni sekmede açılır; değilse (ör. idari ağdaki yönetici, cihaz
 * ağındaki yazıcı) konteynerdeki nginx'in ayrı portundaki ters vekil üzerinden, arayüz içindeki pencerede gösterilir.
 *
 * Vekil (docker/rootfs/nginx-devproxy.conf, port DEVPROXY_PORT, vars. 8444): sayfanın KÖKÜNDEN yayın yapar — cihaz
 * arayüzlerinin mutlak yolları (/login.html, /cgi-bin/…) bozulmasın diye yol öneki kullanılmaz. Hedef, bu uçtan dönen
 * çerezdedir (ankamon_devproxy = "<şema>|<ip>|<port>|<imza>"); imza sunucunun gizli anahtarı + oturum anahtarıyla
 * (ankamon_sid) HMAC — çerez başka oturuma taşınamaz, kullanıcı da kendi oturum çereziyle imza üretemez (yetki denetimi
 * 2026-12-24: yalnız oturum anahtarıyla imzalanıyordu, kullanıcı istediği adresi kendisi imzalayabiliyordu). nginx her istekte
 * proxyAuth()'a sorar: oturum + "network" yetkisi + imza + hedefin hâlâ envanterde, web portu açık ve bu kullanıcıya görünür
 * olması; Ankamon'un kendi adresleri hiçbir zaman hedef olmaz (iç servisler kimlik başlığına güvenir). Ankamon çerezleri ve
 * kimlik başlıkları cihaza iletilmez.
 */
final class DeviceWebProxyApi
{
    public const COOKIE = 'ankamon_devproxy';
    private const WEB_PORTS = [80, 443, 8080, 8443, 8000, 8008, 8081, 8888, 9443];
    /** İmza anahtarı: sunucunun şifreleme anahtarı (worker ssh_trust.CRED_KEY, SchedulesApi::SECRET_KEY_FILE ile aynı dosya). */
    private const SECRET_KEY_FILE = '/data/ssh/cred.key';

    /** POST /api/network/devices/{id}/web {port?, scheme?} → {direct, url} (direct değilse vekil çerezi yazılır). */
    public function open(Request $request, array $user): array
    {
        $id = $request->arg('id');
        $device = Db::one(
            "SELECT d.id, host(d.ip) AS ip, d.mac::text AS mac, n.cidr::text AS cidr,
                    (?::inet << n.cidr) AS same_net, " . NetworkApi::VISIBLE_ONLY_SQL . " AS visible_only
             FROM net_devices d JOIN net_networks n ON n.id = d.network_id WHERE d.id = ?",
            [self::clientIp(), $id]
        ) ?? throw ApiError::notFound();
        // Gizli cihaz, ayrıcalıklı olmayan kullanıcı için yok sayılır (bkz. Core\PrivilegedMode).
        if (!PrivilegedMode::active($user) && PrivilegedMode::isHiddenMac($device['mac'])) {
            throw ApiError::notFound();
        }
        if (empty($device['ip'])) {
            throw ApiError::badRequest('Bu varlığın bilinen bir IP adresi yok.');
        }
        if (self::isServerAddress((string) $device['ip'])) {
            throw ApiError::badRequest('Bu adres Ankamon sunucusunun kendisi; web arayüzü buradan açılmaz.');
        }
        // Yalnız görünür varlığa (göç 135) vekil de tarayıcı da ulaşamaz; istisna: tarayıcı varlıkla aynı ağda.
        if ($device['visible_only'] && !$device['same_net']) {
            throw ApiError::badRequest(NetworkApi::VISIBLE_ONLY_MESSAGE);
        }
        $port = (int) $request->input('port', 80);
        if (!self::isWebPort((int) $id, $port)) {
            throw ApiError::badRequest('Bu port bir web arayüzü portu değil.');
        }
        $scheme = $request->input('scheme') === 'https' || in_array($port, [443, 8443, 9443], true) ? 'https' : 'http';
        $direct = (bool) $device['same_net'];
        Audit::log($user, $request, 'network.device.web', (string) $id, ['port' => $port, 'direct' => $direct]);
        if ($direct) {
            return ['direct' => true, 'url' => "$scheme://{$device['ip']}:$port/"];
        }
        $proxyPort = (int) (getenv('DEVPROXY_PORT') ?: 8444);
        if ($proxyPort === 0) {
            throw ApiError::badRequest('Web arayüzü vekili kapalı (DEVPROXY_PORT=0) ve bu tarayıcı varlıkla aynı ağda değil.');
        }
        $target = "$scheme|{$device['ip']}|$port";
        setcookie(self::COOKIE, $target . '|' . self::sign($target), [
            'path' => '/', 'httponly' => true, 'samesite' => 'Lax',
            'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
        ]);
        return ['direct' => false, 'proxy_port' => $proxyPort, 'target' => "$scheme://{$device['ip']}:$port/"];
    }

    /** GET /api/auth/devproxy — yalnız nginx auth_request (bkz. nginx-devproxy.conf). 200 + X-Proxy-Target ya da 401/403. */
    public function proxyAuth(): array
    {
        $user = Auth::user() ?? throw new ApiError(401, 'Oturum açmanız gerekiyor.');
        if (!Auth::can($user, 'network')) {
            throw ApiError::forbidden();
        }
        AssetGroupScope::apply($user); // aşağıdaki envanter sorgusu kapsam dışı varlığı görmez
        $parts = explode('|', (string) ($_COOKIE[self::COOKIE] ?? ''));
        if (count($parts) !== 4) {
            throw ApiError::forbidden();
        }
        [$scheme, $ip, $port, $sig] = $parts;
        if (!hash_equals(self::sign("$scheme|$ip|$port"), $sig) || !in_array($scheme, ['http', 'https'], true)
            || filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) === false || !ctype_digit($port)) {
            throw ApiError::forbidden();
        }
        // Hedef hâlâ envanterde (silinmiş / IP'si değişmiş varlığa eski çerezle gidilmez), web portu ve bu kullanıcıya açık.
        $allowed = false;
        foreach (self::isServerAddress($ip) ? [] : Db::all('SELECT id, mac::text AS mac FROM net_devices WHERE ip = ?::inet', [$ip]) as $row) {
            if (!PrivilegedMode::active($user) && PrivilegedMode::isHiddenMac($row['mac'])) {
                throw ApiError::forbidden();
            }
            $allowed = $allowed || self::isWebPort((int) $row['id'], (int) $port);
        }
        if (!$allowed) {
            throw ApiError::forbidden();
        }
        header("X-Proxy-Target: $scheme://$ip:$port");
        return ['ok' => true];
    }

    /** Bilinen bir web portu ya da ağ taramasının bu varlıkta açık gördüğü TCP portu. */
    private static function isWebPort(int $netDeviceId, int $port): bool
    {
        return $port >= 1 && $port <= 65535 && (in_array($port, self::WEB_PORTS, true)
            || Db::value("SELECT 1 FROM net_services WHERE device_id = ? AND proto = 'tcp' AND port = ?", [$netDeviceId, $port]) !== null);
    }

    /** Hiçbir varlığın gerçek adresi olamayacak IPv4: 0/8, döngü (127/8), bağlantı yereli (169.254/16), çoklu yayın ve ayrılmış. */
    public static function isReservedAddress(string $ip): bool
    {
        $n = ip2long($ip);
        if ($n === false) {
            return true;
        }
        $first = $n >> 24 & 0xFF;
        return $first === 0 || $first === 127 || $first >= 224 || ($n >> 16 & 0xFFFF) === 0xA9FE;
    }

    /** Ayrılmış adres ya da sunucunun kendi arabirimlerinden birinin adresi. */
    private static function isServerAddress(string $ip): bool
    {
        if (self::isReservedAddress($ip) || $ip === ($_SERVER['SERVER_ADDR'] ?? '')) {
            return true;
        }
        foreach (net_get_interfaces() ?: [] as $iface) {
            foreach ($iface['unicast'] ?? [] as $address) {
                if (($address['address'] ?? '') === $ip) {
                    return true;
                }
            }
        }
        return false;
    }

    private static function sign(string $target): string
    {
        $key = trim((string) @file_get_contents(self::SECRET_KEY_FILE));
        if ($key === '') {
            throw ApiError::badRequest('Web arayüzü vekili hazır değil: sunucunun imza anahtarı bulunamadı.');
        }
        return hash_hmac('sha256', $target, 'ankamon-devproxy|' . $key . '|' . ($_COOKIE[Auth::COOKIE] ?? ''));
    }

    private static function clientIp(): string
    {
        $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
        return filter_var($ip, FILTER_VALIDATE_IP) !== false ? $ip : '0.0.0.0';
    }
}
