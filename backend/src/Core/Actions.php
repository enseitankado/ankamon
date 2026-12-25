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
 * Uzaktan işlem kataloğu: actions/<kimlik>/action.json (+ cihazda çalışacak run.sh).
 * Aynı dizini worker da okur; yeni işlem eklemek için yeni bir alt dizin yeterlidir.
 */
final class Actions
{
    /** @var array<string, callable[]> hazır işlem kimliği → ek doğrulayıcılar (bkz. addJobCheck) */
    private static array $jobChecks = [];

    /**
     * Bir hazır işlemin görev isteğine ek doğrulama bağlar — eklentiler backend/boot.php'den (çekirdek eklentiyi adıyla
     * bilmez). JobsApi::spec her "action" görevinde (elle /api/jobs, zamanlanmış görev kaydı — SchedulesApi) Actions::values
     * sonrasında çağırır. Doğrulayıcı geçersiz istekte ApiError atar; döndürdüğü dizide 'values' (düzeltilmiş değerler) ve
     * 'title' (görev başlığı, ör. "TiHA: Zaman senkronizasyonu — uygula") verilebilir. 'os_match' (+ 'os_label'): bu görev yalnız
     * işletim sistemi adı eşleşen cihazlarda çalışır (action.json "os_match" gibi, ama isteğe göre — ör. yalnız Pardus ETAP'ta
     * anlamlı TiHA adımı; worker runner _os_match_skips — kullanıcı isteği 2026-12-20).
     *
     * @param callable(array<string,mixed> $action, array<string,string> $values, array<string,mixed> $user): ?array $check
     */
    public static function addJobCheck(string $actionId, callable $check): void
    {
        self::$jobChecks[$actionId][] = $check;
    }

    /** Yetkinin kullanıcı panelindeki adı (reddetme iletilerinde). */
    public static function featureLabel(string $feature): string
    {
        return '«' . ((require dirname(__DIR__, 2) . '/config/features.php')[Auth::feature($feature)] ?? $feature) . '»';
    }

    /**
     * Seçilen seçeneğin kendi istediği yetkiler: action.json'da select parametresinin seçeneğine "feature" yazılır (ör. «Sistem
     * güncelleme» ▸ «yeniden başlat» → power; yetki denetimi 2026-12-24).
     * @param array<string,mixed> $action
     * @param array<string,string> $values
     * @return list<string>
     */
    public static function optionFeatures(array $action, array $values): array
    {
        $needed = [];
        foreach ($action['params'] ?? [] as $param) {
            foreach ($param['options'] ?? [] as $option) {
                if (is_array($option) && is_string($option['feature'] ?? null)
                    && (string) ($values[$param['key'] ?? ''] ?? '') === (string) ($option['value'] ?? '')) {
                    $needed[] = $option['feature'];
                }
            }
        }
        return array_values(array_unique($needed));
    }

    /**
     * Kayıtlı ek doğrulayıcıları sırayla uygular; dönen "required_features" (istekteki seçime bağlı ek yetkiler) görev parametrelerine
     * yazılır: zamanlanmış görev her çalışmada onları da arar (SchedulesApi::requiredFeatures).
     * @return array{0: array<string,string>, 1: string, 2: array<string,mixed>} [değerler, görev başlığı, görev parametrelerine
     *         eklenecek işletim sistemi süzgeci ve ek yetkiler]
     */
    public static function checkJob(array $action, array $values, array $user): array
    {
        $title = (string) $action['title'];
        $extra = [];
        foreach (self::$jobChecks[$action['id']] ?? [] as $check) {
            $result = $check($action, $values, $user);
            if (is_array($result)) {
                $values = $result['values'] ?? $values;
                $title = (string) ($result['title'] ?? $title);
                if (!empty($result['required_features'])) {
                    $extra['required_features'] = array_values(array_unique(array_merge($extra['required_features'] ?? [],
                        array_map('strval', (array) $result['required_features']))));
                }
                if ((string) ($result['os_match'] ?? '') !== '') {
                    $extra += ['os_match' => (string) $result['os_match'], 'os_label' => (string) ($result['os_label'] ?? $result['os_match'])];
                }
            }
        }
        return [$values, $title, $extra];
    }

    /**
     * İşlemi çalıştırma yetkisi: action.json "feature" (varsayılan "actions"); isteğe bağlı "feature_or" ikinci bir atomdur,
     * ikisinden birine sahip olan çalıştırır (kullanıcı isteği 2026-12-10, ekran başına yetki: ör. ETAP paket güncellemeleri hem
     * Komut çalıştır'ın "actions"ı hem Bakım ▸ Ahenk'in "etap.ahenk.manage"i ile). Döner: kullanıcıya yetki veren atom; hiçbiri
     * yoksa "feature" (çağıran reddeder).
     * @param array<string,mixed> $action
     */
    public static function featureFor(array $action, array $user): string
    {
        $feature = (string) $action['feature'];
        $or = (string) ($action['feature_or'] ?? '');
        return $or !== '' && !Auth::can($user, $feature) && Auth::can($user, $or) ? $or : $feature;
    }

