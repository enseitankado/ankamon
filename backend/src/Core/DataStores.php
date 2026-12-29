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
 * Ankamon'un veri depoları ve her birinin hangi yedeğe girdiği — Sistem ▸ Yedekler'in "Veri depoları" tablosu.
 *
 * Kendiliğinden kapsanır (yeni depo eklenince bir şey yapmak gerekmez):
 *  - veritabanındaki her yeni tablo yapılandırma + tam yedeğe, her yeni zaman serisi tablosu (hypertable) tam yedeğe
 *    girer (pg_dump bütün veritabanını alır — bkz. docker/backup/backup.sh);
 *  - /data altında açılan her yeni dizin dosya yedeğine girer (docker/backup/files-exclude.conf'ta yoksa).
 * Yeni bir /data dizini ya da veritabanı açılırsa KNOWN_DIRS'e açıklaması yazılır (yoksa tabloda "tanımsız" görünür);
 * yedek dışı kalması gerekiyorsa nedeniyle files-exclude.conf'a eklenir. Ayrı bir veritabanı (grafana gibi) eklenirse
 * backup.sh'a dökümü ve buraya satırı eklenir. Eklentinin yedek dışı yolları ext/<ad>/files-exclude.conf'ta (yol /data
 * altına göre, ör. ext/<ad>/cache — backup.sh tar --exclude ile atlar); tabloda ayrı satır olarak görünür.
 */
final class DataStores
{
    private const DATA = '/data';
    private const EXCLUDE = '/opt/ankamon/backup/files-exclude.conf';

    /** /data alt dizinleri: ad → [kısa ad, açıklama]. */
    private const KNOWN_DIRS = [
        'tls' => ['TLS sertifikaları', 'Sertifikalar ve yerel sertifika yetkilisinin (CA) anahtarı — kaybolursa cihazlardaki güven bozulur'],
        'ssh' => ['Giriş anahtarı', "Ankamon'un cihazlara giriş anahtarı (yedeğe açık girmez; şifreli kopyası Giriş anahtarı kurtarma)"],
        'ssh-recovery' => ['Giriş anahtarı kurtarma', 'Giriş anahtarının kurtarma parolasıyla şifreli kopyası'],
        'filemanager' => ['Dosya yöneticisi', 'FileBrowser kullanıcı ve ayar veritabanı'],
        'files' => ['Toplu dosya alanı', 'Toplu dosya dağıtma/toplama çalışma alanı'],
        'tools' => ['Dış araçlar', 'Cihazlara kurulan dış araçlar (eklentilerin tanımladığı) ve sürüm bilgisi'],
        // Windows katılımının OpenSSH paketinin ESKİ yeri (2026-12-04 – 2026-12-10): paket Windows eklentisine taşındı
        // (/data/ext/windows/http/openssh-win); eklenti açılışta bu dizini oraya taşır. Eklentisiz kurulumda kalırsa silinebilir.
        'openssh-win' => ['Windows yönetim servisi paketi (eski yer)', 'Windows istemci katılımı Windows eklentisine taşındı; eklenti bu eski kopyayı kendi dizinine taşır. Eklenti yüklü değilse kullanılmaz, silinebilir'],
        // Linux katılımının paket önbelleği (kullanıcı isteği 2026-12-04, worker executor/linux_pkg_cache.py): yedeğe girmez.
        'apt-cache' => ['Linux paket önbelleği', 'Linux istemci eklerken internet yoksa kurulan yönetim servisi ve ethtool paketleri (dağıtım/sürüm/mimari başına apt deposu; aylık zamanlanmış görev günceller)'],
        // rpm/apk/pacman dağıtımları için aynı önbellek (kullanıcı isteği 2026-12-07, executor/linux_pkg_cache_multi.py).
        'pkg-cache' => ['Linux paket önbelleği (rpm/apk/pacman)', 'CentOS, AlmaLinux, Fedora, openSUSE, Alpine ve Arch istemcileri eklerken internet yoksa kurulan yönetim servisi ve ethtool paketleri (aylık zamanlanmış görev günceller)'],
        // Ekran izleme istemcisi paketleri (kullanıcı isteği 2026-12-10, worker executor/screen_client_cache.py): yedeğe girmez.
        'screen-client-cache' => ['Ekran istemcisi önbelleği', 'Linux cihazlara ekran izleme için önce buradan kurulan ekran paylaşım paketi ve bağımlılıkları (dağıtım/sürüm/mimari başına apt deposu; haftalık zamanlanmış görev günceller)'],
        // Başarım ölçümünün 7-Zip ikilileri (kullanıcı isteği 2026-12-13, worker executor/sevenzip_cache.py): yedeğe girmez.
        'sevenzip-cache' => ['7-Zip önbelleği', 'Başarım skoru ölçümünde cihazlara verilen 7-Zip ikilileri (Linux x64/arm64/arm/x86 ve Windows; aylık zamanlanmış görev günceller)'],
        // Disk SMART okuma aracı (kullanıcı isteği 2026-12-14, worker executor/smart_cache.py): yedeğe girmez.
        'smart-cache' => ['SMART aracı önbelleği', 'Cihazlara SMART okuma için önce buradan kurulan smartmontools (Linux dağıtım/sürüm/mimari başına apt deposu ve Windows kurulum paketi; aylık zamanlanmış görev günceller)'],
        'screenshots' => ['Ekran görüntüleri', 'Cihazlardan alınan ekran görüntüleri'],
        'telegraf' => ['Sensör toplayıcı ayarı', 'Telegraf hedef listesi'],
        'netif' => ['Ağ arabirimleri', 'Ağ arabirimi ayarları'],
        // Ayarlar ▸ Ağ ▸ Bilgisayar adı (kullanıcı isteği 2026-11-26): host yardımcısıyla (install.sh ankamon-hostctl) konuşma dizini.
        'hostctl' => ['Bilgisayar adı', 'Sunucunun güncel adı, ad değiştirme ve güç kapatma isteği (host yardımcısı ankamon-hostctl)'],
        'grafana' => ['Grafana dosyaları', 'Grafana eklenti/oturum dosyaları (panolar grafana veritabanında)'],
        'postgres' => ['Veritabanı dosyaları', 'PostgreSQL veri dizini'],
        'backups' => ['Yedekler', 'Yedek dosyaları'],
        // Sistem ▸ Yedekler ▸ Geri dön (kullanıcı isteği 2026-12-29, worker/ankamon/restorepoint): yedeğe girmez.
        'restore' => ['Geri dönüş alanı', 'Yedeğe dönerken kullanılan geçici alan; başka yerden getirilen yedekler 24 saat durur'],
        'home-backups' => ['Ev dizini yedekleri', 'Cihaz ev dizini yedekleri (Yedekle/Geri al)'],
        'rsyslog' => ['Log kuyruğu', 'Veritabanına yazılmayı bekleyen loglar'],
        '.exports' => ['Geçici indirmeler', 'Disk kullanımı ▸ İndir dosyaları'],
        'ext' => ['Eklenti verileri', 'Eklentilerin kendi dosyaları (/data/ext/<eklenti>)'],
    ];

    /** @return list<array{store:string, location:string, kind:string, backups:list<string>, note:string}> */
    public static function all(): array
    {
        $hyper = array_column(Db::all(
            "SELECT hypertable_name FROM timescaledb_information.hypertables WHERE hypertable_schema = 'public' ORDER BY 1"), 'hypertable_name');
        $tables = (int) Db::value("SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'");
        $rows = [
            ['store' => 'Ayarlar ve kayıtlar', 'location' => 'veritabanı: ankamon', 'kind' => 'db',
             'backups' => ['config', 'full'],
             'note' => sprintf('%d tablo — kullanıcılar, cihazlar, ayarlar, görevler, raporlar… (yeni tablolar kendiliğinden girer)', max(0, $tables - count($hyper)))],
            ['store' => 'Loglar ve sensör verisi', 'location' => 'veritabanı: ankamon (zaman serisi)', 'kind' => 'db',
             'backups' => ['full'],
             'note' => 'Zaman serisi tabloları: ' . ($hyper ? implode(', ', $hyper) : '—') . ' — büyük olduğundan yalnız tam yedekte'],
            ['store' => 'Grafana', 'location' => 'veritabanı: grafana', 'kind' => 'db', 'backups' => ['config'],
             'note' => 'Sensör panoları ve Grafana ayarları'],
        ];
        $excluded = self::excluded();
        $dirs = array_filter(@scandir(self::DATA) ?: [], static fn($n) => $n !== '.' && $n !== '..' && is_dir(self::DATA . "/$n"));
        sort($dirs);
        foreach ($dirs as $name) {
            [$label, $known] = self::KNOWN_DIRS[$name] ?? [$name, null];
            $rows[] = [
                'store' => $label,
                'location' => self::DATA . "/$name",
                'kind' => 'dir',
                'backups' => isset($excluded[$name]) ? [] : ['files'],
                'note' => isset($excluded[$name])
                    ? 'Yedek dışı: ' . $excluded[$name]
                    : ($known ?? 'Tanımsız dizin — dosya yedeğine kendiliğinden giriyor (açıklaması Core\\DataStores::KNOWN_DIRS\'e yazılmalı)'),
                'unknown' => $known === null,
            ];
        }
        foreach (self::extExcluded() as $path => [$why, $title]) {
            if (is_dir(self::DATA . "/$path")) {
                $rows[] = ['store' => $title . ' (eklenti)', 'location' => self::DATA . "/$path", 'kind' => 'dir', 'backups' => [],
                    'note' => 'Yedek dışı: ' . $why, 'unknown' => false];
            }
        }
        return $rows;
    }

    /**
     * /data alt dizininin kısa adı ve açıklaması (KNOWN_DIRS; tanımsızsa [dizin adı, null]) — alt çubuğun kaynak kullanımı
     * penceresinin Disk ▸ Disk alanı tablosu da bu adlarla gösterir (bkz. Api\ServerUsageApi).
     * @return array{0: string, 1: ?string}
     */
    public static function dirLabel(string $name): array
    {
        return self::KNOWN_DIRS[$name] ?? [$name, null];
    }

    /** files-exclude.conf: dizin adı → neden. */
    public static function excluded(): array
    {
        return self::readExclude(self::EXCLUDE);
    }

    /** Eklentilerin yedek dışı yolları (ext/<ad>/files-exclude.conf): /data'ya göre yol → [neden, eklentinin başlığı]. */
    public static function extExcluded(): array
    {
        $out = [];
        foreach (glob(Extensions::dir() . '/*/files-exclude.conf') ?: [] as $file) {
            $title = (string) (Extensions::get(basename(dirname($file)))['title'] ?? basename(dirname($file)));
            foreach (self::readExclude($file) as $path => $why) {
                if ($path !== '' && $path[0] !== '/' && !str_contains($path, '..')) {
                    $out[$path] = [$why, $title];
                }
            }
        }
        return $out;
    }

    private static function readExclude(string $file): array
    {
        $out = [];
        foreach (@file($file, FILE_IGNORE_NEW_LINES) ?: [] as $line) {
            if ($line === '' || $line[0] === '#' || !str_contains($line, "\t")) {
                continue;
            }
            [$name, $why] = explode("\t", $line, 2);
            $out[$name] = $why;
        }
        return $out;
    }
}
