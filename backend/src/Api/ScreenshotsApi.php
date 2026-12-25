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
use Ankamon\Core\Auth;
use Ankamon\Core\Audit;
use Ankamon\Core\Db;
use Ankamon\Core\PrivilegedMode;
use Ankamon\Core\Request;
use Ankamon\Core\ScreenConsent;
use Ankamon\Core\Storage;

/**
 * Ekran görüntüleri (bkz. worker executor/screenshot.py): zaman çizelgesi listesi, görüntüyü verme (nginx
 * X-Accel-Redirect) ve Disk kullanımı sekmesi. Dosyalar /data/screenshots altında, sahibi PHP'nin kullanıcısı.
 */
final class ScreenshotsApi
{
    private const BASE_DIR = '/data/screenshots';

    /** Cihaz ekranını gösterdiği için «Oturumlar» (logs) yetkisi yetmez (yetki denetimi 2026-12-24). */
    private static function maySee(?array $user): bool
    {
        return $user !== null && Auth::can($user, 'screen');
    }

    public function index(Request $request, ?array $user = null): array
    {
        if (!self::maySee($user)) {
            return ['screenshots' => []];   // Zaman çizelgesi görüntü işaretleri olmadan çizilir
        }
        // Gizli cihazların ekran görüntüleri ayrıcalıklı olmayan kullanıcıdan gizlenir (bkz. Core\PrivilegedMode).
        $ex = PrivilegedMode::excludeWhere($user, PrivilegedMode::pDeviceId('device_id'));
        return ['screenshots' => Db::all(
            "SELECT id, device_id, device_name, session_username, taken_by, bytes,
                    extract(epoch FROM taken_at)::bigint AS taken_at
             FROM screenshots " . ($ex ? "WHERE $ex " : '') . "ORDER BY taken_at DESC LIMIT 5000"
        )];
    }

    public function image(Request $request, array $user): array
    {
        if (!self::maySee($user)) {
            throw ApiError::forbidden();
        }
        ScreenConsent::need($user);   // cihaz ekranı gösterilir: kullanıcının kendi KVKK onayı (kullanıcı isteği 2026-12-23)
        $row = Db::one('SELECT file, device_id FROM screenshots WHERE id = ?', [$request->arg('id')]) ?? throw ApiError::notFound();
        // Gizli cihazın görüntüsü ayrıcalıklı olmayan kullanıcıya verilmez (sıradan "yok"; bkz. Core\PrivilegedMode).
        if ($row['device_id'] !== null) {
            PrivilegedMode::guardDevice((int) $row['device_id'], $user);
        }
        $this->send($row['file']);
    }

    /**
     * Bir "screenshot" görevinin aldığı görüntüler (Ekran ▸ Ekran görüntüsü al: görev sürerken ve bitince izleyici bunları açar).
     * Satırda görev kimliği yok (göç gerektirmesin): görevin başarılı hedefi olan cihazda, görevi başlatan kullanıcının görev
     * kurulduktan sonra ve o cihazın sonucu yazılmadan önce aldığı görüntü — cihaz başına en yenisi. Yalnız görevin sahibi ya
     * da yönetici (JobsApi::show ile aynı kural). `image`: görüntünün bu görev üzerinden adresi ('logs' yetkisi gerekmez).
     */
    public function ofJob(Request $request, array $user): array
    {
        $jobId = (int) $request->arg('id');
        return ['screenshots' => array_map(function (array $row) use ($jobId): array {
            unset($row['file']);
            return $row + ['image' => "/api/jobs/{$jobId}/screenshots/{$row['id']}/image"];
        }, $this->jobShots($jobId, $user))];
    }

    /** Görevin aldığı görüntülerden biri (bkz. ofJob); görevin görüntüsü değilse 404. */
    public function jobImage(Request $request, array $user): array
    {
        $shot = (int) $request->arg('shot');
        foreach ($this->jobShots((int) $request->arg('id'), $user) as $row) {
            if ((int) $row['id'] === $shot) {
                $this->send($row['file']);
            }
        }
        throw ApiError::notFound();
    }

