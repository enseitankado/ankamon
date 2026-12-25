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
 * Cihaz yönetici hesapları (kullanıcı isteği 2026-12-21): Ayarlar ▸ Cihaz erişimi'ndeki «Linux cihaz yönetici hesabı», «Windows cihaz
 * yönetici hesabı» ve «Samba erişimi» bölümleri tek listede birleşti. Her satır bir işletim sistemi (linux | windows | all), bir
 * servis (ssh = uzaktan yönetim bağlantısı, samba = dosya paylaşımı), kullanıcı adı ve parola taşır; aynı sistem ve servis için
 * birden çok hesap girilebilir. Liste sırası önceliktir.
 *
 * Saklama: settings.admin_accounts = [{id, os, service, user, password}]. Eski üç anahtar (ssh_access, windows_admin_access,
 * samba_access) silinmez: her kayıtta listenin o işe uyan İLK hesabından yeniden yazılır, böylece onları okuyan bütün kod (SSH
 * süzgeci, görevler, TiHA eklentisi, Samba paylaşım taraması) değişmeden «birincil» hesabı kullanır. Listenin geri kalanını
 * onaylı cihazların otomatik istemci yapılması (worker tasks/auto_client_enroll) ve Samba paylaşım taraması sırayla dener.
 * Liste hiç kaydedilmemişse (eski kurulum) üç eski anahtardan türetilir.
 *
 * Servis türü seçimi ve Samba türü kaldırıldı (kullanıcı isteği 2026-12-24): her hesap uzaktan yönetim (ssh) hesabıdır; eski kayıtlı
 * samba satırları listeden düşer. samba_access (Samba paylaşım taraması) birincil Windows hesabından yazılır.
 *
 * Parolalar arayüze hiçbir zaman geri gönderilmez (public()); kayıtta boş parola «değiştirme» demektir ve hesap kimliğiyle
 * (id) eşleştirilir.
 */
final class DeviceAdminAccounts
{
    public const KEY = 'admin_accounts';
    /**
     * linux: Linux (eski kayıtlarda «Linux / macOS»: macOS cihazlarda da denenir); macos: yalnız macOS (kullanıcı isteği
     * 2026-12-25); all: her işletim sistemi.
     */
    public const OS = ['linux', 'macos', 'windows', 'all'];
    public const SERVICES = ['ssh'];
    private const MAX = 30;

    /**
     * Kayıtlı liste (parolalarıyla); hiç kaydedilmemişse eski üç anahtardan türetilir.
     * @return list<array{id: string, os: string, service: string, user: string, password: string}>
     */
    public static function all(): array
    {
        $raw = Db::value('SELECT value FROM settings WHERE key = ?', [self::KEY]);
        $list = $raw === null ? null : json_decode((string) $raw, true);
        if (is_array($list) && array_is_list($list)) {
            return array_values(array_filter(array_map([self::class, 'clean'], $list)));
        }
        $out = [];
        foreach ([['ssh_access', 'linux', 'ssh'], ['windows_admin_access', 'windows', 'ssh']] as [$key, $os, $service]) {
            $access = Settings::get($key);
            $out[] = ['id' => $key, 'os' => $os, 'service' => $service, 'user' => (string) ($access['user'] ?? ''),
                'password' => (string) ($access['password'] ?? '')];
        }
        return $out;
    }

    /** Arayüz için: parola yerine password_set. */
    public static function public(): array
    {
        return array_map(static fn(array $a): array => ['id' => $a['id'], 'os' => $a['os'], 'service' => $a['service'], 'user' => $a['user'],
            'password_set' => $a['password'] !== ''], self::all());
    }

