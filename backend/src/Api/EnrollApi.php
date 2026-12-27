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

use Ankamon\Core\AnkamonKeyLabel;
use Ankamon\Core\ApiError;
use Ankamon\Core\AssetGroupScope;
use Ankamon\Core\Audit;
use Ankamon\Core\ClientComponents;
use Ankamon\Core\ClientInstallAccount;
use Ankamon\Core\ClientUnenrollItems;
use Ankamon\Core\Auth;
use Ankamon\Core\Db;
use Ankamon\Core\EnrollFamilyProviders;
use Ankamon\Core\EnrollPlatform;
use Ankamon\Core\NeighborMacLookup;
use Ankamon\Core\Platforms;
use Ankamon\Core\Request;
use Ankamon\Core\Settings;
use Ankamon\Core\SettingsAccess;

/**
 * Yönetilemeyen cihazın Ankamon'a katılımı (kullanıcı isteği 2026-11-24; anahtarlı katılım 2026-11-30). Cihazda TEK komut
 * yazılır; komut Ankamon'dan bir betik çeker, betik OpenSSH'i kurar, Ankamon'un AÇIK anahtarını SSH kullanıcısına ekler
 * (parolaya dokunmaz), güvenlik duvarında 22/tcp'yi açar ve cihazı SSH kimliğiyle birlikte bildirir (/k/<kod>/done). Cihaz
 * yönetici onaylayana dek bekler (device_enroll_requests; onay: SshTrustApi).
 *
 * İstemci teşhisi (kullanıcı isteği 2026-12-07, teshis.htm; bkz. Core\EnrollPlatform): komutu üreten tarayıcının başlıkları
 * YALNIZ talimatı seçer (createFromLogin → client/howto); paket kararını betiğin hedefte yaptığı yoklama verir — betik
 * olguları ön denetimle gönderir, sunucu paket anahtarını (biçim/dağıtım/sürüm/mimari) ve Ankamon'daki önbellek deposunu
 * döndürür ya da kurulumu durdurur (DESTEKSIZ, BELIRSIZ).
 *
 * Aileler (kullanıcı isteği 2026-12-10): Linux katılımı çekirdektedir (config/enroll/enroll-linux.sh). Öteki ailelerin betiği,
 * komutu, paket kararı ve talimatı o aileyi sağlayan eklentinin katılım sağlayıcısındadır (Core\EnrollFamilyProviders — Windows:
 * Windows eklentisi). Sağlayıcı yoksa (eklenti yüklü değil ya da kapalı) o ailenin komutu verilmez; bilgisayar yine tanınır ve
 * giriş ekranı, metin tarayıcı sayfası, yönetici penceresi, ön denetim ve bildirim «eklenti yüklü değil veya etkin değil»
 * iletisini verir (EnrollFamilyProviders::missingMessage).
 *
 * Güvenlik: betikte gizli bilgi YOKTUR. Tek satırlık komut (Windows'ta cmd ve PowerShell'de aynı; Linux'ta POSIX sh, curl
 * yoksa wget, root değilse sudo, o da yoksa doas) betiği düz HTTP'den çeker ve SHA-256'sını komuttaki değerle karşılaştırır:
 * yolda değiştirilen betik çalışmaz. Düz HTTP bilinçli: Windows 7/2008 R2, Server 2012 R2/2016 (TLS 1.2 kapalı) ve eski curl
 * (CentOS 7, --pinnedpubkey yok) ile busybox wget (Alpine, sabitleme yok) yerel CA'ya güvenemez. Betiğin indirdiği her şey
 * betiğe gömülü özetle (CA, Windows OpenSSH paketi), pinli HTTPS'le (deb önbelleği) ya da dağıtımın paket imzasıyla
 * (rpm/apk/pacman önbelleği) doğrulanır. Ankamon'a gönderilenler (ön denetim, bildirim) yalnız komut satırında duran gizli
 * değerle HMAC'lidir. Kod süreli ve cihaz sayısı sınırlıdır (varsayılan 1), iptal edilebilir.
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

    /**
     * «Kendi istemcilerini ekleme» yetkisi (kullanıcı isteği 2026-12-20): sahibi Varlıklar ve grup sayfalarındaki «Ekle» ile
     * katılım komutu üretir; yalnız kendi komutlarını görür ve iptal eder. Cihaz kaydı düzenleyebilen (devices.manage) de üretir.
     */
    public const FEATURE = 'devices.enroll';

    private static function requireAllowed(array $user): void
    {
        if (!self::allowed($user)) {
            throw ApiError::forbidden('İstemci ekleme yetkiniz yok.');
        }
    }

    /** GET /api/enroll — önşart durumu + etkin kodlar (arayüz penceresi); yönetici olmayan yalnız kendi kodlarını görür. */
    public function status(Request $request, array $user): array
    {
        self::requireAllowed($user);
        return [
            // İstemcinin ekleneceği varlık grubu: erişimi gruplarla sınırlı kullanıcıda zorunlu (yoksa eklediğini kendisi göremezdi).
            'groups' => self::targetGroups(),
            'group_required' => AssetGroupScope::restricted($user),
            'key_ready' => SshTrustApi::publicKey() !== '',
            'can_approve' => (bool) $user['is_admin'],
            'ssh_user' => self::sshUser(),
            'base' => self::base(),
            // Komutu verilemeyen aileler (sağlayıcı eklentisi yok ya da kapalı): aile → ileti; pencere komut yerine gösterir.
            'missing' => EnrollFamilyProviders::missing() ?: new \stdClass(),
            // joined: bu kodla eklenen istemci sayısı (joined_count, göç 134); pencere artışı görünce «n istemci kaldı» der.
            'tokens' => array_map(static fn(array $t): array => self::tokenOut($t) + ['joined' => (int) $t['joined_count']], Db::all(
                "SELECT t.*, u.username AS created_by_name, g.name AS group_name FROM device_enroll_tokens t
                   LEFT JOIN users u ON u.id = t.created_by LEFT JOIN net_device_groups g ON g.id = t.group_id
                  WHERE NOT t.revoked AND NOT t.auto_client AND t.expires_at > now() AND (t.created_by = ? OR ?::boolean)
                  ORDER BY t.created_at DESC",
                [$user['id'], (bool) $user['is_admin']]
            )),
            // Bütün istemcileri eklenmiş kodlar (kullanıcı isteği 2026-12-25): yukarıdaki listede yoktur, yeniden verilmez. Açık pencere
            // ekrandaki kodun neden kalktığını (bitti mi, iptal mi edildi, süresi mi doldu) buradan anlar.
            'finished' => array_map(static fn(array $t): array => ['code' => (string) $t['code'], 'max_uses' => (int) $t['max_uses']], Db::all(
                "SELECT code, max_uses FROM device_enroll_tokens
                  WHERE finished_at > now() - interval '1 day' AND NOT auto_client AND (created_by = ? OR ?::boolean)
                  ORDER BY finished_at DESC LIMIT 100",
                [$user['id'], (bool) $user['is_admin']]
            )),
        ];
    }

    /**
     * POST /api/enroll — yeni süreli kod {minutes, max_uses, group_id?: eklenen istemcinin konacağı varlık grubu, debug?: betik her
     * adımı ve bulguyu ekrana yazar; yoksa tek ilerleme satırı (kullanıcı isteği 2026-12-25)}.
     */
    public function create(Request $request, array $user): array
    {
        self::requireAllowed($user);
        $group = (int) ($request->input('group_id') ?? 0);
        if ($group > 0 && !in_array($group, array_column(self::targetGroups(), 'id'), true)) {
            throw ApiError::forbidden('Bu varlık grubuna istemci ekleme yetkiniz yok.');
        }
        if ($group <= 0 && AssetGroupScope::restricted($user)) {
            throw ApiError::badRequest('Varlık erişiminiz gruplarla sınırlı: istemcinin ekleneceği grubu seçin (grupta en az Yönetme yetkisi gerekir).');
        }
        $minutes = max(5, min(self::MAX_MINUTES, (int) ($request->input('minutes') ?? 60)));
        $uses = max(1, min(200, (int) ($request->input('max_uses') ?? 1)));
        // Varlıklar ▸ Ekle komutu (kullanıcı isteği 2026-12-12): komutu oturum açmış yönetici üretir; betikle gelen istemci ikinci
        // bir onay beklemeden doğrudan eklenir. Komut başka bilgisayarda çalışacağından IP'ye bağlanmaz (bind_ip yok); kod
        // süreli, cihaz sayısı sınırlı ve iptal edilebilir kalır.
        return self::newToken($request, $user, $minutes, $uses, true, null, $group > 0 ? $group : null, false,
            filter_var($request->input('debug') ?? false, FILTER_VALIDATE_BOOL));
    }

    /**
     * Oturumsuz «İstemci ekle» kullanıcı adını da sorsun mu (kullanıcı isteği 2026-12-25): ankamon dışında istemci ekleme yetkisi
     * olan (yönetici, devices.enroll ya da devices.manage — bkz. allowed) en az bir etkin hesap varsa evet; yoksa yalnız
     * ankamon parolası sorulur.
     */
    private static function loginAsksUsername(): bool
    {
        foreach (Db::all('SELECT id, username, is_admin, to_json(features) AS features FROM users WHERE is_active AND username <> ?',
            [Auth::ADMIN_USERNAME]) as $u) {
            $u['features'] = json_decode((string) $u['features'], true) ?: [];
            if (self::allowed($u)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Oturumsuz «İstemci ekle» komutunu üretecek hesap ve istemcinin ekleneceği varlık grubu — giriş ekranı, metin tarayıcı formu
     * ve /ekle betiği hep buradan geçer. Parola ve hız sınırı AuthApi::checkPassword'dedir; yetki parola doğrulandıktan SONRA
     * bakılır (yetkisizlik iletisi hesabın varlığını ele vermesin). Kullanıcı adı boşsa ve sorulması gerekiyorsa 400 +
     * need_username: yetki verilmeden önce açılmış pencere alanı o an gösterir.
     * Varlık erişimi gruplarla sınırlı kullanıcı: Yönetme düzeyinde tek grubu varsa o, birden çoksa 400 + groups (pencere sorar).
     * @return array{0: array<string,mixed>, 1: int|null} [kullanıcı, varlık grubu]
     */
    private static function loginOwner(Request $request, string $username, string $password, int $group): array
    {
        $username = strtolower(trim($username));   // oturum açmayla aynı (AuthApi::login): «Ali» yazan da girer
        $asks = self::loginAsksUsername();
        if ($username === '' && $asks) {
            throw new ApiError(400, 'Kullanıcı adınızı ve parolanızı yazın.', ['need_username' => true]);
        }
        $row = AuthApi::checkPassword($request, $username !== '' ? $username : Auth::ADMIN_USERNAME, $password, 403,
            $username !== '' ? 'Kullanıcı adı ya da parola hatalı.' : null);
        $owner = Db::one('SELECT id, username, is_admin, is_active, asset_scope, to_json(features) AS features FROM users WHERE id = ?',
            [(int) $row['id']]);
        if ($owner === null) {
            throw ApiError::forbidden('İstemci ekleme yetkiniz yok.');
        }
        $owner['features'] = json_decode((string) $owner['features'], true) ?: [];
        self::requireAllowed($owner);
        if (!AssetGroupScope::restricted($owner)) {
            return [$owner, null];
        }
        $groups = array_map(static fn(array $g) => ['id' => (int) $g['id'], 'name' => (string) $g['name']], Db::all(
            "SELECT g.id, CASE WHEN p.id IS NULL THEN g.name ELSE p.name || ' ▸ ' || g.name END AS name
               FROM net_device_groups g
               JOIN user_asset_group_grants x ON x.group_id = g.id AND x.user_id = ? AND x.level >= ?
               LEFT JOIN net_device_groups p ON p.id = g.parent_id ORDER BY 2", [(int) $owner['id'], AssetGroupScope::MANAGE]));
        if (!$groups) {
            throw ApiError::forbidden('Varlık erişiminiz gruplarla sınırlı ve hiçbir grupta Yönetme yetkiniz yok; istemci ekleyemezsiniz.');
        }
        if ($group <= 0 && count($groups) === 1) {
            $group = $groups[0]['id'];
        }
        if (!in_array($group, array_column($groups, 'id'), true)) {
            throw new ApiError(400, 'İstemcinin ekleneceği varlık grubunu seçin.', ['groups' => $groups]);
        }
        return [$owner, $group];
    }

    /** GET /api/enroll/login (herkese açık) — giriş ekranı ▸ «İstemci ekle» penceresi kullanıcı adını da sorsun mu. */
    public function loginForm(Request $request, ?array $user): array
    {
        return ['ask_username' => self::loginAsksUsername()];
    }

    /**
     * POST /api/enroll/login {username?, password, group_id?, debug?: betik ayrıntılı çıktı verir (bkz. create; kullanıcı isteği
     * 2026-12-26)} (herkese açık — giriş ekranı ▸ "İstemci ekle", kullanıcı isteği 2026-12-01): oturum açmadan, 60 dakikalık ve
     * tek cihazlık komut. İstemci ekleme yetkisi ankamon dışında birine de verilmişse kullanıcı adı ve parola birlikte,
     * verilmemişse yalnız sistem sahibinin (ankamon) parolası sorulur (kullanıcı isteği 2026-12-25; bkz. loginOwner). Hatalı
     * parola giriş denemesi sayılır.
     */
    public function createFromLogin(Request $request, ?array $user): array
    {
        [$owner, $group] = self::loginOwner($request, (string) $request->input('username', ''), (string) $request->input('password', ''),
            (int) ($request->input('group_id') ?? 0));
        // Giriş ekranı komutu: sahibi parolasıyla ürettiği için cihaz bildirince otomatik onaylanır (auto_approve). Ömür 60 dk
        // (kullanıcı isteği 2026-12-01): teknisyen komutu üretip hedef makineye gidip çalıştırana dek — yavaş ağda kurulum da
        // sürer — 15 dk yetmiyor, son bildirim adımı "süresi doldu" (410) ile düşüyordu. Tek kullanımlık olduğundan güvenli.
        // IP bağlama (göç 077): komutu üreten tarayıcının adresi token'a yazılır (bind_ip). Komut panodan çalınıp başka bir
        // makinede çalıştırılırsa done() otomatik onay vermez (pending kalır). Böylece RAT/keylogger ile çalınan komut
        // saldırganın makinesini sessizce güvenilir istemci yapamaz; betik de kendi adresini denetler (yamalanmadan çalışmaz).
        $out = self::newToken($request, $owner, 60, 1, true, $request->ip() ?: null, $group, false,
            filter_var($request->input('debug') ?? false, FILTER_VALIDATE_BOOL));
        // Canlı izleme (kullanıcı isteği 2026-12-07, göç 088): yalnız bu tarayıcıya verilen izleme değeri; sunucuda özeti durur.
        $watch = bin2hex(random_bytes(16));
        Db::exec('UPDATE device_enroll_tokens SET watch_hash = ? WHERE code = ?', [hash('sha256', $watch), $out['code']]);
        // Talimat sınıfı (teshis.htm): komutu üreten tarayıcı eklenecek bilgisayarın kendisidir (bind_ip). Başlık yalnız hangi
        // talimatın gösterileceğini seçer; aile bilinmiyorsa pencere Windows ve Linux talimatlarının ikisini de gösterir.
        $client = EnrollPlatform::fromHeaders($_SERVER);
        return ['ssh_user' => self::sshUser(), 'code' => $out['code'], 'expires_at' => $out['expires_at'], 'commands' => $out['commands'],
            'client' => $client, 'howto' => EnrollPlatform::howto($client), 'watch' => $watch, 'debug' => $out['debug']];
    }

    /**
     * POST /api/enroll/login/watch {code, watch} (herkese açık — giriş ekranında oturum yok): giriş ekranı ▸ İstemci ekle penceresi
     * katılımın durumunu sorar (kullanıcı isteği 2026-12-07). Yalnız createFromLogin'in o tarayıcıya verdiği izleme değeriyle
     * yanıt verir (göç 088; yanlış değer = 404, komut metnindeki gizli değer işe yaramaz). Durumlar:
     *   waiting     — komut henüz çalıştırılmadı
     *   fetched     — komut çalıştırıldı (betik indirildi), bilgisayar henüz tanınmadı
     *   checked     — bilgisayar tanındı (ön denetim, yer ayrıldı), kurulum sürüyor
     *   unsupported — bilgisayar desteklenmiyor (ön denetim kararı; kurulum yapılmadı)
     *   pending     — bilgisayar bildirildi ama otomatik onaylanmadı (komut başka bilgisayarda çalıştı: bind_ip) — yönetici onaylar
     *   rejected    — yönetici reddetti
     *   approved    — bilgisayar eklendi: komut burada iptal edilir (revoked) ve ön denetim yer ayırması silinir (tek bilgisayarlık
     *                 komut başka yerde yeniden kullanılamasın, «DOLDU» sayacı kaymasın); yanıt cihazın adını, IP'sini, MAC'ini taşır
     *   expired     — komutun süresi doldu ya da iptal edildi, bilgisayar eklenmedi
     */
    public function loginWatch(Request $request, ?array $user): array
    {
        $code = strtolower(trim((string) $request->input('code', '')));
        $watch = (string) $request->input('watch', '');
        $t = $code === '' || $watch === '' ? null : Db::one(
            'SELECT code, watch_hash, revoked, expires_at > now() AS live, created_at, fetches FROM device_enroll_tokens WHERE code = ?', [$code]);
        if ($t === null || (string) $t['watch_hash'] === '' || !hash_equals((string) $t['watch_hash'], hash('sha256', $watch))) {
            throw ApiError::notFound('Bu katılım komutu bulunamadı.');
        }
        $yes = static fn($v): bool => in_array($v, [true, 't', 1, '1'], true);
        $r = Db::one(
            "SELECT status, device_id, hostname FROM device_enroll_requests WHERE code = ?
              ORDER BY (status = 'approved') DESC, id DESC LIMIT 1", [$code]);
        if ($r !== null && $r['status'] === 'approved' && $r['device_id'] !== null) {
            $d = Db::one(
                "SELECT COALESCE(NULLIF(label, ''), hostname, host(ip)) AS name, hostname, host(ip) AS ip, mac::text AS mac,
                        wifi_mac::text AS wifi_mac FROM devices WHERE id = ?", [(int) $r['device_id']]) ?? [];
            if (!$yes($t['revoked'])) {
                Db::exec('UPDATE device_enroll_tokens SET revoked = true WHERE code = ?', [$code]);
                Db::exec('DELETE FROM device_enroll_checks WHERE code = ?', [$code]);
                Audit::log(null, $request, 'device.enroll.revoke', $code, ['neden' => 'katılım başarılı', 'device_id' => (int) $r['device_id']]);
            }
            return ['state' => 'approved', 'device' => [
                'name' => (string) ($d['name'] ?? $r['hostname'] ?? ''), 'hostname' => (string) ($d['hostname'] ?? $r['hostname'] ?? ''),
                'ip' => (string) ($d['ip'] ?? ''), 'mac' => (string) ($d['mac'] ?? ''), 'wifi_mac' => (string) ($d['wifi_mac'] ?? '')]];
        }
        if ($r !== null && in_array($r['status'], ['pending', 'rejected'], true)) {
            return ['state' => $r['status'], 'hostname' => (string) $r['hostname']];
        }
        $u = Db::one(
            "SELECT target, detail->>'sistem' AS sistem, detail->>'neden' AS neden FROM audit_log
              WHERE action = 'device.enroll.unsupported' AND detail->>'code' = ? AND time >= ? ORDER BY id DESC LIMIT 1",
            [$code, $t['created_at']]);
        if ($u !== null) {
            // reason: kurulumun neden yapılmadığı, pencerede gösterilecekse (ör. Windows eklentisi yüklü değil ya da kapalı).
            return ['state' => 'unsupported', 'system' => (string) ($u['sistem'] ?? ''), 'hostname' => strtok((string) $u['target'], ' ') ?: '',
                'reason' => (string) ($u['neden'] ?? '')];
        }
        $c = Db::one('SELECT hostname FROM device_enroll_checks WHERE code = ? ORDER BY id DESC LIMIT 1', [$code]);
        if ($c !== null) {
            return ['state' => 'checked', 'hostname' => (string) $c['hostname']];
        }
        if (!$yes($t['live']) || $yes($t['revoked'])) {
            return ['state' => 'expired'];
        }
        // Komut istemcide çalışır çalışmaz betiği çeker (script() sayacı): ön denetimden de önce sezilir.
        return ['state' => (int) $t['fetches'] > 0 ? 'fetched' : 'waiting'];
    }

    /**
     * GET/POST /api/enroll/text (herkese açık): JavaScript çalıştıramayan METİN TARAYICI (lynx, w3m, links…) için giriş
     * geri çekimi (kullanıcı isteği 2026-12-02). qooxdoo arayüzü yüklenemediğinden boot/index.html'in <noscript> bağlantısı
     * buradaki forma gelir; yanıt düz HTML'dir. Tek işlev: "İstemci ekle" komutu üretmek (başka hiçbir giriş/özellik sunulmaz).
     * Kullanıcı adı, parola, yetki ve hız sınırı createFromLogin ile AYNI yoldan (loginOwner) denetlenir; üretilen komut üreten
     * bilgisayarın IP'sine bağlanır (bind_ip). Yanıt düz HTTP'de kalır (bkz. nginx: metin tarayıcılar HTTPS'e yönlendirilmez —
     * yerel CA'ya güvenemezler).
     */
    public function textEnroll(Request $request, ?array $user): never
    {
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: no-store');
        $pw = is_string($_POST['password'] ?? null) ? (string) $_POST['password'] : '';
        $name = is_string($_POST['username'] ?? null) ? trim((string) $_POST['username']) : '';
        $form = (string) ($request->query('bicim') ?? '');
        if ($form === 'tarayici') {
            self::textBrowserNotice();
        }
        if ($form === 'betik') {
            self::textBootstrap();
        }
        if ($form === 'komut') {
            self::textCommand($request, $name, $pw);
        }
        header('Content-Type: text/html; charset=utf-8');
        if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST' && $pw !== '') {
            try {
                [$owner, $group] = self::loginOwner($request, $name, $pw, (int) ($_POST['group_id'] ?? 0));
            } catch (ApiError $e) {
                // Grup seçimi (birden çok grupta Yönetme yetkisi): form seçenekle yeniden gelir, parola yeniden yazılır.
                self::textPage(403, 'Komut üretilemedi', self::textForm($e->getMessage(), $name, (array) ($e->extra['groups'] ?? [])));
            }
            $out = self::newToken($request, $owner, 60, 1, true, $request->ip() ?: null, $group);
            $esc = static fn(string $s): string => htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
            // Metin tarayıcı (Lynx, w3m…) işletim sistemi bildirmez: talimat sınıfı çoğu kez "bilinmiyor" → iki talimat.
            $how = EnrollPlatform::howto(EnrollPlatform::fromHeaders($_SERVER));
            $list = static fn(array $lines): string => '<ol>' . implode('', array_map(static fn($l) => '<li>' . $esc((string) $l) . '</li>', $lines)) . '</ol>';
            $body = '<p>Komut üretildi. <b>Eklemek istediğiniz bilgisayarda</b> çalıştırın. Komut 60 dakika ve tek bilgisayar için geçerlidir.</p>';
            foreach ($how['show'] as $fam) {
                $cmd = (string) ($out['commands'][$fam] ?? '');
                $title = '<h3>' . $esc((string) (Platforms::catalog()['families'][$fam]['label'] ?? $fam)) . '</h3>';
                if ($cmd !== '') {
                    $body .= $title . $list($how[$fam] ?? []) . '<pre>' . $esc($cmd) . '</pre>';
                } elseif (isset($how['missing'][$fam])) {
                    // Sağlayıcı eklentisi yok ya da kapalı (ör. Windows): komut yerine ileti (kullanıcı isteği 2026-12-10).
                    $body .= $title . '<p><b>' . $esc((string) $how['missing'][$fam]) . '</b></p>';
                }
            }
            $body .= '<p>Komut çalıştıktan sonra bu bilgisayar kısa süre içinde Ankamon\'a eklenir.</p>'
                . '<p><a href="/api/enroll/text">Yeni bir komut üret</a></p>';
            self::textPage(200, "İstemci kurulum komutu", $body);
        }
        self::textPage(200, 'Bilgisayar ekle', self::textForm(''));
    }

    /**
     * Metin tarayıcıyla ana sayfa (kullanıcı isteği 2026-12-11; nginx /ekle-tarayici): ekrana YALNIZ ekleme komutu basılır.
     * Lynx'e 204 ve durum satırında komut döner: lynx belge açamayınca satırı yazıp KABUĞA ÇIKAR (gerçek lynx ile sınandı).
     * w3m/links/elinks bir sunucu yanıtıyla kapatılamaz: düz metin + çıkış tuşu.
     */
    private static function textBrowserNotice(): never
    {
        $cmd = 'curl -s ' . self::base() . '/ekle | sh';
        // Durum satırı bir HTTP başlığıdır: yalnız ASCII.
        if (preg_match('/lynx/i', (string) ($_SERVER['HTTP_USER_AGENT'] ?? '')) && preg_match('#^[\x20-\x7e]+$#', $cmd)) {
            header("HTTP/1.1 204 BU BILGISAYARI EKLEMEK ICIN KOMUTU CALISTIRIN:  $cmd");
            exit;
        }
        header('Content-Type: text/plain; charset=utf-8');
        echo "Bu bilgisayarı eklemek için komutu çalıştırın:\n\n  $cmd\n\n(Tarayıcıdan çıkmak için q)\n";
        exit;
    }

    /**
     * GET /ekle: metin tarayıcının gösterdiği komutun çektiği küçük betik. Parolasız komut ÜRETMEZ (otomatik onaylı komut
     * ağdaki herkese verilmiş olurdu): giriş ekranı neyi soruyorsa (yalnız ankamon parolası ya da kullanıcı adı + parola —
     * loginAsksUsername) terminalde onu sorar, giriş ekranıyla aynı komutu alıp çalıştırır.
     */
    private static function textBootstrap(): never
    {
        header('Content-Type: text/plain; charset=utf-8');
        $url = str_replace("'", '', self::base()) . '/api/enroll/text?bicim=komut';
        $asks = self::loginAsksUsername();
        $script = <<<'SH'
#!/bin/sh
# Ankamon: bu bilgisayarı ekleme (parola sorulur, süreli ve tek kullanımlık komut alınıp çalıştırılır).
ankamon_ekle() {
  u='__ANKAMON_URL__'
  if ! ( : </dev/tty ) 2>/dev/null; then echo 'Ankamon: parola sorulamıyor; komutu bir terminalde çalıştırın.' >&2; return 1; fi
  k=
  if [ '__ANKAMON_AD__' = 1 ]; then
    printf 'Bu bilgisayarı eklemek için Ankamon kullanıcı adınızı yazın: ' >/dev/tty
    IFS= read -r k </dev/tty
    printf 'Parolanız: ' >/dev/tty
  else
    printf 'Bu bilgisayarı eklemek için ankamon kullanıcısının parolasını yazın: ' >/dev/tty
  fi
  trap 'stty echo </dev/tty 2>/dev/null; exit 130' INT TERM
  stty -echo </dev/tty 2>/dev/null
  IFS= read -r p </dev/tty
  stty echo </dev/tty 2>/dev/null
  trap - INT TERM
  echo >/dev/tty
  if command -v curl >/dev/null 2>&1; then
    c=$(printf '%s' "$p" | curl -sS --max-time 60 --data-urlencode "username=$k" --data-urlencode password@- "$u")
  else
    e=$(printf '%s' "$p" | sed 's/%/%25/g; s/&/%26/g; s/+/%2B/g; s/=/%3D/g; s/ /%20/g')
    k=$(printf '%s' "$k" | sed 's/%/%25/g; s/&/%26/g; s/+/%2B/g; s/=/%3D/g; s/ /%20/g')
    c=$(wget -qO- -T 60 --post-data "username=$k&password=$e" "$u")
  fi
  p=; e=
  [ -n "$c" ] || { echo "Ankamon'a ulaşılamadı." >&2; return 1; }
  eval "$c"
}
ankamon_ekle
SH;
        echo str_replace(['__ANKAMON_URL__', '__ANKAMON_AD__'], [$url, $asks ? '1' : '0'], $script) . "\n";
        exit;
    }

    /**
     * POST /api/enroll/text?bicim=komut (form: username?, password) — /ekle betiğinin komutu aldığı uç. Yanıt hep kabuk kodu (200;
     * busybox wget hata gövdesini okuyamaz): başarıda giriş ekranındakiyle aynı Linux komutu, aksi halde iletiyi yazdırır.
     */
    private static function textCommand(Request $request, string $name, string $pw): never
    {
        header('Content-Type: text/plain; charset=utf-8');
        $fail = static function (string $why): never {
            echo "echo '" . str_replace("'", "'\\''", "Ankamon: $why") . "' >&2; false\n";
            exit;
        };
        if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST' || $pw === '') {
            $fail('parola boş.');
        }
        try {
            [$owner, $group] = self::loginOwner($request, $name, $pw, 0);
            $out = self::newToken($request, $owner, 60, 1, true, $request->ip() ?: null, $group);
        } catch (ApiError $e) {
            // Terminalde grup listesi sorulmaz: birden çok grupta yetkisi olan kullanıcı komutu giriş ekranından alır.
            $fail(isset($e->extra['groups'])
                ? 'birden çok varlık grubunda yetkiniz var; komutu Ankamon giriş ekranındaki İstemci ekle düğmesinden, grubu seçerek alın.'
                : $e->getMessage());
        }
        echo $out['commands']['linux'] . "\n";
        exit;
    }

    /**
     * Metin tarayıcı geri çekimi: giriş formu (hata varsa üstte). Yalnız "İstemci ekle" sunulur. Kullanıcı adı, giriş ekranındaki
     * kuralla sorulur (loginAsksUsername).
     * @param list<array{id: int, name: string}> $groups istemcinin ekleneceği grup seçilecekse seçenekler
     */
    private static function textForm(string $error, string $name = '', array $groups = []): string
    {
        $esc = static fn(string $s): string => htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
        $asks = self::loginAsksUsername();
        return ($error === '' ? '' : '<p><b>' . $esc($error) . '</b></p>')
            . '<form method="post" action="/api/enroll/text">'
            . ($asks
                ? '<p>Bu bilgisayarı Ankamon\'a eklemek için istemci ekleme yetkisi olan bir Ankamon kullanıcısının adını ve parolasını girin:</p>'
                    . '<p>Kullanıcı adı: <input type="text" name="username" value="' . $esc($name) . '"' . ($name === '' ? ' autofocus' : '') . '></p>'
                : '<p>Bu bilgisayarı Ankamon\'a eklemek için ankamon kullanıcısının parolasını girin:</p>')
            . '<p>Parola: <input type="password" name="password"' . (!$asks || $name !== '' ? ' autofocus' : '')
            . '> <b id="caps" hidden>Caps Lock açık!</b></p>'
            . ($groups ? '<p>Varlık grubu: <select name="group_id">' . implode('', array_map(
                static fn(array $g): string => '<option value="' . (int) $g['id'] . '">' . $esc((string) $g['name']) . '</option>', $groups))
                . '</select></p>' : '')
            . '<p><button type="submit">İstemci kurulum komutu üret</button></p>'
            . '</form>'
            // Arayüzün dışındaki sayfa: ui.CapsLockNotice buraya ulaşmaz (kullanıcı isteği 2026-12-20). Metin tarayıcı yok sayar.
            . '<script>["keydown","keyup","pointerdown"].forEach(function(t){addEventListener(t,function(e){'
            . 'if(e.getModifierState)document.getElementById("caps").hidden=!e.getModifierState("CapsLock")},true)})</script>';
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

    /**
     * Otomatik istemci ekleme (kullanıcı isteği 2026-12-21; worker executor/auto_client_enroll.py, bin/auto-client-enroll-token.php):
     * onaylı ama yönetilemeyen cihazda çalıştırılacak tek kullanımlık, otomatik onaylı, cihazın adresine bağlı (bind_ip) komut.
     * Komutu sistem sahibi (ankamon) adına Ankamon'un kendisi üretir ve cihaz yönetici hesabıyla o bilgisayarda çalıştırır;
     * betik ve bildirim (done) elle katılımla aynıdır. Kod «Ankamon istemcisi ekle» penceresinde listelenmez (auto_client, göç 123).
     * @param string $serverHost cihazın Ankamon'a ulaştığı adres (betiği bu adresten çeker)
     * @param bool $takeover başka bir Ankamon'un istemcisi devralınabilir (yalnız birinin elle başlattığı «İstemci kur»)
     * @return array{code: string, commands: array<string,string>, secret: string} secret: SSH etkinlik kaydında gizlensin diye
     */
    public static function autoClientToken(string $deviceIp, string $serverHost, bool $takeover = false): array
    {
        if (!filter_var($deviceIp, FILTER_VALIDATE_IP) || !filter_var($serverHost, FILTER_VALIDATE_IP)) {
            throw new \InvalidArgumentException('Geçersiz adres.');
        }
        $owner = Db::one('SELECT id, username, is_admin, is_active FROM users WHERE username = ?', [Auth::ADMIN_USERNAME]);
        if ($owner === null || !$owner['is_active']) {
            throw new \RuntimeException('Sistem sahibinin hesabı bulunamadı.');
        }
        $_SERVER['HTTP_HOST'] = str_contains($serverHost, ':') ? "[$serverHost]" : $serverHost;   // base(): betiğin adresi
        $out = self::newToken(new Request(), $owner, 30, 1, true, $deviceIp, null, true, false, $takeover);
        return ['code' => $out['code'], 'commands' => $out['commands'],
            'secret' => (string) Db::value('SELECT secret FROM device_enroll_tokens WHERE code = ?', [$out['code']])];
    }

    private static function newToken(Request $request, array $user, int $minutes, int $uses, bool $autoApprove = false, ?string $bindIp = null,
        ?int $groupId = null, bool $autoClient = false, bool $debug = false, bool $takeover = true): array
    {
        // Ankamon'un kendi çalıştırdığı kurulumun çıktısını insan izlemez, görev kaydına düşer: hep ayrıntılı.
        $debug = $debug || $autoClient;
        if (SshTrustApi::publicKey() === '') {
            throw ApiError::badRequest("Ankamon'un giriş anahtarı henüz üretilmedi; birkaç saniye sonra yeniden deneyin.");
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
        // Ayrıcalıklı kipte (godmode) üretilen "Ekle" komutu: betikle gelip eklenen cihaz "gizli yönetilen" olur —
        // yönetilebilirliği ayrıcalıklı olmayan kullanıcılardan gizlenir (bkz. Core\PrivilegedMode, SshTrustApi::approveRequest).
        // createFromLogin/textEnroll herkese açıktır (oturum yok) → hiçbir zaman ayrıcalıklı değil → hidden = false.
        $hidden = Auth::privileged($user);
        Db::exec(
            "INSERT INTO device_enroll_tokens (code, created_by, expires_at, max_uses, secret, auto_approve, bind_ip, hidden, group_id, auto_client, debug, takeover)
             VALUES (?, ?, now() + make_interval(mins => ?), ?, ?, ?, ?::inet, ?, ?, ?, ?, ?)",
            [$code, $user['id'], $minutes, $uses, bin2hex(random_bytes(16)), $autoApprove, $bindIp, $hidden, $groupId, $autoClient, $debug, $takeover]
        );
        Audit::log($user, $request, 'device.enroll.token', $code,
            ['minutes' => $minutes, 'max_uses' => $uses, 'auto_approve' => $autoApprove, 'bind_ip' => $bindIp]
            + ($groupId !== null ? ['group_id' => $groupId] : []) + ($autoClient ? ['otomatik_istemci' => true] : [])
            + ($debug && !$autoClient ? ['debug' => true] : []));
        return self::tokenOut(Db::one(
            'SELECT t.*, ? AS created_by_name, g.name AS group_name FROM device_enroll_tokens t
               LEFT JOIN net_device_groups g ON g.id = t.group_id WHERE t.code = ?', [$user['username'], $code]
        ));
    }

    /**
     * POST /api/enroll/account {device_ids?, asset_ids?} — istemci kurulumu öncesi: seçilenlerden hangi Windows'lar yönetici hesabı ister,
     * Ayarlar ▸ Cihaz erişimi'nde uygun hesap var mı ve bu kullanıcı hesabı oraya kaydedebilir mi (Core\ClientInstallAccount;
     * kullanıcı isteği 2026-12-24).
     */
    public function account(Request $request, array $user): array
    {
        $ids = static fn(string $key): array => array_values(array_unique(array_map('intval', (array) $request->input($key, []))));
        return ClientInstallAccount::need($ids('device_ids'), $ids('asset_ids'))
            + ['can_save' => SettingsAccess::can($user, 'settings.accounts.manage')];
    }

    /** PUT /api/enroll/account {account, password} — hesabı Ayarlar ▸ Cihaz erişimi listesinin başına ekler (kullanıcı isteği 2026-12-24). */
    public function saveAccount(Request $request, array $user): array
    {
        $given = ClientInstallAccount::params($request);
        if (!$given) {
            throw ApiError::badRequest('Windows hesabının parolasını girin.');
        }
        ClientInstallAccount::store($given['account'], $given['new']);
        Audit::log($user, $request, 'settings.update', 'admin_accounts: + windows/ssh ' . $given['account']);
        return ['ok' => true];
    }

    /** POST /api/enroll/revoke {code} — kodu süresinden önce geçersiz kılar (yönetici olmayan yalnız kendi kodunu). */
    public function revoke(Request $request, array $user): array
    {
        self::requireAllowed($user);
        $code = (string) $request->input('code');
        if (!Db::value('SELECT 1 FROM device_enroll_tokens WHERE code = ? AND (created_by = ? OR ?::boolean)',
            [$code, $user['id'], (bool) $user['is_admin']])) {
            throw ApiError::notFound('Bu katılım komutu bulunamadı.');
        }
        Db::exec('UPDATE device_enroll_tokens SET revoked = true WHERE code = ?', [$code]);
        Audit::log($user, $request, 'device.enroll.revoke', $code);
        return ['ok' => true];
    }

    /** «Seçili cihazlar» sekmesinin bir çağrıda kabul ettiği en çok hedef. */
    private const MAX_TARGETS = 200;

    /**
     * POST /api/enroll/targets {asset_ids} — «Ankamon istemcisi ekle» ▸ Seçili cihazlar (kullanıcı isteği 2026-12-24): Varlıklar'da
     * işaretlenip eklenen varlıkları istemci eklemeye HAZIRLAR; ekleme işinin kendisi «İstemci kur» hazır komutudur (client_install —
     * worker executor/client_lifecycle.py; Windows'unki Windows eklentisinde): pencere onu parametreyle çalıştırır, kendi kodu yok.
     * Varlığı hedef olarak seçmek açık onaydır: güveni burada onaylanır. Varlık başına:
     *  - işletim sistemi desteklenmiyorsa (macOS, bilinmeyen; Windows'ta eklenti yok/kapalı) hiçbir şey değişmez, nedeni döner;
     *  - zaten anahtarla yönetiliyorsa dokunulmaz (client: true; giriş şu an tutmuyorsa false — kurulum işi sınar, gerekirse yeniden kurar);
     *  - bekleyen katılım isteği varsa (ağ taraması kimliğini kaydetmiş) SshTrustApi::approveRequest — Cihaz güveni'ndeki onayla
     *    aynı tek kaynak;
     *  - yoksa cihaz kaydı açılır (yoksa) ve güven parolayla onaylanır (auth = password; kimlik ilk bağlantıda sabitlenir — worker
     *    client_install / tasks/ssh_trust_upkeep). Parola yalnız bu onaylı cihaza gider (Cihaz erişimi ▸ yönetici hesapları).
     * Erişimi gruplarla sınırlı kullanıcıda varlık Yönetme düzeyinde kapsamda olmalı. Bir varlığın hatası ötekileri durdurmaz.
     */
    public function targets(Request $request, array $user): array
    {
        self::requireAllowed($user);
        // Yalnız ARP'de görünen, IP ile ulaşılamayan varlığa uzaktan istemci kurulamaz (kullanıcı isteği 2026-12-25).
        NetworkApi::refuseVisibleOnly($request->input('asset_ids'), $request->input('device_ids'));
        // Güveni onaylayıp kurulum işini başlatan uçtur: kurulum komutu (client_install) devices.enroll
        // ister; yalnız devices.manage'i olan kullanıcı burada güven onaylayıp sonra işi başlatamazdı (onay yarım kalırdı).
        if (!Auth::can($user, self::FEATURE)) {
            throw ApiError::forbidden('İstemci kurma yetkiniz yok (Kendi istemcilerini ekleme).');
        }
        $clean = static fn(string $key): array => array_values(array_unique(array_filter(
            array_map('intval', (array) $request->input($key, [])), static fn(int $v): bool => $v > 0)));
        // Ağ ▸ Varlıklar satırı varlıktır (asset_ids); grup sayfasındaki cihaz kaydı olan satır cihazdır (device_ids).
        $items = array_merge(array_map(static fn(int $id): array => [$id, 0], $clean('asset_ids')),
            array_map(static fn(int $id): array => [0, $id], $clean('device_ids')));
        if (!$items) {
            throw ApiError::badRequest('Hedef varlık seçilmedi.');
        }
        if (count($items) > self::MAX_TARGETS) {
            throw ApiError::badRequest('Bir seferde en çok ' . self::MAX_TARGETS . ' varlık eklenebilir.');
        }
        $out = [];
        foreach ($items as [$assetId, $deviceId]) {
            try {
                $out[] = self::prepareTarget($request, $user, $assetId, $deviceId);
            } catch (ApiError $e) {
                $out[] = ['asset_id' => $assetId ?: null, 'device_id' => $deviceId ?: null, 'ok' => false, 'reason' => $e->getMessage()];
            } catch (\PDOException $e) {
                // Veritabanının reddi (ör. göç 131 işlevinin kapsam iletisi): satırda okunur ileti, ayrıntı sunucu günlüğünde.
                error_log('enroll/targets: ' . $e->getMessage());
                $text = preg_match('/ERROR:\s+(.+?)(?:\n|$)/u', $e->getMessage(), $m) ? $m[1] : 'Veritabanı hatası; ayrıntı sunucu günlüğünde.';
                $out[] = ['asset_id' => $assetId ?: null, 'device_id' => $deviceId ?: null, 'ok' => false, 'reason' => $text];
            }
        }
        // Worker uyandırılmaz: kimlik sabitleme ve süzgeç dosyaları kurulum işinin başında yapılır (executor/client_linux). Otomatik
        // istemci yapma görevi de bu cihazları hemen almaz (auto_enroll_at aşağıda/işlevde yazılır): pencerenin işiyle çakışmasın.
        return ['targets' => $out];
    }

    /**
     * Tek hedef: $assetId (net_devices) ya da $deviceId (devices) verilir; öteki MAC'ten bulunur.
     * @return array<string,mixed> {asset_id, device_id, ok, reason?, family?, client?, ssh?, name, ip}
     */
    private static function prepareTarget(Request $request, array $user, int $assetId, int $deviceId): array
    {
        $assetSql = "SELECT d.id, lower(d.mac::text) AS mac, host(d.ip) AS ip, d.label, d.hostname, d.os_guess,
                            EXISTS (SELECT 1 FROM net_services s WHERE s.device_id = d.id AND s.proto = 'tcp' AND s.port = 22) AS port22
                       FROM net_devices d";
        if ($deviceId) {
            AssetGroupScope::requireDevice($deviceId, AssetGroupScope::MANAGE);
            $dev = Db::one("SELECT id, lower(mac::text) AS mac, lower(wifi_mac::text) AS wifi_mac, host(ip) AS ip,
                                   COALESCE(NULLIF(label, ''), hostname) AS label, hostname FROM devices WHERE id = ?", [$deviceId])
                ?? throw ApiError::notFound('Cihaz bulunamadı.');
            $a = Db::one("$assetSql WHERE d.mac IN (?::macaddr, ?::macaddr) ORDER BY d.last_seen_at DESC NULLS LAST LIMIT 1",
                [$dev['mac'], $dev['wifi_mac'] ?? $dev['mac']])
                ?? ['id' => null, 'mac' => $dev['mac'], 'ip' => $dev['ip'], 'label' => $dev['label'], 'hostname' => $dev['hostname'],
                    'os_guess' => null, 'port22' => false];
            $a['ip'] = $dev['ip'] ?: $a['ip'];
        } else {
            AssetGroupScope::requireNetDevice($assetId, AssetGroupScope::MANAGE);
            $a = Db::one("$assetSql WHERE d.id = ?", [$assetId]) ?? throw ApiError::notFound('Varlık bulunamadı.');
            $deviceId = $a['mac'] ? (int) (Db::value('SELECT id FROM devices WHERE mac = ?::macaddr OR wifi_mac = ?::macaddr
                                                      ORDER BY (mac = ?::macaddr) IS TRUE DESC, id LIMIT 1', [$a['mac'], $a['mac'], $a['mac']]) ?? 0) : 0;
        }
        $name = (string) ($a['label'] ?: ($a['hostname'] ?: ($a['ip'] ?: $a['mac'])));
        $base = ['asset_id' => $a['id'] ?? null, 'name' => $name, 'ip' => $a['ip']];
        $req = $a['mac'] ? Db::one("SELECT q.id, q.os, q.family FROM device_enroll_requests q
                                     WHERE " . SshTrustApi::shownRequestSql('q') . " AND q.macs && ARRAY[?::text]
                                     ORDER BY q.id DESC LIMIT 1", [$a['mac']]) : null;
        // İşletim sistemi: cihaz kaydınınki (elle seçilen, bildirilen, taranan), yoksa katılım isteğinin, yoksa taramanın tahmini.
        $family = $deviceId ? Db::value('SELECT device_os_family(?)', [$deviceId]) : null;
        if (!$family && $req) {
            $family = Db::value('SELECT device_os_family_of(?)', [(string) $req['os']]) ?: ($req['family'] ?: null);
        }
        $family = $family ?: Db::value('SELECT device_os_family_of(?)', [(string) $a['os_guess']]);
        $trust = $deviceId ? Db::one("SELECT auth, key_error, cardinality(host_keys) > 0 AS pinned FROM device_ssh_trust WHERE device_id = ?",
            [$deviceId]) : null;
        $ssh = (bool) $a['port22'] || $req !== null || ($trust && $trust['pinned'])
            || ($deviceId && Db::value('SELECT ssh_ok FROM devices WHERE id = ?', [$deviceId]));
        $base += ['family' => $family, 'ssh' => $ssh];
        // Desteklenen: Linux ve sağlayıcısı (eklentisi) etkin aileler. Ailesi bilinmeyen ama yönetim servisi (SSH) açık cihaz
        // Linux gibi denenir (worker client_lifecycle'ın varsayılanı); servisi de kapalıysa nasıl kurulacağı bilinemez.
        if ($family === 'windows' && EnrollFamilyProviders::get('windows') === null) {
            return $base + ['ok' => false, 'reason' => EnrollFamilyProviders::missingMessage('windows')
                ?? "Windows bilgisayarları ekleyen eklenti yüklü değil ya da etkin değil."];
        }
        if ($family !== null && $family !== 'linux' && $family !== 'windows') {
            $label = (string) (Platforms::catalog()['families'][$family]['label'] ?? $family);
            return $base + ['ok' => false, 'reason' => "Bu cihazın işletim sistemi ($label) için istemci ekleme şu an desteklenmiyor."];
        }
        // Yönetim servisi olmayan Windows'a (ve ailesi bilinmeyen cihaza: Windows olup olmadığına iş bakar) yönetici hesabıyla
        // kurulur; güveni kurulum betiği cihazı bildirince onaylanır. Burada önceden onaylanmaz (kullanıcı isteği 2026-12-24):
        // kurulum olmazsa cihaz «yönetilen» görünürdü; tanınmayan cihaz yazıcıysa yoklanan 9100 kapısı kâğıt basardı (göç 132).
        if (!$ssh && $family !== 'linux' && $deviceId && $a['ip'] && !$trust && !AssetGroupScope::restricted($user)
            && EnrollFamilyProviders::get('windows') !== null) {
            ClientUnenrollItems::readmit($deviceId, (string) $user['username']);
            return $base + ['ok' => true, 'device_id' => $deviceId, 'client' => false];
        }
        if ($family === null && !$ssh) {
            return $base + ['ok' => false, 'reason' => 'Cihazın işletim sistemi tanınmadı ve uzaktan yönetim servisi (SSH) kapalı: ' .
                'uzaktan kurulamaz. «Yükleme betiği» sekmesindeki komutu o bilgisayarda çalıştırın.'];
        }
        if ($trust && $trust['auth'] === 'key' && !preg_match('/^(Anahtar reddediliyor|Başka bir Ankamon yönetiyor)/u', (string) $trust['key_error'])) {
            // Kayıt anahtarlı ama giriş şu an tutmuyorsa «zaten istemci» denmez: güvene dokunulmadan iş başlatılır, girişi o sınar.
            $refused = (bool) Db::value('SELECT ' . ClientInstallAccount::REFUSED_SQL . ' FROM devices b WHERE b.id = ?', [$deviceId]);
            return $base + ['ok' => true, 'device_id' => $deviceId, 'client' => !$refused];
        }
        $by = (string) $user['username'];
        if (AssetGroupScope::restricted($user)) {
            // Erişimi gruplarla sınırlı kullanıcı: RLS yeni cihaz kaydını ve Yönetme düzeyindeki satırın güncellenmesini kısıtlı role
            // yazdırmaz. Göç 131 işlevi kapsamı (varlık net_m / cihaz dev_m) denetleyip hedefi tek adımda hazırlar; bekleyen isteğin
            // kimliğini de alır. approveRequest kullanılmaz (aynı RLS engeli).
            $deviceId = (int) Db::value('SELECT ankamon_scoped_enroll_target(?, ?, ?, ?)',
                [$deviceId ? null : $a['id'], $deviceId ?: null, $req ? (int) $req['id'] : null, $by]);
            Audit::log($user, $request, 'device.ssh.approve', $name, ['device_id' => $deviceId, 'via' => 'enroll.targets', 'scoped' => true]);
            Db::exec('UPDATE netscan_state SET version = version + 1 WHERE id = 1');
            return $base + ['ok' => true, 'device_id' => $deviceId, 'client' => false];
        }
        if ($req) {
            $deviceId = SshTrustApi::approveRequest($request, $user, (int) $req['id'], $by);
            self::holdAutoEnroll($deviceId);
            return $base + ['ok' => true, 'device_id' => $deviceId, 'client' => false];
        }
        if (!$a['ip']) {
            return $base + ['ok' => false, 'reason' => 'Bu varlığın IP adresi bilinmiyor; önce ağda görülmeli.'];
        }
        $pdo = Db::pdo();
        $pdo->beginTransaction();
        try {
            if (!$deviceId) {
                $deviceId = (int) Db::value('INSERT INTO devices (label, hostname, mac, ip, source) VALUES (?, ?, ?::macaddr, ?::inet, ?) RETURNING id',
                    [$name, $a['hostname'] ?: null, $a['mac'] ?: null, $a['ip'], 'manual']);
            }
            // Anahtarı reddeden (imajı yenilenmiş ya da başka bir Ankamon'a geçmiş) cihaz parolaya döner: kurulum işi onu ilk kurulum gibi yeniden kurar. Anahtar
            // durumu korunup yalnız hata silinseydi iş «zaten güncel» deyip hiçbir şey yapmadan başarı bildirirdi.
            Db::exec(
                "INSERT INTO device_ssh_trust (device_id, auth, approved_by, approved_at, first_approved_at, hostkey_renew_due)
                 VALUES (?, 'password', ?, now(), now(), true)
                 ON CONFLICT (device_id) DO UPDATE SET
                   auth = CASE WHEN device_ssh_trust.auth = 'key'
                                    AND COALESCE(device_ssh_trust.key_error, '') NOT LIKE 'Anahtar reddediliyor%'
                                    AND COALESCE(device_ssh_trust.key_error, '') NOT LIKE 'Başka bir Ankamon yönetiyor%' THEN 'key'
                               ELSE 'password' END,
                   key_tried_at = NULL, key_error = '', scanned_at = NULL,
                   approved_by = EXCLUDED.approved_by, approved_at = now(),
                   hostkey_renew_due = device_ssh_trust.hostkey_renew_due OR device_ssh_trust.first_approved_at IS NULL,
                   first_approved_at = COALESCE(device_ssh_trust.first_approved_at, now())",
                [$deviceId, $by]
            );
            // Hedef olarak seçmek açık yeniden eklemedir: «İstemciyi kaldır» engeli kalkar (göç 096).
            ClientUnenrollItems::readmit($deviceId, $by);
            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }
        self::holdAutoEnroll($deviceId);
        Audit::log($user, $request, 'device.ssh.approve', $name, ['device_id' => $deviceId, 'auth' => 'password', 'via' => 'enroll.targets']);
        Db::exec('UPDATE netscan_state SET version = version + 1 WHERE id = 1');
        return $base + ['ok' => true, 'device_id' => $deviceId, 'client' => false];
    }

    /**
     * Otomatik istemci yapma görevi (worker tasks/auto_client_enroll) bu cihazı hemen almasın: pencere kurulum işini birazdan
     * kendisi başlatır; ikisi aynı cihazda aynı anda ekleme betiği çalıştırmasın. Görev, son denemeden 30 dakika sonrasını bekler.
     */
    private static function holdAutoEnroll(int $deviceId): void
    {
        Db::exec('UPDATE device_ssh_trust SET auto_enroll_at = now() WHERE device_id = ?', [$deviceId]);
    }

    /**
     * GET /api/enroll/script?c=<kod>[&os=<aile>] (herkese açık — /k/<kod>; nginx /k/<kod>.ps1 → os=windows): katılım betiği,
     * düz metin. Linux dışı ailenin betiği sağlayıcısından (Windows eklentisi); sağlayıcı yoksa yalnız ileti döner — komut
     * betiğin özetini denetlediğinden çalıştırılmaz, komut zaten eklenti etkinken üretilmiş eski bir komuttur.
     */
    public function script(Request $request, ?array $user): never
    {
        $family = (string) ($request->query('os') ?? '');
        $family = $family === '' || $family === 'linux' ? 'linux' : $family;
        header('Content-Type: text/plain; charset=utf-8');
        $code = strtolower((string) $request->query('c'));
        $token = self::valid($code);
        if ($token === null) {
            echo $family === 'linux'
                ? "echo 'Ankamon: katılım kodu geçersiz ya da süresi dolmuş. Ankamon arayüzünden yeni komut alın.' >&2; exit 1\n"
                // Linux dışı ailenin komutu özeti tutmayan metni çalıştırmaz; «Ankamon:» ile başlıyorsa yalnız yazdırır.
                : "Ankamon: katılım kodu geçersiz ya da süresi dolmuş. Ankamon arayüzünden yeni komut alın.\n";
            exit;
        }
        [, $denied] = self::creator($token);
        if ($denied !== null) {
            Audit::log(null, $request, 'device.enroll.denied', $code, ['neden' => $denied, 'adim' => 'betik']);
            // Komut yalnız özeti tutan betiği çalıştırır: bu metin hiçbir ailede çalışmaz, en çok ekrana yazılır.
            echo $family === 'linux' ? "echo 'Ankamon: $denied' >&2; exit 1\n" : "Ankamon: $denied\n";
            exit;
        }
        if ($family !== 'linux' && EnrollFamilyProviders::get($family) === null) {
            // Komut eklenti etkinken üretilmiş, eklenti sonradan kapatılmış/kaldırılmış: yalnız ileti (sağlayıcının komutu
            // «Ankamon:» ile başlayan doğrulanmamış metni yalnız yazdırır); giriş ekranının izlemesi de görsün (loginWatch).
            $why = EnrollFamilyProviders::missingMessage($family) ?? 'Bu işletim sistemi için Ankamon\'a katılım desteklenmiyor.';
            $label = (string) (Platforms::catalog()['families'][$family]['label'] ?? '');
            Audit::log(null, $request, 'device.enroll.unsupported', $request->ip(),
                ['code' => $code, 'karar' => 'DESTEKSIZ', 'sistem' => $label, 'neden' => $why]);
            echo "Ankamon: $why\n";
            exit;
        }
        Db::exec('UPDATE device_enroll_tokens SET fetches = fetches + 1, last_fetch_at = now(), last_fetch_ip = ? WHERE code = ?',
            [$request->ip(), $code]);
        Audit::log(null, $request, 'device.enroll.fetch', $code, ['os' => $family]);
        echo self::scriptBody($family, $token);
        exit;
    }

    /**
     * Katılım betiği: aynı kod ve adres için hep aynı metin (komut, betiğin SHA-256'sını taşır — bkz. tokenOut). Linux şablonu
     * çekirdekte, öteki ailelerinki sağlayıcısında (çağıran sağlayıcının varlığını denetler); aileye özgü yer tutucuları
     * (Windows: OpenSSH paket tablosu, Wake-on-LAN betiği) sağlayıcı verir.
     * @param array<string,mixed> $t kod satırı: code, expires_at, bind_ip, debug — betiği veren ve komutu üreten yer AYNI değerleri
     *   vermeli, yoksa komuttaki özet tutmaz ve betik çalışmaz
     */
    private static function scriptBody(string $family, array $t): string
    {
        $code = (string) $t['code'];
        $expires = (string) $t['expires_at'];
        $bindIp = $t['bind_ip'] ?? null;
        $linux = $family === 'linux';
        $provider = $linux ? null : EnrollFamilyProviders::get($family);
        $tpl = (string) @file_get_contents($linux ? dirname(__DIR__, 2) . '/config/enroll/enroll-linux.sh' : (string) ($provider['template'] ?? ''));
        $extra = $provider !== null ? (array) ($provider['placeholders'])(self::base()) : [];
        // Çekirdeğin yer tutucuları sağlayıcınınkileri ezer (adres, anahtar, CA gibi güvenlik değerlerini eklenti değiştiremez).
        // Katılım bileşeninin sürümü ve tarihi (kullanıcı isteği 2026-12-21; Core\ClientComponents): betik cihaza sürüm izi yazar.
        return strtr(str_replace("\r\n", "\n", $tpl), array_merge($extra, ClientComponents::enrollPlaceholders($family), [
            // Düz HTTP (/k/ HTTPS'e yönlenmez): betik komuttaki SHA-256 ile, ön denetim/bildirim gizli değerle (HMAC) korunur.
            '__ANKAMON_URL__' => self::base() . '/k/' . $code,
            '__ANKAMON_PIN__' => self::tlsPin(),
            '__ANKAMON_SSH_USER__' => self::sshUser(),
            '__ANKAMON_PUBKEY__' => SshTrustApi::publicKey(),
            '__ANKAMON_EXPIRES__' => $expires,
            // Katılım aracı Ankamon'un yerel CA'sını cihazın güven deposuna da kurar: böylece o cihazdaki tarayıcılar
            // Ankamon arayüzüne "güvenilmez sertifika" uyarısı olmadan girer. İndirilen sertifika betiğe gömülü SHA-256 ile
            // doğrulanır (betiğin kendisi SHA denetimli komutla geldiği için — 2026-12-07'den beri Linux'ta da — bu parmak
            // izi güvenilir bir köktür; taşıt HTTP olsa bile sahte CA kurulamaz).
            '__ANKAMON_CA_URL__' => self::base() . '/ankamon-ca.crt',
            '__ANKAMON_CA_SHA256__' => self::caSha(),
            // IP bağlama (göç 077; yalnız giriş ekranı komutunda dolu): komutu üreten bilgisayarın adresi. Betik önce
            // kendi adresini denetler (başka makinede çalışmaz); asıl güvence sunucudadır (done() otomatik onayı aynı
            // adrese bağlar). Boşsa (yönetici komutu) denetim yapılmaz. Değer SHA denetimli betiğe gömülü geldiği için
            // saldırgan adresi değiştiremez — çalınan betiği yamalamadan farklı bir makinede otomatik onaylatamaz.
            '__ANKAMON_BIND_IP__' => (string) ($bindIp ?? ''),
            // Debug kodu (kullanıcı isteği 2026-12-25, göç 136): 1 → betik her adımı ve bulguyu yazar; 0 → tek ilerleme satırı.
            '__ANKAMON_DEBUG__' => in_array($t['debug'] ?? false, [true, 't', 1, '1'], true) ? '1' : '0',
            // rpm/apk/pacman paket önbelleği (kullanıcı isteği 2026-12-07; yalnız Linux betiği): düz HTTP — depoyu cihaz
            // dağıtımın imzasıyla doğrular (bkz. worker executor/linux_pkg_cache_multi.py). Asıl adres ön denetimden (DEPO).
            '__ANKAMON_PKG_URL__' => $linux ? self::base() . '/ankamon-pkg' : '',
            // Linux paket önbelleği (kullanıcı isteği 2026-12-04; yalnız Linux betiği): worker'ın aylık güncellediği düz apt
            // depoları (/data/apt-cache → nginx /ankamon-apt/<ID>/<sürüm adı>/<mimari>/). Betik OpenSSH'i (ve WoL için
            // ethtool'u) önce buradan kurar — internete ulaşamayan bilgisayar da katılabilir; depo yoksa internete düşer.
            // Pinli HTTPS: Packages (içindeki SHA-256'larla her .deb) betikle aynı güvenilir kanaldan gelir.
            '__ANKAMON_APT_URL__' => $linux ? self::secureBase() . '/ankamon-apt' : '',
        ]));
    }

    /**
     * POST /api/enroll/done?c=<kod> (herkese açık — betiğin sonu): cihaz kendini bildirir. Form alanları: hostname, os, family,
     * macs ("ad=mac=w|e" virgüllü), hostkeys (SSH açık kimlikleri, satır satır), sig (Windows). Cihaz kaydı açılmaz ve var olan
     * kayda dokunulmaz: yönetici onaylar. Aynı imajdan kopya kimlik 409 + "KIMLIK-YENILE" (betik yeniler). Yanıt düz metin.
     * yanit=satir (Linux betiği, 2026-12-07): yanıt hep HTTP 200, ilk satır "KOD <durum>" — busybox wget (Alpine) hata
     * yanıtının gövdesini veremez, GNU wget'in --content-on-error'ı da onda yok; böylece her indirici iletiyi okur.
     */
    public function done(Request $request, ?array $user): never
    {
        header('Content-Type: text/plain; charset=utf-8');
        self::$statusLine = ($_POST['yanit'] ?? '') === 'satir';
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
            // İmza gelen değerin kendisiyle denetlenir: eski OpenSSH (CentOS/RHEL 7) açıklaması boş anahtarın satır sonuna boşluk
            // koyar; yalnız kırpılmış değere bakılınca bu cihazlar hiç eklenemiyordu (2026-12-25). Kırpılmış hâli de geçerlidir.
            $imza = static fn(string $keys): string => hash_hmac('sha256', implode("\n", [$post('hostname'), $post('os'), $post('macs'), $keys]), (string) $token['secret']);
            $sig = strtolower($post('sig'));
            if (!hash_equals($imza($post('hostkeys')), $sig) && !hash_equals($imza(trim($post('hostkeys'))), $sig)) {
                self::plain(403, 'Bildirim doğrulanamadı; Ankamon arayüzünden yeni komut alın.');
            }
        }
        // Betiğin içeriği de üretenin yetkisine bağlıdır: indirildikten sonra yetki alındıysa cihaz eklenmez (bkz. creator).
        [$creator, $denied] = self::creator($token);
        if ($denied !== null) {
            Audit::log(null, $request, 'device.enroll.denied', $code, ['neden' => $denied, 'adim' => 'bildirim']);
            self::plain(403, $denied);
        }
        // Ailenin sağlayıcısı (Windows: Windows eklentisi) bu arada kaldırıldı ya da kapatıldıysa cihaz eklenmez (kullanıcı
        // isteği 2026-12-10: «eklenti yüklü değil veya etkin değil; Windows cihazını ekleyemezsiniz»).
        if ($family !== null && $family !== 'linux' && EnrollFamilyProviders::get($family) === null
            && ($missing = EnrollFamilyProviders::missingMessage($family)) !== null) {
            self::plain(403, $missing);
        }
        $hostname = substr((string) preg_replace('/[^A-Za-z0-9._-]/', '', $post('hostname')), 0, 63);
        $os = mb_substr(trim($post('os')), 0, 120);
        if (!$all) {
            self::plain(400, "Cihazın MAC adresi okunamadı; Ankamon'da cihazı elle ekleyin (Varlıklar ▸ Cihaz ekle).");
        }
        $keys = SshTrustApi::parseHostKeys($post('hostkeys'));
        if (!$keys) {
            self::plain(400, 'Cihaz yönetim kimliği okunamadı; yönetim servisinin kurulduğunu denetleyin.');
        }
        $keySet = SshTrustApi::pgArray($keys);
        // Katılımdan önce cihazda zaten var olan bileşenler (kullanıcı isteği 2026-12-13): istemci kaldırılırken dokunulmaz.
        $pre = array_values(array_unique(array_intersect(
            preg_split('/[\s,]+/', strtolower($post('onceden')), -1, PREG_SPLIT_NO_EMPTY) ?: [], ClientUnenrollItems::PREEXISTING)));
        $preSet = '{' . implode(',', $pre) . '}';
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
                      wifi_macs = ?::text[], preexisting = ?::text[], updated_at = now() WHERE id = ?', [...$vals, '{' . implode(',', $wireless) . '}', $preSet, $mine['id']]);
            $reqId = (int) $mine['id'];
        } else {
            $reqId = (int) Db::value("INSERT INTO device_enroll_requests (source, hostname, os, family, macs, ip, host_keys, wifi_macs, code, key_ok, preexisting)
                      VALUES ('enroll', ?, ?, ?, ?::text[] || ?::text[], ?::inet, ?::text[], ?::text[], ?, true, ?::text[]) RETURNING id",
                [...$vals, '{' . implode(',', $wireless) . '}', $code, $preSet]);
        }
        // Betiğin bu bilgisayarda bulduğu sorunlar (kullanıcı isteği 2026-12-11: yönetilebilirliği ne bozmuş?): yalnız bilgi,
        // katılım kaydında (audit) görünür. İmzaya girmez; karar vermekte kullanılmaz.
        $findings = array_values(array_filter(array_map(
            static fn(string $l): string => mb_substr(trim((string) preg_replace('/[\x00-\x1f\x7f]/', ' ', mb_scrub($l))), 0, 300),
            array_slice(explode("\n", mb_substr($post('bulgular'), 0, 4000)), 0, 30))));
        Audit::log(null, $request, 'device.enroll.request', $hostname . ' ' . $all[0], ['code' => $code, 'os' => $os]
            + ($post('yeniden') === '1' ? ['yeniden_ekleme' => true] : []) + ($findings ? ['bulgular' => $findings] : []));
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
        // Kayıtlı bir cihazın MAC'iyle gelen istek, üreten o cihazı değiştiremiyorsa yönetici onayını bekler (mayTakeOver).
        $auto = in_array($token['auto_approve'], [true, 't', 1, '1'], true) && $ipMatches;
        if ($auto && !self::mayTakeOver($creator, $macSet)) {
            $auto = false;
            Audit::log(null, $request, 'device.enroll.takeover', $hostname . ' ' . $all[0], ['code' => $code, 'ureten' => $creator['username'] ?? '']);
        }
        if ($auto) {
            try {
                $deviceId = SshTrustApi::approveRequest($request, null, $reqId, (string) $creator['username']);
                self::plain(200, "Cihaz Ankamon'a eklendi ve artık yönetilebilir." . self::takenFrom($code, $macSet) . "\n" . self::recordSummary($hostname, $deviceId, $wired, $wireless));
            } catch (\Throwable $e) {
                // Onay başarısız: istek bekliyor olarak kalsın, yönetici Varlıklar'dan onaylasın. Neden kayda geçer — sessizce
                // yutulunca «yeni istemci onay bekliyor»un nedeni anlaşılamıyordu (kullanıcı bildirimi 2026-12-25).
                error_log("Ankamon: otomatik istemci onayı başarısız (istek $reqId): " . $e->getMessage());
                Audit::log(null, $request, 'device.enroll.approve_failed', $hostname . ' ' . $all[0],
                    ['code' => $code, 'istek' => $reqId, 'neden' => $e instanceof ApiError ? $e->getMessage() : 'Sunucu hatası (ayrıntı sunucu kaydında)']);
            }
        }
        if ($bindIp !== '' && !$ipMatches) {
            self::plain(200, "Cihaz Ankamon'a bildirildi; ancak bu komut başka bir bilgisayarda üretildiğinden güvenlik gereği "
                . "otomatik onay verilmedi. Doğruysa yönetici Varlıklar listesinden onaylayabilir.\n" . self::recordSummary($hostname, null, $wired, $wireless));
        }
        self::plain(200, "Cihaz Ankamon'a bildirildi. Kısa süre içinde yönetilebilir olmazsa yönetici Varlıklar listesinden onaylayabilir.\n"
            . self::recordSummary($hostname, null, $wired, $wireless));
    }

    /** Sonuç cümlesinin eki: bilgisayar başka bir Ankamon'dan devralındıysa adı (kullanıcı kararı 2026-12-27; sorulmaz, söylenir). */
    private static function takenFrom(string $code, string $macSet): string
    {
        $names = AnkamonKeyLabel::names((string) Db::value(
            "SELECT facts->>'baska' FROM device_enroll_checks WHERE code = ? AND macs && ?::text[] ORDER BY id DESC LIMIT 1", [$code, $macSet]));
        return $names ? ' Yönetimi ' . implode(', ', $names) . ' yerine artık bu Ankamon\'da.' : '';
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
     *   BASKA-ANKAMON → bilgisayarı başka bir Ankamon yönetiyor ve bu komut devralamaz (takeover = false).
     *   MAC-YOK       → ağ kartı okunamadı (Ankamon bilgisayarı tanıyamaz; bildirim zaten kabul edilmezdi).
     *   DESTEKSIZ     → bu sistem desteklenmiyor (Windows 7 / Server 2008 R2 öncesi); kurulum yapılmaz.
     *   BELIRSIZ      → teşhis kesin değil (paket biçimi ile araç çelişiyor, os-release yok, mimari okunamadı); kurulum yapılmaz.
     * İstemci teşhisi (kullanıcı isteği 2026-12-07, teshis.htm): betik yoklama olgularını "facts" alanında gönderir (anahtar=değer
     * satırları; Core\EnrollPlatform). OK yanıtında sonraki satırlar betiğe kurulum yolunu söyler (eski betikler yalnız ilk
     * satırı okur): "PAKET <anahtar>" (biçim/dağıtım/sürüm/mimari ya da -), "DEPO <adres>" (Ankamon'daki önbellek deposu ya
     * da - : yoksa internet / Windows Update), "SISTEM <tanım>" (ekranda gösterilir). DESTEKSIZ/BELIRSIZ'de de SISTEM satırı
     * son satırdır. Olgular ve anahtar yer ayırma satırına yazılır (göç 084).
     * Düz HTTP isteği komut satırındaki gizli değerle imzalıdır: "check\n<bilgisayar adı>\n<macs>[\n<facts>]".
     */
    private static function precheck(Request $request): never
    {
        $code = strtolower((string) $request->query('c'));
        $post = static fn(string $k): string => is_string($_POST[$k] ?? null) ? $_POST[$k] : '';
        $t = preg_match('/^[a-z0-9]{6}$/', $code) ? Db::one(
            "SELECT code, max_uses, secret, revoked, created_by, group_id, takeover, expires_at > now() AS live, expires_at > now() - make_interval(mins => ?) AS in_grace,
                    to_char(expires_at, 'DD.MM.YYYY HH24:MI') AS until FROM device_enroll_tokens WHERE code = ?",
            [self::PRECHECK_GRACE_MIN, $code]
        ) : null;
        $yes = static fn($v): bool => in_array($v, [true, 't', 1, '1'], true);
        $again = "Lütfen EKLEMEK İSTEDİĞİNİZ bilgisayarda Ankamon giriş ekranından (İstemci ekle) yeni bir komut alıp çalıştırın.";
        if ($t === null || $yes($t['revoked'])) {
            self::plain(200, "GECERSIZ\nBu katılım komutu geçersiz ya da iptal edilmiş; kurulum yapılmadı.\n$again");
        }
        [, $denied] = self::creator($t);
        if ($denied !== null) {
            Audit::log(null, $request, 'device.enroll.denied', $code, ['neden' => $denied, 'adim' => 'ön denetim']);
            self::plain(200, "GECERSIZ\n$denied\nKurulum yapılmadı.");
        }
        $family = (string) ($_POST['family'] ?? '');
        // Düz HTTP'de ve Linux dışı ailenin betiğinde (Windows: her zaman imzalı) gizli değerle imza zorunlu.
        if (($_SERVER['HTTPS'] ?? '') === '' || ($family !== '' && $family !== 'linux')) {
            $signed = ['check', $post('hostname'), $post('macs')];
            if (isset($_POST['facts'])) {
                $signed[] = $post('facts');
            }
            $want = hash_hmac('sha256', implode("\n", $signed), (string) $t['secret']);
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
        // Aile: katılımı tanınan Linux dışı aile (sağlayıcısı var ya da eklentisi eksik — ör. windows) ya da Linux. Yoklama
        // olguları her durumda çekirdekte okunur (işletim sistemi tespiti çekirdekte kalır — kullanıcı isteği 2026-12-10).
        $family = in_array($family, EnrollFamilyProviders::known(), true) ? $family : 'linux';
        $facts = isset($_POST['facts']) ? EnrollPlatform::parseFacts($post('facts')) : [];
        $facts['family'] = $family;
        // Ailenin katılım sağlayıcısı yok (Windows eklentisi yüklü değil ya da kapalı): bilgisayar tanınır, hiçbir şey kurulmaz,
        // betik iletiyi gösterir (DESTEKSIZ — eski ve yeni betiklerin tanıdığı karar). Giriş ekranı penceresi de aynı iletiyi
        // gösterir (loginWatch reason).
        if ($family !== 'linux' && EnrollFamilyProviders::get($family) === null) {
            $why = EnrollFamilyProviders::missingMessage($family) ?? 'Bu işletim sistemi için Ankamon\'a katılım desteklenmiyor.';
            $system = EnrollPlatform::systemLabel($facts);
            Audit::log(null, $request, 'device.enroll.unsupported', $hostname . ' ' . $all[0],
                ['code' => $code, 'karar' => 'DESTEKSIZ', 'sistem' => $system, 'neden' => $why, 'olgular' => $facts]);
            self::plain(200, "DESTEKSIZ\n$why\nBu bilgisayarda hiçbir değişiklik yapılmadı.\nSISTEM $system");
        }
        // Başka bir Ankamon'un istemcisi, bu Ankamon'un kendiliğinden ya da zamanlanmış çalıştırdığı kurulumla devralınmaz: iki
        // Ankamon istemciyi birbirinden geri alıp dururdu (kullanıcı kararı 2026-12-27; göç 138). Nedeni cihaz güvenine yazılır.
        $previous = AnkamonKeyLabel::names((string) ($facts['baska'] ?? ''));
        if ($previous && !$yes($t['takeover'])) {
            $who = implode(', ', $previous);
            Audit::log(null, $request, 'device.enroll.other_ankamon', $hostname . ' ' . $all[0], ['code' => $code, 'yoneten' => $who]);
            Db::exec("UPDATE device_ssh_trust t SET key_error = ?, key_tried_at = now() FROM devices b
                       WHERE b.id = t.device_id AND (b.mac::text = ANY(?::text[]) OR b.wifi_mac::text = ANY(?::text[]))",
                ["Başka bir Ankamon yönetiyor: $who. Devralmak için «İstemci kur» hazır komutunu elle çalıştırın.", $macSet, $macSet]);
            self::plain(200, "BASKA-ANKAMON\nBu bilgisayarı başka bir Ankamon yönetiyor ($who); otomatik kurulum onu devralmaz.\n"
                . "Bu bilgisayarda hiçbir değişiklik yapılmadı. Devralmak için «İstemci kur» hazır komutunu elle çalıştırın.");
        }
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
        // Paket kararı (yoklama olgularından; olgusuz eski betikte karar yok, betik kendi yolunu izler).
        $plan = isset($_POST['facts']) ? EnrollPlatform::decide($facts) : null;
        if ($plan !== null && $plan['status'] !== 'OK') {
            Audit::log(null, $request, 'device.enroll.unsupported', $hostname . ' ' . $all[0],
                ['code' => $code, 'karar' => $plan['status'], 'sistem' => $plan['system'], 'olgular' => $facts]);
            self::plain(200, $plan['status'] . "\n" . implode("\n", $plan['lines']) . "\nSISTEM " . $plan['system']);
        }
        $key = $plan['key'] ?? null;
        $factsJson = json_encode($facts, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '{}';
        if (!$reserved) {
            Db::exec('INSERT INTO device_enroll_checks (code, macs, hostname, ip, facts, pkg_key) VALUES (?, ?::text[], ?, ?::inet, ?::jsonb, ?)',
                [$code, $macSet, $hostname, $request->ip() ?: null, $factsJson, $key]);
            Audit::log(null, $request, 'device.enroll.check', $hostname . ' ' . $all[0],
                ['code' => $code] + ($plan !== null ? ['sistem' => $plan['system'], 'paket' => $key] : []));
        } elseif ($plan !== null) {
            Db::exec('UPDATE device_enroll_checks SET facts = ?::jsonb, pkg_key = ? WHERE code = ? AND macs && ?::text[]',
                [$factsJson, $key, $code, $macSet]);
        }
        if ($plan === null) {
            self::plain(200, 'OK');
        }
        self::plain(200, "OK\nPAKET " . ($key ?? '-') . "\nDEPO " . (self::pkgRepo($key, $family) ?? '-') . "\nSISTEM " . $plan['system']);
    }

    /**
     * Paket anahtarının Ankamon'daki önbellek deposu (yoksa null → betik internetteki depolara / Windows Update'e gider):
     * deb → pinli HTTPS /ankamon-apt/<ID>/<kod adı>/<mimari> (worker linux_pkg_cache), rpm/apk/pacman → düz HTTP
     * /ankamon-pkg/<anahtar>/ (linux_pkg_cache_multi); Linux dışı ailede ailenin sağlayıcısı söyler (Windows eklentisi:
     * win/<mimari> → o mimarinin OpenSSH paketi).
     */
    private static function pkgRepo(?string $key, string $family = 'linux'): ?string
    {
        $p = explode('/', (string) $key);
        if ($key === null || !preg_match('#^[a-z0-9][a-z0-9._+-]*(/[a-z0-9][a-z0-9._+-]*)*$#', $key)) {
            return null;
        }
        if ($family !== 'linux') {
            $provider = EnrollFamilyProviders::get($family);
            $url = $provider !== null ? ($provider['repo'])($key, self::base()) : null;
            return is_string($url) && $url !== '' ? $url : null;
        }
        if ($p[0] === 'deb' && count($p) === 4) {
            return is_file("/data/apt-cache/{$p[1]}/{$p[2]}/{$p[3]}/Packages") && self::tlsPin() !== ''
                ? self::secureBase() . "/ankamon-apt/{$p[1]}/{$p[2]}/{$p[3]}" : null;
        }
        if (in_array($p[0], ['rpm', 'apk', 'pacman'], true) && count($p) === 4) {
            return is_file("/data/pkg-cache/$key/ankamon-pkg.json") ? self::base() . "/ankamon-pkg/$key/" : null;
        }
        return null;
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
            "SELECT t.code, t.expires_at, t.max_uses, t.secret, t.auto_approve, t.created_by, t.bind_ip, t.group_id, t.debug FROM device_enroll_tokens t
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

    /** done(): yanıt "KOD <durum>" satırıyla, hep HTTP 200 (yanit=satir). */
    private static bool $statusLine = false;

    private static function plain(int $status, string $text): never
    {
        if (self::$statusLine) {
            http_response_code(200);
            echo "KOD $status\n" . $text . "\n";
            exit;
        }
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

    /** Kullanıcı katılım komutu üretebilir mi: «Kendi istemcilerini ekleme» ya da cihaz kayıtlarını yönetme yetkisi. */
    public static function allowed(array $user): bool
    {
        return Auth::can($user, self::FEATURE) || Auth::can($user, 'devices.manage');
    }

    /**
     * Komutu üreten kullanıcının yetkisi HÂLÂ geçerli mi (kullanıcı isteği 2026-12-20: betiğin bağlantısı da içeriği de üretenin
     * yetkisini doğrular). Betik indirilirken, ön denetimde ve cihaz bildirilirken her seferinde yeniden sorulur: hesap silinmiş
     * ya da kapatılmış, ekleme yetkisi alınmış ya da (erişimi gruplarla sınırlı kullanıcıda) hedef grupta Yönetme düzeyi
     * kalmamışsa komut çalışmaz.
     * @param array<string,mixed> $token created_by, group_id taşıyan kod satırı
     * @return array{0: array<string,mixed>|null, 1: string|null} [üreten kullanıcı, engel iletisi]
     */
    private static function creator(array $token): array
    {
        $u = empty($token['created_by']) ? null : Db::one(
            'SELECT id, username, is_admin, is_active, asset_scope, to_json(features) AS features FROM users WHERE id = ?', [(int) $token['created_by']]);
        if ($u === null || !$u['is_active']) {
            return [null, 'Bu komutu üreten Ankamon hesabı artık kullanılmıyor; yeni komut alın.'];
        }
        $u['features'] = json_decode((string) $u['features'], true) ?: [];
        if (!self::allowed($u)) {
            return [$u, 'Bu komutu üreten kullanıcının istemci ekleme yetkisi kaldırılmış; yeni komut alın.'];
        }
        if (AssetGroupScope::restricted($u) && !Db::value(
            'SELECT 1 FROM user_asset_group_grants WHERE user_id = ? AND group_id = ? AND level >= ?',
            [(int) $u['id'], (int) ($token['group_id'] ?? 0), AssetGroupScope::MANAGE])) {
            return [$u, 'Bu komutu üreten kullanıcının istemcinin ekleneceği varlık grubunda yetkisi kalmamış; yeni komut alın.'];
        }
        return [$u, null];
    }

    /**
     * Bildirilen MAC'ler zaten kayıtlı bir cihaza aitse üreten kullanıcı onu değiştirebilmeli. MAC'i betik bildirir: yalnız kendi
     * istemcilerini ekleyebilen kullanıcı başka bir cihazın MAC'ini yazıp o kaydı (adresi, kimliği, geçmişi) üstüne alamasın —
     * böyle istek yöneticinin onayını bekler.
     * @param array<string,mixed>|null $creator
     */
    private static function mayTakeOver(?array $creator, string $macSet): bool
    {
        if ($creator === null || $creator['is_admin']) {
            return $creator !== null;
        }
        $ids = array_column(Db::all(
            // Varlığın kendiliğinden açılmış kaydı (asset_only, göç 132) yönetilen bir cihaz değildir: üstüne alınması serbest.
            "SELECT id FROM devices WHERE NOT asset_only AND (COALESCE(mac::text, '') = ANY(?::text[]) OR COALESCE(wifi_mac::text, '') = ANY(?::text[]))",
            [$macSet, $macSet]), 'id');
        if (!$ids) {
            return true;
        }
        if (!Auth::can($creator, 'devices.manage')) {
            return false;
        }
        return !AssetGroupScope::restricted($creator) || (int) Db::value(
            'SELECT count(DISTINCT b.id) FROM devices b JOIN net_devices n ON n.mac IN (b.mac, b.wifi_mac)
               JOIN net_device_group_members m ON m.device_id = n.id
               JOIN user_asset_group_grants g ON g.group_id = m.group_id AND g.user_id = ? AND g.level >= ?
              WHERE b.id = ANY(?::int[])',
            [(int) $creator['id'], AssetGroupScope::MODIFY, '{' . implode(',', array_map('intval', $ids)) . '}']) === count($ids);
    }

    /**
     * İstemcinin konabileceği varlık grupları: kısıtsız kullanıcıda hepsi, gruplarla sınırlıda en az Yönetme düzeyi olanlar.
     * @return list<array{id:int, name:string}>
     */
    private static function targetGroups(): array
    {
        return array_values(array_map(static fn(array $g) => ['id' => (int) $g['id'], 'name' => (string) $g['name']], array_filter(
            Db::all("SELECT g.id, CASE WHEN p.id IS NULL THEN g.name ELSE p.name || ' ▸ ' || g.name END AS name
                       FROM net_device_groups g LEFT JOIN net_device_groups p ON p.id = g.parent_id ORDER BY 2"),
            static fn(array $g) => AssetGroupScope::allowsGroup((int) $g['id'], AssetGroupScope::MANAGE))));
    }

    /** @return array<string,mixed>|null geçerli (süresi dolmamış, iptal edilmemiş) kod satırı */
    private static function valid(string $code): ?array
    {
        if (!preg_match('/^[a-z0-9]{6}$/', $code)) {
            return null;
        }
        return Db::one(
            "SELECT code, expires_at, max_uses, secret, auto_approve, created_by, bind_ip, group_id, debug FROM device_enroll_tokens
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

    private static function tokenOut(array $t): array
    {
        $code = (string) $t['code'];
        $url = self::base() . '/k/' . $code;
        $secret = (string) $t['secret'];
        // Linux: $(…) betiğin sondaki satır sonlarını atar, printf '%s\n' bir tane ekler — özet o metnin özetidir.
        $linSha = hash('sha256', rtrim(self::scriptBody('linux', $t), "\n") . "\n");
        $commands = ['linux' => self::linuxCommand($url, $linSha, $secret)];
        // Öteki aileler (Windows: Windows eklentisi) yalnız sağlayıcısı etkinse: komut, betiğin ham baytlarının özetini taşır.
        foreach (EnrollFamilyProviders::families() as $family) {
            $provider = EnrollFamilyProviders::get($family);
            $sha = hash('sha256', self::scriptBody($family, $t));
            $commands[$family] = (string) ($provider['command'])($url . $provider['url_suffix'], $sha, $secret);
        }
        return [
            'code' => $code,
            'created_at' => strtotime((string) $t['created_at']),
            'expires_at' => strtotime((string) $t['expires_at']),
            'created_by' => $t['created_by_name'] ?? null,
            'group' => $t['group_name'] ?? null,
            'debug' => in_array($t['debug'] ?? false, [true, 't', 1, '1'], true),
            'fetches' => (int) $t['fetches'],
            'max_uses' => (int) $t['max_uses'],
            'uses' => self::uses($code),
            'requests' => Db::all('SELECT hostname, host(ip) AS ip, macs[1] AS mac, os, status, extract(epoch FROM created_at)::bigint AS at
                                     FROM device_enroll_requests WHERE code = ? ORDER BY id', [$code]),
            'commands' => $commands,
        ];
    }

    /**
     * Linux komutu (teshis.htm önerisi + doğrulama; POSIX sh, 10/10 Linux'ta ölçülen biçim): curl yoksa wget (busybox wget
     * dahil), betik önce tamamen alınır ve SHA-256'sı denetlenir; gizli değer betiğin önüne "G=…" satırı olarak eklenir (sudo
     * ortamı temizlese de betiğe ulaşır, süreç listesinde görünmez). Root değilse sudo, o da yoksa doas; ikisi de yoksa
     * "önce su - ile root olun" denir.
     */
    private static function linuxCommand(string $url, string $sha, string $secret): string
    {
        return "u='$url'; s=\$(if command -v curl >/dev/null 2>&1; then curl -fsSL \"\$u\"; else wget -qO- \"\$u\"; fi); "
            . "if [ \"\$(printf '%s\\n' \"\$s\" | sha256sum | cut -c1-64)\" = '$sha' ]; then printf 'G=$secret\\n%s\\n' \"\$s\" | "
            . "if [ \"\$(id -u)\" -eq 0 ]; then sh; elif command -v sudo >/dev/null 2>&1; then sudo sh; "
            . "elif command -v doas >/dev/null 2>&1; then doas sh; "
            . "else echo \"Ankamon: once 'su -' yazip cihaz yonetici hesabina gecin, sonra komutu yeniden yapistirin.\" >&2; fi; "
            . "else echo 'Ankamon: betik dogrulanamadi (Ankamon ile ayni agda oldugunuzu denetleyin).' >&2; fi";
    }
}
