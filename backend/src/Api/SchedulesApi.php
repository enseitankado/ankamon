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
use Ankamon\Core\AssetGroupScope;
use Ankamon\Core\Audit;
use Ankamon\Core\Auth;
use Ankamon\Core\ClientInstallAccount;
use Ankamon\Core\Db;
use Ankamon\Core\DeviceAccounts;
use Ankamon\Core\ExternalToolUpdates;
use Ankamon\Core\JobTypes;
use Ankamon\Core\Platforms;
use Ankamon\Core\Request;
use Ankamon\Core\Settings;
use Ankamon\Core\SystemTasks;
use Ankamon\Core\WolUpkeep;

/**
 * Kullanıcı tanımlı zamanlanmış görevler (Sistem ▸ Zamanlanmış görevler ▸ Görevler / Sonuçlar — kullanıcı isteği 2026-11-13;
 * 2026-12-10'dan beri yönetici dışında da: görme 'system.schedules', değiştirme 'system.schedules.manage'. Yönetici olmayan
 * yalnız kendisinin başlatabildiği türdeki satırı değiştirir — satır başına kural tek yerde: rowVisibleTo / rowEditableBy).
 * Görev tanımı kaydedilirken JobsApi::spec ile elle başlatılan görevin AYNI kurallarıyla doğrulanır; zamanı gelince worker
 * (tasks/user_schedules.py) görevi kuyruğa yazar — sonucu olağan yerlerine yansır (SSH denetimi Sağlık ▸ Denetle/Durum,
 * anomali taraması Sağlık). Sonuçlar listesi zamanlanmış görevlerin
 * çalıştırmalarını ve Ankamon'un kendi otomatik görevlerini (ör. haftalık otomatik SSH denetimi) birlikte gösterir.
 *
 * Harici araç güncelleme görevleri (Core\ExternalToolUpdates — kullanıcı isteği 2026-12-10) yalnız sistem sahibine (ankamon)
 * görünür: satır kuralı rowVisibleTo'dadır (liste ve değiştiren uçlar — requireVisible); Sonuçlar ve tür listeleri de
 * süzülür. Başka kullanıcıya böyle bir satır «bulunamadı» (404) gibidir; kural rota yetkisinden bağımsızdır.
 */
final class SchedulesApi
{
    /** Zamanlanabilen görev türleri → arayüzdeki ad (cihazla çalışan, onay/etkileşim istemeyen görevler). */
    public const TYPES = [
        'action' => 'Hazır komut',
        'command' => 'Serbest komut',
        // İstemci yaşam döngüsü hazır komutları (kullanıcı isteği 2026-12-22, 2026-12-25 — kur ve güncelle ayrı). Kur: yönetilmeyen
        // cihaza istemciyi kurar. Güncelle: eski sürümle kuruluysa güncel katılım betiğiyle yeniden kurar, güncelse dokunmaz. Kaldır:
        // sıfır iz (bütün maddeler + force). Hedef: cihaz. «İstemci kur & güncelle» eski zamanlamalar için kalır (seçicide yok).
        'client_install' => 'İstemci kur',
        'client_update' => 'İstemci güncelle',
        'auto_client_enroll' => 'İstemci kur & güncelle',
        'client_unenroll' => 'İstemciyi kaldır',
        'diagnose' => 'Uzak bağlantı denetimi (tam)',
        'anomaly_scan' => 'Anomali taraması',
        'after_hours_scan' => 'Mesai dışında açık kalan cihazları bul',
        'wol' => 'Uyandır (Wake-on-LAN)',
        // Ankamon'un varsayılan görevi (göç 146, kullanıcı isteği 2026-12-30; Core\WolUpkeep, worker executor/wol_upkeep.py).
        WolUpkeep::JOB_TYPE => WolUpkeep::TITLE,
        'wake' => 'Ekranı uyandır',
        'sleep' => 'Ekranı uyut',
        'logout' => 'Oturumu kapat',
        'screen_lock' => 'Ekranı kilitle',
        'screen_unlock' => 'Ekran kilidini aç',
        'linux_pkg_cache_update' => 'Linux paket önbelleğini güncelle',
        'screen_client_cache_update' => 'Ekran istemcisi paketlerini güncelle',
        'device_tools_update' => 'Cihaz araçlarını güncelle',
        'sevenzip_cache_update' => '7-Zip önbelleğini güncelle',
        'smart_cache_update' => 'SMART aracı önbelleğini güncelle',
        'speedtest_run' => 'Hız testi (internet hızı ölçümü)',
    ];

    /**
     * Cihazda değil Ankamon sunucusunda çalışan türler (hedef seçilmez, target_mode none). Windows katılımının OpenSSH
     * paketini güncelleyen openssh_win_update 2026-12-10'dan beri Windows eklentisinin türüdür (Core\JobTypes). linux_pkg_cache_update: Linux katılımının OpenSSH/ethtool paket önbelleğini üst depolardan günceller (kullanıcı isteği
     * 2026-12-04; varsayılan aylık zamanlama göç 082). screen_client_cache_update: ekran izleme istemcisi paketleri — Linux
     * x11vnc deposu + eklentilerin katkısı (Windows: UltraVNC), haftalık (göç 098). device_tools_update: cihazlara taşınan
     * GitHub araçları (eklenti tools.json), günlük (göç 097). Bu türler yalnız yöneticiye açıktır (JobsApi::spec); harici
     * araç güncellemeleri ayrıca yalnız sistem sahibine (Core\ExternalToolUpdates).
     */
    public const SERVER_TYPES = ['linux_pkg_cache_update', 'screen_client_cache_update',
        'device_tools_update', 'sevenzip_cache_update', 'smart_cache_update', 'speedtest_run', 'after_hours_scan'];

