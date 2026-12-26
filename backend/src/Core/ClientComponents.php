<?php
/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

declare(strict_types=1);

namespace Ankamon\Core;

/**
 * İstemci bileşen kataloğu (kullanıcı isteği 2026-12-21: «istemciye kurulan her parçanın sürümü kolay ve hızlı tespit edilsin»).
 * Çekirdekte platforms/client-components.json, etkin eklentide ext/<ad>/client-components.json; worker ankamon/executor/components.py
 * aynı dosyaları okur (cihaza sürüm izi yazar, bilgi kartında izleri toplar). Burada: katılım betiğinin sürüm yer tutucuları ve
 * God mode ▸ İstemci sekmesinin okuduğu liste. Biçim: platforms/README.md «İstemci bileşenleri».
 */
final class ClientComponents
{
    /** @return list<array<string,mixed>> bileşenler (her birine "source": "core" | eklenti adı); etkin olmayan eklentininkiler yok */
    public static function all(): array
    {
        $dir = getenv('PLATFORMS_DIR') ?: dirname(getenv('ACTIONS_DIR') ?: '/app/actions') . '/platforms';
        $files = ['core' => $dir . '/client-components.json'];
        foreach (glob(Extensions::dir() . '/*/client-components.json') ?: [] as $file) {
            $name = basename(dirname($file));
            if (Extensions::active($name)) {
                $files[$name] = $file;
            }
        }
        $out = [];
        foreach ($files as $source => $file) {
            $data = json_decode((string) @file_get_contents($file), true);
            foreach ((array) ($data['components'] ?? []) as $c) {
                if (is_array($c) && preg_match('/^[a-z0-9][a-z0-9._-]{0,63}$/', (string) ($c['id'] ?? '')) && !empty($c['platform'])) {
                    $out[] = $c + ['source' => $source];
                }
            }
        }
        return $out;
    }

    /** @return list<array<string,mixed>> bu ailenin bileşenleri */
    public static function forFamily(string $family): array
    {
        return array_values(array_filter(self::all(), static fn(array $c): bool => $c['platform'] === $family));
    }

    /** Bu ailenin katılım bileşeni (id "katilim"); yoksa null. */
    public static function enrollComponent(string $family): ?array
    {
        foreach (self::forFamily($family) as $c) {
            if ($c['id'] === 'katilim') {
                return $c;
            }
        }
        return null;
    }

    /**
     * Cihaz katılım betiğiyle istemci oldu: betiğin sürümü cihaz kaydına yazılır (kullanıcı isteği 2026-12-27 — Varlıklar, varlık
     * grupları ve Cihaz ayrıntıları ▸ «İstemci sürümü»). Betik aynı izi cihaza da bırakır, ama Ankamon onu ancak bilgi kartı
     * toplanınca okuyordu: yeni eklenen ya da güncellenen istemcinin sürümü günlerce boş ya da eski görünüyordu. Bilgi kartı
     * toplanınca cihazdaki iz bunun yerine geçer (worker executor/components.py ile aynı biçim).
     */
    public static function recordEnroll(int $deviceId, string $family): void
    {
        $c = self::enrollComponent($family);
        if ($c === null) {
            return;
        }
        $mark = json_encode(['version' => (int) ($c['version'] ?? 0), 'date' => $c['date'] ?? null, 'installed_at' => time()]);
        Db::exec(
            "UPDATE devices SET facts = COALESCE(facts, '{}'::jsonb) || jsonb_build_object('components', jsonb_build_object(
                 'marks', COALESCE(facts->'components'->'marks', '{}'::jsonb) || jsonb_build_object('katilim', ?::jsonb),
                 'third', COALESCE(facts->'components'->'third', '{}'::jsonb)))
              WHERE id = ?",
            [$mark, $deviceId]
        );
    }

    /**
     * Katılım betiğinin yer tutucuları: betik başarıyla bitince cihaza «sürüm|tarih|kurulma anı» izini yazar
     * (Linux /var/lib/ankamon/bilesenler/katilim, Windows HKLM\SOFTWARE\Ankamon\Bilesenler katilim).
     * @return array<string,string>
     */
    public static function enrollPlaceholders(string $family): array
    {
        $c = self::enrollComponent($family);
        // Katılımın yanında kurduğu öteki bileşenler için (ör. Windows'ta log istemcisi): "kimlik=sürüm|tarih" boşlukla ayrılmış.
        $all = [];
        foreach (self::forFamily($family) as $x) {
            $all[] = $x['id'] . '=' . (int) ($x['version'] ?? 0) . '|' . (preg_match('/^\d{4}-\d\d-\d\d$/', (string) ($x['date'] ?? '')) ? $x['date'] : '');
        }
        return [
            '__ANKAMON_BILESEN_SURUM__' => $c !== null ? (string) (int) ($c['version'] ?? 0) : '0',
            '__ANKAMON_BILESEN_TARIH__' => $c !== null && preg_match('/^\d{4}-\d\d-\d\d$/', (string) ($c['date'] ?? '')) ? (string) $c['date'] : '',
            '__ANKAMON_BILESEN_TUMU__' => implode(' ', $all),
        ];
    }
}
