<?php
/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

declare(strict_types=1);

namespace Ankamon\Core;

/**
 * Şu an kendi işletim sistemi dışında bir sistemle açık cihazlar (genel kanca; çekirdek eklentiyi adıyla bilmez). Böyle bir cihaz
 * ağda açık görünür ama yönetim servisi yoktur; «Yönetilebilir» hücresi «Hayır (anahtar)» yazıp anahtar sorunu varmış gibi
 * gösteriyordu (kullanıcı isteği 2026-12-30: ağdan açılmış Clonezilla). Eklenti backend/boot.php'den kaydeder:
 *
 *   ForeignSystem::add(static fn(): array => ['<mac>' => ['text' => 'ağdan kurulumda', 'hint' => '…']]);
 *
 * text: parantezde yazacak kısa neden; hint: hücrenin ipucu. İşlev yalnız eklenti etkinken ve liste başına bir kez çağrılır;
 * gruplarla sınırlı kullanıcının veritabanı rolüyle çalışır.
 */
final class ForeignSystem
{
    /** @var list<array{ext: string, find: callable(): array<string, array{text: string, hint: string}>}> */
    private static array $sources = [];

    /** @param callable(): array<string, array{text: string, hint: string}> $find MAC → neden */
    public static function add(callable $find): void
    {
        self::$sources[] = ['ext' => JobTypes::$loading, 'find' => $find];
    }

    /**
     * Cihaz satırlarına foreign_system alanını ekler: {text, hint, ext: bildiren eklenti} ya da null. Eklentinin hatası cihaz listesini düşürmez.
     * @param list<array<string, mixed>> $rows mac ve wifi_mac alanlı satırlar  @return list<array<string, mixed>>
     */
    public static function mark(array $rows): array
    {
        $found = [];
        foreach (self::$sources as $source) {
            if ($source['ext'] !== '' && !Extensions::active($source['ext'])) {
                continue;
            }
            try {
                foreach (($source['find'])() as $mac => $why) {
                    $found[strtolower((string) $mac)] ??= ['text' => (string) $why['text'], 'hint' => (string) $why['hint'], 'ext' => $source['ext']];
                }
            } catch (\Throwable $e) {
                error_log('ForeignSystem ' . $source['ext'] . ': ' . $e->getMessage());
            }
        }
        return array_map(static fn(array $row): array => ['foreign_system' => $found[strtolower((string) ($row['mac'] ?? ''))]
            ?? $found[strtolower((string) ($row['wifi_mac'] ?? ''))] ?? null] + $row, $rows);
    }
}
