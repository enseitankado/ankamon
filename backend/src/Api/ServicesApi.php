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
use Ankamon\Core\Extensions;
use Ankamon\Core\Request;
use Ankamon\Core\Supervisor;

/**
 * Sistem sayfası → "Servisler": konteynerdeki arka plan bileşenleri (supervisord programları; bkz.
 * docker/rootfs/supervisord.conf). Yalnız yönetici. Başlat/durdur/yeniden başlat yalnız SERVICES
 * izin listesindeki ve "control" işaretli programlara uygulanır.
 */
final class ServicesApi
{
    // ad → [açıklama, yönetilebilir mi, yönetilemiyorsa nedeni]. Liste dışı programlar gösterilir ama yönetilemez.
    private const SERVICES = [
        'nginx' => ['Web sunucusu: arayüz, API ve Grafana/terminal/ekran vekili (80/443)', false,
            'arayüzün kendisini taşır — buradan durdurulursa sayfa kapanır'],
        'php-fpm' => ['API (PHP) — bu sayfa dahil tüm arayüz istekleri', false,
            'arayüzün kendisini taşır — buradan durdurulursa sayfa kapanır'],
        'postgres' => ['Veritabanı (PostgreSQL + TimescaleDB): loglar, sensör verisi, ayarlar', false,
            'tüm bileşenler ona bağlı — durdurmak tüm sistemi durdurur'],
        'dbinit' => ['Açılışta veritabanı göçleri ve saklama politikaları (tek seferlik)', false,
            'yalnız konteyner açılışında çalışır'],
        'rsyslog' => ['Merkezi log alıcısı: cihazların sistem logları (514/tcp+udp → veritabanı)', true, null],
        'telegraf' => ['Sensör verisi toplayıcı: cihazların node_exporter ölçümleri', true, null],
        'grafana' => ['Sensör grafikleri (Grafana)', true, null],
        'worker' => ['Arka plan görevleri: cihaz keşfi, durum, oturumlar, kimlik (dakikalık tur)', true, null],
        'runner' => ['Görev yürütücüsü: komut çalıştır, hazır işlemler, kapat/aç, yedekle', true, null],
        'netscan' => ['Ağ envanteri tarayıcısı: bağlı ağlardaki cihazlar (ARP) ve servisleri (nmap), yüke göre zamanlanır', true, null],
        'backup' => ['Rutin veritabanı yedekleri (pg_dump → /data/backups)', true, null],
        'storage-ops' => ['Disk kullanımı penceresinin tam yetki gerektiren silmeleri', true, null],
        'shutdown-ops' => ['Kontrollü kapatma yürütücüsü (Sistem ▸ Kapat): oturumları, yedekleri, servisleri ve veritabanını sırayla kapatır',
            false, 'Sistem ▸ Kapat bu servisle çalışır; kapatma sırasında öteki servisleri o durdurur'],
        'webssh' => ['Web terminal (cihazlara uzaktan yönetim bağlantısı)', true, null],
        'screen' => ['Cihaz ekranı izleme köprüsü (VNC)', true, null],
        'filemanager' => ['Cihaz dosya yöneticisi (web)', true, null],
        'filemanager-bridge' => ['Dosya yöneticisi oturum köprüsü', true, null],
        'mediamtx' => ['Ekran yansıtma aktarıcısı (WHIP → RTSP)', true, null],
    ];

    /**
     * Çekirdeğin programları + eklentilerinkiler: ext/<ad>/services.json {program: {description, controllable, locked_reason?}}
     * (program eklentinin supervisor.conf'unda — bkz. supervisord.conf [include]). Çekirdeğin adı eklentiyle ezilmez.
     * Alt çubuğun kaynak kullanımı penceresi de süreçlerin servis açıklamasını buradan alır (bkz. ServerUsageApi).
     * @return array<string, array{0: string, 1: bool, 2: ?string}>
     */
    public static function services(): array
    {
        $out = self::SERVICES;
        foreach (glob(Extensions::dir() . '/*/services.json') ?: [] as $file) {
            $data = json_decode((string) @file_get_contents($file), true);
            foreach (is_array($data) ? $data : [] as $name => $def) {
                if (is_string($name) && is_array($def) && !isset(self::SERVICES[$name])) {
                    $control = (bool) ($def['controllable'] ?? false);
                    $out[$name] = [(string) ($def['description'] ?? ''), $control,
                        $control ? null : (string) ($def['locked_reason'] ?? 'eklenti yönetilmesine izin vermiyor')];
                }
            }
        }
        return $out;
    }

    public function index(Request $request): array
    {
        $now = time();
        $services = self::services();
        $rows = array_map(function (array $p) use ($now, $services) {
            $def = $services[$p['name']] ?? null;
            $running = $p['statename'] === 'RUNNING';
            return [
                'name' => $p['name'],
                'description' => $def[0] ?? '',
                'state' => $p['statename'],
                'pid' => $p['pid'] ?: null,
                'uptime' => $running && $p['start'] ? $now - (int) $p['start'] : null,
                'started_at' => $p['start'] ? (int) $p['start'] * 1000 : null,
                'stopped_at' => $p['stop'] ? (int) $p['stop'] * 1000 : null,
                'exit_status' => $running ? null : $p['exitstatus'],
                'spawn_error' => $p['spawnerr'] ?: null,
                'controllable' => (bool) ($def[1] ?? false),
                'locked_reason' => $def === null ? 'izin listesinde değil' : $def[2],
            ];
        }, Supervisor::processes());
        usort($rows, fn($a, $b) => strcmp($a['name'], $b['name']));
        $state = Supervisor::state();
        return ['services' => $rows, 'supervisor' => ['state' => $state['statename'] ?? '', 'version' => Supervisor::version()]];
    }

    /** POST /api/system/services {name, action} — action: start | stop | restart. */
    public function control(Request $request, array $user): array
    {
        $name = (string) $request->input('name', '');
        $action = (string) $request->input('action', '');
        $def = self::services()[$name] ?? throw ApiError::notFound('Bilinmeyen servis.');
        if (!$def[1]) {
            throw ApiError::forbidden("$name buradan yönetilemez: {$def[2]}.");
        }
        if (!in_array($action, ['start', 'stop', 'restart'], true)) {
            throw ApiError::badRequest('Geçersiz işlem.');
        }
        set_time_limit(60);
        $states = array_column(Supervisor::processes(), 'statename', 'name');
        $running = ($states[$name] ?? '') === 'RUNNING';
        if ($action !== 'start' && $running) {
            Supervisor::stop($name);
        }
        if ($action === 'restart' || ($action === 'start' && !$running)) {
            Supervisor::start($name);
        }
        Audit::log($user, $request, 'service.' . $action, $name);
        return ['ok' => true];
    }
}
