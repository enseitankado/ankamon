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

/**
 * Konteynerin anlık kaynak kullanımı (StatusBar'ın üst çubuğu, 1 sn'de bir yoklanır).
 *
 * Oranlar (CPU, disk, ağ) iki ardışık istek arasındaki farktan hesaplanır; bu yüzden önceki
 * örnek /run/ankamon/sysstat-prev.json'da tutulur (PHP-FPM istekler arası durum tutmaz).
 * CPU, RAM ve Disk cgroup v2'den okunur (Docker varsayılanı) — konteynerin KENDİ kullanımıdır, ana makinenin
 * tamamı değil: CPU ana makinenin bütün çekirdeklerinin toplamına göre, RAM önbellek hariç (bkz. readMemory) ve sınır
 * yoksa ana makinenin toplam belleğine göre. Ağ ise ANA MAKİNENİN tamamıdır: konteyner ana makinenin ağını kullandığından
 * (network_mode: host) /proc/net/dev ana makinenin kartlarını gösterir; yalnız gerçek arabirimler sayılır
 * (lo/docker/br-/veth hariç). Ana makinenin CPU/RAM/disk yüzdeleri panele tıklanınca açılan pencerede (ServerUsageApi).
 */
final class SystemApi
{
    // /run/ankamon/php: FPM havuzunun ("nobody") yazabildiği tek alt dizin (bkz. services/php-fpm.sh).
    private const STATE_FILE = '/run/ankamon/php/sysstat-prev.json';
    // Önceki örnek bundan daha eskiyse oran hesaplanmaz (sayfa yeni açıldı ya da uzun duraklama).
    private const MAX_GAP_SECONDS = 10.0;
    // Önceki örnek herkese ortaktır: iki oturum art arda sorunca aralık milisaniyelere iniyor, hız ya 0 ya da anlık sıçrama çıkıyordu.
    // Bundan yakın istek son hesaplanan oranları alır, örnek yenilenmez.
    private const MIN_GAP_SECONDS = 0.5;
    private const RATES = ['cpu_percent', 'disk_read_mbps', 'disk_write_mbps', 'net_rx_mbit', 'net_tx_mbit'];
    // Bellek cgroup'u kapalı sunucuda süreç taraması bu sıklıkta yenilenir (bkz. processMemory).
    private const PROC_MEM_SECONDS = 3.0;
    // Sıcaklık sensörleri (worker serversensors.py 10 sn'de bir yazar); bundan eskiyse gösterilmez.
    private const SENSORS_FILE = '/run/ankamon/server-usage/sensors.json';
    private const SENSORS_STALE_SECONDS = 60;

