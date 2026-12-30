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

use Ankamon\Core\Auth;
use Ankamon\Core\Db;
use Ankamon\Core\DeviceLogSensorStatus;
use Ankamon\Core\Request;
use Ankamon\Core\RestoreOps;
use Ankamon\Core\Settings;

/**
 * Genel bakış ▸ "Öneriler" (kullanıcı isteği 2026-11-24): kullanıcıya gerektiğinde bilgi vermek için tek yer. Her kural
 * ayrı bir işlev (RULES); koşulu tutan kural bir öneri döndürür, tutmayan null. Yeni öneri eklemek = RULES'a bir satır +
 * aynı adlı işlev. Arayüz (page.Dashboard __renderRecommendations) öneriyi düzey rengiyle listeler, "action"a göre düğme koyar.
 *
 * İki küme (kullanıcı isteği 2026-12-26): «group» alert — çalışan sistemde bir şey ters gidiyor ya da onay bekliyor (Genel bakış ▸
 * Uyarılar), tip — kurulumu tamamlayan/iyileştiren öneri (Öneriler). Kural kendi «group»unu vermezse ALERTS belirler.
 *
 * Öneri: {key, group: alert|tip, level: warn|info, title, text, count?, devices?: [{id, label, hostname, ip, online, os_family}],
 *         action?: {type: settings|ready|enroll|page, label, …}}
 *  - settings: Sistem ▸ Ayarlar'ın sekmesini açar {tab}
 *  - ready: hazır işlemi devices için Komut çalıştır penceresinde seçili açar {id}
 *  - enroll: Ankamon istemcisi ekle penceresi (ui.devices.EnrollDialog)
 *  - sshtrust: Sistem ▸ Ayarlar ▸ Cihaz güveni sekmesi (ui.devices.SshTrustPanel.show); devices verilirse o cihazlar seçili açılır
 *  - page: sayfa açar {page, tab?, target?: true — Yedekler'de Kopya yeri penceresi, newRule?: {name, kinds} — Bildirimler'de hazır doldurulmuş kural penceresi}
 *  - password: Profil penceresinin Hesap sekmesi, parola kutusu seçili (ui.profile.ProfileWindow)
 * Yetki: önerinin işlemi kullanıcının yetkisinde değilse öneri gösterilmez (ör. Cihaz erişimi yalnız yönetici).
 */
final class RecommendationsApi
{
    private const RULES = ['initialPassword', 'accessPassword', 'sshApproval', 'sshKeyRejected', 'passwordRejected', 'backupCopy', 'sshRecovery', 'unmanagedComputers', 'noLogForwarding', 'noSensorData', 'wakeOnLanOff', 'syslogUnknownParam', 'newNetDeviceRule'];
    /** Uyarı kümesindeki kurallar (sınıf notu); sshApproval kümesini duruma göre kendisi verir. */
    private const ALERTS = ['sshKeyRejected', 'passwordRejected', 'noLogForwarding', 'noSensorData', 'syslogUnknownParam'];
    /** Yönetilebilir: SSH ile oturum açılabiliyor ve yoklama taze (DevicesApi "manageable" ile aynı). */
    private const MANAGEABLE = "b.ssh_ok AND b.session_checked_at > now() - interval '3 minutes'";

    public function index(Request $request, array $user): array
    {
        $out = [];
        foreach (self::RULES as $rule) {
            $item = $this->{$rule}($user);
            if ($item !== null) {
                $out[] = ['key' => $rule] + $item + ['group' => in_array($rule, self::ALERTS, true) ? 'alert' : 'tip'];
            }
        }
        return ['items' => $out, 'at' => time()];
    }

    /**
     * ankamon hesabının parolası hâlâ kurulumdaki rastgele parola (kullanıcı isteği 2026-12-09; AuthApi::initialPassword): yalnız
     * ankamon'un kendi oturumunda görünür (parolayı kendisi değiştirir); düğmesi Profil ▸ Hesap sekmesini açar. Parola
     * değişince öneri kalkar. Girişte ayrıca soru penceresi açılır (ui.profile.InitialPasswordNotice).
     */
    private function initialPassword(array $user): ?array
    {
        if (!AuthApi::initialPassword($user)) {
            return null;
        }
        return [
            'level' => 'warn',
            'title' => 'ankamon hesabının parolasını değiştirin',
            'text' => 'Ankamon kurulurken ankamon hesabına rastgele bir parola atandı; bu parola kurulum çıktısında gösterildi ve '
                . 'sunucudaki .env dosyasında açık metin olarak duruyor. Yalnız sizin bildiğiniz bir parolayla değiştirin.',
            'hint' => 'Profil ▸ Hesap sekmesinden değiştirilir; değiştirince bu öneri kalkar. Parola en az 8 karakter olmalı.',
            'action' => ['type' => 'password', 'label' => 'Parolayı değiştir…'],
        ];
    }

