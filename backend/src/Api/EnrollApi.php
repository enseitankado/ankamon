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
use Ankamon\Core\Auth;
use Ankamon\Core\Db;
use Ankamon\Core\NeighborMacLookup;
use Ankamon\Core\Request;
use Ankamon\Core\Settings;

/**
 * Yönetilemeyen cihazın Ankamon'a katılımı (kullanıcı isteği 2026-11-24; anahtarlı katılım 2026-11-30). Cihazda TEK komut
 * yazılır; komut Ankamon'dan bir betik çeker, betik OpenSSH'i kurar, Ankamon'un AÇIK anahtarını SSH kullanıcısına ekler
 * (parolaya dokunmaz), güvenlik duvarında 22/tcp'yi açar ve cihazı SSH kimliğiyle birlikte bildirir (/k/<kod>/done). Cihaz
 * yönetici onaylayana dek bekler (device_enroll_requests; onay: SshTrustApi).
 *
 * Güvenlik: betikte gizli bilgi YOKTUR. Betiğin yolda değiştirilmemesi: Linux komutu HTTPS'te sunucu anahtarının parmak izini
 * (--pinnedpubkey), Windows komutu betiğin SHA-256'sını taşır. Windows bildirimi yalnız komut satırında duran gizli değerle
 * HMAC'lidir. Kod süreli ve cihaz sayısı sınırlıdır (varsayılan 1), iptal edilebilir.
 */
final class EnrollApi
{
    private const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
    private const CODE_LEN = 6;
    private const MAX_MINUTES = 1440;
    /**
     * Ön denetimde geçerli bulunan bilgisayarın bildirimi (done), kodun süresi dolduktan sonra bu kadar dakika daha kabul
     * edilir: Windows Update'ten OpenSSH kurulumu yavaş ağda uzun sürebilir. Cihaz sayısı sınırında ayrılan yer de bu süre tutulur.
     */
    private const PRECHECK_GRACE_MIN = 180;

    /** GET /api/enroll — önşart durumu + etkin kodlar (arayüz penceresi). */
    public function status(Request $request, array $user): array
    {
        return [
            'key_ready' => SshTrustApi::publicKey() !== '',
            'can_approve' => (bool) $user['is_admin'],
            'ssh_user' => self::sshUser(),
            'base' => self::base(),
            'tokens' => array_map([self::class, 'tokenOut'], Db::all(
                "SELECT t.*, u.username AS created_by_name FROM device_enroll_tokens t LEFT JOIN users u ON u.id = t.created_by
                  WHERE NOT t.revoked AND t.expires_at > now() ORDER BY t.created_at DESC"
            )),
        ];
    }

    /** POST /api/enroll — yeni süreli kod {minutes}. */
    public function create(Request $request, array $user): array
    {
        $minutes = max(5, min(self::MAX_MINUTES, (int) ($request->input('minutes') ?? 60)));
        $uses = max(1, min(200, (int) ($request->input('max_uses') ?? 1)));
        return self::newToken($request, $user, $minutes, $uses);
    }

    /**
     * POST /api/enroll/login {password} (herkese açık — giriş ekranı ▸ "İstemci ekle", kullanıcı isteği 2026-12-01): sistem sahibinin
     * (ankamon) parolasıyla, oturum açmadan, 60 dakikalık ve tek cihazlık komut. Hatalı parola giriş denemesi sayılır.
     */
    public function createFromLogin(Request $request, ?array $user): array
    {
        $owner = AuthApi::checkPassword($request, Auth::ADMIN_USERNAME, (string) $request->input('password', ''), 403);
        // Giriş ekranı komutu: sahibi parolasıyla ürettiği için cihaz bildirince otomatik onaylanır (auto_approve). Ömür 60 dk
        // (kullanıcı isteği 2026-12-01): teknisyen komutu üretip hedef makineye gidip çalıştırana dek — yavaş ağda kurulum da
        // sürer — 15 dk yetmiyor, son bildirim adımı "süresi doldu" (410) ile düşüyordu. Tek kullanımlık olduğundan güvenli.
        // IP bağlama (göç 077): komutu üreten tarayıcının adresi token'a yazılır (bind_ip). Komut panodan çalınıp başka bir
        // makinede çalıştırılırsa done() otomatik onay vermez (pending kalır). Böylece RAT/keylogger ile çalınan komut
        // saldırganın makinesini sessizce güvenilir istemci yapamaz; betik de kendi adresini denetler (yamalanmadan çalışmaz).
        $out = self::newToken($request, $owner, 60, 1, true, $request->ip() ?: null);
        return ['ssh_user' => self::sshUser(), 'code' => $out['code'], 'expires_at' => $out['expires_at'], 'commands' => $out['commands']];
    }

