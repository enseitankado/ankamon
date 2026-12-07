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
 * gruplarından düşer (FK CASCADE). Yazma 'network.manage', okuma 'network' yetkisiyle.
 */
final class NetDeviceGroupsApi
{
    private const NAME_LIMIT = 80;

    /**
     * Bütün gruplar, ada göre: {groups:[{id, name, members:[varlık id…], devices:[cihaz kaydı id…], smart, sensors}]}.
     * devices: üyelerin Ankamon cihaz kayıtları (MAC'i — kablolu ya da kablosuz — eşleşen devices satırı) = yönetilebilir
     * varlıklar; smart: Varlıklar'da türü "Akıllı tahta" olan üye sayısı; sensors: sensör verisi gelmiş cihaz kaydı sayısı.
     * Sol menüde grubun altındaki düğümlerin görünürlüğü bunlara bağlı (kullanıcı isteği 2026-11-23: Ligler ve Oturumlar
     * ≥1 yönetilebilir, Ahenk ≥1 akıllı tahta, Sensörler ≥1 veri gelen cihaz) — bkz. ui.Shell __syncAssetGroups.
     */
    public function deviceGroups(Request $request, array $user): array
    {
        $rows = Db::all(
            "SELECT g.id, g.name, g.auto_vendor, g.auto_type,
                    COALESCE(array_agg(DISTINCT m.device_id) FILTER (WHERE m.device_id IS NOT NULL), '{}') AS members,
                    COALESCE(array_agg(DISTINCT b.id) FILTER (WHERE b.id IS NOT NULL), '{}') AS devices,
                    count(DISTINCT d.id) FILTER (WHERE COALESCE(NULLIF(d.device_type, ''), d.type_auto) = 'Akıllı tahta') AS smart
             FROM net_device_groups g
             LEFT JOIN net_device_group_members m ON m.group_id = g.id
             LEFT JOIN net_devices d ON d.id = m.device_id
             LEFT JOIN devices b ON d.mac IS NOT NULL AND d.mac IN (b.mac, b.wifi_mac)
             GROUP BY g.id ORDER BY lower(g.name)"
        );
        $ids = static fn($v) => array_map('intval', array_filter(explode(',', trim((string) $v, '{}')), 'strlen'));
        $sensors = \Ankamon\Core\DeviceSensors::lastSeenAll();
        return ['groups' => array_map(function (array $r) use ($ids, $sensors) {
            $devices = $ids($r['devices']);
            return [
                'id' => (int) $r['id'],
                'name' => $r['name'],
                'members' => $ids($r['members']),
                'devices' => $devices,
                'smart' => (int) $r['smart'],
                'sensors' => count(array_filter($devices, static fn(int $id) => !empty($sensors[$id]))),
                // Marka grubuna otomatik üyelik açıksa Marka (MAC) değeri (göç 085), kapalıysa null.
                'auto_vendor' => $r['auto_vendor'],
                // Otomatik üyelikte grubun türü (göç 089): türü elle bundan başka seçilmiş varlık otomatik eklenmez; null = tür denetimi yok.
                'auto_type' => $r['auto_type'],
            ];
        }, $rows),
            // Otomatik üyeliği yalnız kısıtsız kullanıcı açabilir (bkz. autoVendor) — arayüz seçeneği buna göre gösterir.
            'can_auto_vendor' => !AssetGroupScope::restricted($user)];
    }

    /**
     * Gövde: {name, ids:[…], auto_vendor?} — ids Tüm Varlıklar'da işaretli varlıklar. auto_vendor (kullanıcı isteği 2026-12-07):
     * işaretlilerin hepsi aynı Marka (MAC) üreticisindense o üreticinin adı — bu markanın bütün istemcileri gruba kendiliğinden
     * eklenir (göç 085 tetikleyicileri; var olanlar grup kurulurken eklenir). Grubun türü işaretlilerin yarıdan çoğunun türüdür;
     * Varlıklar'da türü elle başka bir şey seçilmiş varlık otomatik eklenmez — elle seçilen tür bütün otomatik kuralları ezer (göç 089).
     */
    public function createDeviceGroup(Request $request, array $user): array
    {
        $name = self::groupName($request->input('name'));
        $ids = self::deviceIds($request->input('ids'), false);
        $vendor = self::autoVendor($request->input('auto_vendor'), $user);
        $id = Db::transaction(function () use ($name, $ids, $user, $vendor) {
            self::assertFreeName($name, 0);
            if ($vendor !== null) {
                self::assertSingleVendor($vendor, 'SELECT DISTINCT vendor FROM net_devices WHERE id = ANY(?::int[])',
                    ['{' . implode(',', $ids) . '}']);
            }
            $id = (int) Db::value('INSERT INTO net_device_groups (name, created_by) VALUES (?, ?) RETURNING id',
                [$name, (string) ($user['username'] ?? '')]);
            self::addMembers($id, $ids);
            if ($vendor !== null) {
                // Üyelerden SONRA: dolduran tetikleyici markanın öteki varlıklarını ekler.
                Db::exec('UPDATE net_device_groups SET auto_vendor = ? WHERE id = ?', [$vendor, $id]);
            }
            return $id;
        });
        Audit::log($user, $request, 'network.group.create', "$id $name (" . count($ids) . ' varlık)' .
            ($vendor !== null ? " otomatik üyelik: $vendor" : ''));
        return ['ok' => true, 'id' => $id];
    }

