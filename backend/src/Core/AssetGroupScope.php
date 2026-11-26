<?php
/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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
 * Varlık grubu yetkileri (göç 063): users.asset_scope = 'groups' olan (yönetici olmayan) kullanıcı yalnız
 * user_asset_group_grants'ta yetki verilmiş grupların üyesi varlıkları ve onlara bağlı veriyi görür/yönetir.
 *
 * Asıl uygulama VERİTABANINDADIR (yeni özellikler kendiliğinden kapsansın diye): apply() kapsam kümelerini oturum
 * ayarlarına (ankamon.scope_*) yazar ve bağlantıyı "ankamon_scoped" rolüne geçirir; cihaz sütunlu tablolarda RLS
 * ilkeleri, logs/metrics/özet görünümler için ankamon_scoped şemasındaki süzülmüş gölge görünümler çalışır
 * (bkz. db/migrations/063_asset_group_grants.sql, ankamon_scope_sync). Buradaki guard() yalnız açık hata iletisi ve
 * düzey ayrımı içindir (ör. Okuma yetkili kullanıcı GET ile terminal parolası alamaz).
 *
 * KURAL: cihaza bağlı veri tutan yeni tablo device_id/board_id sütunuyla (devices.id'ye ya da net_devices.id'ye FK)
 * kurulur — ilke kendiliğinden gelir. Cihaza veritabanı dışından (SSH, WebSocket, dosya) erişen yeni uç ise
 * requireDevice()/requireNetDevice() ile düzeyi denetler.
 */
final class AssetGroupScope
{
    public const READ = 1;
    public const MANAGE = 2;
    public const MODIFY = 3;
    public const LEVEL_NAMES = [self::READ => 'Okuma', self::MANAGE => 'Yönetme', self::MODIFY => 'Değiştirme'];

    /** @var array<string,list<int>>|null kısıtlı istekte kapsam kümeleri (dev_r, net_m, grp_w…); kısıtsızda null */
    private static ?array $sets = null;

    /** @param array<string,mixed> $user */
    public static function restricted(?array $user): bool
    {
        if ($user === null || !empty($user['is_admin'])) {
            return false;
        }
        if (!array_key_exists('asset_scope', $user)) {
            $user['asset_scope'] = Db::value('SELECT asset_scope FROM users WHERE id = ?', [$user['id']]);
        }
        return ($user['asset_scope'] ?? 'all') === 'groups';
    }

    public static function active(): bool
    {
        return self::$sets !== null;
    }