    /** @return array<string,array<string,mixed>> kimlik → tanım */
    public static function all(): array
    {
        $dir = getenv('ACTIONS_DIR') ?: '/app/actions';
        $actions = [];
        // Çekirdek işlemleri + eklenti işlemleri (ext/<ad>/actions/<kimlik>; çekirdek eklenti adlarını bilmez).
        // Eklentinin hazır komutları yalnız eklenti yüklü VE etkinken kataloğa girer (kullanıcı isteği 2026-11-24: ör.
        // Ahenk komutları Ahenk eklentisi kapalıyken Komut çalıştır listesinde, zamanlamada ve görevde yok).
        $files = array_merge(
            glob($dir . '/*/action.json') ?: [],
            array_filter(glob(Extensions::dir() . '/*/actions/*/action.json') ?: [],
                static fn(string $f) => Extensions::active(basename(dirname($f, 3))))
        );
        foreach ($files as $file) {
            $action = json_decode((string) file_get_contents($file), true);
            if (!is_array($action)) {
                error_log("ankamon: okunamayan işlem tanımı: $file");
                continue;
            }
            $id = basename(dirname($file));
            $actions[$id] = $action + [
                'id' => $id, 'description' => '', 'category' => 'Diğer',
                'feature' => 'actions', 'confirm' => false, 'params' => [],
            ];
            // Betiği bulunan OS aileleri (run.sh / run.ps1 / run.macos.sh — eklentinin sağladığı aile betiği dahil, bkz.
            // platforms/README.md): Komut çalıştır'da
            // işlemin hangi cihazlarda çalışacağı gösterilir; worker betiği hedefin ailesine göre seçer.
            $actions[$id]['platforms'] = Platforms::actionFamilies(dirname($file));
            // Sunucuya göre dolan varsayılan (action.json "default_from"; kullanıcı isteği 2026-12-09, Log sunucusunu ayarla:
            // Ankamon'un adı ve log portu formda hazır gelsin). Formlar (/api/actions) ve values() aynı değeri görür; bulunamazsa
            // action.json'daki "default" kalır.
            foreach ($actions[$id]['params'] as $i => $param) {
                $dynamic = isset($param['default_from']) ? self::serverDefault((string) $param['default_from']) : null;
                if ($dynamic !== null) {
                    $actions[$id]['params'][$i]['default'] = $dynamic;
                }
            }
        }
        uasort($actions, static fn($a, $b) => [$a['category'], $a['title']] <=> [$b['category'], $b['title']]);
        return self::placeListedAfter($actions);
    }

    /**
     * action.json "listed_after": "<kimlik>" — işlem, aynı kategorideki o işlemin HEMEN ardından listelenir (kullanıcı isteği
     * 2026-12-10: «Kullanıcı ayarlarını geri al», «… varsayılana sıfırla»nın altında; ada göre sırada önüne düşüyordu). Bütün
     * hazır komut listeleri (Komut çalıştır, web terminal, görev yöneticisi, zamanlanmış görevler) bu sırayı kullanır.
     * Hedef yoksa ya da başka kategorideyse alan yok sayılır (işlem ada göre yerinde kalır); zincir (A → B → C) desteklenir.
     * @param array<string,array<string,mixed>> $actions kategori + ada göre sıralı
     * @return array<string,array<string,mixed>>
     */
    private static function placeListedAfter(array $actions): array
    {
        $followers = [];
        foreach ($actions as $id => $action) {
            $after = $action['listed_after'] ?? null;
            if (is_string($after) && $after !== (string) $id && isset($actions[$after])
                && $actions[$after]['category'] === $action['category']) {
                $followers[$after][] = (string) $id;
            }
        }
        if (!$followers) {
            return $actions;
        }
        $following = array_fill_keys(array_merge(...array_values($followers)), true);
        $ordered = [];
        $place = static function (string $id) use (&$place, &$ordered, $actions, $followers): void {
            if (isset($ordered[$id])) {
                return;
            }
            $ordered[$id] = $actions[$id];
            foreach ($followers[$id] ?? [] as $next) {
                $place($next);
            }
        };
        foreach (array_keys($actions) as $id) {
            if (!isset($following[(string) $id])) {
                $place((string) $id);
            }
        }
        foreach (array_keys($actions) as $id) {   // döngüdeki (birbirini gösteren) işlemler kaybolmasın
            $place((string) $id);
        }
        return $ordered;
    }