    /**
     * GET/POST /api/enroll/text (herkese açık): JavaScript çalıştıramayan METİN TARAYICI (lynx, w3m, links…) için giriş
     * geri çekimi (kullanıcı isteği 2026-12-02). qooxdoo arayüzü yüklenemediğinden boot/index.html'in <noscript> formu
     * buraya POST eder; yanıt düz HTML'dir. Tek işlev: sistem sahibinin (ankamon) parolasıyla "İstemci ekle" komutu üretmek
     * (başka hiçbir giriş/özellik sunulmaz). Parola ve hız sınırı createFromLogin ile AYNI yoldan (AuthApi::checkPassword)
     * denetlenir; üretilen komut üreten bilgisayarın IP'sine bağlanır (bind_ip). Yanıt düz HTTP'de kalır (bkz. nginx: metin
     * tarayıcılar HTTPS'e yönlendirilmez — yerel CA'ya güvenemezler).
     */
    public function textEnroll(Request $request, ?array $user): never
    {
        header('Content-Type: text/html; charset=utf-8');
        header('X-Content-Type-Options: nosniff');
        $pw = is_string($_POST['password'] ?? null) ? (string) $_POST['password'] : '';
        if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST' && $pw !== '') {
            try {
                $owner = AuthApi::checkPassword($request, Auth::ADMIN_USERNAME, $pw, 403);
            } catch (\Throwable $e) {
                self::textPage(403, 'Parola doğrulanamadı', self::textForm('Parola hatalı. Lütfen yeniden deneyin.'));
            }
            $out = self::newToken($request, $owner, 60, 1, true, $request->ip() ?: null);
            $esc = static fn(string $s): string => htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
            $lin = (string) ($out['commands']['linux'] ?? '');
            $win = (string) ($out['commands']['windows'] ?? '');
            $body = '<p>Komut üretildi. <b>Eklemek istediğiniz bilgisayarda</b> aşağıdaki komutu yönetici terminalinde '
                . 'çalıştırın. Komut 60 dakika ve tek bilgisayar için geçerlidir.</p>'
                . ($lin !== '' ? '<p><b>Linux / macOS</b> (terminal):</p><pre>' . $esc($lin) . '</pre>' : '')
                . ($win !== '' ? '<p><b>Windows</b> (PowerShell — "Yönetici olarak çalıştır"):</p><pre>' . $esc($win) . '</pre>' : '')
                . '<p>Komut çalıştıktan sonra bu bilgisayar kısa süre içinde Ankamon\'a eklenir.</p>'
                . '<p><a href="/api/enroll/text">Yeni bir komut üret</a></p>';
            self::textPage(200, "İstemci kurulum komutu", $body);
        }
        self::textPage(200, 'Bilgisayar ekle', self::textForm(''));
    }

    /** Metin tarayıcı geri çekimi: parola formu (hata varsa üstte). Yalnız "İstemci ekle" sunulur. */
    private static function textForm(string $error): string
    {
        $err = $error === '' ? '' : '<p><b>' . htmlspecialchars($error, ENT_QUOTES, 'UTF-8') . '</b></p>';
        return $err
            . '<form method="post" action="/api/enroll/text">'
            . '<p>Bu bilgisayarı Ankamon\'a eklemek için yönetici parolasını girin:</p>'
            . '<p>Parola: <input type="password" name="password" autofocus></p>'
            . '<p><button type="submit">İstemci kurulum komutu üret</button></p>'
            . '</form>';
    }

    /** Metin tarayıcı geri çekimi: tam, sade HTML sayfası (CSS/JS olmadan da okunur). */
    private static function textPage(int $status, string $title, string $body): never
    {
        http_response_code($status);
        $t = htmlspecialchars($title, ENT_QUOTES, 'UTF-8');
        echo "<!DOCTYPE html>\n<html lang=\"tr\"><head><meta charset=\"utf-8\">"
            . "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
            . "<title>Ankamon — {$t}</title></head><body><h1>Ankamon</h1><h2>{$t}</h2>{$body}</body></html>\n";
        exit;
    }

    private static function newToken(Request $request, array $user, int $minutes, int $uses, bool $autoApprove = false, ?string $bindIp = null): array
    {
        if (SshTrustApi::publicKey() === '') {
            throw ApiError::badRequest("Ankamon'un SSH anahtarı henüz üretilmedi; birkaç saniye sonra yeniden deneyin.");
        }
        Db::exec("DELETE FROM device_enroll_tokens WHERE expires_at < now() - interval '30 days'");
        $code = '';
        for ($try = 0; $try < 10; $try++) {
            $code = '';
            for ($i = 0; $i < self::CODE_LEN; $i++) {
                $code .= self::ALPHABET[random_int(0, strlen(self::ALPHABET) - 1)];
            }
            if (!Db::value('SELECT 1 FROM device_enroll_tokens WHERE code = ?', [$code])) {
                break;
            }
        }
        Db::exec(
            "INSERT INTO device_enroll_tokens (code, created_by, expires_at, max_uses, secret, auto_approve, bind_ip)
             VALUES (?, ?, now() + make_interval(mins => ?), ?, ?, ?, ?::inet)",
            [$code, $user['id'], $minutes, $uses, bin2hex(random_bytes(16)), $autoApprove, $bindIp]
        );
        Audit::log($user, $request, 'device.enroll.token', $code,
            ['minutes' => $minutes, 'max_uses' => $uses, 'auto_approve' => $autoApprove, 'bind_ip' => $bindIp]);
        return self::tokenOut(Db::one(
            'SELECT t.*, ? AS created_by_name FROM device_enroll_tokens t WHERE code = ?', [$user['username'], $code]
        ));
    }

    /** POST /api/enroll/revoke {code} — kodu süresinden önce geçersiz kılar. */
    public function revoke(Request $request, array $user): array
    {
        $code = (string) $request->input('code');
        Db::exec('UPDATE device_enroll_tokens SET revoked = true WHERE code = ?', [$code]);
        Audit::log($user, $request, 'device.enroll.revoke', $code);
        return ['ok' => true];
    }

    /** GET /api/enroll/script?c=<kod>[&os=windows] (herkese açık — /k/<kod>): katılım betiği, düz metin. */
    public function script(Request $request, ?array $user): never
    {
        $windows = $request->query('os') === 'windows';
        header('Content-Type: text/plain; charset=utf-8');
        $code = strtolower((string) $request->query('c'));
        $token = self::valid($code);
        if ($token === null) {
            echo $windows
                ? "Write-Host 'Ankamon: katılım kodu geçersiz ya da süresi dolmuş. Ankamon arayüzünden yeni komut alın.' -ForegroundColor Red\n"
                : "echo 'Ankamon: katılım kodu geçersiz ya da süresi dolmuş. Ankamon arayüzünden yeni komut alın.' >&2; exit 1\n";
            exit;
        }
        Db::exec('UPDATE device_enroll_tokens SET fetches = fetches + 1, last_fetch_at = now(), last_fetch_ip = ? WHERE code = ?',
            [$request->ip(), $code]);
        Audit::log(null, $request, 'device.enroll.fetch', $code, ['os' => $windows ? 'windows' : 'linux']);
        echo self::scriptBody($windows, $code, (string) $token['expires_at'], $token['bind_ip'] ?? null);
        exit;
    }

    /** Katılım betiği: aynı kod ve adres için hep aynı metin (Windows komutu SHA-256'sını taşır). */
    private static function scriptBody(bool $windows, string $code, string $expires, ?string $bindIp = null): string
    {
        $tpl = (string) file_get_contents(dirname(__DIR__, 2) . '/config/enroll/' . ($windows ? 'enroll-windows.ps1' : 'enroll-linux.sh'));
        return strtr(str_replace("\r\n", "\n", $tpl), [
            '__ANKAMON_URL__' => ($windows ? self::base() : self::secureBase()) . '/k/' . $code,
            '__ANKAMON_PIN__' => self::tlsPin(),
            '__ANKAMON_SSH_USER__' => self::sshUser(),
            '__ANKAMON_PUBKEY__' => SshTrustApi::publicKey(),
            '__ANKAMON_EXPIRES__' => $expires,
            // Katılım aracı Ankamon'un yerel CA'sını cihazın güven deposuna da kurar: böylece o cihazdaki tarayıcılar
            // Ankamon arayüzüne "güvenilmez sertifika" uyarısı olmadan girer. İndirilen sertifika betiğe gömülü SHA-256 ile
            // doğrulanır (betiğin kendisi Linux'ta pinli HTTPS'ten, Windows'ta SHA denetimli komutla geldiği için bu
            // parmak izi güvenilir bir köktür; taşıt HTTP olsa bile sahte CA kurulamaz).
            '__ANKAMON_CA_URL__' => ($windows ? self::base() : self::secureBase()) . '/ankamon-ca.crt',
            '__ANKAMON_CA_SHA256__' => self::caSha(),
            // Windows katılımı için tamponlanan OpenSSH kurulum paketi (yalnız Windows betiğinde kullanılır): yavaş ağda
            // Windows Update yerine bu yerel kopya (LAN) çekilir. İndirilen zip, betiğe gömülü SHA-256 ile doğrulanır —
            // betiğin kendisi SHA denetimli komutla geldiğinden bu parmak izi güvenilirdir. Paket yoksa SHA '' olur ve
            // betik Ankamon'u hiç denemez (Windows Update'e düşer). Düz HTTP: /k/ gibi sertifika güveni gerekmesin.
            '__ANKAMON_SSH_ZIP_URL__' => self::base() . '/ankamon-openssh-win64.zip',
            '__ANKAMON_SSH_ZIP_SHA256__' => self::sshZipSha(),
            // IP bağlama (göç 077; yalnız giriş ekranı komutunda dolu): komutu üreten bilgisayarın adresi. Betik önce
            // kendi adresini denetler (başka makinede çalışmaz); asıl güvence sunucudadır (done() otomatik onayı aynı
            // adrese bağlar). Boşsa (yönetici komutu) denetim yapılmaz. Değer SHA denetimli betiğe gömülü geldiği için
            // saldırgan adresi değiştiremez — çalınan betiği yamalamadan farklı bir makinede otomatik onaylatamaz.
            '__ANKAMON_BIND_IP__' => (string) ($bindIp ?? ''),
            // Uzaktan açma (WoL) hazırlığı (kullanıcı isteği 2026-12-03): Windows betiği ilk adımda hazır işlem
            // wake-on-lan'ın Windows betiğini çalıştırır — tek kaynak, kayıtlı cihazlarda Komut çalıştır ile aynı iş.
            '__ANKAMON_WOL_PS1__' => $windows ? self::wolScript() : '',
            // Linux paket önbelleği (kullanıcı isteği 2026-12-04; yalnız Linux betiği): worker'ın aylık güncellediği düz apt
            // depoları (/data/apt-cache → nginx /ankamon-apt/<ID>/<sürüm adı>/<mimari>/). Betik OpenSSH'i (ve WoL için
            // ethtool'u) önce buradan kurar — internete ulaşamayan bilgisayar da katılabilir; depo yoksa internete düşer.
            // Pinli HTTPS: Packages (içindeki SHA-256'larla her .deb) betikle aynı güvenilir kanaldan gelir.
            '__ANKAMON_APT_URL__' => $windows ? '' : self::secureBase() . '/ankamon-apt',
        ]);
    }

    /**
     * Hazır işlem wake-on-lan'ın Windows betiği — Windows eklentisi sağlar (ext/windows/actions/wake-on-lan/run.ps1,
     * kullanıcı isteği 2026-12-04); eklenti yoksa/kapalıysa tek satırlık hata, katılım betiği o adımı "tamamlanamadı" geçer.
     */
    private static function wolScript(): string
    {
        $dir = \Ankamon\Core\Actions::dir('wake-on-lan');
        $file = $dir !== null ? \Ankamon\Core\Platforms::actionScript($dir, 'windows') : null;
        $body = $file !== null ? (string) @file_get_contents($file) : '';
        return $body !== '' ? str_replace("\r\n", "\n", $body) : "throw 'WoL betigi yok'";
    }

    /**
     * POST /api/enroll/done?c=<kod> (herkese açık — betiğin sonu): cihaz kendini bildirir. Form alanları: hostname, os, family,
     * macs ("ad=mac=w|e" virgüllü), hostkeys (SSH açık kimlikleri, satır satır), sig (Windows). Cihaz kaydı açılmaz ve var olan
     * kayda dokunulmaz: yönetici onaylar. Aynı imajdan kopya kimlik 409 + "KIMLIK-YENILE" (betik yeniler). Yanıt düz metin.
     */
    public function done(Request $request, ?array $user): never
    {
        header('Content-Type: text/plain; charset=utf-8');
        if (($_POST['phase'] ?? '') === 'check') {
            self::precheck($request);
        }
        $code = strtolower((string) $request->query('c'));
        $family = in_array($_POST['family'] ?? '', ['linux', 'windows', 'macos'], true) ? (string) $_POST['family'] : null;
        $post = static fn(string $k): string => is_string($_POST[$k] ?? null) ? $_POST[$k] : '';
        [$wired, $wireless, $all] = self::parseMacs($post('macs'));
        $macSet = '{' . implode(',', $all) . '}';
        // Ön denetimde yer ayrılmış bilgisayarın bildirimi, kurulum sürerken kodun süresi dolsa da kabul edilir (precheck).
        $token = self::valid($code) ?? ($all ? self::reservedToken($code, $macSet) : null);
        if ($token === null) {
            self::plain(410, 'Katılım kodu geçersiz ya da süresi dolmuş; cihaz bildirilemedi.');
        }
        // HTTPS + sabitlenmiş anahtarla gelmeyen bildirim (Windows, düz HTTP) komut satırındaki gizli değerle imzalı olmalı.
        if (($_SERVER['HTTPS'] ?? '') === '' || $family === 'windows') {
            $want = hash_hmac('sha256', implode("\n", [$post('hostname'), $post('os'), $post('macs'), trim($post('hostkeys'))]), (string) $token['secret']);
            if (!hash_equals($want, strtolower($post('sig')))) {
                self::plain(403, 'Bildirim doğrulanamadı; Ankamon arayüzünden yeni komut alın.');
            }
        }
        $hostname = substr((string) preg_replace('/[^A-Za-z0-9._-]/', '', $post('hostname')), 0, 63);
        $os = mb_substr(trim($post('os')), 0, 120);
        if (!$all) {
            self::plain(400, "Cihazın MAC adresi okunamadı; Ankamon'da cihazı elle ekleyin (Varlıklar ▸ Cihaz ekle).");
        }
        $keys = SshTrustApi::parseHostKeys($post('hostkeys'));
        if (!$keys) {
            self::plain(400, 'Cihazın SSH kimliği okunamadı; OpenSSH sunucusunun kurulduğunu denetleyin.');
        }
        $keySet = SshTrustApi::pgArray($keys);
        // Kopya kimlik: aynı SSH kimliği başka bir cihazda sabitlenmişse Ankamon ikisini ayırt edemez.
        if ($family === 'linux' && Db::value(
            "SELECT 1 FROM device_ssh_trust t JOIN devices d ON d.id = t.device_id
              WHERE t.host_keys && ?::text[] AND NOT (COALESCE(d.mac::text, '') = ANY(?::text[]) OR COALESCE(d.wifi_mac::text, '') = ANY(?::text[]))
              UNION ALL SELECT 1 FROM device_enroll_requests WHERE status = 'pending' AND host_keys && ?::text[] AND NOT macs && ?::text[] LIMIT 1",
            [$keySet, $macSet, $macSet, $keySet, $macSet])) {
            self::plain(409, 'KIMLIK-YENILE');
        }
        // IP bağlama (göç 077): giriş ekranı komutu, onu üreten tarayıcının adresini token'da taşır (bind_ip). Komut panodan
        // çalınıp (RAT/keylogger) başka bir adresten çalıştırılırsa OTOMATİK onay verilmez: istek 'pending' kalır, yönetici
        // Varlıklar'dan inceleyip onaylar. Böylece saldırgan bizden önce çalıştırsa bile sessizce güvenilir istemci olamaz.
        // Betik de kendi adresini denetler; bu sunucu denetimi ise betik yamalansa dahi geçerlidir (asıl güvence budur).
        // Aynı bilgisayar farklı adres ailesinden gelebilir (vaka 2026-12-04: tarayıcı IPv4, betik "<ad>.local" → IPv6
        // fe80::…): metin tutmazsa komşu tablosundaki MAC'ler karşılaştırılır (NeighborMacLookup; yalnız aynı yerel ağda).
        // Denetim işlemden (transaction) önce: komşu çözümlemesi en çok ~0,3 sn sürebilir.
        $bindIp = isset($token['bind_ip']) && $token['bind_ip'] !== null && $token['bind_ip'] !== '' ? (string) $token['bind_ip'] : '';
        $ipMatches = $bindIp === '' || NeighborMacLookup::sameHost($bindIp, $request->ip());
        // Cihaz kaydına IPv4 yazılır: onay bu adresi cihazın adresi yapar (SshTrustApi::approveRequest) ve SSH/ekran/tarama
        // IPv4 kullanır; bölge kimliği olmadan fe80::… ile bağlanılamaz. Aynı kartın IPv4'ü bulunamazsa gelen adres kalır.
        $peerIp = $request->ip() ?: null;
        if ($peerIp !== null && str_contains($peerIp, ':')) {
            $peerIp = ($ipMatches && filter_var($bindIp, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) ? $bindIp : NeighborMacLookup::ipv4Of($peerIp)) ?? $peerIp;
        }
        $pdo = Db::pdo();
        $pdo->beginTransaction();
        Db::one('SELECT code FROM device_enroll_tokens WHERE code = ? FOR UPDATE', [$code]);  // sayaç yarışması olmasın
        $mine = Db::one('SELECT id, status, device_id FROM device_enroll_requests WHERE code = ? AND macs && ?::text[] ORDER BY id DESC LIMIT 1', [$code, $macSet]);
        if ($mine === null && self::taken($code, $macSet) >= (int) $token['max_uses']) {
            $pdo->rollBack();
            self::plain(410, 'Bu katılım komutunun cihaz sayısı doldu; Ankamon arayüzünden yeni komut alın.');
        }
        if ($mine !== null && $mine['status'] !== 'pending') {
            $pdo->rollBack();
            self::plain(200, $mine['status'] === 'approved'
                ? "Bu cihaz bu komutla zaten onaylandı.\n" . self::recordSummary($hostname, $mine['device_id'] !== null ? (int) $mine['device_id'] : null, $wired, $wireless)
                : 'Bu cihazın katılımı yönetici tarafından reddedildi.');
        }
        $vals = [$hostname, $os, $family, '{' . implode(',', $wired) . '}', '{' . implode(',', $wireless) . '}', $peerIp, $keySet];
        if ($mine !== null) {
            Db::exec('UPDATE device_enroll_requests SET hostname = ?, os = ?, family = ?, macs = ?::text[] || ?::text[], ip = ?::inet, host_keys = ?::text[],
                      wifi_macs = ?::text[], updated_at = now() WHERE id = ?', [...$vals, '{' . implode(',', $wireless) . '}', $mine['id']]);
            $reqId = (int) $mine['id'];
        } else {
            $reqId = (int) Db::value("INSERT INTO device_enroll_requests (source, hostname, os, family, macs, ip, host_keys, wifi_macs, code, key_ok)
                      VALUES ('enroll', ?, ?, ?, ?::text[] || ?::text[], ?::inet, ?::text[], ?::text[], ?, true) RETURNING id",
                [...$vals, '{' . implode(',', $wireless) . '}', $code]);
        }
        Audit::log(null, $request, 'device.enroll.request', $hostname . ' ' . $all[0], ['code' => $code, 'os' => $os]);
        $pdo->commit();
        SshTrustApi::enrollNoticed($reqId);
        if (!$ipMatches) {
            Audit::log(null, $request, 'device.enroll.bind_mismatch', $hostname . ' ' . $all[0],
                ['code' => $code, 'beklenen_ip' => $bindIp, 'gelen_ip' => $request->ip()]);
        }

        // Otomatik onay (kullanıcı isteği 2026-12-01): giriş ekranı İstemci ekle komutları auto_approve taşır — cihaz,
        // sahibinin parolasıyla üretilmiş tek kullanımlık komutu çalıştırıp Ankamon'un anahtarını kurduğunu kanıtladığı
        // (key_ok) için yöneticiyi beklemeden burada onaylanır. Boolean bazı sürücülerde 't'/1 gelebilir diye esnek okunur.
        // Yalnız IP eşleşirse: işlem herhangi bir nedenle (çakışma, hata, IP uyuşmazlığı) otomatik onaya gitmezse istek
        // 'pending' kalır ve Varlıklar grid'inden elle onaylanır.
        $auto = in_array($token['auto_approve'], [true, 't', 1, '1'], true) && $ipMatches;
        if ($auto) {
            try {
                $deviceId = SshTrustApi::approveRequest($request, null, $reqId, Auth::ADMIN_USERNAME);
                self::plain(200, "Cihaz Ankamon'a eklendi ve artık yönetilebilir.\n" . self::recordSummary($hostname, $deviceId, $wired, $wireless));
            } catch (\Throwable $e) {
                // Onay başarısız: istek bekliyor olarak kalsın, yönetici Varlıklar'dan onaylasın.
            }
        }
        if ($bindIp !== '' && !$ipMatches) {
            self::plain(200, "Cihaz Ankamon'a bildirildi; ancak bu komut başka bir bilgisayarda üretildiğinden güvenlik gereği "
                . "otomatik onay verilmedi. Doğruysa yönetici Varlıklar listesinden onaylayabilir.\n" . self::recordSummary($hostname, null, $wired, $wireless));
        }
        self::plain(200, "Cihaz Ankamon'a bildirildi. Kısa süre içinde yönetilebilir olmazsa yönetici Varlıklar listesinden onaylayabilir.\n"
            . self::recordSummary($hostname, null, $wired, $wireless));
    }

    /**
     * Katılım sonu özeti (kullanıcı isteği 2026-12-03): betik bitince kullanıcı, cihazın Ankamon'a hangi bilgisayar adı, takma ad ve
     * MAC ile eklendiğini görsün. Onaylanmış cihazda değerler cihaz kaydından okunur (aynı MAC ile önceden kayıtlıysa onun takma adı
     * korunur); onay bekleyende takma ad, onayda verilecek ad olur (SshTrustApi::approveRequest: bilgisayar adı, yoksa IP).
     * Satırlar betikte olduğu gibi basılır (Windows ve Linux betikleri yanıtı satır satır yazar).
     */
    private static function recordSummary(string $hostname, ?int $deviceId, array $wired, array $wireless): string
    {
        $d = $deviceId !== null
            ? Db::one('SELECT label, hostname, mac::text AS mac, wifi_mac::text AS wifi_mac FROM devices WHERE id = ?', [$deviceId])
            : null;
        $name = $d ? (string) ($d['hostname'] ?: $hostname) : $hostname;
        $alias = $d ? (string) $d['label'] : ($hostname !== '' ? $hostname . ' (onaylanınca)' : '');
        $wiredMac = $d ? (string) ($d['mac'] ?? '') : ($wired[0] ?? '');
        $wifiMac = $d ? (string) ($d['wifi_mac'] ?? '') : ($wireless[0] ?? '');
        $lines = ["Ankamon'daki kaydı:"];
        $lines[] = '  Bilgisayar adı : ' . ($name !== '' ? $name : '-');
        $lines[] = '  Takma ad       : ' . ($alias !== '' ? $alias : '-');
        if ($wiredMac !== '') {
            $lines[] = '  MAC (kablolu)  : ' . $wiredMac;
        }
        if ($wifiMac !== '' && $wifiMac !== $wiredMac) {
            $lines[] = '  MAC (kablosuz) : ' . $wifiMac;
        }
        return implode("\n", $lines);
    }

    /**
     * Katılım ön denetimi (kullanıcı isteği 2026-12-04) — POST /k/<kod>/done, phase=check, hostname, family, macs[, sig]:
     * betik kurulum adımlarına başlamadan önce sorar. Eskiden betik bütün adımları yapıp ancak sonda "Bu cihaz bu komutla zaten
     * onaylandı" ya da "süresi dolmuş" diyordu. Yanıt düz metin, hep 200 (imza hatası 403): ilk satır betiğin karar verdiği
     * ASCII anahtar sözcük, sonrakiler kullanıcıya gösterilecek Türkçe cümleler:
     *   OK            → kuruluma devam; bu bilgisayar için yer ayrılır (device_enroll_checks — göç 081): kurulum sürerken kodun
     *                   süresi dolsa da bildirim PRECHECK_GRACE_MIN kabul edilir, sınırlı cihaz sayısında başkası yeri kapamaz.
     *   ONAYLI        → bu bilgisayar bu komutla zaten eklendi; kurulum yapılmaz (kayıt özeti eklenir).
     *   REDDEDILDI    → yönetici bu bilgisayarın katılımını reddetti.
     *   SURESI-DOLDU  → komutun süresi doldu (yer ayrılmamışsa).
     *   DOLDU         → komutun cihaz sayısı doldu.
     *   GECERSIZ      → kod yok ya da iptal edilmiş.
     *   MAC-YOK       → ağ kartı okunamadı (Ankamon bilgisayarı tanıyamaz; bildirim zaten kabul edilmezdi).
     * Windows (düz HTTP) isteği komut satırındaki gizli değerle imzalıdır: "check\n<bilgisayar adı>\n<macs>".
     */
    private static function precheck(Request $request): never
    {
        $code = strtolower((string) $request->query('c'));
        $post = static fn(string $k): string => is_string($_POST[$k] ?? null) ? $_POST[$k] : '';
        $t = preg_match('/^[a-z0-9]{6}$/', $code) ? Db::one(
            "SELECT code, max_uses, secret, revoked, expires_at > now() AS live, expires_at > now() - make_interval(mins => ?) AS in_grace,
                    to_char(expires_at, 'DD.MM.YYYY HH24:MI') AS until FROM device_enroll_tokens WHERE code = ?",
            [self::PRECHECK_GRACE_MIN, $code]
        ) : null;
        $yes = static fn($v): bool => in_array($v, [true, 't', 1, '1'], true);
        $again = "Lütfen EKLEMEK İSTEDİĞİNİZ bilgisayarda Ankamon giriş ekranından (İstemci ekle) yeni bir komut alıp çalıştırın.";
        if ($t === null || $yes($t['revoked'])) {
            self::plain(200, "GECERSIZ\nBu katılım komutu geçersiz ya da iptal edilmiş; kurulum yapılmadı.\n$again");
        }
        $family = (string) ($_POST['family'] ?? '');
        if (($_SERVER['HTTPS'] ?? '') === '' || $family === 'windows') {
            $want = hash_hmac('sha256', implode("\n", ['check', $post('hostname'), $post('macs')]), (string) $t['secret']);
            if (!hash_equals($want, strtolower($post('sig')))) {
                self::plain(403, 'Komut doğrulanamadı; Ankamon arayüzünden yeni komut alın.');
            }
        }
        $hostname = substr((string) preg_replace('/[^A-Za-z0-9._-]/', '', $post('hostname')), 0, 63);
        [$wired, $wireless, $all] = self::parseMacs($post('macs'));
        if (!$all) {
            self::plain(200, "MAC-YOK\nBu bilgisayarın ağ kartı (MAC adresi) okunamadı; Ankamon bu bilgisayarı tanıyamaz, kurulum yapılmadı.\n"
                . "Yöneticiden bilgisayarı Ankamon'da elle eklemesini isteyin (Varlıklar ▸ Cihaz ekle).");
        }
        $macSet = '{' . implode(',', $all) . '}';
        $mine = Db::one('SELECT status, device_id FROM device_enroll_requests WHERE code = ? AND macs && ?::text[] ORDER BY id DESC LIMIT 1',
            [$code, $macSet]);
        if ($mine !== null && $mine['status'] === 'approved') {
            self::plain(200, "ONAYLI\nBu bilgisayar bu komutla zaten Ankamon'a eklendi; kurulumu yinelemeye gerek yok.\n"
                . "Bir sorun varsa Ankamon giriş ekranından (İstemci ekle) yeni bir komut alıp çalıştırın.\n"
                . self::recordSummary($hostname, $mine['device_id'] !== null ? (int) $mine['device_id'] : null, $wired, $wireless));
        }
        if ($mine !== null && $mine['status'] === 'rejected') {
            self::plain(200, "REDDEDILDI\nBu bilgisayarın Ankamon'a katılımı yönetici tarafından reddedildi; kurulum yapılmadı.\n"
                . 'Yanlışlık olduğunu düşünüyorsanız Ankamon yöneticisine başvurun.');
        }
        // Yer zaten ayrılmışsa (betik yeniden çalıştırıldı) ve kod o sırada geçerliyse süresi dolmuş olsa da devam edilir.
        $reserved = (bool) Db::value(
            'SELECT 1 FROM device_enroll_checks c JOIN device_enroll_tokens t ON t.code = c.code
              WHERE c.code = ? AND c.macs && ?::text[] AND c.checked_at <= t.expires_at LIMIT 1', [$code, $macSet]);
        if (!$yes($t['live']) && !($reserved && $yes($t['in_grace']))) {
            self::plain(200, "SURESI-DOLDU\nBu katılım komutunun süresi {$t['until']} itibarıyla doldu; kurulum yapılmadı.\n$again");
        }
        $max = (int) $t['max_uses'];
        if ($mine === null && !$reserved && self::taken($code, $macSet) >= $max) {
            self::plain(200, "DOLDU\nBu katılım komutu $max bilgisayar için üretilmişti ve hepsi kullanıldı; kurulum yapılmadı.\n$again");
        }
        if (!$reserved) {
            Db::exec('INSERT INTO device_enroll_checks (code, macs, hostname, ip) VALUES (?, ?::text[], ?, ?::inet)',
                [$code, $macSet, $hostname, $request->ip() ?: null]);
            Audit::log(null, $request, 'device.enroll.check', $hostname . ' ' . $all[0], ['code' => $code]);
        }
        self::plain(200, 'OK');
    }

    /**
     * Betiğin gönderdiği kart listesi ("ad=mac=w|e" virgüllü): [kablolu, kablosuz, hepsi (en çok 16)]; geçersiz ve sıfır MAC atılır.
     * @return array{0: list<string>, 1: list<string>, 2: list<string>}
     */
    private static function parseMacs(string $raw): array
    {
        $wired = $wireless = [];
        foreach (explode(',', $raw) as $item) {
            $parts = explode('=', trim($item));
            $mac = strtolower(str_replace('-', ':', $parts[1] ?? ''));
            if (!preg_match('/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/', $mac) || $mac === '00:00:00:00:00:00') {
                continue;
            }
            if (($parts[2] ?? 'e') === 'w') {
                $wireless[] = $mac;
            } else {
                $wired[] = $mac;
            }
        }
        return [$wired, $wireless, array_slice(array_values(array_unique(array_merge($wired, $wireless))), 0, 16)];
    }

    /**
     * Süresi dolmuş ama bu bilgisayar için ön denetimde (kod henüz geçerliyken) yer ayrılmış kod: PRECHECK_GRACE_MIN boyunca
     * bildirim kabul edilir. İptal edilmiş kod kabul edilmez. Dönen satır valid() ile aynı biçimdedir.
     * @return array<string,mixed>|null
     */
    private static function reservedToken(string $code, string $macSet): ?array
    {
        if (!preg_match('/^[a-z0-9]{6}$/', $code)) {
            return null;
        }
        return Db::one(
            "SELECT t.code, t.expires_at, t.max_uses, t.secret, t.auto_approve, t.created_by, t.bind_ip FROM device_enroll_tokens t
              WHERE t.code = ? AND NOT t.revoked AND t.expires_at > now() - make_interval(mins => ?)
                AND EXISTS (SELECT 1 FROM device_enroll_checks c WHERE c.code = t.code AND c.macs && ?::text[] AND c.checked_at <= t.expires_at)",
            [$code, self::PRECHECK_GRACE_MIN, $macSet]
        );
    }

    /**
     * Bu koddan BAŞKA bilgisayarların kullandığı yer: bildirimi gelmiş istekler + ön denetimde yer ayırıp henüz bildirmemiş
     * (PRECHECK_GRACE_MIN içinde) bilgisayarlar. Bu bilgisayarın kendi isteği/yeri sayılmaz.
     */
    private static function taken(string $code, string $macSet): int
    {
        return (int) Db::value(
            "SELECT (SELECT count(*) FROM device_enroll_requests WHERE code = ? AND NOT macs && ?::text[])
                  + (SELECT count(*) FROM device_enroll_checks c WHERE c.code = ? AND NOT c.macs && ?::text[]
                        AND c.checked_at > now() - make_interval(mins => ?)
                        AND NOT EXISTS (SELECT 1 FROM device_enroll_requests r WHERE r.code = c.code AND r.macs && c.macs))",
            [$code, $macSet, $code, $macSet, self::PRECHECK_GRACE_MIN]
        );
    }

    private static function plain(int $status, string $text): never
    {
        http_response_code($status);
        echo $text . "\n";
        exit;
    }

    private static function uses(string $code): int
    {
        return (int) Db::value('SELECT count(*) FROM device_enroll_requests WHERE code = ?', [$code]);
    }

    private static function sshUser(): string
    {
        return (string) (Settings::get('ssh_access')['user'] ?: 'root');
    }

    /** @return array<string,mixed>|null geçerli (süresi dolmamış, iptal edilmemiş) kod satırı */
    private static function valid(string $code): ?array
    {
        if (!preg_match('/^[a-z0-9]{6}$/', $code)) {
            return null;
        }
        return Db::one(
            "SELECT code, expires_at, max_uses, secret, auto_approve, created_by, bind_ip FROM device_enroll_tokens
              WHERE code = ? AND NOT revoked AND expires_at > now()", [$code]
        );
    }

    /** Cihazın betiği çekeceği adres: tarayıcının Ankamon'a eriştiği ad/IP + düz HTTP portu (/k/ HTTPS'e yönlenmez). */
    private static function base(): string
    {
        $host = (string) ($_SERVER['HTTP_HOST'] ?? $_SERVER['SERVER_NAME'] ?? '');
        $host = preg_replace('/:\d+$/', '', $host) ?? $host;
        if (str_starts_with($host, '[')) {
            $host = rtrim($host, ']') . ']';
        }
        $port = (int) (getenv('HTTP_PORT') ?: 80);
        return 'http://' . $host . ($port !== 80 ? ':' . $port : '');
    }

    /** Linux betiği HTTPS'ten çekilir (sunucu anahtarı sabitlenir). */
    private static function secureBase(): string
    {
        $host = preg_replace('#^http://#', '', self::base());
        $host = preg_replace('/:\d+$/', '', (string) $host);
        $port = (int) (getenv('HTTPS_PORT') ?: 443);
        return 'https://' . $host . ($port !== 443 ? ':' . $port : '');
    }

    /** Sunucu sertifikasının açık anahtarının parmak izi (curl/wget --pinnedpubkey); okunamazsa ''. */
    private static function tlsPin(): string
    {
        static $pin = null;
        if ($pin !== null) {
            return $pin;
        }
        $pin = '';
        $ctx = stream_context_create(['ssl' => ['capture_peer_cert' => true, 'verify_peer' => false, 'verify_peer_name' => false]]);
        $c = @stream_socket_client('ssl://127.0.0.1:' . (int) (getenv('HTTPS_PORT') ?: 443), $e, $m, 3, STREAM_CLIENT_CONNECT, $ctx);
        if ($c === false) {
            return $pin;
        }
        $cert = stream_context_get_params($c)['options']['ssl']['peer_certificate'] ?? null;
        fclose($c);
        $key = $cert ? openssl_pkey_get_public($cert) : false;
        $pem = $key ? (string) (openssl_pkey_get_details($key)['key'] ?? '') : '';
        $der = base64_decode((string) preg_replace('/-----[A-Z ]+-----|\s/', '', $pem), true);
        return $pin = $der ? 'sha256//' . base64_encode(hash('sha256', $der, true)) : '';
    }

    /** Yerel CA sertifikası dosyasının SHA-256'sı (katılım aracı indirdiği CA'yı bununla doğrular); okunamazsa ''. */
    private static function caSha(): string
    {
        $ca = '/data/tls/ca.crt';  // bkz. docker/rootfs/services/tls.sh — nginx de /ankamon-ca.crt'yi bu dosyadan sunar
        return is_readable($ca) ? (string) hash_file('sha256', $ca) : '';
    }

    /** Windows için tamponlanan OpenSSH paketinin SHA-256'sı (katılım betiği indirdiği zip'i bununla doğrular); yoksa ''. */
    private static function sshZipSha(): string
    {
        // İki kopya (kullanıcı isteği 2026-12-04): /data/openssh-win = aylık zamanlanmış görevin GitHub'dan indirdiği güncel
        // kopya (worker executor/openssh_win.py), /opt/ankamon/openssh = imajdaki (Dockerfile opensshwin stage). nginx
        // /ankamon-openssh-win64.zip için AYNI sırayla zipi arar (try_files): güncel kopyanın zipi varsa ikisi de onu seçer.
        foreach (['/data/openssh-win', '/opt/ankamon/openssh'] as $dir) {
            if (!is_file("$dir/OpenSSH-Win64.zip") || !is_readable("$dir/openssh-win.json")) {
                continue;
            }
            $j = json_decode((string) file_get_contents("$dir/openssh-win.json"), true);
            $sha = is_array($j) ? (string) ($j['sha256'] ?? '') : '';
            if (preg_match('/^[0-9a-f]{64}$/i', $sha)) {
                return strtolower($sha);
            }
        }
        return '';
    }

    private static function tokenOut(array $t): array
    {
        $code = (string) $t['code'];
        $surl = self::secureBase() . '/k/' . $code;
        $url = self::base() . '/k/' . $code;
        $pin = self::tlsPin();
        $sha = hash('sha256', self::scriptBody(true, $code, (string) $t['expires_at'], $t['bind_ip'] ?? null));
        return [
            'code' => $code,
            'created_at' => strtotime((string) $t['created_at']),
            'expires_at' => strtotime((string) $t['expires_at']),
            'created_by' => $t['created_by_name'] ?? null,
            'fetches' => (int) $t['fetches'],
            'max_uses' => (int) $t['max_uses'],
            'uses' => self::uses($code),
            'requests' => Db::all('SELECT hostname, host(ip) AS ip, macs[1] AS mac, os, status, extract(epoch FROM created_at)::bigint AS at
                                     FROM device_enroll_requests WHERE code = ? ORDER BY id', [$code]),
            // Parmak izi okunamazsa (HTTPS kapalı) Linux komutu verilmez: betiğin kaynağı doğrulanamaz.
            'commands' => [
                'linux' => $pin === '' ? '' : "curl -sSk --pinnedpubkey '$pin' $surl | sh",
                'linux_wget' => $pin === '' ? '' : "wget -qO- --no-check-certificate --pinnedpubkey='$pin' $surl | sh",
                'windows' => "\$ankamonGizli='{$t['secret']}';\$s=irm $url.ps1;if((-join([Security.Cryptography.SHA256]::Create()." .
                    "ComputeHash([Text.Encoding]::UTF8.GetBytes(\$s))|%{\$_.ToString('x2')})) -eq '$sha'){iex \$s}else{'Ankamon: betik dogrulanamadi'}",
            ],
        ];
    }
}