    /**
     * Kısıtlı kullanıcı için bağlantıyı kapsamlı role geçirir. Oturum doğrulandıktan sonra, uç işlevinden önce bir
     * kez çağrılır (Router::authorize, nginx yetki uçları). Kısıtsız kullanıcıda hiçbir şey yapmaz.
     * @param array<string,mixed>|null $user
     */
    public static function apply(?array $user): void
    {
        if (self::$sets !== null || !self::restricted($user)) {
            return;
        }
        $row = Db::one(
            "WITH g AS (SELECT group_id, level FROM user_asset_group_grants WHERE user_id = ?),
                  n AS (SELECT m.device_id AS id, max(g.level) AS lvl
                        FROM net_device_group_members m JOIN g USING (group_id) GROUP BY m.device_id),
                  nd AS (SELECT x.id, n.lvl, host(x.ip) AS ip, NULLIF(x.hostname, '') AS hostname
                         FROM net_devices x JOIN n USING (id)),
                  d AS (SELECT b.id, max(nd.lvl) AS lvl, host(b.ip) AS ip, NULLIF(b.hostname, '') AS hostname
                        FROM devices b JOIN nd ON nd.id IN (SELECT y.id FROM net_devices y
                                                          WHERE y.mac IN (b.mac, b.wifi_mac) OR (y.ip IS NOT NULL AND y.ip = b.ip))
                        GROUP BY b.id)
             SELECT
               (SELECT COALESCE(array_agg(group_id) FILTER (WHERE level >= 1), '{}') FROM g)::text AS grp_r,
               (SELECT COALESCE(array_agg(group_id) FILTER (WHERE level >= 2), '{}') FROM g)::text AS grp_m,
               (SELECT COALESCE(array_agg(group_id) FILTER (WHERE level >= 3), '{}') FROM g)::text AS grp_w,
               (SELECT COALESCE(array_agg(id) FILTER (WHERE lvl >= 1), '{}') FROM nd)::text AS net_r,
               (SELECT COALESCE(array_agg(id) FILTER (WHERE lvl >= 2), '{}') FROM nd)::text AS net_m,
               (SELECT COALESCE(array_agg(id) FILTER (WHERE lvl >= 3), '{}') FROM nd)::text AS net_w,
               (SELECT COALESCE(array_agg(id) FILTER (WHERE lvl >= 1), '{}') FROM d)::text AS dev_r,
               (SELECT COALESCE(array_agg(id) FILTER (WHERE lvl >= 2), '{}') FROM d)::text AS dev_m,
               (SELECT COALESCE(array_agg(id) FILTER (WHERE lvl >= 3), '{}') FROM d)::text AS dev_w,
               (SELECT COALESCE(array_agg(DISTINCT v) FILTER (WHERE v IS NOT NULL), '{}')
                  FROM (SELECT ip AS v FROM nd UNION ALL SELECT ip FROM d) s)::text AS ip_r,
               (SELECT COALESCE(array_agg(DISTINCT v) FILTER (WHERE v IS NOT NULL), '{}')
                  FROM (SELECT hostname AS v FROM nd UNION ALL SELECT hostname FROM d) s)::text AS host_r",
            [$user['id']]
        ) ?? [];
        $sets = [];
        foreach ($row as $kind => $literal) {
            Db::value('SELECT set_config(?, ?, false)', ['ankamon.scope_' . $kind, (string) $literal]);
            if (!in_array($kind, ['ip_r', 'host_r'], true)) {
                $sets[$kind] = array_map('intval', array_filter(explode(',', trim((string) $literal, '{}')), 'strlen'));
            }
        }
        Db::exec('SET ROLE ankamon_scoped');
        Db::exec('SET search_path = ankamon_scoped, public');
        self::$sets = $sets;
    }

    /** Kısıtlı istekte cihaz (devices.id) bu düzeyde kapsamda mı? Kısıtsızda hep true. */
    public static function allowsDevice(int $id, int $level = self::READ): bool
    {
        return self::$sets === null || in_array($id, self::$sets['dev_' . self::suffix($level)] ?? [], true);
    }

    public static function allowsNetDevice(int $id, int $level = self::READ): bool
    {
        return self::$sets === null || in_array($id, self::$sets['net_' . self::suffix($level)] ?? [], true);
    }

    public static function allowsGroup(int $id, int $level = self::READ): bool
    {
        return self::$sets === null || in_array($id, self::$sets['grp_' . self::suffix($level)] ?? [], true);
    }

    public static function requireDevice(int $id, int $level = self::READ): void
    {
        if (!self::allowsDevice($id, $level)) {
            throw self::denied($level, self::allowsDevice($id));
        }
    }

    public static function requireNetDevice(int $id, int $level = self::READ): void
    {
        if (!self::allowsNetDevice($id, $level)) {
            throw self::denied($level, self::allowsNetDevice($id));
        }
    }

