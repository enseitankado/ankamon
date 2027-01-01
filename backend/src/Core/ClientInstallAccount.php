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
 * İstemci kurulumunda Windows yönetici hesabı (kullanıcı isteği 2026-12-24: «cihaz erişiminde parolası girilmiş bir Windows hesabı
 * yoksa istemci ekleme işlevi bunun bilgisini versin ve Administrator veya yetkili kullanıcı hesabı bilgilerini istesin»).
 *
 * Henüz yönetilmeyen Windows bilgisayara istemci yalnız bir yönetici hesabıyla kurulur (worker executor/client_lifecycle.py, Windows
 * eklentisinin client_windows.py'si).
 * need(): seçilen hedeflerden hangileri hesap ister ve Ayarlar ▸ Cihaz erişimi'nde uygun hesap var mı (arayüz penceresi buna göre
 * sorar). params(): görevle birlikte bir kereliğine verilen hesap — parola params.new'da taşınır: denetim kaydına ve görev
 * okumasına girmez (Api\JobsApi), görev bitince silinir (worker device_media_jobs.scrub), zamanlanmış göreve hiç yazılmaz.
 */
final class ClientInstallAccount
{
    /** Bu hesabı kullanan görev türleri. */
    public const JOB_TYPES = ['client_install', 'client_update', 'auto_client_enroll', 'windows_admin_install'];
    /** Windows hesap adı; isteğe bağlı «ALAN\» öneki (etki alanı hesabı). */
    public const USER_PATTERN = '/^(?:[\p{L}\p{N}_.-]{1,64}\\\\)?[\p{L}_][\p{L}\p{N}_. -]{0,63}$/u';

    /**
     * Anahtarlı kayıtlı ama yönetim girişi şu an tutmayan cihaz (b = devices): servis yanıt veriyor, son 3 dakikada başarılı giriş yok,
     * yavaş da değil — DevicesApi ssh_login_failing ve ssh_slow ile aynı ölçüt. Böyle cihaz «zaten istemci» sayılmaz: kurulum işi
     * girişi sınar, reddediliyorsa istemciyi yeniden kurar (kullanıcı bildirimi 2026-12-26).
     */
    public const REFUSED_SQL = "COALESCE(b.ssh_ok AND NOT b.session_probe_timeout
        AND (b.session_checked_at IS NULL OR b.session_checked_at < now() - interval '3 minutes'), false)";

    /** Ayarlar ▸ Cihaz erişimi'nde Windows'ta kullanılacak, parolası girilmiş uzaktan yönetim hesabı var mı. */
    public static function stored(): bool
    {
        foreach (DeviceAdminAccounts::all() as $a) {
            if ($a['service'] === 'ssh' && in_array($a['os'], ['windows', 'all'], true) && $a['user'] !== '' && $a['password'] !== '') {
                return true;
            }
        }
        return false;
    }

    /**
     * Seçilen hedeflerden henüz anahtarla yönetilmeyen (ya da anahtarı şu an kabul etmeyen) ve cihaza özel parolası olmayan Windows'lar (windows) ile işletim sistemi
     * bilinmeyenler (unknown: worker kurulumda Windows olup olmadığına bakar).
     * @param list<int> $deviceIds
     * @param list<int> $assetIds Ağ ▸ Varlıklar satırları (net_devices); cihaz kaydı MAC'inden bulunur (göç 132)
     * @return array{stored: bool, windows: list<array{id: int, name: string}>, unknown: int}
     */
    public static function need(array $deviceIds, array $assetIds = []): array
    {
        $list = static fn(array $ids): string => '{' . implode(',', array_map('intval', $ids)) . '}';
        $rows = $deviceIds || $assetIds ? Db::all(
            "SELECT b.id, COALESCE(NULLIF(b.label, ''), NULLIF(b.hostname, ''), host(b.ip), b.mac::text) AS name, device_os_family(b.id) AS family
               FROM devices b LEFT JOIN device_ssh_trust t ON t.device_id = b.id
              WHERE (b.id = ANY(?::int[]) OR EXISTS (SELECT 1 FROM net_devices n WHERE n.id = ANY(?::int[]) AND n.mac IN (b.mac, b.wifi_mac)))
                AND (COALESCE(t.auth, 'none') <> 'key' OR " . self::REFUSED_SQL . ") AND t.login_secret IS NULL AND t.root_secret IS NULL
                AND COALESCE(device_os_family(b.id), 'windows') = 'windows'
              ORDER BY name",
            [$list($deviceIds), $list($assetIds)]
        ) : [];
        $windows = array_values(array_filter($rows, static fn(array $r): bool => $r['family'] === 'windows'));
        return ['stored' => self::stored(), 'unknown' => count($rows) - count($windows),
            'windows' => array_map(static fn(array $r): array => ['id' => (int) $r['id'], 'name' => (string) $r['name']], $windows)];
    }

    /**
     * Hesabı Cihaz erişimi listesinin başına ekler (Windows'ta ilk o denenir); parolası hiç girilmemiş Windows satırları listeden
     * çıkar, öteki hesaplar parolalarıyla korunur. @return string denetim kaydı için hesap adı
     */
    public static function store(string $account, string $password): string
    {
        $kept = array_values(array_filter(DeviceAdminAccounts::all(), static fn(array $a): bool => $a['password'] !== ''
            || ($a['user'] !== '' && !($a['os'] === 'windows' && $a['service'] === 'ssh'))));
        DeviceAdminAccounts::save([['os' => 'windows', 'service' => 'ssh', 'user' => $account, 'password' => $password], ...$kept]);
        return $account;
    }

    /**
     * Görev isteğindeki tek kullanımlık hesap ({account, password}) → görev parametreleri; verilmemişse [].
     * @return array{account?: string, new?: string}
     */
    public static function params(Request $request): array
    {
        $password = (string) $request->input('password', '');
        $account = trim((string) $request->input('account', ''));
        if ($password === '' && $account === '') {
            return [];
        }
        $account = $account !== '' ? $account : 'Administrator';
        if (!preg_match(self::USER_PATTERN, $account)) {
            throw ApiError::badRequest('Windows hesap adı geçersiz (ör. Administrator ya da ALAN\\kullanıcı).');
        }
        if ($password === '' || strlen($password) > 256 || preg_match('/[\x00-\x1f]/', $password)) {
            throw ApiError::badRequest('Windows hesabının parolasını girin.');
        }
        return ['account' => $account, 'new' => $password];
    }

    /**
     * Hesap hiç yoksa ve hedeflerin HEPSİ hesap isteyen Windows ise görev başlatılmaz (kuyrukta boşuna başarısız olmasın); karışık
     * seçimde öteki cihazlar çalışır, Windows'ların sonucunda aynı bilgi yazar.
     * @param list<int> $deviceIds
     * @param array<string,mixed> $params
     */
    public static function check(string $type, array $deviceIds, array $params): void
    {
        if (!in_array($type, self::JOB_TYPES, true) || isset($params['new']) || self::stored()) {
            return;
        }
        if (count(self::need($deviceIds)['windows']) === count($deviceIds)) {
            throw ApiError::badRequest('Cihaz erişiminde parolası girilmiş bir Windows hesabı yok. İstemci kurmak için Administrator ya da '
                . 'yetkili bir Windows hesabının bilgilerini girin veya Ayarlar ▸ Cihaz erişimi\'nde tanımlayın.');
        }
    }
}
