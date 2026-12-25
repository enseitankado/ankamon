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
use Ankamon\Core\PrivilegedMode;
use Ankamon\Core\Request;
use Ankamon\Core\SessionGridCache;
use Ankamon\Core\SessionGridQuery;
use Ankamon\Core\Storage;

/**
 * Oturum hareketleri (Oturumlar ▸ Hareketler): worker'ın log, sensör ve Ankamon işlemlerinden ayıkladığı olaylar (bkz. worker
 * tasks/session_activity.py). Süzme yalnız bu tablodadır, loglara gidilmez. Cihaz, kullanıcı, oturum, tarih ve metin serbestçe
 * birleştirilir: bir cihazın bütün hareketleri, bir kullanıcının bir cihazdaki ya da bütün cihazlardaki hareketleri, tek oturum.
 */
final class SessionActivityApi
{
    /** Tür kodlarının görünen adları (ui.sessions.Movements.KINDS ile aynı). */
    private const KINDS = [
        'oturum' => 'Oturum', 'yetki' => 'Yetki', 'usb' => 'USB', 'ag' => 'Ağ', 'uygulama' => 'Uygulama', 'ssh' => 'Uzak giriş',
        'guc' => 'Güç', 'hesap' => 'Hesap', 'sistem' => 'Sistem', 'komut' => 'Komut', 'ankamon' => 'Ankamon', 'sensor' => 'Sensör',
    ];

    public function index(Request $request, ?array $user = null): array
    {
        $tz = SessionGridQuery::timeZone($request);
        // Gizli cihazların oturum etkinliği ayrıcalıklı olmayan kullanıcıdan gizlenir (bkz. Core\PrivilegedMode).
        $hidden = PrivilegedMode::excludeWhere($user, PrivilegedMode::pDeviceId('a.device_id'));
        // Hareketler sistem ve komut loglarından türetilir: asıl sekmeyi göremeyen kullanıcı ham metni buradan da okuyamaz (yetki
        // denetimi 2026-12-24). Koşul en içteki sorgudadır: süzme, arama ve sıralama da görünmeyen metni ele vermez.
        $where = array_values(array_filter([$hidden, Auth::can($user, 'logs.command') ? '' : "a.kind NOT IN ('komut', 'ankamon')"]));
        $detail = Auth::can($user, 'logs.system') ? 'a.detail' : "NULL::text AS detail";
        $grid = new SessionGridQuery("SELECT a.id, a.at, a.device_id, a.device_name, a.session_id, a.username, a.kind, a.summary, $detail
            FROM session_activity a" . ($where ? ' WHERE ' . implode(' AND ', $where) : ''), [], [
            'time' => ['text' => SessionGridQuery::dateText('g.at', $tz), 'time' => 'g.at', 'order' => ['g.at']],
            'device' => ['text' => 'g.device_name'],
            'user' => ['text' => 'g.username'],
            'kind' => ['text' => 'CASE g.kind ' . implode(' ', array_map(fn($k, $v) => "WHEN '$k' THEN '$v'",
                array_keys(self::KINDS), self::KINDS)) . ' ELSE g.kind END', 'codes' => ['g.kind', self::KINDS]],
            'summary' => ['text' => 'g.summary'],
            'detail' => ['text' => 'g.detail'],
        ], ['session_activity', 'hidden_devices']);

        $deviceId = (string) $request->query('device_id', '');
        if ($deviceId !== '') {
            $grid->filter('g.device_id = ?', [(int) $deviceId]);
        }
        $username = (string) $request->query('username', '');
        if ($username === '-') {
            $grid->filter('g.username IS NULL');
        } elseif ($username !== '') {
            $grid->filter('g.username = ?', [$username]);
        }
        $sessionId = (string) $request->query('session_id', '');
        if ($sessionId !== '') {
            $grid->filter('g.session_id = ?', [(int) $sessionId]);
        }
        $from = (string) $request->query('from', '');
        if ($from !== '') {
            $grid->filter('g.at >= to_timestamp(?)', [(int) $from]);
        }
        $text = trim((string) $request->query('q', ''));
        if ($text !== '') {
            $like = '%' . addcslashes($text, '%_\\') . '%';
            $grid->filter('(ankamon_grid_fold(g.summary) LIKE ankamon_grid_fold(?) OR ankamon_grid_fold(g.detail) LIKE ankamon_grid_fold(?))',
                [$like, $like]);
        }
        $result = $grid->deviceScope($request)->respond($request,
            'g.id, extract(epoch FROM g.at)::bigint AS at, g.device_id, g.device_name, g.session_id, g.username, g.kind, g.summary, g.detail',
            'time');
        if (!isset($result['rows']) || $request->query('all') === '1') {
            return $result;
        }
        // Üstteki "Bilgisayar" ve "Kullanıcı" seçicileri (bütün tablodan — önbellekli).
        $ex = PrivilegedMode::excludeWhere($user, PrivilegedMode::pDeviceId('device_id'));
        $devicesSql = 'SELECT DISTINCT device_id, device_name FROM session_activity ' . ($ex ? "WHERE $ex " : '') . 'ORDER BY device_name';
        $usersSql = 'SELECT DISTINCT username FROM session_activity WHERE username IS NOT NULL ORDER BY username';
        $tables = ['session_activity', 'hidden_devices'];
        $result['devices'] = SessionGridCache::remember($tables, $devicesSql, fn() => Db::all($devicesSql));
        $result['users'] = SessionGridCache::remember($tables, $usersSql, fn() => array_column(Db::all($usersSql), 'username'));
        return $result;
    }

    /** Disk kullanımı: cihaz (ad) başına olay sayısı, ilk/son; boyut tablodan orantılı (tahmini). */
    public function stats(Request $request, ?array $user = null): array
    {
        $bytes = Storage::relationBytes('session_activity');
        $ex = PrivilegedMode::excludeWhere($user, PrivilegedMode::pDeviceId('device_id'));
        $devices = Db::all(
            "SELECT device_name AS name, count(*) AS n,
                    (extract(epoch FROM min(at)) * 1000)::bigint AS first,
                    (extract(epoch FROM max(at)) * 1000)::bigint AS last
             FROM session_activity " . ($ex ? "WHERE $ex " : '') . "GROUP BY device_name ORDER BY n DESC"
        );
        $total = array_sum(array_column($devices, 'n'));
        foreach ($devices as &$device) {
            $device['est_bytes'] = Storage::share($bytes, (int) $device['n'], $total);
        }
        unset($device);
        return [
            'devices' => $devices,
            'total' => [
                'n' => $total, 'bytes' => $bytes,
                'first' => $devices ? min(array_column($devices, 'first')) : null,
                'last' => $devices ? max(array_column($devices, 'last')) : null,
            ],
            'disk' => Storage::diskSpace(),
        ];
    }

    /** Kalıcı silme: name=<cihaz adı> ya da all=1. Ayıklama imleci geri gitmez, silinenler yeniden üretilmez. */
    public function delete(Request $request, array $user): array
    {
        if ($request->query('all') === '1') {
            $scope = 'tümü';
            $deleted = Db::exec('DELETE FROM session_activity');
        } else {
            $scope = (string) $request->query('name', '');
            if ($scope === '') {
                throw ApiError::badRequest('Silinecek kapsam seçilmedi.');
            }
            $deleted = Db::exec('DELETE FROM session_activity WHERE device_name = ?', [$scope]);
        }
        Audit::log($user, $request, 'session-activity.delete', $scope, ['deleted' => $deleted]);
        return ['ok' => true, 'deleted' => $deleted];
    }
}
