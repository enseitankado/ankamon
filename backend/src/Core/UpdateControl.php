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
 * Sistem ▸ Güncelle'nin durumu (kullanıcı isteği 2026-12-12). Konteyner depoyu göremez; ana makinedeki yardımcı
 * (install.sh ankamon-update, scripts/ankamon-update-host.sh) sonucu /data/hostctl altına yazar:
 *   update-helper (kurulu işareti), update-request (henüz işlenmemiş istek), update-status (denetim), update-run, update.log.
 * İstekler root netif-ops servisi üzerinden gider (bkz. NetifControl::hostUpdate).
 */
final class UpdateControl
{
    public const DIR = '/data/hostctl';
    /** Güncelleme bu süredir günlüğe yazmıyorsa ve hâlâ "çalışıyor" görünüyorsa takılmış sayılır (sn). */
    private const STALE_SECONDS = 3600;

    public static function installed(): bool
    {
        return is_file(self::DIR . '/update-helper');
    }

    /** Ana makinedeki hostctl yardımcısı yardımcıyı kendiliğinden kurabilir mi (features'ta "helper"; eski kurulumda yok). */
    public static function canInstallHelper(): bool
    {
        $f = @file_get_contents(self::DIR . '/features');
        return $f !== false && in_array('helper', preg_split('/\s+/', trim($f)) ?: [], true);
    }

    /**
     * Yardımcı kurulu değilse Ankamon kendisi kurdurur (kullanıcıdan komut istenmez). Kurulamazsa sessizce false döner;
     * çağıran asıl işlemde kullanıcıya anlaşılır mesaj verir.
     */
    public static function ensureInstalled(): bool
    {
        if (self::installed()) {
            return true;
        }
        if (!self::canInstallHelper()) {
            return false;
        }
        try {
            NetifControl::hostHelperInstall();
        } catch (ApiError) {
            return false;
        }
        return self::installed();
    }

    /** @return array<string,mixed> */
    public static function status(): array
    {
        $installed = self::installed();
        $run = self::run();
        $items = [];
        $changes = [];
        $releases = [];
        $checked = null;
        $raw = self::utf8(@file_get_contents(self::DIR . '/update-status'));
        foreach ($raw === false ? [] : preg_split('/\r?\n/', $raw) as $line) {
            $f = explode("\t", $line);
            if ($f[0] === 'checked') {
                $checked = (int) ($f[1] ?? 0);
            } elseif ($f[0] === 'item' && count($f) >= 9) {
                $items[] = [
                    'kind' => $f[1], 'name' => $f[2], 'current' => $f[3], 'latest' => $f[4], 'state' => $f[5],
                    'current_subject' => $f[6], 'latest_subject' => $f[7], 'behind' => (int) $f[8], 'title' => $f[2],
                    // Sürüm numaraları (VERSION; scripts/ankamon-surum.py): yoksa boş.
                    'current_version' => $f[9] ?? '', 'latest_version' => $f[10] ?? '',
                ];
            } elseif ($f[0] === 'change' && count($f) >= 4) {
                $changes[$f[1]][] = ['sha' => $f[2], 'subject' => $f[3]];
            } elseif ($f[0] === 'release' && count($f) >= 3) {
                // Kurulu sürümden yeni, uzaktaki sürümler (en yeni üstte) ve notları (CHANGELOG.md maddeleri).
                $releases[$f[1]][$f[2]] = ['version' => $f[2], 'date' => $f[3] ?? '', 'notes' => []];
            } elseif ($f[0] === 'note' && count($f) >= 4 && isset($releases[$f[1]][$f[2]])) {
                $releases[$f[1]][$f[2]]['notes'][] = $f[3];
            }
        }
        $titles = [];
        foreach (Extensions::all() as $name => $ext) {
            $titles[$name] = (string) ($ext['title'] ?? $name);
        }
        foreach ($items as &$it) {
            if ($it['kind'] === 'ext' && isset($titles[$it['name']])) {
                $it['title'] = $titles[$it['name']];
            }
            $it['changes'] = $changes[$it['name']] ?? [];
            $it['releases'] = array_values($releases[$it['name']] ?? []);
        }
        unset($it);
        $available = count(array_filter($items, static fn($i) => $i['state'] === 'available'));
        return [
            'installed' => $installed,
            'can_install_helper' => !$installed && self::canInstallHelper(),
            'pending' => is_file(self::DIR . '/update-request'),
            'checked_at' => $checked !== null ? $checked * 1000 : null,
            'items' => $items,
            'available' => $available,
            'run' => $run,
            'log' => $run['state'] === 'idle' ? [] : self::logTail(),
        ];
    }

