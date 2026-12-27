<?php
// SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
// SPDX-License-Identifier: AGPL-3.0-or-later

declare(strict_types=1);

namespace Ankamon\Core;

/**
 * İstemcilere dağıtılan Ankamon anahtarının açıklaması (kullanıcı kararı 2026-12-27): «ankamon:<ad>:<kimlik>». Sonradan gelen Ankamon,
 * istemciyi hangi Ankamon'un yönettiğini buradan okur (worker ankamon/ssh_trust.py public_key ile aynı biçim). Kimlik anahtarın kendi
 * özetinden gelir: bilgisayar adı değişse de aynıdır, yedekten aynı anahtarla dönen sunucu aynı Ankamon sayılır. Bu biçimden önceki
 * sürümler yalnız «ankamon» yazıyordu; karşılaştırma bu yüzden hep anahtar gövdesiyle yapılır, açıklamayla değil.
 */
final class AnkamonKeyLabel
{
    /** «ssh-ed25519 AAAA… <eski açıklama>» → açıklaması ad ve kimlik taşıyan satır; anahtar okunamazsa ''. */
    public static function stamp(string $line, ?string $name): string
    {
        $p = preg_split('/\s+/', trim($line)) ?: [];
        $raw = base64_decode($p[1] ?? '', true);
        if ($raw === false || $raw === '') {
            return '';
        }
        return "{$p[0]} {$p[1]} ankamon:" . ($name ?? 'ankamon') . ':' . substr(hash('sha256', $raw), 0, 8);
    }

    /**
     * Katılım betiğinin bildirdiği başka Ankamon'lar (olgu «baska»: açıklamalar, virgüllü) → kullanıcıya gösterilecek adlar.
     * @return list<string>
     */
    public static function names(string $others): array
    {
        $out = [];
        foreach (explode(',', $others) as $c) {
            if (preg_match('/^\s*ankamon(?::([A-Za-z0-9._-]+):[0-9a-f]{8})?\s*$/', $c, $m)) {
                $out[$m[1] ?? 'başka bir Ankamon'] = true;
            }
        }
        return array_map('strval', array_keys($out));
    }
}
