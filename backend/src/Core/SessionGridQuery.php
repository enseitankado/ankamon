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
 * Oturumlar / Hareketler / Sohbet geçmişi grid'lerinin sunucu tarafı sayfalama, süzme ve sıralaması
 * (arayüz: ui.table.ServerGrid). Süzgeç eşleşmesi arayüzdeki Base.filterMatch ile aynıdır: "|" ile ayrılmış
 * terimlerden biri tutarsa satır kalır; tırnaklı terim tam eşleşme, tırnaksız terim "içerir".
 *
 * İstek: size, page (0'dan), sort, dir (asc|desc), f (JSON {sütun: metin}), tz, device_ids ("1,2": varlık grubu);
 * facet=<sütun> hazır değer listesi, ids=1 süzgece uyan bütün kimlikler, all=1 bütün satırlar (dışa aktarma).
 *
 * Sütun tanımı: ['text' => ekranda görünen metnin SQL ifadesi, 'order' => sıralama ifadeleri (yoksa text),
 * 'time' => ham timestamptz (tam gün/ay süzgeci indeksli aralığa çevrilir), 'codes' => [kod sütunu, [kod => etiket]]].
 * İfadeler kaynağın takma adı `g` üzerinden yazılır.
 */
final class SessionGridQuery
{
    public const MAX_ROWS = 20000;
    private const MAX_PAGE_SIZE = 1000;

    private array $where = [];
    private array $whereArgs = [];

    /** @param array<string,array> $columns @param list<string> $cacheTables */
    public function __construct(
        private string $source,
        private array $sourceArgs,
        private array $columns,
        private array $cacheTables
    ) {
    }

    /** Arayüzün saat dilimi (tarih sütunları ekranda o dilimle yazılır); tanınmıyorsa sunucununki. SQL'e gömülür. */
    public static function timeZone(Request $request): string
    {
        $tz = (string) $request->query('tz', '');
        if (!in_array($tz, \DateTimeZone::listIdentifiers(), true)) {
            $tz = date_default_timezone_get();
        }
        return "'" . str_replace("'", "''", $tz) . "'";
    }

    public static function dateText(string $expr, string $tz): string
    {
        return "to_char($expr AT TIME ZONE $tz, 'DD.MM.YYYY HH24:MI:SS')";
    }

    public function filter(string $sql, array $args = []): self
    {
        $this->where[] = $sql;
        array_push($this->whereArgs, ...$args);
        return $this;
    }

    /** Sol menüde bir varlık grubunun altında açılan sayfa: yalnız o cihazlar. */
    public function deviceScope(Request $request, string $column = 'g.device_id'): self
    {
        $raw = (string) $request->query('device_ids', '');
        if ($raw === '') {
            return $this;
        }
        $ids = array_map('intval', explode(',', $raw));
        return $this->filter("$column = ANY (?::int[])", ['{' . implode(',', $ids) . '}']);
    }

    /**
     * @param string $select  satırlarda dönecek sütunlar (g.* üzerinden)
     * @param string $tie     sıralama eşitliğini bozan sütunlar ("g.id" — yön $dir ile birlikte uygulanır)
     */
    public function respond(Request $request, string $select, string $defaultSort, string $tie = 'g.id'): array
    {
        $tz = self::timeZone($request);
        $facet = (string) $request->query('facet', '');
        [$where, $args] = $this->conditions($request, $tz, $facet);
        $from = "FROM ({$this->source}) g" . ($where ? ' WHERE ' . implode(' AND ', $where) : '');
        $args = [...$this->sourceArgs, ...$args];

        if ($facet !== '') {
            if (!isset($this->columns[$facet])) {
                throw ApiError::badRequest('Geçersiz sütun.');
            }
            $expr = $this->columns[$facet]['text'];
            $sql = "SELECT coalesce(($expr)::text, '') AS v, count(*) AS n $from GROUP BY 1 ORDER BY 1 LIMIT 500";
            return ['values' => SessionGridCache::remember($this->cacheTables, $sql . json_encode($args), fn() => Db::all($sql, $args))];
        }
        if ($request->query('ids') === '1') {
            return ['ids' => array_column(Db::all("SELECT g.id $from", $args), 'id')];
        }

        $sort = (string) $request->query('sort', '');
        $sort = isset($this->columns[$sort]) ? $sort : $defaultSort;
        $dir = $request->query('dir') === 'asc' ? 'ASC' : 'DESC';
        $order = [];
        foreach ([...($this->columns[$sort]['order'] ?? [$this->columns[$sort]['text']]), ...explode(',', $tie)] as $expr) {
            $order[] = trim($expr) . " $dir";
        }
        $rowsSql = "SELECT $select $from ORDER BY " . implode(', ', $order);

        $count = "SELECT count(*) $from";
        $total = (int) SessionGridCache::remember($this->cacheTables, $count . json_encode($args), fn() => (int) Db::value($count, $args));

        if ($request->query('all') === '1') {
            return ['rows' => Db::all($rowsSql . ' LIMIT ' . self::MAX_ROWS, $args), 'total' => $total, 'page' => 0];
        }
        $size = $request->queryInt('size', 100, 1, self::MAX_PAGE_SIZE);
        $page = $request->queryInt('page', 0, 0, 10000000);
        $page = min($page, max(0, (int) ceil($total / $size) - 1));
        return [
            'rows' => Db::all("$rowsSql LIMIT $size OFFSET " . ($page * $size), $args),
            'total' => $total,
            'page' => $page,
        ];
    }

    /** @return array{0:list<string>,1:list<mixed>} */
    private function conditions(Request $request, string $tz, string $skipColumn): array
    {
        $where = $this->where;
        $args = $this->whereArgs;
        $filters = json_decode((string) $request->query('f', ''), true);
        foreach (is_array($filters) ? $filters : [] as $id => $text) {
            if (!isset($this->columns[$id]) || $id === $skipColumn || !is_string($text) || trim($text) === '') {
                continue;
            }
            $any = [];
            foreach (explode('|', trim($text)) as $term) {
                $term = trim($term);
                if ($term !== '') {
                    [$sql, $termArgs] = $this->term($this->columns[$id], $term, $tz);
                    $any[] = $sql;
                    array_push($args, ...$termArgs);
                }
            }
            $where[] = $any ? '(' . implode(' OR ', $any) . ')' : 'FALSE';
        }
        return [$where, $args];
    }

    /** @return array{0:string,1:list<mixed>} */
    private function term(array $column, string $term, string $tz): array
    {
        $exact = strlen($term) >= 2 && $term[0] === '"' && str_ends_with($term, '"');
        $value = $exact ? substr($term, 1, -1) : $term;

        if (isset($column['codes'])) {
            [$codeColumn, $labels] = $column['codes'];
            $needle = self::fold($value);
            $codes = array_keys(array_filter($labels, fn($label) => $exact
                ? self::fold($label) === $needle : str_contains(self::fold($label), $needle)));
            return $codes
                ? ["$codeColumn IN (" . implode(',', array_fill(0, count($codes), '?')) . ')', $codes]
                : ['FALSE', []];
        }
        // "18.12.2026" ya da "12.2026" metnin yalnız tarih başında/ortasında geçebilir: indeksli zaman aralığı.
        if (!$exact && isset($column['time']) && preg_match('/^(?:(\d\d)\.)?(\d\d)\.(20\d\d)$/', $value, $m)
            && checkdate((int) $m[2], (int) ($m[1] ?: 1), (int) $m[3])) {
            $day = sprintf('%s-%s-%s', $m[3], $m[2], $m[1] ?: '01');
            $step = $m[1] ? '1 day' : '1 month';
            return [
                "({$column['time']} >= (?::timestamp AT TIME ZONE $tz) AND {$column['time']} < ((?::timestamp + interval '$step') AT TIME ZONE $tz))",
                [$day, $day],
            ];
        }
        $expr = "({$column['text']})::text";
        if ($exact) {
            return $value === ''
                ? ["coalesce($expr, '') = ''", []]
                : ["ankamon_grid_fold($expr) = ankamon_grid_fold(?)", [$value]];
        }
        return ["ankamon_grid_fold($expr) LIKE ankamon_grid_fold(?)", ['%' . addcslashes($value, '%_\\') . '%']];
    }

    private static function fold(string $text): string
    {
        return str_replace("\u{0307}", '', mb_strtolower(strtr($text, ['I' => 'i', 'İ' => 'i', 'ı' => 'i'])));
    }
}
