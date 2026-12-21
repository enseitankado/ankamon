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
// Eksikti (2026-12-21): Db sınıfı Ankamon\Api\Db diye aranıp bulunamıyor, Geçmiş sekmesi her istekte 500 alıp «Yükleniyor…»da
// kalıyor, biten ölçüm de geçmişe yazılamıyordu.
use Ankamon\Core\Db;
use Ankamon\Core\Request;

/**
 * Ağ ▸ Varlıklar ▸ Ağlar ▸ Hız testi (kullanıcı isteği 2026-12-14): sunucunun bütün arabirimlerinin internet hızı.
 * Ölçümü arka planda worker/ankamon/speedtest.py (root servis «speedtest», istek dosyasıyla) yapar (arabirim başına gecikme + indirme + yükleme, ~15 sn/arabirim);
 * ilerleme ve sonuç /tmp/ankamon-speedtest.json'a yazılır, arayüz status() ile yoklar. Aynı anda tek ölçüm çalışır
 * (testler hattı paylaştığından birbirini bozardı); son sonuç yeni ölçüme kadar kalır.
 */
final class SpeedTestApi
{
    private const STATE = '/tmp/ankamon-speedtest.json';
    private const LOCK = '/tmp/ankamon-speedtest.lock';
    private const REQUEST = '/tmp/ankamon-speedtest.req';   // root servis (supervisord «speedtest») görünce ölçümü başlatır
    private const SKIP_IFACE = '/^(lo|docker|br-|veth|virbr|tun|tap)/';   // worker speedtest.SKIP ile aynı
    private const STALE_AFTER = 600;   // sn; süreç ölmüş ya da takılmışsa «çalışıyor» durumu bu süreden sonra yok sayılır
    private const STARTUP_GRACE = 20;

    /** Son/süren ölçümün durumu: {state: none|running|done, results: [...], …} (bkz. worker speedtest.py). */
    public function status(Request $request, array $user): array
    {
        $state = self::read();
        if ($state['state'] === 'done' && empty($state['recorded'])) {
            self::record($state);
        }
        // Pencere açılınca ölçülebilecek arabirimler (bağlı olanlar) hemen görünsün — ölçüm hiç yapılmamış olsa da.
        $state['available'] = self::available();
        return $state;
    }

    /** Ölçülebilir arabirimler: sanal olmayan, açık ve bağlantısı (carrier) olan. */
    private static function available(): array
    {
        $out = [];
        foreach (@scandir('/sys/class/net') ?: [] as $name) {
            if ($name === '.' || $name === '..' || preg_match(self::SKIP_IFACE, $name)) {
                continue;
            }
            if (trim((string) @file_get_contents("/sys/class/net/$name/carrier")) === '1') {
                $out[] = $name;
            }
        }
        sort($out);
        return $out;
    }

