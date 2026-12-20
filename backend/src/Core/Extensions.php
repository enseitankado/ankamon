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
 * Yüklü eklentiler (ext/<ad>/) ve ayarları. Çekirdek hiçbir eklentiyi adıyla bilmez: her şey
 * EXT_DIR taramasından gelir (bkz. ext/README.md, backend/public/index.php EXT_DIR).
 *
 * Bir eklenti yapılandırılabilir ayarlarını isteğe bağlı bir ext/<ad>/extension.json ile bildirir:
 *   {"title": "...", "description": "...", "settings": [ <action.json "params" biçimi> ]}
 * Şema actions/<kimlik>/action.json "params" ile aynıdır; böylece arayüzde ankamon.ui.Form ve
 * sunucuda Core\Actions::values doğrulaması yeniden kullanılır. Değerler settings tablosunda
 * "ext.<ad>.<key>" anahtarlarıyla durur; eklentiler kendi kodundan Extensions::setting(...) ile okur.
 */
final class Extensions
{
    public static function dir(): string
    {
        return getenv('EXT_DIR') ?: '/opt/ankamon/ext';
    }

    /**
     * Yüklü eklentiler: ad → {name, title, description, version, settings:[şema]}.
     * extension.json yoksa eklenti yine listelenir (settings boş = "ayarı yok").
     * @return array<string,array<string,mixed>>
     */
    public static function all(): array
    {
        $out = [];
        foreach (glob(self::dir() . '/*', GLOB_ONLYDIR) ?: [] as $path) {
            $name = basename($path);
            $meta = self::json($path . '/extension.json');
            $manifest = self::json($path . '/frontend/Manifest.json');
            $settings = (isset($meta['settings']) && is_array($meta['settings'])) ? array_values($meta['settings']) : [];
            $stamp = self::json($path . '/.installed');
            $out[$name] = [
                'name' => $name,
                'title' => (string) ($meta['title'] ?? ($manifest['info']['name'] ?? $name)),
                'description' => (string) ($meta['description'] ?? ($manifest['info']['summary'] ?? '')),
                // Kart için (kullanıcı isteği 2026-12-12): extension.json "summary" = kısa açıklama (tek ya da iki cümle),
                // "badge" = kartın sol üstündeki rozetin yazısı (1–3 harf, ör. Antivirüs = AV). İkisi de eklentinin kendisinde
                // tanımlanır; yoksa arayüz açıklamanın ilk cümlesini / ad başharfini kullanır.
                'summary' => trim((string) ($meta['summary'] ?? '')),
                'badge' => mb_strtoupper(mb_substr(trim((string) ($meta['badge'] ?? '')), 0, 3)),
                'version' => (string) ($meta['version'] ?? ($manifest['info']['version'] ?? '')),
                'settings' => $settings,
                'author' => (string) ($meta['author'] ?? ($manifest['info']['authors'][0]['name'] ?? '')),
                // Yüklenme anı (ms): install.sh her derlemede dizine .installed damgası yazar (ilk görülme anı korunur);
                // damga yoksa (henüz yeniden derlenmemiş eski kurulum) dizinin değişiklik zamanı.
                'installed_at' => (int) ($stamp['installed_at'] ?? (int) @filemtime($path)) * 1000,
                'source' => (string) ($stamp['source'] ?? ''),
                'commit' => (string) ($stamp['commit'] ?? ''),
                'license_hint' => (string) ($meta['license'] ?? ''),
            ];
        }
        ksort($out);
        return $out;
    }

    /**
     * Eklenti etkin mi: kayıtlı "enabled" ayarı; hiç kaydedilmemişse eklentinin extension.json'da bildirdiği varsayılan, o da
     * yoksa etkin. Arayüzün sekme/menü kararı (/api/extensions/active) ve eklentinin hazır komutlarının kataloğa girmesi
     * (Core\Actions::all) aynı kuralı kullanır; worker karşılığı ankamon/ext.py enabled_default. Varsayılan önceden hiç
     * okunmuyordu: kaydedilmemiş ayarda çekirdek "etkin", eklentinin kendi denetimi "kapalı" diyordu (kullanıcı bildirimi
     * 2026-12-20: TiHA penceresi "durumu okunamadı" deyip boş açılıyordu).
     */
    public static function active(string $name): bool
    {
        return self::setting($name, 'enabled', self::param($name, 'enabled')['default'] ?? true) !== false;
    }

    /**
     * Eklenti kartı için ek bilgiler (Sistem ▸ Eklentiler): etkin mi, lisans (SPDX kimliği + tür), boyut, hangi parçaları var.
     * Lisans sırası: extension.json "license" → REUSE.toml / dosya başlıkları SPDX → LICENSE dosyasının ilk satırı.
     * Tür: "open" (bilinen açık kaynak), "commercial" (özel/ticari — LicenseRef-*, Proprietary, EULA), "unknown".
     * @param array<string,mixed> $ext all() öğesi
     * @return array<string,mixed>
     */
    public static function describe(array $ext): array
    {
        $path = self::dir() . '/' . $ext['name'];
        [$id, $kind] = self::license($path, (string) ($ext['license_hint'] ?? ''));
        $size = 0;
        $files = 0;
        try {
            $it = new \RecursiveIteratorIterator(new \RecursiveCallbackFilterIterator(
                new \RecursiveDirectoryIterator($path, \FilesystemIterator::SKIP_DOTS),
                static fn($f) => $f->getFilename() !== '.git'
            ));
            foreach ($it as $f) {
                if ($f->isFile()) {
                    $size += $f->getSize();
                    if (++$files > 20000) {
                        break;
                    }
                }
            }
        } catch (\Throwable) {
            // okunamayan dizin: boyut bilinmez
        }
        $ext['enabled'] = self::active($ext['name']);
        $ext['license'] = $id;
        $ext['license_kind'] = $kind;
        $ext['size'] = $size;
        $ext['files'] = $files;
        $ext['parts'] = array_values(array_filter(['frontend', 'backend', 'worker', 'actions'],
            static fn($p) => is_dir($path . '/' . $p)));
        unset($ext['license_hint']);
        return $ext;
    }

