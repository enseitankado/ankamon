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
 * Katılımda istemci kimliği teşhisi (kullanıcı isteği 2026-12-07, teshis.htm — 13 Windows + 10 Linux makinede ölçülmüş
 * "istemci kimliği teşhisi ve yükleme yöntemi" araştırması). Teşhis İKİ KATMANLIDIR:
 *
 * 1. Başlıklar (fromHeaders): "İstemci ekle"yi açan tarayıcının User-Agent'ı ve Client Hints'i. YALNIZ hangi talimatın
 *    gösterileceğini seçer (Windows'ta hangi pencerenin nasıl açılacağı, Linux'ta terminal). Başlık paket seçtirmez: Windows 7
 *    ile Server 2008 R2'yi, Windows 10 ile 11 ve Server 2016+'yı, 32 bit tarayıcıyla 32 bit sistemi ayıramaz; Linux dağıtımı,
 *    paket yöneticisi ve mimari hiçbir tarayıcının başlığında yoktur; Lynx/curl/wget işletim sistemi bildirmez. Aile
 *    bilinmiyorsa iki talimat da gösterilir (yanlış talimat göstermektense iki talimat göstermek doğrudur).
 * 2. Yoklama (parseFacts + decide): kullanıcının yapıştırdığı satır hedefte önce yoklama yapar ve olguları ön denetimle
 *    gönderir (EnrollApi::precheck). Paket kararını sunucu bu olgulardan verir: paket anahtarı = biçim/dağıtım/sürüm/paket
 *    mimarisi (deb/debian/bookworm/amd64, rpm/almalinux/9/x86_64, apk/alpine/3.21/x86_64, pacman/arch/rolling/x86_64,
 *    win/x64). Teşhis kesin değilse (paket biçimi ile araç çelişiyor, os-release yok, bilinmeyen mimari) karar BELIRSIZ:
 *    betik hiçbir şey kurmaz, olguları kullanıcıya gösterir. Desteklenmeyen sistemde (Windows 7 / Server 2008 R2,
 *    PowerShell 3 öncesi, .NET 4.5 öncesi) karar DESTEKSIZ.
 *
 * Windows'ta görünen ad CurrentBuildNumber tablosundan (ProductName Windows 11'de hâlâ "Windows 10" der), istemci/sunucu
 * ProductType'tan okunur; paket kararı ada değil yeteneğe bağlıdır (yapı, mimari, PowerShell, .NET). Yeni bir yapı adı
 * bozar ama paket seçimini bozmaz — tabloya eklenmesi yeter (buildName).
 */
final class EnrollPlatform
{
    /** Kabul edilen yoklama olguları (betikler bunları gönderir; başkası atılır). */
    private const FACT_KEYS = [
        // ortak
        'family', 'kern',
        // Windows (enroll-windows.ps1)
        'build', 'ubr', 'ptype', 'dver', 'edition', 'arch', 'ps', 'net', 'curl',
        // Linux (enroll-linux.sh)
        'id', 'like', 'ver', 'cn', 'name', 'fmt', 'fe', 'parch', 'libc', 'init', 'dl',
    ];

    /** PROCESSOR_ARCHITECTURE → paket mimarisi (Win32-OpenSSH paket adları: Win64, Win32, ARM64). */
    private const WIN_ARCH = ['AMD64' => 'x64', 'X86' => 'x86', 'ARM64' => 'arm64'];

    /** .NET Framework 4.5'in en küçük Release değeri: TLS 1.2 ve System.IO.Compression.ZipFile bununla gelir. */
    public const NET45_RELEASE = 378389;

