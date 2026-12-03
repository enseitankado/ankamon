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

// Konteyner her başladığında çalışır: ankamon hesabını ve cihaz erişim ayarını (yalnız yoksa) oluşturur.

use Ankamon\Core\Auth;
use Ankamon\Core\Db;
use Ankamon\Core\Settings;

spl_autoload_register(static function (string $class): void {
    if (str_starts_with($class, 'Ankamon\\')) {
        require dirname(__DIR__) . '/src/' . str_replace('\\', '/', substr($class, 8)) . '.php';
    }
});

// Sistem sahibinin adı etapadmin idi (kullanıcı isteği 2026-12-01): hesap aynı kimlik, parola ve tercihlerle ankamon olur;
// geçmiş kayıtlardaki ad değişmez. Bu adı sıradan bir kullanıcı almışsa o hesap ankamon-2, ankamon-3… olur (sahiplik ada bağlı).
$namesake = Db::one('SELECT id, is_admin FROM users WHERE username = ?', [Auth::ADMIN_USERNAME]);
if ($namesake !== null && !$namesake['is_admin']) {
    $n = 2;
    while (Db::value('SELECT 1 FROM users WHERE username = ?', [Auth::ADMIN_USERNAME . '-' . $n])) {
        $n++;
    }
    Db::exec('UPDATE users SET username = ? WHERE id = ?', [Auth::ADMIN_USERNAME . '-' . $n, $namesake['id']]);
    echo "Yönetici olmayan 'ankamon' hesabının adı 'ankamon-{$n}' oldu.\n";
    $namesake = null;
}
if ($namesake === null && Db::exec(
    "UPDATE users SET username = ?, full_name = CASE WHEN full_name = 'Etap Yönetici' THEN 'Ankamon Yöneticisi' ELSE full_name END
      WHERE username = ? AND is_admin", [Auth::ADMIN_USERNAME, Auth::OLD_ADMIN_USERNAME])) {
    echo "Yönetici hesabının adı etapadmin → ankamon oldu (parola aynı).\n";
}

if (!Db::value('SELECT 1 FROM users WHERE username = ?', [Auth::ADMIN_USERNAME])) {
    $password = getenv('ANKAMON_ADMIN_PASSWORD') ?: '';
    if (strlen($password) < 8) {
        fwrite(STDERR, "ANKAMON_ADMIN_PASSWORD .env içinde en az 8 karakter olmalı; ankamon hesabı oluşturulamadı.\n");
        exit(1);
    }
    Db::exec(
        'INSERT INTO users (username, full_name, password_hash, is_admin) VALUES (?, ?, ?, true)',
        [Auth::ADMIN_USERNAME, 'Ankamon Yöneticisi', password_hash($password, PASSWORD_DEFAULT)]
    );
    echo "ankamon hesabı oluşturuldu.\n";
}

// Eski tek-anahtarlı kurulumlardan geçiş: 'device_access' varsa ve 'ssh_access' yoksa taşı.
$legacy = Db::value("SELECT value FROM settings WHERE key = 'device_access'");
if ($legacy !== null && Db::value("SELECT 1 FROM settings WHERE key = 'ssh_access'") === null) {
    Settings::set('ssh_access', json_decode((string) $legacy, true));
    echo "Eski 'device_access' ayarı 'ssh_access' olarak taşındı.\n";
}

// Cihaz erişim bilgisi .env'den: docker-compose.yml BOARD_SSH_* / BOARD_SMB_* adıyla geçirir (install.sh de o adla uyarır);
// DEVICE_* adları terim geçişinden kalan yedek. Önceden yalnız DEVICE_* okunduğundan .env'ye yazılan parola yok sayılıyordu
// (2026-12-03). Ayar bir kez yazılır; sonrası Ayarlar'dan.
if (Db::value("SELECT 1 FROM settings WHERE key = 'ssh_access'") === null) {
    Settings::set('ssh_access', [
        'user' => getenv('BOARD_SSH_USER') ?: getenv('DEVICE_SSH_USER') ?: 'root',
        'password' => getenv('BOARD_SSH_PASSWORD') ?: getenv('DEVICE_SSH_PASSWORD') ?: '',
    ]);
    echo "SSH erişim bilgileri ayarlara yazıldı.\n";
}
if (Db::value("SELECT 1 FROM settings WHERE key = 'samba_access'") === null) {
    Settings::set('samba_access', [
        'user' => getenv('BOARD_SMB_USER') ?: getenv('DEVICE_SMB_USER') ?: 'root',
        'password' => getenv('BOARD_SMB_PASSWORD') ?: getenv('DEVICE_SMB_PASSWORD') ?: '',
    ]);
    echo "Samba erişim bilgileri ayarlara yazıldı.\n";
}
