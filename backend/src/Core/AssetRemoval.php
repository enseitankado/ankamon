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
 * Varlık silmenin tek çekirdeği (kullanıcı isteği 2026-12-30). Üç uç da (POST /assets/removals ve eski iki DELETE) buradan geçer:
 * cihaz kaydı ile ağ envanteri satırı birlikte, tek işlemde silinir — önceden yalnız biri silindiğinden cihaz Varlıklar'da kalıyordu.
 * Log ve ölçüm geçmişi istek içinde silinmez: asset_purges kuyruğuna yazılır, worker (asset_purge.py) toplu ve paralel temizler.
 *
 * Yetki satır başınadır: cihaz kaydı 'devices.manage', cihaz kaydı olmayan varlık 'network.manage' ister (kısıtlı kullanıcıda grupta
 * Değiştirme düzeyi). Kullanıcı KENDİ EKLEDİĞİ varlığı bu yetkiler olmadan da siler (SQL asset_own_macs, göç 143).
 */
final class AssetRemoval
{
    public const MAX = 2000;

    /** @var array<int,array<string,true>> kullanıcı → kendi eklediği MAC'ler (istek başına bir kez okunur) */
    private static array $own = [];

    /** Kullanıcının kendi eklediği varlık mı (satır yanıtlarındaki `own`; arayüz «Gruptan çıkar» yerine «Sil» gösterir). */
    public static function isOwn(?array $user, ?string $mac): bool
    {
        if ($user === null || $mac === null || $mac === '') {
            return false;
        }
        $id = (int) $user['id'];
        self::$own[$id] ??= array_fill_keys(array_column(Db::all('SELECT m::text AS mac FROM asset_own_macs(?) m', [$id]), 'mac'), true);
        return isset(self::$own[$id][strtolower($mac)]);
    }

    /**
     * Varlığı ilk ekleyen kullanıcıyı yazar; zaten yazılıysa dokunmaz. Çağıran, varlığın Ankamon'a YENİ katıldığını bilir.
     * @param list<string|null> $macs
     */
    public static function recordAdder(array $macs, ?int $userId): void
    {
        $macs = array_values(array_filter($macs, static fn(?string $m): bool => preg_match('/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i', (string) $m) === 1));
        if ($macs && $userId) {
            Db::value('SELECT asset_record_adder(?::text[], ?)', ['{' . implode(',', $macs) . '}', $userId]);
        }
    }

    /**
     * @param list<int> $deviceIds devices.id
     * @param list<int> $assetIds net_devices.id
     * @return array{batch: string|null, removed: int, items: list<array{key: string, name: string, ok: bool, reason: string, note: string}>}
     */
    public static function run(Request $request, array $user, array $deviceIds, array $assetIds): array
    {
        if (count($deviceIds) + count($assetIds) > self::MAX) {
            throw ApiError::badRequest('Bir kerede en çok ' . self::MAX . ' varlık silinebilir.');
        }
        $targets = self::targets($user, $deviceIds, $assetIds);
        $busy = ClientUnenrolling::active(array_values(array_filter(array_column($targets, 'device_id'))));
        $go = [];
        $items = [];
        foreach ($targets as $key => $t) {
            $reason = isset($busy[$t['device_id'] ?? 0]) ? 'Bu istemci şu anda Ankamon\'dan kaldırılıyor.' : self::refusal($user, $t);
            if ($reason === '') {
                $go[$key] = $t;
            }
            $items[$key] = ['key' => $key, 'name' => $t['name'], 'ok' => $reason === '', 'reason' => $reason, 'note' => ''];
        }
        if (!$go) {
            return ['batch' => null, 'removed' => 0, 'items' => array_values($items)];
        }
        $batch = self::uuid();
        $devices = array_values(array_filter(array_column($go, 'device_id')));
        $nets = array_merge(...array_values(array_column($go, 'nets')));
        Db::transaction(static function () use ($request, $user, $go, $batch, $devices, $nets, &$items): void {
            $shared = self::sharedHostnames($devices);
            foreach ($go as $key => $t) {
                // Yalnız varlığı temsil eden kayıtta ölçüm yoktur; adıyla log da toplanmamıştır (kayıt log gönderince cihaza dönüşür).
                if (!$t['managed']) {
                    continue;
                }
                $keepLogs = isset($shared[mb_strtolower((string) $t['hostname'])]);
                $note = $keepLogs ? 'Aynı bilgisayar adını kullanan başka bir cihaz var; loglar silinmedi.' : '';
                $items[$key]['note'] = $note;
                Db::exec('INSERT INTO asset_purges (batch, created_by, former_id, name, hostname, note) VALUES (?::uuid, ?, ?, ?, ?, ?)',
                    [$batch, $user['id'], $t['device_id'], $t['name'], $keepLogs ? '' : (string) $t['hostname'], $note]);
            }
            Db::value('SELECT asset_remove(?, ?, ?::int[], ?::int[])',
                [$user['id'], (string) $user['username'], self::pg($devices), self::pg($nets)]);
            foreach ($go as $t) {
                Audit::log($user, $request, $t['managed'] ? 'device.delete' : 'network.device.delete',
                    (string) ($t['device_id'] ?? $t['nets'][0] ?? ''), ['name' => $t['name']]);
            }
            Db::exec('UPDATE netscan_state SET version = version + 1 WHERE id = 1');
            Db::exec("SELECT pg_notify('ankamon_asset_purge', ''), pg_notify('ankamon_worker', 'ssh_trust')");
        });
        return ['batch' => $batch, 'removed' => count($go), 'items' => array_values($items)];
    }

