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

use Ankamon\Api;

// [METOD, yol, [sınıf, metot], erişim] — erişim için bkz. Core\Router.
return [
    ['GET',    '/api/health',            [Api\HealthApi::class, 'health'],     'public'],
    ['GET',    '/api/surum-damgasi',     [Api\HealthApi::class, 'surumDamgasi'], 'user'],
    // Ankamon simgesi → geliştiriciye anonim mesaj (ntfy ankamon-iletisim; bkz. DeveloperContactApi).
    ['POST',   '/api/developer-contact', [Api\DeveloperContactApi::class, 'send'], 'user'],
    // Giriş ekranı durum satırı: yalnız sayılar (bkz. LoginStatusApi).
    ['GET',    '/api/login-theme',       [Api\LoginStatusApi::class, 'theme'],  'public'],
    ['GET',    '/api/login-status',      [Api\LoginStatusApi::class, 'status'], 'public'],

    ['POST',   '/api/auth/login',        [Api\AuthApi::class, 'login'],        'public'],
    ['POST',   '/api/auth/logout',       [Api\AuthApi::class, 'logout'],       'public'],
    ['GET',    '/api/auth/me',           [Api\AuthApi::class, 'me'],           'user'],
    ['POST',   '/api/auth/password',     [Api\AuthApi::class, 'password'],     'user'],
    ['PUT',    '/api/auth/theme',        [Api\AuthApi::class, 'theme'],        'user'],
    ['PUT',    '/api/auth/nav-order',    [Api\AuthApi::class, 'navOrder'],     'user'],
    ['PUT',    '/api/auth/screen-order', [Api\AuthApi::class, 'screenOrder'],  'user'],
    ['PUT',    '/api/auth/prefs',        [Api\AuthApi::class, 'prefs'],        'user'],
    // Ekran izleme KVKK bildirimi onayı (göç 128; yalnız kendi kaydı, işleyici 'screen' ister — bkz. PrivacyNoticeApi).
    ['PUT',    '/api/auth/privacy-notice', [Api\PrivacyNoticeApi::class, 'save'], 'user'],
    // Profil ve oturum kilidi (kullanıcı isteği 2026-11-27, bkz. Core\SessionLock): 'locked' = kilitliyken de çalışır.
    ['GET',    '/api/auth/lock',         [Api\ProfileApi::class, 'lockState'], 'locked'],
    ['POST',   '/api/auth/lock',         [Api\ProfileApi::class, 'lock'],      'locked'],
    ['POST',   '/api/auth/unlock',       [Api\ProfileApi::class, 'unlock'],    'locked'],
    // Ayrıcalıklı kip ("godmode"; bkz. Api\PrivilegedApi, Core\PrivilegedMode, göç 105). Sır doğrulaması sunucuda; durum
    // oturuma bağlı. unlock/lock her oturumda; secret yalnız sistem sahibi (içeride denetlenir).
    ['GET',    '/api/privileged',        [Api\PrivilegedApi::class, 'status'], 'user'],
    ['POST',   '/api/privileged/unlock', [Api\PrivilegedApi::class, 'unlock'], 'user'],
    ['POST',   '/api/privileged/lock',   [Api\PrivilegedApi::class, 'lock'],   'user'],
    ['POST',   '/api/privileged/secret', [Api\PrivilegedApi::class, 'setSecret'], 'admin'],
    ['GET',    '/api/auth/profile',      [Api\ProfileApi::class, 'show'],      'user'],
    ['PATCH',  '/api/auth/profile',      [Api\ProfileApi::class, 'update'],    'user'],
    ['GET',    '/api/auth/profile/sessions', [Api\ProfileApi::class, 'sessions'], 'user'],
    ['GET',    '/api/auth/grafana',      [Api\AuthApi::class, 'grafana'],      'public'],
    ['GET',    '/api/auth/shell',        [Api\AuthApi::class, 'shell'],        'public'],
    ['GET',    '/api/auth/hostshell',    [Api\AuthApi::class, 'hostShell'],   'public'],
    ['GET',    '/api/auth/devproxy',     [Api\DeviceWebProxyApi::class, 'proxyAuth'], 'public'],
    ['GET',    '/api/auth/screen',       [Api\AuthApi::class, 'screen'],       'public'],
    ['GET',    '/api/auth/cast',         [Api\AuthApi::class, 'cast'],         'public'],
    ['GET',    '/api/auth/taskmgr',      [Api\AuthApi::class, 'taskmgr'],      'public'],
    ['GET',    '/api/auth/chat',         [Api\AuthApi::class, 'chat'],         'public'],
    // Yansıtma penceresinin tüketim tablosu: yayını okuyan cihazların aldığı veri (MediaMTX API'si).
    ['GET',    '/api/cast/stats',        [Api\CastApi::class, 'stats'],        'cast'],
    ['GET',    '/api/auth/filemanager',  [Api\AuthApi::class, 'filemanager'],  'public'],
    ['GET',    '/api/auth/home-restore', [Api\AuthApi::class, 'homeRestore'],  'public'],
    ['GET',    '/api/auth/dirpicker',    [Api\AuthApi::class, 'dirpicker'],    'public'],

    ['GET',    '/api/dashboard',         [Api\DashboardApi::class, 'summary'], 'dashboard'],

    ['GET',    '/api/devices',            [Api\DevicesApi::class, 'index'],      'devices'],
    ['POST',   '/api/devices',            [Api\DevicesApi::class, 'create'],     'devices.manage'],
    // Yönetilemeyen cihazın katılımı (kullanıcı isteği 2026-11-24): süreli kod + cihazda tek komutla çekilen betik.
    // Kısa adres nginx'te /k/<kod> → script, /k/<kod>/done → done (düz HTTP; kod sorgu parametresinde — {id} yalnız sayı).
    // Genel bakış ▸ Öneriler (kullanıcı isteği 2026-11-24): kurallar Api/RecommendationsApi::RULES; her öneri kendi yetkisine bakar.
    ['GET',    '/api/recommendations',    [Api\RecommendationsApi::class, 'index'], 'dashboard'],
    ['GET',    '/api/enroll',             [Api\EnrollApi::class, 'status'],      'user'],
    ['POST',   '/api/enroll',             [Api\EnrollApi::class, 'create'],      'user'],
    // «İstemci kur & güncelle» öncesi: seçilen Windows'lar için yönetici hesabı gerekiyor mu, tanımlı mı (kullanıcı isteği 2026-12-24).
    ['POST',   '/api/enroll/account',     [Api\EnrollApi::class, 'account'],     'devices.enroll'],
    ['PUT',    '/api/enroll/account',     [Api\EnrollApi::class, 'saveAccount'], 'settings.accounts.manage'],
    ['POST',   '/api/enroll/revoke',      [Api\EnrollApi::class, 'revoke'],      'user'],
    // «Ankamon istemcisi ekle» ▸ Seçili cihazlar (kullanıcı isteği 2026-12-24): hedefleri hazırlar, güveni onaylar.
    ['POST',   '/api/enroll/targets',     [Api\EnrollApi::class, 'targets'],     'user'],
    // Giriş ekranı ▸ İstemci ekle: kullanıcı adı da sorulsun mu (kullanıcı isteği 2026-12-25), komutu üretme.
    ['GET',    '/api/enroll/login',       [Api\EnrollApi::class, 'loginForm'],  'public'],
    ['POST',   '/api/enroll/login',       [Api\EnrollApi::class, 'createFromLogin'], 'public'],
    // Giriş ekranı İstemci ekle penceresinin canlı izlemesi (kullanıcı isteği 2026-12-07): yalnız izleme değeriyle (göç 088).
    ['POST',   '/api/enroll/login/watch', [Api\EnrollApi::class, 'loginWatch'], 'public'],
    ['GET',    '/api/enroll/text',        [Api\EnrollApi::class, 'textEnroll'],  'public'],
    ['POST',   '/api/enroll/text',        [Api\EnrollApi::class, 'textEnroll'],  'public'],
    ['GET',    '/api/enroll/script',      [Api\EnrollApi::class, 'script'],      'public'],
    // SSH güveni: onay bekleyen cihazlar, kimlik ve anahtar durumu (kullanıcı isteği 2026-11-30).
    ['GET',    '/api/ssh-trust',          [Api\SshTrustApi::class, 'index'],    'settings.trust'],
    ['POST',   '/api/ssh-trust/requests/{id}/approve', [Api\SshTrustApi::class, 'approve'], 'settings.trust.manage'],
    ['POST',   '/api/ssh-trust/requests/{id}/reject',  [Api\SshTrustApi::class, 'reject'],  'settings.trust.manage'],
    ['POST',   '/api/ssh-trust/devices',  [Api\SshTrustApi::class, 'devices'],  'settings.trust.manage'],
    ['POST',   '/api/ssh-trust/devices/{id}/reveal', [Api\SshTrustApi::class, 'reveal'], 'admin'],
    // Cihaza özel uzak kullanıcı adı/parola (Cihaz ayrıntıları) ve sahibin açık arayüzüne yeni istemci bildirimi (2026-12-01).
    ['GET',    '/api/ssh-trust/devices/{id}/login', [Api\SshTrustApi::class, 'login'],    'settings.trust'],
    ['POST',   '/api/ssh-trust/login',    [Api\SshTrustApi::class, 'saveLogin'], 'settings.trust.manage'],
    ['GET',    '/api/ssh-trust/feed',     [Api\SshTrustApi::class, 'feed'],     'admin'],
    ['POST',   '/api/enroll/done',        [Api\EnrollApi::class, 'done'],        'public'],
    ['GET',    '/api/devices/{id}',       [Api\DevicesApi::class, 'show'],       'devices'],
    ['PATCH',  '/api/devices/{id}',       [Api\DevicesApi::class, 'update'],     'devices.manage'],
    ['DELETE', '/api/devices/{id}',       [Api\DevicesApi::class, 'delete'],     'devices.manage'],
    ['GET',    '/api/devices/{id}/shell', [Api\DevicesApi::class, 'shell'],      'shell'],
    // Yönetilemeyen cihazda kullanıcının yazdığı ad ve parolayla web terminali (kullanıcı isteği 2026-12-29); parola buraya gelmez.
    ['POST',   '/api/devices/{id}/shell', [Api\DevicesApi::class, 'shellManual'], 'shell'],
    ['GET',    '/api/devices/{id}/filemanager', [Api\DevicesApi::class, 'filemanager'], 'filemanager'],
    // İstemciyi kaldır onay penceresi (kullanıcı isteği 2026-12-10; göç 096): seçilen cihazlar ve kaldırılabilecek maddeler.
    // İşin kendisi POST /api/jobs {type: 'client_unenroll'} (aynı yetki — JobsApi::spec).
    ['GET',    '/api/client-unenroll',    [Api\ClientUnenrollApi::class, 'index'], 'devices.unenroll'],

    // Ağ envanteri (sol menü "Ağ") — bkz. NetworkApi, worker/ankamon/netscan.
    ['GET',    '/api/network',               [Api\NetworkApi::class, 'index'],          'network'],
    ['GET',    '/api/network/state',         [Api\NetworkApi::class, 'state'],          'network'],
    // Varlık silme (cihaz kaydı + ağ envanteri birlikte) ve log/ölçüm temizliğinin ilerlemesi: yetki satır başına, Core\AssetRemoval.
    ['POST',   '/api/assets/removals',       [Api\AssetRemovalApi::class, 'remove'],   'user'],
    ['GET',    '/api/assets/removals',       [Api\AssetRemovalApi::class, 'progress'], 'user'],
    ['GET',    '/api/network/devices',       [Api\NetworkApi::class, 'devices'],        'network'],
    ['POST',   '/api/network/devices',       [Api\NetworkApi::class, 'createDevice'],   'network.manage'],
    ['DELETE', '/api/network/devices',       [Api\NetworkApi::class, 'deleteDevices'],  'network.manage'],
    ['PATCH',  '/api/network/devices/{id}',  [Api\NetworkApi::class, 'updateDevice'],   'network.manage'],
    // Fiziksel konum hazır değer listesi (Cihaz ayrıntıları — Varlıklar ve Akıllı Tahtalar'dan açılır).
    ['GET',    '/api/network/locations',     [Api\NetworkApi::class, 'locations'],      'user'],
    // Varlıklar ▸ Web arayüzünü aç: aynı ağ → doğrudan adres, değilse konteyner vekili (bkz. Api\DeviceWebProxyApi).
    ['POST',   '/api/network/devices/{id}/web', [Api\DeviceWebProxyApi::class, 'open'], 'network'],
    ['GET',    '/api/network/devices/{id}/presence', [Api\PresenceApi::class, 'asset'], 'network'],
    ['PATCH',  '/api/network/networks/{id}', [Api\NetworkApi::class, 'updateNetwork'],  'network.manage'],
    ['DELETE', '/api/network/networks/{id}', [Api\NetworkApi::class, 'deleteNetwork'],  'network.manage'],
    // Varlık grupları (Ağ ▸ Varlıklar ▸ <grup>) — bkz. Api\NetDeviceGroupsApi.
    ['GET',    '/api/network/groups',        [Api\NetDeviceGroupsApi::class, 'deviceGroups'],      'network'],
    ['POST',   '/api/network/groups',        [Api\NetDeviceGroupsApi::class, 'createDeviceGroup'], 'network.manage'],
    ['PATCH',  '/api/network/groups/{id}',   [Api\NetDeviceGroupsApi::class, 'updateDeviceGroup'], 'network.manage'],
    ['DELETE', '/api/network/groups/{id}',   [Api\NetDeviceGroupsApi::class, 'deleteDeviceGroup'], 'network.manage'],
    // Aynı adla silinmiş grubun yetkisi düşen kullanıcıları (Grup oluştur «yetkileri geri ver» sorusu); yetkileri yönetici düzenler.
    ['GET',    '/api/network/groups/lost-grants', [Api\NetDeviceGroupsApi::class, 'lostGrants'], 'admin'],
    ['POST',   '/api/network/scan',         [Api\NetworkApi::class, 'scan'],           'network.manage'],
    ['POST',   '/api/network/ping',          [Api\NetworkApi::class, 'ping'],           'network.manage'],
    // Ağlar ▸ Hız testi: bütün arabirimlerin L2 hızı + internet gecikme/indirme/yükleme (kullanıcı isteği 2026-12-14).
    ['GET',    '/api/network/speedtest',     [Api\SpeedTestApi::class, 'status'],       'network.manage'],
    ['POST',   '/api/network/speedtest',     [Api\SpeedTestApi::class, 'start'],        'network.manage'],
    ['GET',    '/api/network/speedtest/history', [Api\SpeedTestApi::class, 'history'], 'network.manage'],

    ['GET',    '/api/logs',              [Api\LogsApi::class, 'index'],        'logs.system'],
    ['GET',    '/api/command-logs',      [Api\CommandLogApi::class, 'index'],  'logs.command'],
    ['GET',    '/api/device-sessions',    [Api\SessionsApi::class, 'index'],    'logs'],
    ['GET',    '/api/device-uptime',      [Api\UptimeApi::class, 'index'],      'logs'],
    // Ağ tarayıcısından çevrim içi aralıkları (zaman çizelgesindeki ince bar — bkz. Api\PresenceApi).
    ['GET',    '/api/device-presence',    [Api\PresenceApi::class, 'index'],    'logs'],
    // Oturumlar ▸ Kullanımlar, Kullanım sıralaması: en uzun oturum süresi sıralamaları (bkz. SessionLeagueApi).
    ['GET',    '/api/session-league',    [Api\SessionLeagueApi::class, 'index'], 'logs'],
    // Oturumlar ▸ Kullanımlar, Teneffüsler: ders aralarında açık kalan cihazlar (bkz. BreakLeagueApi).
    ['GET',    '/api/break-league',      [Api\BreakLeagueApi::class, 'index'], 'logs'],
    // Bu sıralamaların dışında bırakılan kullanıcı/cihazlar (bkz. LeagueExclusionsApi).
    ['GET',    '/api/league-exclusions', [Api\LeagueExclusionsApi::class, 'index'], 'logs'],
    ['PUT',    '/api/league-exclusions', [Api\LeagueExclusionsApi::class, 'update'], 'leagues.exclude'],
    // Cihazlar ▸ Anomaliler (bkz. AnomaliesApi, worker/ankamon/anomaly).
    ['GET',    '/api/anomalies',         [Api\AnomaliesApi::class, 'index'],   'anomalies'],
    // Cihaz sağlığı ▸ Yardım ▸ Denetim türleri: tür ayarları (sıklık, düzey, anlık taranır) ve SSH denetimi aralığı.
    ['PUT',    '/api/anomaly-kinds',     [Api\AnomaliesApi::class, 'updateKind'], 'anomalies.kinds.manage'],
    // Denetim türleri ▸ Açık kalan cihaz: denetlenecek varlıklar (dışlama listesi) ve etkinlik — bütün ağın varlık listesini verir
    // ve bütün tesisi etkiler: Denetim türleri «Yönetir» + varlık erişimi kısıtsız (işleyicide; bkz. AfterHoursWatchApi).
    ['GET',    '/api/after-hours-watch', [Api\AfterHoursWatchApi::class, 'show'],   'anomalies.kinds.manage'],
    ['PUT',    '/api/after-hours-watch', [Api\AfterHoursWatchApi::class, 'update'], 'anomalies.kinds.manage'],
    ['PUT',    '/api/diagnose/interval', [Api\DiagnoseApi::class, 'setInterval'], 'anomalies.kinds.manage'],
    // Cihaz sağlığı ▸ Durum: sürekli izleme + SSH denetimi bulguları tek biçimde (yetki içeride: anomalies / diagnose).
    ['GET',    '/api/device-health',      [Api\DeviceHealthApi::class, 'index'], 'user'],
    ['DELETE', '/api/device-sessions',    [Api\SessionsApi::class, 'delete'],   'sessions.manage'],
    ['DELETE', '/api/device-hosts',       [Api\SessionsApi::class, 'deleteHost'], 'sessions.hosts'],
    ['GET',    '/api/logs/stats',        [Api\LogStatsApi::class, 'stats'],    'diskusage'],
    ['DELETE', '/api/logs',              [Api\LogStatsApi::class, 'delete'],   'logs.manage'],
    // Loglar grid'inden dışlanan (önemsiz) mesajlar — kayıt silinmez, grid'de herkes için gizlenir.
    ['GET',    '/api/log-exclusions',    [Api\LogExclusionsApi::class, 'index'],  'logs.system'],
    ['GET',    '/api/log-exclusions/preview', [Api\LogExclusionsApi::class, 'preview'], 'logs.exclude'],
    ['POST',   '/api/log-exclusions',    [Api\LogExclusionsApi::class, 'create'], 'logs.exclude'],
    ['DELETE', '/api/log-exclusions',    [Api\LogExclusionsApi::class, 'delete'], 'logs.exclude'],
    // Disk kullanımı penceresinin sensör / görev kuyruğu / yedek / log kuyruğu sekmeleri (log sekmeleri yukarıdaki iki rota).
    // Görme 'diskusage', silme ve dışa aktarma 'logs.manage' (Disk kullanımı «Yönetir» — kullanıcı isteği 2026-12-10).
    ['GET',    '/api/storage/metrics',   [Api\MetricStatsApi::class, 'stats'], 'diskusage'],
    ['DELETE', '/api/storage/metrics',   [Api\MetricStatsApi::class, 'delete'], 'logs.manage'],
    ['GET',    '/api/storage/jobs',      [Api\JobStatsApi::class, 'stats'],    'diskusage'],
    ['DELETE', '/api/storage/jobs',      [Api\JobStatsApi::class, 'delete'],   'logs.manage'],
    ['GET',    '/api/storage/diagnose',  [Api\JobStatsApi::class, 'diagnoseStats'], 'diskusage'],
    ['DELETE', '/api/storage/diagnose',  [Api\JobStatsApi::class, 'diagnoseDelete'], 'logs.manage'],
    ['GET',    '/api/screenshots',       [Api\ScreenshotsApi::class, 'index'], 'logs'],
    ['GET',    '/api/screenshots/{id}/image', [Api\ScreenshotsApi::class, 'image'], 'logs'],
    // Ekran ▸ Ekran görüntüsü al (kullanıcı isteği 2026-12-10): görev bitince alınan görüntüler izleyicide açılır, indirilir /
    // panoya kopyalanır. Görevi başlatan (ya da yönetici) yalnız o görevin görüntülerini 'logs' yetkisi olmasa da görür —
    // canlı ekranı izleyebilen kişinin kendi aldığı kare (bkz. ScreenshotsApi::ofJob).
    ['GET',    '/api/jobs/{id}/screenshots', [Api\ScreenshotsApi::class, 'ofJob'], 'screen.screenshot'],
    ['GET',    '/api/jobs/{id}/screenshots/{shot}/image', [Api\ScreenshotsApi::class, 'jobImage'], 'screen.screenshot'],
    ['DELETE', '/api/screenshots/{id}',  [Api\ScreenshotsApi::class, 'deleteOne'], 'logs.manage'],
    ['GET',    '/api/storage/screenshots', [Api\ScreenshotsApi::class, 'stats'], 'diskusage'],
    ['DELETE', '/api/storage/screenshots', [Api\ScreenshotsApi::class, 'delete'], 'logs.manage'],
    ['GET',    '/api/chat/messages',     [Api\ChatApi::class, 'messages'],     'logs'],
    ['GET',    '/api/storage/chat',      [Api\ChatApi::class, 'stats'],        'diskusage'],
    ['DELETE', '/api/storage/chat',      [Api\ChatApi::class, 'delete'],       'logs.manage'],
    ['GET',    '/api/session-activity',  [Api\SessionActivityApi::class, 'index'], 'logs'],
    // Alt çubuk ▸ SSH paneli: Ankamon'un dışarıya açtığı SSH bağlantıları ve komutları (canlı, yalnız yönetici).
    ['GET',    '/api/ssh-activity',      [Api\SshActivityApi::class, 'index'], 'admin'],
    ['GET',    '/api/ssh-activity/output', [Api\SshActivityApi::class, 'output'], 'admin'],
    ['GET',    '/api/ssh-activity/connections', [Api\SshActivityApi::class, 'connections'], 'admin'],
    ['GET',    '/api/ssh-activity/traffic', [Api\SshActivityApi::class, 'traffic'], 'admin'],
    ['GET',    '/api/storage/session-activity', [Api\SessionActivityApi::class, 'stats'], 'diskusage'],
    ['DELETE', '/api/storage/session-activity', [Api\SessionActivityApi::class, 'delete'], 'logs.manage'],
    ['GET',    '/api/ntfy',              [Api\NtfyApi::class, 'index'],        'anomalies.notify'],
    ['PUT',    '/api/ntfy/config',       [Api\NtfyApi::class, 'saveConfig'],   'anomalies.notify.manage'],
    ['POST',   '/api/ntfy/rules',        [Api\NtfyApi::class, 'createRule'],   'anomalies.notify.manage'],
    ['PUT',    '/api/ntfy/rules/{id}',   [Api\NtfyApi::class, 'updateRule'],   'anomalies.notify.manage'],
    ['DELETE', '/api/ntfy/rules/{id}',   [Api\NtfyApi::class, 'deleteRule'],   'anomalies.notify.manage'],
    ['DELETE', '/api/ntfy/messages',     [Api\NtfyApi::class, 'deleteMessages'], 'anomalies.notify.manage'],
    ['GET',    '/api/storage/ntfy',      [Api\NtfyApi::class, 'stats'],        'diskusage'],
    ['DELETE', '/api/storage/ntfy',      [Api\NtfyApi::class, 'deleteMessages'], 'logs.manage'],
    ['GET',    '/api/storage/backups',   [Api\BackupStatsApi::class, 'stats'], 'diskusage'],
    ['DELETE', '/api/storage/backups',   [Api\BackupStatsApi::class, 'delete'], 'logs.manage'],
    // Disk kullanımı ▸ İndir: satırın kapsamındaki veri (silmeyle aynı kapsam parametreleri; bkz. StorageExportApi).
    ['GET',    '/api/storage/export',    [Api\StorageExportApi::class, 'export'], 'logs.manage'],
    ['GET',    '/api/storage/policy',    [Api\StoragePolicyApi::class, 'policy'], 'diskusage'],
    ['GET',    '/api/storage/logqueue',  [Api\LogQueueStatsApi::class, 'stats'], 'diskusage'],
    ['DELETE', '/api/storage/logqueue',  [Api\LogQueueStatsApi::class, 'delete'], 'logs.manage'],
    ['GET',    '/api/activity',          [Api\ActivityApi::class, 'index'],    'user'],
    ['GET',    '/api/system/stats',      [Api\SystemApi::class, 'stats'],      'user'],
    // Alt çubuğun CPU/RAM/Disk/Ağ panellerine tıklanınca açılan kaynak kullanımı penceresi (kullanıcı isteği 2026-12-09):
    // süreçlerin komut satırları ve bağlantıların uzak uçları görünür — yalnız yönetici (bkz. Api/ServerUsageApi.php).
    ['GET',    '/api/system/usage/processes',  [Api\ServerUsageApi::class, 'processes'],  'admin'],
    ['GET',    '/api/system/usage/network',    [Api\ServerUsageApi::class, 'network'],    'admin'],
    ['GET',    '/api/system/usage/sensors',    [Api\ServerUsageApi::class, 'sensors'],    'admin'],
    ['GET',    '/api/system/usage/disk-space', [Api\ServerUsageApi::class, 'diskSpace'],  'admin'],
    ['POST',   '/api/system/usage/disk-space', [Api\ServerUsageApi::class, 'recomputeDiskSpace'], 'admin'],
    // Sistem menüsünün ekranları (eskiden yalnız yönetici; kullanıcı isteği 2026-12-10): sekme başına Görür (X) / Yönetir
    // (X.manage) — bkz. config/features.php. Servisler, zamanlanmış işler, veritabanı, yapılandırma, yedekler, eklentiler, kapat.
    // Sistem ▸ Yedekler: yedekleme planı, son sonuçlar, Şimdi al, veri depoları (bkz. BackupsApi).
    ['GET',    '/api/backups',           [Api\BackupsApi::class, 'index'],      'backups'],
    ['PUT',    '/api/backups/policy',    [Api\BackupsApi::class, 'update'],     'backups.manage'],
    ['POST',   '/api/backups/run',       [Api\BackupsApi::class, 'run'],        'backups.manage'],
    // Harici disk sekmesi (kullanıcı isteği 2026-12-30): takılı diskler ve diskteki yedekleme noktaları. Değiştirenler ve dosya adlarını
    // gösterenler ayrıca yalnız ankamon hesabına açık; diskten silenler parolasını yeniden sorar.
    ['GET',    '/api/backups/disks',                  [Api\BackupDisksApi::class, 'index'],     'backups'],
    ['POST',   '/api/backups/disks/scan',             [Api\BackupDisksApi::class, 'scan'],      'backups'],
    ['GET',    '/api/backups/disks/files',            [Api\BackupDisksApi::class, 'files'],     'backups.manage'],
    ['POST',   '/api/backups/disks',                  [Api\BackupDisksApi::class, 'create'],    'backups.manage'],
    ['PUT',    '/api/backups/disks/{id}',             [Api\BackupDisksApi::class, 'update'],    'backups.manage'],
    ['DELETE', '/api/backups/disks/{id}',             [Api\BackupDisksApi::class, 'remove'],    'backups.manage'],
    ['POST',   '/api/backups/disks/{id}/send',        [Api\BackupDisksApi::class, 'send'],      'backups.manage'],
    ['GET',    '/api/backups/disks/{id}/inventory',   [Api\BackupDisksApi::class, 'inventory'], 'backups.manage'],
    ['DELETE', '/api/backups/disks/{id}/inventory',   [Api\BackupDisksApi::class, 'delete'],    'backups.manage'],
    ['POST',   '/api/backups/disks/{id}/put-back',    [Api\BackupDisksApi::class, 'putBack'],   'backups.manage'],
    // Yedeğe dönüş, başka yerde kopya, şifreli indirme/yükleme (kullanıcı isteği 2026-12-29). «send» dışındakiler ayrıca yalnız ankamon
    // hesabına açık (RestoreOps::requireOwner); geri alınamayan ve sır gösterenler parolasını yeniden sorar.
    ['POST',   '/api/restore/phrase',      [Api\RestoreApi::class, 'phraseSave'],   'backups.manage'],
    ['POST',   '/api/restore/phrase/show', [Api\RestoreApi::class, 'phraseShow'],   'backups.manage'],
    ['PUT',    '/api/restore/target',      [Api\RestoreApi::class, 'targetSave'],   'backups.manage'],
    ['DELETE', '/api/restore/target',      [Api\RestoreApi::class, 'targetRemove'], 'backups.manage'],
    ['POST',   '/api/restore/send',        [Api\RestoreApi::class, 'send'],         'backups.manage'],
    ['POST',   '/api/restore/browse',      [Api\RestoreApi::class, 'browse'],       'backups.manage'],
    ['POST',   '/api/restore/folders',     [Api\RestoreApi::class, 'folders'],      'backups.manage'],
    ['POST',   '/api/restore/disks',       [Api\RestoreApi::class, 'disks'],        'backups.manage'],
    ['GET',    '/api/restore/hosts',       [Api\RestoreApi::class, 'hosts'],        'backups.manage'],
    ['POST',   '/api/restore/fetch',       [Api\RestoreApi::class, 'fetch'],        'backups.manage'],
    ['POST',   '/api/restore/package',     [Api\RestoreApi::class, 'package'],      'backups.manage'],
    ['GET',    '/api/restore/package',     [Api\RestoreApi::class, 'download'],     'backups.manage'],
    ['GET',    '/api/restore/upload',      [Api\RestoreApi::class, 'uploadState'],  'backups.manage'],
    ['PUT',    '/api/restore/upload',      [Api\RestoreApi::class, 'upload'],       'backups.manage'],
    ['POST',   '/api/restore/open',        [Api\RestoreApi::class, 'open'],         'backups.manage'],
    ['DELETE', '/api/restore/opened',      [Api\RestoreApi::class, 'dropOpened'],   'backups.manage'],
    ['POST',   '/api/restore/start',       [Api\RestoreApi::class, 'start'],        'backups.manage'],
    ['POST',   '/api/restore/cancel',      [Api\RestoreApi::class, 'cancel'],       'backups.manage'],
    ['GET',    '/api/system/overview',   [Api\SystemInfoApi::class, 'overview'], 'system.overview'],
    // Sistem ▸ Kapat (kullanıcı isteği 2026-12-09): kontrollü kapatma — önizleme, başlat, vazgeç (bkz. ShutdownApi, Core\Shutdown).
    ['POST',   '/api/system/host-shell', [Api\HostShellApi::class, 'open'],   'user'],
    ['GET',    '/api/system/shutdown',   [Api\ShutdownApi::class, 'preview'],   'system.shutdown'],
    ['POST',   '/api/system/shutdown',   [Api\ShutdownApi::class, 'start'],     'system.shutdown.manage'],
    ['POST',   '/api/system/shutdown/cancel', [Api\ShutdownApi::class, 'cancel'], 'system.shutdown.manage'],
    ['POST',   '/api/system/shutdown/skip-wait', [Api\ShutdownApi::class, 'skipWait'], 'system.shutdown.manage'],
    // Sistem ▸ Güncelle (kullanıcı isteği 2026-12-12): Ankamon ve eklentilerin yeni sürümü — durum, denetle, güncelle.
    // Asıl işi ana makinedeki yardımcı yapar (install.sh ankamon-update; bkz. Core\UpdateControl, Api\UpdateApi).
    ['GET',    '/api/system/update',     [Api\UpdateApi::class, 'status'],      'system.update'],
    ['POST',   '/api/system/update/check', [Api\UpdateApi::class, 'check'],     'system.update.manage'],
    ['POST',   '/api/system/update/helper', [Api\UpdateApi::class, 'installHelper'], 'system.update.manage'],
    ['POST',   '/api/system/update/run', [Api\UpdateApi::class, 'run'],         'system.update.manage'],
    ['GET',    '/api/system/services',   [Api\ServicesApi::class, 'index'],     'infra.services'],
    ['POST',   '/api/system/services',   [Api\ServicesApi::class, 'control'],   'infra.services.manage'],
    // Kullanıcı tanımlı zamanlanmış görevler (Sistem ▸ Zamanlanmış görevler ▸ Görevler/Sonuçlar; worker tasks/user_schedules.py).
    // Yönetici olmayan «Yönetir» yalnız kendisinin başlatabildiği türdeki satırı değiştirir (SchedulesApi::requireEditable).
    ['GET',    '/api/schedules',         [Api\SchedulesApi::class, 'index'],     'system.schedules'],
    ['POST',   '/api/schedules',         [Api\SchedulesApi::class, 'save'],      'system.schedules.manage'],
    // "Cihaz çevrimiçi olunca, bir kez" görevi (ör. Ahenk ▸ ETA Kayıt güncelle): görevi başlatabilen kullanıcıya açık.
    ['POST',   '/api/schedules/when-online', [Api\SchedulesApi::class, 'whenOnline'], 'actions'],
    // Kendi bıraktığı bekleyen görevler: Zamanlanmış görevler yetkisi olmayan da görür ve siler (yetki denetimi 2026-12-24).
    ['GET',    '/api/schedules/mine',      [Api\SchedulesApi::class, 'mine'],       'actions'],
    ['DELETE', '/api/schedules/mine/{id}', [Api\SchedulesApi::class, 'deleteMine'], 'actions'],
    ['PUT',    '/api/schedules/{id}/enabled', [Api\SchedulesApi::class, 'setEnabled'], 'system.schedules.manage'],
    ['POST',   '/api/schedules/{id}/run', [Api\SchedulesApi::class, 'runNow'],   'system.schedules.manage'],
    ['DELETE', '/api/schedules/{id}',    [Api\SchedulesApi::class, 'delete'],    'system.schedules.manage'],
    // Sistem görevleri (veritabanı bakımı, rutin yedekler — Core\SystemTasks): değiştirmek yalnız sistem sahibinde.
    ['PUT',    '/api/schedules/system',     [Api\SchedulesApi::class, 'systemSave'], 'system.schedules.manage'],
    ['POST',   '/api/schedules/system/run', [Api\SchedulesApi::class, 'systemRun'],  'system.schedules.manage'],
    ['GET',    '/api/system/database',   [Api\SystemInfoApi::class, 'database'], 'infra.database'],
    ['GET',    '/api/system/config',     [Api\SystemInfoApi::class, 'config'],   'infra.config'],
    ['GET',    '/api/system/software',   [Api\SoftwareApi::class, 'index'],   'infra.software'],
    ['GET',    '/api/metrics/latest',    [Api\MetricsApi::class, 'latest'],    'devices'],
    ['GET',    '/api/metrics/{id}/sensors', [Api\MetricsApi::class, 'sensors'], 'devices'],
    ['GET',    '/api/metrics/info',      [Api\MetricsInfoApi::class, 'info'],  'metrics'],
    ['GET',    '/api/metrics/coverage',  [Api\MetricsApi::class, 'coverage'], 'metrics'],

    ['GET',    '/api/actions',           [Api\ActionsApi::class, 'index'],     'user'],
    // Hazır komutu web terminalde uygula (cihaz başına tek satır; bkz. ActionsApi::terminal, ui/ssh/TerminalActions).
    ['POST',   '/api/actions/terminal',  [Api\ActionsApi::class, 'terminal'],  'shell'],
    ['GET',    '/api/platforms',         [Api\ActionsApi::class, 'platforms'], 'user'],
    ['GET',    '/api/diagnose',          [Api\DiagnoseApi::class, 'runs'],    'diagnose'],
    ['GET',    '/api/diagnose/latest',   [Api\DiagnoseApi::class, 'latest'],  'diagnose'],
    ['GET',    '/api/diagnose/{id}',     [Api\DiagnoseApi::class, 'show'],    'diagnose'],
    ['GET',    '/api/jobs',              [Api\JobsApi::class, 'index'],        'user'],
    ['POST',   '/api/jobs',              [Api\JobsApi::class, 'create'],       'user'],
    ['GET',    '/api/jobs/{id}',         [Api\JobsApi::class, 'show'],         'user'],
    ['GET',    '/api/home-backups/{id}', [Api\HomeBackupApi::class, 'download'], 'devices.backup'],
    // Yedekle/Geri al ▸ Taşınabilir Disk: kurulu servislerin ayarı (parolasız; bkz. Api/RemovableBackupApi.php).
    ['GET',    '/api/removable-backups', [Api\RemovableBackupApi::class, 'index'], 'devices.removable_backup'],
    ['GET',    '/api/jobs/{id}/events',  [Api\JobsApi::class, 'events'],       'user'],
    // Cihazlar ▸ Web sitesi aç ▸ Ön izle (kullanıcı isteği 2026-12-04): görevle aynı yetki; sunucu yalnız genel İnternet adreslerini
    // okur (SSRF koruması), page yalıtılmış (CSP sandbox, opak köken) HTML döndürür — bkz. Api/WebsitePreviewApi.php.
    ['GET',    '/api/website-preview/check', [Api\WebsitePreviewApi::class, 'check'], 'screen.web'],
    ['GET',    '/api/website-preview/page',  [Api\WebsitePreviewApi::class, 'page'],  'screen.web'],

    // Kullanıcı ekleyebilir (users.create, kullanıcı isteği 2026-12-07): yönetici olmayan yalnız kendi eklediklerini görür ve
    // kendinden fazla yetki veremez (UsersApi::enforceCreatorLimits); düzenleme ve silme yöneticide kalır.
    ['GET',    '/api/features',          [Api\UsersApi::class, 'features'],    'users.create'],
    ['GET',    '/api/users',             [Api\UsersApi::class, 'index'],       'users.create'],
    ['POST',   '/api/users',             [Api\UsersApi::class, 'create'],      'users.create'],
    ['PATCH',  '/api/users/{id}',        [Api\UsersApi::class, 'update'],      'admin'],
    ['DELETE', '/api/users/{id}',        [Api\UsersApi::class, 'delete'],      'admin'],
    // Kullanıcının kendi rolleri (kullanıcı isteği 2026-12-21, göç 125): Kullanıcı ekle penceresinde hazır rollerin yanında.
    // Kullanıcı ekleyebilen herkes kullanır; değiştirip silen rolü oluşturan ya da yönetici (UsersApi::canEditRole).
    ['GET',    '/api/user-roles',        [Api\UsersApi::class, 'roles'],       'users.create'],
    ['POST',   '/api/user-roles',        [Api\UsersApi::class, 'saveRole'],    'users.create'],
    ['DELETE', '/api/user-roles/{id}',   [Api\UsersApi::class, 'deleteRole'],  'users.create'],

    // Ayarlar: oturum yeter ama SettingsApi yalnız kullanıcının yetkili olduğu bölümleri döner/yazar (kullanıcı isteği 2026-12-22;
    // Core\SettingsAccess, "settings.*" atomları).
    ['GET',    '/api/settings',          [Api\SettingsApi::class, 'show'],     'user'],
    ['PUT',    '/api/settings',          [Api\SettingsApi::class, 'update'],   'user'],
    ['POST',   '/api/settings/interface', [Api\SettingsApi::class, 'setInterface'], 'settings.network.manage'],
    // Ayarlar ▸ Ağ: sunucunun bilgisayar adı (kullanıcı isteği 2026-11-26; host yardımcısı ankamon-hostctl).
    ['POST',   '/api/settings/hostname', [Api\SettingsApi::class, 'setHostname'], 'settings.network.manage'],
    // Ayarlar ▸ Ağ ▸ Bilgisayar adı: ağda adla bulunma durumu ve "Şimdi denetle" (kullanıcı isteği 2026-12-04).
    ['GET',    '/api/settings/name-status', [Api\SettingsApi::class, 'nameStatus'], 'settings.network'],
    ['POST',   '/api/settings/name-check',  [Api\SettingsApi::class, 'nameCheck'],  'settings.network.manage'],
    // Eklentiler (ext/<ad>): çekirdek adlarını bilmez, EXT_DIR taranır (bkz. Core\Extensions). Ad gövdede
    // taşınır; Router'daki {id} yalnız rakam eşlediğinden yola konmaz.
    ['GET',    '/api/extensions',          [Api\ExtensionsApi::class, 'list'],         'system.extensions'],
    ['GET',    '/api/extensions/active',   [Api\ExtensionsApi::class, 'active'],       'user'],
    // Eklentiye bağlı zamanlanmış görevler (kapatma/kaldırma uyarısı — kullanıcı isteği 2026-12-20).
    ['GET',    '/api/extensions/schedules', [Api\ExtensionsApi::class, 'schedules'],   'system.extensions'],
    ['PUT',    '/api/extensions/settings', [Api\ExtensionsApi::class, 'saveSettings'], 'system.extensions.manage'],
    ['POST',   '/api/extensions/stage',    [Api\ExtensionsApi::class, 'stage'],        'system.extensions.manage'],
    ['DELETE', '/api/extensions/stage',    [Api\ExtensionsApi::class, 'discard'],      'system.extensions.manage'],
    ['POST',   '/api/extensions/install',  [Api\ExtensionsApi::class, 'install'],      'system.extensions.manage'],
    ['DELETE', '/api/extensions',          [Api\ExtensionsApi::class, 'remove'],       'system.extensions.manage'],
    ['GET',    '/api/extensions/operation', [Api\ExtensionsApi::class, 'operation'],   'system.extensions'],
    // Wi-Fi Monitör "sabit" vericileri (sınıfın/okulun olağan ağları ve cihazları; bkz. WifimonFixedEmittersApi).
    // Güvenilir vericilerin fiziksel konumu: sensör × bant sinyal istatistiği + elle konum (bkz. WifimonLocationsApi, göç 050).
    ['GET',    '/api/lesson-times',      [Api\LessonTimesApi::class, 'show'],   'user'],
    ['PUT',    '/api/lesson-times',      [Api\LessonTimesApi::class, 'update'], 'admin'],
    ['GET',    '/api/audit',             [Api\AuditApi::class, 'index'],       'admin'],
    // Ankamon oturum geçmişi (Kullanıcılar ▸ Oturumlar); /active alt çubuk içindir (sayı herkese, liste 'logins'e).
    ['GET',    '/api/login-sessions',    [Api\LoginSessionsApi::class, 'index'],   'logins'],
    ['GET',    '/api/login-sessions/active', [Api\LoginSessionsApi::class, 'active'], 'user'],
    ['GET',    '/api/login-sessions/{id}/actions', [Api\LoginSessionsApi::class, 'actions'], 'logins'],
];
