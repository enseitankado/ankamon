<?php
/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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
use Ankamon\Core\AssetGroupScope;
use Ankamon\Core\Audit;
use Ankamon\Core\Db;
use Ankamon\Core\Request;
use Ankamon\Core\Settings;

/**
 * Sağlık ▸ Antivirüs (kullanıcı isteği 2026-12-01; göç 074, worker ankamon/antivirus). API yalnız kuyruğa ve istek
 * alanlarına yazar; cihaza bağlanan worker'dır. Görme "antivirus", tarama "antivirus.scan", karantina "antivirus.quarantine".
 * Dosya yolları kişisel veridir: kayıtlar varlık grubu kapsamına (RLS, device_id) ve saklama süresine bağlıdır; başlatma,
 * durdurma ve bulgu kararları denetim kaydına yazılır.
 */
final class AntivirusApi
{
    /** worker ankamon/antivirus/__init__.py DEFAULTS ile AYNI. */
    public const DEFAULTS = [
        'max_parallel' => 3, 'central_max_mb' => 300, 'central_max_files' => 4000, 'min_free_mb' => 1600, 'clean_days' => 7,
        'retention_days' => 180, 'sig_warn_days' => 3, 'scan_windows_parts' => true, 'reference_device_id' => null,
        'reference_mb_per_day' => 2000,
    ];
    private const RANGES = [
        'max_parallel' => [1, 20], 'central_max_mb' => [10, 5000], 'central_max_files' => [100, 100000], 'min_free_mb' => [1300, 8000],
        'clean_days' => [1, 60], 'retention_days' => [7, 1825], 'sig_warn_days' => [1, 30], 'reference_mb_per_day' => [100, 50000],
    ];
    /** Kaynak kademeleri (worker LEVELS). */
    public const LEVELS = [1 => 'Çok düşük', 2 => 'Düşük', 3 => 'Orta', 4 => 'Yüksek', 5 => 'Çok yüksek'];
    private const ACTIVE = ['queued', 'running', 'paused', 'device_off'];

    private const DEVICE = "COALESCE(NULLIF(d.label, ''), d.hostname, host(d.ip))";
    private const SCAN = "s.id, s.device_id, " . self::DEVICE . " AS device, d.online, device_os_family(d.id) AS family, s.kind,
        array_to_json(s.paths) AS paths, s.engine, s.engine_reason, s.status, s.note, s.control, s.level, s.level_effective, s.level_reason,
        s.off_lesson, s.batch, s.phase, s.area, s.current_path, s.files_total, s.files_done, s.bytes_done, s.pool_hits, s.found,
        s.skipped_big, s.skipped_encrypted, s.skipped_error, s.skipped_limit, s.engine_version, s.sig_version, s.created_by_name,
        extract(epoch FROM s.created_at)::bigint AS created_at, extract(epoch FROM s.started_at)::bigint AS started_at,
        extract(epoch FROM s.heartbeat_at)::bigint AS heartbeat_at, extract(epoch FROM s.finished_at)::bigint AS finished_at";
    private const FINDING = "f.id, f.scan_id, f.device_id, " . self::DEVICE . " AS device, device_os_family(d.id) AS family, f.path, f.area,
        f.package, f.sha256, f.size, f.signature, f.status, f.status_note, f.decided_by,
        extract(epoch FROM f.decided_at)::bigint AS decided_at, extract(epoch FROM f.first_seen_at)::bigint AS first_seen_at,
        extract(epoch FROM f.last_seen_at)::bigint AS last_seen_at,
        (SELECT count(*) FROM av_findings x WHERE x.sha256 = f.sha256 AND f.sha256 <> '' AND x.device_id <> f.device_id)
          + (SELECT count(*) FROM av_hash_sightings h WHERE h.sha256 = f.sha256 AND f.sha256 <> '' AND h.device_id <> f.device_id
               AND NOT EXISTS (SELECT 1 FROM av_findings y WHERE y.sha256 = h.sha256 AND y.device_id = h.device_id)) AS other_devices";

