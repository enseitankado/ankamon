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
use Ankamon\Core\Auth;
use Ankamon\Core\Db;
use Ankamon\Core\DeviceAdminAccounts;
use Ankamon\Core\NetifControl;
use Ankamon\Core\Request;
use Ankamon\Core\ScreenConsent;
use Ankamon\Core\Settings;
use Ankamon\Core\SettingsAccess;
use Ankamon\Core\WolUpkeep;

/**
 * Sistem ayarları. Her bölüm kendi yetkisiyle okunur ve yazılır (kullanıcı isteği 2026-12-22; Core\SettingsAccess): show() yalnız
 * yetkili olunan bölümleri döner, update() yetkisiz bir alan içeren isteği bütünüyle reddeder. Cihaz parolaları hiçbir zaman
 * geri gönderilmez.
 */
final class SettingsApi
{
    /** GET /api/settings — yalnız kullanıcının yetkili olduğu bölümler; olmayan bölümün anahtarı yanıtta hiç yoktur. */
    public function show(Request $request, array $user): array
    {
        $can = static fn(string $feature): bool => SettingsAccess::can($user, $feature);
        $out = [];
        if (array_filter(ScreenConsent::VIEW_FEATURES, static fn(string $f): bool => Auth::can($user, $f))) {
            // Kullanıcının kendi ekran izleme onayı (AuthApi::me ile aynı alan; başka sekmede değişmiş olabilir).
            $out['screen_consent_at'] = PrivacyNoticeApi::acceptedAt((int) $user['id'], PrivacyNoticeApi::SCREEN_MONITORING);
        }
        if ($can('settings.screen_install')) {
            $out['screen_vnc_autoinstall'] = (bool) Settings::get('screen_vnc_autoinstall');
        }
        if ($can('settings.accounts')) {
            // Cihaz yönetici hesapları tek listede (kullanıcı isteği 2026-12-21; Core\DeviceAdminAccounts). Eski üç anahtar o
            // listenin birincil hesaplarıdır; yalnız bilgi için (redacted) döner, kayıt listeden yapılır.
            $out += [
                'admin_accounts' => DeviceAdminAccounts::public(),
                'ssh_access' => self::redacted(Settings::get('ssh_access')),
                'windows_admin_access' => self::redacted(Settings::get('windows_admin_access')),
                'samba_access' => self::redacted(Settings::get('samba_access')),
                'scrape_interval' => getenv('SCRAPE_INTERVAL') ?: '60s',
            ];
        }
        if ($can('settings.trust')) {
            // Onaylı ama yönetilemeyen cihazı hesaplarla deneyip istemci yap (kullanıcı isteği 2026-12-21; worker
            // tasks/auto_client_enroll). Varsayılan: açık.
            $out['auto_enroll_approved'] = Settings::get('auto_enroll_approved') !== false;
        }
        if ($can('settings.wol')) {
            // Uzaktan açmayı (WoL) açık tutan varsayılan zamanlanmış görev (kullanıcı isteği 2026-12-30): açık mı, ne zaman çalıştı.
            $out['wol_upkeep'] = WolUpkeep::status();
        }
        if ($can('settings.organization')) {
            $out['organization'] = Settings::get('organization');
        }
        if ($can('settings.network')) {
            $out += [
                'interfaces' => self::interfaces(),
                // Ayarlar ▸ Ağ: sunucunun bilgisayar adı {hostname, changeable} (kullanıcı isteği 2026-11-26).
                'server_hostname' => NetifControl::hostname(),
                // Ayarlar ▸ Ağ ▸ Bilgisayar adı: ağda adla bulunma + Linux cihazlara adın tanıtılması (kullanıcı isteği 2026-12-04).
                ...self::nameStatusData(),
                'https_port' => (int) (getenv('HTTPS_PORT') ?: 443),
            ];
        }
        if ($can('settings.accounts') || $can('settings.network')) {
            $out['syslog_port'] = (int) (getenv('SYSLOG_PORT') ?: 514);
        }
        return $out;
    }

    /** PUT /api/settings alanı → gereken yetki. Burada olmayan alan yok sayılır. */
    private const FIELD_FEATURES = [
        'admin_accounts' => 'settings.accounts.manage',
        'auto_enroll_approved' => 'settings.trust.manage',
        'screen_vnc_autoinstall' => 'settings.screen_install',
        'wol_upkeep' => 'settings.wol',
        'server_name_hosts' => 'settings.network.manage',
        'organization' => 'settings.organization.manage',
    ];