    /**
     * Gövde: {name?, add?:[…], remove?:[…], auto_vendor?} — yeniden adlandırma, üye ekleme/çıkarma, marka grubuna otomatik
     * üyeliği açma (Marka (MAC) adı) / kapatma (null). Kullanıcının çıkardığı varlığın MAC'i dışlanır: otomatik üyelik onu bu
     * gruba bir daha eklemez; elle yeniden eklenirse dışlama kalkar (kullanıcı isteği 2026-12-07).
     */
    public function updateDeviceGroup(Request $request, array $user): array
    {
        $id = $request->arg('id');
        Db::value('SELECT 1 FROM net_device_groups WHERE id = ?', [$id]) ?? throw ApiError::notFound();
        $name = $request->has('name') ? self::groupName($request->input('name')) : null;
        $add = $request->has('add') ? self::deviceIds($request->input('add'), true) : [];
        $remove = $request->has('remove') ? self::deviceIds($request->input('remove'), true) : [];
        $setVendor = $request->has('auto_vendor');
        $vendor = $setVendor ? self::autoVendor($request->input('auto_vendor'), $user) : null;
        $by = (string) ($user['username'] ?? '');
        Db::transaction(function () use ($id, $name, $add, $remove, $setVendor, $vendor, $by) {
            if ($name !== null) {
                self::assertFreeName($name, $id);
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
            if ($setVendor) {
                if ($vendor !== null) {
                    self::assertSingleVendor($vendor, 'SELECT DISTINCT d.vendor FROM net_device_group_members m
                                                       JOIN net_devices d ON d.id = m.device_id WHERE m.group_id = ?', [$id]);
                }
                Db::exec('UPDATE net_device_groups SET auto_vendor = ? WHERE id = ?', [$vendor, $id]);
            }
        });
        Audit::log($user, $request, 'network.group.update', "$id" . ($name !== null ? " ad=$name" : '') .
            ($add ? ' +' . implode(',', $add) : '') . ($remove ? ' -' . implode(',', $remove) : '') .
            ($setVendor ? ' otomatik üyelik: ' . ($vendor ?? 'kapalı') : ''));
        return ['ok' => true];
    }

    /**
     * auto_vendor girdisi: boş/null = kapalı. Açmak kapsamı genişletir (markanın bütün varlıkları gruba girer, gruba yetkili
     * kısıtlı kullanıcılar onları görür): kısıtlı kullanıcı açamaz.
     */
    private static function autoVendor(mixed $value, array $user): ?string
    {
        $vendor = is_string($value) ? trim($value) : '';
        if ($vendor === '') {
            return null;
        }
        if (AssetGroupScope::restricted($user)) {
            throw ApiError::forbidden('Marka grubuna otomatik üyeliği yalnız bütün varlıkları görebilen kullanıcı açabilir '
                . '(otomatik eklenen varlıklar yetki kapsamınızın dışında kalabilir).');
        }
        if (mb_strlen($vendor) > 200) {
            throw ApiError::badRequest('Geçersiz marka.');
        }
        return $vendor;
    }

    /** Grubun (ya da kurulacak grubun) bütün üyeleri bu Marka (MAC) üreticisinden olmalı. @param list<mixed> $args */
    private static function assertSingleVendor(string $vendor, string $sql, array $args): void
    {
        $vendors = array_column(Db::all($sql, $args), 'vendor');
        if (count($vendors) !== 1 || $vendors[0] !== $vendor) {
            throw ApiError::badRequest('Otomatik üyelik yalnız bütün üyeleri aynı markadan (Marka (MAC): ' . $vendor
                . ') olan grupta açılabilir.');
        }
    }

    /** Grubu siler; varlıklar Tüm Varlıklar'da kalır. */
    public function deleteDeviceGroup(Request $request, array $user): array
    {
        $id = $request->arg('id');
        $name = Db::value('DELETE FROM net_device_groups WHERE id = ? RETURNING name', [$id]) ?? throw ApiError::notFound();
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

    private static function assertFreeName(string $name, int $exceptId): void
    {
        if (Db::value('SELECT 1 FROM net_device_groups WHERE lower(name) = lower(?) AND id <> ?', [$name, $exceptId]) !== null) {
            throw ApiError::badRequest("\"$name\" adlı bir grup zaten var.");
        }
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