    /**
     * Önşart: cihazlara erişim için cihaz yönetici parolası tanımlı olmalı. İlk kurulumda (hiçbir parola yok, anahtarla
     * yönetilen cihaz da yok) Genel bakış'ta görünür; arayüz girişte ayrıca uyarı penceresi açar (ui.devices.DeviceAdminPasswordNotice
     * bu kuralın anahtarına — accessPassword — bakar). Kullanıcı isteği 2026-12-09: «root» ve «SSH» geçmez; Linux ve Windows
     * cihazlar için ayrı cihaz yönetici hesabı; parola yokken ağ taramasından onay isteği de açılmaz.
     */
    private function accessPassword(array $user): ?array
    {
        if (!$user['is_admin'] || SshTrustApi::adminPasswordSet(false) || SshTrustApi::adminPasswordSet(true)
            || Db::value("SELECT 1 FROM device_ssh_trust WHERE auth = 'key' LIMIT 1")) {  // anahtarlı cihazda parola gerekmez
            return null;
        }
        return [
            'level' => 'warn',
            'title' => 'Cihazları yönetebilmek için cihaz yönetici parolasını tanımlayın',
            'text' => 'Ankamon ağdaki cihazlara cihaz yönetici hesabıyla bağlanarak onları yönetir. Hesap ve parola Sistem ▸ Ayarlar ▸ '
                . 'Cihaz erişimi sekmesinde Linux ve Windows cihazlar için ayrı ayrı tanımlanır. Parola tanımlanmadan ağda bulunan '
                . 'cihazlar onaya sunulmaz. Giriş ekranındaki İstemci ekle komutuyla katılan bilgisayarlarda parola gerekmez.',
            'hint' => 'Cihaz yönetici hesabı: cihazda tam yetkili yönetici hesabı (Windows cihazlarda varsayılan olarak Windows\'un yerleşik yönetici hesabı).',
            'action' => ['type' => 'settings', 'tab' => 'Cihaz erişimi', 'label' => 'Cihaz yönetici parolasını tanımla'],
        ];
    }