    // when_online: cihaz çevrimiçi olunca, cihaz başına bir kez (göç 061; worker tasks/user_schedules.py).
    // spread: gün içine dağıtarak, günde bir (göç 114; yalnız donanım taraması — worker tasks/hardware_spread.py).
    private const REPEATS = ['once', 'interval', 'weekly', 'when_online', 'spread'];
    private const TARGETS = ['devices', 'all_online', 'none'];

    /** Kayıtlı gizli değerin arayüze, job_params'a ve job_request'e yazılan yer tutucusu (göç 102). */
    private const KEPT_SECRET = '***';
    /** Gizli değerlerin şifreleme anahtarı (worker ssh_trust.CRED_KEY ile aynı dosya). */
    private const SECRET_KEY_FILE = '/data/ssh/cred.key';

    public function index(Request $request, array $user): array
    {
        $schedules = Db::all(
            "SELECT s.id, s.name, s.enabled, s.job_type, s.job_title, s.job_request, s.target_mode, s.device_ids,
                    s.repeat, extract(epoch FROM s.run_at)::bigint AS run_at, s.interval_minutes,
                    to_char(s.time_of_day, 'HH24:MI') AS time_of_day, s.weekdays,
                    extract(epoch FROM s.next_run_at)::bigint AS next_run_at,
                    extract(epoch FROM s.last_run_at)::bigint AS last_run_at, s.last_job_id, s.run_requested, s.fired_device_ids,
                    j.status AS last_status, j.summary AS last_summary, u.username AS created_by, s.builtin, s.target_os, s.notify,
                    (SELECT string_agg(COALESCE(NULLIF(d.label, ''), d.hostname, host(d.ip)), ', ' ORDER BY d.label)
                       FROM devices d WHERE d.id = ANY(s.device_ids)) AS device_names
             FROM user_schedules s
             LEFT JOIN jobs j ON j.id = s.last_job_id
             LEFT JOIN users u ON u.id = s.created_by
             ORDER BY s.name, s.id"
        );
        $schedules = array_values(array_filter($schedules, static fn(array $row) => self::rowVisibleTo($row, $user)));
        foreach ($schedules as &$s) {
            // Arayüz değiştirme düğmelerini satır başına açar/kapatır (sunucu yine requireEditable ile denetler).
            $s['editable'] = self::rowEditableBy($s, $user);
            $s['job_request'] = json_decode((string) $s['job_request'], true) ?: new \stdClass();
            $s['device_ids'] = self::intArray($s['device_ids']);
            $s['weekdays'] = self::intArray($s['weekdays']);
            $s['fired_device_ids'] = self::intArray($s['fired_device_ids']);
            $s['target_os'] = self::textArray($s['target_os']);
            $s['notify'] = (bool) $s['notify'];
        }
        unset($s);
        // ext_types: eklentilerin zamanlanabilen görev türleri (Core\JobTypes) — formlarını eklentinin hazır komut kaynağı verir
        // (ScheduleEditor: Hazır işlem ▸ eklenti komutu); liste yalnız adlarını göstermek için okur.
        // Sahibe özel türler (harici araç güncellemeleri) başka kullanıcının tür listelerinde de yoktur; sahibe
        // owner_only_types ile bildirilir (liste «yalnız ankamon» diye işaretler).
        $hidden = ExternalToolUpdates::hiddenFor($user);
        $visible = static fn(array $map): array => array_diff_key($map, array_flip($hidden));
        return ['schedules' => $schedules, 'runs' => self::runs(AssetGroupScope::restricted($user), $hidden),
            'types' => $visible(self::TYPES),
            // Görev bitince bildirim (kullanıcı isteği 2026-12-20): Sağlık ▸ Bildirimler'de konu tanımlı mı (adı gizli tutulur).
            'ntfy_ready' => trim((string) (Settings::get('ntfy')['topic'] ?? '')) !== '',
            'server_types' => array_values(array_diff(self::serverTypes(), $hidden)),
            'can_manage' => Auth::can($user, 'system.schedules.manage'),
            'ext_types' => $visible(JobTypes::schedulable()) ?: new \stdClass(),
            'ext_hints' => $visible(JobTypes::hints()) ?: new \stdClass(),
            'owner_only_types' => $hidden ? [] : ExternalToolUpdates::types(),
            // Eski «Sistem işleri»: veritabanı bakımı ve rutin yedekler (Core\SystemTasks).
            'system_tasks' => SystemTasks::all(ExternalToolUpdates::isOwner($user) && Auth::can($user, 'system.schedules.manage'))];
    }

    /** PUT /api/schedules/system {key, enabled?, every_minutes?, time_of_day?} — sistem görevini yalnız sahibi değiştirir. */
    public function systemSave(Request $request, array $user): array
    {
        self::requireOwner($user);
        $changes = array_intersect_key($request->body(), array_flip(['enabled', 'every_minutes', 'time_of_day']));
        $key = (string) $request->input('key', '');
        $name = SystemTasks::update($key, $changes);
        Audit::log($user, $request, 'schedule.system_save', $name, ['key' => $key] + $changes);
        return ['ok' => true];
    }

    /** POST /api/schedules/system/run {key} */
    public function systemRun(Request $request, array $user): array
    {
        self::requireOwner($user);
        $name = SystemTasks::run((string) $request->input('key', ''));
        Audit::log($user, $request, 'schedule.system_run', $name);
        return ['ok' => true];
    }

    private static function requireOwner(array $user): void
    {
        if (!ExternalToolUpdates::isOwner($user)) {
            throw ApiError::forbidden('Sistem görevlerini yalnız ' . Auth::ADMIN_USERNAME . ' hesabı değiştirebilir.');
        }
    }

