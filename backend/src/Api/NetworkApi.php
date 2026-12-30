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
use Ankamon\Core\AssetRemoval;
use Ankamon\Core\Audit;
use Ankamon\Core\Auth;
use Ankamon\Core\ClientComponents;
use Ankamon\Core\Db;
use Ankamon\Core\DeviceBootSettings;
use Ankamon\Core\DevicePing;
use Ankamon\Core\PrivilegedMode;
use Ankamon\Core\Request;

/**
 * Ağ envanteri (sol menü "Ağ"): sunucunun bağlı olduğu fiziksel ağlar ve oralarda görülen bütün
 * cihazlar (çevrimdışı olanlar dahil). Kayıtların çoğunu tarayıcı açar — worker/ankamon/netscan;
 * şema db/migrations/015_network_inventory.sql. Cihaz kimliği MAC adresidir.
 *
 * Canlı güncelleme: arayüz state()'i birkaç saniyede bir okur; version değişmişse listeyi yeniden çeker.
 */
final class NetworkApi
{
    // Arayüzdeki tür listesi ile worker/ankamon/netscan/classify.py adları aynı tutulur (serbest metin de kabul edilir).
    // location: Fiziksel konum (Tesis Envanteri kodu il.ilçe.tesis.bina.kat.salon ya da serbest metin; göç 054 — bağlı cihazla eş).
    /**
     * Ağ sütunu (kullanıcı isteği 2026-11-27): bir IP'nin düştüğü ağın görünen adı — kullanıcının verdiği ad, yoksa
     * sunucunun o ağa bağlı arabirim(ler)i ("eth0"), o da yoksa CIDR. IP'yi içeren en dar ağ seçilir. Varlıklar
     * (net_devices d) ve cihaz/grup listesi (devices b, DevicesApi) aynı ifadeyi kullanır; nw takma adı çakışmasın diye.
     */
    public const NETWORK_LABEL_SQL = "COALESCE(NULLIF(nw.name, ''), NULLIF(array_to_string(nw.ifaces, ', '), ''), nw.cidr::text)";
    /** Kullanım: NETWORK_OF_IP_SQL . '<ip ifadesi>' . NETWORK_OF_IP_END (sabit ifadelerde de çalışsın diye iki parça). */
    public const NETWORK_OF_IP_SQL = '(SELECT ' . self::NETWORK_LABEL_SQL . ' FROM net_networks nw WHERE nw.cidr >>= ';
    public const NETWORK_OF_IP_END = ' ORDER BY masklen(nw.cidr) DESC LIMIT 1)';

    /**
     * Varlıklar'ın donanım sütunları (kullanıcı isteği 2026-12-15): bağlı cihaz kaydının (devices.facts) donanım bilgisi — worker
     * executor/hwfacts.py'nin SSH ile topladığı anahtarlardan YALNIZ bunlar gönderilir (hesap listesi, ağ adresleri gibi
     * değişken/kişisel bilgiler gelmez). Arayüz tarafı: ui.network.HardwareColumns.FIELDS.
     */
    private const HW_KEYS = ['product', 'serial', 'motherboard_model', 'bios_version', 'arch',
        'cpu_model', 'cpu_cores', 'cpu_phys_cores', 'cpu_max_mhz',
        'mem_type', 'mem_speed', 'mem_timing', 'mem_modules',
        'disk_model', 'disk_rotational', 'smart_health', 'smart_life_left_pct',
        'gpu', 'gpu_shared_bytes', 'screens', 'touch', 'eth_chip', 'eth_speed_mbps', 'eth_max_mbps', 'wifi_driver',
        'os_name', 'kernel_version',
        // Fiziksel disk/RAM (worker executor/hwphys — cihaz ilk yönetilebilir olduğunda okunur): Disk ve RAM sütunlarının tek kaynağı.
        'phys_disk_bytes', 'phys_disk_count', 'phys_disk_model', 'phys_disk_kind', 'phys_ram_bytes', 'phys_ram_modules',
        'phys_ram_type', 'phys_ram_speed', 'phys_ram_estimated'];

    /** Yalnız görünür varlık (IP ile ulaşılamaz; göç 135) — net_devices d takma adıyla. */
    public const VISIBLE_ONLY_SQL = 'net_visible_only(d.network_id, d.ip, d.source, d.ip_reach)';
    public const VISIBLE_ONLY_MESSAGE = 'Yalnız görünür varlık: ağda ARP ile görülüyor ama Ankamon ona IP ile ulaşamıyor; bu işlem yapılamaz.';

    private const TEXT_LIMITS = ['label' => 120, 'device_type' => 60, 'model' => 160, 'notes' => 2000, 'hostname' => 160, 'location' => 120];