    /**
     * Ankamon'un ağdaki adı, küçük harfle (Sistem ▸ Ayarlar ▸ Ağ ▸ Bilgisayar adı — NetifControl::hostname; alan adı kısmı
     * atılır). Ad olarak kullanılamıyorsa null.
     */
    public static function serverName(): ?string
    {
        $name = explode('.', strtolower(trim(NetifControl::hostname()['hostname'])))[0];
        return preg_match('/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/', $name) ? $name : null;
    }

    /**
     * action.json "default_from" kaynakları:
     *  - ankamon_mdns_name: "<ad>.local" — Linux'ta düz <ad> ad duyurusuyla (mDNS) çözülmez, nss-mdns yalnız .local'i sorar;
     *    duyuruyu süzen ağlarda Ankamon iki adı da Linux cihazların hosts dosyasına yazar (actions/server-name-hosts).
     *  - ankamon_syslog_port: Ankamon'un log alma portu (.env SYSLOG_PORT, varsayılan 514).
     */
    private static function serverDefault(string $source): ?string
    {
        return match ($source) {
            'ankamon_mdns_name' => ($name = self::serverName()) !== null ? $name . '.local' : null,
            'ankamon_syslog_port' => (string) (int) (getenv('SYSLOG_PORT') ?: 514),
            default => null,
        };
    }

    /** Hazır işlemin dizini (çekirdek ACTIONS_DIR ya da eklenti ext/<ad>/actions/<kimlik>); yoksa null. */
    public static function dir(string $id): ?string
    {
        if (!preg_match('/^[a-z0-9][a-z0-9._-]*$/', $id)) {
            return null;
        }
        $core = (getenv('ACTIONS_DIR') ?: '/app/actions') . '/' . $id;
        if (is_file($core . '/action.json')) {
            return $core;
        }
        foreach (glob(Extensions::dir() . '/*/actions/' . $id . '/action.json') ?: [] as $file) {
            if (Extensions::active(basename(dirname($file, 3)))) {
                return dirname($file);
            }
        }
        return null;
    }

    /**
     * Kullanıcının girdiği değerleri işlem tanımına göre doğrular.
     * @return array<string,string> run.sh'a ortam değişkeni olarak geçecek değerler
     */
    public static function values(array $action, array $input): array
    {
        $values = [];
        foreach ($action['params'] as $param) {
            $key = $param['key'];
            $value = trim((string) ($input[$key] ?? $param['default'] ?? ''));
            if ($value === '' && !empty($param['required'])) {
                throw ApiError::badRequest($param['label'] . ' boş bırakılamaz.');
            }
            // Uzunluk sınırı varsayılan 500; action.json "max" ile büyütülür (ör. disk-editor-apply'ın işlem listesi).
            if (strlen($value) > (int) ($param['max'] ?? 500) || preg_match('/[\x00-\x1f]/', $value)) {
                throw ApiError::badRequest($param['label'] . ' geçersiz karakter içeriyor.');
            }
            $type = $param['type'] ?? 'text';
            if ($value !== '' && $type === 'number' && !ctype_digit($value)) {
                throw ApiError::badRequest($param['label'] . ' sayı olmalı.');
            }
            if ($value !== '' && $type === 'select' && !in_array($value, array_column($param['options'], 'value'), true)) {
                throw ApiError::badRequest($param['label'] . ' için geçersiz seçim.');
            }
            // İsteğe bağlı biçim denetimi (action.json "pattern"/"pattern_error"): cihaza gitmeden reddet.
            if ($value !== '' && isset($param['pattern'])
                && !preg_match('~' . str_replace('~', '\\~', (string) $param['pattern']) . '~u', $value)) {
                throw ApiError::badRequest($param['label'] . ': ' . ($param['pattern_error'] ?? 'geçersiz biçim.'));
            }
            $values[$key] = $value;
        }
        return $values;
    }

    /**
     * "password" türündeki parametreler gizlidir: değer yalnız görev beklerken/çalışırken jobs.params'ta
     * durur (runner bitince siler — bkz. worker runner _scrub_secrets); API yanıtlarına ve denetim
     * kaydına (audit_log) maskeli kopya yazılır.
     * @param array $params bir "action" görevinin params'ı: {action, values}
     */
    public static function redactParams(array $params): array
    {
        $action = self::all()[(string) ($params['action'] ?? '')] ?? null;
        if ($action === null || !isset($params['values']) || !is_array($params['values'])) {
            return $params;
        }
        foreach ($action['params'] as $param) {
            $key = $param['key'];
            if (($param['type'] ?? 'text') === 'password' && ($params['values'][$key] ?? '') !== '') {
                $params['values'][$key] = '***';
            }
        }
        return $params;
    }
}
