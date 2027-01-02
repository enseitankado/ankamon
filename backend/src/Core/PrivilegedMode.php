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
 * Ayrıcalıklı kip ("godmode"): oturuma bağlı, süreli yükseltme (bkz. göç 105, Api\PrivilegedApi) ve ayrıcalıklı
 * kipte eklenen istemcilerin yönetilebilirliğini gizleme (hidden_devices).
 *
 * İLKE: gizleme SUNUCUDA yapılır — arayüzün alanları saklaması yetmez (kullanıcı ham JSON'u görebilir). Yetkinin
 * kaynağı da sunucudadır: "ayrıcalıklı mıyım" kararı istemciden gelen bir başlığa değil, sessions.privileged_until'e
 * dayanır (Auth::user okur; yalnız doğru sırrı giren oturum yükselir). Böylece başka bir kullanıcı — ankamon ve
 * godmode'da olmayan yöneticiler dahil — gizli cihazı sıradan, "yönetilemez" bir cihaz olarak görür; farkına varmaz.
 *
 * Ortak anahtar MAC'tir: hem varlık grid'i (Api\NetworkApi) hem cihaz grid'i (Api\DevicesApi) cihazı MAC ile eşler,
 * bu yüzden "gizli" cihazlar MAC'leriyle tutulur. Yönetilebilirliği belli eden alanlar neutralizeRow ile silinir.
 */
final class PrivilegedMode
{
    /** Bir unlock'un geçerli kalma süresi (dakika); sonrasında oturum kendiliğinden ayrıcalıksızlaşır. */
    public const TTL_MINUTES = 20;

    /** @var array<string,true>|null lower(mac) => true; istek başına bir kez okunur. */
    private static ?array $hidden = null;

    /** Oturum şu an ayrıcalıklı mı (Auth::user privileged bayrağını hesaplar; kilitli oturumda hep false). */
    public static function active(?array $user): bool
    {
        return !empty($user['privileged']);
    }

    /** Gizlenen MAC kümesi (lower(mac) => true). Arayüze DÖNMEZ; yalnız süzme için. */
    public static function hiddenMacs(): array
    {
        if (self::$hidden === null) {
            self::$hidden = [];
            // hidden_devices RLS'siz ve ankamon_scoped'a SELECT verilidir (göç 105); kısıtlı kullanıcıda da okunur.
            foreach (Db::all('SELECT lower(mac) AS mac FROM hidden_devices') as $row) {
                self::$hidden[(string) $row['mac']] = true;
            }
        }
        return self::$hidden;
    }

    /** Hiç gizli cihaz yoksa tüm süzme/sorgular atlanır (olağan kurulumda ek maliyet olmasın). */
    public static function any(): bool
    {
        return self::hiddenMacs() !== [];
    }

    public static function isHiddenMac(?string $mac): bool
    {
        return is_string($mac) && $mac !== '' && isset(self::hiddenMacs()[strtolower($mac)]);
    }

    /** devices.id gizli bir cihaz mı (kablolu ya da kablosuz MAC'i gizli listesinde). */
    public static function isHiddenDevice(int $deviceId): bool
    {
        if (!self::any()) {
            return false;
        }
        $row = Db::one('SELECT lower(mac::text) AS mac, lower(wifi_mac::text) AS wifi FROM devices WHERE id = ?', [$deviceId]);
        return $row !== null && (self::inHidden($row['mac']) || self::inHidden($row['wifi']));
    }

    /** net_devices.id (varlık) gizli bir cihaza mı ait (MAC'i gizli listesinde). */
    public static function isHiddenNetDevice(int $netDeviceId): bool
    {
        if (!self::any()) {
            return false;
        }
        return self::inHidden(Db::value('SELECT lower(mac::text) FROM net_devices WHERE id = ?', [$netDeviceId]));
    }

    /**
     * nginx yetki uçları (ekran/ses/terminal/dosya; bkz. Api\AuthApi) için: istek yoldaki cihaz gizliyse ve oturum
     * ayrıcalıklı değilse reddeder (sıradan "yok" yanıtı). AssetGroupScope::deviceFromProxiedUri ile aynı çözümü kullanır.
     * @param array<string,mixed>|null $user
     */
    public static function guardProxied(?array $user): void
    {
        if (self::active($user) || !self::any()) {
            return;
        }
        $id = AssetGroupScope::deviceFromProxiedUri();
        if ($id !== null && self::isHiddenDevice($id)) {
            throw ApiError::notFound();
        }
    }

    /**
     * Eklenti uçlarının cihazda iş yapan istekleri (Router çağırır; yetki denetimi 2026-12-24): gövdede ya da sorguda gizli cihaz
     * varsa "yok" yanıtı. Çekirdek uçları gizli cihazı kendileri ayıklar (JobsApi::create); eklentiler kendi iş kuyruğunu kurar ve
     * gizli cihazı bilmez.
     * @param array<string,mixed>|null $user
     */
    public static function guardRequest(Request $request, ?array $user): void
    {
        if (self::active($user) || !self::any()) {
            return;
        }
        foreach (['device_id', 'device_ids', 'board_id', 'board_ids'] as $key) {
            $values = [$request->input($key), $request->query($key)];
            array_walk_recursive($values, static function (mixed $raw) use ($user): void {
                foreach (preg_split('/[\s,]+/', is_scalar($raw) ? (string) $raw : '', -1, PREG_SPLIT_NO_EMPTY) as $id) {
                    if (ctype_digit($id)) {
                        self::guardDevice((int) $id, $user);
                    }
                }
            });
        }
    }

    /** devices.id gizliyse ve oturum ayrıcalıklı değilse reddeder (sıradan "yok" yanıtı). */
    public static function guardDevice(int $deviceId, ?array $user): void
    {
        if (!self::active($user) && self::isHiddenDevice($deviceId)) {
            throw ApiError::notFound();
        }
    }

    /** net_devices.id (varlık) gizliyse ve oturum ayrıcalıklı değilse reddeder. */
    public static function guardNetDevice(int $netDeviceId, ?array $user): void
    {
        if (!self::active($user) && self::isHiddenNetDevice($netDeviceId)) {
            throw ApiError::notFound();
        }
    }

    // ———— Liste süzme yüklemleri (loglar/oturumlar/anomaliler/metrics/audit) ————
    // Bu ekranlar gizli cihazı device_id / hostname / IP / MAC ile ele verebilir. Aşağıdaki yüklemler ilgili sorguya
    // "gizli cihaza ait satırları gösterme" koşulu ekler. Değerler sunucudan; sorgulara güvenli (alan adları çağıranca
    // verilir, kullanıcı girdisi değil) olarak gömülür. Olağan kurulumda (gizli cihaz yok) ya da ayrıcalıklı oturumda
    // hepsi boş döner → sorguya hiç ek koşul girmez, ek maliyet olmaz.

    /** "<col> (devices.id) gizli bir cihaz" EXISTS ifadesi. */
    public static function pDeviceId(string $col): string
    {
        return self::dev("_hb.id = $col");
    }

    /** metrics_tag gibi device_id'yi METİN tutan tablolar için. */
    public static function pDeviceIdText(string $col): string
    {
        return self::dev("_hb.id::text = $col");
    }

    /** "<col> (hostname) gizli bir cihazın adı" EXISTS ifadesi. */
    public static function pHostname(string $col): string
    {
        return self::dev("lower(_hb.hostname) = lower($col)");
    }

    /** "<col> (IP metni) gizli bir cihazın adresi" EXISTS ifadesi. */
    public static function pIp(string $col): string
    {
        return self::dev("host(_hb.ip) = $col");
    }

    /** "<col> (MAC metni) doğrudan gizli listede" EXISTS ifadesi (ör. anomalies.host = MAC). */
    public static function pMac(string $col): string
    {
        return "EXISTS (SELECT 1 FROM hidden_devices _hh WHERE _hh.mac = lower($col))";
    }

    private static function dev(string $cond): string
    {
        return "EXISTS (SELECT 1 FROM devices _hb JOIN hidden_devices _hh
            ON lower(_hb.mac::text) = _hh.mac OR lower(_hb.wifi_mac::text) = _hh.mac WHERE $cond)";
    }

    /**
     * p*() ifadelerinden kurulan "gizliyse ele" koşulu. Ayrıcalıklı oturumda ya da gizli cihaz yoksa boş dizge döner
     * (çağıran koşulu hiç eklemez). $existsExpr: bir ya da "OR" ile birkaç p*() ifadesi.
     * @param array<string,mixed>|null $user
     */
    public static function excludeWhere(?array $user, string $existsExpr): string
    {
        return (self::active($user) || !self::any()) ? '' : "NOT ($existsExpr)";
    }

    /**
     * Verilen devices.id listesinden gizli olanlar. Ayrıcalıklı olmayan kullanıcının yönetim işlemlerinde (JobsApi,
     * terminal, ekran) bu kimlikler "seçilmemiş" sayılır — gizli cihaz onlar için yönetilemez olduğundan.
     * @param list<int> $ids @return list<int>
     */
    public static function hiddenDeviceIds(array $ids): array
    {
        $ids = array_values(array_filter(array_map('intval', $ids)));
        if (!$ids || !self::any()) {
            return [];
        }
        $hidden = [];
        foreach (Db::all('SELECT id, lower(mac::text) AS mac, lower(wifi_mac::text) AS wifi FROM devices WHERE id = ANY(?::int[])',
            [Db::textArray(array_map('strval', $ids))]) as $row) {
            if (self::inHidden($row['mac']) || self::inHidden($row['wifi'])) {
                $hidden[] = (int) $row['id'];
            }
        }
        return $hidden;
    }

    private static function inHidden(mixed $mac): bool
    {
        return is_string($mac) && $mac !== '' && isset(self::hiddenMacs()[$mac]);
    }

    /**
     * Cihaz satırındaki (Api\DevicesApi sütunları) yönetilebilirliği belli eden bütün alanları "ağda canlı ama SSH
     * kurulmamış" (sıradan, yönetilemez) duruma indirir. Değerler Api\DevicesApi::passiveGroupRows'un yönetilemez
     * satırıyla aynı anlamda — böylece gizli cihaz sıradan bir "yönetilemeyen cihaz"dan ayırt edilemez.
     * @param array<string,mixed> $row @return array<string,mixed>
     */
    public static function neutralizeRow(array $row): array
    {
        return array_merge($row, [
            'online' => false, 'manageable' => false, 'ssh_ok' => false, 'exporter_ok' => false,
            'ssh_login_failing' => false, 'ssh_slow' => false, 'ssh_auth' => 'none', 'ssh_own_password' => false,
            'ssh_identity_changed' => false, 'admin_password_missing' => false, 'approval_state' => 'service_closed',
            'foreign_system' => null, 'activity' => null,
            'session_username' => null, 'session_locked' => false, 'session_checked_at' => null, 'no_session_since' => null, 'boot_at' => null,
            'display_state' => null, 'screen_locked' => false, 'input_locks' => [],
            'relay_source' => null, 'relay_is_source' => false, 'removable_backup' => null, 'boot_settings' => null,
            'sound_muted' => null, 'sound_volume' => null, 'sound_limit' => null, 'sound_checked_at' => null,
            // SSH/sensör ile toplanan ayrıntı da Ankamon'un o cihaza eriştiğini ele verir: boşaltılır.
            'facts' => new \stdClass(), 'netifs' => null, 'netifs_at' => null, 'sensor_setup' => null, 'sensors_at' => null,
        ]);
    }

    /**
     * Cihaz satırlarını ayrıcalıklı olmayan kullanıcı için süzer: gizli cihazları neutralizeRow'dan geçirir.
     * Ayrıcalıklıda ya da hiç gizli cihaz yoksa liste olduğu gibi döner.
     * @param list<array<string,mixed>> $rows @return list<array<string,mixed>>
     */
    public static function neutralizeDeviceRows(array $rows, ?array $user): array
    {
        if (self::active($user) || !self::any()) {
            return $rows;
        }
        return array_map(static function (array $row): array {
            $mac = isset($row['mac']) ? strtolower((string) $row['mac']) : '';
            $wifi = isset($row['wifi_mac']) ? strtolower((string) $row['wifi_mac']) : '';
            return (self::inHidden($mac) || self::inHidden($wifi)) ? self::neutralizeRow($row) : $row;
        }, $rows);
    }
}
