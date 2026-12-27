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
 * Cihaz sensörlerini (node_exporter hwmon + smartmon/nvme textfile) anlamlı göstergelere indirger:
 *   cpu_temp   işlemci (coretemp/k10temp)       device_temp  anakart (Super I/O temp1)
 *   acpi_temp  kasa içi (ACPI termal bölge)     disk_temp   disk (SMART 194/190, NVMe)
 *   fan_rpm    işlemci fanı (Super I/O, ASUS dizüstünde EC)   battery_v   CMOS pili (Super I/O in8 = Vbat)
 *   charge_pct dizüstü pilinin doluluğu (%)     charge_v    dizüstü pilinin gerilimi
 *   ac_online  prize takılı mı (1/0)            charge_health   tam dolu kapasite / tasarım kapasitesi (%; yalnız withRange)
 * Super I/O değerleri cihazda sürücü yüklüyse gelir (bkz. actions/node-exporter, Super I/O adımı). Bir göstergeye
 * birden çok seri düşerse (ör. çekirdek başına sıcaklık, bağlı olmayan fan3 = 0) son değeri en yüksek
 * olan seçilir; en düşük/en yüksek değerler de o serinin kendisinden verilir.
 */
final class DeviceSensors
{
    public const KEYS = ['cpu_temp', 'device_temp', 'acpi_temp', 'disk_temp', 'fan_rpm', 'battery_v', 'charge_pct', 'charge_v', 'ac_online', 'charge_health'];

    private const NAMES = "'node_hwmon_temp_celsius', 'node_hwmon_fan_rpm', 'node_hwmon_in_volts',
        'smartmon_temperature_celsius_raw_value', 'smartmon_airflow_temperature_cel_raw_value', 'nvme_temperature_celsius',
        'node_power_supply_capacity', 'node_power_supply_voltage_volt', 'node_power_supply_online', 'node_power_supply_energy_full',
        'node_power_supply_energy_full_design', 'node_power_supply_charge_full', 'node_power_supply_charge_full_design'";

    // nct66 (Nuvoton NCT6683/6686/6687) ve w836 (Winbond) 2026-12-21'de eklendi (actions/node-exporter, kullanıcı isteği).
    private const SUPERIO = "(chip LIKE '%it87%' OR chip LIKE '%nct67%' OR chip LIKE '%nct66%' OR chip LIKE '%f71%' OR chip LIKE '%w836%')";

    private const KEY_SQL = "CASE
        WHEN name = 'node_hwmon_temp_celsius' AND (chip LIKE '%coretemp%' OR chip LIKE '%k10temp%') THEN 'cpu_temp'
        WHEN name = 'node_hwmon_temp_celsius' AND sensor = 'temp1' AND " . self::SUPERIO . " THEN 'device_temp'
        WHEN name = 'node_hwmon_temp_celsius' AND chip LIKE 'thermal_thermal_zone%' THEN 'acpi_temp'
        WHEN name = 'node_hwmon_fan_rpm' THEN 'fan_rpm'
        WHEN name = 'node_hwmon_in_volts' THEN 'battery_v'
        WHEN name LIKE 'smartmon_%' OR name LIKE 'nvme_%' THEN 'disk_temp'
        -- Dizüstü pili (node_exporter powersupplyclass; Windows'ta Ankamon'un sensör sunucusu) — kullanıcı isteği 2026-12-27.
        WHEN name = 'node_power_supply_capacity' THEN 'charge_pct'
        WHEN name = 'node_power_supply_voltage_volt' THEN 'charge_v'
        WHEN name = 'node_power_supply_online' THEN 'ac_online'
        WHEN name IN ('node_power_supply_energy_full', 'node_power_supply_charge_full') THEN 'charge_full'
        WHEN name IN ('node_power_supply_energy_full_design', 'node_power_supply_charge_full_design') THEN 'charge_design'
        -- Çekirdeğin disk sıcaklıkları (hwmon): SATA drivetemp (scsi_…) ve NVMe (nvme_…) — kullanıcı isteği 2026-12-21.
        WHEN name = 'node_hwmon_temp_celsius' AND (chip LIKE 'scsi\\_%' OR chip LIKE 'nvme\\_%') THEN 'disk_temp'
    END";

