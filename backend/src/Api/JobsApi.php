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

use Ankamon\Core\Actions;
use Ankamon\Core\ApiError;
use Ankamon\Core\Audit;
use Ankamon\Core\Auth;
use Ankamon\Core\ClientInstallAccount;
use Ankamon\Core\ClientUnenrollItems;
use Ankamon\Core\Db;
use Ankamon\Core\ExternalToolUpdates;
use Ankamon\Core\JobTypes;
use Ankamon\Core\PrivilegedMode;
use Ankamon\Core\Request;
use Ankamon\Core\ScreenConsent;
use Ankamon\Core\Settings;
use Ankamon\Core\Shutdown;
use Ankamon\Core\SettingsAccess;

/** Görev kuyruğu: API yalnız kuyruğa yazar; cihazlara bağlanan worker'dır. */
final class JobsApi
{
    /** Ayarlar ▸ Cihaz güveni'nin cihazda çalışan işleri. */
    private const TRUST_JOBS = ['ssh_key_install', 'ssh_root_rotate', 'ssh_login_test', 'ssh_hostkey_renew'];
    /**
     * Cihaz ekranını gösteren görevler: isteyen kullanıcının kendi KVKK onayı gerekir (Core\ScreenConsent; kullanıcı isteği
     * 2026-12-23). relay_stop bilerek yok: gösterimi durdurmak her zaman serbesttir.
     */
    private const SCREEN_VIEW_JOBS = ['screenshot', 'relay_start'];

    private const COLUMNS = "j.id, j.type, j.title, j.status, j.summary, u.username AS created_by,
        extract(epoch FROM j.created_at)::bigint AS created_at,
        extract(epoch FROM j.finished_at)::bigint AS finished_at";