    /**
     * Başlıklardan talimat sınıfı. Dönen: family (windows | linux | unknown), nt (6.1 | 6.2 | 6.3 | 10.0 | null), win11
     * (true: Windows 11 ya da Server 2022+; false: Windows 10 ya da öncesi; null: bilinmiyor), arch (x64 | x86 | arm64 | null),
     * label (kullanıcıya: "Windows 10 / 11", "Linux", "bilinmiyor"…).
     * @param array<string,mixed> $server $_SERVER
     * @return array{family:string, nt:?string, win11:?bool, arch:?string, label:string}
     */
    public static function fromHeaders(array $server): array
    {
        $ua = (string) ($server['HTTP_USER_AGENT'] ?? '');
        $hint = static fn(string $k): string => trim((string) ($server['HTTP_SEC_CH_UA_' . $k] ?? ''), " \"\t");
        $platform = $hint('PLATFORM');
        $family = 'unknown';
        $nt = null;
        $win11 = null;
        $arch = null;
        if (preg_match('/Windows NT (\d+\.\d+)/', $ua, $m)) {
            $family = 'windows';
            $nt = in_array($m[1], ['6.1', '6.2', '6.3', '10.0'], true) ? $m[1] : null;
        } elseif ($platform === 'Windows') {
            $family = 'windows';
        } elseif ((str_contains($ua, 'X11;') && str_contains($ua, 'Linux') && !str_contains($ua, 'Android'))
            || ($platform === 'Linux' && !str_contains($ua, 'Android'))
            || preg_match('#^Wget/\S+ \(linux-gnu\)#', $ua)) {
            $family = 'linux';
        }
        if ($family === 'windows') {
            // Client Hints (yalnız Chromium + HTTPS; nginx Accept-CH/Critical-CH ister): platform-version 0.0.0 = 7/8/8.1,
            // 1–10 = Windows 10, 13+ = Windows 11 ya da Server 2022/2025. Sistemin mimarisini verir (tarayıcının değil).
            $pv = $hint('PLATFORM_VERSION');
            if (preg_match('/^(\d+)\./', $pv, $m)) {
                $major = (int) $m[1];
                if ($major === 0) {
                    $win11 = false;
                    if ($nt === '10.0') {
                        $nt = null;   // dondurulmuş UA ("Windows NT 10.0") 7/8/8.1 ile çelişir: hangisi olduğu bilinmiyor
                    }
                } elseif ($major >= 13) {
                    $win11 = true;
                    $nt = '10.0';
                } else {
                    $win11 = false;
                    $nt = '10.0';
                }
            }
            $ca = strtolower($hint('ARCH'));
            $bits = $hint('BITNESS');
            if ($ca === 'arm' && $bits === '64') {
                $arch = 'arm64';
            } elseif ($ca === 'x86') {
                $arch = $bits === '32' ? 'x86' : 'x64';
            } elseif (preg_match('/ARM64/i', $ua)) {
                $arch = 'arm64';
            } elseif (preg_match('/WOW64|Win64|x64/i', $ua)) {
                $arch = 'x64';     // WOW64 = 32 bit tarayıcı, 64 bit Windows (ARM64 Windows'ta öykünmeli tarayıcı da x64 der)
            }
        }
        $label = match (true) {
            $family === 'linux' => 'Linux',
            $family !== 'windows' => 'bilinmiyor',
            $nt === '6.1' => 'Windows 7 / Server 2008 R2',
            $nt === '6.2' => 'Windows 8 / Server 2012',
            $nt === '6.3' => 'Windows 8.1 / Server 2012 R2',
            $win11 === true => 'Windows 11 / Server 2022+',
            $win11 === false && $nt === '10.0' => 'Windows 10 / Server 2016–2019',
            $nt === '10.0' => 'Windows 10 / 11 / Server 2016+',
            default => 'Windows',
        };
        return ['family' => $family, 'nt' => $nt, 'win11' => $win11, 'arch' => $arch, 'label' => $label];
    }

