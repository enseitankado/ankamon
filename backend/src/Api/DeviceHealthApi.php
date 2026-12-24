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
use Ankamon\Core\AssetGroupScope;
use Ankamon\Core\Auth;
use Ankamon\Core\Db;
use Ankamon\Core\Request;

/**
 * Cihaz sağlığı ▸ Durum: iki yoldan gelen bulgular tek biçimde (bkz. frontend ui.health.Status; GET /api/device-health).
 * (Konteynerin kendi sağlık denetimi /api/health ayrıdır: HealthApi.)
 *
 *   path "watch" — Sürekli izleme: worker'ın anomali kuralları; cihaza bağlanmadan, cihazın gönderdiği loglardan,
 *                  Ankamon'un okuduğu ölçümlerden ve daha önce toplanmış verilerden birkaç dakikada bir çıkarılır
 *                  (anomalies tablosu, yalnız SÜRENLER).
 *   path "ssh"   — SSH denetimi: Ankamon cihaza SSH ile girip ölçer (sorun tespiti, "diagnose" görevi); haftalık
 *                  otomatik ya da elle. Her cihazın EN SON denetiminin dikkat/acil bulguları (DiagnoseApi::latest).
 *
 * Bulgu: {device_id, device, path, source, how, check, level (bad|warn|info), text, advice, since, run_id}.
 * Yetki: Sürekli izleme bulguları 'anomalies', SSH denetimi bulguları 'diagnose' ister; kullanıcı yalnız yetkili
 * olduğu yolu görür (paths alanı). İstek başına ölçüm yapılmaz: ikisi de önceden hesaplanmış kayıtlardır.
 * Sekme yetkisi (kullanıcı isteği 2026-12-10): bulgular Durum sekmesinin ('anomalies.status'), tür listesi Yardım ▸ Denetim
 * türlerinin ('anomalies.kinds') verisidir — ikisinden biri gerekir; Durum yetkisi yoksa bulgu ve cihaz listesi boş döner.
 */
final class DeviceHealthApi
{
    /** Düzeylerin sırası (en kötüden): Bakım raporundakiyle aynı adlar (bkz. page.Diagnose LEVEL). */
    private const ORDER = ['bad' => 3, 'warn' => 2, 'info' => 1, 'ok' => 0];