    public function index(Request $request, array $user): array
    {
        $jobs = Db::all(
            'SELECT ' . self::COLUMNS . ',
                    (SELECT count(*) FROM job_targets t WHERE t.job_id = j.id) AS targets,
                    (SELECT count(*) FROM job_targets t WHERE t.job_id = j.id AND t.status = \'ok\') AS targets_ok
             FROM jobs j LEFT JOIN users u ON u.id = j.created_by
             WHERE (?::boolean OR j.created_by = ?) AND j.type <> ALL(?::text[])
             ORDER BY j.id DESC LIMIT 100',
            [(bool) $user['is_admin'], $user['id'], ExternalToolUpdates::sqlArray(ExternalToolUpdates::hiddenFor($user))]
        );
        return ['jobs' => $jobs];
    }

    public function show(Request $request, array $user): array
    {
        $job = Db::one(
            'SELECT ' . self::COLUMNS . ', j.params, j.created_by AS created_by_id
             FROM jobs j LEFT JOIN users u ON u.id = j.created_by WHERE j.id = ?',
            [$request->arg('id')]
        ) ?? throw ApiError::notFound();
        // Harici araç güncelleme işleri yalnız sistem sahibine görünür (Core\ExternalToolUpdates).
        if (ExternalToolUpdates::hides((string) $job['type'], $user)) {
            throw ApiError::notFound();
        }
        if (!$user['is_admin'] && $job['created_by_id'] !== $user['id']) {
            throw ApiError::forbidden();
        }
        $job['params'] = json_decode((string) $job['params'], true);
        if (is_array($job['params'])) {
            unset($job['params']['current'], $job['params']['new']); // yönetici parolası görevleri (bkz. adminPasswordJob)
        }
        if ($job['type'] === 'action' && is_array($job['params'])) {
            $job['params'] = Actions::redactParams($job['params']); // gizli değerler (parola) dışarı verilmez
        }
        if (str_starts_with((string) $job['type'], 'removable_') && is_array($job['params'])) {
            $job['params'] = RemovableBackupApi::redactJobParams($job['params']); // taşınabilir disk: arşiv/hedef parolası
        }
        unset($job['created_by_id']);
        $job['targets'] = Db::all(
            "SELECT t.device_id, t.device_id AS board_id, COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip)) AS device, host(b.ip) AS ip,
                    t.status, t.exit_code, t.output, CASE WHEN t.status = 'running' THEN t.progress END AS progress
             FROM job_targets t JOIN devices b ON b.id = t.device_id
             WHERE t.job_id = ?" . self::unenrolledTargets(true) . " ORDER BY device",
            [$job['id'], $job['id']]
        );
        $job['targets'] = self::decodeProgress($job['targets']);
        return ['job' => $job];
    }

    /**
     * «İstemciyi kaldır» görevinin (göç 096) Ankamon'dan çıkarılmış hedefleri: cihaz kaydı silinince job_targets satırı
     * CASCADE gider; hedef görev penceresinde adıyla ve sonucuyla kalsın diye device_unenrollments'tan eklenir (UNION; yer
     * tutucu: görev kimliği). $full: show() sütunları (çıktı, ilerleme), değilse events() sütunları.
     */
    private static function unenrolledTargets(bool $full): string
    {
        return " UNION ALL SELECT u.former_device_id, u.former_device_id, COALESCE(NULLIF(u.name, ''), host(u.ip)), host(u.ip),
                    u.status, NULL::int" . ($full ? ', u.output, NULL::jsonb' : '') . '
             FROM device_unenrollments u WHERE u.job_id = ?';
    }

    /**
     * «İstemci kur»un Windows kanalı (kullanıcı isteği 2026-12-25; Windows eklentisi worker/client_windows.py): auto — açık olan
     * yönetim kanalı (445 zamanlanmış görev, 5985 WinRM, 135 WMI), hepsi kapalıysa yönetim servisi (SSH); ya da biri zorlanır.
     * @return array{method?: string}
     */
    private static function clientMethod(Request $request): array
    {
        $method = (string) $request->input('method', 'auto');
        if (!in_array($method, ['auto', 'tsch', 'winrm', 'wmi', 'ssh'], true)) {
            throw ApiError::badRequest('Geçersiz kurulum yöntemi.');
        }
        return $method === 'auto' ? [] : ['method' => $method];
    }

    /**
     * Süren hedefin ara adımı (job_targets.progress, göç 066 — bkz. worker executor/target_steps.py):
     * {"i", "n", "text", "kind"?} nesnesine çevrilir; adım bildirmeyen görevde/biten hedefte null.
     * @param list<array<string,mixed>> $targets
     * @return list<array<string,mixed>>
     */
    public static function decodeProgress(array $targets): array
    {
        foreach ($targets as &$t) {
            $t['progress'] = isset($t['progress']) ? json_decode((string) $t['progress'], true) : null;
        }
        unset($t);
        return $targets;
    }

    /**
     * Canlı çıktı penceresi için artımlı okuma: görev durumu + cihaz başına durum + `after`'dan sonraki
     * olaylar (bağlanılıyor/bağlandı/çıktı satırları/çıkış kodu — bkz. worker/ankamon/runner).
     * Pencere bunu kısa aralıkla çağırır; yalnız yeni olaylar döner.
     */
    public function events(Request $request, array $user): array
    {
        $job = Db::one(
            'SELECT j.id, j.type, j.title, j.status, j.summary, j.created_by
             FROM jobs j WHERE j.id = ?',
            [$request->arg('id')]
        ) ?? throw ApiError::notFound();
        if (ExternalToolUpdates::hides((string) $job['type'], $user)) {
            throw ApiError::notFound();
        }
        if (!$user['is_admin'] && $job['created_by'] !== $user['id']) {
            throw ApiError::forbidden();
        }
        unset($job['created_by']);
        $after = max(0, (int) $request->query('after', '0'));
        $events = Db::all(
            'SELECT id, device_id, device_id AS board_id, kind, text, (extract(epoch FROM time) * 1000)::bigint AS t
             FROM job_events WHERE job_id = ? AND id > ? ORDER BY id LIMIT 2000',
            [$job['id'], $after]
        );
        $targets = Db::all(
            "SELECT t.device_id, t.device_id AS board_id, COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip)) AS device, host(b.ip) AS ip,
                    t.status, t.exit_code
             FROM job_targets t JOIN devices b ON b.id = t.device_id
             WHERE t.job_id = ?" . self::unenrolledTargets(false) . " ORDER BY device",
            [$job['id'], $job['id']]
        );
        return ['job' => $job, 'targets' => $targets, 'events' => $events];
    }

    /**
     * Görev tanımını doğrular ve kullanıcının yetkisini denetler (cihazlara dokunmaz, görev yazmaz): create() ve
     * zamanlanmış görevler (SchedulesApi — kaydederken aynı kurallar) ortak kullanır.
     * @return array{0:string,1:string,2:string,3:array,4:bool} [tür, yetki, başlık, parametreler, cihaz gerekir mi]
     */
    public function spec(Request $request, array $user): array
    {
        $type = (string) $request->input('type', '');
        // Denetim başlatmak Sağlık ▸ Denetle sekmesinin «Yönetir»idir (kullanıcı isteği 2026-12-10): bulgu yetkisi (anomalies /
        // diagnose) yalnız sonucu görmeye yeter. Zamanlanmış görev de buradan geçer (SchedulesApi::save). Doğrulamadan önce
        // (bulgu yolunun yetkisiyle birlikte): yetkisiz kullanıcı alan hatası değil 403 görsün.
        if (in_array($type, ['diagnose', 'anomaly_scan'], true)
            && (!Auth::can($user, 'anomalies.reports.manage') || !Auth::can($user, $type === 'diagnose' ? 'diagnose' : 'anomalies'))) {
            throw ApiError::forbidden('Denetim başlatma yetkiniz yok (Sağlık ▸ Denetle: Yönetir).');
        }
        [$feature, $title, $params, $needsDevices] = match ($type) {
            'action' => $this->actionJob($request, $user),
            'command' => $this->commandJob($request),
            'wol' => ['power', 'Uyandır (Wake-on-LAN)', [], true],
            // "screen" yetkisiyle: Ekranlar sekmesindeki önizlemelerin sağ menüsünden tetiklenir
            // (bkz. worker/ankamon/executor/whoami.py) — cihazda o an oturum açmış GERÇEK kullanıcıyı
            // SSH ile anlık sorgular (device_sessions'ın log tabanlı, bazen bayat kaydına güvenmez).
            'whoami' => ['screen', 'Oturumları sorgula', [], true],
            // "Bilgi kartı" (Cihazlar grid'i VE Ekranlar sekmesi sağ menüsü — bkz. frontend
            // ui/DeviceOps.js infoCard): donanım bilgisini (disk/RAM/BIOS/çekirdek/anakart) SSH ile
            // canlı toplar, 60dk önbellek (bkz. worker/ankamon/executor/hwfacts.py). Her iki girişten
            // de erişilebildiğinden yetki denetimi aşağıda özel: 'devices' YA DA 'screen' yeterli. refresh: önbelleği atla
            // (God mode ▸ İstemci sekmesinin «Cihazdan yeniden oku» düğmesi — kullanıcı isteği 2026-12-21).
            'facts' => ['devices', 'Donanım bilgisi', $request->input('refresh') === true ? ['refresh' => true] : [], true],
            // Sağ menü "Oturum aç" (bkz. frontend ui/DeviceOps.js loginMenu, worker executor/accounts.py):
            // hesap listesi (24 sa önbellek, çoklu seçimde ilk cihazdan) ve seçilen hesapla oturum açma.
            // Hesap listesi hem "Oturum aç" hem "Yedekle" alt menüsünü besler: yetki aşağıda özel. refresh: önbelleği atla
            // (Cihaz ayrıntıları ▸ ETAP hesapları ▸ Yenile — PIN bilgisi de aynı turda okunur, bkz. executor/etap_accounts.py).
            'accounts' => ['devices.login', 'Cihazdaki hesaplar', $request->input('refresh') === true ? ['refresh' => true] : [], true],
            // "Sorun tespiti" sayfası (bkz. frontend page/Diagnose.js, worker executor/diagnose.py).
            'diagnose' => ['diagnose', 'Sorun tespiti', [], true],
            'login' => $this->loginJob($request),
            // Sağ menü "Oturumu kapat" / "Oturumu kilitle" (bkz. worker executor/accounts.py logout/lock):
            // seat0'daki kullanıcı oturumunu sonlandırır / LightDM ile kilitler (oturum açık kalır) —
            // oturum açmayla aynı yetki. username isteğe bağlı: Oturumlar grid'i belirli kullanıcıyı hedefler.
            'logout' => $this->sessionJob($request, 'Oturumu kapat'),
            'lock' => $this->sessionJob($request, 'Oturumu kilitle'),
            // Sağ menü Ekran ▸ "Uyandır" (bkz. worker executor/display.py): güç tasarrufuna girmiş (siyah)
            // ekranı uyandırır — kilitli oturumun kilidini açmaz; ekran izleme yetkisiyle.
            'wake' => ['screen', 'Ekranı uyandır', [], true],
            // Sağ menü Ekran ▸ "Uyut": ekranı DPMS ile kapatır (dokunulunca açılır) — Uyandır'ın eşi.
            'sleep' => ['screen', 'Ekranı uyut', [], true],
            // Sağ menü Ekran ▸ "Kilitle" / "Kilidi aç" (bkz. worker executor/screenlock.py): "Kilidi aç"a dek cihazda
            // tam ekran "Kilitli", klavye/fare/dokunmatik yakalanır; yeniden açılışta da sürer.
            'screen_lock' => ['screen.lock', 'Ekranı kilitle', [], true],
            'screen_unlock' => ['screen.lock', 'Ekran kilidini aç', [], true],
            // Sağ menü "Yedekle/Geri al" (bkz. frontend ui/homebackup, worker executor/backup.py): seçilen
            // hesapların ev dizini izin/sahiplik + hesap bilgisi + PIN anahtarıyla tar.gz; indirme HomeBackupApi'den.
            'backup_home' => $this->backupJob($request),
            // Aynı pencerenin Geri al sekmesi (bkz. worker executor/home_restore.py): yüklenen yedekten hesap.
            'restore_home' => $this->restoreJob($request),
            // Aynı pencerenin Taşınabilir Disk sekmesi (kullanıcı isteği 2026-12-22; worker executor/removable_backup.py, göç 127):
            // istemciye taşınabilir disk yedekleme servisi — sına, kur/güncelle, kaldır (istenirse hedefteki yedeklerle), durum.
            'removable_test' => RemovableBackupApi::jobSpec($request, 'Taşınabilir disk: bağlantı ve yazma testi'),
            'removable_install' => RemovableBackupApi::jobSpec($request, 'Taşınabilir disk yedeklemesini kur'),
            'removable_remove' => ['devices.removable_backup', $request->input('delete_backups') === true
                ? 'Taşınabilir disk yedeklemesini kaldır (alınmış yedeklerle birlikte)' : 'Taşınabilir disk yedeklemesini kaldır',
                ['delete_backups' => $request->input('delete_backups') === true], true],
            'removable_status' => ['devices.removable_backup', 'Taşınabilir disk yedekleme durumu', [], true],
            // "Ekranımı yansıt" (bkz. docker/rootfs/cast/, worker executor/cast.py): yayın sayfası önce
            // ekranı MediaMTX'e yollar, sonra seçili cihazlarda oynatıcıyı başlatır / durdurur.
            'cast_start' => $this->castJob($request),
            'cast_stop' => ['cast', 'Yansıtmayı durdur', [], true],
            // Yansıtma penceresindeki "Cihaz ses düzeyi" kaydırıcısı: sesli yansıtma sürerken cihaz çıkışının
            // düzeyi (asıl düzey cast_start'ta kaydedildi, cast_stop geri yükler — bkz. executor/cast.py).
            'cast_volume' => $this->castVolumeJob($request),
            // Sağ menü Ekran ▸ Ekran görüntüsü al (bkz. worker executor/screenshot.py).
            'screenshot' => ['screen.screenshot', 'Ekran görüntüsü al', [], true],
            // Sağ menü Ekran ▸ Klavye/Fare/Dokunmatik kilitle (bkz. worker executor/inputlock.py).
            'input_lock' => $this->inputLockJob($request),
            // Sağ menü Ekran ▸ Ekranı başka bilgisayara aktar / durdur (bkz. worker executor/relay.py).
            'relay_start' => $this->relayJob($request),
            'relay_stop' => ['screen.relay', 'Ekran aktarımını durdur', [], true],
            // Yedekle/Geri al penceresindeki hesap boyutları (bkz. worker executor/homesize.py).
            'home_sizes' => ['devices.backup', 'Ev dizini boyutları', [], true],
            // Parola ayarla ▸ Yönetici hesapları (bkz. worker executor/device_password.py): yetki aşağıda hesaba göre.
            'password_status' => ['devices.passwords', 'Yönetici parolası durumu', [], true],
            'password_verify' => $this->adminPasswordJob($request, false),
            'password_change' => $this->adminPasswordJob($request, true),
            // Sağ menü "Web sitesi aç" (bkz. worker executor/open_url.py).
            'open_url' => $this->openUrlJob($request),
            // SSH güveni (bkz. worker executor/ssh_key_jobs.py, Api\SshTrustApi): "settings.trust.manage", kurtarma işleri yalnız yönetici (aşağıda).
            'ssh_key_install' => ['settings.trust.manage', 'Anahtara geçir', [], true],
            'ssh_root_rotate' => ['settings.trust.manage', 'Cihaza özel yönetici parolası ver', [], true],
            // Cihaz güveni ▸ Cihaza özel parola ▸ kaydedilen parolanın cihazda sınanması (kullanıcı isteği 2026-12-22; parola
            // istekte gitmez, worker kayıtlı olanı okur — executor/ssh_key_jobs.test_login).
            'ssh_login_test' => ['settings.trust.manage', 'Cihaza özel parolayı dene', [], true],
            'ssh_hostkey_renew' => ['settings.trust.manage', 'Cihaz yönetim kimliğini yenile', [], true],
            'ssh_key_recovery' => $this->sshRecoveryJob($request, 'Giriş anahtarının kurtarma kopyası'),
            'ssh_key_restore' => $this->sshRecoveryJob($request, 'Giriş anahtarını geri yükle'),
            // Anomaliler ▸ Bildirimler ▸ Deneme gönder (cihazsız; bkz. worker executor/ntfy.py).
            'ntfy_test' => ['anomalies.notify.manage', 'ntfy deneme bildirimi', [], false],
            // Anomaliler ▸ Tarama (bkz. worker/ankamon/anomaly/scan.py): seçilen kurallar seçilen cihazlarda anlık.
            'anomaly_scan' => $this->anomalyScanJob($request),
            // Linux katılımının OpenSSH/ethtool paket önbelleğini (/data/apt-cache, nginx /ankamon-apt/) üst depolardan
            // güncelle (cihazsız; varsayılan aylık — göç 082, worker executor/linux_pkg_cache.py). Yalnız yönetici (aşağıda).
            'linux_pkg_cache_update' => ['devices.manage', 'Linux paket önbelleğini güncelle', [], false],
            // Ekran izleme istemcisi paketleri (Linux x11vnc deposu /data/screen-client-cache, nginx /ankamon-screen-apt/ +
            // eklentilerin katkısı, ör. Windows UltraVNC); haftalık — göç 098, worker executor/screen_client_cache.py.
            'screen_client_cache_update' => ['devices.manage', 'Ekran istemcisi paketlerini güncelle', [], false],
            // Cihazlara taşınan GitHub araçlarının (eklenti tools.json) sunucu kopyaları; günlük — göç 097, executor/tools.py.
            'device_tools_update' => ['devices.manage', 'Cihaz araçlarını güncelle', [], false],
            // Başarım ölçümünün 7-Zip ikilileri (/data/sevenzip-cache, nginx /ankamon-7zip/); aylık — göç 107, executor/sevenzip_cache.py.
            'sevenzip_cache_update' => ['devices.manage', '7-Zip önbelleğini güncelle', [], false],
            // Disk SMART okuma aracının (smartmontools) Linux apt deposu ve Windows paketi (/data/smart-cache, nginx
            // /ankamon-smart/); aylık — göç 109, executor/smart_cache.py.
            'smart_cache_update' => ['devices.manage', 'SMART aracı önbelleğini güncelle', [], false],
            // Hız testi (Ağlar ▸ Hız testi ▸ Geçmiş ▸ «Zamanlanmış görev ekle», kullanıcı isteği 2026-12-15): cihazsız, sunucunun
            // internet hızını ölçer ve geçmişe yazar — worker speedtest_history.run_scheduled. Hız testi penceresinin yetkisi.
            'speedtest_run' => ['network.manage', 'Hız testi', [], false],
            // Mesai dışında açık kalan cihazları bul (kullanıcı isteği 2026-12-20; yalnız zamanlanır): cihazlara bağlanmaz, ağ
            // taraması / log / yoklama kayıtlarına bakar — worker anomaly/after_hours_scan.py. Bütün tesis: yalnız yönetici (aşağıda).
            'after_hours_scan' => ['anomalies', 'Mesai dışında açık kalan cihazlar', [
                'hours' => $request->input('hours') === 'always' ? 'always' : 'facility',
                'scope' => $request->input('scope') === 'managed' ? 'managed' : 'all',
            ], false],
            // İstemci yaşam döngüsü hazır komutları (kullanıcı isteği 2026-12-25: kur, güncelle ve kaldır ayrı, parametrik hazır
            // komutlardır; kod yalnız onlarda — worker executor/client_lifecycle.py, aileye özeli client_linux.py ve Windows
            // eklentisinin client_windows.py'si). Katılım komutunu üretmek "devices.enroll" yetkisidir.
            // «İstemci kur»: yönetilmeyen cihaza istemci ekleme (katılım) betiğini çalıştırır; yönetilebilene dokunmaz. Windows'a
            // Windows hesabıyla, yönetim kanallarından (445/5985/135) kurar; method kanalı zorlar. Hesap Ayarlar'da yoksa istekle bir
            // kereliğine verilir (account, password — Core\ClientInstallAccount, kullanıcı isteği 2026-12-24).
            'client_install' => ['devices.enroll', 'İstemci kur', self::clientMethod($request) + ClientInstallAccount::params($request), true],
            // «İstemci güncelle»: yönetilebilen cihazda katılım betiği eski ya da bilinmeyen sürümle kuruluysa güncel betikle yeniden
            // kurar (bağlantı kopmaz); güncelse dokunmaz.
            'client_update' => ['devices.enroll', 'İstemci güncelle', ClientInstallAccount::params($request), true],
            // Eski birleşik «İstemci kur & güncelle» (kullanıcı isteği 2026-12-22): yalnız eski zamanlamalar ve otomatik istemci yapma
            // görevi için kalır; arayüz artık başlatmaz (worker executor/auto_client_enroll.py = kur + güncelle).
            'auto_client_enroll' => ['devices.enroll', 'İstemci kur & güncelle', ['update' => true] + ClientInstallAccount::params($request), true],
            // Varlıklar / Akıllı Tahtalar sağ menüsü «İstemciyi kaldır…» (kullanıcı isteği 2026-12-10; göç 096): seçilen izler
            // cihazdan kaldırılır, cihaz kaydı silinir (Core\ClientUnenrollItems, worker executor/client_unenroll.py). Grup
            // kapsamında Yönetme düzeyi: device_ids gövdede (AssetGroupScope::guard).
            ClientUnenrollItems::JOB_TYPE => ['devices.unenroll', 'İstemciyi kaldır', ClientUnenrollItems::jobParams($request), true],
            // Eklentilerin görev türleri (Core\JobTypes; eklentinin backend/boot.php'si kaydeder).
            default => JobTypes::spec($type, $request, $user) ?? throw ApiError::badRequest('Bilinmeyen görev türü.'),
        };
        if ($type === 'facts') {
            if (!Auth::can($user, 'devices') && !Auth::can($user, 'screen')) {
                throw ApiError::forbidden();
            }
        } elseif ($type === 'accounts') {
            // Hesap listesi: Oturum aç, Yedekle/Geri al, Kullanıcı sil ve Parola ayarla pencerelerini besler.
            $any = array_filter(['devices.login', 'devices.backup', 'devices.users', 'devices.passwords'],
                static fn(string $f) => Auth::can($user, $f));
            if (!$any) {
                throw ApiError::forbidden();
            }
        } elseif (!Auth::can($user, $feature)) {
            throw ApiError::forbidden();
        }
        if (in_array($type, self::SCREEN_VIEW_JOBS, true)) {
            ScreenConsent::need($user);
        }
        // Parola ayarlama: cihazın yönetici hesapları (etapadmin, root) ayrı yetki ister — sağ menü penceresi,
        // Komut çalıştır listesi ya da doğrudan API, hangi yoldan gelirse gelsin (bkz. actions/user-password).
        if ($type === 'action' && $params['action'] === 'user-password') {
            $names = preg_split('/[\s,]+/', strtolower((string) $params['values']['KULLANICILAR']), -1, PREG_SPLIT_NO_EMPTY);
            foreach (self::ADMIN_ACCOUNTS as $account) {
                if (in_array($account, $names, true) && !Auth::can($user, "devices.passwords.$account")) {
                    throw ApiError::forbidden("$account parolasını ayarlama yetkiniz yok.");
                }
            }
        }

        // Cihaz güveni sekmesinin cihaz işlemleri "settings.trust.manage" ile (yukarıda); anahtarın kurtarma kopyası ve geri yükleme
        // ile sunucu görevleri yalnız yöneticide.
        if (in_array($type, self::TRUST_JOBS, true)) {
            SettingsAccess::need($user, 'settings.trust.manage');
        } elseif ((str_starts_with($type, 'ssh_') || in_array($type, SchedulesApi::serverTypes(), true)) && !$user['is_admin']) {
            throw ApiError::forbidden();
        }
        // Harici araç güncellemeleri (zamanlanmış görev ya da «şimdi güncelle» düğmesi) yalnız sistem sahibinde (ankamon).
        if (ExternalToolUpdates::hides($type, $user)) {
            throw ApiError::forbidden('Bu görevi yalnız ' . Auth::ADMIN_USERNAME . ' hesabı çalıştırabilir.');
        }
        if (in_array($type, ['password_verify', 'password_change'], true)
            && !Auth::can($user, 'devices.passwords.' . $params['account'])) {
            throw ApiError::forbidden($params['account'] . ' parolasını ayarlama yetkiniz yok.');
        }
        return [$type, $feature, $title, $params, $needsDevices];
    }

    public function create(Request $request, array $user): array
    {
        // Kontrollü kapatma sürerken (Sistem ▸ Kapat) yeni görev yok: yürütücü süren görevleri bekleyip duruyor.
        Shutdown::guard('yeni görev başlatılamaz.');
        [$type, , $title, $params, $needsDevices] = $this->spec($request, $user);

        // board_ids: eski ad (terim geçişi 2026-11-12) — eklentiler ve eski sekmeler.
        $deviceIds = array_values(array_unique(array_map('intval',
            (array) $request->input('device_ids', $request->input('board_ids', [])))));
        // Sorun tespiti sayfasının "Şimdi tara"sı cihaz seçmez: o an çevrimiçi TÜM cihazlar.
        if ($type === 'diagnose' && !$deviceIds && $request->input('all_online')) {
            $deviceIds = array_map('intval', array_column(
                Db::all('SELECT id FROM devices WHERE online AND ip IS NOT NULL AND NOT asset_only'), 'id'));
            if (!$deviceIds) {
                throw ApiError::badRequest('Şu an çevrimiçi cihaz yok; denetim için cihazların açık olması gerekir.');
            }
        }
        // Gizli (ayrıcalıklı kipte eklenmiş) cihazlar, ayrıcalıklı olmayan kullanıcı için YÖNETİLEMEZ: hiç seçilmemiş sayılır
        // (bkz. Core\PrivilegedMode). Böylece arayüz süzgecini aşan doğrudan istek de o cihaza iş kuyruğa atamaz; liste boşalırsa
        // aşağıdaki olağan "En az bir cihaz seçin" hatası döner — gizli cihazın varlığına dair ayırt edici bir yanıt oluşmaz.
        if ($deviceIds && !PrivilegedMode::active($user)) {
            $deviceIds = array_values(array_diff($deviceIds, PrivilegedMode::hiddenDeviceIds($deviceIds)));
        }
        if ($needsDevices && !$deviceIds) {
            throw ApiError::badRequest('En az bir cihaz seçin.');
        }
        if (in_array($type, ['password_verify', 'password_change'], true) && count($deviceIds) !== 1) {
            throw ApiError::badRequest('Yönetici parolası cihaz başına ayrı ayarlanır: tek cihaz seçin.');
        }
        if ($needsDevices && $deviceIds) {
            // Eklenti türünün hedef süzgeci (Core\JobTypes targets — ör. kaynak cihaz hedef olmaz).
            $deviceIds = JobTypes::targets($type, $deviceIds, $params);
            if (!$deviceIds) {
                throw ApiError::badRequest('Kaynak cihazdan başka en az bir hedef bilgisayar seçin.');
            }
        }
        ClientInstallAccount::check($type, $deviceIds, $params);
        if ($type === 'relay_start') {
            // Kaynak cihaz hedef olamaz: kendi ekranını kendine aktarmak anlamsız (görüntü döngüye girer).
            $deviceIds = array_values(array_diff($deviceIds, [$params['source_device_id']]));
            if (!$deviceIds) {
                throw ApiError::badRequest('Kaynak cihazdan başka en az bir hedef cihaz seçin.');
            }
        }

        $pdo = Db::pdo();
        $pdo->beginTransaction();
        $jobId = Db::value(
            'INSERT INTO jobs (type, title, params, created_by) VALUES (?, ?, ?::jsonb, ?) RETURNING id',
            [$type, $title, json_encode($params ?: new \stdClass(), JSON_UNESCAPED_UNICODE), $user['id']]
        );
        if ($needsDevices) {
            $added = Db::exec(
                'INSERT INTO job_targets (job_id, device_id) SELECT ?, id FROM devices WHERE id = ANY(?::int[])',
                [$jobId, '{' . implode(',', $deviceIds) . '}']
            );
            if ($added === 0) {
                $pdo->rollBack();
                throw ApiError::badRequest('Seçilen cihazlar bulunamadı.');
            }
        }
        Db::exec("SELECT pg_notify('ankamon_jobs', ?)", [(string) $jobId]);
        $pdo->commit();

        $logged = $type === 'action' ? Actions::redactParams($params)
            : (str_starts_with($type, 'removable_') ? RemovableBackupApi::redactJobParams($params) : $params); // parola denetim kaydına yazılmaz
        unset($logged['current'], $logged['new']);                               // (yönetici parolası görevleri)
        Audit::log($user, $request, 'job.create', $title, ['job_id' => $jobId, 'devices' => $deviceIds] + $logged);
        return ['id' => $jobId];
    }

    /** "Kullanıcı sil" ile asla silinmeyen cihaz hesapları (bkz. actionJob, actions/user-delete/run.sh). */
    private const UNDELETABLE_USERS = ['etapadmin', 'root'];

    /** "Hesabı kilitle" ile asla kilitlenmeyen cihaz hesapları; Ankamon'un bağlandığı hesaplar da (bkz. actionJob, actions/user-lock). */
    private const UNLOCKABLE_USERS = ['etapadmin', 'root'];

    /** Parolası ayrı yetkiyle ("devices.passwords.<hesap>") ayarlanabilen cihaz hesapları (bkz. create). */
    private const ADMIN_ACCOUNTS = ['etapadmin', 'root'];

    /** Kurtarma parolası params.new'da taşınır: denetim kaydına yazılmaz, görev bitince silinir (worker scrub). */
    private function sshRecoveryJob(Request $request, string $title): array
    {
        $phrase = (string) $request->input('passphrase', '');
        if (mb_strlen($phrase) < 12 || strlen($phrase) > 200 || preg_match('/[\x00-\x1f]/', $phrase)) {
            throw ApiError::badRequest('Kurtarma parolası en az 12 karakter olmalı.');
        }
        return ['devices.manage', $title, ['new' => $phrase], false];
    }

    private function actionJob(Request $request, array $user): array
    {
        $action = Actions::all()[(string) $request->input('action', '')]
            ?? throw ApiError::badRequest('Bilinmeyen işlem.');
        $values = Actions::values($action, (array) $request->input('values', []));
        if ($action['id'] === 'user-delete') {
            // Barikat: cihazın yönetici hesabı (ve root) hiçbir yoldan (sağ menü, Komut çalıştır listesi,
            // doğrudan API) silinemez — cihazda actions/user-delete/run.sh de aynı listeyi ayrıca reddeder.
            $names = preg_split('/[\s,]+/', strtolower((string) ($values['KULLANICILAR'] ?? '')), -1, PREG_SPLIT_NO_EMPTY);
            $blocked = array_values(array_intersect($names, self::UNDELETABLE_USERS));
            if ($blocked) {
                throw ApiError::badRequest(implode(', ', $blocked) . ' hesabı silinemez (cihaz yönetimi için korunur).');
            }
        }
        if (in_array($action['id'], ['user-settings-reset', 'user-settings-restore'], true)) {
            // Kullanıcı ayarlarını sıfırla / geri al: korunan hesaplara aynı barikat (cihazdaki run.sh de reddeder);
            // "Bütün kullanıcılar" seçilmediyse en az bir kullanıcı adı gerekir.
            $names = preg_split('/[\s,]+/', strtolower((string) ($values['KULLANICILAR'] ?? '')), -1, PREG_SPLIT_NO_EMPTY);
            if (($values['HEDEF'] ?? 'liste') !== 'hepsi') {
                if (!$names) {
                    throw ApiError::badRequest('Kullanıcı adı yazın ya da «Cihazdaki bütün kullanıcılar»ı seçin.');
                }
                $blocked = array_values(array_intersect($names, self::UNDELETABLE_USERS));
                if ($blocked) {
                    throw ApiError::badRequest(implode(', ', $blocked) . ' hesabının ayarlarına dokunulmaz (cihaz yönetimi için korunur).');
                }
            }
        }
        if ($action['id'] === 'user-lock') {
            // Aynı barikat kilitte (kullanıcı isteği 2026-12-03): yönetici hesapları ve Ankamon'un cihazlara bağlandığı
            // hesaplar (genel SSH kullanıcısı + cihaza özel giriş hesapları) kilitlenemez — kilitlenirse cihaz yönetilemez.
            // Cihazda actions/user-lock/run.sh de bunları ve UID 1000'in altını ayrıca reddeder.
            $names = preg_split('/[\s,]+/', strtolower((string) ($values['KULLANICILAR'] ?? '')), -1, PREG_SPLIT_NO_EMPTY);
            // Windows cihaz yönetici hesabı da korunur (kullanıcı isteği 2026-12-09; settings.windows_admin_access).
            $protected = array_merge(self::UNLOCKABLE_USERS, [strtolower((string) (Settings::get('ssh_access')['user'] ?? '') ?: 'root'),
                    mb_strtolower((string) (Settings::get('windows_admin_access')['user'] ?? '') ?: 'administrator')],
                array_column(Db::all("SELECT DISTINCT lower(login_user) AS u FROM device_ssh_trust WHERE login_user <> ''"), 'u'));
            $blocked = array_values(array_unique(array_intersect($names, $protected)));
            if ($blocked) {
                throw ApiError::badRequest(implode(', ', $blocked) . ' hesabı kilitlenemez (cihaz yönetimi için korunur).');
            }
        }
        if ($action['id'] === 'syslog-target') {
            // Log sunucusunu ayarla (kullanıcı isteği 2026-12-09): cihaz hedef adı çözemezse betik Ankamon'un bu bağlantıdaki
            // adresine düşer — yalnız hedef Ankamon'un kendi adıysa (başka bir log sunucusunun adı yerine Ankamon yazılmasın).
            // Adlar formda alan değil, betiğe ek ortam değişkeniyle gider (actions/syslog-target/run.sh).
            $name = Actions::serverName();
            $values['ANKAMON_NAMES'] = $name !== null ? "$name $name.local" : '';
        }
        // Eklentinin bu işleme bağladığı ek doğrulama (ör. TiHA adımı şemada var mı, ayarlar) — bkz. Actions::addJobCheck.
        [$values, $title, $osFilter] = Actions::checkJob($action, $values, $user);
        if ($action['id'] === 'sound-control') {
            // Görev başlığı ne yapıldığını söylesin (İşlemler/denetim kaydında "Ses kontrolü" tek başına anlaşılmıyor).
            $level = (int) ($values['DUZEY'] ?? 0);
            $title = match ($values['ISLEM'] ?? '') {
                'mute' => 'Sesi devre dışı bırak',
                'unmute' => 'Sesi etkinleştir',
                'set' => "Sesi ayarla: %$level",
                'down' => "Sesi kıs: $level puan",
                'limit' => "Sesi sınırla: en çok %$level",
                'unlimit' => 'Ses sınırını kaldır',
                'status' => 'Ses durumunu oku',
                default => throw ApiError::badRequest('Geçersiz ses işlemi.'),
            };
        }
        return [Actions::featureFor($action, $user), $title, ['action' => $action['id'], 'values' => $values] + $osFilter, true];
    }

    /**
     * Serbest komut. İşletim sistemine göre (kullanıcı isteği 2026-11-12; platforms/README.md): "commands" aile → komut
     * (linux/macos: bash, windows: PowerShell) — her cihaza kendi ailesinin komutu gider, komutu yazılmamış ailedeki cihaz
     * atlanır. Eski tek "command" yalnız bash kabuklu ailelere (Linux/macOS) gider.
     */
    private function commandJob(Request $request): array
    {
        $commands = [];
        foreach ((array) $request->input('commands', []) as $family => $text) {
            $text = trim((string) $text);
            if ($text === '') {
                continue;
            }
            if (!in_array($family, ['linux', 'windows', 'macos'], true)) {
                throw ApiError::badRequest('Geçersiz işletim sistemi ailesi: ' . $family);
            }
            if (strlen($text) > 4000) {
                throw ApiError::badRequest('Komut çok uzun.');
            }
            $commands[$family] = $text;
        }
        $command = trim((string) $request->input('command', ''));
        if ($command === '' && !$commands) {
            throw ApiError::badRequest('Komut boş.');
        }
        if (strlen($command) > 4000) {
            throw ApiError::badRequest('Komut çok uzun.');
        }
        $params = $command !== '' ? ['command' => $command] : [];
        if ($commands) {
            $params['commands'] = $commands;
        }
        $title = $command !== '' ? $command : (string) reset($commands);
        return ['shell', mb_strimwidth($title, 0, 80, '…'), $params, true];
    }

    /** Kullanıcı adı cihazda betiğe gömülür: worker'daki accounts.USERNAME_RE ile AYNI kural. */
    private function loginJob(Request $request): array
    {
        $username = (string) $request->input('username', '');
        // Linux hesap adı ya da Windows yerel hesap adı (boşluk/Türkçe harf olabilir); worker hedefin ailesine göre ayrıca doğrular.
        if (!preg_match('/^[a-z_][a-z0-9_.-]{0,31}$/', $username)
            && (!preg_match('~^[^\x00-\x1f"/\\\[\]:;|=,+*?<>@]{1,64}$~u', $username) || trim($username) !== $username)) {
            throw ApiError::badRequest('Geçersiz kullanıcı adı.');
        }
        $params = ['username' => $username];
        // Windows: hesabın parolası yalnız bu görev boyunca params.new'da durur (denetim kaydına ve görev okumasına girmez,
        // worker görev bitince siler) — bkz. ext/windows/session/login.ps1.
        $password = (string) $request->input('password', '');
        if ($password !== '') {
            if (strlen($password) > 128 || preg_match('/[\x00-\x1f\x7f]/', $password)) {
                throw ApiError::badRequest('Parola en çok 128 karakter olabilir ve denetim karakteri içeremez.');
            }
            $params['new'] = $password;
        }
        return ['devices.login', "Oturum aç: $username", $params, true];
    }

    /** logout/lock: kullanıcı adı boş (= cihazdaki etkin oturum) ya da loginJob ile AYNI kurala uyan bir ad; Windows hesap adı da
     *  (boşluk ve Türkçe harf olabilir — kullanıcı isteği 2026-12-10). Ad cihaza betiğe gömülmeden gider: worker hedefin
     *  ailesine göre ayrıca doğrular (Linux accounts.USERNAME_RE, Windows session_family.WINDOWS_NAME_RE). */
    private function sessionJob(Request $request, string $title): array
    {
        $username = (string) $request->input('username', '');
        if ($username === '') {
            return ['devices.login', $title, [], true];
        }
        if (!preg_match('/^[a-z_][a-z0-9_.-]{0,31}$/', $username)
            && (!preg_match('~^[^\x00-\x1f"/\\\[\]:;|=,+*?<>@]{1,64}$~u', $username) || trim($username) !== $username)) {
            throw ApiError::badRequest('Geçersiz kullanıcı adı.');
        }
        return ['devices.login', "$title: $username", ['username' => $username], true];
    }

    /** Yayın adı cihazdaki RTSP adresine girer: worker executor/cast.STREAM_RE ve MediaMTX okuma kuralıyla AYNI. */
    private function castJob(Request $request): array
    {
        $stream = (string) $request->input('stream', '');
        if (!preg_match('/^c-[A-Za-z0-9]{24,64}$/', $stream)) {
            throw ApiError::badRequest('Geçersiz yayın adı.');
        }
        $audio = (bool) $request->input('audio', false);
        // Sesli yansıtmada cihaz çıkışının geçici düzeyi (0-100); boş/null = cihazın düzeyine dokunma.
        $volume = $request->input('volume');
        $volume = $audio && $volume !== null && $volume !== '' ? max(0, min(100, (int) $volume)) : null;
        $title = 'Ekranı yansıt' . ($audio ? ' (sesli' . ($volume !== null ? ", ses %$volume" : '') . ')' : '');
        return ['cast', $title, ['stream' => $stream, 'audio' => $audio, 'volume' => $volume], true];
    }

    private function castVolumeJob(Request $request): array
    {
        $volume = $request->input('volume');
        if (!is_numeric($volume)) {
            throw ApiError::badRequest('Ses düzeyi verilmedi.');
        }
        $volume = max(0, min(100, (int) $volume));
        return ['cast', "Yansıtma ses düzeyi: %$volume", ['volume' => $volume], true];
    }

    /** Adres betiğe gömülür: worker open_url.URL_RE ile AYNI kural. */
    private function openUrlJob(Request $request): array
    {
        $url = trim((string) $request->input('url', ''));
        if (!preg_match('~^https?://[^\s"\'`<>\\\\]{1,2000}$~', $url)) {
            throw ApiError::badRequest('Adres http:// ya da https:// ile başlamalı, boşluk ve tırnak içermemeli.');
        }
        return ['screen.web', 'Web sitesi aç: ' . mb_strimwidth($url, 0, 80, '…'), ['url' => $url], true];
    }

    /** Klavye/fare/dokunmatik kilidi: aygıt ve yön (bkz. worker executor/inputlock.py). */
    private function inputLockJob(Request $request): array
    {
        $device = (string) $request->input('device', '');
        $names = ['keyboard' => 'Klavye', 'mouse' => 'Fare', 'touch' => 'Dokunmatik'];
        if (!isset($names[$device])) {
            throw ApiError::badRequest('Geçersiz aygıt.');
        }
        $lock = (bool) $request->input('lock', true);
        return ['screen.input', $names[$device] . ($lock ? ' kilitle' : ' kilidini aç'), ['device' => $device, 'lock' => $lock], true];
    }

    /** Ekran aktarımı: görev hedefleri gösterecek cihazlar; yayın adı burada üretilir (MediaMTX okuma/yazma kuralı r-…). */
    private function relayJob(Request $request): array
    {
        $source = (int) $request->input('source_device_id', 0);
        $device = Db::one("SELECT id, COALESCE(NULLIF(label, ''), hostname, host(ip)) AS name, online FROM devices WHERE id = ?", [$source])
            ?? throw ApiError::badRequest('Kaynak cihaz bulunamadı.');
        if (!$device['online']) {
            throw ApiError::badRequest('Kaynak cihaz çevrimdışı.');
        }
        return ['screen.relay', 'Ekranı aktar: ' . $device['name'],
            ['source_device_id' => $source, 'stream' => 'r-' . bin2hex(random_bytes(16))], true];
    }

    /**
     * Cihaza özel yönetici parolası: doğrulama ya da değiştirme. Parolalar görev parametresinde yalnız görev bitene
     * dek durur (runner siler), denetim kaydına ve görev okumasına girmez.
     */
    private function adminPasswordJob(Request $request, bool $change): array
    {
        $account = (string) $request->input('account', '');
        if (!in_array($account, self::ADMIN_ACCOUNTS, true)) {
            throw ApiError::badRequest('Geçersiz hesap.');
        }
        $current = (string) $request->input('current', '');
        $new = (string) $request->input('new', '');
        foreach ([$current, $new] as $value) {
            if (strlen($value) > 128 || preg_match('/[\x00-\x1f\x7f]/', $value)) {
                throw ApiError::badRequest('Parola en çok 128 karakter olabilir ve denetim karakteri içeremez.');
            }
        }
        if ($change) {
            if ($new === '' || $new !== trim($new)) {
                throw ApiError::badRequest('Yeni parola boş olamaz, boşlukla başlayıp bitemez.');
            }
            return ['devices.passwords', "Yönetici parolasını değiştir: $account", ['account' => $account, 'current' => $current, 'new' => $new], true];
        }
        if ($current === '') {
            throw ApiError::badRequest('Mevcut parolayı girin.');
        }
        return ['devices.passwords', "Mevcut parolayı doğrula: $account", ['account' => $account, 'current' => $current], true];
    }

    /** Taranacak anomali türleri: yalnız anlık taranabilenler (AnomaliesApi::scannable). */
    private function anomalyScanJob(Request $request): array
    {
        $known = AnomaliesApi::scannable();
        $kinds = array_values(array_intersect(array_keys($known),
            array_map('strval', (array) $request->input('kinds', []))));
        if (!$kinds) {
            throw ApiError::badRequest('En az bir anomali türü seçin.');
        }
        $labels = implode(', ', array_map(static fn(string $k) => $known[$k]['label'], $kinds));
        return ['anomalies', "Anomali taraması: $labels", ['kinds' => $kinds], true];
    }

    /** Kullanıcı adı cihazda betiğe gömülür: loginJob ve worker accounts.USERNAME_RE ile AYNI kural. */
    private function backupJob(Request $request): array
    {
        $usernames = $request->input('usernames', []);
        if (!is_array($usernames) || !$usernames || count($usernames) > 200) {
            throw ApiError::badRequest('Yedeklenecek hesap seçilmedi.');
        }
        foreach ($usernames as $username) {
            if (!is_string($username) || !preg_match('/^[a-z_][a-z0-9_.-]{0,31}$/', $username)) {
                throw ApiError::badRequest('Geçersiz kullanıcı adı.');
            }
        }
        $usernames = array_values(array_unique($usernames));
        $shown = implode(', ', array_slice($usernames, 0, 5)) . (count($usernames) > 5 ? ' …' : '');
        return ['devices.backup', "Yedekle: $shown ev dizini", ['usernames' => $usernames], true];
    }

    /** Dosyanın içeriği (hesap, güvenlik denetimleri) worker'da doğrulanır (bkz. executor/home_restore.py). */
    private function restoreJob(Request $request): array
    {
        $token = (string) $request->input('token', '');
        if (!preg_match('/^[0-9a-f]{32}$/', $token)) {
            throw ApiError::badRequest('Geçersiz yedek dosyası.');
        }
        $username = (string) $request->input('username', '');
        if (!preg_match('/^[a-z_][a-z0-9_.-]{0,31}$/', $username)) {
            throw ApiError::badRequest('Geçersiz kullanıcı adı.');
        }
        return ['devices.restore', "Geri al: $username", ['token' => $token, 'overwrite' => (bool) $request->input('overwrite', false)], true];
    }
}
