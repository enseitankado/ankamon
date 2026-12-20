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
 * Eklentiyi verileriyle birlikte tamamen silme (kullanıcı isteği 2026-12-20): kaldırma penceresinde «Ayarlarını ve verilerini de
 * sil» işaretliyse eklentinin göçlerinin kurduğu tablolar ve işlevler burada saptanıp "ext_purge" ayarına yazılır. Silmeyi
 * worker (tasks/ext_purge.py) yapar — ancak ana makine yardımcısı eklentinin silindiğini bildirince: imaj derlemesi
 * başarısız olup değişiklik geri alınırsa veriler yerinde kalır.
 */
final class ExtensionPurge
{
    private const KEY = 'ext_purge';

    /** Eklentinin kendi tabloları ve işlevleri; çekirdeğin ya da başka eklentinin de kurduğu ad alınmaz. */
    public static function owned(string $name): array
    {
        $mine = self::created(glob(Extensions::dir() . '/' . $name . '/db/migrations/*.sql') ?: []);
        $others = self::created(array_merge(
            glob(dirname(__DIR__, 3) . '/db/migrations/*.sql') ?: [],
            array_filter(glob(Extensions::dir() . '/*/db/migrations/*.sql') ?: [],
                static fn(string $f) => basename(dirname($f, 3)) !== $name)
        ));
        $exists = array_column(Db::all("SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')"), 'relname');
        return [
            'tables' => array_values(array_intersect(array_diff($mine['table'], $others['table']), $exists)),
            'functions' => array_values(array_diff($mine['function'], $others['function'])),
        ];
    }

    /** @param list<string> $files @return array{table: list<string>, function: list<string>} */
    private static function created(array $files): array
    {
        $out = ['table' => [], 'function' => []];
        foreach ($files as $file) {
            $sql = (string) preg_replace('/--[^\n]*/', '', (string) @file_get_contents($file));
            preg_match_all('/\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:UNLOGGED\s+)?(TABLE|FUNCTION)\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?([a-z_][a-z0-9_]*)/i',
                $sql, $m, PREG_SET_ORDER);
            foreach ($m as [, $kind, $id]) {
                $out[strtolower($kind)][] = strtolower($id);
            }
        }
        return array_map(static fn(array $l) => array_values(array_unique($l)), $out);
    }

    /** Kaldırma isteğiyle birlikte çağrılır: $with false ise önceki (yarım kalmış) silme isteği de düşer. */
    public static function request(string $name, bool $with): void
    {
        $all = (array) (Settings::get(self::KEY) ?? []);
        unset($all[$name]);
        if ($with) {
            $all[$name] = self::owned($name) + ['at' => time()];
        }
        Settings::set(self::KEY, (object) $all);
    }
}