    /**
     * Talimat metinleri (giriş ekranı penceresi, metin tarayıcı sayfası — tek kaynak). show: gösterilecek talimatlar
     * (aile bilinmiyorsa ikisi); windows/linux: adım cümleleri; notes: her durumda gösterilen notlar.
     * @param array{family:string, nt:?string, win11:?bool} $client fromHeaders()
     * @return array{show: list<string>, windows: list<string>, linux: list<string>, notes: list<string>}
     */
    public static function howto(array $client): array
    {
        $open = match ($client['nt'] ?? null) {
            '6.1' => 'Başlat menüsünü açın, arama kutusuna «cmd» yazın; çıkan «cmd» ya da «Komut İstemi»ne SAĞ tıklayıp «Yönetici olarak çalıştır»ı seçin.',
            '6.2', '6.3' => 'Klavyede Windows tuşu + X\'e birlikte basın ve açılan menüden «Komut İstemi (Yönetici)»ni seçin.',
            '10.0' => match ($client['win11'] ?? null) {
                true => 'Klavyede Windows tuşu + X\'e birlikte basın ve açılan menüden «Terminal (Yönetici)»yi seçin.',
                false => 'Klavyede Windows tuşu + X\'e birlikte basın ve açılan menüden «Windows PowerShell (Yönetici)»yi seçin.',
                default => 'Klavyede Windows tuşu + X\'e birlikte basın ve açılan menüden «Terminal (Yönetici)» ya da «Windows PowerShell (Yönetici)»yi seçin.',
            },
            default => 'Başlat menüsünde «PowerShell» (ya da «cmd») yazın, çıkan sonuca SAĞ tıklayıp «Yönetici olarak çalıştır»ı seçin.',
        };
        $windows = [
            $open,
            '«Bu uygulamanın cihazınızda değişiklik yapmasına izin vermek istiyor musunuz?» sorusuna «Evet» deyin.',
            'Aşağıdaki Windows komutunu kopyalayıp açılan pencereye yapıştırın ve Enter\'a basın (komut hem Komut İstemi\'nde hem PowerShell\'de çalışır).',
        ];
        if (($client['nt'] ?? null) === '6.1') {
            $windows[] = 'Not: Bu bilgisayar Windows 7 ya da Windows Server 2008 R2 görünüyor. Ankamon bu sürümlere uzaktan yönetim bileşenini kuramaz; komut yalnız bilgisayarı denetler, hiçbir değişiklik yapmaz.';
        }
        $linux = [
            'Bir terminal açın (çoğu masaüstünde Ctrl+Alt+T).',
            'Aşağıdaki Linux komutunu kopyalayıp terminale yapıştırın ve Enter\'a basın. Parola sorulursa kendi giriş parolanızı yazın (yazarken ekranda görünmez).',
            'Bilgisayarda sudo ya da doas yoksa önce «su -» yazıp cihaz yönetici parolasıyla cihaz yönetici hesabına geçin, sonra komutu yapıştırın.',
        ];
        $show = match ($client['family'] ?? 'unknown') {
            'windows' => ['windows'],
            'linux' => ['linux'],
            default => ['windows', 'linux'],
        };
        return [
            'show' => $show,
            'windows' => $windows,
            'linux' => $linux,
            'notes' => [
                'Komut önce bilgisayarı tanır (sürüm, mimari, paket yöneticisi), sonra uygun bileşeni Ankamon\'dan kurar.',
                'İşlem birkaç dakika sürebilir; bilgisayar yeni açıldıysa ilk çalıştırma 3 dakikayı bulabilir. Pencereyi kapatmadan bekleyin.',
            ],
        ];
    }

    /**
     * Betiğin gönderdiği olgular ("anahtar=değer" satırları): yalnız FACT_KEYS, değerler kısa ve güvenli karakterli.
     * @return array<string,string>
     */
    public static function parseFacts(string $raw): array
    {
        $out = [];
        foreach (preg_split('/\r?\n/', $raw) ?: [] as $line) {
            $eq = strpos($line, '=');
            if ($eq === false) {
                continue;
            }
            $k = substr($line, 0, $eq);
            if (!in_array($k, self::FACT_KEYS, true) || isset($out[$k])) {
                continue;
            }
            $v = trim((string) preg_replace('/[^\p{L}\p{N} ._:+~\/()\-,]/u', '', mb_substr(substr($line, $eq + 1), 0, 120)));
            $out[$k] = $v;
        }
        return $out;
    }

    /**
     * Paket kararı. Dönen: status (OK | DESTEKSIZ | BELIRSIZ), key (paket anahtarı ya da null — OK'de anahtar yoksa Ankamon'da
     * önbellek aranmaz, betik internetteki depolara gider), system (kullanıcıya bir satırlık tanım), lines (DESTEKSIZ/BELIRSIZ
     * açıklaması, son kullanıcı dili).
     * @param array<string,string> $f parseFacts()
     * @return array{status:string, key:?string, system:string, lines:list<string>}
     */
    public static function decide(array $f): array
    {
        return ($f['family'] ?? '') === 'windows' ? self::decideWindows($f) : self::decideLinux($f);
    }