    /**
     * Yol düzeyinde düzey denetimi (Router çağırır). Veritabanı ilkeleri zaten görünmezlik sağlar; bu katman,
     * GET ile gizli bilgi veren uçları (terminal/dosya yöneticisi kimlik bilgisi) Yönetme'ye, kayıt düzenlemeyi
     * Değiştirme'ye bağlar ve gövdedeki cihaz listelerini açık bir iletiyle reddeder.
     */
    public static function guard(Request $request, string $pattern): void
    {
        if (self::$sets === null) {
            return;
        }
        $get = $request->method === 'GET';
        $id = isset($request->args['id']) ? (int) $request->args['id'] : null;
        if ($id !== null && str_starts_with($pattern, '/api/devices/{id}')) {
            $level = match (true) {
                $get && preg_match('#/(shell|filemanager)$#', $pattern) === 1 => self::MANAGE,
                $get => self::READ,
                $pattern === '/api/devices/{id}' => self::MODIFY,
                default => self::MANAGE,
            };
            self::requireDevice($id, $level);
        } elseif ($id !== null && str_starts_with($pattern, '/api/network/devices/{id}')) {
            self::requireNetDevice($id, $get ? self::READ : ($pattern === '/api/network/devices/{id}' ? self::MODIFY : self::MANAGE));
        } elseif ($id !== null && str_starts_with($pattern, '/api/network/groups/{id}')) {
            if (!self::allowsGroup($id, $get ? self::READ : self::MODIFY)) {
                throw self::denied($get ? self::READ : self::MODIFY, self::allowsGroup($id));
            }
        } elseif ($id !== null && str_starts_with($pattern, '/api/metrics/{id}')) {
            self::requireDevice($id);
        }
        if ($get) {
            return;
        }
        if ($request->method === 'POST' && $pattern === '/api/network/groups') {
            throw ApiError::forbidden('Varlık erişiminiz gruplarla sınırlı: yeni varlık grubunu yalnız yönetici kurar.');
        }
        if (($request->input('target_mode') ?? null) === 'all_online') {
            throw ApiError::forbidden('Varlık erişiminiz gruplarla sınırlı: "tüm çevrim içi cihazlar" hedefi kullanılamaz, cihazları seçin.');
        }
        $network = str_starts_with($pattern, '/api/network');
        $level = $network && in_array($request->method, ['PUT', 'PATCH', 'DELETE'], true) ? self::MODIFY : self::MANAGE;
        $ids = $request->input('device_ids');
        $ids = is_array($ids) ? $ids : [];
        if (is_numeric($request->input('device_id'))) {
            $ids[] = $request->input('device_id');
        }
        foreach ($ids as $raw) {
            if (!is_numeric($raw)) {
                continue;
            }
            $network ? self::requireNetDevice((int) $raw, $level) : self::requireDevice((int) $raw, $level);
        }
    }

    /**
     * nginx yetki uçlarında asıl isteğin adresi (nginx: fastcgi_param HTTP_X_ORIGINAL_URI $request_uri) — ekran, ses,
     * görev yöneticisi, sohbet ve başarım akışları cihaz kimliğini yolda taşır: /screen/ws/[tür/]<id>, /cast/ws/perf/<id>.
     */
    public static function deviceFromProxiedUri(?string $uri = null): ?int
    {
        $uri ??= (string) ($_SERVER['HTTP_X_ORIGINAL_URI'] ?? '');
        $path = (string) parse_url($uri, PHP_URL_PATH);
        return preg_match('#^/(?:screen|cast)/ws/(?:[a-z]+/)?(\d+)(?:/|$)#', $path, $m) === 1 ? (int) $m[1] : null;
    }

    /** nginx yetki ucu: adresteki cihaz bu düzeyde kapsamda değilse reddeder (adreste cihaz yoksa geçer). */
    public static function guardProxiedUri(int $level): void
    {
        $id = self::deviceFromProxiedUri();
        if ($id !== null) {
            self::requireDevice($id, $level);
        }
    }

    /** PDO hatası kapsam ihlali mi (RLS: "new row violates row-level security policy", yetkisiz tablo)? */
    public static function isViolation(\Throwable $e): bool
    {
        return self::$sets !== null && $e instanceof \PDOException && ($e->errorInfo[0] ?? $e->getCode()) === '42501';
    }

    private static function suffix(int $level): string
    {
        return [self::READ => 'r', self::MANAGE => 'm', self::MODIFY => 'w'][$level] ?? 'w';
    }

    private static function denied(int $level, bool $visible): ApiError
    {
        return $visible
            ? ApiError::forbidden('Bu varlıkta "' . self::LEVEL_NAMES[$level] . '" yetkiniz yok (varlık grubu yetkileri).')
            : new ApiError(404, 'Böyle bir cihaz yok ya da yetki verilen varlık gruplarınızın dışında.');
    }
}