    /** @return list<array<string,mixed>> */
    private function jobShots(int $jobId, array $user): array
    {
        ScreenConsent::need($user);
        $job = Db::one(
            'SELECT j.type, j.created_by, u.username FROM jobs j LEFT JOIN users u ON u.id = j.created_by WHERE j.id = ?',
            [$jobId]
        ) ?? throw ApiError::notFound();
        if (!$user['is_admin'] && $job['created_by'] !== $user['id']) {
            throw ApiError::forbidden();
        }
        if ($job['type'] !== 'screenshot') {
            throw ApiError::badRequest('Bu görev bir ekran görüntüsü görevi değil.');
        }
        // taken_by: worker'ın yazdığı ad (runner device_media_jobs: görevi başlatanın adı, yoksa "?").
        return Db::all(
            "SELECT DISTINCT ON (s.device_id) s.id, s.device_id, s.device_name, s.session_username, s.taken_by, s.bytes, s.file,
                    extract(epoch FROM s.taken_at)::bigint AS taken_at
             FROM job_targets t
             JOIN jobs j ON j.id = t.job_id
             JOIN screenshots s ON s.device_id = t.device_id
             WHERE t.job_id = ? AND t.status = 'ok' AND s.taken_by = ?
               AND s.taken_at >= j.created_at AND s.taken_at <= coalesce(t.finished_at, now()) + interval '2 seconds'
             ORDER BY s.device_id, s.taken_at DESC",
            [$jobId, (string) ($job['username'] ?? '?')]
        );
    }

    /** Görüntüyü nginx verir (X-Accel-Redirect /_screenshots/…). */
    private function send(string $file): never
    {
        if (!is_file(self::BASE_DIR . '/' . $file)) {
            throw ApiError::notFound('Görüntü dosyası bulunamadı.');
        }
        header('Content-Type: image/jpeg');
        // Her gösterimde yeniden sorulur: onayını geri alan kullanıcıya görüntü tarayıcı önbelleğinden de verilmez.
        header('Cache-Control: private, no-cache');
        header('X-Accel-Redirect: /_screenshots/' . $file);
        exit;
    }

    public function deleteOne(Request $request, array $user): array
    {
        $id = $request->arg('id');
        $row = Db::one('SELECT device_name, file FROM screenshots WHERE id = ?', [$id]) ?? throw ApiError::notFound();
        @unlink(self::BASE_DIR . '/' . $row['file']);
        Db::exec('DELETE FROM screenshots WHERE id = ?', [$id]);
        Audit::log($user, $request, 'screenshots.delete', $row['device_name'], ['id' => $id]);
        return ['ok' => true, 'deleted' => 1];
    }

    /** Disk kullanımı: cihaz (ad) başına adet, ilk/son ve gerçek dosya boyutu. */
    public function stats(Request $request, ?array $user = null): array
    {
        $ex = PrivilegedMode::excludeWhere($user, PrivilegedMode::pDeviceId('device_id'));
        $devices = Db::all(
            "SELECT device_id, device_name AS name, count(*) AS n, coalesce(sum(bytes), 0) AS bytes,
                    (extract(epoch FROM min(taken_at)) * 1000)::bigint AS first,
                    (extract(epoch FROM max(taken_at)) * 1000)::bigint AS last
             FROM screenshots " . ($ex ? "WHERE $ex " : '') . "GROUP BY device_id, device_name ORDER BY bytes DESC"
        );
        return [
            'devices' => $devices,
            'total' => [
                'n' => array_sum(array_column($devices, 'n')),
                'bytes' => array_sum(array_column($devices, 'bytes')),
                'first' => $devices ? min(array_column($devices, 'first')) : null,
                'last' => $devices ? max(array_column($devices, 'last')) : null,
            ],
            'dir' => self::BASE_DIR,
            'disk' => Storage::diskSpace(),
        ];
    }

    /** Kalıcı silme: name=<kayıttaki cihaz adı> ya da all=1. Geri alınamaz; audit_log'a yazılır. */
    public function delete(Request $request, array $user): array
    {
        if ($request->query('all') === '1') {
            $rows = Db::all('SELECT id, file FROM screenshots');
            $scope = 'tümü';
        } else {
            $scope = (string) $request->query('name', '');
            if ($scope === '') {
                throw ApiError::badRequest('Silinecek kapsam seçilmedi.');
            }
            $rows = Db::all('SELECT id, file FROM screenshots WHERE device_name = ?', [$scope]);
        }
        foreach ($rows as $row) {
            @unlink(self::BASE_DIR . '/' . $row['file']);
        }
        if ($rows) {
            Db::exec('DELETE FROM screenshots WHERE id = ANY(?::bigint[])', ['{' . implode(',', array_column($rows, 'id')) . '}']);
        }
        Audit::log($user, $request, 'screenshots.delete', $scope, ['deleted' => count($rows)]);
        return ['ok' => true, 'deleted' => count($rows)];
    }
}