    /** @param array<string,mixed>|null $user */
    public function stats(?\Ankamon\Core\Request $request = null, ?array $user = null): array
    {
        $now = microtime(true);
        $cpuUsec = self::readCpuUsec();
        $prev = self::readPrevState();
        $mem = self::readMemory($now, $prev);
        $io = self::readDiskIo();
        $net = self::readNetwork();

        $elapsed = $prev !== null ? $now - $prev['t'] : null;
        $valid = $elapsed !== null && $elapsed > 0 && $elapsed <= self::MAX_GAP_SECONDS;

        $result = [
            // Önbellek hariç (kullanıcı isteği 2026-12-09); mem_cache_mb ipucunda ayrıca gösterilir.
            'mem_used_mb' => round($mem['used'] / 1048576, 1),
            'mem_cache_mb' => round($mem['cache'] / 1048576, 1),
            // true: çekirdekte bellek cgroup'u kapalı, değer süreçlerden hesaplandı (ör. Raspberry Pi OS).
            'mem_estimated' => $mem['proc'] !== null,
            // Sunucunun işlemci/disk/anakart sıcaklıkları (°C; sensörü olmayan null) — kullanıcı isteği 2026-12-20.
            'temps' => self::temps(),
            'mem_total_mb' => $mem['total'] !== null ? round($mem['total'] / 1048576, 1) : null,
            // true: payda konteynere konmuş bellek sınırı; false: ana makinenin toplam belleği.
            'mem_limited' => $mem['limited'],
            'mem_percent' => $mem['total'] ? round($mem['used'] / $mem['total'] * 100, 1) : null,
            'ncpu' => self::nproc(),
            'net_ifaces' => $net['names'],
            'cpu_percent' => null,
            'disk_read_mbps' => null,
            'disk_write_mbps' => null,
            'net_rx_mbit' => null,
            'net_tx_mbit' => null,
            // Alt çubuğun en sağındaki sunucu saati (kullanıcı isteği 2026-11-26): sunucunun saati ve saat dilimi — tarayıcının
            // saati yanlış olsa da sunucunun zamanı gösterilir (loglar/işler bu saatle damgalanır).
            'server_time' => round($now, 3),
            'server_tz' => date_default_timezone_get(),
            'server_tz_offset' => (int) date('Z'),
            // Saatin ipucu (kullanıcı isteği 2026-12-24): sunucu saatinin gerçek saatten farkı (önbellekli NTP/HTTP ölçümü) ve ana
            // makinenin açık kalma süresi.
            'clock_check' => \Ankamon\Core\ClockCheck::status(),
            'host_uptime' => \Ankamon\Core\ClockCheck::hostUptime(),
            // Varlık grubu değişiklik sayacı (göç 083, kullanıcı isteği 2026-12-07): üyelik, grup ya da grup yetkisi değişince
            // ilerler; arayüz değişince grupları ve listeleri hemen tazeler (ui.StatusBar → ui.network.Ops.MEMBERSHIP_CHANGED).
            'asset_groups_rev' => self::assetGroupsRevision(),
            // Varlıkların çevrim içi durumu imzası (kullanıcı isteği 2026-12-10): bir varlık açılınca/kapanınca değişir; arayüz sol
            // menüdeki grup sayılarını («Grup (çevrim içi/toplam)») beklemeden tazeler (ui.StatusBar → ui.network.Ops.ONLINE_CHANGED).
            'assets_online_sig' => self::assetsOnlineSignature($user),
            // Sensör verisi gelen cihazların imzası (kullanıcı isteği 2026-12-24): bir cihazdan ilk veri gelince değişir; arayüz sol
            // menüde grubun ve alt grubun «Sensörler» seçeneğini hemen oluşturur (ui.network.Ops.SENSORS_CHANGED).
            'sensors_sig' => self::sensorsSignature($user),
            // Kontrollü kapatma duyurusu (Sistem ▸ Kapat, kullanıcı isteği 2026-12-09): açık her oturum saniyede bir sorduğundan
            // geri sayım penceresi (ui.system.ShutdownNotice) ~1 sn'de açılır; kapatmayı yapan oturumda mine=true.
            'shutdown' => \Ankamon\Core\Shutdown::notice($user),
            // Yaklaşan yeniden başlatma (eklenti ekleme/silme, güncelleme — kullanıcı isteği 2026-12-12): işlemi başlatan hariç herkese
            // «Ankamon birazdan yeniden başlayacak» uyarısı (ui.system.RestartNotice; bkz. UpdateControl::restartNotice).
            'restart_notice' => \Ankamon\Core\UpdateControl::restartNotice((int) $user['id']),
            // Sunucudaki arayüz sürümü (kullanıcı isteği 2026-12-19): açık sayfanınkinden farklıysa «Yeni sürüm yayında» uyarısı
            // (ui.system.UpdateNotice). İmaj derlenirken yazılır (bkz. Dockerfile arayuz-surumu.txt); dosya yoksa null.
            'ui_version' => self::uiVersion(),
        ];

        if ($valid && $elapsed < self::MIN_GAP_SECONDS) {
            return array_replace($result, array_intersect_key((array) ($prev['rates'] ?? []), array_flip(self::RATES)));
        }
        if ($valid) {
            // cpu.stat mikrosaniye cinsinden; nproc() çekirdeğe göre normalize edilip 0-100 aralığına getirilir.
            $result['cpu_percent'] = round(
                ($cpuUsec - $prev['cpu_usec']) / 1_000_000 / $elapsed / max(1, self::nproc()) * 100, 1
            );
            $result['disk_read_mbps'] = round(max(0, $io['rbytes'] - $prev['io_rbytes']) / 1048576 / $elapsed, 2);
            $result['disk_write_mbps'] = round(max(0, $io['wbytes'] - $prev['io_wbytes']) / 1048576 / $elapsed, 2);
            $result['net_rx_mbit'] = round(max(0, $net['rx'] - $prev['net_rx']) * 8 / 1_000_000 / $elapsed, 2);
            $result['net_tx_mbit'] = round(max(0, $net['tx'] - $prev['net_tx']) * 8 / 1_000_000 / $elapsed, 2);
        }

        self::writeState([
            't' => $now, 'cpu_usec' => $cpuUsec,
            'io_rbytes' => $io['rbytes'], 'io_wbytes' => $io['wbytes'],
            'net_rx' => $net['rx'], 'net_tx' => $net['tx'],
            'proc_mem' => $mem['proc'],
            'rates' => array_intersect_key($result, array_flip(self::RATES)),
        ]);

        return $result;
    }

