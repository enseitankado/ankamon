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

namespace Ankamon\Core;

/**
 * Cihazlardaki kullanıcı hesaplarının yetki kuralları (yetki denetimi 2026-12-24): hangi hesap korunur, hangisinin parolası ayrı
 * yetki ister, hesap listesini kim görür. Elle başlatılan görev (JobsApi), zamanlanmış görev (SchedulesApi) ve cihaz listesi
 * (DevicesApi) aynı kuralı buradan alır.
 *
 * Yönetici hesabı yalnız "etapadmin" ve "root" değildir: Ankamon'un cihaza bağlandığı hesap (Ayarlar ▸ Cihaz erişimi, cihaza özel
 * giriş hesabı) ve cihazda yönetici olan her hesap da öyledir. «Kullanıcı parolası» yetkisinin tanımı bunları hariç tutar.
 */
final class DeviceAccounts
{
    /** Adı sabit yönetici hesapları; parolaları kendi adlarındaki yetkiyi ister ("devices.passwords.<hesap>"). */
    public const ADMIN = ['etapadmin', 'root'];

    /** Cihazdaki hesap listesini kullanan işlemlerin yetkileri: biri olan listeyi görür. */
    private const LIST_FEATURES = ['devices.login', 'devices.backup', 'devices.users', 'devices.passwords'];

    /** @return list<string> hazır işlem formundaki "ad1, ad2 …" metninin küçük harfli adları */
    public static function names(mixed $text): array
    {
        return preg_split('/[\s,]+/', mb_strtolower((string) $text), -1, PREG_SPLIT_NO_EMPTY) ?: [];
    }

    /** @return list<string> Ankamon'un cihazlara bağlandığı hesaplar (genel SSH hesabı, Windows yönetici hesabı, cihaza özel hesaplar) */
    public static function connecting(): array
    {
        return array_values(array_unique(array_merge(
            [mb_strtolower((string) (Settings::get('ssh_access')['user'] ?? '') ?: 'root'),
             mb_strtolower((string) (Settings::get('windows_admin_access')['user'] ?? '') ?: 'administrator')],
            array_column(Db::all("SELECT DISTINCT lower(login_user) AS u FROM device_ssh_trust WHERE login_user <> ''"), 'u'),
        )));
    }

    /**
     * Silinemeyen, kilitlenemeyen, ayarları sıfırlanamayan hesaplardan seçilenler: silinirse ya da kilitlenirse cihaz yönetilemez.
     * @param list<string> $names
     * @return list<string>
     */
    public static function blocked(array $names): array
    {
        return array_values(array_unique(array_intersect($names, array_merge(self::ADMIN, self::connecting()))));
    }

    /**
     * Bu hesapların parolasını ayarlamak için "devices.passwords"tan başka gereken yetkiler.
     * @param list<string> $names
     * @param ?list<int> $deviceIds hedef cihazlar; null: bütün cihazlar
     * @return array<string, string> yetki → onu gerektiren hesap
     */
    public static function passwordFeatures(array $names, ?array $deviceIds): array
    {
        $needed = [];
        $connecting = self::connecting();
        foreach ($names as $name) {
            if (in_array($name, self::ADMIN, true)) {
                $needed["devices.passwords.$name"] = $name;
            } elseif (in_array($name, $connecting, true)) {
                $needed['devices.passwords.root'] ??= $name;
            }
        }
        $others = array_values(array_diff($names, self::ADMIN, $connecting));
        if ($others) {
            $where = $deviceIds === null ? '' : ' AND d.id = ANY(?::int[])';
            $admin = Db::value(
                "SELECT lower(a.value->>'name') FROM devices d CROSS JOIN LATERAL jsonb_array_elements(
                        CASE WHEN jsonb_typeof(d.facts->'accounts') = 'array' THEN d.facts->'accounts' ELSE '[]'::jsonb END) a
                 WHERE a.value->>'admin' IN ('true', '1') AND lower(a.value->>'name') = ANY(SELECT jsonb_array_elements_text(?::jsonb))$where
                 LIMIT 1",
                array_merge([json_encode($others, JSON_UNESCAPED_UNICODE)],
                    $deviceIds === null ? [] : ['{' . implode(',', array_map('intval', $deviceIds)) . '}'])
            );
            if ($admin !== null && $admin !== false) {
                $needed['devices.passwords.root'] ??= (string) $admin;
            }
        }
        return $needed;
    }

    /** Yetkisi yetmiyorsa 403. @param list<string> $names @param ?list<int> $deviceIds @param array<string,mixed> $user */
    public static function requirePasswordFeatures(array $names, ?array $deviceIds, array $user): void
    {
        foreach (self::passwordFeatures($names, $deviceIds) as $feature => $account) {
            if (!Auth::can($user, $feature)) {
                throw ApiError::forbidden("$account hesabı cihazın yönetici hesabıdır; parolasını ayarlama yetkiniz yok.");
            }
        }
    }

    /**
     * Cihaz olgularından (devices.facts) hesap listesini, onu kullanan bir işlemin yetkisi olmayan kullanıcı için çıkarır.
     * @param array<string,mixed>|object $facts
     * @param ?array<string,mixed> $user
     */
    public static function visibleFacts(array|object $facts, ?array $user): array|object
    {
        if (is_object($facts) || $user === null) {
            return $facts;
        }
        foreach (self::LIST_FEATURES as $feature) {
            if (Auth::can($user, $feature)) {
                return $facts;
            }
        }
        $facts = array_filter($facts, static fn(string|int $k) => !str_starts_with((string) $k, 'accounts'), ARRAY_FILTER_USE_KEY);
        return $facts ?: new \stdClass();
    }
}
