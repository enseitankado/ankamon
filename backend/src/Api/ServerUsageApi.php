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

use Ankamon\Core\DataStores;
use Ankamon\Core\Db;
use Ankamon\Core\Request;
use Ankamon\Core\Supervisor;

/**
 * Alt çubuğun CPU/RAM/Disk/Ağ panellerine tıklanınca açılan "kaynak kullanımı" penceresinin verisi (kullanıcı isteği
 * 2026-12-09; frontend ui.statusbar.ServerUsageWindow). Yalnız yönetici: süreçlerin komut satırları ve bağlantıların uzak
 * uçları (cihaz IP'leri) görünür — SSH etkinliği penceresiyle aynı düzey.
 *
 * Ölçümleri worker/ankamon/serverusage.py alır (connwatch döngüsünde, root): /proc/<pid>/io başka kullanıcının sürecinde
 * PHP'den ("nobody") okunamaz, CPU/G/Ç oranları iki örnek arasındaki farktan hesaplanır. Her istek ilgili `want` dosyasına
 * dokunur; pencere kapanınca (istek gelmeyince) örnekleme kendiliğinden durur. Burada yalnız okunur, sunuma çevrilir:
 * süreç adı (komut satırından), servis (supervisord programı — süreç zincirinde yukarı çıkılarak), açıklamalar.
 * Süreçler ve Ağ uçları ölçücünün özetini de (summary: ana makinenin tamamı ve Ankamon konteyneri yan yana) döndürür —
 * pencerenin üstündeki karşılaştırma her sekmede görünür. Pencere 0,5 sn'de bir yoklar; ölçücü de açıkken o sıklıkta örnekler.
 */
final class ServerUsageApi
{
    private const DIR = '/run/ankamon/server-usage';
    // connwatch'ın bağlantı örneklemesi (süreç başına TCP trafiği ve Ağ sekmesinin bağlantıları) — bkz. SshActivityApi.
    private const CONNWATCH_DIR = '/run/ankamon/ssh-activity';
    // Ölçüm dosyası bundan eskiyse (izleyici durmuş/yeni uyanıyor) "hazır değil" döner.
    private const STALE_SECONDS = 15;
    private const DATA = '/data';

    // Supervisord programı olmayan süreçlerin "servis" adı ve açıklaması.
    private const SUPERVISOR_SERVICE = 'supervisord';
    private const OUTSIDE_SERVICE = 'konteyner dışı';
    private const SPECIAL_SERVICE_NOTES = [
        self::SUPERVISOR_SERVICE => 'Servis yöneticisi: konteynerin bütün servislerini başlatır ve izler',
        self::OUTSIDE_SERVICE => 'Ana makineden konteynere çalıştırılan komut (docker exec) — Ankamon servisi değil',
    ];

    /**
     * GET /api/system/usage/processes[?net=1] — süreç başına CPU, bellek, disk G/Ç, TCP trafiği. net=1 (Süreçler sekmesi):
     * connwatch'ın bağlantı örneklemesi de sürdürülür (Ağ sütunu); Disk sekmesi ağa bakmaz, `ss` boşuna çalışmasın.
     */
    public function processes(Request $request, array $user): array
    {
        @touch(self::DIR . '/want');
        if ($request->query('net') === '1') {
            @touch(self::CONNWATCH_DIR . '/want');
        }
        $data = self::readFresh(self::DIR . '/procs.json');
        if ($data === null) {
            return ['ready' => false, 'procs' => []];
        }
        $byPid = [];
        foreach ($data['procs'] ?? [] as $p) {
            $byPid[(int) $p['pid']] = $p;
        }
        $programs = self::supervisorPrograms();
        $notes = [];
        foreach (ServicesApi::services() as $name => $def) {
            $notes[$name] = $def[0];
        }
        $net = self::tcpRateByPid();
        $rows = [];
        foreach ($byPid as $pid => $p) {
            $service = self::serviceOf($pid, $byPid, $programs);
            $rd = $p['rd'] ?? null;
            $wr = $p['wr'] ?? null;
            $rows[] = [
                'key' => $pid . ':' . ($p['start'] ?? 0),
                'pid' => $pid,
                'ppid' => (int) ($p['ppid'] ?? 0),
                'name' => self::processTitle((string) ($p['cmd'] ?? ''), (string) ($p['comm'] ?? '')),
                'service' => $service,
                'service_note' => $notes[$service] ?? self::SPECIAL_SERVICE_NOTES[$service] ?? '',
                'user' => (string) ($p['user'] ?? ''),
                'state' => (string) ($p['state'] ?? ''),
                'threads' => (int) ($p['threads'] ?? 0),
                'cpu' => $p['cpu'] ?? null,
                // Bellek KiB: anon = yalnız sürecin kendisinin (özel), shmem = paylaşılan, rss = toplam yerleşik.
                'mem' => (int) ($p['anon'] ?? 0),
                'shm' => (int) ($p['shmem'] ?? 0),
                'rss' => (int) ($p['rss'] ?? 0),
                'rd' => $rd,
                'wr' => $wr,
                'disk' => $rd === null || $wr === null ? null : $rd + $wr,
                'net' => $net === null ? null : ($net[$pid] ?? 0),
                'cmd' => (string) ($p['cmd'] ?? '') !== '' ? (string) $p['cmd'] : '[' . ($p['comm'] ?? '') . ']',
            ];
        }
        return [
            'ready' => true,
            'ts' => $data['ts'],
            'interval' => $data['dt'] ?? null,
            'ncpu' => (int) ($data['ncpu'] ?? 1),
            'mem' => $data['mem'] ?? [],
            'summary' => $data['summary'] ?? null,
            'net_ready' => $net !== null,
            'procs' => $rows,
        ];
    }

