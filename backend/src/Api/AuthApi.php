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
use Ankamon\Core\AssetGroupScope;
use Ankamon\Core\Auth;
use Ankamon\Core\Db;
use Ankamon\Core\ExtScreenKinds;
use Ankamon\Core\FileManagerScope;
use Ankamon\Core\PasswordRetryBackoff;
use Ankamon\Core\PrivilegedMode;
use Ankamon\Core\Request;
use Ankamon\Core\ScreenConsent;
use Ankamon\Core\Settings;
use Ankamon\Core\SettingsAccess;
use Ankamon\Core\Shutdown;

final class AuthApi
{
    /** Varsayılan tema (Registry.DEFAULT ve users.theme sütun varsayılanı, göç 118 ile aynı; kullanıcı isteği 2026-12-20). */
    private const DEFAULT_THEME = 'ankamon-3';

    /** frontend/source/class/ankamon/theme/Registry.js ile birebir eşleşmeli anahtarlar. */
    private const THEMES = [
        'blue-light', 'blue-dark', 'green-light', 'purple-dark',
        'qx-classic', 'qx-modern', 'qx-simple', 'qx-indigo', 'qx-indigo-dark',
        'qx-tangible-light', 'qx-tangible-dark',
        'fluent-light', 'fluent-dark', 'silverblue', 'graydient', 'darktheme', 'bernstein', 'mobile',
        'macos-light', 'ankamon-taze', 'ankamon-1', 'ankamon-2', 'ankamon-3', 'ankamon-4', 'ankamon-5', 'ankamon-6', 'ankamon-7',
        'ankamon-8', 'ankamon-9', 'ankamon-10', 'ankamon-11', 'ankamon-12', 'ankamon-13', 'ankamon-14',
        'ankamon-15', 'ankamon-16', 'ankamon-17', 'ankamon-18',
        'macos-dark', 'gnome-light', 'gnome-dark', 'ubuntu',
    ];

    public function login(Request $request): array
    {
        $username = strtolower(trim((string) $request->input('username', '')));
        $password = (string) $request->input('password', '');
        // Kontrollü kapatma sürerken (Sistem ▸ Kapat) yeni oturum açılmaz: açılanlar zaten kapatılıyor.
        Shutdown::guard('şu an giriş yapılamaz. Ankamon yeniden açıldığında giriş yapabilirsiniz.');

        $user = self::checkPassword($request, $username, $password);

        Db::exec('UPDATE users SET last_login_at = now() WHERE id = ?', [$user['id']]);
        Auth::start((int) $user['id'], $request);
        Audit::log($user, $request, 'login');
        return ['ok' => true];
    }

    /**
     * Kullanıcı adı ve parolayı denetler; tutmazsa kaydeder ve reddeder. Oturum açmaz (giriş ekranındaki "İstemci ekle" de
     * kullanır — EnrollApi::createFromLogin).
     *
     * Artan bekleme (kullanıcı isteği 2026-12-07; önce 10 dakikada 8 hatada süresi söylenmeyen 429): ilk 3 hata serbest, sonra
     * her hata beklemeyi iki katına çıkarır — Core\PasswordRetryBackoff. Bekleme sürerken parola denetlenmez (429 + retry_after);
     * beklemeyi başlatan hatalı denemenin yanıtında da retry_after vardır, arayüz geri sayımı hemen başlatır.
     * @return array{id: int, username: string, password_hash: string}
     */
    public static function checkPassword(Request $request, string $username, string $password, int $status = 401,
        ?string $wrong = null): array
    {
        $keys = PasswordRetryBackoff::keys($username, $request->ip());
        $wait = PasswordRetryBackoff::remaining($keys);
        if ($wait > 0) {
            Audit::log(null, $request, 'login.throttled', $username, ['wait' => $wait]);
            throw PasswordRetryBackoff::blocked($wait);
        }

        $user = Db::one('SELECT id, username, password_hash FROM users WHERE username = ? AND is_active', [$username]);
        if ($user === null || !password_verify($password, $user['password_hash'])) {
            Audit::log(null, $request, 'login.failed', $username);
            $wait = PasswordRetryBackoff::fail($keys);
            // $wrong: kullanıcı adını da soran ama 401 dönmeyen ekranın (giriş ekranı ▸ İstemci ekle) iletisi.
            $message = $wrong ?? ($status === 401 ? 'Kullanıcı adı ya da parola hatalı.' : 'Parola hatalı.');
            if ($wait > 0) {
                header('Retry-After: ' . $wait);
                throw new ApiError($status, $message . ' Çok sayıda hatalı deneme: güvenlik için yeniden denemeden önce '
                    . PasswordRetryBackoff::text($wait) . ' bekleyin.', ['retry_after' => $wait]);
            }
            throw new ApiError($status, $message);
        }
        PasswordRetryBackoff::clear($username, $request->ip());
        return $user;
    }