    /**
     * Ana makinenin yazdığı dosyalarda bayt kesmesiyle bölünmüş çok baytlı karakter olabilir (geçersiz UTF-8 json_encode'u
     * düşürür, API boş döner, Güncelle sekmesi «null» hatası verir): geçersiz baytlar atılır.
     * @param string|false $raw
     */
    private static function utf8($raw): string
    {
        $raw = (string) $raw;
        return mb_check_encoding($raw, 'UTF-8') ? $raw : (string) mb_convert_encoding($raw, 'UTF-8', 'UTF-8');
    }

    /** @return array{state:string,started:?int,finished:?int,message:string} */
    public static function run(): array
    {
        $out = ['state' => 'idle', 'started' => null, 'finished' => null, 'message' => ''];
        $raw = self::utf8(@file_get_contents(self::DIR . '/update-run'));
        foreach ($raw === false ? [] : preg_split('/\r?\n/', $raw) as $line) {
            if (!str_contains($line, '=')) {
                continue;
            }
            [$k, $v] = explode('=', $line, 2);
            if ($k === 'state' && in_array($v, ['idle', 'running', 'ok', 'error'], true)) {
                $out['state'] = $v;
            } elseif (($k === 'started' || $k === 'finished') && ctype_digit($v) && $v !== '') {
                $out[$k] = (int) $v * 1000;
            } elseif ($k === 'message') {
                $out['message'] = $v;
            }
        }
        if ($out['state'] === 'running') {
            $mtime = @filemtime(self::DIR . '/update.log');
            $last = max((int) $mtime, (int) (($out['started'] ?? 0) / 1000));
            if (time() - $last > self::STALE_SECONDS) {
                $out['state'] = 'error';
                $out['message'] = 'Güncelleme yanıt vermiyor (uzun süredir günlüğe yazmadı); ana makinede systemctl status ankamon-update';
            }
        }
        return $out;
    }

    /** İşlem adımlarının (Sistem ▸ Eklentiler ilerleme penceresi) görünen adları; install.sh günlük satırlarından izlenir. */
    public const STEPS = [
        'Hazırlık ve veritabanı yedeği',
        'Temel imajlar',
        'İmaj derleniyor',
        'Bağlı kullanıcılar uyarılıyor',
        'Servisler yeniden başlatılıyor',
        'Sağlık denetimi',
    ];