    public function update(Request $request, array $user): array
    {
        // Yetki önce, bütün alanlar için: istek yarım uygulanmasın. Atomlar SettingsAccess::need → Auth::can( ile denetlenir.
        foreach (self::FIELD_FEATURES as $field => $feature) {
            if ($request->input($field) !== null) {
                SettingsAccess::need($user, $feature);
            }
        }
        $changed = [];
        $detail = [];
        $wake = false;
        // Cihaz yönetici hesapları (kullanıcı isteği 2026-12-21): eski ayrı anahtarlar (ssh_access, windows_admin_access,
        // samba_access) artık listeden türetilir — onları tek tek yazan eski istek biçimi kaldırıldı.
        if (($accounts = $request->input('admin_accounts')) !== null) {
            $detail['hesaplar'] = DeviceAdminAccounts::save($accounts);
            $changed[] = 'admin_accounts';
            $wake = true;
        }
        if ($request->input('auto_enroll_approved') !== null) {
            $on = (bool) $request->input('auto_enroll_approved');
            Settings::set('auto_enroll_approved', $on);
            $changed[] = 'auto_enroll_approved:' . ($on ? 'açık' : 'kapalı');
            $wake = $wake || $on;
        }
        if ($request->input('screen_vnc_autoinstall') !== null) {
            // Programı cihazlara dağıtmayı yalnız ekran izleme bildirimini kendisi onaylamış kullanıcı açabilir (kapatmak serbest).
            if ($request->input('screen_vnc_autoinstall')
                && !ScreenConsent::accepted($user)) {
                throw ApiError::badRequest('Önce ekran izleme bildirimini onaylayın.');
            }
            Settings::set('screen_vnc_autoinstall', (bool) $request->input('screen_vnc_autoinstall'));
            $changed[] = 'screen_vnc_autoinstall';
        }
        if ($request->input('wol_upkeep') !== null) {
            $on = (bool) $request->input('wol_upkeep');
            if (WolUpkeep::setEnabled($on)) {
                $changed[] = 'wol_upkeep:' . ($on ? 'açık' : 'kapalı');
            }
        }
        if (is_array($snh = $request->input('server_name_hosts'))) {
            $mode = (string) ($snh['mode'] ?? '');
            if (!in_array($mode, self::SERVER_NAME_HOSTS_MODES, true)) {
                throw ApiError::badRequest('Geçersiz seçim.');
            }
            Settings::set('server_name_hosts', ['mode' => $mode]);
            $changed[] = 'server_name_hosts:' . $mode;
        }
        if (is_array($org = $request->input('organization'))) {
            $current = Settings::get('organization');
            $value = [
                'name' => mb_substr(trim((string) ($org['name'] ?? $current['name'])), 0, 120),
                'code' => mb_substr(trim((string) ($org['code'] ?? $current['code'])), 0, 40),
            ];
            // Tesis Envanteri kodunun il/ilçe/tesis parçaları: yalnız rakam, il ve ilçe en çok 2, tesis en çok 4 basamak
            // (Demirbaş eklentisinin eski ayar doğrulamasıyla aynı sınırlar).
            foreach (\Ankamon\Core\FacilityInventoryCode::PARTS as $key => [$label, $digits]) {
                $part = trim((string) ($org[$key] ?? $current[$key] ?? ''));
                if ($part !== '' && !preg_match('/^[0-9]{1,' . $digits . '}$/', $part)) {
                    throw ApiError::badRequest("$label sayı olmalı ve en çok $digits basamaklı olabilir.");
                }
                $value[$key] = $part;
            }
            // Bağımsız binalar (kullanıcı isteği 2026-11-27): istekte yoksa kayıtlı liste korunur.
            $value['buildings'] = array_key_exists('buildings', $org)
                ? self::buildingsInput($org['buildings'])
                : \Ankamon\Core\FacilityInventoryCode::buildings();
            // Mesai saatleri (kullanıcı isteği 2026-12-09): Açık kalan cihaz anomalisi bunlara göre çalışır; null = tanımsız.
            // İstekte yoksa kayıtlı değer korunur (bkz. Core\FacilityWorkHours).
            $value['work_hours'] = array_key_exists('work_hours', $org)
                ? \Ankamon\Core\FacilityWorkHours::input($org['work_hours'])
                : \Ankamon\Core\FacilityWorkHours::get();
            Settings::set('organization', $value);
            $changed[] = 'organization';
        }
        Audit::log($user, $request, 'settings.update', implode(',', $changed), $detail);
        if ($wake) {
            SshTrustApi::wakeWorker();   // yeni hesaplar ve otomatik ekleme bir sonraki turu beklemesin
        }
        return ['ok' => true] + (SettingsAccess::can($user, 'settings.organization') ? ['organization' => Settings::get('organization')] : []);
    }

