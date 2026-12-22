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
 * İstemciyi kaldır (kullanıcı isteği 2026-12-10; göç 096): cihazdan kaldırılabilecek Ankamon izlerinin listesi —
 * platforms/client-unenroll/items.json + ETKİN eklentilerin ext/<ad>/client-unenroll/items.json'u. Worker
 * executor/client_unenroll.py aynı dosyaları aynı kurallarla okur: madde bir ailede yalnız betiği varsa vardır
 * (<id>.sh / <id>.ps1 / <id>.macos.sh önce çekirdek dizinde, sonra etkin eklentide); 'action' verilmiş madde o hazır işlemin
 * aile betiği olan ailelerde vardır. Eklentinin çekirdek kimlikle verdiği madde yeni madde değildir, yalnız hints'i eklenir.
 * Çekirdek eklentiyi adıyla bilmez (eklenti kancası: dizin adı).
 */
final class ClientUnenrollItems
{
    public const JOB_TYPE = 'client_unenroll';

    /** Katılımdan önce var olduğu bildirilebilen bileşenler (devices.preexisting; items.json keep_preexisting maddelerinin kimlikleri). */
    public const PREEXISTING = ["service", "screen_program"];

    public static function dir(): string
    {
        $base = getenv('PLATFORMS_DIR') ?: dirname(getenv('ACTIONS_DIR') ?: '/app/actions') . '/platforms';
        return $base . '/client-unenroll';
    }

    /** @return list<array<string,mixed>> maddeler: önce 'remote', sonra 'final'; kendi içinde order sırasıyla */
    public static function all(): array
    {
        $items = [];
        $data = json_decode((string) @file_get_contents(self::dir() . '/items.json'), true);
        foreach ((array) ($data['items'] ?? []) as $it) {
            if (is_array($it) && (string) ($it['id'] ?? '') !== '') {
                $items[(string) $it['id']] = $it;
            }
        }
        foreach (glob(Extensions::dir() . '/*/client-unenroll/items.json') ?: [] as $file) {
            $ext = basename(dirname($file, 2));
            if (!Extensions::active($ext)) {
                continue;
            }
            $extra = json_decode((string) @file_get_contents($file), true);
            foreach ((array) ($extra['items'] ?? []) as $it) {
                if (!is_array($it) || (string) ($it['id'] ?? '') === '') {
                    continue;
                }
                $id = (string) $it['id'];
                if (!isset($items[$id])) {
                    $items[$id] = $it + ['ext' => $ext];
                } else {
                    $items[$id]['hints'] = (array) ($items[$id]['hints'] ?? []) + (array) ($it['hints'] ?? []);
                }
            }
        }
        $list = array_values($items);
        usort($list, static fn(array $a, array $b): int =>
            [($a['phase'] ?? '') === 'final', (int) ($a['order'] ?? 0), (string) $a['id']]
            <=> [($b['phase'] ?? '') === 'final', (int) ($b['order'] ?? 0), (string) $b['id']]);
        return $list;
    }

    /** Ailenin madde betiği uzantısı: hazır işlem betiğinin adından ("run.sh" → ".sh", "run.macos.sh" → ".macos.sh"). */
    private static function suffix(string $family): ?string
    {
        $name = (string) (Platforms::catalog()['families'][$family]['script'] ?? '');
        return str_starts_with($name, 'run.') ? substr($name, 3) : null;
    }

    /** Maddenin bu ailedeki kendi betiği (çekirdek, yoksa etkin eklentinin aile eki); yoksa null. */
    public static function script(string $id, string $family): ?string
    {
        $suffix = self::suffix($family);
        if ($suffix === null || !preg_match('/^[a-z0-9_]+$/', $id)) {
            return null;
        }
        if (is_file(self::dir() . '/' . $id . $suffix)) {
            return self::dir() . '/' . $id . $suffix;
        }
        foreach (glob(Extensions::dir() . '/*/client-unenroll/' . $id . $suffix) ?: [] as $file) {
            if (Extensions::active(basename(dirname($file, 2)))) {
                return $file;
            }
        }
        return null;
    }

