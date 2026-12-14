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
use Ankamon\Core\Settings;

/**
 * Ağ ▸ Varlıklar ▸ Ağlar ▸ Hız testi (kullanıcı isteği 2026-12-14): sunucunun bütün arabirimlerinin internet hızı.
 * Ölçümü arka planda worker/ankamon/speedtest.py yapar (arabirim başına gecikme + indirme + yükleme, ~15 sn/arabirim);
 * ilerleme ve sonuç /tmp/ankamon-speedtest.json'a yazılır, arayüz status() ile yoklar. Aynı anda tek ölçüm çalışır
 * (testler hattı paylaştığından birbirini bozardı); son sonuç yeni ölçüme kadar kalır.
 */
final class SpeedTestApi
{
    private const STATE = '/tmp/ankamon-speedtest.json';
    private const LOCK = '/tmp/ankamon-speedtest.lock';
    private const STALE_AFTER = 600;   // sn; süreç ölmüş ya da takılmışsa «çalışıyor» durumu bu süreden sonra yok sayılır
    private const STARTUP_GRACE = 20;
    private const HISTORY_KEY = 'speedtest_history';
    private const HISTORY_MAX = 50;    // saklanan en çok ölçüm (en yeni başta)  // sn; başlatılan sürecin kendi pid'ini yazmasını (python başlangıcı) bekleme süresi

    /** Son/süren ölçümün durumu: {state: none|running|done, results: [...], …} (bkz. worker speedtest.py). */
    public function status(Request $request, array $user): array
    {
        $state = self::read();
        if ($state['state'] === 'done' && empty($state['recorded'])) {
            self::record($state);
        }
        return $state;
    }

    /** Geçmiş ölçümler (en yeni başta): [{started, finished, interrupted, target, results}] — Hız testi ▸ Geçmiş sekmesi. */
    public function history(Request $request, array $user): array
    {
        $list = Settings::get(self::HISTORY_KEY);
        return ['history' => is_array($list) ? array_values($list) : []];
    }