    public static function settings(): array
    {
        return array_merge(self::DEFAULTS, array_intersect_key((array) (Settings::get('antivirus') ?? []), self::DEFAULTS));
    }

    public function index(Request $request, array $user): array
    {
        $scans = Db::all('SELECT ' . self::SCAN . ' FROM av_scans s JOIN devices d ON d.id = s.device_id ORDER BY s.id DESC LIMIT 1000');
        foreach ($scans as &$s) {
            $s['paths'] = json_decode((string) $s['paths'], true) ?: [];
        }
        unset($s);
        $state = Db::one(
            'SELECT engine_version, sig_version, sig_count, update_error, update_running, device_bundle, central_state, pool_total,
                    pool_valid, pool_recheck, extract(epoch FROM sig_built_at)::bigint AS sig_built_at,
                    extract(epoch FROM sig_checked_at)::bigint AS sig_checked_at, extract(epoch FROM sig_updated_at)::bigint AS sig_updated_at,
                    extract(epoch FROM updated_at)::bigint AS updated_at FROM av_engine_state WHERE id = 1'
        ) ?? [];
        return [
            'scans' => $scans,
            'findings' => Db::all('SELECT ' . self::FINDING . ' FROM av_findings f JOIN devices d ON d.id = f.device_id ORDER BY f.id DESC LIMIT 2000'),
            'engines' => Db::all(
                'SELECT e.device_id, ' . self::DEVICE . " AS device, e.bundle_version, e.sig_version, e.request, e.note
                 FROM av_device_engine e JOIN devices d ON d.id = e.device_id WHERE e.bundle_version <> '' OR e.request IS NOT NULL ORDER BY device"),
            'state' => $state, 'settings' => self::settings(), 'levels' => self::LEVELS, 'now' => time(),
        ];
    }

    /** Tarama ayrıntısı: taranamayan dosyalar (neden başına en çok 500 örnek). */
    public function show(Request $request, array $user): array
    {
        $scan = Db::one('SELECT ' . self::SCAN . ' FROM av_scans s JOIN devices d ON d.id = s.device_id WHERE s.id = ?', [$request->arg('id')])
            ?? throw ApiError::notFound();
        $scan['paths'] = json_decode((string) $scan['paths'], true) ?: [];
        return ['scan' => $scan, 'unscanned' => Db::all(
            'SELECT reason, path, detail FROM av_unscanned WHERE scan_id = ? ORDER BY reason, path', [$scan['id']])];
    }

    /**
     * Tarama isteğini doğrular (elle başlatma, dosya yöneticisi, zamanlanmış görev ortak).
     * @return array{kind:string,paths:list<string>,level:int,engine:string,off_lesson:bool}
     */
    public static function spec(Request $request): array
    {
        $kind = (string) $request->input('kind', 'dir');
        if (!in_array($kind, ['dir', 'full'], true)) {
            throw ApiError::badRequest('Geçersiz tarama türü.');
        }
        $paths = [];
        if ($kind === 'dir') {
            foreach ((array) $request->input('paths', []) as $p) {
                $p = is_string($p) ? trim($p) : '';
                $ok = preg_match('#^/#', $p) === 1 || preg_match('#^[A-Za-z]:[\\\\/]#', $p) === 1;
                if (!$ok || strlen($p) > 3000 || preg_match('/[\x00-\x1f"]/', $p) || preg_match('#(^|[\\\\/])\.\.([\\\\/]|$)#', $p)) {
                    throw ApiError::badRequest('Geçersiz dizin: tam yol yazın (ör. /home/ogretmen).');
                }
                if (preg_match('#^/(proc|sys|dev)(/|$)#', $p) && !preg_match('#^/dev/shm(/|$)#', $p)) {
                    throw ApiError::badRequest('Bu dizin taranamaz: ' . $p);
                }
                $paths[] = $p === '/' ? $p : rtrim($p, '/');
            }
            $paths = array_values(array_unique($paths));
            if (!$paths || count($paths) > 50) {
                throw ApiError::badRequest('Taranacak dizini yazın (en çok 50 dizin).');
            }
        }
        $level = (int) $request->input('level', 2);
        if (!isset(self::LEVELS[$level])) {
            throw ApiError::badRequest('Geçersiz kaynak kademesi.');
        }
        $engine = (string) $request->input('engine', 'auto');
        if (!in_array($engine, ['auto', 'central', 'local'], true)) {
            throw ApiError::badRequest('Geçersiz tarama yeri.');
        }
        return ['kind' => $kind, 'paths' => $paths, 'level' => $level, 'engine' => $engine, 'off_lesson' => (bool) $request->input('off_lesson', false)];
    }

    public function create(Request $request, array $user): array
    {
        $spec = self::spec($request);
        $ids = array_values(array_unique(array_filter(array_map('intval', (array) $request->input('device_ids', [])))));
        if (!$ids) {
            throw ApiError::badRequest('En az bir cihaz seçin.');
        }
        AssetGroupScope::requireDevices($ids);
        $batch = count($ids) > 1 ? bin2hex(random_bytes(6)) : '';
        $started = [];
        $busy = [];
        Db::transaction(function () use ($ids, $spec, $batch, $user, &$started, &$busy) {
            foreach ($ids as $id) {
                $scanId = Db::value(
                    "INSERT INTO av_scans (device_id, kind, paths, level, engine, off_lesson, batch, created_by, created_by_name)
                     SELECT d.id, ?, ?::text[], ?, ?, ?::boolean, ?, ?::int, ? FROM devices d WHERE d.id = ?
                     ON CONFLICT (device_id) WHERE status IN ('queued', 'running', 'paused', 'device_off') DO NOTHING RETURNING id",
                    [$spec['kind'], Db::textArray($spec['paths']), $spec['level'], $spec['engine'], $spec['off_lesson'] ? 'true' : 'false', $batch,
                        $user['id'], $user['username'], $id]
                );
                if ($scanId === null) {
                    $busy[] = $id;
                } else {
                    $started[] = (int) $scanId;
                }
            }
        });
        if (!$started) {
            throw ApiError::badRequest('Seçilen cihazlarda bitmemiş bir tarama var (cihaz başına tek tarama).');
        }
        Db::exec("SELECT pg_notify('ankamon_antivirus', 'queue')");
        Audit::log($user, $request, 'antivirus.scan', $spec['kind'] === 'full' ? 'Tam tarama' : implode(', ', $spec['paths']),
            ['scans' => $started, 'devices' => $ids] + $spec);
        return ['ids' => $started, 'busy_devices' => $busy];
    }

    /** Duraklat / sürdür / iptal / kaynak kademesi: {op, level?}. Çalışırken de geçerlidir. */
    public function control(Request $request, array $user): array
    {
        $scan = Db::one('SELECT id, device_id, status FROM av_scans WHERE id = ?', [$request->arg('id')]) ?? throw ApiError::notFound();
        AssetGroupScope::requireDevice((int) $scan['device_id'], AssetGroupScope::MANAGE);
        if (!in_array($scan['status'], self::ACTIVE, true)) {
            throw ApiError::badRequest('Tarama zaten bitmiş.');
        }
        $op = (string) $request->input('op', '');
        if ($op === 'level') {
            $level = (int) $request->input('level', 0);
            if (!isset(self::LEVELS[$level])) {
                throw ApiError::badRequest('Geçersiz kaynak kademesi.');
            }
            Db::exec('UPDATE av_scans SET level = ? WHERE id = ?', [$level, $scan['id']]);
        } elseif (in_array($op, ['pause', 'resume', 'cancel'], true)) {
            if ($op === 'resume' && $scan['status'] !== 'paused') {
                throw ApiError::badRequest('Tarama duraklatılmış değil.');
            }
            Db::exec('UPDATE av_scans SET control = ? WHERE id = ?', [$op, $scan['id']]);
        } else {
            throw ApiError::badRequest('Geçersiz işlem.');
        }
        Db::exec("SELECT pg_notify('ankamon_antivirus', 'control')");
        Audit::log($user, $request, 'antivirus.control', $op, ['scan' => $scan['id'], 'device' => $scan['device_id'], 'level' => $request->input('level')]);
        return ['ok' => true];
    }

    /** Biten taramanın kaydını (dosya yollarıyla) siler; karar bekleyen bulgular kalır. */
    public function delete(Request $request, array $user): array
    {
        $scan = Db::one('SELECT id, device_id, status FROM av_scans WHERE id = ?', [$request->arg('id')]) ?? throw ApiError::notFound();
        AssetGroupScope::requireDevice((int) $scan['device_id'], AssetGroupScope::MANAGE);
        if (in_array($scan['status'], self::ACTIVE, true)) {
            throw ApiError::badRequest('Süren tarama silinemez; önce iptal edin.');
        }
        Db::exec('DELETE FROM av_scans WHERE id = ?', [$scan['id']]);
        Audit::log($user, $request, 'antivirus.delete', '', ['scan' => $scan['id'], 'device' => $scan['device_id']]);
        return ['ok' => true];
    }

    /** Bulgu kararı: {op: quarantine|restore|ignore|unignore, confirm_package?}. Karantina onaylı ve geri alınabilir. */
    public function decide(Request $request, array $user): array
    {
        $f = Db::one('SELECT id, device_id, status, package, path, sha256, signature FROM av_findings WHERE id = ?', [$request->arg('id')])
            ?? throw ApiError::notFound();
        AssetGroupScope::requireDevice((int) $f['device_id'], AssetGroupScope::MANAGE);
        $op = (string) $request->input('op', '');
        [$from, $to] = match ($op) {
            'quarantine' => [['reported', 'ignored', 'restored'], 'quarantining'],
            'restore' => [['quarantined'], 'restoring'],
            'ignore' => [['reported', 'restored'], 'ignored'],
            'unignore' => [['ignored'], 'reported'],
            default => throw ApiError::badRequest('Geçersiz işlem.'),
        };
        if (!in_array($f['status'], $from, true)) {
            throw ApiError::badRequest('Bu bulgunun şu anki durumunda yapılamaz.');
        }
        if ($op === 'quarantine' && $f['package'] && !$request->input('confirm_package')) {
            throw ApiError::badRequest('Dosya bir sistem paketine ait: karantina cihazı açılmaz yapabilir; ayrıca onay gerekir.');
        }
        Db::exec("UPDATE av_findings SET status = ?, status_note = '', decided_by = ?, decided_at = now() WHERE id = ?", [$to, $user['username'], $f['id']]);
        Db::exec("SELECT pg_notify('ankamon_antivirus', 'finding')");
        Audit::log($user, $request, 'antivirus.' . $op, $f['path'], ['finding' => $f['id'], 'device' => $f['device_id'],
            'signature' => $f['signature'], 'sha256' => $f['sha256'], 'package' => (bool) $f['package']]);
        return ['ok' => true];
    }

    /** Aynı içeriğin bulunduğu cihazlar: bulgu kayıtları ve cihaz özet envanterleri (yalnız sistem dosyaları). */
    public function devices(Request $request, array $user): array
    {
        $sha = (string) Db::value('SELECT sha256 FROM av_findings WHERE id = ?', [$request->arg('id')]);
        if ($sha === '') {
            return ['devices' => [], 'sha256' => ''];
        }
        return ['sha256' => $sha, 'devices' => Db::all(
            'SELECT d.id, ' . self::DEVICE . " AS device, f.path, COALESCE(f.status, 'inventory') AS status,
                    extract(epoch FROM COALESCE(f.last_seen_at, h.seen_at))::bigint AS seen_at
             FROM devices d
             LEFT JOIN av_findings f ON f.device_id = d.id AND f.sha256 = ?
             LEFT JOIN av_hash_sightings h ON h.device_id = d.id AND h.sha256 = ?
             WHERE f.id IS NOT NULL OR h.device_id IS NOT NULL ORDER BY device", [$sha, $sha])];
    }

    public function updateSignatures(Request $request, array $user): array
    {
        Db::exec("SELECT pg_notify('ankamon_antivirus', 'update')");
        Audit::log($user, $request, 'antivirus.update');
        return ['ok' => true];
    }

    /** Cihazdaki motoru, imzaları ve tarama dosyalarını kaldırır (karantina korunur): {device_ids}. */
    public function uninstall(Request $request, array $user): array
    {
        $ids = array_values(array_unique(array_filter(array_map('intval', (array) $request->input('device_ids', [])))));
        if (!$ids) {
            throw ApiError::badRequest('En az bir cihaz seçin.');
        }
        AssetGroupScope::requireDevices($ids);
        Db::exec("UPDATE av_device_engine SET request = 'uninstall', note = 'Kaldırma bekliyor' WHERE device_id = ANY(?::int[])", ['{' . implode(',', $ids) . '}']);
        Audit::log($user, $request, 'antivirus.uninstall', '', ['devices' => $ids]);
        return ['ok' => true];
    }

    public function saveSettings(Request $request, array $user): array
    {
        $value = self::settings();
        foreach (self::RANGES as $key => [$min, $max]) {
            if ($request->has($key)) {
                $n = filter_var($request->input($key), FILTER_VALIDATE_INT);
                if ($n === false || $n < $min || $n > $max) {
                    throw ApiError::badRequest("Geçersiz değer ($key): $min–$max arasında olmalı.");
                }
                $value[$key] = $n;
            }
        }
        if ($request->has('scan_windows_parts')) {
            $value['scan_windows_parts'] = (bool) $request->input('scan_windows_parts');
        }
        if ($request->has('reference_device_id')) {
            $id = (int) $request->input('reference_device_id');
            if ($id && Db::value("SELECT device_os_family(id) FROM devices WHERE id = ?", [$id]) === 'windows') {
                throw ApiError::badRequest('Referans cihaz Linux olmalı.');
            }
            $value['reference_device_id'] = $id && Db::value('SELECT 1 FROM devices WHERE id = ?', [$id]) ? $id : null;
        }
        Settings::set('antivirus', $value);
        Audit::log($user, $request, 'antivirus.settings', '', $value);
        return ['settings' => $value];
    }

    /** Referans taramasını şimdi başlatır (yalnız yönetici; seçili referans cihazda). */
    public function reference(Request $request, array $user): array
    {
        $id = (int) (self::settings()['reference_device_id'] ?? 0);
        if (!$id) {
            throw ApiError::badRequest('Önce Ayarlar\'dan referans cihazı seçin.');
        }
        $scan = Db::value(
            "INSERT INTO av_scans (device_id, kind, level, engine, created_by, created_by_name) VALUES (?, 'reference', 3, 'central', ?, ?)
             ON CONFLICT (device_id) WHERE status IN ('queued', 'running', 'paused', 'device_off') DO NOTHING RETURNING id",
            [$id, $user['id'], $user['username']]);
        if ($scan === null) {
            throw ApiError::badRequest('Referans cihazda bitmemiş bir tarama var.');
        }
        Db::exec("SELECT pg_notify('ankamon_antivirus', 'queue')");
        Audit::log($user, $request, 'antivirus.reference', '', ['scan' => $scan, 'device' => $id]);
        return ['id' => (int) $scan];
    }
}