    /**
     * Listeyi doğrular ve kaydeder; eski üç anahtarı ilk uygun hesaplardan yeniden yazar.
     * @param mixed $input [{id?, os, service, user, password?}] — boş parola: aynı id'li kayıtlı hesabın parolası korunur
     * @return list<string> denetim kaydı için kısa özet («linux/ssh root» …; parola yok)
     */
    public static function save(mixed $input): array
    {
        if (!is_array($input) || !array_is_list($input)) {
            throw ApiError::badRequest('Cihaz yönetici hesapları geçersiz.');
        }
        if (count($input) > self::MAX) {
            throw ApiError::badRequest('En çok ' . self::MAX . ' cihaz yönetici hesabı girilebilir.');
        }
        $old = [];
        foreach (self::all() as $a) {
            $old[$a['id']] = $a;
        }
        $list = [];
        $seen = [];
        foreach ($input as $i => $item) {
            $n = $i + 1;
            if (!is_array($item)) {
                throw ApiError::badRequest('Cihaz yönetici hesapları geçersiz.');
            }
            $os = (string) ($item['os'] ?? '');
            $service = (string) ($item['service'] ?? 'ssh');
            if (!in_array($os, self::OS, true) || !in_array($service, self::SERVICES, true)) {
                throw ApiError::badRequest("$n. hesabın işletim sistemi ya da servisi geçersiz.");
            }
            $user = trim((string) ($item['user'] ?? ''));
            // Linux'ta (ve her sisteme uygulanan uzaktan yönetim hesabında: o da Linux cihazlara gider) POSIX kullanıcı adı;
            // Windows ve Samba adları büyük harf ve Türkçe harf taşıyabilir (Administrator, Öğretmen); etki alanı hesabı «ALAN\ad».
            $pattern = $service === 'ssh' && $os !== 'windows' ? '/^[a-z_][a-z0-9_.-]{0,31}$/' : ClientInstallAccount::USER_PATTERN;
            if (!preg_match($pattern, $user)) {
                throw ApiError::badRequest("$n. hesabın kullanıcı adı geçersiz" . ($service === 'ssh' && $os !== 'windows'
                    ? ' (' . ($os === 'macos' ? 'macOS' : 'Linux') . ' kullanıcı adı küçük harf, rakam, «_», «.» ve «-» taşıyabilir).' : '.'));
            }
            $id = (string) ($item['id'] ?? '');
            if (!preg_match('/^[a-z0-9_]{1,40}$/', $id) || isset($seen[$id])) {
                $id = bin2hex(random_bytes(6));
            }
            $seen[$id] = true;
            $password = (string) ($item['password'] ?? '');
            if ($password === '' && isset($old[$id])) {
                $password = $old[$id]['password'];
            }
            if (strlen($password) > 256) {
                throw ApiError::badRequest("$n. hesabın parolası çok uzun.");
            }
            $list[] = ['id' => $id, 'os' => $os, 'service' => $service, 'user' => $user, 'password' => $password];
        }
        Settings::set(self::KEY, $list);
        // Birincil hesaplar: eski anahtarları okuyan kod onları kullanır. Uygun hesap yoksa parola boşalır (o işe bağlanılmaz).
        $first = static fn(callable $ok): ?array => array_values(array_filter($list, $ok))[0] ?? null;
        // macOS hesabı birincil Linux/Windows hesabı olmaz (eski anahtarlar bütün Linux ve Windows cihazlarda kullanılır).
        $linux = $first(static fn(array $a) => $a['service'] === 'ssh' && in_array($a['os'], ['linux', 'all'], true));
        $windows = $first(static fn(array $a) => $a['service'] === 'ssh' && in_array($a['os'], ['windows', 'all'], true));
        // Linux hesabı yoksa kullanıcı adı korunur: anahtarlı cihazlara o adla anahtarla bağlanılır (parolasız).
        Settings::set('ssh_access', ['user' => $linux['user'] ?? (Settings::get('ssh_access')['user'] ?: 'root'), 'password' => $linux['password'] ?? '']);
        Settings::set('windows_admin_access', ['user' => $windows['user'] ?? 'Administrator', 'password' => $windows['password'] ?? '']);
        Settings::set('samba_access', ['user' => $windows['user'] ?? 'root', 'password' => $windows['password'] ?? '']);
        return array_map(static fn(array $a): string => "{$a['os']}/{$a['service']} {$a['user']}", $list);
    }

    /** Kayıtlı satırı biçime uydurur; bozuksa null. */
    private static function clean(mixed $a): ?array
    {
        if (!is_array($a) || !in_array($a['os'] ?? null, self::OS, true) || !in_array($a['service'] ?? null, self::SERVICES, true)) {
            return null;
        }
        return ['id' => (string) ($a['id'] ?? ''), 'os' => (string) $a['os'], 'service' => (string) $a['service'],
            'user' => (string) ($a['user'] ?? ''), 'password' => (string) ($a['password'] ?? '')];
    }
}
