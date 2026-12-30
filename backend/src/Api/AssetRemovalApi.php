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
use Ankamon\Core\AssetRemoval;
use Ankamon\Core\Auth;
use Ankamon\Core\Db;
use Ankamon\Core\Request;

/** Varlık silme ve ardından süren log/ölçüm temizliğinin ilerlemesi (kullanıcı isteği 2026-12-30; bkz. Core\AssetRemoval). */
final class AssetRemovalApi
{
    /** Silme yetkilerinden en az biri: ayrıntılı denetim satır başına AssetRemoval'da. */
    private const FEATURES = ['devices.manage', 'network.manage', 'devices.enroll'];

    /** Gövde: {device_ids?: [devices.id], asset_ids?: [net_devices.id]}. Kayıtlar hemen silinir; `batch` ile ilerleme izlenir. */
    public function remove(Request $request, array $user): array
    {
        array_filter(self::FEATURES, static fn(string $f): bool => Auth::can($user, $f)) ?: throw ApiError::forbidden('Varlık silme yetkiniz yok.');
        $devices = self::ids($request->input('device_ids'));
        $assets = self::ids($request->input('asset_ids'));
        if (!$devices && !$assets) {
            throw ApiError::badRequest('Silinecek varlık seçilmedi.');
        }
        return AssetRemoval::run($request, $user, $devices, $assets);
    }

    /** ?batch=<uuid>: temizliğin cihaz başına durumu. Yalnız işi başlatan ve yöneticiler görür. */
    public function progress(Request $request, array $user): array
    {
        array_filter(self::FEATURES, static fn(string $f): bool => Auth::can($user, $f)) ?: throw ApiError::forbidden('Varlık silme yetkiniz yok.');
        $batch = (string) $request->query('batch', '');
        if (preg_match('/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/', $batch) !== 1) {
            throw ApiError::badRequest('Geçersiz iş kimliği.');
        }
        $rows = Db::all(
            "SELECT former_id, name, state, step, steps_done, steps_total, logs_deleted, metrics_deleted, note, error
               FROM asset_purges WHERE batch = ?::uuid AND (created_by = ? OR ?::boolean) ORDER BY id",
            [$batch, $user['id'], $user['is_admin'] ? 'true' : 'false']
        );
        return [
            'items' => array_map(static fn(array $r): array => ['key' => 'd' . $r['former_id']] + $r, $rows),
            'open' => count(array_filter($rows, static fn(array $r): bool => in_array($r['state'], ['queued', 'running'], true))),
        ];
    }

    /** @return list<int> */
    private static function ids(mixed $value): array
    {
        return array_values(array_unique(array_filter(
            array_map(static fn(mixed $v): int => is_numeric($v) ? (int) $v : 0, is_array($value) ? $value : []), static fn(int $v): bool => $v > 0)));
    }
}
