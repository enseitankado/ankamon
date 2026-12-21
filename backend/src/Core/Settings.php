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

/** settings tablosu: anahtar → JSON değer. Worker da aynı tabloyu okur. */
final class Settings
{
    /** Varsayılanlar; tabloda olmayan anahtarlar için kullanılır. */
    public const DEFAULTS = [
        // SSH: uzaktan işlemler, toplu komut, arka plan görevleri ve web terminal bu hesabı kullanır.
        'ssh_access' => ['user' => 'root', 'password' => ''],
        // Windows cihaz yönetici hesabı (kullanıcı isteği 2026-12-09): ssh_access Linux (ve macOS) cihazlarınki. Ankamon parolayla
        // bağlandığı Windows cihazda bunu kullanır (worker ssh_trust.sync cihaz başına yazar). Katılım komutuyla anahtar almış
        // Windows cihazlar bu ayardan etkilenmez: katılım betiğinin açtığı hesapla (ssh_access.user) anahtarla bağlanılır.
        'windows_admin_access' => ['user' => 'Administrator', 'password' => ''],
        // Samba: TiHA'nın "Dosya sunucusu" adımı ve ağ paylaşımı taraması kullanır.
        // Bu üç anahtar 2026-12-21'den beri Core\DeviceAdminAccounts listesinin birincil hesaplarıdır (liste kaydedilince yazılır).
        'samba_access' => ['user' => 'root', 'password' => ''],
        // Okulun ders saatleri (bkz. Api\LessonTimesApi): hangi günler ders var (1=Pzt … 7=Paz) ve
        // [{name, start: "HH:MM", end: "HH:MM"}] — Oturumlar çizelgesi oturumu derslere eşler.
        'lesson_times' => ['days' => [1, 2, 3, 4, 5], 'lessons' => []],
        // Okul takvimi (Oturumlar ▸ Şampiyonlar Ligi'nin dönem/yıl sıralaması; bkz. Api\SessionLeagueApi): "AA-GG".
        // Eğitim-öğretim yılı term1_start'ta başlar, 1. dönem term2_start'a dek sürer, 2. dönem term2_end'de biter
        // (yaz tatilinde "dönem" biten 2. dönemdir). Arayüzü yok; MEB takvimi farklıysa settings tablosuna yazılır.
        'school_calendar' => ['term1_start' => '09-01', 'term2_start' => '02-01', 'term2_end' => '06-30'],
        // Ekranlar: cihazda ekran paylaşım programı yoksa (Linux x11vnc, Windows UltraVNC) "Ekran istemcisini kur"
        // (actions/vnc-install) arka planda kendiliğinden çalıştırılsın mı (bkz. worker/ankamon/screen/__main__.py).
        // Linux ve Windows için TEK ayar (kullanıcı isteği 2026-12-09; önceki ayrı Windows anahtarı kaldırıldı). Varsayılan: evet.
        'screen_vnc_autoinstall' => true,
        // Ayarlar ▸ Cihaz erişimi ▸ Cihaz onayları (kullanıcı isteği 2026-12-21): onaylı ama yönetilemeyen cihaz, cihaz yönetici
        // hesaplarıyla (Core\DeviceAdminAccounts) denenip istemci yapılır (worker tasks/auto_client_enroll). Varsayılan: açık.
        'auto_enroll_approved' => true,
        // Ekran izleme ▸ KVKK bildirimi «Okudum, onaylıyorum» (kullanıcı isteği 2026-12-21): onaylayan ve zamanı (epoch sn).
        'screen_kvkk_ack' => ['accepted' => false, 'by' => '', 'at' => 0],
        // Kuruluş (Ayarlar ▸ Kuruluş): bildirim başlıklarında görünür, ntfy konu önerisi bundan türer. il/ilçe/tesis kodları
        // Tesis Envanteri Kodlama Sistemi'nin (il.ilçe.tesis.bina.kat.salon) önekidir: Fiziksel konum alanlarının önerisi ve
        // Demirbaş eklentisinin demirbaş numarası buradan (asıl kaynak; bkz. Core\FacilityInventoryCode).
        // buildings: tesisin bağımsız binaları [{no: 1..N, code: kod adı, name: görünür ad}] — no, kodun 4. parçası (bina).
        // work_hours: tesisin mesai saatleri (null = tanımsız; biçim Core\FacilityWorkHours) — Açık kalan cihaz anomalisi.
        'organization' => ['name' => '', 'code' => '', 'il_kodu' => '', 'ilce_kodu' => '', 'tesis_kodu' => '', 'buildings' => [],
                           'work_hours' => null],
        // ntfy bildirimleri (Anomaliler ▸ Bildirimler; bkz. worker executor/ntfy.py).
        'ntfy' => ['server' => 'https://ntfy.sh', 'topic' => ''],
        // Cihaz sağlığı ▸ Yardım ▸ Denetim türleri (bkz. Api\AnomaliesApi::kinds/updateKind): sürekli izleme kurallarının
        // yönetici ayarları {tür: {every_s?, level?, scan?}} — verilmeyen alan varsayılandır. worker anomaly._due okur.
        'anomaly_kind_overrides' => [],
        // SSH denetiminin otomatik aralığı (gün); null = DIAGNOSE_INTERVAL_DAYS ortam değişkeni (vars. 7). worker
        // tasks/diagnose_schedule ve Api\DiagnoseApi okur.
        'diagnose_interval_days' => null,
        // Ayarlar ▸ Ağ ▸ Bilgisayar adı (kullanıcı isteği 2026-12-04): sunucunun adı yönetilen Linux cihazların hosts dosyasına
        // yazılsın mı — auto (cihaz adı ağdan bulamıyorsa), always, off. worker tasks/server_name_hosts okur.
        'server_name_hosts' => ['mode' => 'auto'],
        // Ağ gerçek mDNS'i taşıyor mu — worker tasks/server_name_network yazar {checked_at, ifaces[], requested_at?}.
        'server_name_network' => [],
    ];

    public static function get(string $key): mixed
    {
        $raw = Db::value('SELECT value FROM settings WHERE key = ?', [$key]);
        $value = $raw === null ? null : json_decode((string) $raw, true);
        $default = self::DEFAULTS[$key] ?? null;
        return is_array($default) && is_array($value) ? array_merge($default, $value) : ($value ?? $default);
    }

    public static function set(string $key, mixed $value): void
    {
        Db::exec(
            'INSERT INTO settings (key, value) VALUES (?, ?::jsonb)
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()',
            [$key, json_encode($value, JSON_UNESCAPED_UNICODE)]
        );
    }
}