    public function logout(Request $request): array
    {
        $user = Auth::user(true); // kilitli oturumdan da çıkılabilir (kilit ekranı ▸ Çıkış)
        if ($user !== null) {
            Audit::log($user, $request, 'logout');
        }
        Auth::end();
        return ['ok' => true];
    }

    public function me(Request $request, array $user): array
    {
        return [
            'id' => $user['id'],
            'username' => $user['username'],
            'full_name' => $user['full_name'],
            'is_admin' => $user['is_admin'],
            'theme' => self::validTheme($user['theme']),
            'features' => $user['is_admin']
                ? array_keys(require dirname(__DIR__, 2) . '/config/features.php')
                : SettingsAccess::visible($user, $user['features']),
            // Yalnız bazı varlık gruplarına yetkili mi: bütün tesisi gösteren ekranlar (ör. Sensörler panosu) ona sunulmaz.
            'restricted' => AssetGroupScope::restricted($user),
            'nav_order' => $user['nav_order'],
            'screen_order' => $user['screen_order'],
            // Boşken JSON nesnesi ({}) dönsün, dizi ([]) değil: frontend anahtarla okur.
            'ui_prefs' => $user['ui_prefs'] ?: new \stdClass(),
            // Ekran zaman aşımı (dakika, 0 = kapalı; göç 071): arayüzün boşta sayacı (ui.profile.IdleLock) kullanır.
            'idle_lock_minutes' => (int) ($user['idle_lock_minutes'] ?? 15),
            // ankamon hesabının parolası hâlâ kurulumdaki parola mı (ui.profile.InitialPasswordNotice girişte sorar).
            'password_initial' => self::initialPassword($user),
            // Ekran izleme KVKK bildirimini onayladığı an (epoch sn; null = onaylamadı): Ayarlar ▸ Cihaz erişimi ▸ Ekran izleme'den
            // verilir, onaysız hiçbir ekran açılmaz (kullanıcı isteği 2026-12-22; arayüz ui.devices.EkranIzlemeKvkk).
            'screen_consent_at' => PrivacyNoticeApi::acceptedAt((int) $user['id'], PrivacyNoticeApi::SCREEN_MONITORING),
        ];
    }

    /**
     * ankamon hesabının parolası hâlâ kurulumda .env'ye yazılan parola mı (ANKAMON_ADMIN_PASSWORD — install.sh ilk kurulumda
     * rastgele üretir, bootstrap hesabı onunla açar; kullanıcı isteği 2026-12-09). Ayrı bir bayrak tutulmaz: parolanın özeti
     * .env'deki parolayla doğrulanıyorsa değiştirilmemiştir — eski kurulumlarda da doğru sonuç verir, parolayı değiştiren
     * hiçbir yolun bayrağı unutması söz konusu olmaz. Yalnız ankamon hesabı için bakılır (bcrypt denetimi bir kez).
     * Girişte soru (ui.profile.InitialPasswordNotice) ve Genel bakış ▸ Öneriler (RecommendationsApi::initialPassword).
     * Yalnız parolayı kurulum betiği kendisi ürettiyse (.env ANKAMON_ADMIN_PASSWORD_GENERATED=1) sorulur: parolası .env'ye elle
     * yazılmış kurulumda (yönetici kendi seçtiği parolayı kullanıyor) «kurulurken rastgele parola atandı» uyarısı yanlıştı
     * (kullanıcı bildirdi 2026-12-10). İşareti olmayan eski kurulumlarda da sorulmaz — parolanın kaynağı bilinmiyor.
     * @param array<string,mixed> $user
     */
    public static function initialPassword(array $user): bool
    {
        $initial = (string) (getenv('ANKAMON_ADMIN_PASSWORD') ?: '');
        if ($initial === '' || getenv('ANKAMON_ADMIN_PASSWORD_GENERATED') !== '1'
            || ($user['username'] ?? '') !== Auth::ADMIN_USERNAME) {
            return false;
        }
        $hash = (string) Db::value('SELECT password_hash FROM users WHERE id = ?', [$user['id']]);
        return $hash !== '' && password_verify($initial, $hash);
    }