    /**
     * Satır görünürlüğü: liste (index) ve değiştiren uçlar (requireEditable / requireVisible) bu tek yerden geçer. Harici araç
     * güncelleme görevleri yalnız sistem sahibine (Core\ExternalToolUpdates; $row'da job_type yeter). Varlık erişimi kısıtlı
     * kullanıcıya veritabanı (RLS, device_ids) zaten yalnız kapsamındaki cihazları hedefleyen satırları verir.
     * @param array<string,mixed> $row
     * @param array<string,mixed> $user
     */
    private static function rowVisibleTo(array $row, array $user): bool
    {
        return ExternalToolUpdates::rowVisible($row, $user);
    }

    /** Satır yoksa ya da bu kullanıcıya görünmüyorsa 404 (sahibe özel satır başka türe çevrilerek de ele geçirilemez). */
    private static function requireVisible(int $id, array $user): void
    {
        $row = Db::one('SELECT id, job_type FROM user_schedules WHERE id = ?', [$id]);
        if ($row === null || !self::rowVisibleTo($row, $user)) {
            throw ApiError::notFound();
        }
    }

    /**
     * Satırı bu kullanıcı değiştirebilir mi (düzenle, aç/kapat, şimdi çalıştır, sil): Ankamon'un varsayılan (sistem) görevini
     * yalnız sistem sahibi (kullanıcı isteği 2026-12-11); öteki satırların hepsini yönetici; «Yönetir» yetkili
     * öteki kullanıcı yalnız görevi kendisi de başlatabiliyorsa (saklı görev tanımı JobsApi::spec'ten onun yetkisiyle geçer —
     * sunucu görevleri ve yetkisi olmadığı türler kapalı) ve varlık erişimi kısıtlıysa yalnız seçili cihazlı satırı (worker
     * bütün çevrimiçi cihazlarda kapsamı bilmeden çalışır).
     * @param array<string,mixed> $row
     * @param array<string,mixed> $user
     */
    private static function rowEditableBy(array $row, array $user): bool
    {
        if (!self::rowVisibleTo($row, $user) || !Auth::can($user, 'system.schedules.manage')) {
            return false;
        }
        if (!empty($row['builtin']) && !ExternalToolUpdates::isOwner($user)) {
            return false;
        }
        if (!empty($user['is_admin'])) {
            return true;
        }
        if (($row['target_mode'] ?? '') !== 'devices' && AssetGroupScope::restricted($user)) {
            return false;
        }
        $job = is_array($row['job_request']) ? $row['job_request'] : (json_decode((string) $row['job_request'], true) ?: []);
        try {
            if (isset($row['id'])) {
                $job = self::withSecrets((int) $row['id'], $job);   // biçim denetimi yer tutucuda değil gerçek değerde
            }
            (new JobsApi())->spec(Request::fromBody($job), $user);
        } catch (ApiError) {
            return false;
        }
        return true;
    }

    /**
     * Değiştiren uçların ortak girişi: satır yoksa ya da görünmüyorsa 404, değiştirilemiyorsa 403.
     * @return array<string,mixed> satır (rowVisibleTo/rowEditableBy biçiminde)
     */
    private static function requireEditable(int $id, array $user): array
    {
        $row = Db::one(
            "SELECT s.id, s.name, s.job_type, s.job_request, s.target_mode, s.repeat, s.builtin, u.username AS created_by
             FROM user_schedules s LEFT JOIN users u ON u.id = s.created_by WHERE s.id = ?",
            [$id]
        );
        if ($row === null || !self::rowVisibleTo($row, $user)) {
            throw ApiError::notFound();
        }
        if (!self::rowEditableBy($row, $user)) {
            throw ApiError::forbidden('Bu zamanlanmış görevi değiştirme yetkiniz yok (görev türünü başlatma yetkisi de gerekir).');
        }
        return $row;
    }

    /** @return list<string> sunucuda çalışan bütün türler: çekirdeğinkiler + eklentilerin sunucu görevleri (Core\JobTypes). */
    public static function serverTypes(): array
    {
        return array_values(array_unique(array_merge(self::SERVER_TYPES, JobTypes::serverTypes())));
    }