    /** GET /api/system/usage/network — arabirim başına trafik + Ankamon süreçlerinin açık TCP bağlantıları. */
    public function network(Request $request, array $user): array
    {
        @touch(self::DIR . '/want');
        $data = self::readFresh(self::DIR . '/procs.json');
        // Bağlantılar ve cihaz adları SSH etkinliği penceresinin "Tüm bağlantılar"ıyla aynı kaynaktan (connwatch).
        $conns = (new SshActivityApi())->connections($request, $user);
        return [
            'ready' => $data !== null,
            'ts' => $data['ts'] ?? null,
            'summary' => $data['summary'] ?? null,
            'ifaces' => $data['ifaces'] ?? [],
            'conns_ready' => (bool) ($conns['ready'] ?? false),
            'conns' => $conns['conns'] ?? [],
            'names' => $conns['names'] ?? [],
        ];
    }

    /** GET /api/system/usage/disk-space — /data alt dizinlerinin boyutu (du, önbellekli) ve diskin doluluğu. */
    public function diskSpace(Request $request, array $user): array
    {
        @touch(self::DIR . '/want-space');
        $raw = @file_get_contents(self::DIR . '/space.json');
        $data = $raw === false ? null : json_decode($raw, true);
        $fresh = is_array($data) && (@filemtime(self::DIR . '/space.json') ?: 0) >= time() - self::STALE_SECONDS;
        if (!$fresh || !is_array($data['dirs'] ?? null) || !isset($data['ts']) || !$data['ts']) {
            return ['ready' => false, 'running' => true, 'rows' => [], 'fs' => $fresh ? ($data['fs'] ?? null) : null];
        }
        $fs = $data['fs'] ?? null;
        $rows = [];
        $sum = 0;
        foreach ($data['dirs'] as $name => $bytes) {
            [$label, $note] = DataStores::dirLabel((string) $name);
            $bytes = (int) $bytes;
            $sum += $bytes;
            $dbNote = $name === 'postgres' ? self::databaseSizesNote($bytes) : '';
            if ($dbNote !== '') {
                $note = ($note !== null ? $note . ' — ' : '') . $dbNote;
            }
            $rows[] = [
                'key' => 'dir:' . $name,
                'store' => $label,
                'path' => self::DATA . '/' . $name,
                'bytes' => $bytes,
                'note' => $note ?? 'Tanımsız dizin',
            ];
        }
        // du /data altını ölçer; diskteki geri kalan kullanım (işletim sistemi, Docker imajları …) ayrı satır — RAM'deki gibi
        // "toplam neden tutmuyor" sorusu kalmasın.
        if (is_array($fs) && isset($fs['total'], $fs['free'])) {
            $other = (int) $fs['total'] - (int) $fs['free'] - $sum;
            if ($other > 0) {
                $rows[] = [
                    'key' => 'other', 'store' => 'Diskteki diğer dosyalar', 'path' => '(' . self::DATA . ' dışı)',
                    'bytes' => $other,
                    'note' => "Ankamon'un veri dizini dışında aynı diskte duran her şey: işletim sistemi, Docker imajları ve "
                        . 'konteynerleri, başka programlar',
                ];
            }
        }
        return [
            'ready' => true,
            'running' => (bool) ($data['running'] ?? false),
            'ts' => $data['ts'],
            'took' => $data['took'] ?? null,
            'fs' => $fs,
            'rows' => $rows,
        ];
    }