    /**
     * Tek bir arayüz tercihini yazar (bkz. users.ui_prefs, migration 010): {key, value}. value null
     * ise anahtar silinir. Anahtar kısa ve düz (harf/rakam/._-), değer en çok 16 KB JSON.
     */
    public function prefs(Request $request, array $user): array
    {
        $key = $request->input('key');
        if (!is_string($key) || !preg_match('/^[A-Za-z0-9._-]{1,80}$/', $key)) {
            throw ApiError::badRequest('Geçersiz tercih anahtarı.');
        }
        $value = $request->input('value');
        if ($value === null) {
            Db::exec('UPDATE users SET ui_prefs = ui_prefs - ?::text WHERE id = ?', [$key, $user['id']]);
            return ['ok' => true];
        }
        $json = json_encode($value, JSON_UNESCAPED_UNICODE);
        if ($json === false || strlen($json) > 16384) {
            throw ApiError::badRequest('Geçersiz tercih değeri.');
        }
        Db::exec(
            'UPDATE users SET ui_prefs = jsonb_set(ui_prefs, ARRAY[?]::text[], ?::jsonb, true) WHERE id = ?',
            [$key, $json, $user['id']]
        );
        return ['ok' => true];
    }

    private static function validTheme(mixed $theme): string
    {
        return in_array($theme, self::THEMES, true) ? (string) $theme : self::DEFAULT_THEME;
    }

    /** ankamon hesabının teması — oturum açılmadan giriş ekranına uygulanır (Api\LoginStatusApi::theme). */
    public static function adminTheme(): string
    {
        return self::validTheme(Db::value('SELECT theme FROM users WHERE username = ?', [Auth::ADMIN_USERNAME]));
    }

    /** Kullanıcının kendi tema tercihi; anında (sunucu tarafında) kalıcı, oturum başına değil. */
    public function theme(Request $request, array $user): array
    {
        $theme = (string) $request->input('theme', '');
        if (!in_array($theme, self::THEMES, true)) {
            throw ApiError::badRequest('Geçersiz tema.');
        }
        Db::exec('UPDATE users SET theme = ? WHERE id = ?', [$theme, $user['id']]);
        return ['ok' => true];
    }

    /**
     * Sol ağaçtaki ana düğümlerin sürükle-bırakla değiştirilen sırası (yalnız sayfa id'leri;
     * bkz. frontend ui/Shell.js PAGES/__createTree). Kullanıcı başına, oturum bağımsız kalıcıdır.
     */
    public function navOrder(Request $request, array $user): array
    {
        $order = $request->input('order');
        if (!is_array($order) || count($order) > 50) {
            throw ApiError::badRequest('Geçersiz sıra.');
        }
        foreach ($order as $id) {
            if (!is_string($id) || $id === '' || mb_strlen($id) > 40) {
                throw ApiError::badRequest('Geçersiz sıra.');
            }
        }
        Db::exec('UPDATE users SET nav_order = ?::jsonb WHERE id = ?', [json_encode(array_values($order)), $user['id']]);
        return ['ok' => true];
    }