    public function index(Request $request, array $user): array
    {
        $watch = Auth::can($user, 'anomalies');
        $ssh = Auth::can($user, 'diagnose');
        $status = Auth::can($user, 'anomalies.status');
        if ((!$watch && !$ssh) || (!$status && !Auth::can($user, 'anomalies.kinds'))) {
            throw ApiError::forbidden();
        }
        $devices = $status ? Db::all(
            "SELECT id, COALESCE(NULLIF(label, ''), hostname, host(ip)) AS name, online, host(ip) AS ip
             FROM devices WHERE NOT asset_only ORDER BY 2"
        ) : [];
        $findings = [];
        $kinds = AnomaliesApi::kinds();
        if ($watch && $status) {
            $rows = Db::all(
                "SELECT a.id, a.kind, a.device_id, COALESCE(NULLIF(b.label, ''), NULLIF(a.device_name, ''), a.host) AS device,
                        extract(epoch FROM a.started_at)::bigint AS since, a.detail
                 FROM anomalies a LEFT JOIN devices b ON b.id = a.device_id
                 -- Cihaz kaydına bağlı olmayan varlık kaydı (ör. Açık kalan cihaz — bir yazıcı) kısıtlı kullanıcıya yalnız
                 -- varlığı görebiliyorsa (bkz. AnomaliesApi::assetScopeSql).
                 WHERE a.ended_at IS NULL AND " . AnomaliesApi::assetScopeSql('a') . " ORDER BY a.started_at DESC"
            );
            foreach ($rows as $r) {
                $k = $kinds[$r['kind']] ?? [];
                $detail = json_decode((string) $r['detail'], true) ?: [];
                $findings[] = [
                    'device_id' => $r['device_id'] === null ? null : (int) $r['device_id'], 'device' => $r['device'],
                    'path' => 'watch', 'source' => $k['source'] ?? 'Log', 'how' => $k['source_detail'] ?? '',
                    'every' => $k['every'] ?? '', 'check' => $k['label'] ?? $r['kind'], 'kind' => $r['kind'],
                    'level' => $k['level'] ?? 'warn', 'text' => self::anomalyText($r['kind'], $detail),
                    'advice' => null, 'since' => (int) $r['since'], 'run_id' => null,
                    'origin' => $k['origin'] ?? null,
                ];
            }
        }
        $lastRuns = [];
        if ($ssh && $status) {
            foreach ((new DiagnoseApi())->latest()['job']['targets'] as $t) {
                $bid = (int) $t['device_id'];
                $how = ($t['run_auto'] === true || $t['run_auto'] === 't' ? 'Haftalık otomatik uzak bağlantı denetimi'
                    : 'Elle başlatılan uzak bağlantı denetimi' . ($t['run_by'] ? ' (' . $t['run_by'] . ')' : ''));
                $lastRuns[$bid] = ['at' => $t['finished_at'] === null ? null : (int) $t['finished_at'],
                    'status' => $t['status'], 'run_id' => (int) $t['run_id'], 'how' => $how];
                $base = ['device_id' => $bid, 'device' => $t['device'], 'path' => 'ssh', 'source' => 'Uzak bağlantı denetimi',
                    'every' => self::sshEvery(), 'kind' => null, 'since' => $lastRuns[$bid]['at'],
                    'run_id' => (int) $t['run_id'], 'origin' => null];
                if ($t['status'] !== 'ok') {
                    $findings[] = $base + ['how' => $how, 'check' => 'Denetlenemedi', 'level' => 'info',
                        'text' => trim((string) $t['output']) ?: 'Cihaza uzaktan yönetim bağlantısıyla bağlanılamadı.', 'advice' => null];
                    continue;
                }
                $report = json_decode((string) $t['output'], true) ?: [];
                foreach ($report['checks'] ?? [] as $c) {
                    if (!in_array($c['level'] ?? '', ['warn', 'bad'], true)) {
                        continue;
                    }
                    $findings[] = $base + ['how' => $how, 'check' => trim(($c['group'] ?? '') . ' › ' . ($c['title'] ?? ''), ' ›'),
                        'level' => $c['level'], 'text' => (string) ($c['detail'] ?? ''), 'advice' => $c['advice'] ?? null];
                }
            }
        }
        usort($findings, static fn(array $a, array $b) =>
            [self::ORDER[$b['level']] ?? 0, $b['since'] ?? 0] <=> [self::ORDER[$a['level']] ?? 0, $a['since'] ?? 0]);
        return [
            'paths' => array_keys(array_filter(['watch' => $watch, 'ssh' => $ssh])),
            'devices' => array_map(static fn(array $b) => ['id' => (int) $b['id'], 'name' => $b['name'],
                'online' => (bool) $b['online'], 'ip' => $b['ip'], 'ssh' => $lastRuns[(int) $b['id']] ?? null], $devices),
            'findings' => $findings,
            // Yardım ▸ Denetim türleri: sürekli izleme kurallarının adı, düzeyi, kaynağı ve sıklığı (bkz. AnomaliesApi::kinds)
            // ve SSH denetiminin otomatik aralığı (gün; ssh_interval_default = ayarsız değer).
            'kinds' => $watch ? $kinds : (object) [],
            'ssh_every' => $ssh ? self::sshEvery() : null,
            'ssh_interval_days' => $ssh ? DiagnoseApi::intervalDays() : null,
            'ssh_interval_default' => $ssh ? (float) (getenv('DIAGNOSE_INTERVAL_DAYS') ?: 7) : null,
            // Denetim türleri ayarları değiştirilebilir mi (Yönetir + bütün tesis kapsamı — AnomaliesApi::requireFacilityWide).
            'kinds_editable' => Auth::can($user, 'anomalies.kinds.manage') && !AssetGroupScope::restricted($user),
            'generated_at' => time(),
        ];
    }

    /** Sürekli izleme bulgusunun metni: kural detail.text verir; eski iki kural için kısa metin (bkz. page.Anomalies.describe). */
    private static function anomalyText(string $kind, array $d): string
    {
        if (!empty($d['text'])) {
            return (string) $d['text'];
        }
        if ($kind === 'no_login') {
            return ($d['reason'] ?? '') === 'logout'
                ? 'Son oturum' . (!empty($d['user']) ? ' (' . $d['user'] . ')' : '') . ' kapandıktan sonra açık kaldı'
                : 'Açılıştan beri oturum açılmadı';
        }
        if ($kind === 'ntp_unsynced') {
            $parts = [];
            if (!empty($d['unsynced'])) {
                $parts[] = 'Saat NTP ile eşitlenmemiş';
            }
            if (isset($d['offset_max_s']) && abs((float) $d['offset_max_s']) > 1) {
                $parts[] = 'sunucuya göre en çok ' . round(abs((float) $d['offset_max_s'])) . ' sn sapma';
            }
            return $parts ? implode('; ', $parts) : 'Saat eşitlenmemiş';
        }
        return '';
    }

    /** SSH denetiminin sıklık metni (otomatik aralık + elle). */
    public static function sshEvery(): string
    {
        $days = DiagnoseApi::intervalDays();
        $text = $days == 7.0 ? 'Haftada bir' : (($days == (int) $days ? (int) $days : $days) . ' günde bir');
        return $text . ' + elle';
    }
}