    /** @param array<string,string> $f @return array{status:string, key:?string, system:string, lines:list<string>} */
    private static function decideWindows(array $f): array
    {
        $build = ctype_digit($f['build'] ?? '') ? (int) $f['build'] : 0;
        $server = in_array($f['ptype'] ?? '', ['ServerNT', 'LanmanNT'], true);
        $arch = self::WIN_ARCH[strtoupper($f['arch'] ?? '')] ?? null;
        $ps = preg_match('/^(\d+)(?:\.(\d+))?/', $f['ps'] ?? '', $m) ? (int) $m[1] : 0;
        $net = ctype_digit($f['net'] ?? '') ? (int) $f['net'] : 0;
        $system = self::windowsLabel($f, $build, $server, $arch);
        $none = 'Bu bilgisayarda hiçbir değişiklik yapılmadı.';
        if ($build === 0 || $arch === null || !in_array($f['ptype'] ?? '', ['WinNT', 'ServerNT', 'LanmanNT'], true)) {
            return ['status' => 'BELIRSIZ', 'key' => null, 'system' => $system, 'lines' => [
                'Bu bilgisayarın Windows sürümü ya da işlemci mimarisi kesin tanınamadı; yanlış bileşen kurmamak için işlem durduruldu.',
                $none, 'Aşağıdaki bilgileri Ankamon yöneticisine iletin.',
            ]];
        }
        if ($build < 9200) {
            return ['status' => 'DESTEKSIZ', 'key' => null, 'system' => $system, 'lines' => [
                'Windows 7 ve Windows Server 2008 R2 desteklenmiyor: Ankamon\'un kurduğu uzaktan yönetim bileşeni ve '
                . 'kullandığı ağ, güvenlik duvarı ve görev araçları Windows 8 / Server 2012 ve sonrasında bulunur.',
                $none, 'Bu bilgisayarı yönetmek için Windows\'u güncel bir sürüme yükseltin ya da Ankamon\'a elle ekleyin (Varlıklar ▸ Cihaz ekle).',
            ]];
        }
        if ($ps < 3 || $net < self::NET45_RELEASE) {
            return ['status' => 'DESTEKSIZ', 'key' => null, 'system' => $system, 'lines' => [
                'Bu bilgisayarda gerekli Windows bileşenleri eksik: PowerShell 3.0 ve .NET Framework 4.5 ya da sonrası gerekir '
                . '(bu bilgisayarda: PowerShell ' . (($f['ps'] ?? '') !== '' ? $f['ps'] : '?') . ', .NET Framework 4.5 '
                . ($net >= self::NET45_RELEASE ? 'var' : 'yok') . ').',
                $none, 'Windows Update ile .NET Framework ve Windows Management Framework güncellemelerini kurup komutu yeniden çalıştırın.',
            ]];
        }
        return ['status' => 'OK', 'key' => 'win/' . $arch, 'system' => $system, 'lines' => []];
    }

    /** "Windows 11 Pro 23H2 (yapı 22631.4317), x64" */
    private static function windowsLabel(array $f, int $build, bool $server, ?string $arch): string
    {
        $name = $build > 0 ? self::buildName($build, $server) : 'Windows';
        $edition = (string) ($f['edition'] ?? '');
        $edition = match (true) {
            $server || $edition === '' => '',
            str_starts_with($edition, 'Professional') => ' Pro',
            str_starts_with($edition, 'Enterprise') => ' Enterprise',
            str_starts_with($edition, 'Education') => ' Education',
            str_starts_with($edition, 'Core') => ' Home',
            default => ' ' . $edition,
        };
        $dver = ($f['dver'] ?? '') !== '' ? ' ' . $f['dver'] : '';
        $ubr = ctype_digit($f['ubr'] ?? '') && $f['ubr'] !== '0' ? '.' . $f['ubr'] : '';
        return $name . $edition . $dver . ($build > 0 ? " (yapı $build$ubr)" : '') . ', ' . ($arch ?? ($f['arch'] ?? '?'))
            . (($f['ps'] ?? '') !== '' ? ', PowerShell ' . $f['ps'] : '');
    }

    /** Yapı numarası → ad (yeni yapılar buraya; bilinmeyen yapı en yakın aileye düşer, paket seçimi etkilenmez). */
    public static function buildName(int $build, bool $server): string
    {
        if ($server) {
            return match (true) {
                $build < 9200 => 'Windows Server 2008 R2',
                $build < 9600 => 'Windows Server 2012',
                $build < 10240 => 'Windows Server 2012 R2',
                $build === 14393 => 'Windows Server 2016',
                $build === 17763 => 'Windows Server 2019',
                $build === 20348 => 'Windows Server 2022',
                $build === 25398 => 'Windows Server 23H2',
                $build >= 26100 => 'Windows Server 2025',
                default => 'Windows Server',
            };
        }
        return match (true) {
            $build < 7600 => 'Windows (eski)',
            $build < 9200 => 'Windows 7',
            $build < 9600 => 'Windows 8',
            $build < 10240 => 'Windows 8.1',
            $build < 22000 => 'Windows 10',
            default => 'Windows 11',
        };
    }