    /**
     * organization.buildings doğrulaması: en çok 50 bina, sırayla no 1..N (istemcinin no'su yok sayılır), kod adı en çok 40,
     * görünür ad en çok 80 karakter (kırpılmış). Demirbaş eklentisi bu biçimi okur: [{no, code, name}].
     */
    private static function buildingsInput(mixed $input): array
    {
        if ($input === null) {
            return [];
        }
        if (!is_array($input) || !array_is_list($input)) {
            throw ApiError::badRequest('Bina listesi geçersiz.');
        }
        if (count($input) > \Ankamon\Core\FacilityInventoryCode::MAX_BUILDINGS) {
            throw ApiError::badRequest('Bina sayısı en çok ' . \Ankamon\Core\FacilityInventoryCode::MAX_BUILDINGS . ' olabilir.');
        }
        $buildings = [];
        foreach ($input as $i => $item) {
            if (!is_array($item)) {
                throw ApiError::badRequest('Bina listesi geçersiz.');
            }
            $no = $i + 1;
            $code = trim((string) ($item['code'] ?? ''));
            $name = trim((string) ($item['name'] ?? ''));
            if (mb_strlen($code) > 40) {
                throw ApiError::badRequest("$no. binanın kod adı en çok 40 karakter olabilir.");
            }
            if (mb_strlen($name) > 80) {
                throw ApiError::badRequest("$no. binanın görünür adı en çok 80 karakter olabilir.");
            }
            $buildings[] = ['no' => $no, 'code' => $code, 'name' => $name];
        }
        return $buildings;
    }

    /**
     * Sunucunun işletim sistemindeki ağ arabirimleri (konteyner host ağında: host'un kartları — Ayarlar ▸ Ağ arabirimleri).
     * Ankamon bütün hizmetlerini bunların HEPSİ üzerinden yürütür; cihaz ağı / idari ağ ayrımı yok (kullanıcı isteği
     * 2026-11-10). Yalnız döngü (lo) ve Docker'ın kendi iç arabirimleri (docker0, br-*, veth*) atlanır.
     * [{name, up, kind: "wired"|"wireless"|"virtual", mac, speed (Mbit/sn ya da null), addresses: ["192.168.1.5/24", …]}]
     */
    private static function interfaces(): array
    {
        $list = [];
        $serverAddr = (string) ($_SERVER['SERVER_ADDR'] ?? '');
        $disabledByUs = NetifControl::disabled();
        foreach (net_get_interfaces() ?: [] as $name => $info) {
            $name = (string) $name;
            if ($name === 'lo' || preg_match('/^(docker|br-|veth)/', $name) || !preg_match('/^[A-Za-z0-9_.:@-]{1,32}$/', $name)) {
                continue;
            }
            $sys = "/sys/class/net/$name";
            $kind = is_dir("$sys/wireless") || is_link("$sys/phy80211") ? 'wireless' : (file_exists("$sys/device") ? 'wired' : 'virtual');
            $mac = is_readable("$sys/address") ? trim((string) @file_get_contents("$sys/address")) : '';
            $speed = is_readable("$sys/speed") ? (int) trim((string) @file_get_contents("$sys/speed")) : 0;
            // enabled = yönetsel olarak açık (IFF_UP); carrier = bağlantı var (kablo takılı / Wi-Fi bağlı) — yalnız açıkken okunur.
            $flags = is_readable("$sys/flags") ? hexdec(trim((string) @file_get_contents("$sys/flags"))) : (($info['up'] ?? false) ? 1 : 0);
            $enabled = (bool) ($flags & 1);
            $carrier = $enabled && is_readable("$sys/carrier") && trim((string) @file_get_contents("$sys/carrier")) === '1';
            $addresses = [];
            foreach ($info['unicast'] ?? [] as $u) {
                if (($u['family'] ?? 0) === 2 /* AF_INET; sockets eklentisi yok */ && isset($u['address'], $u['netmask'])) {
                    $bits = substr_count(decbin(ip2long($u['netmask']) ?: 0), '1');
                    $addresses[] = $u['address'] . '/' . $bits;
                }
            }
            $ipv4 = array_map(fn ($a) => explode('/', $a)[0], $addresses);
            $list[] = [
                'name' => $name, 'up' => $enabled, 'enabled' => $enabled, 'carrier' => $carrier, 'kind' => $kind,
                'mac' => $mac !== '00:00:00:00:00:00' ? $mac : '', 'speed' => $speed > 0 && $carrier ? $speed : null, 'addresses' => $addresses,
                // Bu isteği yapan tarayıcının bağlandığı sunucu adresi bu kartta mı (kapatılırsa panel bağlantısı kopar).
                'serving' => $serverAddr !== '' && in_array($serverAddr, $ipv4, true),
                'disabled_by_ankamon' => in_array($name, $disabledByUs, true),
            ];
        }
        // Önce fiziksel kartlar (kablolu, kablosuz), sonra sanal arabirimler; her grupta ada göre.
        $rank = ['wired' => 0, 'wireless' => 1, 'virtual' => 2];
        usort($list, fn ($a, $b) => ($rank[$a['kind']] <=> $rank[$b['kind']]) ?: strnatcmp($a['name'], $b['name']));
        return $list;
    }

