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
    public function deviceGroups(): array
    {
        $rows = Db::all(
            "SELECT g.id, g.name, g.parent_id, to_json(g.auto_device_types) AS auto_types,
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
                'parent_id' => $r['parent_id'] !== null ? (int) $r['parent_id'] : null,
                'auto_types' => array_values(array_filter((array) json_decode((string) $r['auto_types'], true), 'is_string')),
                'members' => $ids($r['members']),
                'devices' => $devices,
                'smart' => (int) $r['smart'],
                'sensors' => count(array_filter($devices, static fn(int $id) => !empty($sensors[$id]))),
            ];
        }, $rows)];
    }

    /**
     * Gövde: {name, ids:[…], auto_types?:[tür…], parent_id?:int} — ids Tüm Varlıklar'da işaretli varlıklar.
     * auto_types verilirse (o tür(ler)in tüm varlıkları seçime dahil olduğunda frontend sorar), o tür(ler)den sonradan
     * eklenen varlıklar gruba otomatik eklenir (göç 078 tetikleyici); kurulumda o türdeki mevcut varlıklar da doldurulur.
     * parent_id verilirse grup, o kök grubun 1 alt düzey alt grubu olur (göç 079; yalnız tek düzey — DB tetikleyici denetler).
     */
    public function createDeviceGroup(Request $request, array $user): array
    {
        $name = self::groupName($request->input('name'));
        $ids = self::deviceIds($request->input('ids'), false);
        $autoTypes = self::autoTypes($request->input('auto_types'));
        $parentId = self::parentId($request->input('parent_id'), 0);
        $id = Db::transaction(function () use ($name, $ids, $autoTypes, $parentId, $user) {
            self::assertFreeName($name, 0, $parentId);
            $id = (int) Db::value(
                "INSERT INTO net_device_groups (name, created_by, auto_device_types, parent_id)
                 VALUES (?, ?, COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(?::jsonb) x), '{}'), ?)
                 RETURNING id",
                [$name, (string) ($user['username'] ?? ''), json_encode($autoTypes), $parentId]);
            self::addMembers($id, $ids);
            self::addMembersByAutoTypes($id);
            return $id;
        });
        Audit::log($user, $request, 'network.group.create', "$id $name (" . count($ids) . ' varlık' .
            ($parentId ? ", alt grup (üst $parentId)" : '') . ($autoTypes ? ', otomatik: ' . implode(', ', $autoTypes) : '') . ')');
        return ['ok' => true, 'id' => $id];
    }

    /** Gövde: {name?, add?:[…], remove?:[…], auto_types?:[tür…], parent_id?:int|null} — ad, üye, otomatik tür, üst grup. */
    public function updateDeviceGroup(Request $request, array $user): array
    {
        $id = $request->arg('id');
        $curParent = Db::value('SELECT COALESCE(parent_id, 0) FROM net_device_groups WHERE id = ?', [$id]);
        if ($curParent === null) {
            throw ApiError::notFound();
        }
        $name = $request->has('name') ? self::groupName($request->input('name')) : null;
        $add = $request->has('add') ? self::deviceIds($request->input('add'), true) : [];
        $remove = $request->has('remove') ? self::deviceIds($request->input('remove'), true) : [];
        $autoTypes = $request->has('auto_types') ? self::autoTypes($request->input('auto_types')) : null;
        $parentId = $request->has('parent_id') ? self::parentId($request->input('parent_id'), $id) : false;
        // Ad tekilliği, grubun (değişecekse yeni) üst grubuna göre denetlenir.
        $scopeParent = $parentId !== false ? $parentId : (int) $curParent;
        Db::transaction(function () use ($id, $name, $add, $remove, $autoTypes, $parentId, $scopeParent) {
            if ($parentId !== false) {
                Db::exec('UPDATE net_device_groups SET parent_id = ? WHERE id = ?', [$parentId ?: null, $id]);
            }
            if ($name !== null) {
                self::assertFreeName($name, $id, $scopeParent);
                Db::exec('UPDATE net_device_groups SET name = ? WHERE id = ?', [$name, $id]);
            }
            if ($autoTypes !== null) {
                Db::exec(
                    "UPDATE net_device_groups
                     SET auto_device_types = COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(?::jsonb) x), '{}')
                     WHERE id = ?",
                    [json_encode($autoTypes), $id]);
                self::addMembersByAutoTypes($id);  // yeni ayarlanan tür(ler)deki mevcut varlıkları da doldur
            }
            self::addMembers($id, $add);
            if ($remove) {
                Db::exec('DELETE FROM net_device_group_members WHERE group_id = ? AND device_id = ANY(?::int[])',
                    [$id, '{' . implode(',', $remove) . '}']);
            }
        });
        Audit::log($user, $request, 'network.group.update', "$id" . ($name !== null ? " ad=$name" : '') .
            ($add ? ' +' . implode(',', $add) : '') . ($remove ? ' -' . implode(',', $remove) : '') .
            ($autoTypes !== null ? ' otomatik=[' . implode(',', $autoTypes) . ']' : '') .
            ($parentId !== false ? ' üst=' . ($parentId ?: 'yok') : ''));
        return ['ok' => true];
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

    /**
     * Üst gruba göre varlık çözümü (göç 079): değer yoksa/0/null → kök grup (0 döner); aksi halde var olan ve KÖK bir
     * grubun id'si olmalı (1 düzey). $selfId grubun kendisi (kendine üst olamaz; güncellemede verilir, oluşturmada 0).
     */
    private static function parentId(mixed $value, int $selfId): int
    {
        if ($value === null || $value === '' || $value === 0 || $value === '0') {
            return 0;
        }
        if (!is_int($value) && !(is_string($value) && ctype_digit($value))) {
            throw ApiError::badRequest('Geçersiz üst grup kimliği.');
        }
        $pid = (int) $value;
        if ($pid === $selfId) {
            throw ApiError::badRequest('Bir grup kendisinin alt grubu olamaz.');
        }
        $parent = Db::value('SELECT COALESCE(parent_id, -1) FROM net_device_groups WHERE id = ?', [$pid]);
        if ($parent === null) {
            throw ApiError::badRequest('Üst grup bulunamadı.');
        }
        if ((int) $parent !== -1) {
            throw ApiError::badRequest('Yalnız bir alt düzey desteklenir: seçilen üst grup zaten bir alt gruptur.');
        }
        return $pid;
    }

    private static function assertFreeName(string $name, int $exceptId, int $parentId = 0): void
    {
        if (Db::value('SELECT 1 FROM net_device_groups WHERE lower(name) = lower(?) AND COALESCE(parent_id, 0) = ? AND id <> ?',
                [$name, $parentId, $exceptId]) !== null) {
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

    /** Yalnız Tüm Varlıklar'da var olan varlıklar eklenir (silinmiş kimlik sessizce atlanır). */
    private static function addMembers(int $groupId, array $ids): void
    {
        if ($ids) {
            Db::exec('INSERT INTO net_device_group_members (group_id, device_id)
                      SELECT ?, d.id FROM net_devices d WHERE d.id = ANY(?::int[]) ON CONFLICT DO NOTHING',
                [$groupId, '{' . implode(',', $ids) . '}']);
        }
    }

    /** Otomatik tür(ler) listesi: boş olmayan metinler (serbest tür adları, Varlıklar'daki tür değerleriyle aynı). */
    private static function autoTypes(mixed $value): array
    {
        if ($value === null || $value === '') {
            return [];
        }
        if (!is_array($value) || count($value) > 50) {
            throw ApiError::badRequest('Geçersiz otomatik tür listesi.');
        }
        $types = [];
        foreach ($value as $t) {
            if (!is_string($t)) {
                throw ApiError::badRequest('Geçersiz tür.');
            }
            $t = trim(preg_replace('/\s+/u', ' ', $t) ?? '');
            if ($t !== '' && mb_strlen($t) <= self::NAME_LIMIT) {
                $types[$t] = true;  // büyük/küçük harf duyarsız tekilleştirme için ayrı tutulmaz; tür adları kanoniktir
            }
        }
        return array_keys($types);
    }

    /** Grubun auto_device_types'ındaki tür(ler)e şu an uyan tüm varlıkları gruba doldurur (tetikleyici yalnız yeni/değişende çalışır). */
    private static function addMembersByAutoTypes(int $groupId): void
    {
        Db::exec(
            "INSERT INTO net_device_group_members (group_id, device_id)
             SELECT g.id, d.id FROM net_device_groups g, net_devices d
             WHERE g.id = ?
               AND EXISTS (SELECT 1 FROM unnest(g.auto_device_types) x
                           WHERE lower(x) = lower(COALESCE(NULLIF(d.device_type, ''), d.type_auto)))
             ON CONFLICT DO NOTHING",
            [$groupId]);
    }
}
