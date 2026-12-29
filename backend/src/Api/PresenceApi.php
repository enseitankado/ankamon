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
use Ankamon\Core\Db;
use Ankamon\Core\PrivilegedMode;
use Ankamon\Core\Request;

/**
 * Cihazların ağda çevrim içi olduğu aralıklar (kullanıcı isteği 2026-12-21): Oturumlar ▸ Zaman çizelgesi'nde cihaz satırının
 * altındaki ince bar ve çizelge raporu. Kaynak ağ tarayıcısıdır (Varlıklar grid'ini besleyen net_devices.online); veritabanında
 * yalnız durum değişimleri aralık olarak tutulur; arada taramada görünmeyen cihazın aralığı kesilmez — bkz.
 * db/migrations/140_net_presence_compact.sql. Cihazla eşleşme MAC (kablolu ya da kablosuz) üzerinden; iki arabirimin aralıkları
 * birleştirilir.
 *
 * GET /api/device-presence?from=&to=[&device_ids=1,2]
 * device: cihazın adı — aralıkta oturumu olmayan cihaz da çizelgede satır alır (kullanıcı isteği 2026-12-23).
 * Yanıt: {"devices":[{"device_id", "device", "since", "up":[[başlangıç, bitiş|null], …], "blind":[[başlangıç, bitiş|null], …]}], "now"} —
 * epoch saniye, artan sırada; bitiş null = hâlâ sürüyor. since: bu cihaz için bilginin başladığı an (öncesi bilinmiyor, çizelgede
 * renksiz). blind: cihazın ağının taranmadığı süreler (Ankamon kapalı, tarama ertelenmiş): cihazın durumu bilinmiyor, çevrim dışı
 * değil (kullanıcı isteği 2026-12-29). up ve blind dışında kalan = çevrim dışı.
 */
final class PresenceApi
{
    /** Göç 126 PRESENCE_STALE ile aynı: son görülme bundan eskiyse açık aralık «sürüyor» sayılmaz (tarayıcı durmuş). */
    private const STALE_SECONDS = 1200;
    /** Göç 140 net_scan_gap tetikleyicisiyle aynı: ağ bundan uzun süredir taranmadıysa durum bilinmiyor. */
    private const BLIND_SECONDS = 600;

    /**
     * Taranmayan süreler, ağ başına: kayıtlı kesintiler (net_scan_gaps) ve hâlâ süren kesinti (bitiş null).
     * @return array<int, list<array{int, ?int}>>
     */
    private static function blindByNetwork(int $from, int $to): array
    {
        $out = [];
        foreach (Db::all(
            'SELECT network_id, extract(epoch FROM started_at)::bigint AS a, extract(epoch FROM ended_at)::bigint AS b FROM net_scan_gaps
              WHERE started_at <= to_timestamp(?) AND ended_at >= to_timestamp(?)
             UNION ALL
             SELECT id, extract(epoch FROM last_scan_at)::bigint, NULL FROM net_networks
              WHERE last_scan_at < now() - make_interval(secs => ?) AND last_scan_at <= to_timestamp(?)
             ORDER BY 1, 2',
            [$to, $from, self::BLIND_SECONDS, $to]
        ) as $row) {
            $out[(int) $row['network_id']][] = [(int) $row['a'], $row['b'] === null ? null : (int) $row['b']];
        }
        return $out;
    }

    /**
     * GET /api/network/devices/{id}/presence?days= — tek varlığın açık/kapalı tarihçesi (Cihaz ayrıntıları; kullanıcı isteği
     * 2026-12-25). index()'ten ayrı: orada yalnız yönetilen cihazlar vardır; bu uç yalnız görünür (ARP duyumu) varlık dahil bütün
     * Varlıklar satırları içindir ve «Ağ» yetkisi ister.
     * Yanıt: {"since": bilginin başladığı an, "up": [[başlangıç, bitiş|null], …] (yeniden eskiye), "blind": taranmayan süreler
     * (eskiden yeniye; bkz. sınıf açıklaması), "now"}
     */
    public function asset(Request $request, array $user): array
    {
        $days = $request->queryInt('days', 30, 1, 366);
        $device = Db::one(
            "SELECT d.mac::text AS mac, d.network_id, d.online, extract(epoch FROM d.last_seen_at)::bigint AS last_seen_at,
                    extract(epoch FROM LEAST((SELECT min(p.started_at) FROM net_presence p WHERE p.mac = d.mac),
                        GREATEST((SELECT value FROM task_cursors WHERE name = 'net_presence.since'), d.first_seen_at)))::bigint AS since
               FROM net_devices d WHERE d.id = ?",
            [$request->arg('id')]
        ) ?? throw ApiError::notFound();
        if (!PrivilegedMode::active($user) && PrivilegedMode::isHiddenMac($device['mac'])) {
            throw ApiError::notFound();   // gizli cihaz, ayrıcalıklı olmayan kullanıcı için yoktur
        }
        $now = time();
        $live = $device['online'] && (int) $device['last_seen_at'] > $now - self::STALE_SECONDS;
        $up = [];
        foreach (Db::all(
            "SELECT extract(epoch FROM started_at)::bigint AS a, extract(epoch FROM ended_at)::bigint AS b FROM net_presence
              WHERE mac = ?::macaddr AND (ended_at IS NULL OR ended_at > now() - make_interval(days => ?))
              ORDER BY started_at DESC LIMIT 500",
            [$device['mac'], $days]
        ) as $row) {
            $start = (int) $row['a'];
            $end = $row['b'] !== null ? (int) $row['b'] : ($live ? null : max($start, (int) $device['last_seen_at']));
            if ($end === null || $end > $start) {
                $up[] = [$start, $end];
            }
        }
        return ['since' => $device['since'] === null ? null : (int) $device['since'], 'up' => $up,
            'blind' => self::blindByNetwork($now - $days * 86400, $now)[(int) $device['network_id']] ?? [], 'now' => $now];
    }

