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
use Ankamon\Core\Shutdown;

/**
 * Sistem ▸ Yedekler: yedeğe dönüş, başka yerdeki kopya, kurtarma parolası, şifreli indirme ve yükleme (kullanıcı isteği 2026-12-29). İşi root
 * servisi yapar (Core\RestoreOps); burada yetki, ankamon parolası ve denetim kaydı var. Yedek bütün cihaz parolalarını da içerir: bu uçlar
 * yalnız ankamon hesabına açıktır, geri alınamaz ya da sır gösteren adımlar parolasını yeniden sorar. İlerleme oturumsuz /restore-status'tan
 * izlenir (veriler değişirken PHP durur).
 */
final class RestoreApi
{
    private const CHUNK = 4 * 1024 * 1024;
    private const FILE = '/^[0-9]{8}-[0-9]{6}-[0-9a-f]{8}-ankamon-yedek-[0-9a-z-]+\.ankamon$/';

    /** POST /api/restore/phrase — {password, phrase}: kurtarma parolasını belirler ya da değiştirir. */
    public function phraseSave(Request $request, array $user): array
    {
        $password = self::confirmed($request, $user);
        $phrase = (string) $request->input('phrase', '');
        if ($phrase === $password) {
            throw ApiError::badRequest('Kurtarma parolası giriş parolanızdan farklı olmalı.');
        }
        RestoreOps::call('phrase-set', ['kurtarma_parolasi' => $phrase]);
        Audit::log($user, $request, 'backups.phrase', 'Kurtarma parolası');
        return ['ok' => true];
    }

    /** POST /api/restore/phrase/show — {password} → {phrase, target}: ekranda göstermek ve kurtarma kartını yazdırmak için. */
    public function phraseShow(Request $request, array $user): array
    {
        self::confirmed($request, $user);
        $r = RestoreOps::call('phrase-show');
        Audit::log($user, $request, 'backups.phrase.show', 'Kurtarma parolası');
        return ['phrase' => $r['kurtarma_parolasi'], 'target' => $r['hedef'] ?? null];
    }

    /** PUT /api/restore/target — {password, target:{tur, adres, port, klasor, kullanici, parola}}: yazıp okuyarak dener, geçerse kaydeder. */
    public function targetSave(Request $request, array $user): array
    {
        self::confirmed($request, $user);
        $r = RestoreOps::call('target-save', ['hedef' => self::target($request)], 300);
        Audit::log($user, $request, 'backups.target', (string) $r['yer']);
        return $r;
    }

    /** DELETE /api/restore/target — {password}: artık kopya gönderilmez; oradaki kopyalar silinmez. */
    public function targetRemove(Request $request, array $user): array
    {
        self::confirmed($request, $user);
        RestoreOps::call('target-remove');
        Audit::log($user, $request, 'backups.target.remove', '');
        return ['ok' => true];
    }

    /** POST /api/restore/send — kopyayı hemen gönder («Yeniden dene»). */
    public function send(Request $request, array $user): array
    {
        RestoreOps::call('send');
        Audit::log($user, $request, 'backups.send', '');
        return ['ok' => true];
    }

    /** POST /api/restore/browse — {target?, phrase?}: kopya yerindeki yedekler; target yoksa kayıtlı yer. */
    public function browse(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        return RestoreOps::call('browse', self::source($request), 180);
    }

    /** POST /api/restore/folders — {target, path, create?} → {yol, adres, klasorler, paylasim}: «Gözat…»; hesap gerekiyorsa kod «giris». */
    public function folders(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        [$path, $create] = [$request->input('path', ''), $request->input('create', '')];
        if (!is_string($path) || strlen($path) > 1000 || !is_string($create) || strlen($create) > 200) {
            throw ApiError::badRequest('Klasör adı geçersiz.');
        }
        $target = self::target($request);
        $r = RestoreOps::call('folders', ['hedef' => $target, 'yol' => $path, 'yeni' => $create], 300);
        if ($create !== '') {
            Audit::log($user, $request, 'backups.folder', mb_substr(trim("{$target['adres']} $path/$create"), 0, 200));
        }
        return $r;
    }

    /** POST /api/restore/disks → {diskler}: sunucuya takılı, Ankamon'un kurulu olmadığı diskler. */
    public function disks(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        return RestoreOps::call('disks', [], 120);
    }

