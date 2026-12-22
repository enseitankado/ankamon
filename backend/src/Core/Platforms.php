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

namespace Ankamon\Core;

/**
 * İşletim sistemine göre işlev tanımı (platforms/catalog.json — kullanıcı isteği 2026-11-12; bkz. platforms/README.md).
 * Ön yüz GET /api/platforms ile, worker ankamon/platforms.py ile aynı dosyayı okur.
 */
final class Platforms
{
    private static ?array $catalog = null;

    /** @return array<string,mixed> katalog (okunamazsa yalnız Linux'u bilen asgari tanım) */
    public static function catalog(): array
    {
        if (self::$catalog !== null) {
            return self::$catalog;
        }
        $dir = getenv('PLATFORMS_DIR') ?: dirname(getenv('ACTIONS_DIR') ?: '/app/actions') . '/platforms';
        $data = json_decode((string) @file_get_contents($dir . '/catalog.json'), true);
        if (!is_array($data)) {
            error_log("ankamon: platform kataloğu okunamadı: $dir/catalog.json");
            $data = ['families' => ['linux' => ['label' => 'Linux', 'script' => 'run.sh', 'shell' => 'bash']],
                'family_order' => ['linux'], 'default_family' => 'linux', 'unknown_function_families' => ['linux'], 'functions' => []];
        }
        unset($data['_comment']);
        // Eklentilerin işlevleri: ext/<ad>/platforms.json {"functions": [...]} (worker ankamon/platforms.py da birleştirir).
        // Kimliği kataloğda olan işlev yeni madde değil, o işleve aile ekidir (kullanıcı isteği 2026-12-04: Windows'a özel
        // betikler Windows eklentisinde): yalnız eklenti ETKİNKEN impl'ine eklentinin aileleri eklenir, var olan tanım ezilmez.
        $index = [];
        foreach ($data['functions'] as $i => $fn) {
            if (isset($fn['id'])) {
                $index[(string) $fn['id']] = $i;
            }
        }
        foreach (glob(Extensions::dir() . '/*/platforms.json') ?: [] as $file) {
            $extra = json_decode((string) @file_get_contents($file), true);
            foreach ((array) ($extra['functions'] ?? []) as $fn) {
                if (!is_array($fn)) {
                    continue;
                }
                $at = $index[(string) ($fn['id'] ?? '')] ?? null;
                if ($at === null) {
                    // Yeni işlev: index'e de yaz ki başka bir eklenti (ör. Windows, özel eklentinin mic_listen/cam_view'ine
                    // kendi aile ek'ini) onu YENİ sanıp çiftlemesin, var olan tanıma eklesin.
                    if (isset($fn['id'])) {
                        $index[(string) $fn['id']] = count($data['functions']);
                    }
                    $data['functions'][] = $fn;
                } elseif (Extensions::active(basename(dirname($file)))) {
                    $data['functions'][$at]['impl'] = (array) ($data['functions'][$at]['impl'] ?? [])
                        + (array) ($fn['impl'] ?? []);
                }
            }
        }
        return self::$catalog = $data;
    }

    /**
     * Hazır işlemin betiği bulunan aileleri (run.sh → linux, run.ps1 → windows, run.macos.sh → macos) — eklentinin
     * sağladığı aile betikleri dahil (bkz. actionScript).
     * @return string[]
     */
    public static function actionFamilies(string $actionDir): array
    {
        $families = [];
        foreach (array_keys(self::catalog()['families']) as $family) {
            if (self::actionScript($actionDir, (string) $family) !== null) {
                $families[] = $family;
            }
        }
        return $families;
    }

    /**
     * Hazır işlemin bu aile için betiğinin yolu; yoksa null. Önce işlemin kendi dizini; orada yoksa ETKİN bir eklentinin
     * ext/<ad>/actions/<kimlik>/<betik> dosyası — action.json'u olmayan bu dizin yeni işlem değil, başka yerde tanımlı
     * işleme aile betiği ekler (kullanıcı isteği 2026-12-04: ör. reboot'un Windows betiği Windows eklentisinde). Worker
     * ankamon/platforms.py action_script aynı sırayla arar.
     */
    public static function actionScript(string $actionDir, string $family): ?string
    {
        $name = (string) (self::catalog()['families'][$family]['script'] ?? '');
        if ($name === '') {
            return null;
        }
        if (is_file($actionDir . '/' . $name)) {
            return $actionDir . '/' . $name;
        }
        $id = basename($actionDir);
        foreach (glob(Extensions::dir() . '/*/actions/' . $id . '/' . $name) ?: [] as $file) {
            $dir = dirname($file);
            if ($dir !== $actionDir && !is_file($dir . '/action.json') && Extensions::active(basename(dirname($dir, 2)))) {
                return $file;
            }
        }
        return null;
    }
}