    /** Sensörler sütununun penceresi: bu süre içinde sensör verisi gelen cihaz "Var" sayılır. */
    public const SEEN_WINDOW = '24 hours';

    /**
     * Son SEEN_WINDOW içinde sensör (metrik izleme / node_exporter → Telegraf) verisi gelen cihazlar ve son geliş anı:
     * [device_id => epoch]. Varlıklar ve Akıllı Tahtalar'ın "Sensörler" sütunu (kullanıcı isteği 2026-11-12). Her
     * cihazda tek seri olan node_boot_time_seconds bakılır: saatlik özet (metrics_1h, ~30 ms) + özetin henüz
     * kapsamadığı son 10 dakikanın ham verisi. Ham tabloda 24 saatlik tarama sıkıştırılmış parçalar yüzünden ~8 sn sürüyordu.
     */
    public static function lastSeenAll(): array
    {
        $rows = Db::all(
            "SELECT device_id, extract(epoch FROM max(t))::bigint AS at FROM (
                 SELECT g.device_id, m.time + interval '1 hour' AS t FROM metrics_1h m JOIN metrics_tag g USING (tag_id)
                 WHERE g.name = 'node_boot_time_seconds' AND m.time > now() - interval '" . self::SEEN_WINDOW . "'
                 UNION ALL
                 SELECT g.device_id, m.time FROM metrics m JOIN metrics_tag g USING (tag_id)
                 WHERE g.name = 'node_boot_time_seconds' AND m.time > now() - interval '10 minutes'
             ) x WHERE device_id ~ '^[0-9]+$' GROUP BY device_id"
        );
        $out = [];
        foreach ($rows as $row) {
            // Saatlik özetin dilimi bitişiyle sayılır; şimdiden ileri olamaz.
            $out[(int) $row['device_id']] = min(time(), (int) $row['at']);
        }
        return $out;
    }

    /** Sensörlü cihaz kümesinin saklanan imzası (FPM havuzunun yazabildiği dizin) ve yenilenme aralığı (sn). */
    private const SIGNATURE_FILE = '/run/ankamon/php/sensor-sig-';
    private const SIGNATURE_TTL = 5;

    /**
     * Sensör verisi gelen cihaz kümesinin imzası ("3:1f0c…"): bir cihazdan ilk sensör verisi gelince ya da SEEN_WINDOW boyunca hiç
     * gelmeyince değişir; arayüz sol menüdeki grup ve alt grupların «Sensörler» seçeneğini sayfa yenilenmeden ekler/kaldırır
     * (kullanıcı isteği 2026-12-24; ui.StatusBar → ui.network.Ops.SENSORS_CHANGED). /system/stats her oturumdan saniyede bir
     * sorulduğundan sonuç SIGNATURE_TTL saniye saklanır; varlık erişimi kısıtlı kullanıcının kümesi (RLS) kendine ayrıdır.
     * @param array<string,mixed> $user
     */
    public static function signature(array $user): string
    {
        $file = self::SIGNATURE_FILE . (AssetGroupScope::restricted($user) ? 'u' . (int) $user['id'] : 'all');
        $age = time() - (int) @filemtime($file);
        if ($age >= 0 && $age < self::SIGNATURE_TTL && ($kept = (string) @file_get_contents($file)) !== '') {
            return $kept;
        }
        $ids = array_keys(self::lastSeenAll());
        sort($ids);
        $signature = count($ids) . ':' . substr(md5(implode(',', $ids)), 0, 12);
        @file_put_contents($file, $signature, LOCK_EX);
        return $signature;
    }

    /**
     * Tüm cihazların son 5 dakikadaki değerleri: [device_id => [key => değer]]. $times verilirse aynı biçimde seçilen değerin
     * ölçüm anı (epoch sn) yazılır — grid hücresinin ipucu değerin hangi zamana ait olduğunu söyler (kullanıcı isteği 2026-12-21).
     */
    public static function latestAll(?array &$times = null): array
    {
        $rows = Db::all(
            "SELECT s.device_id, s.key, last(m.value, m.time) AS last, extract(epoch FROM max(m.time))::bigint AS at
             FROM metrics m
             JOIN (SELECT tag_id, device_id, " . self::KEY_SQL . " AS key
                   FROM metrics_tag WHERE device_id <> '' AND name IN (" . self::NAMES . ")) s USING (tag_id)
             WHERE m.time > now() - interval '5 minutes' AND s.key IS NOT NULL
             GROUP BY s.device_id, s.key, m.tag_id"
        );
        $out = [];
        $times = [];
        foreach ($rows as $row) {
            $id = (int) $row['device_id'];
            $key = $row['key'];
            $value = (float) $row['last'];
            if (!isset($out[$id][$key]) || $value > $out[$id][$key]) {
                $out[$id][$key] = $value;
                $times[$id][$key] = (int) $row['at'];
            }
        }
        return $out;
    }

    /**
     * Tek cihaz: son değer + saklanan tüm geçmişteki (metrics_1h özeti — ayrıntılı veri silinse de
     * kalır) en düşük/en yüksek değer ve zamanları. [key => {value, min, max, min_at, max_at, since}]
     */
    public static function withRange(int $deviceId): array
    {
        $rows = Db::all(
            "WITH s AS (
                 SELECT tag_id, " . self::KEY_SQL . " AS key FROM metrics_tag WHERE device_id = ? AND name IN (" . self::NAMES . ")
             ), h AS (
                 SELECT m.tag_id, m.time, m.min, m.max FROM metrics_1h m JOIN s USING (tag_id) WHERE s.key IS NOT NULL
             ), cur AS (
                 SELECT m.tag_id, last(m.value, m.time) AS last FROM metrics m JOIN s USING (tag_id)
                 WHERE s.key IS NOT NULL AND m.time > now() - interval '5 minutes' GROUP BY m.tag_id
             )
             SELECT s.key, s.tag_id, cur.last,
                    (SELECT min(min) FROM h WHERE h.tag_id = s.tag_id) AS min,
                    (SELECT max(max) FROM h WHERE h.tag_id = s.tag_id) AS max,
                    (SELECT extract(epoch FROM time)::bigint FROM h WHERE h.tag_id = s.tag_id ORDER BY min, time DESC LIMIT 1) AS min_at,
                    (SELECT extract(epoch FROM time)::bigint FROM h WHERE h.tag_id = s.tag_id ORDER BY max DESC, time DESC LIMIT 1) AS max_at,
                    (SELECT extract(epoch FROM min(time))::bigint FROM h WHERE h.tag_id = s.tag_id) AS since
             FROM s LEFT JOIN cur USING (tag_id)
             WHERE s.key IS NOT NULL",
            [(string) $deviceId]
        );
        $out = [];
        foreach ($rows as $row) {
            if ($row['max'] === null && $row['last'] === null) {
                continue;
            }
            $key = $row['key'];
            // Seri seçimi: son değeri olan önce, sonra en yüksek son değer (yoksa en yüksek tepe).
            $rank = $row['last'] !== null ? [1, (float) $row['last']] : [0, (float) $row['max']];
            if (isset($out[$key]) && $out[$key]['rank'] >= $rank) {
                continue;
            }
            $out[$key] = [
                'rank' => $rank,
                'value' => $row['last'] === null ? null : (float) $row['last'],
                'min' => $row['min'] === null ? null : (float) $row['min'],
                'max' => $row['max'] === null ? null : (float) $row['max'],
                'min_at' => $row['min_at'] === null ? null : (int) $row['min_at'],
                'max_at' => $row['max_at'] === null ? null : (int) $row['max_at'],
                'since' => $row['since'] === null ? null : (int) $row['since'],
            ];
        }
        foreach ($out as &$item) {
            unset($item['rank']);
        }
        unset($item);
        // Pil sağlığı: tam dolu kapasite / tasarım kapasitesi. Eşitse yazılmaz: aşınmayı ölçmeyen BIOS'lar ikisine aynı sayıyı verir
        // (on yıllık pil «%100 sağlam» görünürdü — ASUS X551MA, 2026-12-27).
        $full = $out['charge_full']['value'] ?? null;
        $design = $out['charge_design']['value'] ?? null;
        unset($out['charge_full'], $out['charge_design']);
        if ($full > 0 && $design > $full) {
            $out['charge_health'] = ['value' => round(100 * $full / $design, 1), 'min' => null, 'max' => null, 'min_at' => null, 'max_at' => null, 'since' => null];
        }
        return $out;
    }
}
