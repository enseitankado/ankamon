<?php
/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
 * Telif: 2026 Özgür Koca — https://github.com/enseitankado/ankamon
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

    /** @return array<string,mixed> */
    public static function status(): array
    {
        $installed = self::installed();
        $run = self::run();
        $items = [];
        $changes = [];
        $releases = [];
        $checked = null;
        $raw = @file_get_contents(self::DIR . '/update-status');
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
            'pending' => is_file(self::DIR . '/update-request'),
            'checked_at' => $checked !== null ? $checked * 1000 : null,
            'items' => $items,
            'available' => $available,
            'run' => $run,
            'log' => $run['state'] === 'idle' ? [] : self::logTail(),
        ];
    }

    /** @return array{state:string,started:?int,finished:?int,message:string} */
    public static function run(): array
    {
        $out = ['state' => 'idle', 'started' => null, 'finished' => null, 'message' => ''];
        $raw = @file_get_contents(self::DIR . '/update-run');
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
        $text = preg_replace('/\e\[[0-9;?]*[A-Za-z]/', '', $text) ?? '';
        $rows = preg_split('/\r?\n/', rtrim($text)) ?: [];
        return array_slice(array_map(static fn($l) => mb_substr($l, 0, 300), $rows), -$lines);
    }
}
