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

// Otomatik istemci ekleme (kullanıcı isteği 2026-12-21): runner (worker executor/auto_client_enroll.py) bu betikle tek kullanımlık
// katılım komutu üretir — komut ve betik özeti elle katılımla aynı kaynaktan (Api\EnrollApi) gelsin diye.
// Kullanım: php auto-client-enroll-token.php <cihaz IP> <cihazın Ankamon'a ulaştığı adres>  → stdout'a JSON {code, commands}.

const EXT_DIR = '/opt/ankamon/ext';

spl_autoload_register(static function (string $class): void {
    if (str_starts_with($class, 'Ankamon\\')) {
        require dirname(__DIR__) . '/src/' . str_replace('\\', '/', substr($class, 8)) . '.php';
    } elseif (str_starts_with($class, 'AnkamonExt\\')) {
        $parts = explode('\\', substr($class, 11), 2);
        if (count($parts) === 2) {
            $file = EXT_DIR . '/' . strtolower($parts[0]) . '/backend/src/' . str_replace('\\', '/', $parts[1]) . '.php';
            if (is_file($file)) {
                require $file;
            }
        }
    }
});

// Eklentilerin katılım sağlayıcıları (Windows: Windows eklentisi) index.php'deki gibi yüklenir.
foreach (glob(EXT_DIR . '/*/backend/boot.php') ?: [] as $bootFile) {
    \Ankamon\Core\JobTypes::$loading = basename(dirname($bootFile, 2));
    require $bootFile;
}
\Ankamon\Core\JobTypes::$loading = '';

if ($argc !== 3 && !($argc === 4 && $argv[3] === 'devral')) {
    fwrite(STDERR, "kullanım: auto-client-enroll-token.php <cihaz IP> <sunucu adresi> [devral]\n");
    exit(2);
}
try {
    echo json_encode(\Ankamon\Api\EnrollApi::autoClientToken($argv[1], $argv[2], $argc === 4), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), "\n";
} catch (\Throwable $e) {
    fwrite(STDERR, $e->getMessage() . "\n");
    exit(1);
}
