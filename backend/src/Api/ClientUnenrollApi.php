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

namespace Ankamon\Api;

use Ankamon\Core\ApiError;
use Ankamon\Core\AssetGroupScope;
use Ankamon\Core\ClientUnenrollItems;
use Ankamon\Core\Db;
use Ankamon\Core\Platforms;
use Ankamon\Core\Request;

/**
 * İstemciyi kaldır (kullanıcı isteği 2026-12-10; göç 096): Varlıklar / Akıllı Tahtalar sağ menüsünün onay penceresi
 * (frontend ui.network.ClientUnenrollWindow) için seçilen cihazlar ve onlarda kaldırılabilecek maddeler. İşin kendisi görevdir:
 * POST /api/jobs {type: 'client_unenroll', device_ids, items, force} (JobsApi::spec, worker executor/client_unenroll.py).
 */
final class ClientUnenrollApi
{
    /** PostgreSQL text[] metni ("{a,b}") → liste. */
    private static function pgList(mixed $v): array
    {
        $s = trim((string) $v, '{}');
        return $s === '' ? [] : array_map('trim', explode(',', $s));
    }

    /** GET /api/client-unenroll?device_ids=1,2 */
    public function index(Request $request, array $user): array
    {
        $ids = array_values(array_unique(array_filter(array_map('intval',
            preg_split('/\s*,\s*/', (string) $request->query('device_ids', ''), -1, PREG_SPLIT_NO_EMPTY)))));
        if (!$ids) {
            throw ApiError::badRequest('En az bir cihaz seçin.');
        }
        // Kayıt silinir ve cihazda iş yapılır: grup yetkisinde Yönetme düzeyi (GET'te guard yalnız Okuma sorar).
        AssetGroupScope::requireDevices($ids, AssetGroupScope::MANAGE);
        $default = (string) (Platforms::catalog()['default_family'] ?? 'linux');
        $devices = Db::all(
            "SELECT b.id, COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip)) AS name, host(b.ip) AS ip, b.mac::text AS mac,
                    COALESCE(device_os_family(b.id), ?) AS family, b.online,
                    -- Yönetilebilir: çevrimiçi, yönetim bağlantısı açık ve onaylı (worker ssh_trust.approved_sql ile aynı ölçüt).
                    (b.online AND b.ip IS NOT NULL AND COALESCE(b.ssh_ok, false) AND t.auth IS NOT NULL AND t.auth <> 'none'
                     AND cardinality(t.host_keys) > 0 AND cardinality(t.pending_host_keys) = 0) AS manageable,
                    (t.root_secret IS NOT NULL) AS own_password, b.preexisting,
                    -- Katılımda «cihazda önceden ne vardı» bildirildi mi (göç 108'den sonra komutla eklenmiş): boş preexisting ancak o
                    -- zaman «yoktu, Ankamon kurdu» demektir.
                    EXISTS (SELECT 1 FROM device_enroll_requests r WHERE r.device_id = b.id AND r.source = 'enroll' AND r.status = 'approved'
                             AND r.created_at >= (SELECT applied_at FROM schema_migrations WHERE name LIKE '108\\_%' LIMIT 1)) AS origin_known
               FROM devices b LEFT JOIN device_ssh_trust t ON t.device_id = b.id
              WHERE b.id = ANY(?::int[]) ORDER BY 2",
            [$default, '{' . implode(',', $ids) . '}']
        );
        if (!$devices) {
            throw ApiError::notFound();
        }
        $families = array_values(array_unique(array_column($devices, 'family')));
        // Katılımdan önce cihazda zaten var olan bileşenler (devices.preexisting; katılım betiği bildirir) kaldırılmaz: madde
        // seçilen cihazların hepsinde önceden vardıysa hiç sunulmaz; bir kısmında vardıysa sunulur ve o cihazlar 'kept'te
        // anılır (worker onları atlar — executor/client_unenroll.py plan).
        $items = [];
        foreach (ClientUnenrollItems::forFamilies($families) as $it) {
            if ($it['keep_preexisting']) {
                $it['kept'] = array_values(array_map(static fn(array $d): string => (string) $d['name'], array_filter(
                    $devices, static fn(array $d): bool => in_array($it['id'], self::pgList($d['preexisting'] ?? ''), true)
                        && in_array($d['family'], $it['families'], true))));
                $mine = array_filter($devices, static fn(array $d): bool => in_array($d['family'], $it['families'], true));
                if ($mine && count($it['kept']) === count($mine)) {
                    continue;
                }
                // Uzaktan yönetim servisini (OpenSSH) Ankamon kurduysa kaldırma onu da siler (kullanıcı kararı 2026-12-24): madde seçili
                // gelir. Kimin kurduğu bilinmeyen cihaz varsa seçim kullanıcıya kalır. Son söz cihazdaki kayıttadır (service.ps1/.sh).
                if ($it['id'] === 'service' && !array_filter($mine, static fn(array $d): bool => !$d['origin_known']
                        && !in_array('service', self::pgList($d['preexisting'] ?? ''), true))) {
                    $it['default'] = true;
                }
            }
            unset($it['keep_preexisting']);
            $items[] = $it;
        }
        foreach ($devices as &$d) {
            $d['preexisting'] = self::pgList($d['preexisting'] ?? '');
            unset($d['origin_known']);
        }
        unset($d);
        return [
            'devices' => $devices,
            'items' => $items,
            // Ankamon'un verdiği cihaza özel parola kayıtla birlikte silinir: önce gösterebilen yalnız yönetici
            // (POST /api/ssh-trust/devices/{id}/reveal).
            'can_reveal' => (bool) ($user['is_admin'] ?? false),
        ];
    }
}
