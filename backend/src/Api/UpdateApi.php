<?php
/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
 * Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com> — https://github.com/enseitankado/ankamon
 * Bu dosya AGPL-3.0-or-later ile lisanslıdır (bkz. LICENSE).
 */

declare(strict_types=1);

namespace Ankamon\Api;

use Ankamon\Core\ApiError;
use Ankamon\Core\Audit;
use Ankamon\Core\NetifControl;
use Ankamon\Core\Request;
use Ankamon\Core\UpdateControl;

/**
 * Sistem ▸ Güncelle (kullanıcı isteği 2026-12-12): Ankamon ve eklentilerin uzak depodaki yeni sürümünü gösterir; yönetici
 * isteyince denetler ya da güncelleyip canlıya alır. İşi ana makinedeki yardımcı yapar (install.sh --update: yedek, kod,
 * imaj derleme, geçiş, başarısızsa geri dönüş) — bkz. Core\UpdateControl. Genel bakış'taki bildirim de bu durumu okur.
 */
final class UpdateApi
{
    /** GET /api/system/update */
    public function status(Request $request, array $user): array
    {
        return UpdateControl::status();
    }

    /** POST /api/system/update/helper — ana makinedeki güncelleme yardımcısını kurdur (yönetici düğmesi; zaten kuruluysa işlem yok). */
    public function installHelper(Request $request, array $user): array
    {
        $wasInstalled = UpdateControl::installed();
        if (!$wasInstalled) {
            NetifControl::hostHelperInstall();
            Audit::log($user, $request, 'system.update.helper', 'Ankamon');
        }
        return ['ok' => true] + UpdateControl::status();
    }

    /** POST /api/system/update/check — uzak depoları şimdi denetle (sonuç birkaç saniyede status'a yansır). */
    public function check(Request $request, array $user): array
    {
        $this->requireReady();
        NetifControl::hostUpdate('update-check');
        Audit::log($user, $request, 'system.update.check', 'Ankamon');
        return ['ok' => true] + UpdateControl::status();
    }

    /** POST /api/system/update/run — {confirm: true}: Ankamon'u ve eklentileri güncelle. */
    public function run(Request $request, array $user): array
    {
        if ($request->input('confirm') !== true) {
            throw ApiError::badRequest('Güncelleme onaylanmadı.');
        }
        $this->requireReady();
        $st = UpdateControl::status();
        if ($st['run']['state'] === 'running' || $st['pending']) {
            throw new ApiError(409, 'Bir güncelleme zaten sürüyor.');
        }
        NetifControl::hostUpdate('update-apply');
        Audit::log($user, $request, 'system.update.run', 'Ankamon', [
            'items' => array_map(static fn($i) => $i['name'] . ' ' . $i['current'] . '→' . $i['latest'],
                array_values(array_filter($st['items'], static fn($i) => $i['state'] === 'available'))),
        ]);
        return ['ok' => true] + UpdateControl::status();
    }

    private function requireReady(): void
    {
        // Yardımcı yoksa önce kendimiz kurdurmayı deneriz (kullanıcıdan komut istenmez).
        if (!UpdateControl::ensureInstalled()) {
            throw new ApiError(503, 'Güncelleme yardımcısı sunucuda kurulu değil ve kendiliğinden kurulamadı; sistem yöneticisine başvurun.');
        }
    }
}