    private static function uiVersion(): ?string
    {
        $v = trim((string) @file_get_contents('/opt/ankamon/arayuz-surumu.txt'));
        return $v === '' ? null : $v;
    }

    /** Göç 083'ün dizisi; dizi yoksa (göç öncesi) ya da okunamazsa null — arayüz tazelemeyi tetiklemez. */
    private static function assetGroupsRevision(): ?int
    {
        try {
            $v = \Ankamon\Core\Db::value('SELECT last_value FROM public.asset_group_revision');
            return $v === null ? null : (int) $v;
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * Çevrim içi varlık sayısı ve son durum değişikliği zamanı ("12:1765370000"): ağ taraması bir varlığı açık/kapalı yazınca
     * (netscan store, tasks/device_status — hepsi state_changed_at'i de yazar) değişir. Varlıklar yetkisi (network) olmayan
     * oturumda ya da okunamazsa null — arayüz tazeleme yapmaz. Kısıtlı kullanıcıda RLS yalnız kapsamındaki varlıkları sayar.
     * @param array<string,mixed>|null $user
     */
    private static function assetsOnlineSignature(?array $user): ?string
    {
        if ($user === null || !\Ankamon\Core\Auth::can($user, 'network')) {
            return null;
        }
        try {
            $v = \Ankamon\Core\Db::value("SELECT count(*) FILTER (WHERE online) || ':' ||
                COALESCE(extract(epoch FROM max(state_changed_at))::bigint, 0) FROM net_devices");
            return $v === null ? null : (string) $v;
        } catch (\Throwable) {
            return null;
        }
    }

    /** Bkz. DeviceSensors::signature; Varlıklar yetkisi olmayan oturumda ya da okunamazsa null (arayüz tazeleme yapmaz). */
    private static function sensorsSignature(?array $user): ?string
    {
        if ($user === null || !\Ankamon\Core\Auth::can($user, 'network')) {
            return null;
        }
        try {
            return \Ankamon\Core\DeviceSensors::signature($user);
        } catch (\Throwable) {
            return null;
        }
    }

    private static function readCpuUsec(): int
    {
        $s = @file_get_contents('/sys/fs/cgroup/cpu.stat');
        if ($s !== false && preg_match('/^usage_usec (\d+)/m', $s, $m)) {
            return (int) $m[1];
        }
        $v1 = @file_get_contents('/sys/fs/cgroup/cpuacct/cpuacct.usage'); // nanosaniye
        return $v1 !== false ? intdiv((int) trim($v1), 1000) : 0;
    }

    /**
     * Konteynerin belleği, önbellek hariç (kullanıcı isteği 2026-12-09) — worker serverusage.memory_without_cache ile aynı
     * hesap: memory.current − (dosya önbelleği − paylaşılan bellek) − geri kazanılabilir çekirdek önbelleği
     * (slab_reclaimable: dizin/dosya düğümü önbelleği). Paylaşılan bellek (tmpfs, PostgreSQL tamponları) cgroup'ta dosya
     * önbelleğinin içinde sayılır ama boşaltılamaz → kullanılan sayılır. docker stats yalnız etkin olmayan dosya önbelleğini
     * düştüğünden çekirdek önbelleği büyükken bundan yüksek gösterir.
     * @param array<string,mixed>|null $prev önceki istek durumu (süreç taramasının kısa önbelleği)
     * @return array{used:int, cache:int, total:int|null, limited:bool, proc:array{t:float,used:int}|null} bayt
     */
    private static function readMemory(float $now, ?array $prev): array
    {
        $proc = null;
        $current = @file_get_contents('/sys/fs/cgroup/memory.current');
        $stat = [];
        if ($current !== false) {
            foreach (explode("\n", (string) @file_get_contents('/sys/fs/cgroup/memory.stat')) as $line) {
                $parts = explode(' ', trim($line));
                if (count($parts) === 2 && ctype_digit($parts[1])) {
                    $stat[$parts[0]] = (int) $parts[1];
                }
            }
            $cache = max(0, ($stat['file'] ?? 0) - ($stat['shmem'] ?? 0)) + ($stat['slab_reclaimable'] ?? 0);
        } else {
            // cgroup v1: dosya önbelleği memory.stat'ta "total_cache" (paylaşılan bellek dahil — v1'de ayrılamaz).
            $current = @file_get_contents('/sys/fs/cgroup/memory/memory.usage_in_bytes');
            if ($current === false) {
                $cached = $prev['proc_mem'] ?? null;
                $proc = is_array($cached) && abs($now - (float) $cached['t']) < self::PROC_MEM_SECONDS
                    ? $cached : ['t' => $now, 'used' => self::processMemory()];
                $current = (string) $proc['used'];
            }
            $cache = preg_match('/^total_cache (\d+)/m', (string) @file_get_contents('/sys/fs/cgroup/memory/memory.stat'), $m)
                ? (int) $m[1] : 0;
        }
        $current = (int) trim((string) $current);
        $cache = min($cache, $current);
        $maxRaw = trim((string) (@file_get_contents('/sys/fs/cgroup/memory.max') ?: ''));
        $limited = $maxRaw !== '' && $maxRaw !== 'max' && ctype_digit($maxRaw);
        if (!$limited) {
            // Sınırsız (ya da okunamadı): ana makinenin toplam belleği payda olarak kullanılır.
            $meminfo = @file_get_contents('/proc/meminfo') ?: '';
            $total = preg_match('/^MemTotal:\s+(\d+) kB/m', $meminfo, $m) ? ((int) $m[1]) * 1024 : null;
        } else {
            $total = (int) $maxRaw;
        }
        return ['used' => $current - $cache, 'cache' => $cache, 'total' => $total, 'limited' => $limited, 'proc' => $proc];
    }

    /**
     * Çekirdekte bellek cgroup'u hiç yoksa (Raspberry Pi OS açılışta cgroup_disable=memory verir) konteynerin belleği
     * süreçlerinden: özel bellek (RssAnon) toplamı + en büyük paylaşılan bellek (PostgreSQL tamponları her süreçte ayrı
     * sayılır, bir kez eklenir) — worker serverusage.memory_from_processes ile aynı hesap. Bayt.
     */
    private static function processMemory(): int
    {
        $anon = 0;
        $shmem = 0;
        foreach (@scandir('/proc') ?: [] as $pid) {
            if (!ctype_digit($pid)) {
                continue;
            }
            $status = (string) @file_get_contents("/proc/$pid/status");
            if (preg_match('/^RssAnon:\s+(\d+)/m', $status, $m)) {
                $anon += (int) $m[1];
            }
            if (preg_match('/^RssShmem:\s+(\d+)/m', $status, $m)) {
                $shmem = max($shmem, (int) $m[1]);
            }
        }
        return ($anon + $shmem) * 1024;
    }

    /** @return array{cpu:float|null, disk:float|null, board:float|null}|null ölçüm yoksa/bayatsa null */
    private static function temps(): ?array
    {
        $data = json_decode((string) @file_get_contents(self::SENSORS_FILE), true);
        if (!is_array($data) || ($data['ts'] ?? 0) < time() - self::SENSORS_STALE_SECONDS) {
            return null;
        }
        return ['cpu' => $data['cpu'] ?? null, 'disk' => $data['disk'] ?? null, 'board' => $data['board'] ?? null];
    }

    /** @return array{rbytes:int, wbytes:int} tüm aygıtların toplamı */
    private static function readDiskIo(): array
    {
        $s = @file_get_contents('/sys/fs/cgroup/io.stat');
        $rbytes = 0;
        $wbytes = 0;
        if ($s !== false) {
            foreach (explode("\n", trim($s)) as $line) {
                if (preg_match('/rbytes=(\d+)/', $line, $m)) {
                    $rbytes += (int) $m[1];
                }
                if (preg_match('/wbytes=(\d+)/', $line, $m)) {
                    $wbytes += (int) $m[1];
                }
            }
        }
        return ['rbytes' => $rbytes, 'wbytes' => $wbytes];
    }

    /** @return array{rx:int, tx:int, names:list<string>} gerçek arabirimlerin (lo/docker/br-/veth hariç) toplamı ve adları */
    private static function readNetwork(): array
    {
        $s = @file_get_contents('/proc/net/dev') ?: '';
        $rx = 0;
        $tx = 0;
        $names = [];
        foreach (explode("\n", $s) as $line) {
            if (!str_contains($line, ':')) {
                continue;
            }
            [$iface, $rest] = explode(':', $line, 2);
            $iface = trim($iface);
            if ($iface === 'lo' || preg_match('/^(docker|br-|veth|cni|flannel)/', $iface)) {
                continue;
            }
            $fields = preg_split('/\s+/', trim($rest));
            if (count($fields) >= 9) {
                $rx += (int) $fields[0];
                $tx += (int) $fields[8];
                $names[] = $iface;
            }
        }
        return ['rx' => $rx, 'tx' => $tx, 'names' => $names];
    }

    /**
     * Ana makinenin çekirdek sayısı (/proc/cpuinfo'daki "processor" satırları). Satır başı (^, m) ile sayılır: dosya ilk
     * "processor" satırıyla başladığından önceki "\nprocessor" sayımı bir eksik çıkıyor, CPU yüzdesi 6 çekirdekte 6/5 kat
     * yüksek görünüyordu (düzeltme 2026-12-09; worker serverusage os.cpu_count() ile aynı sayıyı verir).
     */
    private static function nproc(): int
    {
        static $n = null;
        if ($n === null) {
            $n = max(1, (int) preg_match_all('/^processor\s*:/m', (string) @file_get_contents('/proc/cpuinfo')));
        }
        return $n;
    }

    private static function readPrevState(): ?array
    {
        $raw = @file_get_contents(self::STATE_FILE);
        if ($raw === false) {
            return null;
        }
        $data = json_decode($raw, true);
        return is_array($data) ? $data : null;
    }

    private static function writeState(array $state): void
    {
        // En kötü durumda (yazma başarısız) bir sonraki istek yalnız oranı atlar; kritik değil.
        @file_put_contents(self::STATE_FILE, json_encode($state), LOCK_EX);
    }
}