    /**
     * Sonuçlar: zamanlanmış görev çalıştırmaları + Ankamon'un kendi otomatik görevleri (created_by boş), son 30 gün.
     * $restricted: varlık erişimi kısıtlı kullanıcıya yalnız kapsamındaki bir cihazda çalışmış görevler (job_targets RLS'li;
     * jobs ve user_schedule_runs cihaz sütunsuz olduğundan süzgeç burada — cihazsız sunucu görevleri de dışarıda kalır).
     * $hidden: bu kullanıcıdan gizlenen görev türleri (Core\ExternalToolUpdates) — işin ya da zamanlamanın türü.
     * system: sistem görevinin sonucu (varsayılan zamanlama, veritabanı bakımı/yedek, Ankamon'un otomatik görevi) — arayüz
     * «Sistem görevlerini gizle» ile süzer; sistem sonuçları kullanıcınkileri listeden itmesin diye sınır ikisine ayrıdır.
     * @param list<string> $hidden
     */
    private static function runs(bool $restricted = false, array $hidden = []): array
    {
        // Cihazsız sistem sonuçlarının job_id'si de yoktur: aynı koşul kısıtlı kullanıcıdan onları da gizler.
        $scope = $restricted ? 'AND EXISTS (SELECT 1 FROM job_targets t WHERE t.job_id = j.id)' : '';
        $types = ExternalToolUpdates::sqlArray($hidden);
        $counts = "(SELECT count(*) FROM job_targets t WHERE t.job_id = j.id) AS targets,
                   (SELECT count(*) FROM job_targets t WHERE t.job_id = j.id AND t.status = 'ok') AS ok,
                   (SELECT count(*) FROM job_targets t WHERE t.job_id = j.id AND t.status = 'failed') AS failed,
                   (SELECT count(*) FROM job_targets t WHERE t.job_id = j.id AND t.status = 'unreachable') AS unreachable,
                   (SELECT count(*) FROM job_targets t WHERE t.job_id = j.id AND t.status = 'skipped') AS skipped";
        return Db::all(
            "SELECT * FROM (SELECT x.*, row_number() OVER (PARTITION BY system ORDER BY fired_at DESC) AS n FROM (
               SELECT 'schedule' AS source, r.schedule_id, r.schedule_name AS name, r.manual, r.note,
                      extract(epoch FROM r.fired_at)::bigint AS fired_at,
                      j.id AS job_id, j.type, j.title, j.status, j.summary,
                      extract(epoch FROM j.finished_at)::bigint AS finished_at, $counts,
                      (r.system_key IS NOT NULL OR COALESCE(s.builtin, j.id IS NOT NULL AND j.created_by IS NULL)) AS system,
                      r.system_key, r.status AS system_status
               FROM user_schedule_runs r LEFT JOIN jobs j ON j.id = r.job_id
               LEFT JOIN user_schedules s ON s.id = r.schedule_id
               WHERE r.fired_at > now() - interval '30 days' $scope
                 AND COALESCE(j.type, s.job_type, '') <> ALL(?::text[])
               UNION ALL
               SELECT 'auto', NULL, j.title, false, NULL, extract(epoch FROM j.created_at)::bigint,
                      j.id, j.type, j.title, j.status, j.summary, extract(epoch FROM j.finished_at)::bigint, $counts,
                      true, NULL, NULL
               FROM jobs j
               WHERE j.created_by IS NULL AND j.created_at > now() - interval '30 days' $scope
                 AND NOT EXISTS (SELECT 1 FROM user_schedule_runs r WHERE r.job_id = j.id) AND j.type <> ALL(?::text[])
             ) x) y WHERE n <= 600 ORDER BY fired_at DESC",
            [$types, $types]
        );
    }

    /**
     * POST /api/schedules — yeni zamanlama ya da (id ile) düzenleme. Birbirinin aynısı iki görev olmaz (refuseDuplicate; kullanıcı
     * isteği 2026-12-24): denetim ve yazma tek işlemde, danışma kilidi altındadır — «Kaydet»e çift basmak ya da iki oturumdan aynı
     * anda eklemek de ikinciyi yazamaz.
     */
    public function save(Request $request, array $user): array
    {
        return Db::transaction(function () use ($request, $user): array {
            Db::value("SELECT pg_advisory_xact_lock(hashtext('user_schedules.save'))");
            return $this->saveLocked($request, $user);
        });
    }

    private function saveLocked(Request $request, array $user): array
    {
        $id = (int) $request->input('id', 0);
        $existing = null;
        if ($id) {
            // Düzenlenen satırın ESKİ tanımı da kullanıcının değiştirebileceği bir görev olmalı (yeni tanım aşağıda spec'ten geçer).
            $existing = self::requireEditable($id, $user);
        }
        $name = trim((string) $request->input('name', ''));
        if ($existing !== null && !empty($existing['builtin'])) {
            $name = (string) $existing['name'];   // Ankamon'un varsayılan görevinin adı değişmez (kullanıcı isteği 2026-12-12)
        }
        if ($name === '' || mb_strlen($name) > 120) {
            throw ApiError::badRequest('Görev adı boş olamaz (en çok 120 karakter).');
        }
        $job = $request->input('job', []);
        if ($id) {
            self::requireVisible($id, $user);   // sahibe özel satır başka türe çevrilerek de ele geçirilemez
        }
        if (!is_array($job) || !array_key_exists((string) ($job['type'] ?? ''), self::TYPES + JobTypes::schedulable())
            || !self::rowVisibleTo(['job_type' => (string) $job['type']], $user)) {
            throw ApiError::badRequest('Zamanlanamayan görev türü.');
        }
        unset($job['device_ids'], $job['board_ids'], $job['all_online']);
        $secretKeys = [];
        if ($job['type'] === 'action') {
            $action = Actions::all()[(string) ($job['action'] ?? '')] ?? null;
            if (!empty($action['ui'])) {
                // Kendi penceresi olan hazır komut (Disk editörü): çalıştırılacak sabit bir komut yoktur, zamanlanmaz.
                throw ApiError::badRequest($action['title'] . ' kendi penceresinde çalışır; zamanlanamaz.');
            }
            // Parola türündeki parametreler (kullanıcı isteği 2026-12-11: bütün hazır komutlar zamanlanabilir) şifrelenerek
            // saklanır (göç 102). Düzenlemede '***' = «kayıtlı değer kalsın»: doğrulamadan önce çözülür.
            foreach ($action['params'] ?? [] as $param) {
                if (($param['type'] ?? 'text') === 'password') {
                    $secretKeys[] = (string) $param['key'];
                }
            }
            $job = self::keepSecrets($id, $job, $secretKeys, $user);
        }
        // İstemci kurulumunda bir kereliğine verilen Windows hesabı zamanlanmış göreve yazılmaz (kullanıcı isteği 2026-12-24): zamanlama
        // Ayarlar ▸ Cihaz erişimi'ndeki hesapları kullanır.
        if (in_array($job['type'] ?? '', ClientInstallAccount::JOB_TYPES, true)) {
            unset($job['account'], $job['password']);
        }
        // Elle başlatılan görevin AYNI doğrulaması ve yetki denetimi.
        [$type, $feature, $title, $params, $needsDevices] = (new JobsApi())->spec(Request::fromBody($job), $user);

        $secrets = [];
        foreach ($secretKeys as $key) {
            $value = (string) ($params['values'][$key] ?? '');
            if ($value !== '') {
                $secrets[$key] = $value;
                $params['values'][$key] = self::KEPT_SECRET;
                $job['values'][$key] = self::KEPT_SECRET;
            }
        }
        $secretText = $secrets ? json_encode($secrets, JSON_UNESCAPED_UNICODE) : null;
        $secretKey = $secrets ? self::secretKey() : '';

        // Sunucuda çalışan türün hedefi yoktur; cihaz türü "hedefsiz" kaydedilemez.
        $server = in_array($type, self::serverTypes(), true);
        $mode = $server ? 'none' : (string) $request->input('target_mode', 'devices');
        if (!in_array($mode, self::TARGETS, true) || ($mode === 'none' && !$server)) {
            throw ApiError::badRequest('Geçersiz hedef.');
        }
        if ($mode === 'all_online' && AssetGroupScope::restricted($user)) {
            // Worker kapsamı bilmez: «bütün çevrimiçi cihazlar» kısıtlı kullanıcının göremediği cihazlarda da çalışırdı.
            throw ApiError::forbidden('Varlık erişimi gruplarla sınırlı hesap «bütün çevrimiçi cihazlar» hedefini seçemez; cihazları seçin.');
        }
        // Çevrimiçi bütün cihazlar hedefinde işletim sistemi süzgeci (boş = hepsi).
        $targetOs = [];
        if ($mode === 'all_online') {
            $families = array_keys((array) (Platforms::catalog()['families'] ?? []));
            $wanted = array_map('strval', (array) $request->input('target_os', []));
            if (array_diff($wanted, $families)) {
                throw ApiError::badRequest('Geçersiz işletim sistemi seçimi.');
            }
            $targetOs = array_values(array_intersect($families, $wanted));
            if (count($targetOs) === count($families)) {
                $targetOs = [];
            }
        }
        $deviceIds = array_values(array_unique(array_filter(array_map('intval', (array) $request->input('device_ids', [])))));
        if ($mode === 'devices') {
            if (!$deviceIds && $needsDevices) {
                throw ApiError::badRequest('En az bir cihaz seçin.');
            }
            $known = (int) Db::value('SELECT count(*) FROM devices WHERE id = ANY(?::int[])', ['{' . implode(',', $deviceIds) . '}']);
            if ($known !== count($deviceIds)) {
                throw ApiError::badRequest('Seçilen cihazlardan bazıları bulunamadı.');
            }
        } else {
            $deviceIds = [];
        }
        $required = self::requiredFeatures($type, $feature, $params, $mode === 'devices' ? $deviceIds : null);
        foreach ($required as $needed) {
            if (!Auth::can($user, $needed)) {
                throw ApiError::forbidden('Bu görev için ayrıca şu yetki gerekir: ' . Actions::featureLabel($needed));
            }
        }

        $repeat = (string) $request->input('repeat', '');
        if (!in_array($repeat, self::REPEATS, true)) {
            throw ApiError::badRequest('Geçersiz yineleme.');
        }
        $runAt = $request->input('run_at');
        $runAt = $runAt === null || $runAt === '' ? null : (int) $runAt;
        $interval = null;
        $timeOfDay = null;
        $weekdays = [1, 2, 3, 4, 5, 6, 7];
        if ($repeat === 'when_online') {
            if ($server) {
                throw ApiError::badRequest('Bu görev Ankamon sunucusunda çalışır; "Çevrimiçi olunca" yinelemesi seçilemez.');
            }
            if ($mode !== 'devices' || !$deviceIds) {
                throw ApiError::badRequest('"Çevrimiçi olunca" için hedef cihazları seçin.');
            }
            $runAt = null;
        } elseif ($repeat === 'once') {
            if (!$runAt) {
                throw ApiError::badRequest('Çalışma zamanını seçin.');
            }
            if ($runAt <= time()) {
                throw ApiError::badRequest('Çalışma zamanı geçmişte kalıyor.');
            }
        } elseif ($repeat === 'interval') {
            $interval = (int) $request->input('interval_minutes', 0);
            if ($interval < 5 || $interval > 60 * 24 * 31) {
                throw ApiError::badRequest('Aralık 5 dakika ile 31 gün arasında olmalı.');
            }
        } else {
            if ($repeat === 'spread') {
                if ($type !== 'action' || ($params['action'] ?? '') !== 'hardware-scan') {
                    throw ApiError::badRequest('«Gün içine dağıtarak» yalnız «Donanım değişikliklerini tara» görevinde seçilebilir.');
                }
                $interval = (int) $request->input('interval_minutes', 0);
                if ($interval < 60 || $interval > 60 * 24) {
                    throw ApiError::badRequest('Dağıtım süresi 1–24 saat olmalı.');
                }
            }
            $timeOfDay = (string) $request->input('time_of_day', '');
            if (!preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $timeOfDay)) {
                throw ApiError::badRequest('Saat SS:DD biçiminde olmalı.');
            }
            $weekdays = array_values(array_unique(array_filter(array_map('intval', (array) $request->input('weekdays', [])),
                static fn(int $d) => $d >= 1 && $d <= 7)));
            sort($weekdays);
            if (!$weekdays) {
                throw ApiError::badRequest('En az bir gün seçin.');
            }
            $runAt = null;
        }
        $enabled = (bool) $request->input('enabled', true);
        // «Gün içine dağıtarak» tek bir bitişi olmayan görevdir: sonucu bildirilmez.
        $notify = (bool) $request->input('notify', false) && $repeat !== 'spread';

        $values = [
            $name, $enabled, $type, $title, json_encode($params ?: new \stdClass(), JSON_UNESCAPED_UNICODE),
            json_encode($job, JSON_UNESCAPED_UNICODE), $mode, '{' . implode(',', $deviceIds) . '}', $repeat,
            $runAt, $interval, $timeOfDay, '{' . implode(',', $weekdays) . '}',
            '{' . implode(',', $targetOs) . '}', '{' . implode(',', $required) . '}', $notify, $secretText, $secretText, $secretKey,
        ];
        self::refuseDuplicate($id, $type, $params, $mode, $deviceIds, $targetOs, $repeat, $runAt, $interval, $timeOfDay, $weekdays,
            $secretText, $secretKey, $user);
        // next_run_at boşaltılır: worker (≤10 sn) yeni zamanı hesaplar (tek hesap yeri — tasks/user_schedules.py).
        if ($id) {
            $updated = Db::exec(
                "UPDATE user_schedules SET name = ?, enabled = ?, job_type = ?, job_title = ?, job_params = ?::jsonb,
                        job_request = ?::jsonb, target_mode = ?, device_ids = ?::int[], repeat = ?,
                        run_at = to_timestamp(?::bigint), interval_minutes = ?::int, time_of_day = ?::time,
                        weekdays = ?::smallint[], target_os = ?::text[], required_features = ?::text[], notify = ?::boolean,
                        secrets_enc = CASE WHEN ?::text IS NULL THEN NULL ELSE pgp_sym_encrypt(?::text, ?::text) END,
                        next_run_at = NULL, fired_device_ids = '{}', updated_at = now(),
                        -- Ne yapılacağını ya da nerede yapılacağını değiştiren kişi görevin sahibi olur: görev sahibinin yetkisiyle
                        -- çalışır, başkasının (ör. yöneticinin) kimliğini taşımaz (yetki denetimi 2026-12-24).
                        created_by = CASE WHEN builtin THEN created_by
                            WHEN created_by IS NULL OR job_request IS DISTINCT FROM ?::jsonb OR target_mode IS DISTINCT FROM ?
                                 OR device_ids IS DISTINCT FROM ?::int[] OR target_os IS DISTINCT FROM ?::text[] THEN ?::int
                            ELSE created_by END
                 WHERE id = ?",
                array_merge($values, [$values[5], $mode, $values[7], $values[13], $user['id'], $id])
            );
            if (!$updated) {
                throw ApiError::notFound();
            }
        } else {
            $id = (int) Db::value(
                "INSERT INTO user_schedules (name, enabled, job_type, job_title, job_params, job_request, target_mode,
                        device_ids, repeat, run_at, interval_minutes, time_of_day, weekdays, target_os, required_features, notify,
                        secrets_enc, created_by)
                 VALUES (?, ?, ?, ?, ?::jsonb, ?::jsonb, ?, ?::int[], ?, to_timestamp(?::bigint), ?::int, ?::time,
                        ?::smallint[], ?::text[], ?::text[], ?::boolean,
                        CASE WHEN ?::text IS NULL THEN NULL ELSE pgp_sym_encrypt(?::text, ?::text) END, ?) RETURNING id",
                array_merge($values, [$user['id']])
            );
        }
        Audit::log($user, $request, 'schedule.save', $name, ['id' => $id, 'type' => $type, 'repeat' => $repeat,
            'target_mode' => $mode, 'devices' => $deviceIds]);
        return ['id' => $id];
    }

    /** GET /api/schedules/mine — kullanıcının kendi bıraktığı, varlıklar çevrim içi olunca çalışacak görevler. */
    public function mine(Request $request, array $user): array
    {
        $rows = Db::all(
            "SELECT s.id, s.name, s.job_type, s.job_title, s.enabled, extract(epoch FROM s.created_at)::bigint AS created_at,
                    s.device_ids, s.fired_device_ids,
                    (SELECT string_agg(COALESCE(NULLIF(d.label, ''), d.hostname, host(d.ip)), ', ' ORDER BY d.label)
                       FROM devices d WHERE d.id = ANY(s.device_ids) AND NOT d.id = ANY(s.fired_device_ids)) AS waiting_names
             FROM user_schedules s WHERE s.created_by = ? AND s.repeat = 'when_online' AND NOT s.builtin ORDER BY s.id DESC",
            [$user['id']]
        );
        return ['schedules' => array_map(static function (array $row): array {
            $row['waiting'] = count(array_diff(self::intArray($row['device_ids']), self::intArray($row['fired_device_ids'])));
            unset($row['device_ids'], $row['fired_device_ids']);
            return $row;
        }, $rows)];
    }

    /** DELETE /api/schedules/mine/{id} — kendi «Çevrimiçi olunca» görevini siler (cihazda başlamış iş durmaz). */
    public function deleteMine(Request $request, array $user): array
    {
        $name = Db::value("DELETE FROM user_schedules WHERE id = ? AND created_by = ? AND repeat = 'when_online' AND NOT builtin RETURNING name",
            [$request->arg('id'), $user['id']]) ?? throw ApiError::notFound();
        Audit::log($user, $request, 'schedule.delete', (string) $name);
        return ['ok' => true];
    }

    /**
     * Aynı işi, aynı hedefte, aynı zamanlamayla yapan başka bir görev varsa 409 (kullanıcı isteği 2026-12-24). Ad, bildirim ve
     * açık/duraklatılmış olması ayırt etmez: adı farklı ama kendisi aynı görev yine aynı işi iki kez yapar.
     *  - Hedef cihazların sırası önemsizdir; «Çevrimiçi olunca»da görevin henüz çalışmadığı cihazlar karşılaştırılır (çalıştıkları için
     *    yeniden eklenebilir).
     *  - «Belirli aralıkla»da başlangıçlar aynı ana denk geliyorsa (farkları aralığın katıysa) zamanlama aynıdır.
     *  - Parola alanı olan görevde parola da karşılaştırılır (yalnız parolası farklı görev aynı sayılmaz).
     * Kullanıcının göremediği görevin (yalnız sistem sahibine açık türler) adı iletide geçmez.
     * @param array<string,mixed> $params @param list<int> $deviceIds @param list<string> $targetOs @param list<int> $weekdays
     * @param array<string,mixed> $user
     */
    private static function refuseDuplicate(int $id, string $type, array $params, string $mode, array $deviceIds, array $targetOs,
        string $repeat, ?int $runAt, ?int $interval, ?string $timeOfDay, array $weekdays, ?string $secretText, string $secretKey,
        array $user): void
    {
        $sorted = static fn(string $array): string => "(SELECT COALESCE(array_agg(x ORDER BY x), '{}') FROM unnest($array) x)";
        $row = Db::one(
            "SELECT id, name, enabled, job_type FROM user_schedules
              WHERE id <> ? AND job_type = ? AND job_params = ?::jsonb AND target_mode = ? AND repeat = ?
                AND " . $sorted("CASE WHEN repeat = 'when_online' THEN ARRAY(SELECT unnest(device_ids) EXCEPT SELECT unnest(fired_device_ids))
                                      ELSE device_ids END") . ' = ' . $sorted('?::int[]') . '
                AND ' . $sorted('target_os') . ' = ' . $sorted('?::text[]') . "
                AND CASE repeat
                      WHEN 'once' THEN run_at IS NOT DISTINCT FROM to_timestamp(?::bigint)
                      WHEN 'interval' THEN interval_minutes = ?::int
                           AND mod(abs(extract(epoch FROM COALESCE(run_at, created_at))::bigint - COALESCE(?::bigint, extract(epoch FROM now())::bigint)),
                                   interval_minutes * 60) = 0
                      WHEN 'when_online' THEN true
                      ELSE time_of_day = ?::time AND interval_minutes IS NOT DISTINCT FROM ?::int
                           AND " . $sorted('weekdays') . ' = ' . $sorted('?::smallint[]') . "
                    END
                AND CASE WHEN secrets_enc IS NULL OR ?::text IS NULL THEN secrets_enc IS NULL AND ?::text IS NULL
                         ELSE pgp_sym_decrypt(secrets_enc, ?::text)::jsonb = ?::jsonb END
              ORDER BY enabled DESC, id LIMIT 1",
            [$id, $type, json_encode($params ?: new \stdClass(), JSON_UNESCAPED_UNICODE), $mode, $repeat,
                '{' . implode(',', $deviceIds) . '}', '{' . implode(',', $targetOs) . '}', $runAt, $interval, $runAt,
                $timeOfDay, $interval, '{' . implode(',', $weekdays) . '}', $secretText, $secretText, $secretKey, $secretText]
        );
        if ($row === null) {
            return;
        }
        throw new ApiError(409, 'Bu görevin aynısı zaten var' .
            (self::rowVisibleTo($row, $user) ? ': «' . $row['name'] . '»' . (empty($row['enabled']) ? ' (duraklatılmış)' : '') : '') .
            '. Aynı iş, aynı hedef ve aynı zamanlamayla ikinci bir görev eklenmez; var olan görevi düzenleyebilirsiniz.');
    }

    /**
     * POST /api/schedules/when-online {job, device_ids, name?} — "cihaz çevrimiçi olunca, bir kez" çalışacak görev
     * (kullanıcı isteği 2026-11-24: ör. Bakım ▸ Ahenk ▸ ETA Kayıt güncelle'de işaretli cihazların çevrimdışı olanları).
     * Zamanlama listesi yönetici sayfasında olduğu halde bu uç görevi elle başlatabilen kullanıcıya açıktır: görev tanımı
     * save() içinde JobsApi::spec'ten (yetki dahil) geçer; yineleme ve hedef sabittir.
     */
    public function whenOnline(Request $request, array $user): array
    {
        $job = $request->input('job', []);
        if (!is_array($job)) {
            throw ApiError::badRequest('Geçersiz görev.');
        }
        $name = trim((string) $request->input('name', ''));
        return $this->save(Request::fromBody([
            'name' => $name !== '' ? mb_substr($name, 0, 120) : 'Çevrimiçi olunca — ' . ($job['type'] ?? 'görev'),
            'job' => $job, 'target_mode' => 'devices', 'device_ids' => (array) $request->input('device_ids', []),
            'repeat' => 'when_online', 'enabled' => true,
        ]), $user);
    }

    /** PUT /api/schedules/{id}/enabled {enabled} */
    public function setEnabled(Request $request, array $user): array
    {
        self::requireEditable((int) $request->arg('id'), $user);
        $enabled = (bool) $request->input('enabled', true);
        $row = Db::one(
            "UPDATE user_schedules SET enabled = ?, next_run_at = NULL, updated_at = now() WHERE id = ?
             RETURNING name, repeat, run_at",
            [$enabled, $request->arg('id')]
        ) ?? throw ApiError::notFound();
        Audit::log($user, $request, $enabled ? 'schedule.enable' : 'schedule.disable', $row['name']);
        return ['ok' => true];
    }

    /** POST /api/schedules/{id}/run — zamanlamaya dokunmadan bir kez çalıştırır (worker ≤10 sn içinde başlatır). */
    public function runNow(Request $request, array $user): array
    {
        self::requireEditable((int) $request->arg('id'), $user);
        $name = Db::value('UPDATE user_schedules SET run_requested = true WHERE id = ? RETURNING name', [$request->arg('id')])
            ?? throw ApiError::notFound();
        Audit::log($user, $request, 'schedule.run', (string) $name);
        return ['ok' => true];
    }

    /** DELETE /api/schedules/{id} — geçmiş çalıştırmalar (Sonuçlar) korunur; varsayılan (builtin) görev silinemez, durdurulur. */
    public function delete(Request $request, array $user): array
    {
        $row = self::requireEditable((int) $request->arg('id'), $user);
        if (!empty($row['builtin'])) {
            throw ApiError::forbidden('Ankamon\'un varsayılan görevleri silinemez; durdurabilirsiniz.');
        }
        $name = Db::value('DELETE FROM user_schedules WHERE id = ? RETURNING name', [$request->arg('id')])
            ?? throw ApiError::notFound();
        Audit::log($user, $request, 'schedule.delete', (string) $name);
        return ['ok' => true];
    }

    /** Gizli değer anahtarı; okunamıyorsa görev kaydedilmez (değer açık yazılmaz). */
    private static function secretKey(): string
    {
        $key = trim((string) @file_get_contents(self::SECRET_KEY_FILE));
        if ($key === '') {
            throw ApiError::badRequest('Parola şifrelenemiyor: sunucunun şifreleme anahtarı henüz hazır değil.');
        }
        return $key;
    }

    /**
     * Saklı görev tanımındaki '***' yer tutucularını kayıtlı gizli değerlerle doldurur (yalnız sunucu içi doğrulama).
     * @param array<string,mixed> $job
     * @return array<string,mixed>
     */
    private static function withSecrets(int $id, array $job): array
    {
        $values = (array) ($job['values'] ?? []);
        if (!in_array(self::KEPT_SECRET, $values, true)) {
            return $job;
        }
        $plain = Db::value(
            'SELECT pgp_sym_decrypt(secrets_enc, ?::text) FROM user_schedules WHERE id = ? AND secrets_enc IS NOT NULL',
            [self::secretKey(), $id]
        );
        $stored = json_decode((string) $plain, true) ?: [];
        foreach ($values as $key => $value) {
            if ($value === self::KEPT_SECRET && isset($stored[$key])) {
                $values[$key] = $stored[$key];
            }
        }
        $job['values'] = $values;
        return $job;
    }

    /**
     * Düzenlemede «kayıtlı parola kalsın» ('***'). Yalnız aynı hazır komutta ve görevi oluşturan ya da yönetici için: başkası
     * hedefleri değiştirip bilmediği parolayı istediği cihaza gönderemesin.
     * @param array<string,mixed> $job
     * @param list<string> $secretKeys
     * @param array<string,mixed> $user
     * @return array<string,mixed>
     */
    private static function keepSecrets(int $id, array $job, array $secretKeys, array $user): array
    {
        $values = (array) ($job['values'] ?? []);
        $kept = array_filter($secretKeys, static fn(string $k) => ($values[$k] ?? null) === self::KEPT_SECRET);
        if (!$kept) {
            return $job;
        }
        $row = $id ? Db::one('SELECT created_by, job_request FROM user_schedules WHERE id = ?', [$id]) : null;
        $old = $row ? (json_decode((string) $row['job_request'], true) ?: []) : [];
        if (!$row || ($old['action'] ?? null) !== ($job['action'] ?? null)
            || (empty($user['is_admin']) && (int) $row['created_by'] !== (int) $user['id'])) {
            throw ApiError::badRequest('Parolayı yeniden yazın (kayıtlı parola bu görev ya da hesap için kullanılamaz).');
        }
        $filled = self::withSecrets($id, $job);
        foreach ($kept as $key) {
            if (($filled['values'][$key] ?? null) === self::KEPT_SECRET) {
                throw ApiError::badRequest('Kayıtlı parola bulunamadı; parolayı yeniden yazın.');
            }
        }
        return $filled;
    }

    /**
     * Zamanı gelince worker'ın oluşturanda arayacağı yetki atomları (JobsApi::spec'in istedikleriyle aynı).
     * @param array<string,mixed> $params
     * @return list<string>
     */
    private static function requiredFeatures(string $type, string $feature, array $params, ?array $deviceIds): array
    {
        $list = [Auth::feature($feature)];
        if (in_array($type, ['diagnose', 'anomaly_scan'], true)) {
            $list[] = 'anomalies.reports.manage';
        }
        if ($type === 'action') {
            $action = Actions::all()[(string) ($params['action'] ?? '')] ?? [];
            $list = array_merge($list, Actions::optionFeatures($action, (array) ($params['values'] ?? [])),
                array_map('strval', (array) ($params['required_features'] ?? [])));
        }
        if ($type === 'action' && ($params['action'] ?? '') === 'user-password') {
            $list = array_merge($list, array_keys(DeviceAccounts::passwordFeatures(
                DeviceAccounts::names($params['values']['KULLANICILAR'] ?? ''), $deviceIds)));
        }
        return array_values(array_unique($list));
    }

    /** PostgreSQL dizi metni ("{linux,windows}") → metin listesi (aile adları: virgül/tırnak içermez). */
    private static function textArray(mixed $value): array
    {
        $text = trim((string) $value, '{}');
        return $text === '' ? [] : explode(',', $text);
    }

    /** PostgreSQL dizi metni ("{1,2}") → tamsayı listesi. */
    private static function intArray(mixed $value): array
    {
        $text = trim((string) $value, '{}');
        return $text === '' ? [] : array_map('intval', explode(',', $text));
    }
}
