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
 * Cihazdan log ve sensör verisi alınıyor mu — dolayısıyla cihaz bu işlevler için yapılandırılmış mı (kullanıcı isteği 2026-12-09).
 * Aynı ölçüt iki yerde: Cihaz ayrıntıları penceresinin üstündeki «Log» / «Sensör verisi» satırları (GET /api/devices/{id}?feeds=1,
 * frontend ui.network.LogSensorStatus) ve Genel bakış ▸ Öneriler'deki «log gelmiyor» önerisi (RecommendationsApi noLogForwarding).
 *
 * Log: son WINDOW içinde cihazın bilgisayar adıyla gelen satır. Ad, logs_host_time_idx (host, received_at) kullanılabilsin diye
 * kayıttaki hâli, küçük ve büyük harfli hâliyle aranır (lower(host) = lower(hostname) dizini kullanamaz, 24 saati tarardı). Ad
 * eşleşmezse yedek eşleme cihazın IP'si (ipLogTimes): o adresten AYNI adla en az IP_MIN_LINES satır gelmiş ve bu ad başka IP'deki
 * kayıtlı bir cihazın adı değil. Neden: ağdaki tarama araçları 514. porta tek tük bozuk satır gönderir (adı «GET», «OPTIONS» ya da IP'nin
 * kendisi — 2026-12-09 canlı veride yapılandırılmamış bir cihazın IP'si bu yüzden «log geliyor» görünüyordu); IP'yi başka bir
 * cihazdan devralan cihaza da önceki sahibin logları sayılmamalı. devices.last_log_at / net_devices.last_log_at bu bozuk satırları
 * da saydığından durum için kullanılmaz; net_devices.last_log_at yalnız «bu IP'den hiç satır gelmedi» kısa yolu için.
 * Yönetilen Linux cihaz, Ankamon'un oturum yoklaması yüzünden dakikada birkaç güvenlik logu üretir: log iletimi yapılandırılmış
 * açık cihaz saatlerce sessiz kalmaz. Yine de «gelmiyor» denmesi için cihaz şu an yönetilebilir ve açılışının üstünden SETTLE
 * geçmiş olmalı (kapalı geçen gün ya da yeni açılış yapılandırma eksikliği sayılmaz).
 *
 * Sensör: son 24 saatte metrik verisi (DeviceSensors::lastSeenAll — Varlıklar'ın «Sensörler» sütunuyla aynı ölçüt).
 *
 * Desteklenen işletim sistemi = ilgili hazır komutun betiği bulunan aileler (LOG_ACTION, SENSOR_ACTION; eklentinin sağladığı aile
 * betiği dahil — Platforms::actionFamilies). Log: Linux ve Windows eklentisi etkinse Windows (ext/windows/actions/syslog-target/
 * run.ps1 log istemcisini kurar, 2026-12-14); sensör: aynı kural (ext/windows/actions/node-exporter/run.ps1). Betiği
 * olmayan aile öneriye girmez, pencerede «henüz desteklenmiyor» yazar; bir eklenti o işleme betik getirince kendiliğinden kapsanır.
 */
final class DeviceLogSensorStatus
{
    /** «Log sunucusunu ayarla» (actions/syslog-target). */
    public const LOG_ACTION = 'syslog-target';
    /** «Metrik izlemeyi kur» (actions/node-exporter). */
    public const SENSOR_ACTION = 'node-exporter';
    /** «Metrik izlemeyi kaldır» (actions/node-exporter-remove). */
    private const SENSOR_REMOVE_ACTION = 'node-exporter-remove';
    /** Bu süre içinde log gelen cihaz «log alınıyor» sayılır. */
    public const WINDOW = '24 hours';
    /** Açılıştan sonra bu süre geçmeden «log gelmiyor» denmez. */
    public const SETTLE = '30 minutes';
    /** IP eşlemesinde aynı adla en az bu kadar satır (tarama araçlarının tek tük bozuk satırı sayılmaz). */
    private const IP_MIN_LINES = 10;
    /** «Son log» için geriye bakılan en uzun süre (eski bölümler sıkıştırılmış, tarama pahalı). */
    private const OLDER_WINDOW = '30 days';

    /** SQL: cihazın (b) açılışının üstünden SETTLE geçti (açılış bilgisi yoksa kaydın açılışından). */
    public const SETTLED_SQL = "COALESCE((SELECT max(p.booted_at) FROM device_power_probes p WHERE p.device_id = b.id), b.created_at)
        < now() - interval '" . self::SETTLE . "'";

    /**
     * SQL: cihazın (b) loglarda kullanabileceği adlar: kayıtlı ad ve alan adı atılmış kısa adı (küçük/büyük harf). Windows
     * istemcisi COMPUTERNAME yazar (büyük harf, alan adsız, en çok 15 karakter); kayıt «fanpc.lan» iken log «FANPC» geliyor,
     * cihaz ilk 50 dakika «log gelmiyor» görünüyordu (kullanıcı isteği 2026-12-20). Adı IP olan cihazda kısa ad kullanılmaz.
     */
    private const HOST_NAMES_SQL = "ARRAY[b.hostname, lower(b.hostname), upper(b.hostname)]
        || CASE WHEN b.hostname ~ '^[0-9.]*$' THEN ARRAY[]::text[]
                ELSE ARRAY[lower(split_part(b.hostname, '.', 1)), upper(left(split_part(b.hostname, '.', 1), 15))] END";

    /** SQL: logs l satırı cihazın (b) bilgisayar adıyla geldi (dizinli; NOT EXISTS içinde). */
    private const HOST_MATCH_SQL = 'l.host = ANY (' . self::HOST_NAMES_SQL . ')';

    /**
     * SQL: cihazın (b) bilgisayar adıyla son $window içinde gelen son logun zamanı (yoksa NULL). Ad biçimleri tek tek, dizin
     * sırasıyla aranır: max(received_at) + host = ANY(...) planlayıcıyı received_at dizinini geriye taramaya itiyordu (logu
     * olmayan cihazda 24 saatin bütün satırları, ~4 sn — 2026-12-09 canlı ölçüm; bu biçimle ~15 ms).
     */
    private static function lastHostLogSql(string $window): string
    {
        return "(SELECT max(t.at) FROM unnest(" . self::HOST_NAMES_SQL . ") AS v(h),
                    LATERAL (SELECT l.received_at AS at FROM logs l WHERE l.host = v.h AND l.received_at > now() - interval '$window'
                             ORDER BY l.received_at DESC LIMIT 1) t)";
    }

    /** @return string[] hazır işlemin betiği bulunan işletim sistemi aileleri; işlem yoksa boş */
    public static function families(string $actionId): array
    {
        $dir = Actions::dir($actionId);
        return $dir === null ? [] : array_values(array_filter(Platforms::actionFamilies($dir),
            static fn($family) => preg_match('/^[a-z0-9_]+$/', (string) $family) === 1));
    }

    /** SQL koşulu: cihazın (b) ailesi hazır işlemin desteklediği ailelerden (aile bilinmiyorsa Linux sayılır). */
    public static function familySql(string $actionId): string
    {
        $families = self::families($actionId);
        return $families ? "COALESCE(device_os_family(b.id), 'linux') IN ('" . implode("', '", $families) . "')" : 'false';
    }

    /**
     * Verilen cihazlardan son WINDOW içinde logu GELMEYENLER (önce ad, gerekirse IP eşlemesi).
     * @param int[] $ids
     * @return int[]
     */
    public static function silentLogIds(array $ids): array
    {
        if (!$ids) {
            return [];
        }
        $rows = Db::all(
            "SELECT b.id, host(b.ip) AS ip,
                    EXISTS (SELECT 1 FROM net_devices nd WHERE nd.ip = b.ip
                              AND nd.last_log_at > now() - interval '" . self::WINDOW . "') AS ip_seen
               FROM devices b
              WHERE b.id = ANY (?::int[])
                AND NOT EXISTS (SELECT 1 FROM logs l WHERE " . self::HOST_MATCH_SQL . "
                                  AND l.received_at > now() - interval '" . self::WINDOW . "')",
            ['{' . implode(',', array_map('intval', $ids)) . '}']
        );
        // IP'sinden hiç satır gelmeyen cihaz kesin sessiz; yalnız satır gelenler için tek tarama.
        $ips = array_values(array_unique(array_map(static fn($r) => (string) $r['ip'],
            array_filter($rows, static fn($r) => $r['ip_seen'] && $r['ip'] !== null))));
        $seen = $ips ? self::ipLogTimes($ips) : [];
        $silent = array_filter($rows, static fn($r) => !isset($seen[(string) $r['ip']]));
        return array_values(array_map(static fn($r) => (int) $r['id'], $silent));
    }

    /**
     * IP eşlemesi: adreslerden son WINDOW içinde gelen, aynı adla en az IP_MIN_LINES satırlık ve adı başka IP'deki kayıtlı bir
     * cihazın adı olmayan (IP'yi önceden kullanan cihazın logu sayılmasın) log akışının son zamanı. from_ip'nin dizini yok: son 24 saati bir kez tarar (~0,2 sn) — yalnız ad eşlemesi
     * tutmayan ve IP'sinden satır gelmiş cihazlar için çağrılır.
     * @param string[] $ips
     * @return array<string,int> ip → epoch
     */
    private static function ipLogTimes(array $ips): array
    {
        $list = '{' . implode(',', array_map(static fn($ip) => '"' . addcslashes($ip, '"\\') . '"', $ips)) . '}';
        $rows = Db::all(
            "SELECT x.ip, extract(epoch FROM max(x.at))::bigint AS at FROM (
                 SELECT l.from_ip AS ip, lower(l.host) AS h, max(l.received_at) AS at FROM logs l
                  WHERE l.received_at > now() - interval '" . self::WINDOW . "' AND l.from_ip = ANY (?::text[])
                    AND l.host <> '' AND l.host <> l.from_ip
                  GROUP BY 1, 2 HAVING count(*) >= " . self::IP_MIN_LINES . ") x
              WHERE NOT EXISTS (SELECT 1 FROM devices o WHERE lower(o.hostname) = x.h AND o.ip IS DISTINCT FROM x.ip::inet)
              GROUP BY x.ip",
            [$list]
        );
        return array_column(array_map(static fn($r) => ['ip' => (string) $r['ip'], 'at' => (int) $r['at']], $rows), 'at', 'ip');
    }

    /**
     * Açık olduğu hâlde sensör sunucusu yanıt vermeyen cihazların kurulum durumu (kullanıcı isteği 2026-12-30: Ekranlar'da kutucuğun alt
     * barında «Sensör izleme kurulu değil»). «Kurulu değil» yalnız kanıtla denir; kurulu olup veri göndermeyen, kapalı ya da şu an
     * yönetilemeyen (doğrulanamayan) cihaz öyle görünmez. Kanıtlar, güçlüden zayıfa:
     *   1. Kurulum izi yok ve son başarılı «Metrik izlemeyi kaldır» işinden sonra veri gelmemiş → missing.
     *   2. Kurulum izi (facts.components.marks) ya da bilgi kartında okunan paket/kitaplık (…third) var → silent (kurulu, çalışmıyor).
     *   3. Bileşenler cihazda okunmuş (third dolu) ve izleme bulunmamış; okumadan sonra da veri gelmemiş → missing.
     *   4. Bileşenler hiç okunmamış: Ankamon bu cihazdan hiçbir zaman sensör verisi almadıysa → missing, aldıysa silent.
     * Yanıt veren cihaz için sorgu yapılmaz: liste genellikle tek tük cihaza iner, hiç yoksa veri tabanına gidilmez.
     * @param array<int,array<string,mixed>> $rows DevicesApi satırları (id, online, manageable, monitor_enabled, exporter_ok, os_family)
     * @return array<int,string> cihaz → missing | silent | disabled («Sensör verisi toplansın» kapalı) | unsupported (bu işletim
     *   sisteminde kurulumu yok); burada olmayan cihaz için söylenecek bir şey yoktur
     */
    public static function sensorSetup(array $rows): array
    {
        $families = null;
        $out = $ask = [];
        foreach ($rows as $row) {
            if (empty($row['online']) || empty($row['manageable']) || !empty($row['exporter_ok'])) {
                continue;
            }
            $families ??= self::families(self::SENSOR_ACTION);
            $id = (int) $row['id'];
            if (!in_array((string) ($row['os_family'] ?? '') ?: 'linux', $families, true)) {
                $out[$id] = 'unsupported';
            } elseif (empty($row['monitor_enabled'])) {
                $out[$id] = 'disabled';
            } else {
                $ask[] = $id;
            }
        }
        if (!$ask) {
            return $out;
        }
        $facts = Db::all(
            "SELECT b.id, b.facts #>> '{components,marks," . self::SENSOR_ACTION . "}' IS NOT NULL AS marked,
                    COALESCE(b.facts #>> '{components,third,pkg:prometheus-node-exporter}', b.facts #>> '{components,third,lhm}') IS NOT NULL AS found,
                    CASE WHEN COALESCE(b.facts #>> '{components,third}', '{}') NOT IN ('{}', '[]')
                         THEN (b.facts->>'hw_collected_at')::numeric::bigint END AS read_at,
                    g.tags IS NOT NULL AS had_data,
                    CASE WHEN b.facts #>> '{components,marks," . self::SENSOR_ACTION . "}' IS NULL THEN
                        extract(epoch FROM (SELECT max(l.at) FROM unnest(g.tags) AS v(tag),
                            LATERAL (SELECT m.time AS at FROM metrics_1h m WHERE m.tag_id = v.tag ORDER BY m.time DESC LIMIT 1) l))::bigint END AS data_at,
                    (SELECT extract(epoch FROM max(t.finished_at))::bigint FROM job_targets t JOIN jobs j ON j.id = t.job_id
                      WHERE t.device_id = b.id AND t.status = 'ok' AND j.type = 'action' AND j.params->>'action' = '" . self::SENSOR_REMOVE_ACTION . "') AS removed_at
               FROM devices b
               LEFT JOIN LATERAL (SELECT array_agg(mt.tag_id) AS tags FROM metrics_tag mt
                                   WHERE mt.device_id = b.id::text AND mt.name = 'node_boot_time_seconds') g ON true
              WHERE b.id = ANY (?::int[])",
            ['{' . implode(',', $ask) . '}']
        );
        foreach ($facts as $f) {
            $out[(int) $f['id']] = self::sensorVerdict($f);
        }
        return $out;
    }

    /**
     * sensorSetup kuralları (yukarıdaki sıra). data_at: verinin geldiği son saatin başı; izi olan cihazda gerekmez, sorulmaz (null).
     * @param array{marked: mixed, found: mixed, read_at: mixed, had_data: mixed, data_at: mixed, removed_at: mixed} $f
     */
    public static function sensorVerdict(array $f): string
    {
        $dataAt = (int) ($f['data_at'] ?? 0);
        if (empty($f['marked']) && $f['removed_at'] !== null && (int) $f['removed_at'] >= $dataAt) {
            return 'missing';
        }
        if (!empty($f['marked']) || !empty($f['found'])) {
            return 'silent';
        }
        if ($f['read_at'] !== null) {
            return $dataAt < (int) $f['read_at'] ? 'missing' : 'silent';
        }
        return empty($f['had_data']) ? 'missing' : 'silent';
    }

    /**
     * Cihaz ayrıntıları penceresi için tek cihazın durumu.
     * @param array $device DevicesApi satırı (id, ip, os_family, manageable, monitor_enabled, exporter_ok)
     * @return array{family_label: string, log: array, sensors: array}
     *   log.state: ok | unsupported | silent (açık, yönetilebilir, log yok) | starting (yeni açıldı) | offline (değerlendirilemiyor)
     *   sensors.state: ok | unsupported | disabled («Sensör verisi toplansın» kapalı) | starting (port yanıt veriyor, veri yok) |
     *   silent (yönetilebilir ama metrik izleme yanıt vermiyor) | offline
     */
    public static function forDevice(array $device): array
    {
        $id = (int) $device['id'];
        $row = Db::one(
            "SELECT extract(epoch FROM " . self::lastHostLogSql(self::WINDOW) . ")::bigint AS log_at,
                    EXISTS (SELECT 1 FROM net_devices nd WHERE nd.ip = b.ip
                              AND nd.last_log_at > now() - interval '" . self::WINDOW . "') AS ip_seen,
                    " . self::SETTLED_SQL . " AS settled
               FROM devices b WHERE b.id = ?",
            [$id]
        ) ?? ['log_at' => null, 'ip_seen' => false, 'settled' => false];
        $logAt = $row['log_at'] !== null ? (int) $row['log_at'] : null;
        $via = $logAt !== null ? 'host' : null;
        $ip = (string) ($device['ip'] ?? '');
        if ($logAt === null && $row['ip_seen'] && $ip !== '') {
            $logAt = self::ipLogTimes([$ip])[$ip] ?? null;
            $via = $logAt !== null ? 'ip' : null;
        }
        $lastAt = null;
        if ($logAt === null) {
            // Pencerede «son log» bilgisi: WINDOW'dan eski, ad eşlemeli son satır (OLDER_WINDOW'la sınırlı).
            $lastAt = Db::value(
                "SELECT extract(epoch FROM " . self::lastHostLogSql(self::OLDER_WINDOW) . ")::bigint FROM devices b WHERE b.id = ?",
                [$id]
            );
        }
        $family = (string) ($device['os_family'] ?? '') ?: 'linux';
        $manageable = !empty($device['manageable']);
        $log = match (true) {
            $logAt !== null => 'ok',
            !in_array($family, self::families(self::LOG_ACTION), true) => 'unsupported',
            $manageable && $row['settled'] => 'silent',
            $manageable => 'starting',
            default => 'offline',
        };
        $sensorsAt = DeviceSensors::lastSeenAll()[$id] ?? null;
        $sensors = match (true) {
            $sensorsAt !== null => 'ok',
            !in_array($family, self::families(self::SENSOR_ACTION), true) => 'unsupported',
            empty($device['monitor_enabled']) => 'disabled',
            !empty($device['exporter_ok']) => 'starting',
            $manageable => 'silent',
            default => 'offline',
        };
        return [
            'family_label' => (string) (Platforms::catalog()['families'][$family]['label'] ?? $family),
            'log' => ['state' => $log, 'at' => $logAt, 'last_at' => $lastAt !== null ? (int) $lastAt : null, 'via' => $via],
            'sensors' => ['state' => $sensors, 'at' => $sensorsAt],
        ];
    }
}
