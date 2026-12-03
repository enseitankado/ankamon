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
        ['Web', 'highlight.js', 'SSH etkinliği ▸ komut penceresinde betik/komut sözdizimi renklendirme.', 'highlight.js', null,
            'https://highlightjs.org'],
        ['Web', 'pdfmake', 'Grid\'lerin sütun düğmesi ▸ Dışa aktar ▸ PDF (sıralanmış/süzülmüş liste).', 'pdfmake', null,
            'https://pdfmake.github.io'],
        ['Web', 'ExcelJS', 'Grid\'lerin sütun düğmesi ▸ Dışa aktar ▸ Excel (.xlsx).', 'exceljs', null,
            'https://github.com/exceljs/exceljs'],
        ['Log ve sensör', 'rsyslog', 'Merkezi log sunucusu: cihazların sistem loglarını 514/tcp+udp\'den alıp veritabanına yazar.',
            'rsyslog', 'rsyslog', 'https://www.rsyslog.com'],
        ['Log ve sensör', 'Telegraf', 'Cihazlardaki node_exporter\'dan sensör verisini (işlemci, bellek, sıcaklık, disk, ağ) toplar.',
            'telegraf', 'telegraf', 'https://www.influxdata.com/time-series-platform/telegraf/'],
        ['Log ve sensör', 'Grafana', 'Bakım ▸ Sensörler grafikleri (çevrim içi cihazlar ve cihaz ayrıntısı panoları).',
            'grafana', 'grafana', 'https://grafana.com'],
        ['Görevler', 'Python', 'Arka plan görevleri: cihaz keşfi ve durumu, oturumlar, görev yürütücü, ağ taraması, köprüler.',
            'python3', 'worker', 'https://www.python.org'],
        ['Görevler', 'psycopg', 'Python servislerinin veritabanı bağlantısı.', 'py3-psycopg', null, 'https://www.psycopg.org'],
        ['Görevler', 'Tornado', 'Ekran izleme, görev yöneticisi, dosya yöneticisi köprüleri ve dosya gezgini servisi (HTTP/WebSocket).',
            'py3-tornado', 'screen', 'https://www.tornadoweb.org'],
        ['Görevler', 'Ansible (ansible-core)', 'Seçili cihazlarda komut ve betikleri paralel çalıştırma (Komut çalıştır).',
            'ansible-core', 'runner', 'https://www.ansible.com'],
        ['Uzaktan erişim', 'OpenSSH istemcisi', 'Cihazlara tüm SSH bağlantıları: komutlar, hazır işlemler, oturum yoklaması, ekran ve dosya erişimi.',
            'openssh-client-default', null, 'https://www.openssh.com'],
        ['Uzaktan erişim', 'sshpass', 'SSH parolasını etkileşimsiz verme (görev yürütücü, yedekleme, araç kopyalama).',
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
        ['Ağ', 'ss (iproute2)', 'SSH etkinliği penceresi: Ankamon süreçlerinin açık bağlantıları ve bağlantı başına anlık trafik.',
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
            ];
        }
        // Eklentilerin yazılımları: ext/<ad>/software.json [{category, name, role, version | version_file, service, url}]
        // (version_file: eklentinin çalışırken yazdığı JSON, "version" alanı — ör. ilk açılışta indirdiği bileşen).
        foreach (glob(Extensions::dir() . '/*/software.json') ?: [] as $file) {
            $list = json_decode((string) @file_get_contents($file), true);
            foreach (is_array($list) ? $list : [] as $c) {
                if (!is_array($c) || empty($c['name'])) {
                    continue;
                }
                $version = (string) ($c['version'] ?? '');
                if (!empty($c['version_file'])) {
                    $info = json_decode((string) @file_get_contents((string) $c['version_file']), true);
                    $version = is_array($info) ? (string) ($info['version'] ?? '') : '';
                }
                $service = isset($c['service']) ? (string) $c['service'] : null;
                $rows[] = [
                    'category' => (string) ($c['category'] ?? 'Eklenti'),
                    'name' => (string) $c['name'],
                    'role' => (string) ($c['role'] ?? ''),
                    'version' => $version,
                    'service' => $service,
                    'state' => $service !== null ? ($states[$service] ?? 'UNKNOWN') : ($version !== '' ? 'INSTALLED' : 'MISSING'),
                    'url' => (string) ($c['url'] ?? ''),
                ];
            }
        }
        return ['components' => $rows, 'built_at' => $build['built_at'] ?? null];
    }
}
