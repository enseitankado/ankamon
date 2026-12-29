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
use Ankamon\Core\Db;
use Ankamon\Core\Request;
use Ankamon\Core\RestoreOps;
use Ankamon\Core\Shutdown;

/**
 * Sistem ▸ Kapat (kullanıcı isteği 2026-12-09): Ankamon'u bakım için kontrollü kapatma — yalnız yönetici. Önizleme (açık
 * oturumlar, süren görevler, Ankamon'un koyduğu cihaz kilitleri, son yedekler, bilgisayarın da kapatılıp kapatılamayacağı),
 * başlatma ve vazgeçme. Kapatmanın kendisini root yürütücü yapar (bkz. Core\Shutdown, worker/ankamon/shutdown); ilerleme
 * PHP durduktan sonra da izlenebilsin diye nginx /shutdown-status'tan verilir.
 */
final class ShutdownApi
{
    private const BACKUP_STATUS = '/run/ankamon/backup-status.json';
    private const BACKUP_SUMMARY = '/run/ankamon/backups.json';

    /** GET /api/system/shutdown */
    public function preview(Request $request, array $user): array
    {
        $locks = Db::one("SELECT count(*) FILTER (WHERE screen_locked) AS screen,
                                 count(*) FILTER (WHERE cardinality(input_locks) > 0) AS input FROM devices");
        $jobs = Db::all("SELECT j.id, j.title, j.status, coalesce(nullif(u.full_name, ''), u.username) AS by,
                                (extract(epoch FROM coalesce(j.started_at, j.created_at)) * 1000)::bigint AS since_ts,
                                (SELECT count(*) FROM job_targets t WHERE t.job_id = j.id) AS devices
                           FROM jobs j LEFT JOIN users u ON u.id = j.created_by
                          WHERE j.status IN ('queued', 'running') ORDER BY j.id LIMIT 50");
        $last = Db::one("SELECT (extract(epoch FROM a.time) * 1000)::bigint AS ts, a.username, a.detail->>'reason' AS reason,
                                (SELECT r.action FROM audit_log r
                                  WHERE r.action IN ('system.shutdown.complete', 'system.shutdown.cancelled', 'system.shutdown.failed')
                                    AND r.id > a.id ORDER BY r.id LIMIT 1) AS result
                           FROM audit_log a WHERE a.action = 'system.shutdown' ORDER BY a.id DESC LIMIT 1");
        return [
            'ready' => Shutdown::ready(),
            'status' => self::statusView(),
            'power' => ['available' => Shutdown::powerAvailable()],
            'sessions' => LoginSessionsApi::connected((string) $user['session_id']),
            'jobs' => $jobs,
            'locks' => ['screen' => (int) $locks['screen'], 'input' => (int) $locks['input']],
            'backups' => self::backups(),
            'countdowns' => Shutdown::COUNTDOWNS,
            'last' => $last,
        ];
    }

    /** POST /api/system/shutdown — {countdown, reason, options: {notify, wait_jobs, unlock, backup_*, poweroff}, confirm: true} */
    public function start(Request $request, array $user): array
    {
        if ($request->input('confirm') !== true) {
            throw ApiError::badRequest('Kapatma onaylanmadı.');
        }
        if (Shutdown::active()) {
            throw new ApiError(409, 'Kapatma zaten sürüyor.');
        }
        RestoreOps::guard('bitince kapatabilirsiniz.');
        if (!Shutdown::ready()) {
            throw new ApiError(503, 'Kapatma yürütücüsü (shutdown-ops servisi) çalışmıyor; Sistem ▸ Altyapı ▸ Servisler\'e bakın.');
        }
        $countdown = (int) $request->input('countdown', 120);
        if (!in_array($countdown, Shutdown::COUNTDOWNS, true)) {
            throw ApiError::badRequest('Geçersiz geri sayım süresi.');
        }
        $reason = trim(preg_replace('/\s+/u', ' ', (string) $request->input('reason', '')) ?? '');
        if (mb_strlen($reason) > 200) {
            throw ApiError::badRequest('Kapatma nedeni en çok 200 karakter olabilir.');
        }
        $in = $request->input('options', []);
        $options = [];
        foreach (Shutdown::OPTIONS as $key) {
            $options[$key] = is_array($in) && ($in[$key] ?? false) === true;
        }
        $id = Shutdown::start($user, $countdown, $reason, $options);
        Audit::log($user, $request, 'system.shutdown', 'Ankamon', ['reason' => $reason, 'countdown' => $countdown] + $options);
        Shutdown::waitFor($id);
        return ['ok' => true, 'id' => $id, 'status' => self::statusView()];
    }

    /** POST /api/system/shutdown/cancel — servisler durmaya başlamadan önce. */
    public function cancel(Request $request, array $user): array
    {
        $s = Shutdown::status();
        if ($s === null || !in_array($s['phase'] ?? '', ['countdown', 'running'], true)) {
            throw new ApiError(409, 'Sürmekte olan bir kapatma yok.');
        }
        if (empty($s['cancellable'])) {
            throw new ApiError(409, 'Servisler durmaya başladı; artık vazgeçilemez.');
        }
        Shutdown::cancel();
        Audit::log($user, $request, 'system.shutdown.cancel', 'Ankamon');
        return ['ok' => true];
    }

    /**
     * Süren görevleri bekleme adımını atla (canlı sınamada taze kurulumun açılışta başlayan paket önbelleği indirmesi 5 dk
     * bekletti): bitmeyen görevler servisler dururken yarıda kalır, görev geçmişinde nedeni yazar.
     */
    public function skipWait(Request $request, array $user): array
    {
        $s = Shutdown::status();
        $waiting = false;
        foreach (($s['steps'] ?? []) as $step) {
            if (in_array($step['key'] ?? '', ['jobs', 'unlock'], true) && ($step['state'] ?? '') === 'running') {
                $waiting = true;
            }
        }
        if ($s === null || ($s['phase'] ?? '') !== 'running' || !$waiting) {
            throw new ApiError(409, 'Şu an beklenen görev yok.');
        }
        Shutdown::skipWait();
        Audit::log($user, $request, 'system.shutdown.skip_wait', 'Ankamon');
        return ['ok' => true];
    }

    /** Kapatmanın durumu (nginx'in /shutdown-status'ıyla aynı alanlar + kapatan ve neden). */
    private static function statusView(): ?array
    {
        $s = Shutdown::status();
        if ($s === null) {
            return null;
        }
        unset($s['session'], $s['boot_id'], $s['stopped']);
        return $s;
    }

    /** Türe göre son sonuç (backup.sh durum dosyası) ve en yeni dosyanın boyutu (yaklaşık süre/yer için). */
    private static function backups(): array
    {
        $status = self::json(self::BACKUP_STATUS);
        $summary = self::json(self::BACKUP_SUMMARY);
        $out = [];
        foreach (['config', 'full', 'files'] as $kind) {
            $res = is_array($status[$kind] ?? null) ? $status[$kind] : [];
            $newest = null;
            foreach (($summary['files'] ?? []) as $f) {
                if (str_starts_with((string) ($f['name'] ?? ''), $kind . '-') && ($newest === null || $f['mtime'] > $newest['mtime'])) {
                    $newest = $f;
                }
            }
            $out[$kind] = [
                'at' => isset($res['at']) && $res['at'] > 0 ? (int) $res['at'] * 1000 : null,
                'ok' => (bool) ($res['ok'] ?? true),
                'message' => (string) ($res['message'] ?? ''),
                'bytes' => $newest['bytes'] ?? null,
            ];
        }
        return ['kinds' => $out, 'running' => (string) ($status['running'] ?? '')];
    }

    private static function json(string $path): array
    {
        $raw = @file_get_contents($path);
        $data = $raw === false ? null : json_decode($raw, true);
        return is_array($data) ? $data : [];
    }
}
