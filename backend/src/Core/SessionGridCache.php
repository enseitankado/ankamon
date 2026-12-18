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
 * Oturum grid'lerinin sayım ve değer listesi önbelleği (dosya; sys_get_temp_dir altında).
 * Anahtar: sorgu + bağlanan değerler + bağlantının varlık grubu kapsamı + tabloların revizyon damgası (göç 116).
 * Damga işlem onaylanmadan ilerleyebildiği için kayıtlar ayrıca TTL saniye sonra bayatlar.
 */
final class SessionGridCache
{
    private const TTL = 60;

    /** @param list<string> $tables revizyonu izlenen tablolar @param callable():mixed $compute */
    public static function remember(array $tables, string $key, callable $compute): mixed
    {
        $parts = ["current_user"];
        foreach (['dev_r', 'net_r', 'ip_r', 'host_r'] as $set) {
            $parts[] = "coalesce(current_setting('ankamon.scope_$set', true), '')";
        }
        foreach ($tables as $table) {
            $parts[] = "(SELECT last_value::text || is_called::text FROM grid_rev_$table)";
        }
        $stamp = Db::value('SELECT concat_ws(chr(31), ' . implode(', ', $parts) . ')');

        $dir = sys_get_temp_dir() . '/ankamon-grid-cache';
        if (!is_dir($dir) && !@mkdir($dir, 0700) && !is_dir($dir)) {
            return $compute();
        }
        $file = $dir . '/' . hash('sha256', $stamp . "\0" . $key);
        if (is_file($file) && time() - (int) filemtime($file) < self::TTL) {
            $cached = json_decode((string) file_get_contents($file), true);
            if (is_array($cached) && array_key_exists('v', $cached)) {
                return $cached['v'];
            }
        }
        $value = $compute();
        $tmp = $file . '.' . getmypid();
        if (@file_put_contents($tmp, json_encode(['v' => $value], JSON_UNESCAPED_UNICODE)) !== false) {
            @rename($tmp, $file);
        }
        if (random_int(1, 50) === 1) {
            foreach (glob($dir . '/*') ?: [] as $old) {
                if (time() - (int) @filemtime($old) > self::TTL) {
                    @unlink($old);
                }
            }
        }
        return $value;
    }
}