    /** SSH güveni: onay bekleyen yeni cihazlar ve SSH kimliği değişmiş cihazlar (Sistem ▸ Ayarlar ▸ Cihaz güveni). */
    private function sshApproval(array $user): ?array
    {
        if (!$user['is_admin']) {
            return null;
        }
        // Taramayla gelen istek yalnız cihaz yönetici parolası tanımlıyken sayılır (SshTrustApi::shownRequestSql, kullanıcı isteği
        // 2026-12-09); «SSH'i açık» denmez, «yönetim servisi açık» denir.
        $pending = Db::one("SELECT count(*) FILTER (WHERE r.source = 'scan') AS scan, count(*) FILTER (WHERE r.source <> 'scan') AS enroll
                              FROM device_enroll_requests r WHERE " . SshTrustApi::shownRequestSql());
        $scan = (int) $pending['scan'];
        $enroll = (int) $pending['enroll'];
        // Kimliği değişen cihazlar adıyla gösterilir ve «Cihaz güvenini aç…» onları seçili açar (kullanıcı isteği 2026-12-11).
        $changedRows = Db::all(
            "SELECT b.id, COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip), b.mac::text) AS label, b.hostname, host(b.ip) AS ip,
                    b.online, device_os_family(b.id) AS os_family
               FROM device_ssh_trust t JOIN devices b ON b.id = t.device_id
              WHERE t.auth <> 'none' AND cardinality(t.pending_host_keys) > 0 ORDER BY 2"
        );
        $changed = count($changedRows);
        if ($scan + $enroll + $changed === 0) {
            return null;
        }
        $text = [];
        if ($scan) {
            $text[] = 'Ağ taramasında yönetim servisi açık bilgisayar bulundu. Onaylarsanız Ankamon bu cihazlara cihaz yönetici ' .
                'hesabıyla (Sistem ▸ Ayarlar ▸ Cihaz erişimi) bağlanmayı dener; cihazdaki parola farklıysa cihaz yönetilemez. ' .
                'Yönetmeyeceğiniz cihazı reddedin; bir daha sorulmaz.';
        }
        if ($enroll) {
            $text[] = 'Katılım komutunu çalıştıran bilgisayarlar onayınızı bekliyor.';
        }
        $text[] = 'Ankamon tanımadığı cihaza bağlanmaz.' . ($changed ? ' Kimliği değişen cihazın imajı yenilenmiş olabilir ya da yerine ' .
            'başka bir cihaz geçmiştir; emin değilseniz onaylamayın.' : '');
        return [
            // Katılım isteği ve kimlik değişikliği yanıt bekler; yalnız taramada bulunan bilgisayar öneridir.
            'group' => $changed || $enroll ? 'alert' : 'tip',
            'level' => $changed ? 'warn' : 'info',
            'title' => implode(', ', array_filter([
                $scan ? "Ağda yönetim servisi açık $scan yeni cihaz bulundu" : '',
                $enroll ? "$enroll cihaz katılım onayınızı bekliyor" : '',
                $changed ? "$changed cihazda cihaz yönetim kimliği değişti" : '',
            ])),
            'text' => implode(' ', $text),
            'count' => $scan + $enroll + $changed,
            'devices' => array_map(fn($r) => ['id' => (int) $r['id'], 'label' => $r['label'], 'hostname' => $r['hostname'],
                'ip' => $r['ip'], 'online' => (bool) $r['online'], 'os_family' => $r['os_family']], $changedRows),
            'action' => ['type' => 'sshtrust', 'label' => 'Cihaz güvenini aç…'],
        ];
    }

    /**
     * Onaylanan cihaz Ankamon'un cihaz yönetici parolasını kabul etmiyor (kullanıcı isteği 2026-12-09): taramadan onaylanmış,
     * anahtarı henüz kurulmamış cihazda ortak parola cihazdakinden farklı. «Yönetilemeyen bilgisayar» önerisi bu cihazı
     * göstermez (yönetim portu açık, ssh_ok), «anahtar reddediliyor» önerisi de yalnız anahtarlı cihaza bakar. Ret, anahtar
     * kurma denemesinde kesinleşir: worker executor/ssh_key_jobs.install_key giriş parolası reddedilince (sshpass çıkış kodu
     * 5) key_error'a "Parola reddediliyor" notunu yazar; önek orada da tanımlı (PASSWORD_REJECTED), metni iki yerde birlikte
     * değiştir. Çaresi cihazda kurulum komutunu bir kez çalıştırmak: anahtar cihaz tarafından kurulur, parola gerekmez.
     */
    private function passwordRejected(array $user): ?array
    {
        if (!$user['is_admin']) {
            return null;
        }
        $rows = Db::all(
            "SELECT b.id, COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip)) AS label, b.hostname, host(b.ip) AS ip,
                    device_os_family(b.id) AS os_family
               FROM devices b JOIN device_ssh_trust t ON t.device_id = b.id
              WHERE t.auth = 'password' AND t.key_error LIKE 'Parola reddediliyor%' AND cardinality(t.pending_host_keys) = 0
                AND b.online AND b.ssh_ok AND NOT COALESCE(b.session_checked_at > now() - interval '3 minutes', false)
              ORDER BY 2"
        );
        if (!$rows) {
            return null;
        }
        $n = count($rows);
        return [
            'level' => 'warn',
            'title' => $n === 1 ? 'Onayladığınız bir cihaz Ankamon\'un cihaz yönetici parolasını kabul etmiyor'
                : "Onayladığınız $n cihaz Ankamon'un cihaz yönetici parolasını kabul etmiyor",
            'text' => ($n === 1
                    ? 'Cihaz açık, ama cihazdaki yönetici parolası Sistem ▸ Ayarlar ▸ Cihaz erişimi\'nde tanımlı olandan farklı; '
                      . 'bu yüzden Ankamon bağlanamıyor ve cihaz yönetilemiyor. '
                    : 'Cihazlar açık, ama cihazlardaki yönetici parolası Sistem ▸ Ayarlar ▸ Cihaz erişimi\'nde tanımlı olandan '
                      . 'farklı; bu yüzden Ankamon bağlanamıyor ve cihazlar yönetilemiyor. ')
                . 'Cihazda kurulum komutunu bir kez çalıştırırsanız Ankamon parolaya gerek kalmadan, anahtarla bağlanır. '
                . 'Yönetmeyeceğiniz bir cihazsa (başkasına ait bilgisayar…) onayını kaldırın.',
            'count' => $n,
            'devices' => array_map(fn($r) => ['id' => (int) $r['id'], 'label' => $r['label'], 'hostname' => $r['hostname'],
                'ip' => $r['ip'], 'online' => true, 'os_family' => $r['os_family']], $rows),
            'action' => ['type' => 'enroll', 'label' => 'Kurulum komutunu al…'],
        ];
    }

    /**
     * Cihaz Ankamon'un SSH anahtarını reddediyor (kullanıcı isteği 2026-12-07, vaka etap-8ac2b4). Tahtaya imaj yüklenince
     * imajdaki authorized_keys gelir ve anahtar silinir. SSH kimliği imajla birçok tahtada ortak olduğundan «kimlik değişti»
     * uyarısı çıkmaz, cihaz da kendiliğinden düzelmez. Ret anahtarla yapılan sınamayla kesinleşir: worker
     * tasks/ssh_trust_upkeep._key_check key_error'a "Anahtar reddediliyor" notunu yazar. Bu önek orada da tanımlı
     * (KEY_REJECTED); metni iki yerde birlikte değiştir. Çaresi yalnız Linux'ta kendiliğinden işler: «Parolaya izin ver»
     * denir, _upgrade anahtarı ortak parolayla yeniden kurar. Windows'ta yeniden katılım gerekir, bu öneri onu kapsamaz.
     */
    private function sshKeyRejected(array $user): ?array
    {
        if (!$user['is_admin']) {
            return null;
        }
        $rows = Db::all(
            "SELECT b.id, COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip)) AS label, b.hostname, host(b.ip) AS ip,
                    device_os_family(b.id) AS os_family
               FROM devices b JOIN device_ssh_trust t ON t.device_id = b.id
              WHERE t.auth = 'key' AND t.key_error LIKE 'Anahtar reddediliyor%' AND cardinality(t.pending_host_keys) = 0
                AND b.online AND b.ssh_ok AND NOT COALESCE(b.session_checked_at > now() - interval '3 minutes', false)
                AND COALESCE(device_os_family(b.id), 'linux') = 'linux'
              ORDER BY 2"
        );
        if (!$rows) {
            return null;
        }
        $n = count($rows);
        return [
            'level' => 'warn',
            'title' => $n === 1 ? 'Bir cihaz Ankamon\'un giriş anahtarını kabul etmiyor' : "$n cihaz Ankamon'un giriş anahtarını kabul etmiyor",
            'text' => ($n === 1
                    ? 'Cihaz açık ve cihaz yönetim kimliği değişmemiş, ama Ankamon\'un anahtarıyla girişe izin vermiyor; bu yüzden yönetilemiyor. '
                    : 'Cihazlar açık ve cihaz yönetim kimlikleri değişmemiş, ama Ankamon\'un anahtarıyla girişe izin vermiyorlar; bu yüzden '
                      . 'yönetilemiyorlar. ')
                . 'Genellikle cihaza imaj yüklendiği için olur: imaj Ankamon\'un anahtarını siler. Cihazın yönetimi '
                . 'başka bir Ankamon\'a geçmiş de olabilir; o zaman cihazı buradan kaldırın. Cihaz güveni '
                . 'penceresinde «Parolaya izin ver» derseniz Ankamon cihaza ortak parolayla bir kez girer, anahtarını yeniden '
                . 'kurar ve yeniden anahtarla bağlanır. Cihazı yeniden kurmadıysanız önce kimin değiştirdiğini öğrenin.',
            'count' => $n,
            'devices' => array_map(fn($r) => ['id' => (int) $r['id'], 'label' => $r['label'], 'hostname' => $r['hostname'],
                'ip' => $r['ip'], 'online' => true, 'os_family' => $r['os_family']], $rows),
            'action' => ['type' => 'sshtrust', 'label' => 'Cihaz güvenini aç…'],
        ];
    }

    /**
     * Yedekler yalnız bu bilgisayarda duruyor (kullanıcı isteği 2026-12-29: hem yerel hem uzak yedek olsun). Kopya yerini yalnız ankamon
     * tanımlar; kurtarma parolası da o pencerede belirlenir (bu yüzden sshRecovery ayrıca önerilmez).
     */
    private function backupCopy(array $user): ?array
    {
        $o = RestoreOps::overview(false);
        if ($user['username'] !== Auth::ADMIN_USERNAME || !$o['hazir'] || !empty($o['hedef'])
            || Db::value('SELECT 1 FROM backup_disks WHERE NOT paused LIMIT 1')) {
            return null;
        }
        return [
            'level' => 'warn',
            'title' => 'Yedeklerin başka yerde kopyası yok',
            'text' => 'Bu bilgisayar bozulursa yedekler de kaybolur. Ağdaki bir bilgisayarı, ağ diskini ya da takılı bir diski gösterin; her yedekten sonra oraya kilitli bir kopya gönderilir.',
            'action' => ['type' => 'page', 'page' => 'backups', 'target' => true, 'label' => 'Kopya yeri ekle…'],
        ];
    }

    /** Anahtarın şifreli kurtarma kopyası alınmamış: sunucu kaybolursa anahtarlı cihazlara yeniden katılım gerekir. */
    private function sshRecovery(array $user): ?array
    {
        if (!$user['is_admin'] || is_file('/data/ssh-recovery/ankamon-ssh.enc') || $this->backupCopy($user) !== null
            || !Db::value("SELECT 1 FROM device_ssh_trust WHERE auth = 'key' LIMIT 1")) {
            return null;
        }
        return [
            'level' => 'warn',
            'title' => "Ankamon'un giriş anahtarının kurtarma kopyası yok",
            'text' => 'Anahtar yedeklere açık olarak girmez. Sunucu bozulursa cihazlara yeniden erişebilmek için ankamon hesabıyla ' .
                'kurtarma parolası belirleyin; anahtar o parolayla kilitlenip yedeğe girer.',
            'action' => ['type' => 'sshtrust', 'label' => 'Cihaz güvenini aç…'],
        ];
    }

    /**
     * Ağda görünen (son 24 saat) bilgisayar/akıllı tahta türündeki varlıklardan cihaz kaydı olmayan ya da kaydı olup
     * SSH ile yönetilemeyenler: katılım komutuyla (OpenSSH + root parolası) tam entegre olurlar.
     */
    private function unmanagedComputers(array $user): ?array
    {
        if (!Auth::can($user, 'devices.manage')) {
            return null;
        }
        $rows = Db::all(
            "SELECT DISTINCT ON (n.mac) n.mac::text AS mac, host(n.ip) AS ip,
                    COALESCE(NULLIF(n.label, ''), NULLIF(n.hostname, ''), host(n.ip), n.mac::text) AS label, n.os_guess, n.online
               FROM net_devices n
              WHERE n.last_seen_at > now() - interval '24 hours'
                AND COALESCE(NULLIF(n.device_type, ''), n.type_auto) IN ('Bilgisayar', 'Akıllı tahta')
                -- Cihaz kaydı olup SSH'le en az bir kez erişilmiş (donanım bilgisi SSH'le toplanır) cihaz şu an kapalı
                -- olsa da yönetilebilir sayılır.
                AND NOT EXISTS (SELECT 1 FROM devices b WHERE (b.mac = n.mac OR b.wifi_mac = n.mac) AND NOT b.asset_only
                                  AND (b.ssh_ok OR b.facts->>'cpu_model' IS NOT NULL))
              ORDER BY n.mac, n.last_seen_at DESC"
        );
        if (!$rows) {
            return null;
        }
        // Son kullanıcıya (teknik olmayan) yönelik sade metin, bilgisayar listesi yok (kullanıcı isteği 2026-11-26).
        $n = count($rows);
        $found = $n === 1
            ? 'Ağınızda bir bilgisayarın varlığı algılandı, fakat bu bilgisayar Ankamon tarafından yönetilemiyor. '
            : "Ağınızda birçok bilgisayarın ($n adet) varlığı algılandı, fakat bunlar Ankamon tarafından yönetilemiyor. ";
        return [
            'level' => 'info',
            'title' => $n === 1 ? 'Ağda Ankamon tarafından algılanan ama yönetilemeyen bir cihaz var'
                : 'Ağda Ankamon tarafından algılanan ama yönetilemeyen cihazlar var',
            'text' => $found . 'Ankamon\'un yönetmesini istediğiniz bilgisayarlarda kurulum komutunu bir kez çalıştırmanız ' .
                'yeterlidir. Bu komut, bilgisayarda anahtarla korunan güvenli bir yönetim kanalı açar.',
            'count' => $n,
            'action' => ['type' => 'enroll', 'label' => 'Kurulum komutunu al…'],
        ];
    }