    /**
     * Kartı etkin/pasif yap (kablo çıkarmadan — kullanıcı isteği 2026-11-10). Gövde: {name, enabled}. Tarayıcının bağlandığı
     * kartı kapatma onayı arayüzdedir (interfaces[].serving); burada yalnız ad doğrulanır ve root servise iletilir.
     */
    public function setInterface(Request $request, array $user): array
    {
        $name = trim((string) $request->input('name'));
        $enabled = (bool) $request->input('enabled');
        $known = array_column(self::interfaces(), 'name');
        if (!in_array($name, $known, true)) {
            throw ApiError::badRequest('Bilinmeyen arabirim.');
        }
        NetifControl::setEnabled($name, $enabled);
        Audit::log($user, $request, 'settings.interface', $name . ($enabled ? ' etkin' : ' pasif'));
        return ['ok' => true, 'interfaces' => self::interfaces()];
    }

    /**
     * Sunucunun bilgisayar adını değiştir (Ayarlar ▸ Ağ; kullanıcı isteği 2026-11-26). Gövde: {hostname}. Ad etkileri (katılım
     * komutları, tahtaların log hedefi <ad>.local, TLS sertifikası) için onay arayüzdedir; burada ad doğrulanır, host
     * yardımcısına iletilir (bkz. NetifControl::setHostname) ve denetim kaydı yazılır.
     */
    public function setHostname(Request $request, array $user): array
    {
        $name = strtolower(trim((string) $request->input('hostname')));
        $old = NetifControl::hostname()['hostname'];
        if ($name === $old) {
            return ['ok' => true, 'server_hostname' => NetifControl::hostname()];
        }
        NetifControl::setHostname($name);
        Audit::log($user, $request, 'settings.hostname', "$old → $name");
        return ['ok' => true, 'server_hostname' => NetifControl::hostname()];
    }

    /** Sunucu adının Linux cihazlara tanıtılma kipleri (worker tasks/server_name_hosts.MODES ile aynı). */
    private const SERVER_NAME_HOSTS_MODES = ['auto', 'always', 'off'];

    /**
     * Ayarlar ▸ Ağ ▸ Bilgisayar adı durumu (kullanıcı isteği 2026-12-04; arayüz "Şimdi denetle"den sonra bunu yoklar):
     * server_name_network = ağ gerçek mDNS'i taşıyor mu (worker tasks/server_name_network, kart başına tasiyor | kismen |
     * suzuyor | belirsiz); server_name_hosts = {mode, counts: {durum: cihaz sayısı}, conflicts, issues: [{name, status, msg}]}
     * — cihaz başına durum devices.facts.server_name_hosts'ta (worker tasks/server_name_hosts).
     */
    public function nameStatus(): array
    {
        return self::nameStatusData();
    }

    /** "Şimdi denetle": ağ denetimini iste; worker hızlı turda (≤10 sn) çalıştırır, requested_at'tan yeni checked_at yazar. */
    public function nameCheck(Request $request, array $user): array
    {
        $network = Settings::get('server_name_network');
        $network['requested_at'] = time();
        Settings::set('server_name_network', $network);
        return self::nameStatusData();
    }

    private static function nameStatusData(): array
    {
        $counts = [];
        $conflicts = 0;
        foreach (Db::all(
            "SELECT facts->'server_name_hosts'->>'status' AS status, count(*) AS n,
                    count(*) FILTER (WHERE facts->'server_name_hosts'->>'conflict' = 'true') AS conflicts
               FROM devices WHERE facts->'server_name_hosts' IS NOT NULL GROUP BY 1"
        ) as $row) {
            $counts[(string) $row['status']] = (int) $row['n'];
            $conflicts += (int) $row['conflicts'];
        }
        $issues = Db::all(
            "SELECT COALESCE(NULLIF(label, ''), hostname, host(ip)) AS name, facts->'server_name_hosts'->>'status' AS status,
                    facts->'server_name_hosts'->>'conflict' = 'true' AS conflict, facts->'server_name_hosts'->>'msg' AS msg
               FROM devices
              WHERE facts->'server_name_hosts'->>'status' = 'failed' OR facts->'server_name_hosts'->>'conflict' = 'true'
              ORDER BY 1 LIMIT 10"
        );
        return [
            'server_name_hosts' => [
                'mode' => Settings::get('server_name_hosts')['mode'] ?? 'auto',
                'counts' => $counts,
                'conflicts' => $conflicts,
                'issues' => $issues,
            ],
            'server_name_network' => Settings::get('server_name_network'),
        ];
    }

    private static function redacted(array $access): array
    {
        return ['user' => $access['user'], 'password_set' => $access['password'] !== ''];
    }
}