    /** GET /api/restore/hosts?kind=smb|sftp → {hosts: [{ip, name}]}: ağ taramasında bu hizmeti açık görünen bilgisayarlar («Gözat…» listesi). */
    public function hosts(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        $ports = $request->query('kind') === 'sftp' ? '22' : '139, 445';
        return ['hosts' => Db::all(
            "SELECT DISTINCT ON (d.ip) host(d.ip) AS ip,
                    COALESCE(NULLIF(b.label, ''), NULLIF(d.label, ''), NULLIF(k.label, ''), NULLIF(d.hostname, ''), NULLIF(b.hostname, ''), '') AS name
             FROM net_devices d
             LEFT JOIN devices b ON b.id = (SELECT x.id FROM devices x WHERE x.mac = d.mac OR x.wifi_mac = d.mac
                                           ORDER BY x.asset_only, (x.mac = d.mac) IS TRUE DESC, x.id LIMIT 1)
             LEFT JOIN net_known_aliases k ON k.mac = d.mac
             WHERE d.online AND d.ip IS NOT NULL AND d.source <> 'self'
               AND EXISTS (SELECT 1 FROM net_services s WHERE s.device_id = d.id AND s.proto = 'tcp' AND s.port IN ($ports))
             ORDER BY d.ip, d.last_seen_at DESC NULLS LAST LIMIT 500"
        )];
    }

    /** POST /api/restore/fetch — {target?, phrase?, set, stamp}: kopyayı getirir; ilerleme /api/backups ▸ restore.getirme. */
    public function fetch(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        $stamp = self::stamp($request->input('stamp'));
        RestoreOps::call('fetch', ['set' => (string) $request->input('set', ''), 'damga' => $stamp] + self::source($request));
        Audit::log($user, $request, 'backups.fetch', $stamp);
        return ['ok' => true];
    }

    /** POST /api/restore/package — {source, stamp} → {file}: kurtarma parolasıyla kilitli tek dosya hazırlar. */
    public function package(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        $stamp = self::stamp($request->input('stamp'));
        $r = RestoreOps::call('package', ['kaynak' => self::place($request), 'damga' => $stamp], 900);
        Audit::log($user, $request, 'backups.download', $stamp);
        return ['file' => $r['dosya']];
    }

    /** GET /api/restore/package?file= — hazırlanan dosya (nginx verir; StorageExportApi ile aynı dizin, bir saat sonra silinir). */
    public function download(Request $request, array $user): never
    {
        RestoreOps::requireOwner($user);
        self::sendFile((string) $request->query('file', ''));
        exit;
    }

    public static function sendFile(string $file): void
    {
        if (!preg_match(self::FILE, $file)) {
            throw ApiError::notFound('Dosya bulunamadı.');
        }
        header('Content-Type: application/octet-stream');
        header('Content-Disposition: attachment; filename="' . substr($file, 25) . '"');
        header('X-Accel-Redirect: /_exports/' . $file);
    }

    /** GET /api/restore/upload?id= → {size}: yarıda kalan yükleme kaldığı yerden sürer. */
    public function uploadState(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        return ['size' => (int) @filesize(self::inbox((string) $request->query('id', '')))];
    }

    /** PUT /api/restore/upload?id=&offset=&total= — gövde dosyanın en çok 4 MB'lık parçası; offset şu anki boyuta eşit olmalı. */
    public function upload(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        $path = self::inbox((string) $request->query('id', ''));
        $offset = $request->queryInt('offset', 0, 0, PHP_INT_MAX);
        $total = $request->queryInt('total', 0, 0, PHP_INT_MAX);
        $size = (int) @filesize($path);
        if ($offset !== $size) {
            return ['size' => $size];   // parça zaten yazılmış ya da eksik var: tarayıcı buradan sürer
        }
        if (!is_dir(RestoreOps::INBOX)) {
            throw new ApiError(503, 'Yedekleme hizmeti çalışmıyor. Sistem ▸ Altyapı ▸ Servisler\'e bakın.');
        }
        // Açılırken aynı boyutta ikinci kopya oluşur; canlı veritabanının diski dolmasın.
        $need = $total * 2 - $size + 1024 ** 3;
        $free = (int) @disk_free_space(RestoreOps::INBOX);
        if ($free < $need) {
            throw new ApiError(507, sprintf('Diskte yer kalmadı: %s GB gerekiyor, %s GB boş.', number_format($need / 1024 ** 3, 1, ',', ''), number_format($free / 1024 ** 3, 1, ',', '')));
        }
        $chunk = (string) file_get_contents('php://input', false, null, 0, self::CHUNK + 1);
        if ($chunk === '' || strlen($chunk) > self::CHUNK || $size + strlen($chunk) > $total) {
            throw ApiError::badRequest('Yükleme parçası geçersiz.');
        }
        $mask = umask(0077);
        $written = file_put_contents($path, $chunk, FILE_APPEND | LOCK_EX);
        umask($mask);
        if ($written !== strlen($chunk)) {
            throw new ApiError(507, 'Dosya diske yazılamadı.');
        }
        return ['size' => $size + $written];
    }