    /**
     * Yönetilebilir ama log göndermeyen cihazlar → «Log sunucusunu ayarla» hazır işlemi (kullanıcı isteği 2026-12-09). Ölçüt
     * Cihaz ayrıntıları penceresindeki «Log» satırıyla aynı (Core\DeviceLogSensorStatus): cihaz şu an yönetilebilir, açılışının
     * üstünden yarım saat geçmiş ve son 24 saatte bilgisayar adıyla (yedek: IP'siyle) hiç log gelmemiş. Gün bazlı: kapsamı dar
     * profildeki cihaz saatlerce sessiz kalabilir, ama yönetilen cihaz Ankamon'un oturum yoklaması yüzünden her gün güvenlik
     * logu üretir (Windows log istemcisi de 5 dakikada bir «çalışıyor» kaydı yollar). Yalnız hazır işlemin betiği olan işletim
     * sistemleri: Linux ve — Windows eklentisi etkinse (ext/windows/actions/syslog-target/run.ps1, 2026-12-14) — Windows; betiği
     * olmayan aileye öneri çıkmaz, Linux betiği gitmez. Metinde «SSH» ve «root» geçmez.
     */
    private function noLogForwarding(array $user): ?array
    {
        if (!Auth::can($user, 'actions')) {
            return null;
        }
        $ids = array_map('intval', array_column(Db::all(
            'SELECT b.id FROM devices b WHERE ' . self::MANAGEABLE
            . ' AND ' . DeviceLogSensorStatus::familySql(DeviceLogSensorStatus::LOG_ACTION)
            . ' AND ' . DeviceLogSensorStatus::SETTLED_SQL
        ), 'id'));
        $silent = DeviceLogSensorStatus::silentLogIds($ids);
        $devices = $silent ? self::devices('b.id IN (' . implode(',', $silent) . ')') : [];
        if (!$devices) {
            return null;
        }
        $n = count($devices);
        $one = $n === 1;
        $windows = in_array('windows', DeviceLogSensorStatus::families(DeviceLogSensorStatus::LOG_ACTION), true);
        return [
            'level' => 'warn',
            'title' => "$n yönetilebilir cihazdan log gelmiyor",
            'text' => ($one ? 'Bu cihaz açık ve yönetilebilir durumda ama' : 'Bu cihazlar açık ve yönetilebilir durumda ama')
                . ' son 24 saatte Ankamon\'a hiç log (sistem kaydı) göndermedi: log iletimi ayarlanmamış ya da Ankamon\'a ulaşamıyor. '
                . 'Oturum açma, elektrik kesintisi, ağ kopukluğu gibi olaylar ' . ($one ? 'bu cihazda' : 'bu cihazlarda')
                . ' görülmez. «Log sunucusunu ayarla» ' . ($one ? 'cihazı' : 'cihazları')
                . ', loglarını Ankamon\'un adına (514. port) gönderecek şekilde ayarlar.',
            'hint' => 'Komut çalıştır ▸ Hazır komutlar ▸ Loglar ▸ «Log sunucusunu ayarla»: Linux cihazlarda TiHA\'nın «Merkezi log '
                . 'sunucusu» adımının yaptığı ayarı uygular' . ($windows ? ', Windows cihazlara Ankamon\'un log istemcisini kurar' : '')
                . '; Ankamon\'un adı ve 514. port hazır gelir, cihaz adı çözemezse Ankamon\'un IP adresi yazılır. Sensör verisi için '
                . 'aynı listede Sensörler ▸ «Metrik izlemeyi kur» var.'
                . ($windows ? '' : ' Windows cihazlarda log iletimi Windows eklentisiyle gelir (Sistem ▸ Eklentiler).'),
            'count' => $n,
            'devices' => $devices,
            'action' => ['type' => 'ready', 'id' => DeviceLogSensorStatus::LOG_ACTION, 'label' => 'Log sunucusunu ayarla…'],
        ];
    }