    /** @return array{0:string,1:string} [SPDX kimliği ya da kısa ad ('' = belirtilmemiş), tür open|commercial|unknown] */
    private static function license(string $path, string $hint): array
    {
        $id = trim($hint);
        if ($id === '') {
            $reuse = @file_get_contents($path . '/REUSE.toml');
            if ($reuse !== false && preg_match('/SPDX-License-Identifier\s*=\s*"([^"]+)"/', $reuse, $m)) {
                $id = $m[1];
            }
        }
        if ($id === '') {
            $text = (string) @file_get_contents($path . '/LICENSE', false, null, 0, 600);
            $first = '';
            foreach (preg_split('/\R/', $text) ?: [] as $line) {
                if (trim($line) !== '') {
                    $first = trim($line);
                    break;
                }
            }
            $map = [
                '/affero/i' => 'AGPL-3.0', '/lesser general public/i' => 'LGPL', '/general public license/i' => 'GPL',
                '/^MIT/i' => 'MIT', '/apache/i' => 'Apache-2.0', '/\bBSD\b/i' => 'BSD',
                '/mozilla public/i' => 'MPL-2.0', '/eula|proprietary|ticari|all rights reserved|lisans sözleşmesi/i' => 'Ticari (EULA)',
            ];
            foreach ($map as $re => $label) {
                if ($first !== '' && preg_match($re, $first)) {
                    $id = $label;
                    break;
                }
            }
            if ($id === '' && $first !== '') {
                $id = mb_substr($first, 0, 40);
            }
        }
        if ($id === '') {
            return ['', 'unknown'];
        }
        $kind = preg_match('/^(LicenseRef|Proprietary)|ticari|eula|commercial|proprietary/i', $id) ? 'commercial'
            : (preg_match('/GPL|MIT|Apache|BSD|MPL|ISC|Unlicense|CC0|CC-BY/i', $id) ? 'open' : 'unknown');
        return [$id, $kind];
    }

    /** @return array<string,mixed>|null tek eklenti (ad bilinmiyorsa null) */
    public static function get(string $name): ?array
    {
        return self::all()[$name] ?? null;
    }

    /**
     * Bir eklenti ayarının değeri (settings.ext.<ad>.<key>). Eklentiler kendi backend kodundan bununla okur.
     * @param mixed $default tabloda yoksa dönecek değer
     */
    public static function setting(string $name, string $key, mixed $default = null): mixed
    {
        // "core_source": true — çekirdek ayarı ASIL KAYNAK: doluysa eklentinin kendi kaydına bakılmaz (ör. il/ilçe/tesis
        // kodları Ayarlar ▸ Kuruluş'ta girildiyse); boşsa eklentinin kendine kaydettiği değer kullanılır.
        $param = self::param($name, $key);
        if ($param !== null && !empty($param['core_source']) && isset($param['default_from'])) {
            $core = self::coreDefault((string) $param['default_from']);
            if ($core !== null && $core !== '') {
                return $core;
            }
        }
        $value = Settings::get('ext.' . $name . '.' . $key);
        if ($value === null || $value === '') {
            // Şemada "default_from" varsa boş ayar çekirdek ayarından dolar (ör. Ayarlar ▸ Kuruluş).
            foreach ((self::get($name)['settings'] ?? []) as $param) {
                if (($param['key'] ?? null) === $key && isset($param['default_from'])) {
                    $core = self::coreDefault((string) $param['default_from']);
                    if ($core !== null && $core !== '') {
                        return $core;
                    }
                }
            }
        }
        return $value ?? $default;
    }

    /** Eklenti ayar şemasında anahtarın tanımı (yoksa null). */
    public static function param(string $name, string $key): ?array
    {
        foreach ((self::get($name)['settings'] ?? []) as $param) {
            if (($param['key'] ?? null) === $key) {
                return $param;
            }
        }
        return null;
    }

    /** "core_source" alanı şu an çekirdek ayarından mı geliyor (çekirdekte dolu — eklenti formunda salt okunur). */
    public static function coreLocked(array $param): bool
    {
        if (empty($param['core_source']) || !isset($param['default_from'])) {
            return false;
        }
        $core = self::coreDefault((string) $param['default_from']);
        return $core !== null && $core !== '';
    }

    /**
     * Eklenti ayar şemasındaki "default_from" yolunun değeri: "<çekirdek ayar anahtarı>.<alan>" (ör. "organization.name" →
     * Ayarlar ▸ Kuruluş adı). Ayar boş bırakıldıkça eklenti bu değeri kullanır; Kuruluş değişince kendiliğinden izler.
     * Yol bulunamazsa null.
     */
    public static function coreDefault(string $path): mixed
    {
        $parts = explode('.', $path);
        $value = Settings::get(array_shift($parts));
        foreach ($parts as $part) {
            if (!is_array($value) || !array_key_exists($part, $value)) {
                return null;
            }
            $value = $value[$part];
        }
        return is_scalar($value) ? $value : null;
    }

    private static function json(string $file): array
    {
        if (!is_file($file)) {
            return [];
        }
        $data = json_decode((string) file_get_contents($file), true);
        return is_array($data) ? $data : [];
    }
}