    /** POST /api/system/usage/disk-space — "Yeniden hesapla": ölçücü bir sonraki turda du'yu yeniden çalıştırır. */
    public function recomputeDiskSpace(Request $request, array $user): array
    {
        @touch(self::DIR . '/want-space');
        return ['ok' => @touch(self::DIR . '/space-request')];
    }

    /**
     * GET /api/system/usage/sensors?from=<epoch>&to=<epoch>&buckets=<n> — sunucunun sıcaklıkları (kullanıcı isteği 2026-12-20):
     * anlık sensörler (worker serversensors.py) ve geçmiş (tasks/server_sensors.py, dakikada bir). Geçmiş zaman kovalarına
     * toplanır: sensör başına [t, ortalama, en düşük, en yüksek].
     */
    public function sensors(Request $request, array $user): array
    {
        $now = self::readFresh(self::DIR . '/sensors.json', 60);
        $to = (int) $request->query('to', '0') ?: time();
        $from = (int) $request->query('from', '0') ?: $to - 86400;
        $buckets = max(20, min(800, (int) $request->query('buckets', '240')));
        $need = max(60, (int) ceil(max(60, $to - $from) / $buckets));
        $bucket = 86400;
        foreach ([60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200] as $size) {
            if ($size >= $need) {
                $bucket = $size;
                break;
            }
        }
        $series = [];
        foreach (Db::all(
            'SELECT (ts / ?::bigint) * ?::bigint AS t, sensor, max(kind) AS kind, max(label) AS label,
                    avg(value) AS a, min(value) AS lo, max(value) AS hi
             FROM server_sensor_history WHERE ts BETWEEN ? AND ? GROUP BY 1, 2 ORDER BY 1',
            [$bucket, $bucket, $from, $to]
        ) as $r) {
            $id = (string) $r['sensor'];
            $series[$id] ??= ['id' => $id, 'kind' => $r['kind'], 'label' => $r['label'], 'points' => []];
            $series[$id]['label'] = $r['label'];
            $series[$id]['points'][] = [(int) $r['t'], round((float) $r['a'], 1), round((float) $r['lo'], 1), round((float) $r['hi'], 1)];
        }
        return [
            'ready' => $now !== null,
            'current' => $now,
            'from' => $from,
            'to' => $to,
            'bucket' => $bucket,
            'first' => (int) Db::value('SELECT min(ts) FROM server_sensor_history'),
            'series' => array_values($series),
        ];
    }

    /** @return array<int, string> supervisord programlarının ana süreçleri: pid → program adı */
    private static function supervisorPrograms(): array
    {
        try {
            $out = [];
            foreach (Supervisor::processes() as $p) {
                if ((int) ($p['pid'] ?? 0) > 0) {
                    $out[(int) $p['pid']] = (string) $p['name'];
                }
            }
            return $out;
        } catch (\Throwable) {
            return [];
        }
    }

    /** Sürecin servisi: süreç zincirinde yukarı çıkılır, ilk supervisord programı (yoksa supervisord / konteyner dışı). */
    private static function serviceOf(int $pid, array $byPid, array $programs): string
    {
        $cur = $pid;
        for ($i = 0; $i < 64 && $cur > 0; $i++) {
            if (isset($programs[$cur])) {
                return $programs[$cur];
            }
            if ($cur === 1) {
                return self::SUPERVISOR_SERVICE;
            }
            $cur = (int) ($byPid[$cur]['ppid'] ?? 0);
        }
        return self::OUTSIDE_SERVICE;
    }