    /**
     * "Ekranlar" sekmesindeki önizleme kutucuklarının sürükle-bırakla değiştirilen sırası (cihaz
     * id'leri; bkz. frontend page/Devices.js __previewList + docker/rootfs/screen/index.html).
     * nav_order ile aynı mantık: kullanıcı başına, oturum bağımsız kalıcı.
     */
    public function screenOrder(Request $request, array $user): array
    {
        $order = $request->input('order');
        if (!is_array($order) || count($order) > 1000) {
            throw ApiError::badRequest('Geçersiz sıra.');
        }
        $ids = [];
        foreach ($order as $id) {
            if (!is_int($id) && !(is_string($id) && ctype_digit($id))) {
                throw ApiError::badRequest('Geçersiz sıra.');
            }
            $ids[] = (int) $id;
        }
        Db::exec('UPDATE users SET screen_order = ?::jsonb WHERE id = ?', [json_encode($ids), $user['id']]);
        return ['ok' => true];
    }

    public function password(Request $request, array $user): array
    {
        $current = (string) $request->input('current', '');
        $new = (string) $request->input('new', '');
        $hash = (string) Db::value('SELECT password_hash FROM users WHERE id = ?', [$user['id']]);
        if (!password_verify($current, $hash)) {
            throw ApiError::badRequest('Mevcut parola hatalı.');
        }
        if (mb_strlen($new) < 8) {
            throw ApiError::badRequest('Yeni parola en az 8 karakter olmalı.');
        }
        Db::exec('UPDATE users SET password_hash = ? WHERE id = ?', [password_hash($new, PASSWORD_DEFAULT), $user['id']]);
        // Diğer oturumlar düşsün; bu oturum kalsın.
        Db::exec('DELETE FROM sessions WHERE user_id = ? AND id <> ?', [$user['id'], $user['session_id']]);
        Audit::log($user, $request, 'password.change');
        return ['ok' => true];
    }

    /**
     * nginx auth_request ucu: /grafana/ isteklerinden önce çağrılır.
     * Oturum geçerliyse Grafana'ya iletilecek kullanıcı ve rol başlıklarını döner.
     */
    public function grafana(): array
    {
        $user = Auth::user();
        if ($user === null) {
            throw new ApiError(401, 'Oturum açmanız gerekiyor.');
        }
        if (!Auth::can($user, 'metrics')) {
            throw ApiError::forbidden();
        }
        if (AssetGroupScope::restricted($user)) {
            // Grafana veritabanını kendi rolüyle doğrudan okur; varlık grubu kapsamı orada uygulanamaz.
            throw ApiError::forbidden('Varlık erişiminiz gruplarla sınırlı: Grafana panoları yalnız tüm varlıklara erişebilen kullanıcılara açıktır.');
        }
        header('X-Auth-User: ' . $user['username']);
        header('X-Auth-Role: ' . ($user['is_admin'] ? 'Admin' : 'Viewer'));
        return ['ok' => true];
    }

    /** nginx auth_request ucu: /webshell/ erişimi için oturum + "shell" yetkisi denetimi. */
    public function shell(): array
    {
        $user = Auth::user();
        if ($user === null) {
            throw new ApiError(401, 'Oturum açmanız gerekiyor.');
        }
        if (!Auth::can($user, 'shell')) {
            throw ApiError::forbidden();
        }
        AssetGroupScope::apply($user);
        AssetGroupScope::guardProxiedUri(AssetGroupScope::MANAGE);
        PrivilegedMode::guardProxied($user);
        return ['ok' => true];
    }

    /**
     * nginx auth_request ucu: /hostshell/ (Komut istemi — ana makineye SSH). YALNIZ sistem sahibi (ankamon): host'ta
     * kabuk, bütün cihazlara ve veriye erişimden de geniştir; bu yüzden "shell" yetkisi ya da yönetici işareti yetmez.
     * Kilitli oturum Auth::user()'da zaten reddedilir (SessionLock).
     */
    public function hostShell(): array
    {
        $user = Auth::user();
        if ($user === null) {
            throw new ApiError(401, 'Oturum açmanız gerekiyor.');
        }
        if (($user['username'] ?? '') !== Auth::ADMIN_USERNAME || !Auth::can($user, 'shell')) {
            throw ApiError::forbidden();
        }
        return ['ok' => true];
    }