    public function index(): array
    {
        $networks = Db::all(
            // Varlıklar ▸ Ağlar ipucu (kullanıcı isteği 2026-12-23): ağ adresi, maske, geçit, sunucunun bu ağdaki BÜTÜN adresleri
            // (local_ips) ve ağla örtüşen son DHCP teklifleri (worker netscan DHCP yoklaması, net_dhcp_offers — göç 130).
            // source/scan_iface/evidence: kendiliğinden bulunan yabancı blok (pasif ARP ya da DHCP; bkz. netscan/discovery.py).
            "SELECT n.id, n.cidr::text AS cidr, n.name, n.ifaces, host(n.local_ip) AS local_ip, n.local_ips,
                    host(netmask(n.cidr)) AS netmask, host(n.gateway) AS gateway, n.attached, n.scan_enabled, n.notes,
                    n.source, n.scan_iface, n.evidence, extract(epoch FROM n.discovered_at)::bigint AS discovered_at,
                    extract(epoch FROM n.seen_at)::bigint AS seen_at,
                    extract(epoch FROM n.last_scan_at)::bigint AS last_scan_at, n.last_scan_ms,
                    (SELECT COALESCE(json_agg(json_build_object('iface', o.iface, 'server', host(o.server), 'cidr', o.cidr::text,
                                     'offered', host(o.offered), 'options', o.options, 'seen_at', extract(epoch FROM o.last_seen_at)::bigint)
                                     ORDER BY o.last_seen_at DESC), '[]')
                       FROM net_dhcp_offers o WHERE o.cidr && n.cidr) AS dhcp,
                    count(d.id) AS devices, count(d.id) FILTER (WHERE d.online) AS online
             FROM net_networks n LEFT JOIN net_devices d ON d.network_id = n.id
             GROUP BY n.id ORDER BY n.attached DESC, n.source = 'iface' DESC, n.cidr"
        );
        foreach ($networks as &$network) {
            $network['ifaces'] = self::pgArray((string) $network['ifaces']);
            $network['local_ips'] = self::pgArray((string) $network['local_ips']);
            $network['dhcp'] = json_decode((string) $network['dhcp'], true) ?: [];
        }
        unset($network);
        return ['networks' => $networks] + $this->state();
    }

    /** Ucuz yoklama: tarayıcının durumu + liste sürümü. */
    public function state(): array
    {
        $row = Db::one('SELECT version, state, extract(epoch FROM updated_at)::bigint AS updated_at FROM netscan_state WHERE id = 1');
        return [
            'version' => (int) ($row['version'] ?? 0),
            'state' => json_decode((string) ($row['state'] ?? '{}'), true) ?: new \stdClass(),
            'state_at' => (int) ($row['updated_at'] ?? 0),
            'now' => time(),
        ];
    }