    /** @param array<string,string> $f @return array{status:string, key:?string, system:string, lines:list<string>} */
    private static function decideLinux(array $f): array
    {
        $id = strtolower($f['id'] ?? '');
        $fmt = $f['fmt'] ?? '';
        $fe = $f['fe'] ?? '';
        $parch = strtolower($f['parch'] ?? '');
        $system = self::linuxLabel($f);
        $none = 'Bu bilgisayarda hiçbir değişiklik yapılmadı.';
        $unsure = static fn(string $why): array => ['status' => 'BELIRSIZ', 'key' => null, 'system' => $system, 'lines' => [
            $why . ' Yanlış paket kurmamak için işlem durduruldu.', $none, 'Aşağıdaki bilgileri Ankamon yöneticisine iletin.',
        ]];
        if ($id === '') {
            return $unsure('Bu bilgisayarın Linux dağıtımı tanınamadı (/etc/os-release yok).');
        }
        if ($fmt === 'celiski') {
            return $unsure('Bu bilgisayarın paket yöneticisi dağıtım bilgisiyle çelişiyor.');
        }
        if (!in_array($fmt, ['deb', 'rpm', 'apk', 'pacman'], true) || $fe === '') {
            return $unsure('Bu bilgisayarın paket yöneticisi tanınamadı.');
        }
        if (!preg_match('/^[a-z0-9][a-z0-9._+-]{0,39}$/', $parch)) {
            return $unsure('Bu bilgisayarın paket mimarisi okunamadı.');
        }
        return ['status' => 'OK', 'key' => self::linuxKey($f, $id, $fmt, $parch), 'system' => $system, 'lines' => []];
    }

    /**
     * Linux paket anahtarı: biçim/dağıtım/sürüm/paket mimarisi. Sürüm: deb'de kod adı (apt önbelleğinin dizini), EL ailesinde
     * ana sürüm, Fedora'da sürüm, Leap'te tam sürüm, Alpine'de ana.alt, Arch'ta "rolling". Belirlenemezse null (önbellek
     * aranmaz, betik internetteki depolara gider). Değerler dizin adı olur: yalnız güvenli karakter.
     */
    private static function linuxKey(array $f, string $id, string $fmt, string $parch): ?string
    {
        $ver = strtolower($f['ver'] ?? '');
        $v = match ($fmt) {
            'deb' => strtolower($f['cn'] ?? ''),
            'rpm' => match (true) {
                in_array($id, ['centos', 'almalinux', 'rocky', 'rhel', 'ol'], true) => (string) preg_replace('/\..*$/', '', $ver),
                str_starts_with($id, 'opensuse-tumbleweed') => 'rolling',
                default => $ver,
            },
            'apk' => preg_match('/^(\d+\.\d+)/', $ver, $m) ? $m[1] : '',
            'pacman' => 'rolling',
            default => '',
        };
        $name = '/^[a-z0-9][a-z0-9._-]{0,39}$/';
        if (!preg_match($name, $id) || !preg_match($name, $v)) {
            return null;
        }
        return "$fmt/$id/$v/$parch";
    }

    /** "AlmaLinux 9.5 (Teal Serval) — rpm/dnf, x86_64, glibc 2.34, systemd" */
    private static function linuxLabel(array $f): string
    {
        $name = ($f['name'] ?? '') !== '' ? $f['name'] : trim(($f['id'] ?? 'Linux') . ' ' . ($f['ver'] ?? ''));
        $bits = array_filter([
            ($f['fmt'] ?? '') !== '' ? $f['fmt'] . (($f['fe'] ?? '') !== '' ? '/' . $f['fe'] : '') : '',
            $f['parch'] ?? '', $f['libc'] ?? '', $f['init'] ?? '',
        ], static fn($x) => $x !== '');
        return $name . ($bits ? ' — ' . implode(', ', $bits) : '');
    }
}
