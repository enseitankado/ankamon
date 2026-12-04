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
 * Sunucunun komşu tablosundan (ARP + IPv6 ND; konteyner ana makinenin ağını kullanır) bir IP'nin ağ kartı MAC'ini okur.
 *
 * Neden: aynı bilgisayar Ankamon'a farklı adres ailelerinden gelebilir. Vaka 2026-12-04 (YAPAYZEKAOGRETM): giriş ekranı
 * komutunu tarayıcı IPv4 ile (192.168.23.153) üretti, katılım betiği ise "istiklal.local" adını IPv6 yerel bağlantı
 * adresine çözüp (fe80::…) bağlandı; IP metinleri tutmadığı için otomatik onay "başka bilgisayar" sanılıp verilmedi.
 * Komşu tablosunda ikisi de aynı karttı (04:d9:f5:cf:cf:0e).
 *
 * Yalnız aynı yerel ağdaki (on-link) adreslerin girdisi olur: yönlendirici arkasındaki iki adres burada bulunmaz, MAC'leri
 * null döner ve eşleşmez (ağ geçidinin MAC'i yanlışlıkla "aynı bilgisayar" sayılmaz).
 */
final class NeighborMacLookup
{
    /** İki adres aynı ağ kartından mı: metin olarak aynıysa evet; değilse komşu tablosundaki MAC'leri karşılaştırılır. */
    public static function sameHost(string $a, string $b): bool
    {
        $pa = filter_var($a, FILTER_VALIDATE_IP) !== false ? inet_pton($a) : false;
        $pb = filter_var($b, FILTER_VALIDATE_IP) !== false ? inet_pton($b) : false;
        if ($pa === false || $pb === false) {
            return false;
        }
        if ($pa === $pb) {
            return true;
        }
        $ma = self::macOf($a);
        return $ma !== null && $ma === self::macOf($b);
    }

    /** Adresin komşu tablosundaki MAC'i (küçük harf), bilinmiyorsa null. */
    public static function macOf(string $ip): ?string
    {
        if (filter_var($ip, FILTER_VALIDATE_IP) === false) {
            return null;
        }
        $mac = self::lookup($ip);
        if ($mac === null && !str_starts_with(strtolower($ip), 'fe80:')) {
            // Girdi zaman aşımıyla düşmüş olabilir (tarayıcı komutu dakikalar önce üretti): tek UDP paketi çekirdeğe
            // ARP/ND çözümlemesi yaptırır; güvenlik duvarı paketi düşürse de cihaz ARP/ND'ye yanıt verir.
            $sock = @stream_socket_client('udp://' . (str_contains($ip, ':') ? "[$ip]" : $ip) . ':9', $errno, $errstr, 0.2);
            if ($sock !== false) {
                @fwrite($sock, "\0");
                fclose($sock);
                usleep(300000);
                $mac = self::lookup($ip);
            }
        }
        return $mac;
    }

    /**
     * IPv6 ile gelen adresin aynı karttaki IPv4 adresi (ARP tablosundan, MAC ile), bulunamazsa null. Cihaz kaydına
     * IPv4 yazılsın diye: SSH, ekran ve tarama IPv4 kullanır; bölge kimliği olmadan fe80::… adresiyle bağlanılamaz.
     */
    public static function ipv4Of(string $ip): ?string
    {
        $mac = self::macOf($ip);
        if ($mac === null) {
            return null;
        }
        foreach (@file('/proc/net/arp') ?: [] as $line) {
            $f = preg_split('/\s+/', trim($line)) ?: [];
            if (count($f) >= 4 && strtolower($f[3]) === $mac && (hexdec($f[2]) & 0x2) && filter_var($f[0], FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
                return $f[0];
            }
        }
        return null;
    }

    private static function lookup(string $ip): ?string
    {
        $pipes = [];
        $proc = @proc_open(['ip', 'neigh', 'show', 'to', $ip], [0 => ['file', '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
        if (!is_resource($proc)) {
            return null;
        }
        $out = (string) stream_get_contents($pipes[1]);
        fclose($pipes[1]);
        proc_close($proc);
        if (preg_match('/\blladdr\s+((?:[0-9a-f]{2}:){5}[0-9a-f]{2})\b/i', $out, $m) && $m[1] !== '00:00:00:00:00:00') {
            return strtolower($m[1]);
        }
        return null;
    }
}