    /** @param array<string,mixed> $item */
    public static function supports(array $item, string $family): bool
    {
        if ((string) ($item['action'] ?? '') !== '') {
            $dir = (getenv('ACTIONS_DIR') ?: '/app/actions') . '/' . basename((string) $item['action']);
            return Platforms::actionScript($dir, $family) !== null;
        }
        return self::script((string) $item['id'], $family) !== null;
    }

    /**
     * Onay penceresinin listesi: verilen ailelerden en az birinde bulunan maddeler, her birinin ailesi ve aileye göre ipucu.
     * @param list<string> $families
     * @return list<array<string,mixed>>
     */
    public static function forFamilies(array $families): array
    {
        $out = [];
        foreach (self::all() as $it) {
            $fams = array_values(array_filter($families, static fn(string $f): bool => self::supports($it, $f)));
            if (!$fams) {
                continue;
            }
            $hints = [];
            foreach ($fams as $f) {
                $hints[$f] = (string) ($it['hints'][$f] ?? ($it['hint'] ?? ''));
            }
            $out[] = [
                'id' => (string) $it['id'],
                'title' => (string) ($it['title'] ?? $it['id']),
                'hints' => $hints,
                'families' => $fams,
                'default' => (bool) ($it['default'] ?? false),
                'warn' => (bool) ($it['warn'] ?? false),
                'final' => ($it['phase'] ?? '') === 'final',
                'keep_preexisting' => (bool) ($it['keep_preexisting'] ?? false),
            ];
        }
        return $out;
    }

    /**
     * Açık yeniden ekleme (katılım isteğinin onayı — otomatik onay dahil, Cihaz ekle, varlığa uzak bağlantı bilgisi): cihazın
     * kablolu ya da Wi-Fi MAC'i «İstemciyi kaldır» ile çıkarılmışsa engel kalkar (göç 096 device_unenrolled). Kayıt silinmez,
     * yeniden eklenme anı ve ekleyen yazılır. Cihaz kaydı var olduktan sonra çağrılır.
     */
    public static function readmit(int $deviceId, string $by): void
    {
        Db::exec(
            'UPDATE device_unenrollments u SET readmitted_at = now(), readmitted_by = ?
               FROM devices d
              WHERE d.id = ? AND u.readmitted_at IS NULL
                AND (u.mac IN (d.mac, d.wifi_mac) OR u.wifi_mac IN (d.mac, d.wifi_mac))',
            [$by, $deviceId]
        );
    }

    /** Bilinen bütün madde kimlikleri (zamanlanmış «İstemciyi kaldır» sıfır-iz kaldırmada tümünü seçer). */
    public static function allIds(): array
    {
        return array_values(array_map(static fn(array $it): string => (string) $it['id'], self::all()));
    }

    /**
     * Görev parametreleri (JobsApi::spec): items — bilinen madde kimlikleri; force — cihazdaki kaldırma tamamlanamasa da
     * (cihaza ulaşılamadı ya da bir madde başarısız) Ankamon'dan çıkar. all=true (zamanlanmış görev — kullanıcı isteği
     * 2026-12-22): bilinen bütün maddeler seçilir ve force açılır (sıfır iz); worker her maddeyi ailesine göre süzer.
     * @return array{items: list<string>, force: bool}
     */
    public static function jobParams(Request $request): array
    {
        if ($request->input('all') === true) {
            return ['items' => self::allIds(), 'force' => true];
        }
        $raw = $request->input('items', []);
        if (!is_array($raw)) {
            throw ApiError::badRequest('Kaldırılacak maddeler liste olmalı.');
        }
        $items = array_values(array_unique(array_map('strval', $raw)));
        $unknown = array_diff($items, array_map(static fn(array $it): string => (string) $it['id'], self::all()));
        if ($unknown) {
            throw ApiError::badRequest('Bilinmeyen madde: ' . implode(', ', $unknown));
        }
        return ['items' => $items, 'force' => $request->input('force') === true];
    }
}
