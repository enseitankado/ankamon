<?php
/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

declare(strict_types=1);

namespace Ankamon\Api;

use Ankamon\Core\Db;
use Ankamon\Core\PrivilegedMode;
use Ankamon\Core\Request;

final class AuditApi
{
    public function index(Request $request, ?array $user = null): array
    {
        $limit = $request->queryInt('limit', 200, 1, 1000);
        // Gizli cihaza değinen denetim kayıtları ayrıcalıklı olmayan kullanıcıdan gizlenir (detail.device_id ya da hedef
        // metninde MAC/hostname geçmesi; bkz. Core\PrivilegedMode). En iyi çaba — gereğinden fazla gizlemek sızdırmaktan iyidir.
        $ex = PrivilegedMode::excludeWhere($user,
            "EXISTS (SELECT 1 FROM devices _hb JOIN hidden_devices _hh
                ON lower(_hb.mac::text) = _hh.mac OR lower(_hb.wifi_mac::text) = _hh.mac
                WHERE (audit_log.detail->>'device_id') = _hb.id::text
                   OR audit_log.target ILIKE '%' || _hb.mac::text || '%'
                   OR (COALESCE(_hb.hostname, '') <> '' AND audit_log.target ILIKE '%' || _hb.hostname || '%'))");
        return ['entries' => Db::all(
            "SELECT extract(epoch FROM time)::bigint AS time, username, action, target, detail, ip
             FROM audit_log " . ($ex ? "WHERE $ex " : '') . "ORDER BY id DESC LIMIT $limit"
        )];
    }
}
