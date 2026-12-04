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
 * Sunucudan dış HTTPS'e çıkan PHP istekleri (curl) için güvenilir kök paketi. MEB filtresi HTTPS'i kendi sertifikasıyla
 * keser (CN=MEB-CERT-ACI → kök fatihca): sistem kökleri + imajdaki MEB kökü (docker/rootfs/certs/meb-ca.crt) birleştirilmiş
 * tek dosya verilir — CURLOPT_CAINFO tek dosya ister. MEB kökü sistem güven deposuna bilerek eklenmez (bkz. worker
 * executor/ntfy.py). Kullananlar: DeveloperContactApi (ntfy.sh), WebsitePreviewFetcher (Web sitesi aç ▸ Ön izle).
 */
final class OutboundTlsCa
{
    public const MEB_CA = '/opt/ankamon/certs/meb-ca.crt';

    /** Birleştirilmiş paketin yolu; MEB kökü imajda yoksa null (curl'ün sistem varsayılanı kullanılır). */
    public static function bundle(): ?string
    {
        if (!is_readable(self::MEB_CA)) {
            return null;
        }
        $bundle = sys_get_temp_dir() . '/ankamon-ca-with-meb.pem';
        if (!is_file($bundle) || filemtime($bundle) < filemtime(self::MEB_CA)) {
            $system = '';
            foreach (['/etc/ssl/certs/ca-certificates.crt', '/etc/ssl/cert.pem'] as $path) {
                if (is_readable($path)) {
                    $system = (string) file_get_contents($path);
                    break;
                }
            }
            // Eşzamanlı istekler birbirinin yarım dosyasını görmesin: süreç başına geçici ad + atomik rename.
            $tmp = $bundle . '.' . getmypid() . '.tmp';
            file_put_contents($tmp, $system . "\n" . file_get_contents(self::MEB_CA));
            rename($tmp, $bundle);
        }
        return $bundle;
    }

    /** curl tanıtıcısına paketi verir (yoksa dokunmaz). */
    public static function apply(\CurlHandle $curl): void
    {
        $bundle = self::bundle();
        if ($bundle !== null) {
            curl_setopt($curl, CURLOPT_CAINFO, $bundle);
        }
    }
}