    /**
     * Seçimi tekil hedeflere indirir: ağ envanteri satırı bağlı olduğu cihaz kaydıyla tek hedeftir. Görünmeyen (kapsam dışı) kimlik
     * hedefe dönüşmez.
     * @return array<string,array{device_id: int|null, managed: bool, nets: list<int>, name: string, hostname: string|null, mac: string|null, self: bool}>
     */
    private static function targets(array $user, array $deviceIds, array $assetIds): array
    {
        $rows = Db::all(
            "SELECT b.id AS device_id, NOT b.asset_only AS managed, b.hostname, COALESCE(b.mac, b.wifi_mac)::text AS mac,
                    COALESCE(NULLIF(b.label, ''), NULLIF(b.hostname, ''), host(b.ip), b.mac::text, '#' || b.id) AS name,
                    n.id AS net_id, n.source, n.label AS net_label, n.hostname AS net_hostname, host(n.ip) AS net_ip, n.mac::text AS net_mac
               FROM devices b LEFT JOIN net_devices n ON n.mac IN (b.mac, b.wifi_mac) OR (b.mac IS NULL AND b.wifi_mac IS NULL AND n.ip = b.ip)
              WHERE b.id = ANY(?::int[]) OR n.id = ANY(?::int[])
             UNION ALL
             SELECT NULL, false, n.hostname, n.mac::text, NULL, n.id, n.source, n.label, n.hostname, host(n.ip), n.mac::text
               FROM net_devices n WHERE n.id = ANY(?::int[]) AND NOT EXISTS (SELECT 1 FROM devices b WHERE n.mac IN (b.mac, b.wifi_mac))
              ORDER BY 1, 6",
            [self::pg($deviceIds), self::pg($assetIds), self::pg($assetIds)]
        );
        $hidden = Auth::privileged($user) ? []
            : array_flip(PrivilegedMode::hiddenDeviceIds(array_values(array_filter(array_map('intval', array_column($rows, 'device_id'))))));
        $out = [];
        foreach ($rows as $r) {
            $id = $r['device_id'] === null ? null : (int) $r['device_id'];
            if ($id !== null && isset($hidden[$id])) {
                // Gizli cihaz bu kullanıcı için cihaz kaydı olmayan sıradan varlıktır (Core\PrivilegedMode): yalnız envanter satırı düşer.
                if ($r['net_id'] === null) {
                    continue;
                }
                [$id, $r['managed'], $r['name']] = [null, false, null];
            }
            $key = $id !== null ? "d$id" : 'n' . $r['net_id'];
            $out[$key] ??= [
                'device_id' => $id,
                'managed' => (bool) $r['managed'],
                'nets' => [],
                'name' => (string) ($r['name'] ?? ($r['net_label'] ?: $r['net_hostname'] ?: $r['net_ip'] ?: $r['net_mac'])),
                'hostname' => $r['hostname'],
                'mac' => $r['mac'] ?? $r['net_mac'],
                'self' => false,
            ];
            if ($r['net_id'] !== null) {
                $out[$key]['nets'][] = (int) $r['net_id'];
                $out[$key]['self'] = $out[$key]['self'] || $r['source'] === 'self';
            }
        }
        return $out;
    }

    /** Hedef neden silinemez; silinebiliyorsa boş. */
    private static function refusal(array $user, array $t): string
    {
        if ($t['self']) {
            return 'Ankamon sunucusunun kendi kaydı silinemez.';
        }
        if (self::isOwn($user, $t['mac'])) {
            return '';
        }
        $scope = $t['managed'] ? AssetGroupScope::allowsDevice((int) $t['device_id'], AssetGroupScope::MODIFY)
            : array_filter($t['nets'], static fn(int $id): bool => !AssetGroupScope::allowsNetDevice($id, AssetGroupScope::MODIFY)) === [];
        return Auth::can($user, $t['managed'] ? 'devices.manage' : 'network.manage') && $scope ? ''
            : 'Bu varlığı silme yetkiniz yok; yalnız kendi eklediğiniz varlıkları silebilirsiniz.';
    }

    /**
     * Silinenler dışında bir cihazın da kullandığı bilgisayar adları: loglar cihaza yalnız adla bağlıdır, onlar silinirse öteki
     * cihazın geçmişi de giderdi. @param list<int> $deviceIds @return array<string,true>
     */
    private static function sharedHostnames(array $deviceIds): array
    {
        return array_fill_keys(array_column(Db::all(
            'SELECT DISTINCT lower(x.hostname) AS h FROM devices x JOIN devices b ON lower(b.hostname) = lower(x.hostname)
              WHERE b.id = ANY(?::int[]) AND NOT (x.id = ANY(?::int[])) AND NOT x.asset_only',
            [self::pg($deviceIds), self::pg($deviceIds)]
        ), 'h'), true);
    }

    /** @param list<int> $ids */
    private static function pg(array $ids): string
    {
        return '{' . implode(',', array_map('intval', $ids)) . '}';
    }

    private static function uuid(): string
    {
        $h = bin2hex(random_bytes(16));
        $h[12] = '4';
        $h[16] = dechex((hexdec($h[16]) & 3) | 8);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split($h, 4));
    }
}
