<?php
/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
 * Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com> — https://github.com/enseitankado/ankamon
 * Bu dosya AGPL-3.0-or-later ile lisanslıdır (bkz. LICENSE).
 */

declare(strict_types=1);

namespace Ankamon\Core;

/**
 * Sistem ▸ Eklentiler ▸ "Eklenti yükle": yüklenen .zip dosyasını doğrulayıp hazırlık dizinine açar (NetifControl::stageDir).
 * Asıl yerleştirme (ext/<ad>), imaj derleme ve yeniden başlatma ana makine yardımcısındadır (bkz. NetifControl::hostExt).
 * Zip güvenilmeyen girdidir: yol kaçışı (.., mutlak yol, ters bölü), sembolik bağ, aşırı boyut/dosya sayısı reddedilir;
 * .git ve __MACOSX girdileri atlanır. Kök dizinde extension.json ya da frontend/ backend/ worker/ actions/ olmalıdır
 * (tek bir üst dizin içindeki arşiv — GitHub "Download ZIP" — otomatik açılır).
 */
final class ExtensionInstaller
{
    public const MAX_FILES = 5000;
    public const MAX_BYTES = 200 * 1024 * 1024;
    private const MARKERS = ['extension.json', 'frontend', 'backend', 'worker', 'actions'];

    /**
     * @param string $zipFile geçici zip dosyası
     * @param string $fallbackName kullanıcının dosya adı (eklenti adı başka yerden çıkarılamazsa)
     * @return array<string,mixed> {name, title, version, description, exists, current_version, files, size}
     * @throws ApiError
     */
    public static function stage(string $zipFile, string $fallbackName): array
    {
        if (!class_exists(\ZipArchive::class)) {
            throw new ApiError(503, 'Sunucuda zip desteği (php-zip) yok.');
        }
        $zip = new \ZipArchive();
        if ($zip->open($zipFile) !== true) {
            throw ApiError::badRequest('Dosya geçerli bir .zip arşivi değil.');
        }
        try {
            [$entries, $prefix, $total] = self::scan($zip);
            $meta = self::readJson($zip, $prefix . 'extension.json');
            $manifest = self::readJson($zip, $prefix . 'frontend/Manifest.json');
            $name = self::deriveName($manifest, $meta, $prefix, $fallbackName);
            $existing = Extensions::get($name);

            $dir = NetifControl::stageDir($name);
            self::purge($dir);
            self::cleanOld();
            if (!@mkdir($dir, 0755, true) && !is_dir($dir)) {
                throw new ApiError(503, 'Hazırlık dizini oluşturulamadı (arabirim servisi çalışmıyor olabilir).');
            }
            $count = 0;
            foreach ($entries as $idx => $rel) {
                $dest = $dir . '/' . $rel;
                if (str_ends_with($rel, '/')) {
                    @mkdir($dest, 0755, true);
                    continue;
                }
                @mkdir(dirname($dest), 0755, true);
                $in = $zip->getStream($zip->getNameIndex($idx));
                $out = $in ? @fopen($dest, 'wb') : false;
                if (!$in || !$out) {
                    self::purge($dir);
                    throw ApiError::badRequest('Arşivdeki bir dosya açılamadı: ' . $rel);
                }
                stream_copy_to_stream($in, $out);
                fclose($in);
                fclose($out);
                @chmod($dest, str_ends_with($rel, '.sh') || str_contains($rel, '/bin/') ? 0755 : 0644);
                $count++;
            }
        } finally {
            $zip->close();
        }
        return [
            'name' => $name,
            'title' => (string) ($meta['title'] ?? ($manifest['info']['name'] ?? $name)),
            'version' => (string) ($meta['version'] ?? ($manifest['info']['version'] ?? '')),
            'description' => (string) ($meta['description'] ?? ($manifest['info']['summary'] ?? '')),
            'exists' => $existing !== null,
            'current_version' => $existing['version'] ?? '',
            'files' => $count,
            'size' => $total,
        ];
    }

    /** Hazırlanmış eklentinin bilgisi (install onayında yeniden doğrulanır) ya da null. */
    public static function staged(string $name): ?array
    {
        $dir = NetifControl::stageDir($name);
        if (!preg_match('/^[a-z0-9][a-z0-9_-]{0,40}$/', $name) || !is_dir($dir)) {
            return null;
        }
        return ['dir' => $dir];
    }

    /** Hazırlık dizinini siler (iptal ya da yeniden yükleme). */
    public static function discard(string $name): void
    {
        if (preg_match('/^[a-z0-9][a-z0-9_-]{0,40}$/', $name)) {
            self::purge(NetifControl::stageDir($name));
        }
    }