    public function index(Request $request, ?array $user = null): array
    {
        $now = time();
        $to = $request->queryInt('to', $now, 0, $now + 86400);
        $from = $request->queryInt('from', $to - 7 * 86400, 0, $to);
        $where = [];
        $args = [];
        if (($ids = $request->query('device_ids')) !== null) {
            $where[] = 'd.id = ANY (?::int[])';
            $args[] = '{' . implode(',', array_map('intval', explode(',', (string) $ids))) . '}';
        }
        // Gizli cihazların geçmişi ayrıcalıklı olmayan kullanıcıdan gizlenir (bkz. Core\PrivilegedMode).
        if ($ex = PrivilegedMode::excludeWhere($user, PrivilegedMode::pDeviceId('d.id'))) {
            $where[] = $ex;
        }
        $cond = $where ? 'AND ' . implode(' AND ', $where) : '';

        // Bilginin başladığı an: göçün anı ya da varlığın ilk görüldüğü an (hangisi sonraysa); daha önce açılmış aralık varsa o.
        $devices = [];
        $blind = self::blindByNetwork($from, $to);
        foreach (Db::all(
            "SELECT d.id AS device_id, COALESCE(NULLIF(d.label, ''), d.hostname) AS device,
                    extract(epoch FROM LEAST(
                        (SELECT min(p.started_at) FROM net_presence p WHERE p.mac IN (d.mac, d.wifi_mac)),
                        GREATEST((SELECT value FROM task_cursors WHERE name = 'net_presence.since'), min(nd.first_seen_at))
                    ))::bigint AS since,
                    -- İki arabirimi ayrı ağlarda olan cihazda son görüldüğü ağın taranıp taranmadığına bakılır.
                    (array_agg(nd.network_id ORDER BY nd.last_seen_at DESC NULLS LAST))[1] AS network_id
             FROM devices d
             JOIN net_devices nd ON nd.mac IN (d.mac, d.wifi_mac)
             -- Yalnız varlığı temsil eden kayıtlar (yazıcı, telefon… — göç 132) zaman çizelgesine satır eklemez.
             WHERE NOT d.asset_only $cond
             GROUP BY d.id",
            $args
        ) as $row) {
            if ($row['since'] !== null && (int) $row['since'] <= $to) {
                $devices[(int) $row['device_id']] = ['device_id' => (int) $row['device_id'], 'device' => (string) $row['device'],
                    'since' => (int) $row['since'], 'up' => [], 'blind' => $blind[(int) $row['network_id']] ?? []];
            }
        }
        if (!$devices) {
            return ['devices' => [], 'now' => $now];
        }

        $rows = Db::all(
            "SELECT d.id AS device_id,
                    extract(epoch FROM p.started_at)::bigint AS started_at,
                    extract(epoch FROM COALESCE(p.ended_at,
                        CASE WHEN nd.online AND nd.last_seen_at > now() - make_interval(secs => ?) THEN NULL
                             ELSE GREATEST(p.started_at, nd.last_seen_at) END))::bigint AS ended_at
             FROM devices d
             JOIN net_presence p ON p.mac IN (d.mac, d.wifi_mac)
             LEFT JOIN net_devices nd ON nd.mac = p.mac
             WHERE p.started_at <= to_timestamp(?) AND (p.ended_at IS NULL OR p.ended_at >= to_timestamp(?)) $cond
             ORDER BY d.id, p.started_at",
            array_merge([self::STALE_SECONDS, $to, $from], $args)
        );
        foreach ($rows as $row) {
            $id = (int) $row['device_id'];
            if (!isset($devices[$id])) {
                continue;
            }
            $start = (int) $row['started_at'];
            $end = $row['ended_at'] === null ? null : (int) $row['ended_at'];
            if ($end !== null && $end <= $start) {
                continue; // sıfır uzunluk (tarama kesintisinde kapanan aralık)
            }
            // Kablolu ve kablosuz arabirimin aralıkları birleşir (sıralı geldiklerinden yalnız sonuncuyla karşılaştırılır).
            $up = &$devices[$id]['up'];
            $last = count($up) - 1;
            if ($last >= 0 && ($up[$last][1] === null || $up[$last][1] >= $start)) {
                if ($up[$last][1] !== null) {
                    $up[$last][1] = $end === null ? null : max($up[$last][1], $end);
                }
            } else {
                $up[] = [$start, $end];
            }
            unset($up);
        }
        return ['devices' => array_values($devices), 'now' => $now];
    }
}
