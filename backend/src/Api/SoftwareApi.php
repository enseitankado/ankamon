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

use Ankamon\Core\Db;
use Ankamon\Core\Extensions;
use Ankamon\Core\Request;
use Ankamon\Core\Supervisor;

/**
 * Sistem ▸ Altyapı ▸ Yazılımlar (yalnız yönetici): konteynerdeki kritik yazılımlar, sürümleri, durumları ve
 * Ankamon'da hangi işlevi sağladıkları. Sürümler imaj üretilirken toplanır
 * (docker/rootfs/software-versions.py → /opt/ankamon/software-versions.json); veritabanı sunucusu ve
 * TimescaleDB eklentisinin sürümü canlı okunur (imaj güncellenip eklenti henüz yükseltilmediyse farkı
 * göstersin diye). Durum: bileşen bir supervisord servisiyse onun anlık durumu, değilse kurulu olup olmadığı.
 * Eklenti sütunu: çekirdeğin bileşenleri "Çekirdek"; eklentilerin kullandığı harici yazılımlar (ext/<ad>/software.json)
 * eklentinin adıyla — eklenti kapalıysa durum "Eklenti kapalı" (kullanıcı isteği 2026-12-04).
 */
final class SoftwareApi
{
    private const VERSIONS_FILE = '/opt/ankamon/software-versions.json';