    /**
     * nginx auth_request ucu: /screen/ (canlı cihaz ekranı) için oturum + "screen" yetkisi + kullanıcının KVKK onayı denetimi.
     * Kullanıcı adı ekran köprüsüne iletilir (kim hangi cihazı izledi, etkinlik günlüğüne yazılır).
     */
    public function screen(): array
    {
        // Ekran göstermeyen eklenti akışı (ör. canlı Wi-Fi taraması) kendi yetkisini ister; ekran yetkisi vermez ve gerektirmez.
        $own = ExtScreenKinds::get(ExtScreenKinds::kindOf(AssetGroupScope::proxiedPath()));
        // Kilit ekranında sürmesi istenen akış (kullanıcı isteği 2026-12-29) kilitli oturumla da yeniden bağlanabilir; yetki, varlık grubu
        // ve gizli cihaz denetimleri aynen geçerlidir. Kilitliyken yeni cihaz açılmasını ekran köprüsü engeller.
        $user = Auth::user($own['runs_while_locked'] ?? false);
        if ($user === null) {
            throw new ApiError(401, 'Oturum açmanız gerekiyor.');
        }
        if (!Auth::can($user, $own['feature'] ?? 'screen')) {
            throw ApiError::forbidden();
        }
        // Kişisel verilerin korunması: kullanıcı ekran izleme bildirimini Ayarlar'da kendisi onaylamadan ekran açılmaz. Onay sonradan
        // geri alınırsa açık bağlantıları ekran köprüsü kapatır (worker screen/scope_guard.py).
        if ($own === null || $own['consent']) {
            ScreenConsent::need($user);
        }
        // Varlık grubu yetkileri: izlemek için Okuma, müdahale için o cihazda Yönetme gerekir.
        AssetGroupScope::apply($user);
        AssetGroupScope::guardProxiedUri(AssetGroupScope::READ);
        PrivilegedMode::guardProxied($user);
        $device = AssetGroupScope::deviceFromProxiedUri();
        $control = Auth::can($user, 'screen.control')
            && ($device === null || AssetGroupScope::allowsDevice($device, AssetGroupScope::MANAGE));
        header('X-Auth-User: ' . $user['username']);
        // Müdahale (fare/klavye) ayrı yetkidir; ekran köprüsü control=1 isteğini yalnız bu başlık 1 ise kabul eder.
        header('X-Auth-Control: ' . ($control ? '1' : '0'));
        return ['ok' => true];
    }

    /**
     * nginx auth_request ucu: /screen/ws/taskmgr/ (Görev yöneticisi — canlı SSH + cihaz ajanı) için oturum +
     * "taskmgr" yetkisi. Kullanıcı adı X-Auth-User ile ekran köprüsüne geçer (değişiklikler audit_log'a yazılır).
     */
    public function taskmgr(): array
    {
        $user = Auth::user();
        if ($user === null) {
            throw new ApiError(401, 'Oturum açmanız gerekiyor.');
        }
        if (!Auth::can($user, 'taskmgr')) {
            throw ApiError::forbidden();
        }
        AssetGroupScope::apply($user);
        AssetGroupScope::guardProxiedUri(AssetGroupScope::MANAGE);
        PrivilegedMode::guardProxied($user);
        header('X-Auth-User: ' . $user['username']);
        return ['ok' => true];
    }

    /** nginx auth_request ucu: /screen/ws/chat/ (Sohbet — bkz. worker screen/chat.py) için oturum + "devices.chat". */
    public function chat(): array
    {
        $user = Auth::user();
        if ($user === null) {
            throw new ApiError(401, 'Oturum açmanız gerekiyor.');
        }
        if (!Auth::can($user, 'devices.chat')) {
            throw ApiError::forbidden();
        }
        AssetGroupScope::apply($user);
        AssetGroupScope::guardProxiedUri(AssetGroupScope::MANAGE);
        PrivilegedMode::guardProxied($user);
        header('X-Auth-User: ' . $user['username']);
        return ['ok' => true];
    }