    /**
     * POST /network/speedtest/activity {started, devices: [{id, name, score}]}: ölçüm süresince ağ etkinliğinin ortalaması
     * (arayüz ölçüm boyunca toplar, bitince gönderir) o ölçümün geçmiş kaydına eklenir; pencere yeniden açılınca gösterilir.
     */
    public function activity(Request $request, array $user): array
    {
        $body = $request->body();
        $started = (int) ($body['started'] ?? 0);
        $devices = [];
        foreach (array_slice((array) ($body['devices'] ?? []), 0, 500) as $d) {
            if (!is_array($d) || !isset($d['id'], $d['score'])) {
                continue;
            }
            $devices[] = ['id' => (int) $d['id'], 'name' => mb_substr((string) ($d['name'] ?? ''), 0, 120),
                'score' => max(0, min(100, (int) $d['score']))];
        }
        $lock = fopen(self::LOCK, 'c');
        if ($lock === false || !flock($lock, LOCK_EX)) {
            throw ApiError::badRequest('Kilit alınamadı.');
        }
        try {
            $list = Settings::get(self::HISTORY_KEY);
            $list = is_array($list) ? array_values($list) : [];
            foreach ($list as $i => $h) {
                if ((int) ($h['started'] ?? 0) === $started) {
                    $list[$i]['activity'] = $devices;
                    Settings::set(self::HISTORY_KEY, $list);
                    return ['ok' => true];
                }
            }
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
        throw ApiError::badRequest('Bu ölçüm geçmişte yok.');
    }

    /**
     * Biten ölçümü geçmişe bir kez ekler (kullanıcı isteği 2026-12-15). Ölçümü yapan süreç veritabanına bağlanmadığından kayıt,
     * bitmiş durumu ilk okuyan istekte yapılır; kilit + «started» denetimi aynı ölçümün iki kez yazılmasını önler, durum dosyası
     * «recorded» ile işaretlenir.
     */
    private static function record(array $state): void
    {
        $lock = fopen(self::LOCK, 'c');
        if ($lock === false || !flock($lock, LOCK_EX)) {
            return;
        }
        try {
            $fresh = self::read();
            if ($fresh['state'] !== 'done' || !empty($fresh['recorded']) || ($fresh['started'] ?? null) !== ($state['started'] ?? null)) {
                return;
            }
            $list = Settings::get(self::HISTORY_KEY);
            $list = is_array($list) ? array_values($list) : [];
            if (!array_filter($list, fn($h) => ($h['started'] ?? null) === $fresh['started'])) {
                $keep = ['name', 'kind', 'ip', 'link_mbps', 'duplex', 'ping_ms', 'down_mbps', 'up_mbps', 'remote_ip', 'error', 'skipped'];
                array_unshift($list, [
                    'started' => $fresh['started'], 'finished' => $fresh['finished'] ?? null, 'interrupted' => !empty($fresh['interrupted']),
                    'target' => $fresh['target'] ?? null,
                    'results' => array_map(fn($r) => array_intersect_key((array) $r, array_flip($keep)), $fresh['results'] ?? []),
                ]);
                Settings::set(self::HISTORY_KEY, array_slice($list, 0, self::HISTORY_MAX));
            }
            // Yarıda kesilen (süreç ölmüş) ölçümün dosyası «running» kalır: işaret yalnız gerçekten bitmiş dosyaya yazılır.
            $raw = json_decode((string) @file_get_contents(self::STATE), true);
            if (is_array($raw) && ($raw['state'] ?? '') === 'done' && ($raw['started'] ?? null) === $fresh['started']) {
                $raw['recorded'] = true;
                file_put_contents(self::STATE, json_encode($raw, JSON_UNESCAPED_UNICODE), LOCK_EX);
            }
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    /**
     * Ölçümü başlatır; zaten çalışıyorsa 400. «running» durumu süreç açılmadan ÖNCE, kilit altında yazılır: önceden
     * süreç ilk durumunu yazana dek dosyada eski «done» kalıyor, arayüz bunu görüp «Yeniden ölç»ü açıyor ve ikinci
     * tık «zaten çalışıyor» hatası veriyordu (2026-12-15).
     */
    public function start(Request $request, array $user): array
    {
        $lock = fopen(self::LOCK, 'c');
        if ($lock === false || !flock($lock, LOCK_EX)) {
            throw ApiError::badRequest('Hız testi başlatılamadı (kilit alınamadı).');
        }
        try {
            if (self::read()['state'] === 'running') {
                throw ApiError::badRequest('Hız testi zaten çalışıyor.');
            }
            // pid 0: süreç henüz kendi pid'ini yazmadı (bkz. read: STARTUP_GRACE). Hedef bilgisi python yazana dek boş.
            $initial = ['state' => 'running', 'started' => time(), 'pid' => 0, 'total' => 0, 'steps_total' => 0, 'step' => 0, 'interfaces' => [], 'partial' => null,
                'current' => null, 'current_ip' => '', 'phase' => 'start', 'phase_label' => 'Hazırlanıyor', 'live' => null,
                'target' => ['name' => 'Cloudflare Speed Test', 'host' => 'speed.cloudflare.com', 'ip' => ''], 'results' => []];
            file_put_contents(self::STATE, json_encode($initial, JSON_UNESCAPED_UNICODE), LOCK_EX);
            // Sabit komut: kullanıcı girdisi içermez. setsid: php-fpm isteği bitince süreç onunla birlikte ölmesin.
            exec('cd /tmp && PYTHONPATH=/opt/ankamon/worker setsid nohup python3 -m ankamon.speedtest >/dev/null 2>&1 &');
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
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
            $age = time() - (int) ($state['started'] ?? 0);
            $alive = $pid > 0 ? is_dir("/proc/$pid") : $age <= self::STARTUP_GRACE;
            if (!$alive || $age > self::STALE_AFTER) {
                $state['state'] = 'done';
                $state['interrupted'] = true;
            }
        }
        // Arayüz adım içi ilerlemeyi sunucu saatine göre hesaplar (tarayıcı saati farklı olabilir).
        $state['now'] = round(microtime(true), 2);
        return $state;
    }
}
