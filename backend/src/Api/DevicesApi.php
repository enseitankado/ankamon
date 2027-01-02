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
use Ankamon\Core\ClientUnenrollItems;
use Ankamon\Core\ClientUnenrolling;
use Ankamon\Core\Db;
use Ankamon\Core\DeviceAccounts;
use Ankamon\Core\DeviceBootSettings;
use Ankamon\Core\DeviceLogSensorStatus;
use Ankamon\Core\DeviceState;
use Ankamon\Core\ForeignSystem;
use Ankamon\Core\PrivilegedMode;
use Ankamon\Core\Request;
use Ankamon\Core\Settings;
use Ankamon\Core\Storage;

/** Cihaz envanteri. Kayıtlar çoğunlukla worker tarafından (log göndereni / ağ taraması) kendiliğinden oluşur. */
final class DevicesApi
{
    // facts'in disk/UEFI ayrıntıları (cihaz başına ~20 KB — bkz. worker executor/hwfacts.py _DETAIL_FIELDS)
    // listeye konmaz: grid her yenilemede bunları taşımasın; Bilgi kartı "facts" görevinden okur.
    // mac = KABLOLU kartın MAC'i (cihazın kimliği, WoL, ağ taraması — sütun adı tarihsel), wifi_mac = Wi-Fi kartının
    // kalıcı MAC'i (göç 043; worker oturum yoklaması/donanım bilgisi yazar, elle de girilebilir).
    private const COLUMNS = "b.id, b.hostname, b.mac::text AS mac, b.wifi_mac::text AS wifi_mac, host(b.ip) AS ip, b.label, b.location, b.notes,
        b.source, b.monitor_enabled, b.smart_board, b.exporter_port, b.online,
        -- İşletim sistemi ailesi (göç 052 — elle > SSH bilgisi > ağ taraması; NULL = bilinmiyor) ve OS adı: sağ menü /
        -- araç çubuğu / Komut çalıştır işlevleri buna göre seçilir (bkz. platforms/README.md).
        device_os_family(b.id) AS os_family, device_os_source(b.id) AS os_source, b.os_family AS os_family_manual,
        COALESCE(NULLIF(b.facts->>'os_name', ''), (SELECT d.os_guess FROM net_devices d WHERE d.mac IN (b.mac, b.wifi_mac)
            AND COALESCE(d.os_guess, '') <> '' ORDER BY d.last_seen_at DESC NULLS LAST LIMIT 1)) AS os_name,
        -- Varlıklar'daki Marka (MAC) ve Marka / model (elle > otomatik) — grup grid'lerinin başta gizli sütunları (kullanıcı isteği
        -- 2026-12-07; Varlıklar'la aynı değerler). Kablolu MAC'in varlığı önce.
        (SELECT NULLIF(d.vendor, '') FROM net_devices d WHERE d.mac IN (b.mac, b.wifi_mac)
            ORDER BY (d.mac = b.mac) IS TRUE DESC LIMIT 1) AS mac_vendor,
        (SELECT COALESCE(NULLIF(d.model, ''), NULLIF(d.model_auto, '')) FROM net_devices d WHERE d.mac IN (b.mac, b.wifi_mac)
            ORDER BY (d.mac = b.mac) IS TRUE DESC LIMIT 1) AS asset_model,
        -- Varlık türü (elle > otomatik): grup sayfalarının simge görünümlerinde simgeyi belirler (kullanıcı isteği 2026-12-30).
        (SELECT COALESCE(NULLIF(d.device_type, ''), d.type_auto) FROM net_devices d WHERE d.mac IN (b.mac, b.wifi_mac)
            ORDER BY (d.mac = b.mac) IS TRUE DESC LIMIT 1) AS device_type,
        b.ssh_ok, b.exporter_ok, b.facts - '{disk_layout,firmware_boot,uefi_vars,mem_spd,components}'::text[] AS facts, b.etap,
        -- İstemci ekleme (katılım) betiğinin bu cihazdaki kurulu sürümü ve tarihi (facts.components.marks.katilim; worker
        -- executor/components.py). Grid'in «İstemci sürümü» sütunu bunu katalogdaki son sürümle (enroll_latest) karşılaştırır.
        b.facts#>>'{components,marks,katilim,version}' AS enroll_version,
        b.facts#>>'{components,marks,katilim,date}' AS enroll_date,
        -- Başarım skoru (göç 107, 7-Zip benchmark — MIPS) ve ölçüm ayrıntısı (sıkıştırma/açma derecesi, iş parçacığı, sürüm).
        b.perf_score, extract(epoch FROM b.perf_at)::bigint AS perf_at, b.perf_detail,
        -- BIOS başlatma ayarları (göç 144, «Başlatma» sütunu — kullanıcı isteği 2026-12-30).
        " . DeviceBootSettings::COLUMN_SQL . " AS boot_settings,
        b.session_username, b.session_locked, b.no_graphics, extract(epoch FROM b.session_checked_at)::bigint AS session_checked_at,
        -- Ekran kutucuğunda 'Oturumu açık kullanıcı yok (23 dk)': cihaz açık ve taze yoklama (5 dk, no_login
        -- anomalisiyle aynı) oturum görmüyorsa, oturumsuz durumun başı = cihazın son açık aralığının başı
        -- (device_uptime) ile son biten oturumun bitişinin geç olanı. Bilinmiyorsa null. Yalnız Linux: oturum geçmişi Linux giriş
        -- ekranının loglarından gelir (device_sessions); Windows da log gönderir (2026-12-14) ama oturum bitişi kaydı yok, süre
        -- açılıştan sayılıp araya giren oturumu atlardı.
        CASE WHEN b.online AND b.session_username IS NULL AND b.session_checked_at > now() - interval '5 minutes'
                  AND COALESCE(device_os_family(b.id), 'linux') = 'linux'
             THEN extract(epoch FROM GREATEST(
                 (SELECT max(u.started_at) FROM device_uptime u WHERE lower(u.host) = lower(b.hostname)),
                 (SELECT max(s.ended_at) FROM device_sessions s WHERE s.device_id = b.id)))::bigint
        END AS no_session_since,
        -- Cihazın açıldığı an (göç 148): yalnız açık cihazda ve bu açılışta okunduysa (kullanıcı isteği 2027-01-02).
        CASE WHEN b.online AND b.boot_read_at >= COALESCE(b.online_since, '-infinity')
             THEN extract(epoch FROM b.boot_at)::bigint END AS boot_at,
        b.display_state, b.netifs, extract(epoch FROM b.netifs_at)::bigint AS netifs_at, b.autoshutdown, b.screen_locked, array_to_json(b.input_locks) AS input_locks,
        -- Ses durumu (göç 059, worker executor/soundstate.py — yalnız istenince okunur: Ses kontrolü işleminden sonra / Ses durumunu
        -- oku; okunma anı sound_checked_at, göç 069): sessiz mi, düzey %; NULL = bilinmiyor.
        -- sound_limit (göç 060): Yönet ▸ Ses kontrolü ▸ Sesi sınırla ile kurulan en yüksek düzey; NULL = sınır yok/bilinmiyor.
        b.sound_muted, b.sound_volume, b.sound_limit, extract(epoch FROM b.sound_checked_at)::bigint AS sound_checked_at,
        (SELECT r.source_device_id FROM screen_relays r WHERE r.target_device_id = b.id) AS relay_source,
        EXISTS (SELECT 1 FROM screen_relays r WHERE r.source_device_id = b.id) AS relay_is_source,
        -- Taşınabilir disk yedekleme kurulu (göç 127, Yedekle/Geri al ▸ Taşınabilir Disk — kullanıcı isteği 2026-12-22): Ekranlar
        -- önizlemesinin alt barındaki simge ve ipucu. Parolalar dışarı çıkmaz.
        (SELECT jsonb_build_object('period', r.config->'period', 'target', (r.config->'target') - 'password',
                'protect', COALESCE((r.config->'archive'->>'protect')::boolean, false), 'installed_at', extract(epoch FROM r.installed_at)::bigint)
            FROM removable_backups r WHERE r.device_id = b.id) AS removable_backup,
        -- Eklenme zamanı (kullanıcı isteği 2026-12-30): cihazın Ankamon'da ilk kez kimlik aldığı an — Varlıklar'la aynı (NetworkApi added_at).
        extract(epoch FROM LEAST(b.created_at, (SELECT min(LEAST(nd.created_at, nd.first_seen_at)) FROM net_devices nd
            WHERE nd.mac IN (b.mac, b.wifi_mac))))::bigint AS added_at,
        extract(epoch FROM b.last_seen_at)::bigint AS last_seen_at,
        -- Ağ taramasının cihazı son gördüğü an (Cihaz ayrıntıları ▸ Durum; kullanıcı isteği 2026-12-29).
        (SELECT extract(epoch FROM max(nd.last_seen_at))::bigint FROM net_devices nd WHERE nd.mac = b.mac OR nd.mac = b.wifi_mac) AS net_seen_at,
        -- Ağ sütunu (kullanıcı isteği 2026-11-27): IP'nin düştüğü ağın adı (kullanıcının verdiği ad, yoksa arabirim adı).
        " . NetworkApi::NETWORK_OF_IP_SQL . 'b.ip' . NetworkApi::NETWORK_OF_IP_END . " AS network_name,
        extract(epoch FROM GREATEST(b.last_log_at, rl.at))::bigint AS last_log_at,
        -- Kablo için logdan kanıt (Cihazlar ▸ Kablo, oturum yoklaması yokken/eskiyken): son 2 dk'da cihazın IP'sinden
        -- log geldi VE ağ taramasının o IP için gördüğü MAC cihazın kablolu kartının MAC'i (bkz. netifs) → loglar
        -- kablolu karttan, yerel kablolu ağdan geliyor.
        (rl.ip_log AND EXISTS (
            SELECT 1 FROM net_devices d, jsonb_array_elements(b.netifs->'ifaces') i
            WHERE i->>'kind' = 'ethernet' AND d.ip = b.ip AND lower(d.mac::text) = lower(i->>'mac')
        )) AS cable_log,
        -- KALICI KURAL (kullanıcı 2026-11-10): Akıllı Tahtalar Varlıklar'ın alt kümesi; «Çevrimiçi» = cihaz ağda canlı
        -- (Varlıklar'la aynı ölçü: ağ taraması cihazın kablolu/kablosuz MAC'ini çevrim içi görüyor) — SSH'e bağlı değil.
        -- SSH/sensör portu erişimi (b.online) ayrı: arayüzde «Yönetilebilir». SSH yanıt veriyorsa cihaz da canlıdır (ARP
        -- turları arasında net_devices gecikebilir), bu yüzden alive = online OR net_online.
        -- Bayat ağ kaydı sayılmaz (kullanıcı bildirimi 2026-11-10, 192.168.23.181): cihaz kapanınca SSH yoklaması hemen
        -- düşer ama ağ taraması ancak 2 tur sonra çevrim dışı yazar; o arada cihaz «açık» görünüyordu. SSH'in son
        -- yanıtından (b.last_seen_at) sonra ağ taraması cihazı yeniden görmediyse ağ kaydı canlılık kanıtı değildir.
        -- Kapatma komutu (kullanıcı isteği 2026-11-11): «Bilgisayarı kapat» cihazda bittiyse (b.shutdown_at — göç 051) ve
        -- cihaz o andan beri SSH'te görünmediyse ağ kaydı canlılık sayılmaz — cihaz beklemeden çevrim dışı. Yeniden
        -- açılıp SSH yanıt verince (last_seen_at ilerler) kural düşer. Süre worker tasks/device_status SHUTDOWN_GRACE ile aynı.
        (EXISTS (SELECT 1 FROM net_devices nd WHERE (nd.mac = b.mac OR nd.mac = b.wifi_mac) AND nd.online
                AND (b.last_seen_at IS NULL OR nd.last_seen_at >= b.last_seen_at))
         AND NOT (b.shutdown_at IS NOT NULL AND NOT b.online
                  AND (b.last_seen_at IS NULL OR b.last_seen_at < b.shutdown_at + interval '3 minutes'))) AS net_online,
        -- Taze log da canlılık kanıtıdır (kullanıcı bildirimi 2026-11-13: ders başı açılan tahtalar log gönderirken SSH henüz
        -- açılmadığı için 10–20 sn «çevrim dışı» görünüyordu; «oturum açıldı logu var ama çevrim dışı»): son 45 sn'de cihazın
        -- kendi saatine göre de taze bir log geldiyse (rl.fresh — kuyrukta bekleyip sonradan gelen eski loglar sayılmaz).
        (b.online OR ((COALESCE(rl.fresh, false) OR EXISTS (SELECT 1 FROM net_devices nd WHERE (nd.mac = b.mac OR nd.mac = b.wifi_mac) AND nd.online
                AND (b.last_seen_at IS NULL OR nd.last_seen_at >= b.last_seen_at)))
         AND NOT (b.shutdown_at IS NOT NULL
                  AND (b.last_seen_at IS NULL OR b.last_seen_at < b.shutdown_at + interval '3 minutes')))) AS alive,
        -- «Yönetilebilir» TEK ölçüt (kullanıcı isteği 2026-11-10): cihaza SSH ile root girişi BAŞARILI — son 3 dakikada
        -- başarılı oturum yoklaması (worker tasks/session_probe: SSH portu açık her cihaza 30 sn'de bir ssh_access
        -- kullanıcısıyla — root — ve cihaza özel parola varsa onunla giriş yapar). Port açıklığı, sensör toplama vb. sayılmaz.
        -- Yoklama başarısı SSH portu şu an yanıt verirken geçerlidir (ssh_ok, device_status): cihaz kapanınca 3 dk boyunca
        -- «Evet» kalıyor, ekran kutucuğu ise «yönetilemiyor» diyordu (kullanıcı bildirimi 2026-11-10).
        COALESCE(b.ssh_ok AND b.session_checked_at > now() - interval '3 minutes', false) AS manageable,
        COALESCE((b.ssh_ok AND (b.session_checked_at IS NULL OR b.session_checked_at < now() - interval '3 minutes')), false)
            AS ssh_login_failing,
        -- Giriş reddedilmiyor, cihaz süresinde yanıt vermiyor (göç 137; kullanıcı isteği 2026-12-26): zayıf ya da çok meşgul cihaz.
        COALESCE((b.ssh_ok AND b.session_probe_timeout AND (b.session_checked_at IS NULL
                  OR b.session_checked_at < now() - interval '3 minutes')), false) AS ssh_slow,
        -- Bağlanma yöntemi (Yönetilebilir sütununun parantezi, kullanıcı isteği 2026-12-01): none / password / key; parola ise
        -- cihaza özel mi; cihaz kayıtlı olandan farklı SSH kimliği gösteriyor mu.
        COALESCE((SELECT t.auth FROM device_ssh_trust t WHERE t.device_id = b.id), 'none') AS ssh_auth,
        (EXISTS (SELECT 1 FROM device_ssh_trust t WHERE t.device_id = b.id AND (t.root_secret IS NOT NULL OR t.login_secret IS NOT NULL))
         OR EXISTS (SELECT 1 FROM device_credentials c WHERE c.device_id = b.id AND c.root_password <> '')) AS ssh_own_password,
        EXISTS (SELECT 1 FROM device_ssh_trust t WHERE t.device_id = b.id AND cardinality(t.pending_host_keys) > 0) AS ssh_identity_changed,
        -- Onaysız cihazda neden onaysız olduğu (kullanıcı bildirimi 2026-12-29); onaylıda NULL.
        " . SshTrustApi::APPROVAL_STATE_SQL . " AS approval_state,
        -- Parolayla bağlanılan cihazın ailesine göre cihaz yönetici parolası (Windows: windows_admin_access, öteki: ssh_access)
        -- tanımlı değil (kullanıcı isteği 2026-12-09): «Hayır (parola)» ipucu «cihaz parolayı kabul etmiyor» yerine bunu söyler.
        (EXISTS (SELECT 1 FROM device_ssh_trust t WHERE t.device_id = b.id AND t.auth = 'password' AND t.login_secret IS NULL
                   AND t.root_secret IS NULL)
         AND NOT EXISTS (SELECT 1 FROM device_credentials c WHERE c.device_id = b.id AND c.root_password <> '')
         AND COALESCE((SELECT s.value->>'password' FROM settings s
                        WHERE s.key = CASE WHEN device_os_family(b.id) = 'windows' THEN 'windows_admin_access' ELSE 'ssh_access' END),
                      '') = '') AS admin_password_missing,
        -- Yalnız varlığı temsil eden kayıt (göç 132; kullanıcı isteği 2026-12-24): yönetilmez, yoklanmaz; arayüzde pasif satır.
        b.asset_only, b.asset_only AS passive,
        -- Varlık türü «Akıllı tahta» mı (grup listesinde Tahta sınıfı sütunu buna göre görünür; kullanıcı isteği 2026-12-01).
        EXISTS (SELECT 1 FROM net_devices nd WHERE (nd.mac = b.mac OR nd.mac = b.wifi_mac)
                AND COALESCE(NULLIF(nd.device_type, ''), nd.type_auto) = 'Akıllı tahta') AS asset_is_board";

    /**
     * devices + "şu anda log mu geliyor" (rl) — last_log_at'i hemen göstermek ve taze logu (rl.fresh) «Çevrimiçi»
     * (alive) kanıtı saymak için (2026-11-13). "online" (SSH/sensör portu — «Yönetilebilir»in temeli) bilerek
     * buna bakmaz, yalnız device_status'ın yoklamasına (ssh_ok/exporter_ok, en hızlı STATUS_TICK_SECONDS'ta
     * bir güncellenir — bkz. worker/__main__.py) dayanır: SSH/sensör portu asıl erişilebilirlik,
     * log akışı tek başına yeterli değil (ör. kuyruğa birikmiş eski loglar yanlışlıkla "çevrimiçi"
     * gösterebilirdi). logs_host_time_idx (host, received_at DESC) bu sorguyu indeksli tutar.
     */
    private const FROM = "FROM devices b LEFT JOIN LATERAL (
        SELECT max(received_at) AS at, bool_or(from_ip = host(b.ip)) AS ip_log,
               bool_or(received_at > now() - interval '45 seconds' AND device_time > now() - interval '45 seconds'
                       AND received_at - device_time < interval '1 minute') AS fresh FROM logs
        WHERE received_at > now() - interval '2 minutes'
          AND (lower(host) = lower(b.hostname) OR from_ip = host(b.ip))
    ) rl ON true";