    /**
     * nginx auth_request ucu: /cast/ (ekran yansıtma sayfası) ve /cast/mtx/ (WHIP → MediaMTX) için
     * oturum + "cast" yetkisi denetimi. Cihazlarda oynatıcıyı başlatmak ayrıca cast_start görevidir.
     */
    public function cast(): array
    {
        $user = Auth::user();
        if ($user === null) {
            throw new ApiError(401, 'Oturum açmanız gerekiyor.');
        }
        if (!Auth::can($user, 'cast')) {
            throw ApiError::forbidden();
        }
        AssetGroupScope::apply($user);
        AssetGroupScope::guardProxiedUri(AssetGroupScope::MANAGE);
        PrivilegedMode::guardProxied($user);
        return ['ok' => true];
    }

    /**
     * nginx auth_request ucu: /filemanager-open/, /filemanager-mount ve /filemanager/ için oturum +
     * "filemanager" yetkisi denetimi — cihazın tüm dosya sistemine root erişim demektir.
     */
    public function filemanager(): array
    {
        $user = Auth::user();
        if ($user === null) {
            throw new ApiError(401, 'Oturum açmanız gerekiyor.');
        }
        if (!Auth::can($user, 'filemanager')) {
            throw ApiError::forbidden();
        }
        AssetGroupScope::apply($user);
        AssetGroupScope::guardProxiedUri(AssetGroupScope::MANAGE);
        PrivilegedMode::guardProxied($user);
        FileManagerScope::guard($user);
        // Ev dizini geri alma aynı köprüdedir ama kendi yetkisi vardır (devices.restore): yalnız /home-restore-api/ üzerinden.
        if (preg_match('#^/files-api/home-restore(?:/|$)#', AssetGroupScope::proxiedPath()) === 1) {
            throw ApiError::forbidden();
        }
        // FileBrowser 2.x'in yönetici hesap adları (varsayılan "admin" + services/filemanager.sh
        // auth.adminUsername): bu adla gelen proxy başlığı FileBrowser'da yönetici oturumu açar. Aynı adlı
        // bir Ankamon kullanıcısı dosya yöneticisine (FileBrowser hesabıyla) giremez.
        if (in_array(strtolower((string) $user['username']), ['admin', 'ankamon-fb-admin'], true)) {
            throw ApiError::forbidden('Bu kullanıcı adı dosya yöneticisinde ayrılmıştır; başka adlı bir kullanıcıyla girin.');
        }
        // Kim bağladı: köprü bunu başarılı bağlamada komut loguna yazar (bkz. worker/ankamon/filemanager).
        header('X-Auth-User: ' . $user['username']);
        return ['ok' => true];
    }

    /**
     * nginx auth_request: dizin seçici (/dirs-api/ — kullanıcı isteği 2026-12-24). Dosya yöneticisi ya da bir eklentinin
     * Core\DirPicker::allow ile eklediği yetki (ör. antivirus.scan) yeter; cihaz kapsamını dosya servisi denetler.
     */
    public function dirpicker(): array
    {
        $user = Auth::user();
        if ($user === null) {
            throw new ApiError(401, 'Oturum açmanız gerekiyor.');
        }
        if (!Auth::can($user, 'filemanager') && !\Ankamon\Core\DirPicker::can($user)) {
            throw ApiError::forbidden();
        }
        AssetGroupScope::apply($user);
        AssetGroupScope::guardProxiedUri(AssetGroupScope::MANAGE);
        header('X-Auth-User: ' . $user['username']);
        return ['ok' => true];
    }

    /** nginx auth_request: "Yedekle/Geri al" ▸ Geri al yedek yüklemesi (bkz. /home-restore-api/). */
    public function homeRestore(): array
    {
        $user = Auth::user();
        if ($user === null) {
            throw new ApiError(401, 'Oturum açmanız gerekiyor.');
        }
        if (!Auth::can($user, 'devices.restore')) {
            throw ApiError::forbidden();
        }
        AssetGroupScope::apply($user);
        AssetGroupScope::guardProxiedUri(AssetGroupScope::MANAGE);
        header('X-Auth-User: ' . $user['username']);
        return ['ok' => true];
    }
}