    // [kategori, ad, Ankamon'daki işlevi, sürüm anahtarı, servis (supervisord programı) ya da null, adres]
    private const COMPONENTS = [
        ['Temel', 'Alpine Linux', 'Konteynerin işletim sistemi; paketler (PHP, nginx, Grafana…) onun deposundan gelir.',
            'alpine', null, 'https://alpinelinux.org'],
        ['Temel', 'supervisord', 'Konteyner içindeki tüm servisleri başlatır, çökeni yeniden başlatır (Sistem ▸ Altyapı ▸ Servisler).',
            'supervisor', null, 'http://supervisord.org'],
        ['Veri', 'PostgreSQL', 'Ana veritabanı: cihazlar, loglar, sensör verisi, oturumlar, görevler, kullanıcılar ve ayarlar.',
            'db:server', 'postgres', 'https://www.postgresql.org'],
        ['Veri', 'TimescaleDB', 'Loglar ve sensör verisi için zaman serisi tabloları: sıkıştırma, saklama süresi ve özetleme (disk tasarrufu).',
            'db:timescaledb', 'postgres', 'https://www.timescale.com'],
        ['Web', 'nginx', 'Web sunucusu: arayüz ve API (HTTPS), Grafana, web terminal, ekran izleme, dosya yöneticisi ve yansıtma vekili; erişim denetimi.',
            'nginx', 'nginx', 'https://nginx.org'],
        ['Web', 'PHP (FPM)', 'REST API: arayüzün tüm istekleri, oturum açma, yetkiler, ayarlar, görev kuyruğu.',
            'php84', 'php-fpm', 'https://www.php.net'],
        ['Web', 'qooxdoo', 'Web arayüzünün çatısı (pencereler, tablolar, menüler, temalar); imaj üretilirken derlenir.',
            'qooxdoo', null, 'https://qooxdoo.org'],
        ['Web', 'vis-timeline', 'Oturumlar ▸ Kullanıcılar zaman çizelgesi.', 'vis-timeline', null, 'https://visjs.org'],
        ['Web', 'highlight.js', 'Uzaktan yönetim etkinliği ▸ komut penceresinde betik/komut sözdizimi renklendirme.', 'highlight.js', null,
            'https://highlightjs.org'],
        ['Web', 'pdfmake', 'Grid\'lerin sütun düğmesi ▸ Dışa aktar ▸ PDF (sıralanmış/süzülmüş liste).', 'pdfmake', null,
            'https://pdfmake.github.io'],
        ['Web', 'ExcelJS', 'Grid\'lerin sütun düğmesi ▸ Dışa aktar ▸ Excel (.xlsx).', 'exceljs', null,
            'https://github.com/exceljs/exceljs'],
        ['Log ve sensör', 'rsyslog', 'Merkezi log sunucusu: cihazların sistem loglarını 514/tcp+udp\'den alıp veritabanına yazar.',
            'rsyslog', 'rsyslog', 'https://www.rsyslog.com'],
        ['Log ve sensör', 'Telegraf', 'Cihazlardaki node_exporter\'dan sensör verisini (işlemci, bellek, sıcaklık, disk, ağ) toplar '
            . 've veritabanına yazar (Prometheus sunucusunun yerine).',
            'telegraf', 'telegraf', 'https://www.influxdata.com/time-series-platform/telegraf/'],
        ['Log ve sensör', 'Grafana', 'Bakım ▸ Sensörler grafikleri (çevrim içi cihazlar ve cihaz ayrıntısı panoları).',
            'grafana', 'grafana', 'https://grafana.com'],
        ['Görevler', 'Python', 'Arka plan görevleri: cihaz keşfi ve durumu, oturumlar, görev yürütücü, ağ taraması, köprüler.',
            'python3', 'worker', 'https://www.python.org'],
        ['Görevler', 'psycopg', 'Python servislerinin veritabanı bağlantısı.', 'py3-psycopg', null, 'https://www.psycopg.org'],
        ['Görevler', 'Tornado', 'Ekran izleme, görev yöneticisi, dosya yöneticisi köprüleri ve dosya gezgini servisi (HTTP/WebSocket).',
            'py3-tornado', 'screen', 'https://www.tornadoweb.org'],
        ['Görevler', 'Ansible (ansible-core)', 'Canlı çıktı gerektirmeyen bütün cihaz işleri: oturum, güç ve donanım yoklamaları, '
            . 'hesap ve anahtar işlemleri, ekran görüntüsü, araç kopyalama (uzaktan yönetim bağlantısının güven süzgecinden geçer).',
            'ansible-core', 'worker', 'https://www.ansible.com'],
        ['Uzaktan erişim', 'OpenSSH istemcisi', 'Cihazlara bütün uzaktan yönetim bağlantıları: komutlar, hazır işlemler, oturum yoklaması, ekran ve dosya erişimi.',
            'openssh-client-default', null, 'https://www.openssh.com'],
        ['Uzaktan erişim', 'sshpass', 'Uzaktan yönetim bağlantısında parolayı etkileşimsiz verme (görev yürütücü, yedekleme, araç kopyalama).',
            'sshpass', null, 'https://sourceforge.net/projects/sshpass/'],
        ['Uzaktan erişim', 'WebSSH', 'Cihaza tarayıcıdan web terminal (tek ve çoklu terminal).',
            'webssh', 'webssh', 'https://github.com/huashengdun/webssh'],
        ['Uzaktan erişim', 'noVNC', 'Tarayıcıda canlı cihaz ekranı (Ekranlar, Ekranı göster/yönet).',
            'novnc', 'screen', 'https://novnc.com'],
        ['Uzaktan erişim', 'MediaMTX', 'Ekran yansıtma: tarayıcıdan gelen görüntüyü (WebRTC) cihazlara RTSP olarak dağıtır.',
            'mediamtx', 'mediamtx', 'https://github.com/bluenviron/mediamtx'],
        ['Uzaktan erişim', 'FileBrowser Quantum', 'Dosya yöneticisi: cihazın dosya sisteminde gezinme, indirme, yükleme, kopyalama.',
            'filebrowser', 'filemanager', 'https://github.com/gtsteffaniak/filebrowser'],
        ['Uzaktan erişim', 'sshfs', 'Dosya yöneticisi için cihazın dosya sistemini sunucuya bağlar.',
            'sshfs', 'filemanager-bridge', 'https://github.com/libfuse/sshfs'],
        ['Ağ', 'llmnrd', 'Windows bilgisayarların sunucuyu adıyla bulması için ad yanıtlayıcısı (GPL-2.0).',
            'llmnrd', 'llmnr', 'https://github.com/tklauser/llmnrd'],
        ['Ağ', 'ss (iproute2)', 'Uzaktan yönetim etkinliği penceresi: Ankamon süreçlerinin açık bağlantıları ve bağlantı başına anlık trafik.',
            'iproute2-ss', null, 'https://wiki.linuxfoundation.org/networking/iproute2'],
        ['Ağ', 'arp-scan', 'Ağ envanteri: bağlı ağlardaki cihazları (çevrim içi/dışı) bulur; ağ etkinliği örneklemesi.',
            'arp-scan', 'netscan', 'https://github.com/royhills/arp-scan'],
        ['Ağ', 'Nmap', 'Ağ envanteri: cihazlardaki açık portlar, servisler ve sürümleri, işletim sistemi tahmini.',
            'nmap', 'netscan', 'https://nmap.org'],
        ['Ağ', 'Samba istemcisi (smbclient)', 'Ağ envanteri: cihazların paylaşılan klasör ve yazıcılarını listeler.',
            'samba-client', 'netscan', 'https://www.samba.org'],
        ['Ağ', 'Wireshark üretici tablosu (manuf)', 'MAC adresinden cihaz üreticisini bulur (ağ envanteri, cihaz listesi); sürüm = indirildiği gün.',
            'manuf', null, 'https://www.wireshark.org'],
        ['Güvenlik', 'OpenSSL', 'HTTPS sertifikası ve yerel sertifika yetkilisinin üretimi.', 'openssl', null, 'https://www.openssl.org'],
    ];