    /**
     * Yönetilebilir ama sensör verisi gelmeyen cihazlar → "Metrik izlemeyi kur" hazır işlemi. Yalnız Ankamon'un sensör/metrik
     * kurulumunu SAĞLADIĞI işletim sistemleri için önerilir (kullanıcı isteği 2026-12-02): yoksa "Metrik izlemeyi kur" penceresi
     * o cihazın OS'una uygulanabilir komut içermeden açılırdı. Destek hazır işlemin betiklerinden okunur
     * (DeviceLogSensorStatus::familySql — bugün Linux; bir eklenti Windows betiği getirince kendiliğinden genişler).
     * «Sensör verisi toplansın» kapalı cihaz (devices.monitor_enabled) bilerek dışarıda bırakılmıştır, önerilmez (2026-12-09).
     * Kullanıcıya dönük metinde "SSH" ve "node_exporter" terimleri geçmez.
     */
    private function noSensorData(array $user): ?array
    {
        if (!Auth::can($user, 'actions')) {
            return null;
        }
        $devices = self::devices('NOT b.exporter_ok AND b.monitor_enabled AND '
            . DeviceLogSensorStatus::familySql(DeviceLogSensorStatus::SENSOR_ACTION));
        if (!$devices) {
            return null;
        }
        return [
            'level' => 'warn',
            'title' => count($devices) . ' yönetilebilir cihazdan sensör verisi gelmiyor',
            'text' => 'Bu cihazlar yönetilebilir durumda ama sensör (sıcaklık, işlemci, disk…) verisi toplanamıyor: cihazda ' .
                'metrik izleme kurulu değil ya da çalışmıyor. Sağlık uyarıları ve Sensörler sayfası bu cihazlarda boş kalır.',
            'hint' => 'Komut çalıştır ▸ Hazır komutlar ▸ Sensörler ▸ «Metrik izlemeyi kur»: sıcaklık, fan, CMOS pili, disk gibi '
                . 'sensörlerin verisini Ankamon\'a açar; kurulu cihazda yeniden çalıştırmak güvenlidir. Log için aynı listede '
                . 'Loglar ▸ «Log sunucusunu ayarla» var.',
            'count' => count($devices),
            'devices' => $devices,
            'action' => ['type' => 'ready', 'id' => DeviceLogSensorStatus::SENSOR_ACTION, 'label' => 'Metrik izlemeyi kur…'],
        ];
    }

