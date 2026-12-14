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
use Ankamon\Core\Request;

/**
 * Ağ ▸ Varlıklar ▸ Ağlar ▸ Hız testi (kullanıcı isteği 2026-12-14): sunucunun bütün arabirimlerinin internet hızı.
 * Ölçümü arka planda worker/ankamon/speedtest.py yapar (arabirim başına gecikme + indirme + yükleme, ~15 sn/arabirim);
 * ilerleme ve sonuç /tmp/ankamon-speedtest.json'a yazılır, arayüz status() ile yoklar. Aynı anda tek ölçüm çalışır
 * (testler hattı paylaştığından birbirini bozardı); son sonuç yeni ölçüme kadar kalır.
 */
final class SpeedTestApi
{
    private const STATE = '/tmp/ankamon-speedtest.json';
    private const STALE_AFTER = 600;   // sn; süreç ölmüş ya da takılmışsa «çalışıyor» durumu bu süreden sonra yok sayılır

    /** Son/süren ölçümün durumu: {state: none|running|done, results: [...], …} (bkz. worker speedtest.py). */
    public function status(Request $request, array $user): array
    {
        return self::read();
    }

    /** Ölçümü başlatır; zaten çalışıyorsa 400. */
    public function start(Request $request, array $user): array
    {
        if (self::read()['state'] === 'running') {
            throw ApiError::badRequest('Hız testi zaten çalışıyor.');
        }
        // Sabit komut: kullanıcı girdisi içermez. setsid: php-fpm isteği bitince süreç onunla birlikte ölmesin.
        exec('cd /tmp && PYTHONPATH=/opt/ankamon/worker setsid nohup python3 -m ankamon.speedtest >/dev/null 2>&1 &');
        Audit::log($user, $request, 'network.speedtest', 'başlatıldı');
        return ['ok' => true];
    }

    private static function read(): array
    {
        $raw = is_readable(self::STATE) ? @file_get_contents(self::STATE) : false;
        $state = $raw !== false ? json_decode($raw, true) : null;
        if (!is_array($state)) {
            return ['state' => 'none', 'results' => []];
        }
        if ($state['state'] === 'running') {
            $pid = (int) ($state['pid'] ?? 0);
            $alive = $pid > 0 && is_dir("/proc/$pid");
            if (!$alive || time() - (int) ($state['started'] ?? 0) > self::STALE_AFTER) {
                $state['state'] = 'done';
                $state['interrupted'] = true;
            }
        }
        return $state;
    }
}
