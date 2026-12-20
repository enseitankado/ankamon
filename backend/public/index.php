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

// Ankamon REST API ön denetleyicisi. nginx /api/* isteklerini buraya yollar.

use Ankamon\Core\ApiError;
use Ankamon\Core\Request;
use Ankamon\Core\Router;

const EXT_DIR = '/opt/ankamon/ext';

spl_autoload_register(static function (string $class): void {
    if (str_starts_with($class, 'Ankamon\\')) {
        require dirname(__DIR__) . '/src/' . str_replace('\\', '/', substr($class, 8)) . '.php';
    } elseif (str_starts_with($class, 'AnkamonExt\\')) {
        // Eklenti sınıfı: AnkamonExt\<Ad>\Yol\Sinif → ext/<ad>/backend/src/Yol/Sinif.php (bkz. ext/README.md).
        $parts = explode('\\', substr($class, 11), 2);
        if (count($parts) === 2) {
            $file = EXT_DIR . '/' . strtolower($parts[0]) . '/backend/src/' . str_replace('\\', '/', $parts[1]) . '.php';
            if (is_file($file)) {
                require $file;
            }
        }
    }
});

// Eklenti backend'i başlatma: varsa her ext/<ad>/backend/boot.php bir kez yüklenir (rota dışı genel kanca
// kaydı için — ör. bir çekirdek kancasına geri çağrı bağlamak). Eklenti yoksa ya da boot.php yoksa hiçbir
// şey olmaz. Dağıtımda çekirdek rotalarından önce çalışır; bkz. ext/README.md.
foreach (glob(EXT_DIR . '/*/backend/boot.php') ?: [] as $bootFile) {
    \Ankamon\Core\JobTypes::$loading = basename(dirname($bootFile, 2)); // kaydettiği görev türlerinin sahibi
    require $bootFile;
}
\Ankamon\Core\JobTypes::$loading = '';

// Eklentiler (public depoda yok): her ext/<ad>/backend/routes.php, config/routes.php ile aynı biçimde rota
// dizisi döndürür ve çekirdek rotalarının ardına eklenir. Eklenti yoksa liste değişmez.
function ankamon_routes(): array
{
    $routes = require dirname(__DIR__) . '/config/routes.php';
    foreach (glob(EXT_DIR . '/*/backend/routes.php') ?: [] as $file) {
        // Rota hangi eklentinin: Router pasif eklentinin rotasını 403 ile reddeder (kullanıcı isteği 2026-11-27 — her eklenti
        // bunu kendisi denetlemek zorunda kalmasın). Satırın 5. öğesi seçenekler: ['pasifken' => true] = eklenti kapalıyken de
        // çalışır (yalnız 'admin' rotası olabilir; ör. veri yedeği/dışa aktarma — bkz. scripts/ankamon-rota-yetki-denetimi.py).
        $name = basename(dirname($file, 2));
        foreach ((array) require $file as $row) {
            $row[4] = (is_array($row[4] ?? null) ? $row[4] : []) + ['ext' => $name];
            $routes[] = $row;
        }
    }
    return $routes;
}

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

try {
    $router = new Router(ankamon_routes());
    $result = $router->dispatch(new Request());
    echo json_encode($result ?? ['ok' => true], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
} catch (ApiError $e) {
    http_response_code($e->status);
    echo json_encode(['error' => $e->getMessage()] + $e->extra, JSON_UNESCAPED_UNICODE);
} catch (Throwable $e) {
    if (\Ankamon\Core\AssetGroupScope::isViolation($e)) {
        // Kısıtlı kullanıcı yetki verilmemiş bir varlığa yazmaya/erişmeye çalıştı (RLS ilkesi ya da gölge görünüm).
        http_response_code(403);
        echo json_encode(['error' => 'Bu işlem yetki verilen varlık gruplarınızın dışındaki bir varlığa dokunuyor.'], JSON_UNESCAPED_UNICODE);
        exit;
    }
    if (($kilitIletisi = \Ankamon\Core\EnvanterNumaraKilidi::ihlalIletisi($e)) !== null) {
        // Demirbaş / tesis envanter numaraları kilitli (göç 115): hangi kod yazmak isterse istesin ret buradan döner.
        http_response_code(423);
        echo json_encode(['error' => $kilitIletisi], JSON_UNESCAPED_UNICODE);
        exit;
    }
    error_log('ankamon api: ' . $e);
    http_response_code(500);
    echo json_encode(['error' => 'Sunucu hatası. Ayrıntı sunucu günlüğündedir.'], JSON_UNESCAPED_UNICODE);
}
