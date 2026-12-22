<?php

/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

declare(strict_types=1);

namespace Ankamon\Api;

use Ankamon\Core\ApiError;
use Ankamon\Core\Db;
use Ankamon\Core\Request;

/**
 * Yedekle/Geri al ▸ Taşınabilir Disk (kullanıcı isteği 2026-12-22): istemcilere kurulmuş taşınabilir disk yedekleme servislerinin
 * ayarı (göç 127, removable_backups). Kurma/sınama/kaldırma görevle yürür (JobsApi «removable_*», worker executor/removable_backup.py);
 * bu uç yalnız kayıtlı ayarı okur — formu doldurmak için. Parolalar dışarı verilmez: yerine has_password; arayüz parolayı boş
 * bırakırsa worker kayıtlı parolayı kullanır.
 */
final class RemovableBackupApi
{
    /** GET /api/removable-backups[?device_ids=1,2] */
    public function index(Request $request, array $user): array
    {
        $ids = array_values(array_filter(array_map('intval', explode(',', (string) $request->query('device_ids', '')))));
        $sql = "SELECT r.device_id, r.config, extract(epoch FROM r.installed_at)::bigint AS installed_at,
                       extract(epoch FROM r.updated_at)::bigint AS updated_at, r.updated_by
                FROM removable_backups r";
        $rows = $ids ? Db::all($sql . ' WHERE r.device_id = ANY(?::int[]) ORDER BY r.device_id', ['{' . implode(',', $ids) . '}'])
            : Db::all($sql . ' ORDER BY r.device_id');
        return ['items' => array_map(
            static fn(array $r) => ['config' => self::publicConfig(json_decode((string) $r['config'], true) ?: [])] + $r, $rows)];
    }

    /** Ayarın dışarı verilen biçimi: parola yerine has_password. */
    public static function publicConfig(array $cfg): array
    {
        foreach (['archive', 'target'] as $part) {
            if (isset($cfg[$part]) && is_array($cfg[$part])) {
                $cfg[$part]['has_password'] = (string) ($cfg[$part]['password'] ?? '') !== '';
                unset($cfg[$part]['password']);
            }
        }
        // Hedef değişince yetkisi kaldırmaya dek korunan eski SSH hedefleri (bkz. worker removable_backup._ssh_targets): parolasız.
        if (isset($cfg['previous_targets']) && is_array($cfg['previous_targets'])) {
            $cfg['previous_targets'] = array_map(static function ($t) {
                unset($t['password']);
                return $t;
            }, $cfg['previous_targets']);
        }
        return $cfg;
    }

    /** «removable_*» görev parametrelerindeki parolalar görev ayrıntısında ve denetim kaydında «***» görünür. */
    public static function redactJobParams(array $params): array
    {
        foreach (['archive', 'target'] as $part) {
            if (isset($params['config'][$part]['password']) && (string) $params['config'][$part]['password'] !== '') {
                $params['config'][$part]['password'] = '***';
            }
        }
        return $params;
    }

    /** JobsApi: kur/sına görevinin parametresi. Ayarın kendisi worker'da doğrulanır (executor/removable_backup.normalize). */
    public static function jobSpec(Request $request, string $title): array
    {
        $config = $request->input('config');
        if (!is_array($config) || strlen((string) json_encode($config)) > 20000) {
            throw ApiError::badRequest('Taşınabilir disk ayarı eksik ya da geçersiz.');
        }
        return ['devices.removable_backup', $title, ['config' => $config], true];
    }
}