    /** Ağ ▸ Varlıklar'daki türün cihaz karşılığı (bkz. worker netscan/classify.py DEVICE). */
    private const DEVICE_TYPE = 'Akıllı tahta';

    /**
     * Ağ ▸ Akıllı Tahtalar listesi Ağ ▸ Varlıklar'dan belirlenir (kullanıcı isteği 2026-11-10): cihaz, MAC'i (kablolu
     * ya da kablosuz) Varlıklar'da türü "Akıllı tahta" olan bir satıra düşüyorsa listededir; Varlıklar'da türü başka
     * bir şeye çevrilirse listeden kendiliğinden çıkar (kayıt, geçmişi/oturumları için silinmez — tür geri alınınca
     * döner). Varlıklar'da henüz hiç görülmemiş kayıt (elle eklenmiş, ağda henüz taranmamış cihaz) listede kalır.
     * Varlıklar'da türü "Akıllı tahta" olup kaydı olmayan cihaza kayıt worker'da açılır (netscan store.devices_from_devices).
     * Yalnız varlığı temsil eden kayıtlar (asset_only, göç 132) bu listeye girmez: Ağ ▸ Varlıklar'da ve gruplarda görünürler.
     */
    private const LISTED = "NOT b.asset_only AND (EXISTS (SELECT 1 FROM net_devices d WHERE d.mac IN (b.mac, b.wifi_mac)
            AND COALESCE(NULLIF(d.device_type, ''), d.type_auto) = '" . self::DEVICE_TYPE . "')
        OR NOT EXISTS (SELECT 1 FROM net_devices d WHERE d.mac IN (b.mac, b.wifi_mac)))";

    /**
     * ?group=<varlık grubu id>: o grubun üyelerinin cihaz kayıtları (türünden bağımsız — Windows bilgisayar, akıllı tahta…;
     * MAC'i kablolu ya da kablosuz eşleşen) — sol menüde her grup bu sayfayı araç çubuğuyla açar (kullanıcı isteği
     * 2026-11-23). Grupsuz: eski Akıllı Tahtalar listesi (LISTED).
     * ?all=1: LISTED süzgeci olmadan BÜTÜN cihaz kayıtları — Ağ ▸ Varlıklar araç çubuğu seçilen varlıkları MAC'leriyle
     * cihaz kayıtlarına eşler (türü ne olursa olsun yönetilebilir varlık; kullanıcı isteği 2026-11-23).
     */
    public function index(Request $request, ?array $user = null): array
    {
        $group = (int) ($request->query('group') ?? 0);
        // Yalnız varlığı temsil eden kayıtlar (asset_only) ağ envanteridir: «Ağ» yetkisi ister (yetki denetimi 2026-12-25).
        $assets = $user === null || Auth::can($user, 'network');
        $managed = $assets ? '' : ' AND NOT b.asset_only';
        $devices = $group > 0
            ? Db::all('SELECT ' . self::COLUMNS . ' ' . self::FROM . ' WHERE EXISTS (SELECT 1 FROM net_device_group_members m
                  JOIN net_devices d ON d.id = m.device_id WHERE m.group_id = ? AND d.mac IN (b.mac, b.wifi_mac))' . $managed . '
                  ORDER BY b.label, b.hostname, b.ip', [$group])
            : Db::all('SELECT ' . self::COLUMNS . ' ' . self::FROM . ' WHERE ' . ($request->query('all') ? 'TRUE' : self::LISTED) . $managed
                . ' ORDER BY b.label, b.hostname, b.ip');
        // Sensörler sütunu (Varlıklar'la aynı ölçüt — bkz. Core\DeviceSensors::lastSeenAll).
        $sensors = \Ankamon\Core\DeviceSensors::lastSeenAll();
        // sensor_setup: Ekranlar'da kutucuğun alt barı «Sensör izleme kurulu değil» diyebilsin (kullanıcı isteği 2026-12-30).
        $setup = DeviceLogSensorStatus::sensorSetup($devices);
        $rows = array_map(static fn(array $b) => self::visibleTo(self::deviceRowForPanel($b), $user)
            + ['sensors_at' => $sensors[(int) $b['id']] ?? null, 'sensor_setup' => $setup[(int) $b['id']] ?? null], $devices);
        if ($group > 0) {
            $members = self::groupAssetsOfDevices($group);
            $rows = array_map(static fn(array $b) => $b + ['group_assets' => $members[(int) $b['id']] ?? []], $rows);
            // Cihaz kaydı olmayan üyeler ağ envanterinin satırlarıdır: «Ağ» yetkisi ister (yetki denetimi 2026-12-24).
            if ($assets) {
                $rows = array_merge($rows, self::passiveGroupRows($group, $user));
            }
        }
        // Onaysız kayıtta bekleyen ya da reddedilmiş katılım isteği «Yönetilebilir» hücresinde görünür (kullanıcı isteği 2026-12-25).
        $requests = SshTrustApi::openRequestsByMac(Auth::privileged($user));
        $rows = array_map(static fn(array $b) => $b + SshTrustApi::openRequestOf($requests, [$b['mac'], $b['wifi_mac']]), $rows);
        // Ayrıcalıklı olmayan kullanıcı için gizli cihazları "sıradan, yönetilemez" göster (bkz. Core\PrivilegedMode).
        return ['devices' => PrivilegedMode::neutralizeDeviceRows(DeviceState::mark(ForeignSystem::mark($rows)), $user)];
    }

    /**
     * Grup görünümünün «Gruptan çıkar» maddesi için (kullanıcı isteği 2026-12-10): cihaz kaydı → o kaydın bu gruptaki varlık
     * kimlikleri (kablolu ve kablosuz MAC ayrı varlık olabilir). Arayüz PATCH /network/groups/{id} {remove: […]} ile çıkarır —
     * Varlıklar'daki «Gruptan çıkar ▸» ile aynı uç. @return array<int, list<int>>
     */
    private static function groupAssetsOfDevices(int $group): array
    {
        $out = [];
        foreach (Db::all('SELECT b.id, m.device_id FROM net_device_group_members m JOIN net_devices d ON d.id = m.device_id
                          JOIN devices b ON d.mac IN (b.mac, b.wifi_mac) WHERE m.group_id = ? ORDER BY m.device_id', [$group]) as $r) {
            $out[(int) $r['id']][] = (int) $r['device_id'];
        }
        return $out;
    }

    /**
     * Grubun cihaz kaydı OLMAYAN üyeleri (yazıcı, erişim noktası, kayıtsız bilgisayar…): listede görünür ama yönetilemez
     * (passive: true, manageable: false — araç çubuğu ve sağ menü onlarda çalışmaz; Ekranlar'da kutucukları yok). Kimlik
     * varlık kimliğinin EKSİSİ (cihaz kimlikleriyle çakışmaz, işe/göreve gitmez). Alanlar cihaz satırıyla aynı anahtarlarda.
     */
    private static function passiveGroupRows(int $group, ?array $user): array
    {
        $rows = Db::all(
            "SELECT -d.id AS id, d.hostname, d.mac::text AS mac, host(d.ip) AS ip,
                    COALESCE(NULLIF(d.label, ''), NULLIF(d.hostname, ''), host(d.ip), d.mac::text) AS label, d.location,
                    " . NetworkApi::NETWORK_OF_IP_SQL . 'd.ip' . NetworkApi::NETWORK_OF_IP_END . " AS network_name,
                    COALESCE(NULLIF(d.device_type, ''), d.type_auto) AS device_type, d.os_guess AS os_name, d.online AS alive,
                    NULLIF(d.vendor, '') AS mac_vendor, COALESCE(NULLIF(d.model, ''), NULLIF(d.model_auto, '')) AS asset_model,
                    extract(epoch FROM LEAST(d.created_at, d.first_seen_at))::bigint AS added_at,
                    extract(epoch FROM d.last_seen_at)::bigint AS last_seen_at, extract(epoch FROM d.last_log_at)::bigint AS last_log_at
             FROM net_device_group_members m JOIN net_devices d ON d.id = m.device_id
             WHERE m.group_id = ? AND NOT EXISTS (SELECT 1 FROM devices b WHERE d.mac IN (b.mac, b.wifi_mac))
             ORDER BY 5",
            [$group]
        );
        return array_map(static fn(array $r) => $r + [
            'own' => AssetRemoval::isOwn($user, $r['mac']),
            'asset_is_board' => $r['device_type'] === self::DEVICE_TYPE, 'passive' => true, 'manageable' => false, 'ssh_auth' => 'none', 'ssh_own_password' => false, 'ssh_identity_changed' => false, 'online' => false, 'alive' => (bool) $r['alive'], 'net_online' => (bool) $r['alive'], 'wifi_mac' => null,
            'notes' => '', 'source' => 'network', 'monitor_enabled' => false, 'smart_board' => false, 'exporter_port' => null,
            'os_family' => null, 'os_source' => null, 'os_family_manual' => null, 'ssh_ok' => false, 'exporter_ok' => false,
            'facts' => new \stdClass(), 'etap' => null, 'session_username' => null, 'session_locked' => false,
            'session_checked_at' => null, 'no_session_since' => null, 'boot_at' => null, 'display_state' => null, 'netifs' => null, 'netifs_at' => null, 'ssh_slow' => false,
            'autoshutdown' => null, 'screen_locked' => false, 'input_locks' => [], 'relay_source' => null, 'sound_muted' => null, 'sound_volume' => null, 'sound_limit' => null, 'sound_checked_at' => null,
            'relay_is_source' => false, 'removable_backup' => null, 'boot_settings' => null, 'sensors_at' => null, 'sensor_setup' => null, 'group_assets' => [-(int) $r['id']],
        ], $rows);
    }

    public function show(Request $request, ?array $user = null): array
    {
        $device = Db::one('SELECT ' . self::COLUMNS . ' ' . self::FROM . ' WHERE b.id = ?', [$request->arg('id')])
            ?? throw ApiError::notFound();
        if (!empty($device['asset_only']) && $user !== null && !Auth::can($user, 'network')) {
            throw ApiError::notFound();   // yönetilmeyen varlık: bkz. index()
        }
        // Ayrıcalıklı olmayan kullanıcıya gizli cihaz "sıradan, yönetilemez" görünür (bkz. Core\PrivilegedMode).
        $row = PrivilegedMode::neutralizeDeviceRows(ForeignSystem::mark([self::visibleTo(self::deviceRowForPanel($device), $user)]), $user)[0];
        // ?feeds=1 (Cihaz ayrıntıları penceresi, kullanıcı isteği 2026-12-09): cihazdan log ve sensör verisi alınıyor mu
        // (Core\DeviceLogSensorStatus — log tablosuna bakar; ~60 ms, logu gelmeyen cihazda ~0,2 sn). Başka çağıranlar ödemez.
        if ($request->query('feeds')) {
            $row['feeds'] = DeviceLogSensorStatus::forDevice($device);
        }
        return ['device' => $row];
    }

    public function create(Request $request, array $user): array
    {
        $fields = self::validatedDeviceFields($request);
        // Takma ad ve kablolu MAC zorunlu (Cihaz ekle penceresi): kablolu MAC cihazı ağ taramasında bulur ve uzaktan
        // uyandırmayı sağlar (WoL kablolu kartla; Wi-Fi WoL cihazlarda genelde çalışmaz); kablosuz MAC isteğe bağlı.
        // Bilgisayar adı elle girilmez (loglardan / donanım bilgisinden öğrenilir).
        if (($fields['label'] ?? '') === '') {
            throw ApiError::badRequest('Takma ad gerekli.');
        }
        if (empty($fields['mac'])) {
            throw ApiError::badRequest('Kablolu MAC adresi gerekli (de:ad:de:ad:de:ad).');
        }
        // Varlığın kendiliğinden açılmış kaydı (asset_only, göç 132) engel değil: yeni kayıt onun yerini alır (tetikleyici siler).
        if (Db::value('SELECT 1 FROM devices WHERE mac = ? AND NOT asset_only', [$fields['mac']])) {
            throw ApiError::badRequest('Bu kablolu MAC adresiyle kayıtlı bir cihaz zaten var.');
        }
        // IP girilmediyse ağ taramasının bu MAC için bildiği adres — önce kablolu, yoksa kablosuz MAC (yoksa tarama
        // sonunda dolar — bkz. worker netscan/store.py fill_device_ips).
        if (empty($fields['ip'])) {
            $fields['ip'] = Db::value(
                'SELECT host(ip) FROM net_devices WHERE (mac = ? OR mac = ?) AND ip IS NOT NULL
                  ORDER BY mac = ? DESC, last_seen_at DESC NULLS LAST LIMIT 1',
                [$fields['mac'], $fields['wifi_mac'] ?? $fields['mac'], $fields['mac']]
            );
        }
        $fields['source'] = 'manual';
        // Kimlik korunur: varlık kaydı varsa yeni satır açılmaz, o kayıt olağan cihaza çevrilir (görev geçmişi ona bağlıdır).
        $assetId = Db::value('SELECT id FROM devices WHERE mac = ? AND asset_only', [$fields['mac']]);
        $columns = array_keys($fields);
        $id = $assetId !== null ? Db::value('UPDATE devices SET ' . implode(', ', array_map(static fn($c) => "$c = ?", $columns))
            . ', asset_only = false, monitor_enabled = true, updated_at = now() WHERE id = ? RETURNING id',
            [...array_values($fields), $assetId]) : Db::value(
            'INSERT INTO devices (' . implode(', ', $columns) . ') VALUES (' . implode(', ', array_fill(0, count($columns), '?')) . ') RETURNING id',
            array_values($fields)
        );
        // Yöneticinin elle eklediği cihaz SSH için onaylıdır (kimliği ilk görüşte sabitlenir, sonra anahtara geçer).
        if ($user['is_admin']) {
            Db::exec("INSERT INTO device_ssh_trust (device_id, auth, approved_by, approved_at, first_approved_at, hostkey_renew_due)
                      VALUES (?, 'password', ?, now(), now(), true)
                      ON CONFLICT DO NOTHING", [$id, $user['username']]);
        }
        // Cihaz ekle = "bu cihaz akıllı tahtadır": Varlıklar'da bu MAC'lerle görülmüş cihazın türü başka bir şeyse
        // "Akıllı tahta" yapılır — yoksa liste (LISTED) yeni kaydı hemen gizlerdi.
        Db::exec(
            "UPDATE net_devices SET device_type = ? WHERE mac IN (?, ?) AND COALESCE(NULLIF(device_type, ''), type_auto) <> ?",
            [self::DEVICE_TYPE, $fields['mac'], $fields['wifi_mac'] ?? $fields['mac'], self::DEVICE_TYPE]
        );
        // Cihaz ekle açık yeniden eklemedir: «İstemciyi kaldır» ile çıkarılmış MAC'in engeli kalkar (göç 096).
        ClientUnenrollItems::readmit((int) $id, (string) $user['username']);
        AssetRemoval::recordAdder([$fields['mac'], $fields['wifi_mac'] ?? null], (int) $user['id']);
        Audit::log($user, $request, 'device.create', $fields['label'] . ' ' . $fields['mac']);
        return ['id' => $id];
    }

    public function update(Request $request, array $user): array
    {
        $id = $request->arg('id');
        Db::value('SELECT 1 FROM devices WHERE id = ?', [$id]) ?? throw ApiError::notFound();
        $fields = self::validatedDeviceFields($request);
        AssetGroupScope::requireIdentityUnchanged($user, 'devices', (int) $id, $fields);
        if ($fields) {
            $sets = implode(', ', array_map(static fn($column) => "$column = ?", array_keys($fields)));
            Db::exec("UPDATE devices SET $sets, updated_at = now() WHERE id = ?", [...array_values($fields), $id]);
            Audit::log($user, $request, 'device.update', (string) $id, ['fields' => array_keys($fields)]);
        }
        return ['ok' => true];
    }

    /**
     * Cihazı ağ envanterindeki satırıyla birlikte siler; logları ve sensör geçmişi arka planda temizlenir (bkz. Core\AssetRemoval).
     * Arayüz toplu ucu (POST /assets/removals) kullanır.
     */
    public function delete(Request $request, array $user): array
    {
        $r = AssetRemoval::run($request, $user, [$request->arg('id')], []);
        $item = $r['items'][0] ?? throw ApiError::notFound();
        if (!$item['ok']) {
            throw new ApiError(409, $item['reason']);
        }
        return ['ok' => true, 'batch' => $r['batch']];
    }

    /**
     * Web terminal bağlantı bilgisi (yalnız "shell" yetkisi). Parola URL'de base64 taşınacağından
     * webssh'in beklediği biçimde kodlanır. Oturum açılışı komut loguna işlenir.
     */
    public function shell(Request $request, array $user): array
    {
        $device = self::shellDevice($request, $user);
        $access = Settings::get('ssh_access');
        if (!Db::value("SELECT 1 FROM device_ssh_trust WHERE device_id = ? AND auth <> 'none' AND cardinality(host_keys) > 0", [$device['id']])) {
            throw ApiError::badRequest('Cihaz onaylanmamış ya da cihaz yönetim kimliği henüz kaydedilmemiş (Sistem ▸ Ayarlar ▸ Cihaz güveni).');
        }

        $ticket = self::shellTicket($device, $user);
        Audit::log($user, $request, 'device.shell', $device['name']);

        return [
            'hostname' => $device['ip'],
            'port' => 22,
            'username' => $access['user'] ?: 'root',
            // webssh URL parametresinde parolayı base64 bekler; buradaki parola değil bilettir.
            'password' => base64_encode($ticket),
        ];
    }

    /**
     * Web terminal, kullanıcının yazdığı hesapla (kullanıcı isteği 2026-12-29): Ankamon'un yönetemediği (onaysız, istemci olmayan,
     * anahtarı/parolayı kabul etmeyen) çevrim içi cihaz için. Ankamon'un anahtarı ve kayıtlı parolaları bu yolda hiç kullanılmaz;
     * kullanıcının parolası buraya gelmez, saklanmaz: tarayıcı onu biletle birlikte doğrudan terminal bağlantısında gönderir
     * (docker/rootfs/webssh-hook.py). Gövde: {username, accept_new_identity?}.
     */
    public function shellManual(Request $request, array $user): array
    {
        $device = self::shellDevice($request, $user);
        $login = trim((string) $request->input('username', ''));
        if ($login === '' || mb_strlen($login) > 128 || preg_match('/[\x00-\x1F\x7F]/', $login) === 1) {
            throw ApiError::badRequest('Cihazdaki kullanıcı adını yazın.');
        }
        $newIdentity = (bool) Db::value(
            'SELECT cardinality(pending_host_keys) > 0 FROM device_ssh_trust WHERE device_id = ?', [$device['id']]);
        if ($newIdentity && $request->input('accept_new_identity') !== true) {
            throw new ApiError(409, 'Cihaz kayıtlı olandan farklı bir yönetim kimliği gösteriyor: imajı yenilenmiş ya da bu adreste başka '
                . 'bir cihaz olabilir. Parolanızı göndermek için bunu onaylayın.');
        }
        $ticket = self::shellTicket($device, $user, $login, $newIdentity);
        Audit::log($user, $request, 'device.shell', $device['name'], ['manual_user' => $login]);
        return ['hostname' => $device['ip'], 'port' => 22, 'username' => $login, 'ticket' => $ticket];
    }

    /** Terminali açılacak cihaz: {id, ip, name}; görünmeyen, kaldırılmakta olan ya da IP'si olmayan cihazda hata. */
    private static function shellDevice(Request $request, array $user): array
    {
        $device = Db::one(
            "SELECT id, host(ip) AS ip, COALESCE(NULLIF(label,''), hostname, host(ip)) AS name, asset_only FROM devices WHERE id = ?",
            [$request->arg('id')]
        ) ?? throw ApiError::notFound();
        // Gizli cihaz, ayrıcalıklı olmayan kullanıcı için yok sayılır (sıradan "yok" yanıtı; bkz. Core\PrivilegedMode).
        if (!PrivilegedMode::active($user) && PrivilegedMode::isHiddenDevice((int) $device['id'])) {
            throw ApiError::notFound();
        }
        if ($device['asset_only'] && !Auth::can($user, 'network')) {
            throw ApiError::notFound();   // yönetilmeyen varlık: bkz. index()
        }
        ClientUnenrolling::guard([(int) $device['id']]);
        if (empty($device['ip'])) {
            throw ApiError::badRequest('Bu cihazın IP adresi yok; web terminal açılamaz.');
        }
        return $device;
    }

    /**
     * Tek kullanımlık, 2 dakikalık terminal bileti: tarayıcıya cihaz parolası gitmez (kullanıcı isteği 2026-11-30), bağlantıyı webssh
     * kancası kurar (docker/rootfs/webssh-hook.py). Açılış komut loguna işlenir.
     * @param string|null $login elle girişte kullanıcının yazdığı hesap (göç 141); null: Ankamon'un kendi bağlantısı
     */
    private static function shellTicket(array $device, array $user, ?string $login = null, bool $newIdentity = false): string
    {
        $ticket = bin2hex(random_bytes(24));
        Db::exec(
            "INSERT INTO command_log (device_id, device_name, username, source, command, status) VALUES (?, ?, ?, 'webshell', ?, 'ok')",
            [$device['id'], $device['name'], $user['username'],
                'web terminal oturumu açıldı' . ($login === null ? '' : " (elle giriş: $login)")]
        );
        // Oturumlar sayfası için bekleyen oturum: webssh kancası bağlantı kurulunca başlangıcını,
        // kapanınca bitişini yazar (bkz. db/migrations/011_webshell_sessions.sql).
        Db::exec(
            'INSERT INTO webshell_sessions (device_id, device_name, username, ip, ticket_hash, manual_user, manual_new_identity)
             VALUES (?, ?, ?, ?, ?, ?, ?::boolean)',
            [$device['id'], $device['name'], $user['username'], $device['ip'], hash('sha256', $ticket), $login, $newIdentity ? 't' : 'f']
        );
        return $ticket;
    }

    /**
     * Dosya yöneticisi bağlantı bilgisi (yalnız "filemanager" yetkisi) — açılış köprüsü
     * (/filemanager-open/) bununla cihazı sshfs ile bağlar. Oturum açılışı, bağlama gerçekten
     * başarılı olunca komut loguna işlenir (bkz. worker/ankamon/filemanager) — burada değil,
     * başarısız denemeler log'u kirletmesin diye (screen() ile aynı desen).
     */
    public function filemanager(Request $request): array
    {
        $device = Db::one(
            "SELECT id, host(ip) AS ip FROM devices WHERE id = ?", [$request->arg('id')]
        ) ?? throw ApiError::notFound();
        ClientUnenrolling::guard([(int) $device['id']]);
        if (empty($device['ip'])) {
            throw ApiError::badRequest('Bu cihazın IP adresi yok; dosya yöneticisi açılamaz.');
        }
        // Kimlik bilgisi bilerek DÖNMEZ: bağlama köprüsü (worker/ankamon/filemanager) onu kendisi
        // veritabanından okur. Tarayıcıya (iframe URL'si) giden root parolası "filemanager" yetkisini
        // fiilen "shell"e çeviriyordu.
        return [
            'device' => $device['id'],
            'hostname' => $device['ip'],
        ];
    }

    /** İstekte gelen, düzenlenebilir alanları doğrulayıp sütun → değer olarak döner. */
    private static function validatedDeviceFields(Request $request): array
    {
        $fields = [];
        foreach (['label', 'location', 'notes', 'hostname'] as $key) {
            if ($request->has($key)) {
                $fields[$key] = mb_substr(trim((string) $request->input($key)), 0, $key === 'notes' ? 2000 : 120);
            }
        }
        if (($fields['hostname'] ?? null) === '') {
            $fields['hostname'] = null;
        }
        // Fiziksel konum: yalnız bina.kat.salon yazıldıysa Kuruluş'taki il.ilçe.tesis öneki eklenir (Tesis Envanteri kodu).
        if (isset($fields['location'])) {
            $fields['location'] = mb_substr(\Ankamon\Core\FacilityInventoryCode::complete($fields['location']), 0, 120);
        }
        if ($request->has('ip')) {
            $ip = trim((string) $request->input('ip'));
            if ($ip !== '' && !filter_var($ip, FILTER_VALIDATE_IP)) {
                throw ApiError::badRequest('Geçersiz IP adresi.');
            }
            $fields['ip'] = $ip === '' ? null : $ip;
        }
        // mac: kablolu kartın MAC'i; wifi_mac: Wi-Fi kartının MAC'i (isteğe bağlı) — aynı biçim denetimi.
        foreach (['mac' => 'Kablolu', 'wifi_mac' => 'Kablosuz'] as $key => $kind) {
            if ($request->has($key)) {
                $mac = strtolower(trim((string) $request->input($key)));
                if ($mac !== '' && !preg_match('/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/', $mac)) {
                    throw ApiError::badRequest("Geçersiz $kind MAC adresi: de:ad:de:ad:de:ad biçiminde olmalı.");
                }
                $fields[$key] = $mac === '' ? null : $mac;
            }
        }
        if ($request->has('monitor_enabled')) {
            $fields['monitor_enabled'] = (bool) $request->input('monitor_enabled');
        }
        // "Bu bir akıllı tahtadır": MAC'i cihaz MAC'i olmasa da cihaz sayılır (bkz. migration 046, worker devices_from_logs).
        if ($request->has('smart_board')) {
            $fields['smart_board'] = (bool) $request->input('smart_board');
        }
        // İşletim sistemi ailesi (elle; boş = kendiliğinden — bkz. göç 052, platforms/README.md).
        if ($request->has('os_family')) {
            $family = trim((string) $request->input('os_family'));
            if ($family !== '' && !in_array($family, ['linux', 'windows', 'macos', 'other'], true)) {
                throw ApiError::badRequest('Geçersiz işletim sistemi ailesi.');
            }
            $fields['os_family'] = $family === '' ? null : $family;
        }
        if ($request->has('exporter_port')) {
            $port = (int) $request->input('exporter_port');
            if ($port < 1 || $port > 65535) {
                throw ApiError::badRequest('Geçersiz port.');
            }
            $fields['exporter_port'] = $port;
        }
        return $fields;
    }

    /** @var array<string,array{version:?int,date:?string}> aile → katalogdaki son katılım betiği sürümü (istek başına önbellek) */
    private static array $enrollLatestCache = [];

    /** Bu ailenin katalogdaki en güncel katılım betiği sürümü ve tarihi; katılımı olmayan aile (ör. macOS) için null. */
    private static function enrollLatest(?string $family): array
    {
        $family = in_array($family, ['linux', 'windows'], true) ? $family : '';
        if ($family === '') {
            return ['version' => null, 'date' => null];
        }
        if (!isset(self::$enrollLatestCache[$family])) {
            $c = ClientComponents::enrollComponent($family);
            self::$enrollLatestCache[$family] = [
                'version' => $c !== null ? (int) ($c['version'] ?? 0) : null,
                'date' => $c !== null && is_string($c['date'] ?? null) ? $c['date'] : null,
            ];
        }
        return self::$enrollLatestCache[$family];
    }

    /** «Cihazlar» yetkisinin taşımadığı bilgiler: cihazdaki hesap listesi ve taşınabilir disk yedeğinin hedefi. */
    private static function visibleTo(array $row, ?array $user): array
    {
        $row['facts'] = DeviceAccounts::visibleFacts($row['facts'], $user);
        if ($user !== null && !Auth::can($user, 'devices.removable_backup')) {
            $row['removable_backup'] = null;
        }
        // Varlık grubunda yalnız Okuma düzeyi: arayüz işlem maddelerini kapalı gösterir (sunucu zaten reddeder).
        // Kullanıcının kendi eklediği varlık (kullanıcı isteği 2026-12-30): grup görünümünde «Gruptan çıkar» yerine «Sil».
        $row['own'] = AssetRemoval::isOwn($user, $row['mac'] ?? $row['wifi_mac'] ?? null);
        $row['read_only'] = AssetGroupScope::active() && !AssetGroupScope::allowsDevice((int) $row['id'], AssetGroupScope::MANAGE);
        return $row;
    }

    private static function deviceRowForPanel(array $device): array
    {
        $device['facts'] = json_decode((string) $device['facts'], true) ?: new \stdClass();
        // İstemci ekleme betiği sürümü (Grid «İstemci sürümü» sütunu, kullanıcı isteği 2026-12-22): kurulu (cihazdaki iz) ve
        // katalogdaki son sürüm — ikisi de tam sayı ya da null. İpucunda eski → yeni gösterilir (frontend ServerGrid).
        $installed = $device['enroll_version'] ?? null;
        $device['enroll_version'] = $installed !== null && $installed !== '' && ctype_digit((string) $installed) ? (int) $installed : null;
        $latest = self::enrollLatest($device['os_family'] ?? null);
        $device['enroll_latest'] = $latest['version'];
        $device['enroll_latest_date'] = $latest['date'];
        // Donanım sınıfı (bkz. migration 018, worker netscan/hwclass.py — eklentinin sağlayıcısı doldurur); yoksa null.
        $device['etap'] = isset($device['etap']) ? json_decode((string) $device['etap'], true) : null;
        // Ekranlar alt barı: ağ arabirimleri ve TiHA otomatik kapatma geri sayımı (bkz. migration 026); yoksa null.
        $device['netifs'] = isset($device['netifs']) ? json_decode((string) $device['netifs'], true) : null;
        $device['autoshutdown'] = isset($device['autoshutdown']) ? json_decode((string) $device['autoshutdown'], true) : null;
        $device['input_locks'] = json_decode((string) ($device['input_locks'] ?? '[]'), true) ?: [];
        $device['perf_detail'] = isset($device['perf_detail']) ? json_decode((string) $device['perf_detail'], true) : null;
        $device['removable_backup'] = isset($device['removable_backup']) ? json_decode((string) $device['removable_backup'], true) : null;
        $device['boot_settings'] = DeviceBootSettings::row($device['boot_settings'] ?? null);
        return $device;
    }
}