    /**
     * Süren/biten ana makine işleminin (eklenti silme/ekleme ya da güncelleme) ilerlemesi: durum + günlük sonu + adım + yüzde.
     * Adım install.sh'ın günlüğe yazdığı satırlardan çıkarılır (en ileri görülen işaret), derleme yüzdesi BuildKit'in
     * "#12 [aşama 3/9]" satırlarından (aşama başına en büyük n / m toplamı).
     * @return array<string,mixed>
     */
    public static function operation(): array
    {
        $run = self::run();
        $path = self::DIR . '/update.log';
        $text = '';
        $size = (int) @filesize($path);
        if ($size > 0 && ($fh = @fopen($path, 'rb'))) {
            fseek($fh, max(0, $size - 4 * 1024 * 1024));
            $text = (string) stream_get_contents($fh);
            fclose($fh);
        }
        $text = preg_replace('/\e\[[0-9;?]*[A-Za-z]/', '', $text) ?? '';
        $step = 1;
        $markers = [
            2 => '/Temel imajlar indiriliyor/u', 3 => '/İmaj derleniyor/u', 4 => '/yeniden başlatma uyarısı veriliyor/u',
            5 => '/Servisler başlatılıyor/u', 6 => '/Servislerin hazır olması/u',
        ];
        $rolledBack = (bool) preg_match('/Başarısız: değişiklik geri alınıyor/u', $text);
        // Geri alma kendi derlemesini yapar: işaretler son "Başarısız" satırından sonrasına bakar.
        $scope = $rolledBack ? (string) substr($text, (int) strrpos($text, 'Başarısız: değişiklik geri alınıyor')) : $text;
        foreach ($markers as $n => $re) {
            if (preg_match($re, $scope)) {
                $step = max($step, $n);
            }
        }
        $stages = [];
        if ($step >= 3 && preg_match_all('/^#\d+ \[([^\]]*?) (\d+)\/(\d+)\]/mu', $scope, $m, PREG_SET_ORDER)) {
            foreach ($m as $row) {
                $key = $row[1] . '/' . $row[3];
                $stages[$key] = max($stages[$key] ?? 0, (int) $row[2]);
            }
        }
        $built = 0;
        $totalSteps = 0;
        foreach ($stages as $key => $n) {
            $built += $n;
            $totalSteps += (int) substr($key, (int) strrpos($key, '/') + 1);
        }
        $ratio = $totalSteps > 0 ? min(1.0, $built / $totalSteps) : 0.0;
        $base = [1 => 2, 2 => 10, 3 => 18, 4 => 80, 5 => 88, 6 => 94];
        $pct = $base[$step];
        if ($step === 3) {
            $pct = 18 + (int) round($ratio * 60);
        }
        if ($run['state'] === 'ok') {
            $pct = 100;
            $step = count(self::STEPS) + 1;
        }
        return [
            'run' => $run,
            'steps' => self::STEPS,
            'step' => $step,
            'pct' => $pct,
            'rolled_back' => $rolledBack,
            'log' => $run['state'] === 'idle' ? [] : self::logTail(40),
        ];
    }

    /**
     * Yaklaşan yeniden başlatma uyarısı (install.sh announce_restart hostctl/restart-notice yazar: "<epoch> <başlatan kullanıcı>").
     * Başlatan kullanıcıya ($userId) gösterilmez. @return array{in:int}|null en geç 2 dk sonrasına kadar geçerli
     */
    public static function restartNotice(int $userId): ?array
    {
        $raw = trim((string) @file_get_contents(self::DIR . '/restart-notice'));
        if (!preg_match('/^(\d+) (\d+)$/', $raw, $m)) {
            return null;
        }
        $left = (int) $m[1] - time();
        if ($left < -120 || (int) $m[2] === $userId) {
            return null;
        }
        return ['in' => max(0, $left)];
    }

    /** Güncelleme günlüğünün son satırları (renk kodları ayıklanır). @return list<string> */
    public static function logTail(int $lines = 60): array
    {
        $path = self::DIR . '/update.log';
        $size = @filesize($path);
        if (!$size) {
            return [];
        }
        $fh = @fopen($path, 'rb');
        if (!$fh) {
            return [];
        }
        fseek($fh, max(0, $size - 24576));
        $text = (string) stream_get_contents($fh);
        fclose($fh);
        $text = preg_replace('/\e\[[0-9;?]*[A-Za-z]/', '', self::utf8($text)) ?? '';
        $rows = preg_split('/\r?\n/', rtrim($text)) ?: [];
        return array_slice(array_map(static fn($l) => mb_substr($l, 0, 300), $rows), -$lines);
    }
}