    /**
     * Geçmiş ölçümler — Hız testi ▸ Geçmiş sekmesi (kullanıcı isteği 2026-12-15: binlerce ölçüm). Yanıt zaman aralığına
     * (from/to, epoch sn; yoksa bütün kayıt) ve istenen en çok «buckets» (varsayılan 240) zaman kovasına göre SQL'de toplanır:
     * kova başına arabirim başına ortalama / en düşük / en yüksek (indirme, yükleme Mb/s; gecikme ms). Aralıktaki ölçüm sayısı
     * kovadan azsa ham noktalar döner (bucket 0). «span» bütün kaydın ilk/son zamanı, «latest» son koşunun ağ etkinliği.
     * @return array{span: array, total: int, bucket: int, from: int, to: int, ifaces: array, points: array, latest: ?array}
     */
    public function history(Request $request, array $user): array
    {
        // MIN/MAX ts dizinden okunur; koşu sayısı noktaları baştan sona taramadan (COUNT DISTINCT yerine) koşu tablosundan sayılır.
        $span = Db::one('SELECT MIN(ts) AS first, MAX(ts) AS last,
                (SELECT COUNT(*) FROM speedtest_runs r WHERE EXISTS (SELECT 1 FROM speedtest_points p WHERE p.started = r.started)) AS runs
            FROM speedtest_points') ?? [];
        $first = (int) ($span['first'] ?? 0);
        $last = (int) ($span['last'] ?? 0);
        $from = max($first, (int) $request->query('from', '0'));
        $to = (int) $request->query('to', '0');
        $to = $to > 0 ? min($last, $to) : $last;
        $buckets = max(20, min(800, (int) $request->query('buckets', '240')));
        $iface = trim((string) $request->query('iface', ''));
        $where = 'ts BETWEEN ? AND ?' . ($iface !== '' ? ' AND name = ?' : '');
        $args = [$from, $to] + ($iface !== '' ? [2 => $iface] : []);
        $inRange = (int) Db::value("SELECT COUNT(*) FROM speedtest_points WHERE $where", $args);
        $bucket = 0;
        if ($inRange > $buckets) {
            // «Güzel» kova uzunlukları; aralık en çok $buckets kovaya düşsün.
            $need = (int) ceil(max(1, $to - $from) / $buckets);
            foreach ([60, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800, 604800] as $size) {
                $bucket = $size;
                if ($size >= $need) {
                    break;
                }
            }
        }
        $group = $bucket > 0 ? '(ts / ?::bigint) * ?::bigint' : 'ts';
        $stat = static fn(string $col): string => "AVG($col) AS {$col}_avg, MIN($col) AS {$col}_min, MAX($col) AS {$col}_max";
        $rows = Db::all(
            "SELECT $group AS t, name, COUNT(*) AS n, " . $stat('down_mbps') . ', ' . $stat('up_mbps') . ', ' . $stat('ping_ms') . "
             FROM speedtest_points WHERE $where AND (down_mbps IS NOT NULL OR up_mbps IS NOT NULL OR ping_ms IS NOT NULL)
             GROUP BY 1, name ORDER BY 1, name",
            array_merge($bucket > 0 ? [$bucket, $bucket] : [], $args)
        );
        $triple = static fn(array $r, string $col): ?array => $r["{$col}_avg"] === null ? null
            : [round((float) $r["{$col}_avg"], 2), round((float) $r["{$col}_min"], 2), round((float) $r["{$col}_max"], 2)];
        $points = array_map(static fn(array $r): array => [
            't' => (int) $r['t'], 'name' => $r['name'], 'n' => (int) $r['n'],
            'down' => $triple($r, 'down_mbps'), 'up' => $triple($r, 'up_mbps'), 'ping' => $triple($r, 'ping_ms'),
        ], $rows);
        $latest = Db::one('SELECT started, finished, activity FROM speedtest_runs ORDER BY started DESC LIMIT 1');
        if ($latest !== null) {
            $latest = ['started' => (int) $latest['started'], 'finished' => $latest['finished'] === null ? null : (int) $latest['finished'],
                'activity' => json_decode((string) $latest['activity'], true) ?: []];
        }
        return [
            'span' => ['first' => $first, 'last' => $last], 'total' => (int) ($span['runs'] ?? 0), 'bucket' => $bucket, 'from' => $from,
            'to' => $to, 'ifaces' => array_column(Db::all('SELECT DISTINCT name FROM speedtest_points ORDER BY name'), 'name'),
            'points' => $points, 'latest' => $latest,
        ];
    }

    /**
     * Biten ölçümü geçmişe bir kez ekler (kullanıcı isteği 2026-12-15). Ölçümü yapan süreç veritabanına bağlanmadığından kayıt,
     * bitmiş durumu ilk okuyan istekte (ya da zamanlanmış görev bitince worker'da — speedtest_history.record) yapılır; kilit +
     * «started» tekilliği aynı ölçümün iki kez yazılmasını önler, durum dosyası «recorded» ile işaretlenir.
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
            $started = (int) $fresh['started'];
            $ts = (int) ($fresh['finished'] ?? $started);
            Db::transaction(static function () use ($fresh, $started, $ts): void {
                Db::exec(
                    'INSERT INTO speedtest_runs (started, finished, interrupted, target, activity) VALUES (?, ?, ?::boolean, ?::jsonb, ?::jsonb)
                     ON CONFLICT DO NOTHING',
                    [$started, $fresh['finished'] ?? null, !empty($fresh['interrupted']) ? 'true' : 'false',
                        json_encode($fresh['target'] ?? null), json_encode(array_slice((array) ($fresh['activity'] ?? []), 0, 300), JSON_UNESCAPED_UNICODE)]
                );
                foreach ((array) ($fresh['results'] ?? []) as $r) {
                    if (!empty($r['skipped']) || empty($r['name'])) {
                        continue;
                    }
                    Db::exec(
                        'INSERT INTO speedtest_points (started, name, ts, kind, ip, link_mbps, duplex, ping_ms, down_mbps, up_mbps, remote_ip, error)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
                        [$started, $r['name'], $ts, $r['kind'] ?? null, $r['ip'] ?? null, $r['link_mbps'] ?? null, $r['duplex'] ?? null,
                            $r['ping_ms'] ?? null, $r['down_mbps'] ?? null, $r['up_mbps'] ?? null, $r['remote_ip'] ?? null, $r['error'] ?? null]
                    );
                }
            });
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
            $initial = ['state' => 'running', 'started' => time(), 'pid' => 0, 'total' => 0, 'steps_total' => 0, 'step' => 0, 'interfaces' => [], 'partial' => null, 'activity' => [], 'activity_windows' => 0, 'activity_note' => '',
                'current' => null, 'current_ip' => '', 'phase' => 'start', 'phase_label' => 'Hazırlanıyor', 'live' => null,
                'target' => ['name' => 'Cloudflare Speed Test', 'host' => 'speed.cloudflare.com', 'ip' => ''], 'results' => []];
            file_put_contents(self::STATE, json_encode($initial, JSON_UNESCAPED_UNICODE), LOCK_EX);
            // Ölçümü root servis yapar (paralel ağ etkinliği ölçümü ham paket yakalar; php-fpm «nobody» yapamaz).
            if (@file_put_contents(self::REQUEST, (string) time()) === false) {
                throw ApiError::badRequest('Hız testi başlatılamadı (istek yazılamadı).');
            }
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
