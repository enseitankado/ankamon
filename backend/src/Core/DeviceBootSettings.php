<?php
/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

declare(strict_types=1);

namespace Ankamon\Core;

/**
 * Cihazın BIOS'undaki başlatma ayarları (kullanıcı isteği 2026-12-30; göç 144, worker executor/boot_settings.py yazar): grid'lerdeki
 * «Başlatma» sütununun tek kaynağı (ön yüz ui.network.BootSettings). Satır alanı `boot_settings`:
 * {boot_order: {value, devices, at, job, source}, wol: {…}, timed_power_on: {…}, pending: {ayar: {value, at, job, source}}}; hiç
 * okunmadıysa null, okunmayan ayar yok. boot_order/wol/timed_power_on yalnız cihazdan teyit edilmiş değerdir.
 */
final class DeviceBootSettings
{
    /** Sorgu sütunu; `devices` tablosunun takma adı `b` olmalıdır. */
    public const COLUMN_SQL = "(SELECT jsonb_strip_nulls(jsonb_build_object(
            'boot_order', CASE WHEN bs.boot_order IS NOT NULL THEN jsonb_build_object('value', bs.boot_order, 'devices', to_jsonb(bs.boot_devices),
                'at', extract(epoch FROM bs.boot_order_at)::bigint, 'job', bs.boot_order_job, 'source', bs.boot_order_source) END,
            'wol', CASE WHEN bs.wol IS NOT NULL THEN jsonb_build_object('value', bs.wol,
                'at', extract(epoch FROM bs.wol_at)::bigint, 'job', bs.wol_job, 'source', bs.wol_source) END,
            'timed_power_on', CASE WHEN bs.timed_power_on IS NOT NULL THEN jsonb_build_object('value', bs.timed_power_on,
                'at', extract(epoch FROM bs.timed_power_on_at)::bigint, 'job', bs.timed_power_on_job, 'source', bs.timed_power_on_source) END,
            'pending', NULLIF(bs.pending, '{}'::jsonb)))
        FROM device_boot_settings bs WHERE bs.device_id = b.id)";

    /** Sorgunun döndürdüğü metin → satır alanı; hiçbir değer yoksa null. @return array<string,mixed>|null */
    public static function row(mixed $json): ?array
    {
        return is_string($json) ? (json_decode($json, true) ?: null) : null;
    }
}
