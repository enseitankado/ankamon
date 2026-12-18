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
use Ankamon\Core\PrivilegedMode;
use Ankamon\Core\Request;
use Ankamon\Core\SessionGridQuery;
use Ankamon\Core\Storage;

/** Sohbet geçmişi (Oturumlar ▸ Sohbet geçmişi) ve Disk kullanımı sekmesi; canlı sohbet: worker screen/chat.py. */
final class ChatApi
{
    /** Sayfalı ileti listesi (bkz. Core\SessionGridQuery). */
    public function messages(Request $request, ?array $user = null): array
    {
        // Gizli cihazların sohbet iletileri ayrıcalıklı olmayan kullanıcıdan gizlenir (bkz. Core\PrivilegedMode).
        $ex = PrivilegedMode::excludeWhere($user, PrivilegedMode::pDeviceId('device_id'));
        $tz = SessionGridQuery::timeZone($request);
        $directions = ['out' => 'Ankamon → cihaz', 'in' => 'Cihaz → Ankamon'];
        $grid = new SessionGridQuery('SELECT id, device_id, device_name, session_username, direction, author, body, sent_at
            FROM chat_messages' . ($ex ? " WHERE $ex" : ''), [], [
            'time' => ['text' => SessionGridQuery::dateText('g.sent_at', $tz), 'time' => 'g.sent_at', 'order' => ['g.sent_at']],
            'device' => ['text' => 'g.device_name'],
            'session' => ['text' => 'g.session_username'],
            'direction' => ['text' => "CASE g.direction WHEN 'out' THEN 'Ankamon → cihaz' ELSE 'Cihaz → Ankamon' END",
                'codes' => ['g.direction', $directions]],
            'author' => ['text' => 'g.author'],
            'body' => ['text' => 'g.body'],
        ], ['chat_messages', 'hidden_devices']);
        return $grid->deviceScope($request)->respond($request,
            'g.id, g.device_id, g.device_name, g.session_username, g.direction, g.author, g.body,
             extract(epoch FROM g.sent_at)::bigint AS sent_at', 'time');
    }

    /** Disk kullanımı: cihaz (ad) başına ileti sayısı, ilk/son; boyut tablodan orantılı (tahmini). */
    public function stats(Request $request, ?array $user = null): array
    {
        $bytes = Storage::relationBytes('chat_messages');
        $ex = PrivilegedMode::excludeWhere($user, PrivilegedMode::pDeviceId('device_id'));
        $devices = Db::all(
            "SELECT device_name AS name, count(*) AS n,
                    (extract(epoch FROM min(sent_at)) * 1000)::bigint AS first,
                    (extract(epoch FROM max(sent_at)) * 1000)::bigint AS last
             FROM chat_messages " . ($ex ? "WHERE $ex " : '') . "GROUP BY device_name ORDER BY n DESC"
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

    /** Kalıcı silme: name=<kayıttaki cihaz adı> ya da all=1. Geri alınamaz; audit_log'a yazılır. */
    public function delete(Request $request, array $user): array
    {
        if ($request->query('all') === '1') {
            $scope = 'tümü';
            $deleted = Db::exec('DELETE FROM chat_messages');
        } else {
            $scope = (string) $request->query('name', '');
            if ($scope === '') {
                throw ApiError::badRequest('Silinecek kapsam seçilmedi.');
            }
            $deleted = Db::exec('DELETE FROM chat_messages WHERE device_name = ?', [$scope]);
        }
        Audit::log($user, $request, 'chat.delete', $scope, ['deleted' => $deleted]);
        return ['ok' => true, 'deleted' => $deleted];
    }
}
