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
use Ankamon\Core\Request;
use Ankamon\Core\RestoreOps;

/**
 * Sistem ▸ Yedekler ▸ Harici disk (kullanıcı isteği 2026-12-30): bu bilgisayara takılı diskler (kapasite, boş yer, sağlık, dosyalar) ve
 * bunlardaki yedekleme noktaları. İşi root servisi yapar (Core\RestoreOps ▸ worker restorepoint/diskpoints.py); tanımlar backup_disks
 * tablosunda, disklerin son bilgisi SCAN dosyasındadır. Diskteki her şey kurtarma parolasıyla kilitlidir.
 */
final class BackupDisksApi
{
    private const SCAN = '/run/ankamon/restore/diskler.json';

    /** GET /api/backups/disks → {scanned, disks, points, contents, owner}: disklere dokunmadan, son taramadan. */
    public function index(Request $request, array $user): array
    {
        return self::view($user);
    }

    /** POST /api/backups/disks/scan — {fresh?}: disklere bakar (fresh: sağlık da yeniden okunur) → index ile aynı yanıt. */
    public function scan(Request $request, array $user): array
    {
        RestoreOps::call('disk-scan', ['taze' => $request->input('fresh') === true], 300);
        return self::view($user);
    }

    /** GET /api/backups/disks/files?disk=&path= — klasörün içi, boyutlarıyla. Diskte başkasının dosyaları da olabilir: yalnız ankamon. */
    public function files(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        return RestoreOps::call('disk-files', ['kimlik' => self::text($request->query('disk'), 64), 'yol' => self::text($request->query('path', ''), 1000)], 300);
    }

    /** POST /api/backups/disks — {disk, folder, contents, days}: yazıp okuyarak dener, geçerse kaydeder ve göndermeye başlar. */
    public function create(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        $r = RestoreOps::call('disk-save', ['kimlik' => self::text($request->input('disk'), 64), 'klasor' => self::text($request->input('folder'), 200),
            'kullanici' => (int) $user['id']] + self::choices($request), 300);
        Audit::log($user, $request, 'backups.disk.create', (string) $r['yer']);
        return ['id' => $r['disk_no'], 'place' => $r['yer']];
    }

    /** PUT /api/backups/disks/{id} — {contents, days, paused} */
    public function update(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        $r = RestoreOps::call('disk-save', ['disk_no' => (int) $request->arg('id'), 'durdur' => $request->input('paused') === true] + self::choices($request));
        Audit::log($user, $request, 'backups.disk.update', (string) $r['yer']);
        return ['ok' => true];
    }

    /** DELETE /api/backups/disks/{id} — {password?, wipe}: wipe diskteki kopyaları da siler (geri alınamaz, parola ister). */
    public function remove(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        $point = self::point($request);
        $wipe = $request->input('wipe') === true;
        if ($wipe) {
            self::confirmed($request);
        }
        RestoreOps::call('disk-remove', ['disk_no' => $point['id'], 'sil' => $wipe], 900);
        Audit::log($user, $request, 'backups.disk.remove', "{$point['name']} ▸ {$point['folder']}", $wipe ? ['kopyalar' => 'silindi'] : []);
        return ['ok' => true];
    }

    /** POST /api/backups/disks/{id}/send — «Şimdi gönder»; ilerleme index'teki noktanın durumunda. */
    public function send(Request $request, array $user): array
    {
        $point = self::point($request);
        RestoreOps::call('disk-send', ['disk_no' => $point['id']]);
        Audit::log($user, $request, 'backups.disk.send', $point['name']);
        return ['ok' => true];
    }

    /** GET /api/backups/disks/{id}/inventory → diskteki yedek noktaları ve öteki dosyalar (diskten okunur). */
    public function inventory(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        return RestoreOps::call('disk-inventory', ['disk_no' => self::point($request)['id']], 600);
    }

