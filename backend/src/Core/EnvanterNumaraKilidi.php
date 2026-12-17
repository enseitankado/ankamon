<?php
/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

declare(strict_types=1);

namespace Ankamon\Core;

/**
 * Envanter numara kilitleri (kullanıcı isteği 2026-12-17; göç 115): demirbaş ve tesis envanter numaraları tesisin tamamında
 * kilitlenir. Kilitliyken dolu numara hiçbir yoldan değişmez; zorlama veritabanı tetikleyicilerindedir (devices, net_devices;
 * eklentiler kendi tablolarına aynı işlevlerle tetikleyici koyar), bu sınıf durumu okur, kilidi değiştirir ve reddi iletiye
 * çevirir. Kilidi açıp kapatan arayüz Mimari ▸ Dosya şerididir (uç eklentide, yetkisi "mimari.edit").
 */
final class EnvanterNumaraKilidi
{
    public const DEMIRBAS_NO = 'demirbas_no';
    public const TESIS_ENVANTER_NO = 'tesis_envanter_no';
    private const SQLSTATE = 'AK423';

    /**
     * Kilitlerin durumu: kilit adı → {kilitli, degistiren (boş: eski bina ayarından devralındı), degisti (epoch; hiç
     * değişmediyse null)}. kilitli, yürürlükteki değerdir (Mimari kapalıysa kilit sayılmaz).
     * @return array<string, array{kilitli: bool, degistiren: string, degisti: ?int}>
     */
    public static function durum(): array
    {
        $out = [];
        foreach (Db::all('SELECT kilit, envanter_numarasi_kilitli(kilit) AS kilitli, degistiren,
                                 extract(epoch FROM degisti)::bigint AS degisti FROM envanter_numara_kilitleri') as $r) {
            $out[(string) $r['kilit']] = [
                'kilitli'    => (bool) $r['kilitli'],
                'degistiren' => (string) $r['degistiren'],
                'degisti'    => $r['degisti'] === null ? null : (int) $r['degisti'],
            ];
        }
        return $out;
    }

    public static function kilitli(string $kilit): bool
    {
        return (bool) Db::value('SELECT envanter_numarasi_kilitli(?)', [$kilit]);
    }

    /** Kilidi kapatır ya da açar. Zaten istenen durumdaysa kayıt (kim, ne zaman) değişmez. */
    public static function ayarla(string $kilit, bool $kilitli, array $user, Request $request): void
    {
        if (!in_array($kilit, [self::DEMIRBAS_NO, self::TESIS_ENVANTER_NO], true)) {
            throw ApiError::badRequest('Böyle bir numara kilidi yok.');
        }
        $degisen = Db::exec(
            'INSERT INTO envanter_numara_kilitleri AS k (kilit, kilitli, degistiren, degisti) VALUES (?, ?, ?, now())
             ON CONFLICT (kilit) DO UPDATE SET kilitli = EXCLUDED.kilitli, degistiren = EXCLUDED.degistiren, degisti = now()
             WHERE k.kilitli IS DISTINCT FROM EXCLUDED.kilitli',
            [$kilit, $kilitli, (string) $user['username']]);
        if ($degisen > 0) {
            Audit::log($user, $request, $kilitli ? 'envanter.kilitle' : 'envanter.kilit_ac', $kilit);
        }
    }

    /** Kilit yüzünden reddeden eklenti kodu için: veritabanındakiyle aynı ileti (423). */
    public static function reddet(string $kilit): never
    {
        try {
            Db::value('SELECT envanter_numara_kilidi_ret(?)', [$kilit]);
        } catch (\PDOException $e) {
            throw new ApiError(423, self::ihlalIletisi($e) ?? 'Envanter numaraları kilitli.', ['kilit' => $kilit]);
        }
        throw new ApiError(423, 'Envanter numaraları kilitli.', ['kilit' => $kilit]);
    }

    /** Tetikleyicinin reddi mi? Öyleyse kullanıcıya gösterilecek ileti, değilse null. */
    public static function ihlalIletisi(\Throwable $e): ?string
    {
        if (!$e instanceof \PDOException || ($e->errorInfo[0] ?? $e->getCode()) !== self::SQLSTATE) {
            return null;
        }
        // "ERROR:  <ileti>\nDETAIL:  <kilit>\nCONTEXT: …" → yalnız ileti
        $ham = (string) ($e->errorInfo[2] ?? $e->getMessage());
        return preg_match('/ERROR:\s+(.+)/u', $ham, $m) ? trim($m[1]) : 'Envanter numaraları kilitli.';
    }
}