    /**
     * Çekirdeğin cihazlarda kullandığı harici araçlar (eklentilerin software.json'uyla aynı biçim, bkz. extensionSoftware):
     * Ankamon'da önbellekleyip dağıttıkları (where cache; sürüm, aracı güncelleyen görevin yazdığı dosyadan) ve cihaza
     * kurdurdukları (where device; sürüm cihaza göre, «◇ Cihazda»).
     */
    private const CORE_TOOLS = [
        ['category' => 'Uzaktan erişim', 'name' => 'Win32-OpenSSH (Windows)', 'where' => 'cache',
            'role' => 'Windows istemci katılımı: cihaza yönetim servisi olarak kurulur. Ankamon\'da önbelleklenir, aylık zamanlanmış görevle güncellenir.',
            'version_file' => ['/data/openssh-win/openssh-win.json', '/opt/ankamon/openssh/openssh-win.json'],
            'url' => 'https://github.com/PowerShell/Win32-OpenSSH'],
        // Sensör verisinin cihaz tarafı (kullanıcı isteği 2026-12-09: Prometheus sunucusu kullanılmaz, Telegraf bu exporter'ı
        // okuyup TimescaleDB'ye yazar). Kuran: actions/node-exporter (--no-install-recommends) ya da TiHA'nın metrik izleme adımı.
        ['category' => 'Log ve sensör', 'name' => 'prometheus-node-exporter (Linux cihaz)', 'where' => 'device',
            'role' => 'Cihazın sensör verisini (işlemci, bellek, disk, ağ, sıcaklık, fan) sensör portundan (varsayılan 9100) sunar; '
                . 'Telegraf buradan dakikada bir okur. Ayrı bir Prometheus sunucusu kullanılmaz. Cihaza Komut çalıştır ▸ Hazır '
                . 'komutlar ▸ «Metrik izlemeyi kur» ya da TiHA\'nın metrik izleme adımı kurar. Disk sıcaklığı yalnız cihazda '
                . 'prometheus-node-exporter-collectors paketi de kuruluysa okunur.',
            'url' => 'https://github.com/prometheus/node_exporter'],
        ['category' => 'Log ve sensör', 'name' => 'lm-sensors (Linux cihaz)', 'where' => 'device',
            'role' => 'Cihazın sıcaklık, fan ve gerilim yongalarını tanır (sensors-detect); node_exporter bu sensörleri sunar. '
                . '«Metrik izlemeyi kur» hazır komutuyla birlikte kurulur.',
            'url' => 'https://github.com/lm-sensors/lm-sensors'],
    ];

    public function index(Request $request): array
    {
        $file = @file_get_contents(self::VERSIONS_FILE);
        $build = $file !== false ? (json_decode($file, true) ?: []) : [];
        $versions = $build['versions'] ?? [];
        $versions['db:server'] = (string) Db::value('SHOW server_version');
        $versions['db:timescaledb'] = (string) Db::value("SELECT extversion FROM pg_extension WHERE extname = 'timescaledb'");

        $states = [];
        try {
            foreach (Supervisor::processes() as $p) {
                $states[$p['name']] = $p['statename'];
            }
        } catch (\Throwable $e) {
            // supervisord okunamadı: durum sütunu "bilinmiyor" kalır, sürümler yine gösterilir.
        }

        $rows = [];
        foreach (self::COMPONENTS as [$category, $name, $role, $key, $service, $url]) {
            $version = (string) ($versions[$key] ?? '');
            $rows[] = [
                'category' => $category,
                'name' => $name,
                'role' => $role,
                'version' => $version,
                'service' => $service,
                'state' => $service !== null ? ($states[$service] ?? 'UNKNOWN') : ($version !== '' ? 'INSTALLED' : 'MISSING'),
                'url' => $url,
                'ext' => null,
                'extension' => 'Çekirdek',
            ];
        }
        foreach (self::CORE_TOOLS as $c) {
            $rows[] = self::fileRow(null, 'Çekirdek', $c, $states);
        }
        foreach (Extensions::all() as $ext => $meta) {
            // Sütunda kısa ad: "Windows — bakım ve iyileştirme" → "Windows".
            $title = trim(explode(' — ', (string) ($meta['title'] ?? $ext))[0]) ?: $ext;
            foreach (self::extensionSoftware($ext) as $c) {
                $rows[] = self::fileRow($ext, $title, $c, $states);
            }
        }
        return ['components' => $rows, 'built_at' => $build['built_at'] ?? null];
    }