    /**
     * Uzaktan uyandırması (Wake-on-LAN) etkin olmayan yönetilebilir cihazlar: donanım bilgisi (worker hwfacts ETH_WOL —
     * kablolu kartın ethtool "Wake-on" değeri; "g" yoksa sihirli paketle uyanmaz). ethtool yoksa (bilgi yok) sayılmaz;
     * facts.wol_service (her açılışta yeniden açan servis) arayüzde ipucu içindir.
     */
    private function wakeOnLanOff(array $user): ?array
    {
        if (!Auth::can($user, 'actions')) {
            return null;
        }
        $devices = self::devices(
            "b.facts->>'eth_wol' IS NOT NULL AND position('g' IN COALESCE(b.facts->>'eth_wol', '')) = 0
             AND COALESCE(device_os_family(b.id), 'linux') = 'linux'"
        );
        if (!$devices) {
            return null;
        }
        return [
            'level' => 'info',
            'title' => count($devices) . ' cihazda uzaktan uyandırma (Wake-on-LAN) etkin değil',
            'text' => 'Bu cihazlar kapalıyken Ankamon\'dan (ya da zamanlanmış görevle) açılamaz. "Uzaktan uyandırmayı etkinleştir" ' .
                'ağ kartında sihirli paketle uyandırmayı açar ve her açılışta yeniden uygular. BIOS\'ta da "Wake on LAN" açık, ' .
                '"ErP/Deep Sleep" kapalı olmalıdır.',
            'count' => count($devices),
            'devices' => $devices,
            'action' => ['type' => 'ready', 'id' => 'wake-on-lan', 'label' => 'Uzaktan uyandırmayı etkinleştir…'],
        ];
    }