    /** ?network=<id> (0/boş: tüm ağlar), ?device=<id> (yalnız o cihazın cihaz satırı — Cihaz ayrıntıları penceresi).
     * Her cihaz kendi servis listesiyle döner. */
    public function devices(Request $request, ?array $user = null): array
    {
        $network = $request->queryInt('network', 0, 0, PHP_INT_MAX);
        $deviceFilter = $request->queryInt('device', 0, 0, PHP_INT_MAX);
        $state = $this->state();
        // Ayrıcalıklı kip (bkz. Core\PrivilegedMode): ayrıcalıklı olmayan kullanıcıya, gizli kipte üretilen komutla gelen
        // (henüz onaylanmamış) istemcinin "Onay bekliyor" durumu da gösterilmez.
        // Onay bekleyen katılım isteği (kullanıcı isteği 2026-12-01): cihaz katılım komutunu çalıştırdı ama henüz güvenilir istemci
        // olarak onaylanmadı; reddedilen istek de verilir (kullanıcı isteği 2026-12-25). MAC ile eşleşir, tek kaynak SshTrustApi.
        $requests = SshTrustApi::openRequestsByMac(Auth::privileged($user));
        $devices = Db::all(
            "SELECT d.id, d.network_id, n.cidr::text AS network, d.mac::text AS mac, host(d.ip) AS ip, d.hostname,
                    d.label, d.vendor, COALESCE(NULLIF(d.device_type, ''), d.type_auto) AS device_type,
                    d.device_type AS device_type_manual, d.type_auto,
                    COALESCE(NULLIF(d.model, ''), d.model_auto) AS model, d.model AS model_manual, d.model_auto,
                    -- Bağlı cihaz kaydının donanım bilgisi (üretici + ürün adı — Cihaz ayrıntıları ▸ Cihaz ▸ Model): Varlıklar'ın
                    -- «Marka / model» sütunu elle/otomatik değer yoksa bunu gösterir (kullanıcı isteği 2026-12-07).
                    NULLIF(btrim(b.facts->>'product'), '') AS hw_product,
                    -- Donanım sütunları: izinli anahtarlar (HW_KEYS, sabit liste — kullanıcı girdisi değil) ve toplama anı.
                    COALESCE((SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(b.facts) e
                               WHERE e.key IN ('" . implode("','", self::HW_KEYS) . "')
                                 AND e.value <> 'null'::jsonb AND e.value <> '\"\"'::jsonb), '{}'::jsonb) AS hw,
                    CASE WHEN (b.facts->>'hw_collected_at') ~ '^[0-9]+$' THEN (b.facts->>'hw_collected_at')::bigint END AS hw_at,
                    -- Fiziksel disk/RAM'in okunduğu an (worker executor/hwphys): Disk/RAM hücresinin ipucu (kullanıcı isteği 2026-12-21).
                    CASE WHEN (b.facts->>'phys_at') ~ '^[0-9]+$' THEN (b.facts->>'phys_at')::bigint END AS phys_at,
                    d.os_guess, extract(epoch FROM d.os_guess_at)::bigint AS os_guess_at, d.notes, d.location, d.source, d.online, d.etap,
                    -- Erişim (kullanıcı isteği 2026-12-25, göç 135): 'visible' = yalnız ARP'de görünüyor, IP ile ulaşılamıyor; 'ip' = IP ile
                    -- ulaşılır. Durum ve Yönetilebilir'den bağımsızdır. ip_reach_at: tarayıcının son IP yoklaması.
                    CASE WHEN " . self::VISIBLE_ONLY_SQL . " THEN 'visible' ELSE 'ip' END AS access,
                    extract(epoch FROM d.ip_reach_at)::bigint AS ip_reach_at,
                    -- IP/maske ve sunucunun o ağa bağlı olduğu arabirim(ler) (kullanıcı isteği 2026-11-09: tek listede iki sütun).
                    CASE WHEN d.ip IS NULL THEN NULL ELSE host(d.ip) || '/' || masklen(n.cidr) END AS ip_mask,
                    array_to_string(n.ifaces, ', ') AS iface,
                    -- Son log: cihazın IP'sinden (worker tasks/net_device_logs.py) ya da bağlı cihazın kaydından (ad eşleşmesi).
                    extract(epoch FROM GREATEST(d.last_log_at, b.last_log_at))::bigint AS last_log_at,
                    extract(epoch FROM d.first_seen_at)::bigint AS first_seen_at,
                    -- Eklenme zamanı (kullanıcı isteği 2026-12-30): varlığın Ankamon'da ilk kez kimlik aldığı an (varlık ya da cihaz kaydından
                    -- eskisi; first_seen_at birleştirilmiş eski kayıtların anını da taşır — göç 068). Grup grid'inde de aynı (DevicesApi).
                    extract(epoch FROM LEAST(d.created_at, d.first_seen_at, b.created_at))::bigint AS added_at,
                    extract(epoch FROM d.last_seen_at)::bigint AS last_seen_at,
                    extract(epoch FROM d.state_changed_at)::bigint AS state_changed_at,
                    extract(epoch FROM d.services_scanned_at)::bigint AS services_scanned_at,
                    d.services_requested_at IS NOT NULL AS services_requested,
                    extract(epoch FROM d.shares_scanned_at)::bigint AS shares_scanned_at,
                    d.shares_requested_at IS NOT NULL AS shares_requested, d.shares_auth,
                    extract(epoch FROM d.activity_at)::bigint AS activity_at, d.activity_pps,
                    extract(epoch FROM d.flow_at)::bigint AS flow_at, d.flow_pps, d.flow_kbps, d.flow_proto,
                    -- device_id: Ankamon'un yönettiği cihaz kaydı. record_id: varlığın kaydı, yönetilmese de (göç 132, kullanıcı
                    -- isteği 2026-12-24) — istemci kurma işinin hedefi.
                    CASE WHEN NOT b.asset_only THEN b.id END AS device_id, b.id AS record_id,
                    CASE WHEN NOT b.asset_only THEN COALESCE(NULLIF(b.label, ''), b.hostname) END AS device_name,
                    -- Başarım skoru (göç 107): 7-Zip benchmark, MIPS; Varlıklar'ın başta gizli «Başarım» sütunu.
                    b.perf_score, extract(epoch FROM b.perf_at)::bigint AS perf_at,
                    -- BIOS başlatma ayarları (göç 144): «Başlatma» sütunu, Varlıklar ve grup grid'lerinde aynı (kullanıcı isteği 2026-12-30).
                    " . DeviceBootSettings::COLUMN_SQL . " AS boot_settings,
                    -- İstemci ekleme (katılım) betiğinin bu cihazdaki kurulu sürümü (Varlıklar'ın «İstemci sürümü» sütunu, kullanıcı
                    -- isteği 2026-12-22): yalnız istemcide (kaldırılmış istemcinin kalan izi gösterilmez); aile (os_family) katalogdaki son sürümle karşılaştırılır — bkz. aşağıdaki PHP döngüsü.
                    device_os_family(b.id) AS os_family,
                    CASE WHEN NOT b.asset_only THEN b.facts#>>'{components,marks,katilim,version}' END AS enroll_version,
                    CASE WHEN NOT b.asset_only THEN b.facts#>>'{components,marks,katilim,date}' END AS enroll_date,
                    -- Keşif: satır listeye nasıl girdi (scan|syslog|manual|self). Taramayla açılmış ama cihaz daha önce
                    -- Cihazlar'a loglarından (syslog) ya da elle (manual) girmişse o ilk yol.
                    CASE WHEN d.source = 'scan' AND b.source IN ('syslog', 'manual') AND b.created_at < d.first_seen_at
                         THEN b.source ELSE d.source END AS discovery,
                    -- Bütün keşif kaynakları (Keşif sütunu — kullanıcı isteği 2026-11-09): sunucunun kendisi, ağ taraması
                    -- (ARP'de görüldü), log gönderimi (cihaz IP'sinden ya da cihaz kaydına log geldi), elle ekleme.
                    array_to_json(array_remove(ARRAY[
                        CASE WHEN d.source = 'self' THEN 'self' END,
                        CASE WHEN d.source = 'scan' OR (d.source <> 'self' AND d.last_seen_at IS NOT NULL) THEN 'scan' END,
                        CASE WHEN d.last_log_at IS NOT NULL OR b.last_log_at IS NOT NULL OR b.source = 'syslog' THEN 'syslog' END,
                        CASE WHEN d.source = 'manual' OR b.source = 'manual' THEN 'manual' END
                    ], NULL)) AS discoveries,
                    k.label AS known_alias,
                    -- Ağ sütunu: IP'nin düştüğü ağın adı; IP'si bilinmeyen satırda kaydın bağlı olduğu ağ.
                    COALESCE(" . self::NETWORK_OF_IP_SQL . 'd.ip' . self::NETWORK_OF_IP_END . ",
                             (SELECT " . self::NETWORK_LABEL_SQL . " FROM net_networks nw WHERE nw.id = d.network_id)) AS network_name,
                    COALESCE((SELECT json_agg(json_build_object('proto', s.proto, 'port', s.port, 'service', s.service,
                                  'product', s.product, 'version', s.version, 'extra', s.extra) ORDER BY s.port, s.proto)
                              FROM net_services s WHERE s.device_id = d.id), '[]') AS services,
                    COALESCE((SELECT json_agg(json_build_object('name', sh.name, 'stype', sh.stype,
                                  'comment', sh.comment, 'path', sh.path) ORDER BY sh.stype, sh.name)
                              FROM net_shares sh WHERE sh.device_id = d.id), '[]') AS shares
             FROM net_devices d
             JOIN net_networks n ON n.id = d.network_id
             -- Cihaz bir cihaza ait mi: kablolu MAC (devices.mac) ya da Wi-Fi kartının MAC'i (devices.wifi_mac, göç 043);
             -- aynı adres iki kayıtta varsa kablolu eşleşme önce.
             LEFT JOIN devices b ON b.id = (SELECT x.id FROM devices x WHERE x.mac = d.mac OR x.wifi_mac = d.mac
                                           ORDER BY x.asset_only, (x.mac = d.mac) IS TRUE DESC, x.id LIMIT 1)
             -- MAC ↔ takma ad kaydı (göç 016; okul envanterinden): grid'in Takma ad sütunu.
             LEFT JOIN net_known_aliases k ON k.mac = d.mac
             WHERE (? = 0 OR d.network_id = ?) AND (? = 0 OR b.id = ?)
             ORDER BY d.online DESC, d.last_seen_at DESC NULLS LAST, d.ip NULLS LAST, d.mac",
            [$network, $network, $deviceFilter, $deviceFilter]
        );
        $enrollLatest = [];   // aile → katalogdaki son katılım betiği sürümü (istek başına önbellek)
        foreach ($devices as &$device) {
            $device += SshTrustApi::openRequestOf($requests, [$device['mac']]);
            $device['services'] = json_decode((string) $device['services'], true) ?: [];
            $device['shares'] = json_decode((string) $device['shares'], true) ?: [];
            $device['discoveries'] = json_decode((string) $device['discoveries'], true) ?: [];
            $device['hw'] = json_decode((string) $device['hw'], true) ?: new \stdClass();
            // Ankamon'un cihaza eriştiğini belli eder: gizli cihazda ayrıcalıksız kullanıcıya verilmez (bkz. Core\PrivilegedMode).
            $device['boot_settings'] = !PrivilegedMode::active($user) && PrivilegedMode::isHiddenMac($device['mac'])
                ? null : DeviceBootSettings::row($device['boot_settings'] ?? null);
            // «İstemci sürümü» sütunu (kullanıcı isteği 2026-12-22): kurulu (cihaz izi) ve katalogdaki son sürüm, ikisi de
            // tam sayı ya da null; ipucunda eski → yeni (frontend page.Devices.enrollVersionText/Hint).
            $installed = $device['enroll_version'] ?? null;
            $device['enroll_version'] = $installed !== null && ctype_digit((string) $installed) ? (int) $installed : null;
            $family = in_array($device['os_family'] ?? null, ['linux', 'windows'], true) ? $device['os_family'] : '';
            if ($family !== '' && !array_key_exists($family, $enrollLatest)) {
                $c = ClientComponents::enrollComponent($family);
                $enrollLatest[$family] = [
                    'version' => $c !== null ? (int) ($c['version'] ?? 0) : null,
                    'date' => $c !== null && is_string($c['date'] ?? null) ? $c['date'] : null,
                ];
            }
            $device['enroll_latest'] = $family !== '' ? $enrollLatest[$family]['version'] : null;
            $device['enroll_latest_date'] = $family !== '' ? $enrollLatest[$family]['date'] : null;
        }
        unset($device);
        // Sensörler sütunu: bağlı cihaz kaydına son 24 saatte sensör verisi geldi mi (bkz. Core\DeviceSensors::lastSeenAll).
        $sensors = \Ankamon\Core\DeviceSensors::lastSeenAll();
        // Ankamon'un kendi kartının MAC'i: arayüz "MAC (Ankamon:eth0)" yazar (kullanıcı isteği 2026-11-26, bkz. hostMacs).
        $hostMacs = self::hostMacs();
        foreach ($devices as &$device) {
            $device['sensors_at'] = $device['device_id'] !== null ? ($sensors[(int) $device['device_id']] ?? null) : null;
            $device['own'] = AssetRemoval::isOwn($user, $device['mac']);   // kullanıcının kendi eklediği varlık (silebilir)
            $device['host_iface'] = $hostMacs[strtolower((string) $device['mac'])] ?? null;
        }
        unset($device);
        // Donanım sınıfı (bkz. migration 018, worker netscan/hwclass.py — eklentinin sağlayıcısı doldurur); yoksa null.
        $devices = array_map(static fn(array $d) => ['etap' => $d['etap'] === null ? null : json_decode((string) $d['etap'], true)] + $d, $devices);
        return ['devices' => $devices] + $state;
    }

    /**
     * Ankamon'un çalıştığı bilgisayarın ağ kartları: [mac => arabirim adı] (konteyner host ağında — /sys/class/net host'un
     * kartlarıdır). Döngü ve Docker'ın iç arabirimleri atlanır. Arayüz bu MAC'leri "aa:bb:… (Ankamon:eth0)" diye gösterir.
     */
    public static function hostMacs(): array
    {
        $map = [];
        foreach (glob('/sys/class/net/*/address') ?: [] as $file) {
            $name = basename(dirname($file));
            if ($name === 'lo' || preg_match('/^(docker|br-|veth)/', $name)) {
                continue;
            }
            $mac = strtolower(trim((string) @file_get_contents($file)));
            if ($mac !== '' && $mac !== '00:00:00:00:00:00' && !isset($map[$mac])) {
                $map[$mac] = $name;
            }
        }
        return $map;
    }

    /**
     * GET /api/network/locations → {locations: [{value, count}], prefix, kilitler}: daha önce girilmiş fiziksel konumlar (varlıklar ve
     * cihazlar; en çok kullanılan önce) — düzenleme pencerelerindeki hazır değer listesi. prefix: Ayarlar ▸ Kuruluş'taki
     * il.ilçe.tesis kodlarından kodun öneki ("55.11.165."; kodlar eksikse boş).
     * kilitler: numara kilitleri (Core\EnvanterNumaraKilidi) — kilitliyken kutu salt okunur açılır.
     */
    public function locations(Request $request, array $user): array
    {
        // Rota 'user' düzeyinde (Cihaz ayrıntıları hem Varlıklar'dan hem Akıllı Tahtalar'dan, Demirbaş kartından da açılır);
        // konum adları cihaz bilgisidir: bu ekranlardan birine yetkisi olmayan kullanıcıya verilmez (kullanıcı isteği
        // 2026-11-27, en az yetki — arayüz ret alınca boş listeyle sürer, bkz. ui.network.PhysicalLocation.load).
        if (!Auth::can($user, 'network') && !Auth::can($user, 'devices') && !Auth::can($user, 'demirbas')) {
            throw ApiError::forbidden();
        }
        $rows = Db::all(
            "SELECT location AS value, count(*) AS count FROM (
                 SELECT location FROM net_devices WHERE location <> ''
                 UNION ALL
                 -- Varlık kaydı olmayan cihazlar (eş değer net_devices'ta zaten sayıldı).
                 SELECT b.location FROM devices b WHERE b.location <> ''
                   AND NOT EXISTS (SELECT 1 FROM net_devices nd WHERE nd.mac = b.mac OR nd.mac = b.wifi_mac)
             ) x GROUP BY location ORDER BY count(*) DESC, location LIMIT 500"
        );
        return ['locations' => $rows, 'prefix' => \Ankamon\Core\FacilityInventoryCode::prefix(),
            'kilitler' => \Ankamon\Core\EnvanterNumaraKilidi::durum()];
    }

    public function createDevice(Request $request, array $user): array
    {
        $mac = self::mac((string) $request->input('mac', ''));
        $fields = self::fields($request);
        $networkId = (int) $request->input('network_id', 0);
        // Ağ seçilmediyse IP'yi içeren ağ bulunur.
        if ($networkId === 0 && !empty($fields['ip'])) {
            $networkId = (int) Db::value('SELECT id FROM net_networks WHERE ?::inet << cidr ORDER BY masklen(cidr) DESC LIMIT 1', [$fields['ip']]);
        }
        if ($networkId === 0 || Db::value('SELECT 1 FROM net_networks WHERE id = ?', [$networkId]) === null) {
            throw ApiError::badRequest('Cihazın ekleneceği ağ seçilmedi (IP adresi de bilinen bir ağa ait değil).');
        }
        // Bir MAC adresi = tek varlık (göç 068): başka ağda kayıtlı olsa da yeniden eklenmez.
        if (Db::value('SELECT 1 FROM net_devices WHERE mac = ?::macaddr', [$mac]) !== null) {
            throw ApiError::badRequest('Bu MAC adresiyle zaten bir varlık kayıtlı (Varlıklar listesinde MAC ile arayın).');
        }
        $fields += ['network_id' => $networkId, 'mac' => $mac, 'source' => 'manual'];
        $columns = array_keys($fields);
        $id = Db::value(
            'INSERT INTO net_devices (' . implode(', ', $columns) . ') VALUES (' . implode(', ', array_fill(0, count($columns), '?')) . ') RETURNING id',
            array_values($fields)
        );
        Db::value('SELECT ensure_asset_devices()');   // elle eklenen varlığın cihaz kaydı da hemen açılır (göç 132)
        AssetRemoval::recordAdder([$mac], (int) $user['id']);
        self::changed();
        Audit::log($user, $request, 'network.device.create', $mac);
        return ['id' => $id];
    }

    public function updateDevice(Request $request, array $user): array
    {
        $id = $request->arg('id');
        Db::value('SELECT 1 FROM net_devices WHERE id = ?', [$id]) ?? throw ApiError::notFound();
        $fields = self::fields($request);
        AssetGroupScope::requireIdentityUnchanged($user, 'net_devices', (int) $id, $fields);
        if ($fields) {
            $sets = implode(', ', array_map(static fn($c) => "$c = ?", array_keys($fields)));
            Db::exec("UPDATE net_devices SET $sets WHERE id = ?", [...array_values($fields), $id]);
            self::changed();
            Audit::log($user, $request, 'network.device.update', (string) $id, ['fields' => array_keys($fields)]);
        }
        return ['ok' => true];
    }

    /** Gövde: {ids:[…]}. Bağlı cihaz kaydıyla birlikte siler (bkz. Core\AssetRemoval; arayüz POST /assets/removals kullanır). */
    public function deleteDevices(Request $request, array $user): array
    {
        $r = AssetRemoval::run($request, $user, [], self::ids($request->input('ids')));
        $refused = array_values(array_filter($r['items'], static fn(array $i): bool => !$i['ok']));
        if ($refused && $r['removed'] === 0) {
            throw new ApiError(409, $refused[0]['reason']);
        }
        return ['ok' => true, 'deleted' => $r['removed'], 'batch' => $r['batch']];
    }

    /** Ağın adı/notu/taramaya açık olup olmadığı. */
    public function updateNetwork(Request $request, array $user): array
    {
        AnomaliesApi::requireFacilityWide($user);
        $id = $request->arg('id');
        Db::value('SELECT 1 FROM net_networks WHERE id = ?', [$id]) ?? throw ApiError::notFound();
        $sets = [];
        $args = [];
        foreach (['name' => 120, 'notes' => 2000] as $key => $limit) {
            if ($request->has($key)) {
                $sets[] = "$key = ?";
                $args[] = mb_substr(trim((string) $request->input($key)), 0, $limit);
            }
        }
        if ($request->has('scan_enabled')) {
            $sets[] = 'scan_enabled = ?';
            $args[] = $request->input('scan_enabled') ? 'true' : 'false';
        }
        if ($sets) {
            Db::exec('UPDATE net_networks SET ' . implode(', ', $sets) . ' WHERE id = ?', [...$args, $id]);
            self::changed();
            Audit::log($user, $request, 'network.update', (string) $id);
        }
        return ['ok' => true];
    }

    /** Seçili cihazlara sistem ping aracıyla 4'er paket; hepsi aynı anda, süre cihaz sayısından bağımsız (≤ ~8 sn). */
    public function ping(Request $request, array $user): array
    {
        $ids = self::ids($request->input('ids'));
        if (count($ids) > DevicePing::MAX_TARGETS) {
            throw ApiError::badRequest('En çok ' . DevicePing::MAX_TARGETS . ' cihaz birden pinglenebilir.');
        }
        $rows = Db::all(
            'SELECT d.id, host(d.ip) AS ip FROM net_devices d WHERE d.id = ANY(?::int[]) AND family(d.ip) = 4 AND NOT ' . self::VISIBLE_ONLY_SQL,
            ['{' . implode(',', self::reachableIds($ids)) . '}']
        );
        $byIp = DevicePing::run(array_column($rows, 'ip'));
        Audit::log($user, $request, 'network.ping', implode(',', array_column($rows, 'ip')));
        return ['results' => array_map(fn(array $row) => ['id' => (int) $row['id']] + $byIp[$row['ip']], $rows)];
    }

    /** Yalnız artık bağlı olmayan ağ (kayıtlarıyla birlikte) silinir; bağlı ağ bir sonraki taramada geri gelirdi. */
    public function deleteNetwork(Request $request, array $user): array
    {
        AnomaliesApi::requireFacilityWide($user);
        $id = $request->arg('id');
        $network = Db::one('SELECT cidr::text AS cidr, attached, source FROM net_networks WHERE id = ?', [$id]) ?? throw ApiError::notFound();
        // Kendiliğinden bulunan blok (source arp/dhcp) her zaman silinebilir; yeniden kanıt görülürse yeniden eklenir.
        if ($network['attached'] && $network['source'] === 'iface') {
            throw ApiError::badRequest('Sunucu bu ağa hâlâ bağlı; silinemez (taramayı kapatabilirsiniz).');
        }
        Db::exec('DELETE FROM net_networks WHERE id = ?', [$id]);
        self::changed();
        Audit::log($user, $request, 'network.delete', $network['cidr']);
        return ['ok' => true];
    }

    /**
     * Gövde: {} → bütün ağları hemen tara; {services: [id…]} → servisleri; {shares: [id…]} →
     * ağ paylaşımlarını sıranın başında tara (ayrı kanal). Hepsinde makine çok yoğunsa yine ertelenir.
     */
    public function scan(Request $request, array $user): array
    {
        if ($request->has('services')) {
            $ids = self::reachableIds(self::ids($request->input('services')));
            Db::exec('UPDATE net_devices SET services_requested_at = now() WHERE id = ANY(?::int[])', ['{' . implode(',', $ids) . '}']);
            Db::exec("SELECT pg_notify('ankamon_netscan', 'services')");
            self::changed();
            Audit::log($user, $request, 'network.scan.services', implode(',', $ids));
        } elseif ($request->has('shares')) {
            $ids = self::reachableIds(self::ids($request->input('shares')));
            Db::exec('UPDATE net_devices SET shares_requested_at = now() WHERE id = ANY(?::int[])', ['{' . implode(',', $ids) . '}']);
            Db::exec("SELECT pg_notify('ankamon_netscan', 'shares')");
            self::changed();
            Audit::log($user, $request, 'network.scan.shares', implode(',', $ids));
        } else {
            AnomaliesApi::requireFacilityWide($user);   // bütün ağlar taranır
            // Elle başlatılan tarama ağda ne varsa gösterir: silinip ağda kalmış cihazların bekletilmesi kalkar (göç 143).
            Db::exec('DELETE FROM asset_deletions');
            // Varlıklar ▸ «Şimdi tara» (with_services): bütün ağlarda varlık taraması, bitince çevrim içi cihazların servis
            // taraması (kullanıcı isteği 2026-11-24 — ayrı «Servisleri tara» düğmesi kalktı; bkz. worker netscan).
            Db::exec($request->input('with_services')
                ? "SELECT pg_notify('ankamon_netscan', 'sweep_services')"
                : "SELECT pg_notify('ankamon_netscan', 'sweep')");
        }
        return ['ok' => true];
    }

    /**
     * IP isteyen işlemin (ping, servis/paylaşım taraması) hedefleri: yalnız görünür varlıklar çıkarılır; geriye hiçbiri
     * kalmıyorsa işlem reddedilir (kullanıcı isteği 2026-12-25).
     * @param list<int> $ids
     * @return list<int>
     */
    private static function reachableIds(array $ids): array
    {
        $skip = array_map('intval', array_column(Db::all(
            'SELECT d.id FROM net_devices d WHERE d.id = ANY(?::int[]) AND ' . self::VISIBLE_ONLY_SQL,
            ['{' . implode(',', $ids) . '}']
        ), 'id'));
        $left = array_values(array_diff($ids, $skip));
        if (!$left) {
            throw ApiError::badRequest(self::VISIBLE_ONLY_MESSAGE);
        }
        return $left;
    }

    /**
     * Uzaktan istemci kurma (POST /enroll/targets) hedefe IP ile bağlanır: yalnız görünür varlık reddedilir (kullanıcı isteği
     * 2026-12-25). Pencere bu varlığı zaten göndermez; kural sunucuda da geçerlidir. Cihaz kaydının iki arabiriminden (kablolu,
     * kablosuz) birine ulaşılıyorsa cihaz reddedilmez.
     * @param mixed $assetIds varlık kimlikleri (net_devices)   @param mixed $deviceIds cihaz kaydı kimlikleri (devices)
     */
    public static function refuseVisibleOnly(mixed $assetIds, mixed $deviceIds): void
    {
        $list = static fn(mixed $ids): string => '{' . implode(',', array_map('intval', array_filter(is_array($ids) ? $ids : [], 'is_numeric'))) . '}';
        $hit = Db::value(
            'SELECT 1 WHERE EXISTS (SELECT 1 FROM net_devices d WHERE d.id = ANY(?::int[]) AND ' . self::VISIBLE_ONLY_SQL . ')
                OR EXISTS (SELECT 1 FROM devices b JOIN net_devices d ON d.mac IN (b.mac, b.wifi_mac)
                            WHERE b.id = ANY(?::int[]) GROUP BY b.id HAVING bool_and(' . self::VISIBLE_ONLY_SQL . '))',
            [$list($assetIds), $list($deviceIds)]
        );
        if ($hit !== null) {
            throw ApiError::badRequest(self::VISIBLE_ONLY_MESSAGE);
        }
    }

    private static function changed(): void
    {
        Db::exec('UPDATE netscan_state SET version = version + 1 WHERE id = 1');
    }

    /** @return list<int> */
    private static function ids(mixed $value): array
    {
        if (!is_array($value) || !$value || count($value) > 5000) {
            throw ApiError::badRequest('Cihaz seçilmedi.');
        }
        $ids = [];
        foreach ($value as $id) {
            if (!is_int($id) && !(is_string($id) && ctype_digit($id))) {
                throw ApiError::badRequest('Geçersiz cihaz kimliği.');
            }
            $ids[] = (int) $id;
        }
        return $ids;
    }

    private static function mac(string $mac): string
    {
        $mac = strtolower(str_replace('-', ':', trim($mac)));
        if (!preg_match('/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/', $mac)) {
            throw ApiError::badRequest('Geçerli bir MAC adresi gerekli (ör. 00:1a:2b:3c:4d:5e).');
        }
        return $mac;
    }

    /** Kullanıcının düzenleyebildiği alanlar. */
    private static function fields(Request $request): array
    {
        $fields = [];
        foreach (self::TEXT_LIMITS as $key => $limit) {
            if ($request->has($key)) {
                $fields[$key] = mb_substr(trim((string) $request->input($key)), 0, $limit);
            }
        }
        if (isset($fields['location'])) {
            $fields['location'] = mb_substr(\Ankamon\Core\FacilityInventoryCode::complete($fields['location']), 0, 120);
        }
        if ($request->has('ip')) {
            $ip = trim((string) $request->input('ip'));
            if ($ip !== '' && !filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
                throw ApiError::badRequest('Geçersiz IPv4 adresi.');
            }
            if ($ip !== '' && DeviceWebProxyApi::isReservedAddress($ip)) {
                throw ApiError::badRequest('Bu adres bir varlığa ait olamaz (döngü, bağlantı yereli ya da ayrılmış adres).');
            }
            $fields['ip'] = $ip === '' ? null : $ip;
        }
        return $fields;
    }

    /** @return list<string> Postgres text[] metnini çözer ({eth0,eth1}). */
    private static function pgArray(string $value): array
    {
        $value = trim($value, '{}');
        return $value === '' ? [] : array_map(static fn($v) => trim($v, '"'), explode(',', $value));
    }
}