    /**
     * Eklentinin bildirdiği harici yazılımlar: ext/<ad>/software.json
     * [{category, name, role, url, license?, where?, service?, version? | version_file + version_key?}]
     *  - where: "container" (varsayılan — Ankamon konteynerinde çalışır), "cache" (Ankamon'da önbelleklenir,
     *    cihazlarda çalışır), "device" (cihazda kullanılır/kurulur; sürümü cihaza göre değişir).
     *  - version_file: eklentinin çalışırken yazdığı JSON (ya da sırayla denenecek dosyalar — düz yol ya da
     *    {file, key, checked_key}); version_key o dosyadaki yol: noktalı metin ("winutil.version") ya da parça dizisi
     *    (["sophia11.zip", "version"] — anahtarda nokta varsa); varsayılan "version". checked_key (isteğe bağlı): son
     *    güncelleme denetiminin tarihi, sürümün yanına "· denetim GG.AA.YYYY" olarak eklenir.
     * @return list<array<string,mixed>>
     */
    private static function extensionSoftware(string $ext): array
    {
        $list = json_decode((string) @file_get_contents(Extensions::dir() . "/$ext/software.json"), true);
        return is_array($list) ? array_values(array_filter($list, fn ($c) => is_array($c) && !empty($c['name']))) : [];
    }

    /**
     * @param string|null $ext eklenti adı (çekirdeğin aracıysa null)
     * @param string $title Eklenti sütununda görünen ad ("Çekirdek" ya da eklentinin kısa adı)
     * @param array<string,mixed> $c software.json maddesi
     * @param array<string,string> $states supervisord program → durum
     * @return array<string,mixed>
     */
    private static function fileRow(?string $ext, string $title, array $c, array $states): array
    {
        $version = (string) ($c['version'] ?? '');
        if (!empty($c['version_file'])) {
            $version = '';
            // Sırayla denenir; madde düz yol (anahtar version_key) ya da {file, key, checked_key}.
            foreach ((array) $c['version_file'] as $src) {
                $src = is_array($src) ? $src : ['file' => $src];
                $info = json_decode((string) @file_get_contents((string) ($src['file'] ?? '')), true);
                $found = self::jsonPath($info, $src['key'] ?? ($c['version_key'] ?? 'version'));
                if (is_scalar($found) && (string) $found !== '') {
                    // Dal izleyen araçların sürümü commit'tir: kısa biçimi (git log --oneline gibi).
                    $version = preg_match('/^[0-9a-f]{40}$/', (string) $found) ? substr((string) $found, 0, 7) : (string) $found;
                    $checked = self::jsonPath($info, $src['checked_key'] ?? ($c['checked_key'] ?? null));
                    if (is_string($checked) && $checked !== '') {
                        $version .= ' · denetim ' . (preg_match('/^(\d{4})-(\d\d)-(\d\d)/', $checked, $m)
                            ? "$m[3].$m[2].$m[1]" : $checked);
                    }
                    break;
                }
            }
        }
        $service = isset($c['service']) ? (string) $c['service'] : null;
        $where = (string) ($c['where'] ?? 'container');
        $state = match (true) {
            $ext !== null && !Extensions::active($ext) => 'EXT_OFF',
            $service !== null => $states[$service] ?? 'UNKNOWN',
            $where === 'device' => 'DEVICE',
            $where === 'cache' => $version !== '' ? 'CACHED' : 'NOT_CACHED',
            default => $version !== '' ? 'INSTALLED' : 'MISSING',
        };
        $role = (string) ($c['role'] ?? '');
        if (!empty($c['license'])) {
            $role .= ($role !== '' ? ' ' : '') . 'Lisans: ' . $c['license'] . '.';
        }
        return [
            'category' => (string) ($c['category'] ?? $title),
            'name' => (string) $c['name'],
            'role' => $role,
            'version' => $version,
            'service' => $service,
            'state' => $state,
            'url' => (string) ($c['url'] ?? ''),
            'ext' => $ext,
            'extension' => $title,
        ];
    }

    /** JSON içinde yol: "a.b" ya da ["a.b", "c"] (anahtarda nokta varsa); yol yoksa/bulunamazsa null. */
    private static function jsonPath(mixed $data, mixed $path): mixed
    {
        if ($path === null || $path === '' || $path === []) {
            return null;
        }
        foreach (is_array($path) ? $path : explode('.', (string) $path) as $part) {
            $data = is_array($data) ? ($data[(string) $part] ?? null) : null;
        }
        return $data;
    }
}
