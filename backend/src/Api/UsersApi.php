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
use Ankamon\Core\Audit;
use Ankamon\Core\Auth;
use Ankamon\Core\Db;
use Ankamon\Core\Request;

/**
 * Kullanıcı yönetimi — yönetici (ankamon). Kullanıcı ekleyebilir yetkisi (users.create, kullanıcı isteği 2026-12-07) olan yönetici
 * olmayan kullanıcı da hesap ekler: yalnız kendi yetkilerinden ve kendi varlık erişiminden verebilir (fazlası reddedilir; bu yetkinin
 * kendisini veremez, yönetici hesap açamaz), listede yalnız kendi eklediği hesapları görür, düzenleme/silme yöneticidedir.
 */
final class UsersApi
{
    /** Kullanıcı ekleyebilir yetkisi: yönetici olmayana yalnız ankamon verir (users.create sahibi başkasına veremez). */
    public const CREATE_FEATURE = 'users.create';

    private const COLUMNS = 'id, username, full_name, is_admin, is_active, to_json(features) AS features, created_by,
                             extract(epoch FROM last_login_at)::bigint AS last_login_at, asset_scope,
                             (SELECT COALESCE(json_agg(json_build_object(\'group_id\', g.group_id, \'level\', g.level)
                                                       ORDER BY g.group_id), \'[]\')
                              FROM user_asset_group_grants g WHERE g.user_id = users.id) AS asset_grants';

    public function features(): array
    {
        $items = [];
        $deps = self::featureDeps();
        foreach (self::featureCatalog() as $key => $label) {
            $items[] = ['key' => $key, 'label' => $label, 'parent' => $deps[$key] ?? null];
        }
        return ['features' => $items];
    }

    /**
     * Kullanıcının kendi oluşturduğu roller (kullanıcı isteği 2026-12-21; göç 125): Kullanıcı ekle / düzenle penceresinde hazır
     * rollerin altında. Kullanıcı ekleyebilen herkes hepsini görür ve kullanır; editable: değiştirip silebilir mi (rolü oluşturan
     * ya da yönetici).
     */
    public function roles(Request $request, array $user): array
    {
        $rows = Db::all("SELECT id, name, hint, to_json(features) AS features, created_by,
                                extract(epoch FROM updated_at)::bigint AS updated_at
                         FROM user_roles ORDER BY lower(name)");
        return ['roles' => array_map(fn (array $r) => [
            'id' => (int) $r['id'], 'name' => $r['name'], 'hint' => $r['hint'],
            'features' => json_decode((string) $r['features'], true) ?: [], 'created_by' => $r['created_by'],
            'updated_at' => (int) $r['updated_at'], 'editable' => self::canEditRole($user, $r),
        ], $rows)];
    }

    /**
     * Rol kaydeder: {name, hint?, features[]}. Aynı adda (büyük/küçük harf ayırmadan) rol varsa ve kaydeden onu değiştirebiliyorsa
     * o rol güncellenir; değiştiremiyorsa reddedilir. Yönetici olmayan yalnız kendi yetkilerinden rol kurabilir (fazlası atılmaz,
     * reddedilir — kullanıcı eklerken de aynı sınır geçerli, bkz. enforceCreatorLimits). Rol var olan hesapları değiştirmez.
     */
    public function saveRole(Request $request, array $user): array
    {
        $name = trim(preg_replace('/\s+/u', ' ', (string) $request->input('name', '')));
        if ($name === '' || mb_strlen($name) > 60) {
            throw ApiError::badRequest('Rol adı 1-60 karakter olmalı.');
        }
        $hint = mb_substr(trim((string) $request->input('hint', '')), 0, 500);
        $features = self::cleanFeatures($request->input('features', []));
        if (!$features) {
            throw ApiError::badRequest('Rol en az bir yetki içermeli.');
        }
        if (!$user['is_admin']) {
            $extra = array_diff($features, self::creatorLimits($user)['features']);
            if ($extra) {
                $labels = self::featureCatalog();
                throw ApiError::forbidden('Rol yalnız sizde olan yetkileri içerebilir. Sizde olmayan: '
                    . implode(', ', array_map(fn ($k) => $labels[$k] ?? $k, $extra)) . '.');
            }
        }
        $old = Db::one('SELECT id, created_by FROM user_roles WHERE lower(name) = lower(?)', [$name]);
        if ($old) {
            if (!self::canEditRole($user, $old)) {
                throw ApiError::forbidden("«{$name}» adında başka bir kullanıcının rolü var; başka bir ad seçin.");
            }
            Db::exec('UPDATE user_roles SET name = ?, hint = ?, features = ?::text[], updated_at = now() WHERE id = ?',
                [$name, $hint, Db::textArray($features), $old['id']]);
            $id = (int) $old['id'];
        } else {
            $id = (int) Db::value('INSERT INTO user_roles (name, hint, features, created_by) VALUES (?, ?, ?::text[], ?) RETURNING id',
                [$name, $hint, Db::textArray($features), (string) $user['username']]);
        }
        Audit::log($user, $request, $old ? 'user_role.update' : 'user_role.create', $name, ['features' => count($features)]);
        return ['id' => $id, 'updated' => (bool) $old];
    }

    public function deleteRole(Request $request, array $user): array
    {
        $role = Db::one('SELECT id, name, created_by FROM user_roles WHERE id = ?', [$request->arg('id')])
            ?? throw ApiError::notFound();
        if (!self::canEditRole($user, $role)) {
            throw ApiError::forbidden('Bu rolü yalnız oluşturan kullanıcı ya da yönetici silebilir.');
        }
        Db::exec('DELETE FROM user_roles WHERE id = ?', [$role['id']]);
        Audit::log($user, $request, 'user_role.delete', (string) $role['name']);
        return ['ok' => true];
    }

    private static function canEditRole(array $user, array $role): bool
    {
        return !empty($user['is_admin']) || (string) $role['created_by'] === (string) $user['username'];
    }

    public function index(Request $request, array $user): array
    {
        $users = $user['is_admin']
            ? Db::all('SELECT ' . self::COLUMNS . ' FROM users ORDER BY username')
            : Db::all('SELECT ' . self::COLUMNS . ' FROM users WHERE created_by = ? AND NOT is_admin ORDER BY username', [$user['username']]);
        return ['users' => array_map(self::userRowForPanel(...), $users), 'limits' => $user['is_admin'] ? null : self::creatorLimits($user)];
    }

    public function create(Request $request, array $admin): array
    {
        if (!$admin['is_admin']) {
            self::enforceCreatorLimits($request, $admin);
        }
        $username = strtolower(trim((string) $request->input('username', '')));
        if (!preg_match('/^[a-z0-9][a-z0-9._-]{2,31}$/', $username)) {
            throw ApiError::badRequest('Kullanıcı adı 3-32 karakter olmalı; küçük harf, rakam, nokta, tire içerebilir.');
        }
        if (Db::value('SELECT 1 FROM users WHERE username = ?', [$username])) {
            throw ApiError::badRequest('Bu kullanıcı adı zaten var.');
        }
        $password = (string) $request->input('password', '');
        if (mb_strlen($password) < 8) {
            throw ApiError::badRequest('Parola en az 8 karakter olmalı.');
        }
        $id = Db::value(
            'INSERT INTO users (username, full_name, password_hash, features, is_active, created_by) VALUES (?, ?, ?, ?::text[], ?, ?)
             RETURNING id',
            [$username, trim((string) $request->input('full_name', '')), password_hash($password, PASSWORD_DEFAULT),
             Db::textArray(self::cleanFeatures($request->input('features', []))),
             (bool) $request->input('is_active', true), (string) $admin['username']]
        );
        self::saveAssetScope((int) $id, $request, $admin);
        Audit::log($admin, $request, 'user.create', $username);
        return ['id' => $id];
    }

    public function update(Request $request, array $admin): array
    {
        $target = Db::one('SELECT id, username FROM users WHERE id = ?', [$request->arg('id')])
            ?? throw ApiError::notFound();
        $isRoot = $target['username'] === Auth::ADMIN_USERNAME;
        // Kapatma isteği sessizce yok sayılmaz, reddedilir (kullanıcı isteği 2026-12-27).
        if ($isRoot && $request->has('is_active') && !$request->input('is_active')) {
            throw ApiError::badRequest(Auth::ADMIN_USERNAME . ' hesabı devre dışı bırakılamaz.');
        }

        if ($request->has('full_name')) {
            Db::exec('UPDATE users SET full_name = ? WHERE id = ?', [trim((string) $request->input('full_name')), $target['id']]);
        }
        if ($request->has('features') && !$isRoot) {
            Db::exec('UPDATE users SET features = ?::text[] WHERE id = ?',
                [Db::textArray(self::cleanFeatures($request->input('features'))), $target['id']]);
        }
        if ($request->has('is_active') && !$isRoot) {
            $active = (bool) $request->input('is_active');
            Db::exec('UPDATE users SET is_active = ? WHERE id = ?', [$active, $target['id']]);
            if (!$active) {
                Auth::revokeUserSessions((int) $target['id'], 'disabled', (string) $admin['username']);
            }
        }
        if (!$isRoot) {
            self::saveAssetScope((int) $target['id'], $request, $admin);
        }
        if ($request->input('password')) {
            $password = (string) $request->input('password');
            if (mb_strlen($password) < 8) {
                throw ApiError::badRequest('Parola en az 8 karakter olmalı.');
            }
            Db::exec('UPDATE users SET password_hash = ? WHERE id = ?', [password_hash($password, PASSWORD_DEFAULT), $target['id']]);
            // Hedefin açık oturumları hemen kapanır ve karşı uçta nedeni söylenir (yöneticinin kendi bu oturumu hariç).
            Auth::revokeUserSessions((int) $target['id'], 'password', (string) $admin['username'], (string) $admin['session_id']);
        }
        Audit::log($admin, $request, 'user.update', $target['username'], ['fields' => array_keys(array_diff_key($request->body(), ['password' => 1]))]);
        return ['ok' => true];
    }

    public function delete(Request $request, array $admin): array
    {
        $target = Db::one('SELECT id, username FROM users WHERE id = ?', [$request->arg('id')])
            ?? throw ApiError::notFound();
        if ($target['username'] === Auth::ADMIN_USERNAME) {
            throw ApiError::badRequest(Auth::ADMIN_USERNAME . ' hesabı silinemez.');
        }
        // Silinmeden önce oturumlar nedeniyle kapatılır (CASCADE de silerdi ama karşı uç "hesabınız silindi" iletisini alsın).
        Auth::revokeUserSessions((int) $target['id'], 'deleted', (string) $admin['username']);
        // Zamanlanmış görevleri kimsenin yetkisiyle çalışmaz: durdurulur (satır kalır; yönetici açıp kaydederse sahibi olur).
        $stopped = Db::exec('UPDATE user_schedules SET enabled = false, next_run_at = NULL, updated_at = now()
            WHERE created_by = ? AND NOT builtin AND enabled', [$target['id']]);
        Db::exec('DELETE FROM users WHERE id = ?', [$target['id']]);
        Audit::log($admin, $request, 'user.delete', $target['username'], ['stopped_schedules' => $stopped]);
        return ['ok' => true];
    }

    /**
     * Varlık grubu yetkileri (göç 066, bkz. Core\AssetGroupScope): asset_scope 'all' | 'groups' ve
     * asset_grants [{group_id, level 1..3}] — gönderildiyse bütün liste yenisiyle değişir. Etkisi hemen başlar
     * (kapsam her istekte yeniden hesaplanır); yöneticiye (is_admin) uygulanmaz.
     */
    private static function saveAssetScope(int $userId, Request $request, array $admin): void
    {
        if ($request->has('asset_scope')) {
            $scope = (string) $request->input('asset_scope');
            if (!in_array($scope, ['all', 'groups'], true)) {
                throw ApiError::badRequest('Varlık erişimi "all" ya da "groups" olmalı.');
            }
            Db::exec('UPDATE users SET asset_scope = ? WHERE id = ?', [$scope, $userId]);
        }
        if (!$request->has('asset_grants')) {
            return;
        }
        $grants = [];
        foreach ((array) $request->input('asset_grants') as $g) {
            $group = (int) ($g['group_id'] ?? 0);
            $level = (int) ($g['level'] ?? 0);
            if ($group > 0 && $level >= 1 && $level <= 3) {
                $grants[$group] = $level;
            }
        }
        Db::transaction(function () use ($userId, $grants, $admin): void {
            Db::exec('DELETE FROM user_asset_group_grants WHERE user_id = ?', [$userId]);
            foreach ($grants as $group => $level) {
                Db::exec('INSERT INTO user_asset_group_grants (user_id, group_id, level, granted_by)
                          SELECT ?, id, ?, ? FROM net_device_groups WHERE id = ?',
                    [$userId, $level, (string) $admin['username'], $group]);
            }
        });
    }

    /**
     * Yönetici olmayan ekleyicinin verebileceği en çok (arayüz yalnız bunları gösterir, sunucu da aşanı reddeder):
     * features — kendi yetkileri (users.create hariç); asset_scope — 'all' ancak kendisi 'all' ise; grants — kendi grup
     * yetkileri ve düzeyleri (kapsamı 'all' ise sınırsız: null).
     * @param array<string,mixed> $user
     * @return array{features: list<string>, asset_scope: string, grants: array<int,int>|null}
     */
    private static function creatorLimits(array $user): array
    {
        $scope = (string) (Db::value('SELECT asset_scope FROM users WHERE id = ?', [$user['id']]) ?? 'all');
        $grants = null;
        if ($scope === 'groups') {
            $grants = [];
            foreach (Db::all('SELECT group_id, level FROM user_asset_group_grants WHERE user_id = ?', [$user['id']]) as $g) {
                $grants[(int) $g['group_id']] = (int) $g['level'];
            }
        }
        $features = array_values(array_diff(array_map(Auth::feature(...), (array) $user['features']), [self::CREATE_FEATURE]));
        return ['features' => $features, 'asset_scope' => $scope, 'grants' => $grants];
    }

    /**
     * Yönetici olmayan ekleyici kendinden fazlasını veremez (yetki yükseltme yolu kapansın): istenen her yetki (üstleri dahil —
     * cleanFeatures ekler) kendisinde olmalı; kendisi grup kısıtlıysa yeni hesap da grup kısıtlı olur ve her grup yetkisi
     * kendi düzeyini aşamaz. İstek bu kurallara uymuyorsa hiçbir şey yazılmadan reddedilir.
     * @param array<string,mixed> $creator
     */
    private static function enforceCreatorLimits(Request $request, array $creator): void
    {
        $limits = self::creatorLimits($creator);
        $extra = array_diff(self::cleanFeatures($request->input('features', [])), $limits['features']);
        if ($extra) {
            $labels = self::featureCatalog();
            throw ApiError::forbidden('Yalnız kendi yetkilerinizi verebilirsiniz. Sizde olmayan: '
                . implode(', ', array_map(fn ($k) => $labels[$k] ?? $k, $extra)) . '.');
        }
        if ($limits['grants'] === null) {
            return;
        }
        if ((string) $request->input('asset_scope', 'all') !== 'groups') {
            throw ApiError::forbidden('Varlık erişiminiz gruplarla sınırlı: yeni kullanıcıya da yalnız gruplarınızdan erişim verilebilir.');
        }
        foreach ((array) $request->input('asset_grants', []) as $g) {
            $group = (int) ($g['group_id'] ?? 0);
            $level = (int) ($g['level'] ?? 0);
            if ($level > ($limits['grants'][$group] ?? 0)) {
                throw ApiError::forbidden('Bir varlık grubunda kendi düzeyinizden yüksek erişim verilemez.');
            }
        }
    }

    /** @return array<string,string> */
    private static function featureCatalog(): array
    {
        return require dirname(__DIR__, 2) . '/config/features.php';
    }

    /** @return array<string,string> alt özellik => üst özellik (bkz. config/feature_deps.php) */
    private static function featureDeps(): array
    {
        return require dirname(__DIR__, 2) . '/config/feature_deps.php';
    }

    /**
     * Yalnız katalogda tanımlı anahtarları bırakır; alt özelliklerin üstünü kendiliğinden ekler
     * (ör. "screen.control" → "screen" → "devices"): üstü olmadan alt özellik arayüzde kullanılamaz.
     */
    private static function cleanFeatures(mixed $features): array
    {
        $wanted = is_array($features) ? array_map('strval', $features) : [];
        $deps = self::featureDeps();
        for ($i = 0; $i < count($wanted); $i++) {
            $parent = $deps[$wanted[$i]] ?? null;
            if ($parent !== null && !in_array($parent, $wanted, true)) {
                $wanted[] = $parent;
            }
        }
        return array_values(array_intersect(array_keys(self::featureCatalog()), $wanted));
    }

    private static function userRowForPanel(array $user): array
    {
        $user['features'] = json_decode((string) $user['features'], true) ?: [];
        $user['asset_grants'] = json_decode((string) ($user['asset_grants'] ?? '[]'), true) ?: [];
        return $user;
    }
}