    /**
     * Okunur süreç adı. Kendine başlık koyan süreçler başlığıyla ("postgres: checkpointer", "php-fpm: pool www"; postgres
     * istemci bağlantısının adres(port) kısmı atılır), yorumlayıcıyla çalışan modül/betik adıyla ("python3 -m ankamon.runner"
     * → ankamon.runner, "/bin/sh …/backup.sh" → backup.sh), öteki her şey programın adıyla.
     */
    private static function processTitle(string $cmd, string $comm): string
    {
        if ($cmd === '') {
            return '[' . $comm . ']';
        }
        if (preg_match('/^([\w.-]+): (.+)$/u', $cmd, $m)) {
            $title = preg_replace('/\s\S+\(\d+\)/', '', $m[2]) ?? $m[2];
            $title = preg_replace('/^(master process)\b.*$/', '$1', $title) ?? $title;
            return $m[1] . ': ' . trim($title);
        }
        $args = preg_split('/\s+/', $cmd) ?: [$cmd];
        $bin = basename($args[0]);
        if (preg_match('/^(python[\d.]*|sh|ash|bash|dash|php[\d.]*|perl|node)$/', $bin)) {
            $n = count($args);
            for ($i = 1; $i < $n; $i++) {
                $arg = $args[$i];
                if ($arg === '-m' && isset($args[$i + 1])) {
                    return $args[$i + 1];
                }
                if ($arg === '-c') {
                    return $bin . ' -c …';
                }
                if ($arg !== '' && $arg[0] !== '-') {
                    return basename($arg);
                }
            }
        }
        return $bin;
    }

    /**
     * Süreç başına anlık TCP trafiği (bayt/sn, alma + gönderme) — connwatch'ın son örneğinden; örnek yoksa/bayatsa null
     * (arayüz "ölçülüyor" der). Yalnız TCP ve döngü dışı (loopback olmayan) bağlantılar sayılır.
     * @return array<int, int>|null
     */
    private static function tcpRateByPid(): ?array
    {
        $data = json_decode((string) @file_get_contents(self::CONNWATCH_DIR . '/conns.json'), true);
        if (!is_array($data) || !isset($data['ts']) || $data['ts'] < time() - self::STALE_SECONDS) {
            return null;
        }
        $out = [];
        foreach ($data['conns'] ?? [] as $c) {
            $pid = (int) ($c['pid'] ?? 0);
            $out[$pid] = ($out[$pid] ?? 0) + (int) round(($c['rate_in'] ?? 0) + ($c['rate_out'] ?? 0));
        }
        return $out;
    }

    /** Veritabanı dizininin açıklamasına veritabanı boyutları: "ankamon 1,2 GB · grafana 12 MB · WAL ve diğer …". */
    private static function databaseSizesNote(int $dirBytes): string
    {
        try {
            // pg_database_size CONNECT yetkisi ister; yetkisiz veritabanı (varsa) atlanır, sorgu hata vermez.
            $dbs = Db::all("SELECT datname, CASE WHEN has_database_privilege(oid, 'CONNECT') THEN pg_database_size(oid) END AS bytes
                FROM pg_database WHERE NOT datistemplate ORDER BY 2 DESC NULLS LAST");
        } catch (\Throwable) {
            return '';
        }
        $parts = [];
        $sum = 0;
        foreach ($dbs as $db) {
            if ($db['bytes'] === null) {
                continue;
            }
            $sum += (int) $db['bytes'];
            $parts[] = $db['datname'] . ' veritabanı ' . self::humanBytes((int) $db['bytes']);
        }
        if ($parts && $dirBytes > $sum) {
            $parts[] = 'günlük (WAL) ve diğer ' . self::humanBytes($dirBytes - $sum);
        }
        return implode(' · ', $parts);
    }

    private static function humanBytes(int $bytes): string
    {
        $units = ['B', 'KB', 'MB', 'GB', 'TB'];
        $v = (float) $bytes;
        $i = 0;
        while ($v >= 1024 && $i < count($units) - 1) {
            $v /= 1024;
            $i++;
        }
        return str_replace('.', ',', $i === 0 ? (string) $bytes : sprintf($v >= 100 ? '%.0f' : '%.1f', $v)) . ' ' . $units[$i];
    }

    /** Ölçüm dosyası ($stale saniyeden tazeyse) — yoksa null. */
    private static function readFresh(string $path, int $stale = self::STALE_SECONDS): ?array
    {
        $data = json_decode((string) @file_get_contents($path), true);
        if (!is_array($data) || !isset($data['ts']) || $data['ts'] < time() - $stale) {
            return null;
        }
        return $data;
    }
}