    /** POST /api/restore/open — {id, phrase?}: yüklenen dosyayı açar ve denetler → {stamp, foreign}. */
    public function open(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        $id = (string) $request->input('id', '');
        self::inbox($id);
        $r = RestoreOps::call('open-upload', ['yukleme' => $id, 'kurtarma_parolasi' => (string) $request->input('phrase', '')], 900);
        Audit::log($user, $request, 'backups.upload', (string) $r['damga']);
        return ['stamp' => $r['damga'], 'foreign' => $r['yabanci']];
    }

    /** DELETE /api/restore/opened?stamp= — getirilen ya da yüklenen yedeği listeden kaldırır (yoksa 24 saat sonra kendiliğinden). */
    public function dropOpened(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        RestoreOps::call('drop-opened', ['damga' => self::stamp($request->query('stamp'))]);
        return ['ok' => true];
    }

    /** POST /api/restore/start — {password, source, stamp, scope, phrase?}: scope «hepsi» ya da eklenti adı. */
    public function start(Request $request, array $user): array
    {
        self::confirmed($request, $user);
        Shutdown::guard('yedeğe dönülemez.');
        $stamp = self::stamp($request->input('stamp'));
        $scope = (string) $request->input('scope', '');
        if (!preg_match('/^[a-z0-9_-]{1,60}$/', $scope)) {
            throw ApiError::badRequest('Ne geri döneceği seçilmedi.');
        }
        $source = self::place($request);
        // Kayıt önce: «geri dönmeden önce» noktasında kalır. Dönülen veritabanına aynı kaydı motor yazar.
        $unsafe = $scope === 'hepsi' && $request->input('without_safety') === true;   // şu anki durum yedeklenemese de (disk bozuksa) sür
        Audit::log($user, $request, 'backups.restore', $stamp, ['kapsam' => $scope, 'kaynak' => $source] + ($unsafe ? ['yedeksiz' => true] : []));
        RestoreOps::call('restore', ['kaynak' => $source, 'damga' => $stamp, 'kapsam' => $scope, 'kim' => $user['username'],
            'ip' => $request->ip(), 'kurtarma_parolasi' => (string) $request->input('phrase', ''), 'yedeksiz' => $unsafe]);
        return ['ok' => true];
    }

    /** POST /api/restore/cancel — veriler yerine konmaya başlamadıysa vazgeçer. */
    public function cancel(Request $request, array $user): array
    {
        RestoreOps::requireOwner($user);
        RestoreOps::cancel();
        Audit::log($user, $request, 'backups.restore.cancel', '');
        return ['ok' => true];
    }

    // ------------------------------------------------------------------ yardımcılar

    /** Yalnız ankamon, parolası yeniden sorularak; yanlışta artan bekleme (AuthApi::checkPassword). */
    private static function confirmed(Request $request, array $user): string
    {
        RestoreOps::requireOwner($user);
        $password = (string) $request->input('password', '');
        AuthApi::checkPassword($request, Auth::ADMIN_USERNAME, $password, 403, 'ankamon parolası yanlış.');
        return $password;
    }

    /** @return array<string,string|int> */
    private static function target(Request $request): array
    {
        $t = $request->input('target');
        if (!is_array($t)) {
            throw ApiError::badRequest('Kopya yeri verilmedi.');
        }
        $out = ['port' => (int) ($t['port'] ?? 22), 'kimlik_onay' => ($t['kimlik_onay'] ?? false) === true];
        foreach (['tur' => 10, 'adres' => 300, 'klasor' => 200, 'kullanici' => 200, 'parola' => 300] as $key => $max) {
            $value = $t[$key] ?? '';
            if (!is_string($value) || strlen($value) > $max) {
                throw ApiError::badRequest('Kopya yeri bilgileri geçersiz.');
            }
            $out[$key] = $value;
        }
        return $out;
    }

    /** @return array<string,mixed> elle verilen kopya yeri ve parola (yeni bilgisayar); verilmediyse kayıtlı olanlar */
    private static function source(Request $request): array
    {
        return ($request->input('target') !== null ? ['hedef' => self::target($request)] : [])
            + ['kurtarma_parolasi' => (string) $request->input('phrase', '')];
    }

    private static function place(Request $request): string
    {
        $source = (string) $request->input('source', 'yerel');
        if (!in_array($source, ['yerel', 'acilan'], true)) {
            throw ApiError::badRequest('Yedeğin yeri geçersiz.');
        }
        return $source;
    }

    private static function stamp(mixed $value): string
    {
        if (!is_string($value) || !preg_match('/^[0-9]{8}-[0-9]{6}$/D', $value)) {
            throw ApiError::badRequest('Önce listeden bir yedek seçin.');
        }
        return $value;
    }

    private static function inbox(string $id): string
    {
        if (!preg_match('/^[0-9a-f]{32}$/D', $id)) {
            throw ApiError::badRequest('Yükleme kimliği geçersiz.');
        }
        return RestoreOps::INBOX . "/$id";
    }
}
