<?php
/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

declare(strict_types=1);

// Özellikler arası bağımlılık (alt özellik => üst özellik): alt özellik yalnız üstüyle birlikte
// kullanılabilir — ör. "shell" Cihazlar sayfasının sağ menüsünden açılır, sayfa ise "devices" ister.
// UsersApi kaydederken üst özelliği kendiliğinden ekler; Kullanıcılar penceresi alt özellikleri
// üstünün altında girintili gösterir ve üstü kapalıyken devre dışı bırakır.
$ozellikBagimliliklari = [
    'devices.manage' => 'devices',
    'devices.unenroll' => 'devices.manage',
    'devices.enroll' => 'network',
    'actions' => 'devices',
    'power' => 'devices',
    'shell' => 'devices',
    'screen' => 'devices',
    'screen.control' => 'screen',
    'screen.lock' => 'screen',
    'screen.screenshot' => 'screen',
    'screen.input' => 'screen',
    'screen.relay' => 'screen',
    'devices.chat' => 'devices',
    'cast' => 'devices',
    'filemanager' => 'devices',
    'taskmgr' => 'devices',
    'devices.backup' => 'devices',
    'devices.restore' => 'devices',
    'devices.removable_backup' => 'devices',
    'devices.login' => 'devices',
    'devices.users' => 'devices',
    'anomalies' => 'devices',
    // Sağlık sekmeleri (göç 094): Durum, Denetle ve Denetim türleri iki bulgu yolundan (anomalies / diagnose) birini ister —
    // tek üst yazılamadığından üstsüz; sayfa sekmeyi ancak bulgu yetkisiyle birlikte açar (page.Anomalies).
    'anomalies.reports.manage' => 'anomalies.reports',
    'anomalies.history' => 'anomalies',
    'anomalies.notify' => 'anomalies',
    'anomalies.notify.manage' => 'anomalies.notify',
    'anomalies.kinds.manage' => 'anomalies.kinds',
    'screen.web' => 'screen',
    'devices.sound' => 'devices',
    'devices.passwords' => 'devices',
    'devices.passwords.root' => 'devices.passwords',
    // Loglar sekmeleri ve Disk kullanımı (göç 094): dışlama Sistem logları sekmesinin, silme Disk kullanımının «Yönetir»idir.
    'logs.system' => 'logs',
    'logs.command' => 'logs',
    'logs.exclude' => 'logs.system',
    'logs.manage' => 'diskusage',
    'sessions.manage' => 'logs',
    'sessions.hosts' => 'logs',
    'leagues.exclude' => 'logs',
    'network.manage' => 'network',
    // Sistem menüsünün ekranları (kullanıcı isteği 2026-12-10): Yönetir → Görür.
    'system.schedules.manage' => 'system.schedules',
    'infra.services.manage' => 'infra.services',
    'backups.manage' => 'backups',
    'system.extensions.manage' => 'system.extensions',
    'system.shutdown.manage' => 'system.shutdown',
    'system.update.manage' => 'system.update',
    // Ayarlar'ın bölümleri (kullanıcı isteği 2026-12-22): Yönetir → Görür. Ekran izleme bölümünü "screen" açar.
    'settings.organization.manage' => 'settings.organization',
    'settings.accounts.manage' => 'settings.accounts',
    'settings.trust.manage' => 'settings.trust',
    'settings.network.manage' => 'settings.network',
    'settings.screen_install' => 'screen',
];

// Eklentilerin kendi yetkileri: ext/<ad>/feature_deps.php aynı biçimde dizi döndürür (çekirdek hiçbir eklentiyi adıyla
// bilmez). Çekirdek anahtarı ezilemez; etkin olmayan eklentinin yetkisi de listelenir (yönetici önceden verebilsin).
foreach (glob(\Ankamon\Core\Extensions::dir() . '/*/feature_deps.php') ?: [] as $eklentiDosyasi) {
    // Eski yetki adları (boards… → devices…, bkz. Auth::feature) yeni adla eşlenir.
    foreach ((array) require $eklentiDosyasi as $alt => $ust) {
        $ozellikBagimliliklari += [\Ankamon\Core\Auth::feature((string) $alt) => \Ankamon\Core\Auth::feature((string) $ust)];
    }
}
return $ozellikBagimliliklari;
