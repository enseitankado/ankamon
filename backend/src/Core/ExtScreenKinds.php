<?php
/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

declare(strict_types=1);

namespace Ankamon\Core;

/**
 * Eklentilerin ekran köprüsünden (/screen/ws/<tür>/<cihaz>) geçen ama cihaz ekranı göstermeyen akışları (yetki denetimi 2026-12-24).
 * Eklenti ext/<ad>/screen-kinds.json'da bildirir: {"<tür>": {"feature": "<yetki>", "consent": false}}. Böyle bir akış "screen" yerine
 * KENDİ yetkisini ister; eskiden eklentinin yetkisi "screen"i de gerektirdiğinden, yalnız eklentiyi kullanması istenen kişi
 * bütün cihazların ekranını da izleyebiliyordu. Bildirilmeyen tür (kamera, mikrofon…) "screen" ister. Worker'daki eşi: ankamon/ext.py
 * screen_kinds().
 *
 * "runs_while_locked": true — akış Ankamon oturumu KİLİTLİYKEN de sürer (kullanıcı isteği 2026-12-29: uzun süren ölçüm kilit ekranında
 * kesilmesin). Bildirilmezse kilitliyken reddedilir. Yalnız el sıkışmaya izin verir: ekran köprüsü kilitli oturumda ancak kilitlenmeden
 * önce açılmış cihazın bağlantısını yeniler, yenisini açmaz (worker ankamon/session_lock_guard.py).
 */
final class ExtScreenKinds
{
    /** @return ?array{feature: string, consent: bool, runs_while_locked: bool} */
    public static function get(string $kind): ?array
    {
        if ($kind === '') {
            return null;
        }
        foreach (glob(Extensions::dir() . '/*/screen-kinds.json') ?: [] as $file) {
            $spec = (json_decode((string) @file_get_contents($file), true) ?: [])[$kind] ?? null;
            if (is_array($spec) && is_string($spec['feature'] ?? null) && $spec['feature'] !== ''
                && Extensions::active(basename(dirname($file)))) {
                return ['feature' => $spec['feature'], 'consent' => ($spec['consent'] ?? true) !== false,
                    'runs_while_locked' => ($spec['runs_while_locked'] ?? false) === true];
            }
        }
        return null;
    }

    /** Vekile giden adresin türü: /screen/ws/<tür>/<cihaz>; türsüzse (canlı ekran) boş. */
    public static function kindOf(string $path): string
    {
        return preg_match('#^/screen/ws/([a-z]+)/#', $path, $m) === 1 ? $m[1] : '';
    }
}