    /**
     * Log iletim ayarında rsyslog'un tanımadığı parametre (kullanıcı isteği 2026-12-07). Eski TiHA (m06, Kasım 2026 öncesi)
     * 90-tiha-remote.conf'a action.resumeintervalmultiplier (UDP'de ayrıca UDP.RebindInterval) yazıyordu. Rsyslog 8.2302
     * (Pardus ETAP 23) bunları tanımaz: her başlangıçta hata basar, tam rsyslogd -N1 hep düşer, log iletimi yine çalışır.
     * Tahta imajları bu dosyayı eski haliyle taşıyor. Cihazın son 24 saatteki en son rsyslog başlangıcı bu hatayla
     * geldiyse (hata satırı başlangıçla aynı anda) önerilir. «Log iletim ayarını onar» (actions/syslog-target-repair)
     * düzeltip rsyslog'u yeniden başlatır; sonraki başlangıç temiz geldiğinden öneri kendiliğinden kalkar. Kapalı cihaz
     * açılınca, eski imaj yüklenen tahta yeniden kurulunca öneri yeniden çıkar. Tarama yalnız rsyslogd satırlarına bakar
     * (24 saat ≈ 65 ms, 2026-12-07 canlı).
     */
    private function syslogUnknownParam(array $user): ?array
    {
        if (!Auth::can($user, 'actions')) {
            return null;
        }
        $devices = self::devices(
            "lower(b.hostname) IN (
                 SELECT r.host FROM (
                     SELECT lower(host) AS host,
                            max(received_at) FILTER (WHERE message LIKE '[origin%] start') AS started,
                            max(received_at) FILTER (WHERE message LIKE '%resumeintervalmultiplier%not known%'
                                                        OR message ILIKE '%udp.rebindinterval%not known%') AS bad
                       FROM logs WHERE received_at > now() - interval '24 hours' AND program = 'rsyslogd'
                      GROUP BY 1) r
                  WHERE r.bad >= r.started - interval '10 seconds')
             AND COALESCE(device_os_family(b.id), 'linux') = 'linux'"
        );
        if (!$devices) {
            return null;
        }
        $n = count($devices);
        return [
            'level' => 'info',
            'title' => ($n === 1 ? 'Bir cihazın' : "$n cihazın") . ' log iletim ayarında rsyslog\'un tanımadığı bir parametre var',
            'text' => 'Eski TiHA\'nın yazdığı merkezi log ayarı (/etc/rsyslog.d/90-tiha-remote.conf), cihazdaki rsyslog sürümünün ' .
                'tanımadığı bir parametre içeriyor. Bu yüzden rsyslog her başlangıçta hata basıyor ve yapılandırma doğrulaması ' .
                '(rsyslogd -N1) hep başarısız oluyor. Loglar yine de geliyor. «Log iletim ayarını onar» parametreyi kaldırır; cihaz ' .
                'eski imajla yeniden kurulursa öneri yeniden çıkar.',
            'count' => $n,
            'devices' => $devices,
            'action' => ['type' => 'ready', 'id' => 'syslog-target-repair', 'label' => 'Log iletim ayarını onar…'],
        ];
    }

    /**
     * Ağa yeni eklenen cihaz bildirimi (kullanıcı isteği 2026-11-30): Ankamon en az 1 hafta çalışıp Varlıklar dolduktan sonra,
     * bu türü gönderen açık kural yoksa önerilir; düğme Sağlık ▸ Bildirimler'de hazır doldurulmuş yeni kural penceresini açar.
     */
    private function newNetDeviceRule(array $user): ?array
    {
        if (!Auth::can($user, 'anomalies.notify.manage') || !Auth::can($user, 'anomalies')) {
            return null;
        }
        // Varlık grubu kısıtlı kullanıcının ağ geneli bildirimi kurması kapsamını aşar.
        if (Db::value('SELECT CURRENT_USER') === 'ankamon_scoped') {
            return null;
        }
        $ready = Db::value("SELECT 1 FROM net_networks WHERE created_at <= now() - interval '7 days' LIMIT 1");
        if (!$ready || Db::value("SELECT 1 FROM ntfy_rules WHERE enabled AND (kinds = '{}' OR 'net_new_device' = ANY(kinds)) LIMIT 1")) {
            return null;
        }
        $n = (int) Db::value("SELECT count(*) FROM anomalies WHERE kind = 'net_new_device' AND started_at > now() - interval '7 days'");
        $topic = trim((string) (Settings::get('ntfy')['topic'] ?? ''));
        return [
            'level' => 'info',
            'title' => 'Ağınıza yeni bir cihaz bağlandığında telefonunuza bildirim alabilirsiniz',
            'text' => 'Ankamon ağınızdaki cihazları tanıyacak kadar (en az 1 hafta) çalıştı. Bundan sonra ağda ilk kez görülen her '
                . 'bilgisayar, telefon, yazıcı ya da başka cihaz için size haber verebilir; böylece ağa izinsiz takılan bir cihazı hemen fark edersiniz. '
                . ($n > 0 ? "Son 7 günde ağda $n yeni cihaz görüldü. " : 'Son 7 günde yeni cihaz görülmedi. ')
                . 'Düğmeye basınca bildirim kuralı doldurulmuş olarak açılır; Kaydet\'e basmanız yeterlidir.'
                . ($topic === '' ? ' Bildirim alabilmek için aynı sayfada önce ntfy konusunu da belirleyin.' : ''),
            'count' => $n,
            'action' => ['type' => 'page', 'page' => 'anomalies', 'tab' => 'notifications', 'label' => 'Bildirim kuralı oluştur…',
                'newRule' => ['name' => 'Ağa yeni eklenen cihaz', 'kinds' => ['net_new_device']]],
        ];
    }

    /** Yönetilebilir cihazlardan koşula uyanlar (arayüzün Komut çalıştır penceresine verebileceği biçimde). */
    private static function devices(string $where): array
    {
        return array_map(fn($r) => ['id' => (int) $r['id'], 'label' => $r['label'], 'hostname' => $r['hostname'],
            'ip' => $r['ip'], 'online' => true, 'os_family' => $r['os_family']], Db::all(
            "SELECT b.id, COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip)) AS label, b.hostname, host(b.ip) AS ip,
                    device_os_family(b.id) AS os_family
               FROM devices b WHERE " . self::MANAGEABLE . " AND ($where) ORDER BY 2"
        ));
    }
}