    /** DELETE /api/backups/disks/{id}/inventory — {password, stamp | content}: seçileni diskten siler → yeni liste. */
    public function delete(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        self::confirmed($request);
        $point = self::point($request);
        [$stamp, $content] = [self::text($request->input('stamp', ''), 20), self::text($request->input('content', ''), 90)];
        $r = RestoreOps::call('disk-delete', ['disk_no' => $point['id'], 'damga' => $stamp, 'icerik' => $content], 900);
        Audit::log($user, $request, 'backups.disk.delete', $point['name'], ['silinen' => $stamp ?: $content]);
        return $r;
    }

    /** POST /api/backups/disks/{id}/put-back — {content}: Ankamon'da olmayan dosyaları diskten geri koyar → {adet, boyut, vardi}. */
    public function putBack(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        $point = self::point($request);
        $content = self::text($request->input('content'), 90);
        $r = RestoreOps::call('disk-put-back', ['disk_no' => $point['id'], 'icerik' => $content], 1800);
        Audit::log($user, $request, 'backups.disk.putback', $point['name'], ['icerik' => $content, 'adet' => $r['adet']]);
        return $r;
    }

    /** Durum sekmesi, öneriler: etkin noktaların kısa özeti. @return list<array<string,mixed>> name, at, stamp, error, paused, running, percent */
    public static function summary(): array
    {
        return array_map(static function (array $p): array {
            $state = json_decode($p['state'], true) ?: [];
            return ['name' => $p['name'], 'at' => (int) ($state['son_zaman'] ?? 0), 'stamp' => $state['noktalar'][0]['damga'] ?? null,
                'error' => $state['hata'] ?? null, 'paused' => $p['paused'], 'running' => $state['suruyor'] ?? null, 'percent' => $state['yuzde'] ?? null];
        }, Db::all('SELECT name, state, paused FROM backup_disks ORDER BY id'));
    }

    // ------------------------------------------------------------------ yardımcılar

    /** @return array<string,mixed> */
    private static function view(array $user): array
    {
        $scan = json_decode((string) @file_get_contents(self::SCAN), true) ?: [];
        $points = array_map(static function (array $p): array {
            $p['state'] = (object) (json_decode($p['state'], true) ?: []);
            return $p;
        }, Db::all('SELECT id, disk_id, name, folder, to_json(contents) AS contents, keep_days, paused, state, extract(epoch FROM created_at)::bigint AS created FROM backup_disks ORDER BY id'));
        foreach ($points as &$p) {
            $p['contents'] = is_string($p['contents']) ? json_decode($p['contents'], true) : $p['contents'];
        }
        return [
            'scanned' => $scan['zaman'] ?? null, 'disks' => $scan['diskler'] ?? [], 'contents' => $scan['icerikler'] ?? [], 'points' => $points,
            'phrase' => (RestoreOps::overview(false)['parola'] ?? [])['durum'] ?? 'yok',
            'owner' => $user['username'] === Auth::ADMIN_USERNAME,
        ];
    }

    /** @return array{id:int, name:string, folder:string} */
    private static function point(Request $request): array
    {
        return Db::one('SELECT id, name, folder FROM backup_disks WHERE id = ?', [(int) $request->arg('id')]) ?? throw ApiError::notFound('Bu yedekleme noktası artık yok.');
    }

    /** @return array{icerik:list<string>, gun:int} */
    private static function choices(Request $request): array
    {
        $contents = $request->input('contents');
        if (!is_array($contents) || count($contents) > 100) {
            throw ApiError::badRequest('Diske gönderilecek en az bir şey seçin.');
        }
        return ['icerik' => array_values(array_filter($contents, 'is_string')), 'gun' => (int) $request->input('days', 30)];
    }

    /** Diskten silmek geri alınamaz: ankamon parolası yeniden sorulur (RestoreApi::confirmed ile aynı kural). */
    private static function confirmed(Request $request): void
    {
        AuthApi::checkPassword($request, Auth::ADMIN_USERNAME, (string) $request->input('password', ''), 403, 'ankamon parolası yanlış.');
    }

    private static function text(mixed $value, int $max): string
    {
        if (!is_string($value) || strlen($value) > $max) {
            throw ApiError::badRequest('İstek geçersiz.');
        }
        return $value;
    }
}
