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
use Ankamon\Core\Audit;
use Ankamon\Core\Db;
use Ankamon\Core\Request;

/**
 * Varlık grupları (Ağ ▸ Varlıklar ▸ <grup>; şema db/migrations/047_net_device_groups.sql): Tüm Varlıklar grid'inde
 * işaretli varlıklardan kurulan adlı alt listeler. Grup yalnız net_devices satırlarına bağlantıdır — kendi taraması
 * yoktur, satırları her zaman Tüm Varlıklar'ın verisinden (GET /network/devices) süzülür; varlık silinince bütün
 * gruplarından düşer (FK CASCADE). Yazma 'network.manage', okuma 'network' yetkisiyle. Varlık erişimi gruplarla sınırlı kullanıcı
 * kök grup kuramaz; Değiştirme yetkisi olduğu grubun altında alt grup kurar ve onda Değiştirme yetkisi alır (göç 103).
 */
final class NetDeviceGroupsApi
{
    private const NAME_LIMIT = 80;

    /**
     * Bütün gruplar, ada göre: {groups:[{id, name, members:[varlık id…], devices:[cihaz kaydı id…], smart, online, sensors}]}.
     * devices: üyelerin Ankamon cihaz kayıtları (MAC'i — kablolu ya da kablosuz — eşleşen devices satırı) = yönetilebilir
     * varlıklar; smart: Varlıklar'da türü "Akıllı tahta" olan üye sayısı; sensors: sensör verisi gelmiş cihaz kaydı sayısı.
     * Sol menüde grubun altındaki düğümlerin görünürlüğü bunlara bağlı (kullanıcı isteği 2026-11-23: Ligler ve Oturumlar
     * ≥1 yönetilebilir, Ahenk ≥1 akıllı tahta, Sensörler ≥1 veri gelen cihaz) — bkz. ui.Shell __syncAssetGroups.
     */
    public function deviceGroups(Request $request, array $user): array
    {
        $rows = Db::all(
            "SELECT g.id, g.name, g.parent_id, to_json(g.auto_vendors) AS auto_vendors, g.auto_type, g.auto_type_rule,
                    COALESCE(array_agg(DISTINCT m.device_id) FILTER (WHERE m.device_id IS NOT NULL), '{}') AS members,
                    COALESCE(array_agg(DISTINCT b.id) FILTER (WHERE b.id IS NOT NULL AND NOT b.asset_only), '{}') AS devices,
                    count(DISTINCT d.id) FILTER (WHERE COALESCE(NULLIF(d.device_type, ''), d.type_auto) = 'Akıllı tahta') AS smart,
                    count(DISTINCT d.id) FILTER (WHERE d.online) AS online,
                    -- Şu an yönetilebilen cihaz kayıtları: Varlıklar'ın «Yönetilebilir» sütunuyla aynı ölçüt (DevicesApi manageable —
                    -- son 3 dakikada başarılı SSH root girişi). Sol menüdeki grup ipucu bunu sayar (kullanıcı isteği 2026-12-15).
                    COALESCE(array_agg(DISTINCT b.id) FILTER (WHERE b.ssh_ok AND b.session_checked_at > now() - interval '3 minutes'),
                             '{}') AS manageable
             FROM net_device_groups g
             LEFT JOIN net_device_group_members m ON m.group_id = g.id
             LEFT JOIN net_devices d ON d.id = m.device_id
             LEFT JOIN devices b ON d.mac IS NOT NULL AND d.mac IN (b.mac, b.wifi_mac)
             GROUP BY g.id ORDER BY lower(g.name)"
        );
        $ids = static fn($v) => array_map('intval', array_filter(explode(',', trim((string) $v, '{}')), 'strlen'));
        $sensors = \Ankamon\Core\DeviceSensors::lastSeenAll();
        $privileged = \Ankamon\Core\PrivilegedMode::active($user);
        return ['groups' => array_map(function (array $r) use ($ids, $sensors, $privileged) {
            $devices = $ids($r['devices']);
            $manageable = $ids($r['manageable']);
            if (!$privileged && $manageable) {
                // Ayrıcalıklı kipin gizlediği cihaz bu kullanıcı için yönetilemez (Varlıklar'da da «Hayır» görünür).
                $manageable = array_values(array_diff($manageable, \Ankamon\Core\PrivilegedMode::hiddenDeviceIds($manageable)));
            }
            return [
                'id' => (int) $r['id'],
                'name' => $r['name'],
                // Alt grupsa üst grubun id'si (göç 095; yalnız bir düzey), kök grupta null.
                'parent_id' => $r['parent_id'] !== null ? (int) $r['parent_id'] : null,
                'members' => $ids($r['members']),
                'devices' => $devices,
                'smart' => (int) $r['smart'],
                // Çevrim içi üye sayısı (kullanıcı isteği 2026-12-10: sol menüde «Grup (çevrim içi/toplam)»): Varlıklar'ın Durum
                // sütunuyla aynı ölçü — net_devices.online (ağ taraması); cihaz kaydı ya da yönetim bağlantısı aranmaz.
                'online' => (int) $r['online'],
                'manageable' => count($manageable),
                'sensors' => count(array_filter($devices, static fn(int $id) => !empty($sensors[$id]))),
                // Otomatik üyelik (göç 092): markaya göre açıksa Marka (MAC) değerleri, kapalıysa null.
                'auto_vendors' => $r['auto_vendors'] !== null ? json_decode((string) $r['auto_vendors'], true) : null,
                // Türe göre otomatik üyelik açık mı (türü auto_type olan varlıklar eklenir; marka da açıksa ikisi birlikte aranır).
                'auto_type_rule' => (bool) $r['auto_type_rule'],
                // Otomatik üyelikte grubun türü (göç 089/092): türe göre kuralda aranan tür; yalnız markaya göre kuralda türü elle
                // bundan başka seçilmiş varlık eklenmez. null = tür denetimi yok.
                'auto_type' => $r['auto_type'],
                // Kullanıcı bu grubu değiştirebilir mi (üye ekle/çıkar, ad, alt grup kurma — kullanıcı isteği 2026-12-11): kısıtsızda
                // hep true; kısıtlıda grupta Değiştirme yetkisi. Yetki atomu (network.manage) arayüzde ayrıca aranır.
                'can_modify' => AssetGroupScope::allowsGroup((int) $r['id'], AssetGroupScope::MODIFY),
            ];
        }, $rows),
            // Otomatik üyeliği yalnız kısıtsız kullanıcı açabilir (bkz. autoRules) — arayüz seçeneği buna göre gösterir.
            'can_auto_rules' => !AssetGroupScope::restricted($user),
            // Silinen grubun yetkilerini aynı adlı yeni gruba geri vermeyi yalnız yönetici yapar (kullanıcı yetkilerini o düzenler).
            'can_restore_grants' => !empty($user['is_admin'])];
    }

    /**
     * Gövde: {name, ids:[…], auto?:{vendors:[…]|null, type_rule:bool}, lost_grants?:'restore'|'forget'} — ids Tüm Varlıklar'da
     * işaretli varlıklar (boş dizi: üyesiz grup). auto: otomatik üyelik kuralları (bkz. autoRules; göç 092) — üyeler yazıldıktan SONRA uygulanır, grubun
     * türü işaretlilerin yarıdan çoğunun türüdür. lost_grants: bu adla silinmiş grubun yetkileri (bkz. lostGrants). Arayüz grubu
     * aşama aşama kurar (ilerleme çubuğu): önce yalnız ad + üyeler, sonra PATCH ile kurallar ve yetkiler.
     * parent_id (isteğe bağlı): grup o KÖK grubun alt grubu olur (göç 095; yalnız bir düzey — tetikleyici de denetler). Ad, üst
     * grubun içinde tekil olmalı.
     */
    public function createDeviceGroup(Request $request, array $user): array
    {
        $name = self::groupName($request->input('name'));
        // Boş liste geçerli: «Yeni grup oluştur…» üyesiz grup da kurar (kullanıcı isteği 2026-12-28). Alan yoksa yine reddedilir.
        $ids = self::deviceIds($request->input('ids'), true);
        $parentId = self::parentId($request->input('parent_id'));
        $rules = self::autoRules($request, $user);
        $lost = self::lostGrantsChoice($request, $user);
        $by = (string) ($user['username'] ?? '');
        // Kısıtlı kullanıcı (kullanıcı isteği 2026-12-11): yalnız Değiştirme yetkisi olduğu grubun altında alt grup (AssetGroupScope::
        // guard da denetler) ve yalnız Değiştirme yetkisi olduğu varlıklarla — alt grupta kendisine Değiştirme verilir, kapsamı genişlemez.
        $scoped = AssetGroupScope::restricted($user);
        if ($scoped) {
            if (!$parentId || !AssetGroupScope::allowsGroup($parentId, AssetGroupScope::MODIFY)) {
                throw ApiError::forbidden('Varlık erişiminiz gruplarla sınırlı: yalnız "Değiştirme" yetkiniz olan bir grubun altında '
                    . 'alt grup kurabilirsiniz.');
            }
            foreach ($ids as $deviceId) {
                if (!AssetGroupScope::allowsNetDevice($deviceId, AssetGroupScope::MODIFY)) {
                    throw ApiError::forbidden('Seçilen varlıklardan en az birinde "Değiştirme" yetkiniz yok: alt gruba yalnız '
                        . 'Değiştirme yetkiniz olan varlıklar eklenebilir.');
                }
            }
        }
        $userId = (int) ($user['id'] ?? 0);
        [$id, $added, $restored] = Db::transaction(function () use ($name, $ids, $parentId, $by, $rules, $lost, $scoped, $userId) {
            self::assertFreeName($name, 0, $parentId);
            if ($scoped) {
                // RLS yeni grup satırını kısıtlı role yazdırmaz ve kuran yetkisiz grubu göremezdi: göç 103 işlevi grubu yazar, kurana alt
                // grupta Değiştirme verir. NULL: bu adla alt grup var (kullanıcının göremediği bir kardeş dahil).
                $id = Db::value('SELECT ankamon_scoped_subgroup_create(?, ?, ?, ?)', [$parentId, $name, $userId, $by]);
                if ($id === null) {
                    throw ApiError::badRequest("Bu grubun altında \"$name\" adlı bir alt grup zaten var.");
                }
                $id = (int) $id;
            } else {
                $id = (int) Db::value('INSERT INTO net_device_groups (name, created_by, parent_id) VALUES (?, ?, ?) RETURNING id',
                    [$name, $by, $parentId ?: null]);
            }
            self::addMembers($id, $ids);
            $added = $rules !== null ? self::applyAutoRules($id, $rules) : 0;
            $restored = $lost !== null ? self::settleLostGrants($id, $lost, $by) : 0;
            return [$id, $added, $restored];
        });
        Audit::log($user, $request, 'network.group.create', "$id $name (" . count($ids) . ' varlık)' .
            ($parentId ? " alt grup, üst grup $parentId" : '') .
            ($rules !== null ? ' otomatik üyelik: ' . self::rulesText($rules) : '') .
            ($lost === 'restore' ? " önceki yetkiler geri verildi: $restored kullanıcı" : ''));
        return ['ok' => true, 'id' => $id, 'auto_added' => $added, 'grants_restored' => $restored];
    }

    /**
     * GET ?name=<grup adı> — bu adla (büyük/küçük harf ayrımsız) silinmiş grupta yetkisi olan, hâlâ var olan kullanıcılar ve
     * düzeyleri (göç 093 arşivi): {users:[{id, username, full_name, level, is_active, deleted_at}]}. Aynı adlı grup şu an varsa
     * boş liste. Yalnız yönetici (rota 'admin'): kullanıcı yetkilerini yönetici düzenler (kullanıcı isteği 2026-12-09).
     * &parent_id=<kök grup>: kurulacak alt grubun arşiv adı «Üst / Alt» (göç 095).
     */
    public function lostGrants(Request $request, array $user): array
    {
        $plain = self::groupName($request->query('name', ''));
        $parentId = self::parentId($request->query('parent_id'));
        if (Db::value('SELECT 1 FROM net_device_groups WHERE lower(name) = lower(?) AND COALESCE(parent_id, 0) = ?',
                [$plain, $parentId]) !== null) {
            return ['users' => []];
        }
        $name = $parentId ? Db::value('SELECT name FROM net_device_groups WHERE id = ?', [$parentId]) . ' / ' . $plain : $plain;
        $rows = Db::all(
            'SELECT u.id, u.username, u.full_name, a.level, u.is_active, extract(epoch FROM a.deleted_at)::bigint AS deleted_at
               FROM asset_group_grant_archive a JOIN users u ON u.id = a.user_id
              WHERE lower(a.group_name) = lower(?) AND NOT u.is_admin
              ORDER BY u.username',
            [$name]
        );
        return ['users' => array_map(static fn(array $r) => [
            'id' => (int) $r['id'],
            'username' => $r['username'],
            'full_name' => $r['full_name'],
            'level' => (int) $r['level'],
            'is_active' => (bool) $r['is_active'],
            'deleted_at' => (int) $r['deleted_at'],
        ], $rows)];
    }

    /**
     * Gövde: {name?, add?:[…], remove?:[…], auto?:{vendors, type_rule}|null, lost_grants?:'restore'|'forget'} — yeniden
     * adlandırma, üye ekleme/çıkarma, otomatik üyelik kurallarını açma/değiştirme/kapatma (null), bu adla silinmiş grubun
     * yetkilerini geri verme/unutma. Kullanıcının çıkardığı varlığın MAC'i dışlanır: otomatik üyelik onu bu gruba hiçbir kuralla
     * bir daha eklemez; elle yeniden eklenirse dışlama kalkar (kullanıcı isteği 2026-12-07, 2026-12-09).
     * Yanıt: {ok, auto_added: kuralların o an eklediği varlık sayısı, grants_restored: yetkisi geri verilen kullanıcı sayısı}.
     */
    public function updateDeviceGroup(Request $request, array $user): array
    {
        $id = $request->arg('id');
        $parentId = (int) (Db::value('SELECT COALESCE(parent_id, 0) FROM net_device_groups WHERE id = ?', [$id]) ?? throw ApiError::notFound());
        $name = $request->has('name') ? self::groupName($request->input('name')) : null;
        $add = $request->has('add') ? self::deviceIds($request->input('add'), true) : [];
        $remove = $request->has('remove') ? self::deviceIds($request->input('remove'), true) : [];
        $setRules = $request->has('auto') || $request->has('auto_vendor');
        $rules = $setRules ? self::autoRules($request, $user) : null;
        $lost = self::lostGrantsChoice($request, $user);
        $by = (string) ($user['username'] ?? '');
        [$added, $restored] = Db::transaction(function () use ($id, $parentId, $name, $add, $remove, $setRules, $rules, $lost, $by) {
            if ($name !== null) {
                self::assertFreeName($name, $id, $parentId);
                Db::exec('UPDATE net_device_groups SET name = ? WHERE id = ?', [$name, $id]);
            }
            if ($add) {
                Db::exec('DELETE FROM net_device_group_exclusions x USING net_devices d
                           WHERE x.group_id = ? AND d.id = ANY(?::int[]) AND x.mac = d.mac',
                    [$id, '{' . implode(',', $add) . '}']);
            }
            self::addMembers($id, $add);
            if ($remove) {
                Db::exec('INSERT INTO net_device_group_exclusions (group_id, mac, excluded_by)
                          SELECT m.group_id, d.mac, ? FROM net_device_group_members m JOIN net_devices d ON d.id = m.device_id
                           WHERE m.group_id = ? AND m.device_id = ANY(?::int[]) AND d.mac IS NOT NULL
                          ON CONFLICT (group_id, mac) DO UPDATE SET excluded_at = now(), excluded_by = EXCLUDED.excluded_by',
                    [$by, $id, '{' . implode(',', $remove) . '}']);
                Db::exec('DELETE FROM net_device_group_members WHERE group_id = ? AND device_id = ANY(?::int[])',
                    [$id, '{' . implode(',', $remove) . '}']);
            }
            $added = 0;
            if ($setRules) {
                if ($rules !== null) {
                    $added = self::applyAutoRules($id, $rules);
                } else {
                    Db::exec('UPDATE net_device_groups SET auto_vendors = NULL, auto_type_rule = false WHERE id = ?', [$id]);
                }
            }
            $restored = $lost !== null ? self::settleLostGrants($id, $lost, $by) : 0;
            return [$added, $restored];
        });
        Audit::log($user, $request, 'network.group.update', "$id" . ($name !== null ? " ad=$name" : '') .
            ($add ? ' +' . implode(',', $add) : '') . ($remove ? ' -' . implode(',', $remove) : '') .
            ($setRules ? ' otomatik üyelik: ' . ($rules !== null ? self::rulesText($rules) : 'kapalı') : '') .
            ($lost === 'restore' ? " önceki yetkiler geri verildi: $restored kullanıcı" : ($lost === 'forget' ? ' önceki yetkiler unutuldu' : '')));
        return ['ok' => true, 'auto_added' => $added, 'grants_restored' => $restored];
    }

    /**
     * Otomatik üyelik kuralları (kullanıcı isteği 2026-12-09; göç 092): gövdede auto = {vendors:[Marka (MAC)…]|null,
     * type_rule:bool} ya da null (kapalı); eski istemcinin auto_vendor'ı (tek marka) «yalnız markaya göre» sayılır.
     * Markaya göre: listelenen markalardan her varlık; türe göre: türü grubun türü olan her varlık; ikisi birlikte: ikisine de uyan.
     * Açmak kapsamı genişletir (eklenen varlıkları gruba yetkili kısıtlı kullanıcılar görür): kısıtlı kullanıcı açamaz.
     * @return array{vendors: list<string>|null, type_rule: bool}|null
     */
    private static function autoRules(Request $request, array $user): ?array
    {
        if ($request->has('auto')) {
            $auto = $request->input('auto');
            if ($auto === null || $auto === false) {
                return null;
            }
            if (!is_array($auto)) {
                throw ApiError::badRequest('Geçersiz otomatik üyelik kuralı.');
            }
            $vendors = $auto['vendors'] ?? null;
            $typeRule = !empty($auto['type_rule']);
        } else {
            $legacy = $request->input('auto_vendor');
            $vendors = is_string($legacy) && trim($legacy) !== '' ? [$legacy] : null;
            $typeRule = false;
        }
        if ($vendors !== null) {
            if (!is_array($vendors) || count($vendors) > 50) {
                throw ApiError::badRequest('Geçersiz marka listesi.');
            }
            $clean = [];
            foreach ($vendors as $v) {
                $v = is_string($v) ? trim($v) : '';
                if ($v === '' || mb_strlen($v) > 200) {
                    throw ApiError::badRequest('Geçersiz marka.');
                }
                $clean[$v] = true;
            }
            $vendors = $clean ? array_map('strval', array_keys($clean)) : null;
        }
        if ($vendors === null && !$typeRule) {
            return null;
        }
        if (AssetGroupScope::restricted($user)) {
            throw ApiError::forbidden('Otomatik üyeliği yalnız bütün varlıkları görebilen kullanıcı açabilir '
                . '(otomatik eklenen varlıklar yetki kapsamınızın dışında kalabilir).');
        }
        return ['vendors' => $vendors, 'type_rule' => $typeRule];
    }

    /**
     * Kuralları gruba yazar; tetikleyiciler (göç 092) grubun türünü üyelerden hesaplar, artık uymayan otomatik üyeleri çıkarır ve
     * uyan varlıkları ekler. Önce denetim: her marka grubun en az bir üyesinin markası olmalı; birden çok marka ya da türe göre
     * kural için üyelerin yarıdan çoğu aynı türde olmalı (yoksa «hangi tür?» belirsiz, kural çok geniş olur).
     * @param array{vendors: list<string>|null, type_rule: bool} $rules
     * @return int kuralların o an eklediği üye sayısı (çıkanlar düşülmüş)
     */
    private static function applyAutoRules(int $groupId, array $rules): int
    {
        $memberVendors = array_column(Db::all('SELECT DISTINCT d.vendor FROM net_device_group_members m
                                                 JOIN net_devices d ON d.id = m.device_id WHERE m.group_id = ?', [$groupId]), 'vendor');
        $type = Db::value('SELECT ankamon_group_majority_type(?)', [$groupId]);
        foreach ($rules['vendors'] ?? [] as $v) {
            if (!in_array($v, $memberVendors, true)) {
                throw ApiError::badRequest("Otomatik üyelik: «{$v}» markası grubun üyelerinde yok; yalnız üyelerin markaları seçilebilir.");
            }
        }
        if (($rules['type_rule'] || count($rules['vendors'] ?? []) > 1) && ($type === null || $type === '')) {
            throw ApiError::badRequest(($rules['type_rule'] ? 'Türe göre' : 'Birden çok markayla')
                . ' otomatik üyelik için grubun üyelerinin yarıdan çoğu aynı türde olmalı (Varlıklar ▸ Tür).');
        }
        $before = (int) Db::value('SELECT count(*) FROM net_device_group_members WHERE group_id = ?', [$groupId]);
        Db::exec('UPDATE net_device_groups SET auto_vendors = ?::text[], auto_type_rule = ?::boolean WHERE id = ?', [
            $rules['vendors'] !== null ? Db::textArray($rules['vendors']) : null,
            $rules['type_rule'] ? 'true' : 'false',
            $groupId,
        ]);
        return (int) Db::value('SELECT count(*) FROM net_device_group_members WHERE group_id = ?', [$groupId]) - $before;
    }

    /** Denetim kaydı için kuralların kısa metni. @param array{vendors: list<string>|null, type_rule: bool} $rules */
    private static function rulesText(array $rules): string
    {
        $parts = [];
        if ($rules['vendors'] !== null) {
            $parts[] = 'marka=' . implode('|', $rules['vendors']);
        }
        if ($rules['type_rule']) {
            $parts[] = 'tür';
        }
        return implode(' + ', $parts);
    }

    /** lost_grants girdisi: 'restore' | 'forget' | yok (null). Yalnız yönetici. */
    private static function lostGrantsChoice(Request $request, array $user): ?string
    {
        if (!$request->has('lost_grants')) {
            return null;
        }
        $choice = $request->input('lost_grants');
        if (!in_array($choice, ['restore', 'forget'], true)) {
            throw ApiError::badRequest('lost_grants "restore" ya da "forget" olmalı.');
        }
        if (empty($user['is_admin'])) {
            throw ApiError::forbidden('Silinen grubun kullanıcı yetkilerini yalnız yönetici geri verebilir.');
        }
        return $choice;
    }

    /**
     * Bu grubun adıyla silinmiş grubun yetkileri (göç 093 arşivi): 'restore' → aynı düzeylerle bu gruba yazılır (kullanıcının
     * bu grupta zaten yetkisi varsa dokunulmaz), 'forget' → yazılmaz. İki durumda da arşiv kaydı silinir (bir daha sorulmaz).
     * Yöneticiler atlanır (yetki kapsamı onlara uygulanmaz). @return int yetkisi geri verilen kullanıcı sayısı
     */
    private static function settleLostGrants(int $groupId, string $choice, string $by): int
    {
        // Arşiv adı alt grupta «Üst / Alt» (göç 095 ankamon_group_grants_archive).
        $name = (string) Db::value("SELECT CASE WHEN g.parent_id IS NULL THEN g.name ELSE p.name || ' / ' || g.name END
                                      FROM net_device_groups g LEFT JOIN net_device_groups p ON p.id = g.parent_id WHERE g.id = ?",
            [$groupId]);
        $restored = 0;
        if ($choice === 'restore') {
            $restored = count(Db::all(
                'INSERT INTO user_asset_group_grants (user_id, group_id, level, granted_by)
                 SELECT a.user_id, ?, a.level, ? FROM asset_group_grant_archive a JOIN users u ON u.id = a.user_id
                  WHERE lower(a.group_name) = lower(?) AND NOT u.is_admin
                 ON CONFLICT (user_id, group_id) DO NOTHING
                 RETURNING user_id',
                [$groupId, $by, $name]
            ));
        }
        Db::exec('DELETE FROM asset_group_grant_archive WHERE lower(group_name) = lower(?)', [$name]);
        return $restored;
    }

    /**
     * Grubu siler; varlıklar Tüm Varlıklar'da kalır. Gruba verilmiş kullanıcı yetkileri düşer; tetikleyici (göç 093) onları grubun
     * adıyla arşivler — aynı adla grup yeniden kurulurken yönetici geri vermeyi seçebilir. Silen kullanıcı ankamon.actor'a yazılır.
     */
    public function deleteDeviceGroup(Request $request, array $user): array
    {
        $id = $request->arg('id');
        $name = Db::transaction(static function () use ($id, $user) {
            Db::value("SELECT set_config('ankamon.actor', ?, true)", [(string) ($user['username'] ?? '')]);
            return Db::value('DELETE FROM net_device_groups WHERE id = ? RETURNING name', [$id]) ?? throw ApiError::notFound();
        });
        Audit::log($user, $request, 'network.group.delete', "$id $name");
        return ['ok' => true];
    }

    private static function groupName(mixed $value): string
    {
        $name = trim(preg_replace('/\s+/u', ' ', (string) $value) ?? '');
        if ($name === '') {
            throw ApiError::badRequest('Grup adı boş olamaz.');
        }
        if (mb_strlen($name) > self::NAME_LIMIT) {
            throw ApiError::badRequest('Grup adı en çok ' . self::NAME_LIMIT . ' karakter olabilir.');
        }
        return $name;
    }

    /** Ad tekilliği üst gruba göre (göç 095): kök gruplar kendi aralarında, alt gruplar aynı üst grubun içinde. */
    private static function assertFreeName(string $name, int $exceptId, int $parentId = 0): void
    {
        if (Db::value('SELECT 1 FROM net_device_groups WHERE lower(name) = lower(?) AND COALESCE(parent_id, 0) = ? AND id <> ?',
                [$name, $parentId, $exceptId]) !== null) {
            throw ApiError::badRequest($parentId ? "Bu grubun altında \"$name\" adlı bir alt grup zaten var."
                : "\"$name\" adlı bir grup zaten var.");
        }
    }

    /**
     * Üst grup girdisi (göç 095): yok/boş/0 → kök grup (0); aksi halde var olan bir KÖK grubun id'si olmalı — alt grubun altına
     * grup açılamaz (yalnız bir düzey). Tetikleyici ankamon_group_one_level aynı kuralı veritabanında da zorlar.
     */
    private static function parentId(mixed $value): int
    {
        if ($value === null || $value === '' || $value === 0 || $value === '0') {
            return 0;
        }
        if (!is_int($value) && !(is_string($value) && ctype_digit($value))) {
            throw ApiError::badRequest('Geçersiz üst grup kimliği.');
        }
        $parent = Db::value('SELECT COALESCE(parent_id, 0) FROM net_device_groups WHERE id = ?', [(int) $value]);
        if ($parent === null) {
            throw ApiError::badRequest('Üst grup bulunamadı.');
        }
        if ((int) $parent !== 0) {
            throw ApiError::badRequest('Yalnız bir alt düzey desteklenir: alt grubun altına grup açılamaz.');
        }
        return (int) $value;
    }

    /** @return list<int> */
    private static function deviceIds(mixed $value, bool $allowEmpty): array
    {
        if (!is_array($value) || count($value) > 5000 || (!$value && !$allowEmpty)) {
            throw ApiError::badRequest('Varlık seçilmedi.');
        }
        $ids = [];
        foreach ($value as $id) {
            if (!is_int($id) && !(is_string($id) && ctype_digit($id))) {
                throw ApiError::badRequest('Geçersiz varlık kimliği.');
            }
            $ids[] = (int) $id;
        }
        return array_values(array_unique($ids));
    }

    /**
     * Yalnız Tüm Varlıklar'da var olan varlıklar eklenir (silinmiş kimlik sessizce atlanır). Kullanıcının eklediği üyelik otomatik
     * değildir (auto = false; zaten otomatik eklenmiş varlık elle yeniden eklenince de): türü sonradan değişse de gruptan düşmez (göç 089).
     */
    private static function addMembers(int $groupId, array $ids): void
    {
        if ($ids) {
            Db::exec('INSERT INTO net_device_group_members (group_id, device_id)
                      SELECT ?, d.id FROM net_devices d WHERE d.id = ANY(?::int[])
                      ON CONFLICT (group_id, device_id) DO UPDATE SET auto = false WHERE net_device_group_members.auto',
                [$groupId, '{' . implode(',', $ids) . '}']);
        }
    }
}