    /**
     * Girdileri denetler. @return array{0:array<int,string>,1:string,2:int} [dizin→hedef göreli yol, kök önek, toplam bayt]
     * @throws ApiError
     */
    private static function scan(\ZipArchive $zip): array
    {
        $n = $zip->numFiles;
        if ($n < 1) {
            throw ApiError::badRequest('Arşiv boş.');
        }
        if ($n > self::MAX_FILES) {
            throw ApiError::badRequest('Arşivde çok fazla dosya var (en çok ' . self::MAX_FILES . ').');
        }
        $names = [];
        $total = 0;
        for ($i = 0; $i < $n; $i++) {
            $st = $zip->statIndex($i);
            $raw = (string) ($st['name'] ?? '');
            if ($raw === '' || str_contains($raw, "\0") || str_contains($raw, '\\') || str_starts_with($raw, '/')
                || preg_match('#(^|/)\.\.(/|$)#', $raw)) {
                throw ApiError::badRequest('Arşivde güvenli olmayan bir yol var: ' . mb_substr($raw, 0, 80));
            }
            $opsys = 0;
            $attr = 0;
            if ($zip->getExternalAttributesIndex($i, $opsys, $attr) && $opsys === \ZipArchive::OPSYS_UNIX
                && (($attr >> 16) & 0170000) === 0120000) {
                throw ApiError::badRequest('Arşivde sembolik bağ var: ' . mb_substr($raw, 0, 80));
            }
            $total += (int) ($st['size'] ?? 0);
            if ($total > self::MAX_BYTES) {
                throw ApiError::badRequest('Arşiv açıldığında çok büyük (en çok ' . (self::MAX_BYTES >> 20) . ' MB).');
            }
            $names[$i] = $raw;
        }
        // Tek üst dizin (GitHub "Download ZIP") ve kökte işaretçi yoksa üst dizin soyulur.
        $prefix = '';
        $tops = [];
        foreach ($names as $raw) {
            if (str_starts_with($raw, '__MACOSX/')) {
                continue;
            }
            $tops[explode('/', $raw, 2)[0]] = true;
        }
        $rootHasMarker = static function (string $p) use ($names): bool {
            foreach ($names as $raw) {
                foreach (self::MARKERS as $m) {
                    if ($raw === $p . $m || str_starts_with($raw, $p . $m . '/')) {
                        return true;
                    }
                }
            }
            return false;
        };
        if (!$rootHasMarker('') && count($tops) === 1) {
            $only = (string) array_key_first($tops) . '/';
            if ($rootHasMarker($only)) {
                $prefix = $only;
            }
        }
        if ($prefix === '' && !$rootHasMarker('')) {
            throw ApiError::badRequest('Bu bir Ankamon eklentisi değil: arşivin kökünde extension.json, frontend/, backend/, worker/ ya da actions/ bulunmalı.');
        }
        $entries = [];
        foreach ($names as $i => $raw) {
            if ($prefix !== '' && !str_starts_with($raw, $prefix)) {
                continue;
            }
            $rel = substr($raw, strlen($prefix));
            if ($rel === '' || str_starts_with($raw, '__MACOSX/') || preg_match('#(^|/)\.git(/|$)#', $rel)
                || basename($rel) === '.installed' || basename($rel) === '.DS_Store') {
                continue;
            }
            $entries[$i] = $rel;
        }
        if (!$entries) {
            throw ApiError::badRequest('Arşivde eklenti dosyası yok.');
        }
        return [$entries, $prefix, $total];
    }

    /** @return array<string,mixed> */
    private static function readJson(\ZipArchive $zip, string $path): array
    {
        $raw = $zip->getFromName($path);
        $data = $raw === false ? null : json_decode($raw, true);
        return is_array($data) ? $data : [];
    }

    /** Eklenti adı: arayüz kütüphanesi ad alanı (ankamonext.<ad>) → extension.json "name" → üst dizin/dosya adı. @throws ApiError */
    private static function deriveName(array $manifest, array $meta, string $prefix, string $fallback): string
    {
        $candidates = [];
        $ns = (string) ($manifest['provides']['namespace'] ?? '');
        if (str_starts_with($ns, 'ankamonext.')) {
            $candidates[] = substr($ns, strlen('ankamonext.'));
        }
        if (!empty($meta['name'])) {
            $candidates[] = (string) $meta['name'];
        }
        if ($prefix !== '') {
            $candidates[] = rtrim($prefix, '/');
        }
        $candidates[] = preg_replace('/\.zip$/i', '', $fallback);
        foreach ($candidates as $c) {
            $c = strtolower((string) preg_replace('/(-main|-master)$/', '', strtolower(trim((string) $c))));
            $c = preg_replace('/^ankamon[-_]/', '', $c) ?? $c;
            $c = trim((string) preg_replace('/[^a-z0-9_-]+/', '-', $c), '-_');
            if ($c !== '' && preg_match('/^[a-z0-9][a-z0-9_-]{0,40}$/', $c)) {
                return $c;
            }
        }
        throw ApiError::badRequest('Eklenti adı belirlenemedi (extension.json içine "name" ekleyin).');
    }

    private static function purge(string $dir): void
    {
        if (!is_dir($dir)) {
            return;
        }
        $it = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS),
            \RecursiveIteratorIterator::CHILD_FIRST);
        foreach ($it as $f) {
            $f->isDir() && !$f->isLink() ? @rmdir($f->getPathname()) : @unlink($f->getPathname());
        }
        @rmdir($dir);
    }

    /** Bir saatten eski, sahipsiz hazırlık dizinlerini siler. */
    private static function cleanOld(): void
    {
        foreach (glob(NetifControl::stageDir('*'), GLOB_ONLYDIR) ?: [] as $d) {
            if (time() - (int) @filemtime($d) > 3600) {
                self::purge($d);
            }
        }
    }
}
