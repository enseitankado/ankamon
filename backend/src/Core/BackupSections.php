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
 * Sistem ▸ Yedekler ▸ «Yedekte neler var?» (kullanıcı isteği 2026-12-29): çekirdek ve her eklenti için verisi son yedek noktasında mı, tek
 * başına geri getirilebilir mi. Eklenti ne tuttuğunu ext/<ad>/backup.json ile bildirir (biçimi: ext/README.md; denetimi:
 * scripts/ankamon-yedek-bildirimi-denetimi.py; geri getiren: worker/ankamon/restorepoint/extdata.py).
 */
final class BackupSections
{
    /** @return array<string,array{tables:list<string>, dirs:list<string>, after:list<string>}> */
    public static function manifests(): array
    {
        $out = [];
        foreach (array_keys(Extensions::all()) as $name) {
            $raw = @file_get_contents(Extensions::dir() . "/$name/backup.json");
            $m = $raw === false ? null : json_decode($raw, true);
            if (is_array($m)) {
                $out[$name] = array_map(static fn($v) => is_array($v) ? array_values(array_map('strval', $v)) : [],
                    ['tables' => $m['tables'] ?? [], 'dirs' => $m['dirs'] ?? [], 'after' => $m['after'] ?? []]);
            }
        }
        return $out;
    }

    /**
     * @param list<array<string,mixed>> $points yedek noktaları (yeniden eskiye)
     * @return list<array{key:string, title:string, bytes:int, at:?int, state:string, notes:list<string>, with:list<string>}>
     *   state: ok (tek başına da döner) | whole (yalnız «Her şey» ile) | partial (bir kısmı bilerek yedek dışı) | empty (veri tutmuyor) | none (yedek yok)
     */
    public static function all(array $points): array
    {
        $good = array_values(array_filter($points, static fn($p) => !empty($p['saglam'])))[0] ?? null;
        $manifests = self::manifests();
        $excluded = [];
        foreach (DataStores::extExcluded() as $path => [$why]) {
            if (is_dir("/data/$path")) {
                $excluded[explode('/', $path)[1] ?? ''][] = $why;
            }
        }
        $sizes = self::sizes(array_merge(...array_values(array_column($manifests, 'tables')) ?: [[]]));
        $rows = [[
            'key' => '', 'title' => 'Ankamon', 'bytes' => (int) ($good['boyut'] ?? 0), 'at' => $good['alindi'] ?? null,
            'state' => $good ? 'ok' : 'none', 'notes' => [], 'with' => [],
        ]];
        foreach (Extensions::all() as $name => $ext) {
            $m = $manifests[$name] ?? null;
            $has = $m !== null && ($m['tables'] || $m['dirs']);
            $included = $good !== null && in_array($name, $good['eklentiler'] ?? [], true);
            $rows[] = [
                'key' => $name,
                'title' => $ext['title'],
                'bytes' => $m === null ? 0 : array_sum(array_intersect_key($sizes, array_flip($m['tables']))),
                'at' => $included ? $good['alindi'] : null,
                'state' => match (true) {
                    $m === null => 'whole',
                    !$has && empty($excluded[$name]) => 'empty',
                    !$included => 'none',
                    !empty($excluded[$name]) => 'partial',
                    default => 'ok',
                },
                'notes' => $excluded[$name] ?? [],
                // Birlikte dönenler: kayıtları buna bağlı eklentiler (worker extdata.group ile aynı kural).
                'with' => array_values(array_map(static fn($n) => Extensions::all()[$n]['title'],
                    array_keys(array_filter($manifests, static fn($o) => in_array($name, $o['after'], true))))),
                'restorable' => $has,
            ];
        }
        return $rows;
    }

    /** @param list<string> $tables @return array<string,int> tablo → diskte kapladığı yer (olmayan tablo atlanır) */
    private static function sizes(array $tables): array
    {
        if (!$tables) {
            return [];
        }
        $rows = Db::all("SELECT relname, pg_total_relation_size(oid) AS bytes FROM pg_class
                         WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname IN (" . implode(',', array_fill(0, count($tables), '?')) . ')', $tables);
        return array_map('intval', array_column($rows, 'bytes', 'relname'));
    }
}
