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

use Ankamon\Core\Actions;
use Ankamon\Core\AnkamonKeyLabel;
use Ankamon\Core\ApiError;
use Ankamon\Core\AssetRemoval;
use Ankamon\Core\Audit;
use Ankamon\Core\ClientComponents;
use Ankamon\Core\ClientUnenrollItems;
use Ankamon\Core\Db;
use Ankamon\Core\Request;
use Ankamon\Core\Settings;

/**
 * SSH güveni (kullanıcı isteği 2026-11-30; göç 072, worker ankamon/ssh_trust.py): onay bekleyen cihazlar, cihazların SSH
 * kimliği ve bağlanma yöntemi (onaysız / parola / anahtar), cihaza özel root parolası. Yalnız yönetici.
 */
final class SshTrustApi
{
    private const DIR = '/data/ssh';

    public static function publicKey(): string
    {
        return AnkamonKeyLabel::stamp((string) @file_get_contents(self::DIR . '/ankamon_ed25519.pub'), Actions::serverName());
    }

    /** SSH açık kimlikleri (.pub satırları) → sıralı "tür anahtar" listesi (worker parse_host_keys ile aynı). */
    public static function parseHostKeys(string $text): array
    {
        $out = [];
        foreach (array_slice(preg_split('/\R/', $text) ?: [], 0, 20) as $line) {
            if (preg_match('#^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)) ([A-Za-z0-9+/]{40,2000}={0,2})(?:\s|$)#', trim($line), $m)) {
                $out[$m[1] . ' ' . $m[2]] = true;
            }
        }
        $out = array_keys($out);
        sort($out);
        return $out;
    }

    /** Metin dizisi → PostgreSQL text[] yazımı. */
    public static function pgArray(array $items): string
    {
        return '{' . implode(',', array_map(static fn($v) => '"' . addcslashes((string) $v, '"\\') . '"', $items)) . '}';
    }

    /** Cihaz yönetici parolası tanımlı mı: Windows için windows_admin_access, öteki aileler için ssh_access (kullanıcı isteği 2026-12-09). */
    public static function adminPasswordSet(bool $windows): bool
    {
        return (Settings::get($windows ? 'windows_admin_access' : 'ssh_access')['password'] ?? '') !== '';
    }

    /**
     * Onay bekleyen isteklerden gösterilecekler (SQL koşulu, $alias = device_enroll_requests). Ağ taramasıyla gelen istek
     * (source 'scan') yalnız ilgili cihaz yönetici parolası tanımlıyken işler (kullanıcı isteği 2026-12-09): parola yokken
     * onay süreci hiç işlemez — worker tasks/asset_ssh_check de o durumda yeni istek açmaz. Katılım komutuyla gelen istek
     * (anahtarla girilir) parolaya bağlı değildir.
     */
    public static function shownRequestSql(string $alias = 'r'): string
    {
        $windows = "(device_os_family_of($alias.os) = 'windows' OR $alias.family = 'windows')";
        $linuxOk = self::adminPasswordSet(false) ? 'true' : 'false';
        $windowsOk = self::adminPasswordSet(true) ? 'true' : 'false';
        return "($alias.status = 'pending' AND ($alias.source <> 'scan' OR CASE WHEN $windows THEN $windowsOk ELSE $linuxOk END))";
    }

    /**
     * Cihaz kaydının (b) onay durumu; onaylıysa NULL (kullanıcı bildirimi 2026-12-29: kaydı kendiliğinden açılan ama hiç onaylanmamış
     * bilgisayar «Onaylı Cihazlar»da «Onaysız» görünüyor, neden onay bekleyenlerde olmadığı da yazmıyordu). TEK KAYNAK: Cihaz güveni
     * sekmesi ve «Yönetilebilir» ipucu (DevicesApi).
     *   declined: yönetici bağlanma iznini kapattı | rejected: katılım isteği reddedildi | unenrolled: «İstemciyi kaldır» ile çıkarıldı |
     *   no_windows_account / no_linux_account: o ailenin yönetici parolası tanımlı değil, onay sorulmaz (kullanıcı isteği 2026-12-09) |
     *   service_closed: yönetim servisi yanıt vermiyor | soon: servis açık, isteği birazdan açılır (worker tasks/asset_ssh_check).
     */
    public const APPROVAL_STATE_SQL = "(SELECT CASE
            WHEN COALESCE(st.auth, 'none') <> 'none' THEN NULL
            WHEN st.approved_at IS NOT NULL THEN 'declined'
            WHEN device_unenrolled(b.mac) THEN 'unenrolled'
            WHEN (SELECT sq.status FROM device_enroll_requests sq WHERE b.mac::text = ANY(sq.macs) OR b.wifi_mac::text = ANY(sq.macs)
                   ORDER BY sq.status = 'pending' DESC, sq.id DESC LIMIT 1) = 'rejected' THEN 'rejected'
            WHEN device_os_family(b.id) = 'windows' OR EXISTS (SELECT 1 FROM net_devices sn WHERE sn.mac IN (b.mac, b.wifi_mac)
                   AND sn.ssh_check = 'no_windows_account') THEN CASE
                WHEN COALESCE((SELECT ss.value->>'password' FROM settings ss WHERE ss.key = 'windows_admin_access'), '') = '' THEN 'no_windows_account'
                WHEN b.ssh_ok THEN 'soon' ELSE 'service_closed' END
            WHEN COALESCE((SELECT ss.value->>'password' FROM settings ss WHERE ss.key = 'ssh_access'), '') = '' THEN 'no_linux_account'
            WHEN b.ssh_ok THEN 'soon' ELSE 'service_closed' END
        FROM (SELECT 1) one LEFT JOIN device_ssh_trust st ON st.device_id = b.id)";

    /** GET /api/ssh-trust — pencere verisi. */
    public function index(Request $request, array $user): array
    {
        // Onay bekleyenler (kullanıcı isteği 2026-12-09): varlığın Varlıklar'daki adı, bilgisayar adı ve ağda son görülme zamanı
        // (varlık kaydı yoksa isteğin son güncellenme anı); onay penceresi cihaz yönetici parolasının tanımlı olup olmadığını bilir.
        $requests = Db::all(
            "SELECT r.id, r.source, r.hostname, r.os, r.family, array_to_json(r.macs) AS macs, host(r.ip) AS ip, r.key_ok, r.code,
                    array_to_json(r.host_keys) AS host_keys, extract(epoch FROM r.updated_at)::bigint AS at,
                    extract(epoch FROM GREATEST(n.last_seen_at, r.updated_at))::bigint AS seen_at,
                    COALESCE(NULLIF(n.label, ''), NULLIF(n.hostname, ''), NULLIF(r.hostname, ''), n.vendor, host(r.ip)) AS asset_name,
                    (device_os_family_of(r.os) = 'windows' OR r.family = 'windows') AS windows,
                    d.id AS device_id, COALESCE(NULLIF(d.label, ''), d.hostname) AS device_name, host(d.ip) AS device_ip
               FROM device_enroll_requests r
               LEFT JOIN LATERAL (SELECT * FROM devices x WHERE NOT x.asset_only AND (COALESCE(x.mac::text, '') = ANY(r.macs)
                                     OR COALESCE(x.wifi_mac::text, '') = ANY(r.macs)) ORDER BY x.id LIMIT 1) d ON true
               LEFT JOIN LATERAL (SELECT nd.label, nd.hostname, nd.vendor, nd.last_seen_at FROM net_devices nd
                                   WHERE nd.mac::text = ANY(r.macs) ORDER BY nd.last_seen_at DESC NULLS LAST LIMIT 1) n ON true
              WHERE " . self::shownRequestSql() . " ORDER BY r.updated_at DESC"
        );
        $devices = Db::all(
            "SELECT b.id, COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip), b.mac::text) AS name, host(b.ip) AS ip, b.ssh_ok,
                    b.mac::text AS mac, b.wifi_mac::text AS wifi_mac,
                    COALESCE(t.auth, 'none') AS auth, " . self::APPROVAL_STATE_SQL . " AS approval_state,
                    array_to_json(COALESCE(t.host_keys, '{}')) AS host_keys,
                    array_to_json(COALESCE(t.pending_host_keys, '{}')) AS pending_host_keys,
                    (t.root_secret IS NOT NULL) AS has_secret, extract(epoch FROM t.root_rotated_at)::bigint AS root_rotated_at,
                    (t.login_secret IS NOT NULL) AS own_login, COALESCE(t.login_user, '') AS login_user, b.online,
                    (device_os_family(b.id) = 'windows') AS windows,
                    t.key_error, t.approved_by, COALESCE(t.hostkey_renew_due, false) AS renew_due,
                    (SELECT count(*) FROM device_ssh_trust o WHERE o.device_id <> b.id AND o.host_keys && t.host_keys) AS twins
               FROM devices b LEFT JOIN device_ssh_trust t ON t.device_id = b.id
              WHERE NOT b.asset_only
              ORDER BY (t.auth <> 'none' AND cardinality(t.pending_host_keys) > 0) IS TRUE DESC, name, b.id"
        );
        foreach ($devices as &$d) {
            $d['fingerprint'] = self::fingerprint(json_decode((string) $d['host_keys'], true) ?: []);
            $d['pending_fingerprint'] = self::fingerprint(json_decode((string) $d['pending_host_keys'], true) ?: []);
            unset($d['host_keys'], $d['pending_host_keys']);
        }
        unset($d);
        foreach ($requests as &$r) {
            $r['admin_password_set'] = self::adminPasswordSet((bool) $r['windows']);
            $r['fingerprint'] = self::fingerprint(json_decode((string) $r['host_keys'], true) ?: []);
            $r['macs'] = json_decode((string) $r['macs'], true) ?: [];
            unset($r['host_keys']);
        }
        unset($r);
        $enc = '/data/ssh-recovery/ankamon-ssh.enc';
        return [
            'public_key' => self::publicKey(),
            'requests' => $requests,
            'devices' => $devices,
            'recovery_at' => is_file($enc) ? filemtime($enc) : null,
        ];
    }

    /** POST …/requests/{id}/approve — cihaz kaydı açılır ya da (MAC'i tutuyorsa) var olan kayda kimlik ve IP yazılır. */
    public function approve(Request $request, array $user): array
    {
        return ['id' => self::approveRequest($request, $user, (int) $request->arg('id'), (string) $user['username'])];
    }

    /**
     * Bir bekleyen katılım isteğini onaylar: cihaz kaydını açar (ya da MAC'i tutan kayda IP yazar), SSH güvenini kurar ve
     * isteği 'approved' yapar — hepsi tek işlemde. TEK KAYNAK: hem yönetici onayı (approve) hem giriş ekranı İstemci ekle
     * komutlarının otomatik onayı (EnrollApi::done, kullanıcı isteği 2026-12-01) buradan geçer. $decidedBy onaylayanın
     * kullanıcı adı (otomatikte sistem sahibi 'ankamon'); $user audit kaydı için (otomatikte null olabilir). Cihaz id döner.
     * Reddedilmiş istek de onaylanabilir (kullanıcı isteği 2026-12-25: reddedilen cihaza sonradan onay verilebilsin).
     * Hata olursa işlem geri alınır: istek bekliyor olarak kalır ve çağıran aynı bağlantıyla kayıt yazabilir.
     */
    public static function approveRequest(Request $request, ?array $user, int $requestId, string $decidedBy): int
    {
        [$r, $id] = Db::transaction(static fn(): array => self::approveRow($request, $user, $requestId, $decidedBy));
        self::showAsset((string) $r['ip_text'], self::textArray((string) $r['macs']), (string) $r['hostname']);
        self::joinTokenGroup((string) $r['code'], (string) $r['macs']);
        self::applyReportedOs((string) $r['macs'], (string) ($r['os'] ?? ''), (string) ($r['family'] ?? ''));
        // İşletim sistemi bildirilmediyse yukarısı listeyi tazelemez: açık ekranlar kararı yine hemen görsün.
        self::listChanged();
        return $id;
    }

    /**
     * approveRequest'in işlem (transaction) içindeki bölümü.
     * @param array<string,mixed>|null $user
     * @return array{0: array<string,mixed>, 1: int} istek satırı ve cihaz kimliği
     */
    private static function approveRow(Request $request, ?array $user, int $requestId, string $decidedBy): array
    {
        $r = Db::one("SELECT *, host(ip) AS ip_text, macs[1] AS mac1, wifi_macs[1] AS wifi1 FROM device_enroll_requests
                       WHERE id = ? AND status IN ('pending', 'rejected') FOR UPDATE", [$requestId]);
        if (!$r) {
            throw ApiError::notFound('Onay bekleyen istek bulunamadı; başka bir yerden sonuçlandırılmış olabilir.');
        }
        // Kablolu ve Wi-Fi MAC'ine ayrı ayrı açılmış varlık kayıtları (göç 132) tek kayda iner; olağan kayıtlara dokunulmaz.
        Db::value('SELECT claim_asset_device(?::text[], ?::inet)', [$r['macs'], $r['ip_text']]);
        $found = Db::all(
            "SELECT id, asset_only FROM devices WHERE COALESCE(mac::text, '') = ANY(?::text[]) OR COALESCE(wifi_mac::text, '') = ANY(?::text[]) FOR UPDATE",
            [$r['macs'], $r['macs']]
        );
        if (count($found) > 1) {
            throw ApiError::badRequest("Bu MAC adresleri birden çok kayıtlı cihaza ait; önce Varlıklar'da kayıtları düzeltin.");
        }
        // Ankamon'a yeni katılan istemcinin ekleyeni: komutu üreten, komutsuz (taramayla bulunan) istekte onaylayan kullanıcı. Zaten elle
        // bir varlık grubuna alınmış cihaz başkasının düzenlediği varlıktır; ekleyeni yazılmaz.
        if ((!$found || $found[0]['asset_only']) && !Db::value(
            'SELECT 1 FROM net_device_group_members m JOIN net_devices d ON d.id = m.device_id WHERE d.mac::text = ANY(?::text[]) AND NOT m.auto LIMIT 1',
            [$r['macs']])) {
            $owner = (string) $r['code'] === '' ? null : Db::value('SELECT created_by FROM device_enroll_tokens WHERE code = ?', [$r['code']]);
            AssetRemoval::recordAdder(self::textArray((string) $r['macs']), (int) ($owner ?? $user['id'] ?? 0) ?: null);
        }
        if ($found) {
            $id = (int) $found[0]['id'];
            // Varlık kaydının (asset_only) Wi-Fi MAC'i ve adı bilinmez: istemcinin bildirdiği yazılır. Kayıt, aşağıda güven kaydı
            // yazılınca olağan cihaz olur (tetikleyici, göç 132).
            Db::exec("UPDATE devices SET ip = COALESCE(?::inet, ip),
                        hostname = CASE WHEN asset_only THEN COALESCE(NULLIF(?, ''), hostname) ELSE hostname END,
                        -- Taramada başlığından Windows olduğu anlaşılan bilgisayar «Linux» sanılıyor olabilir: güven kaydıyla aynı
                        -- işlemde yazılır, araya giren worker turu ona Linux parolasıyla bağlanmasın.
                        os_family = CASE WHEN asset_only OR ?::text = 'scan' THEN COALESCE(os_family, NULLIF(?, '')) ELSE os_family END,
                        source = CASE WHEN asset_only THEN ? ELSE source END,
                        wifi_mac = CASE WHEN asset_only AND ?::macaddr IS DISTINCT FROM mac THEN COALESCE(wifi_mac, ?::macaddr) ELSE wifi_mac END
                      WHERE id = ?",
                [$r['ip_text'], (string) $r['hostname'], $r['source'], (string) $r['family'], $r['source'], $r['wifi1'], $r['wifi1'], $id]);
        } else {
            $wifi = $r['wifi1'] !== $r['mac1'] ? $r['wifi1'] : null;
            $id = (int) Db::value(
                'INSERT INTO devices (label, hostname, mac, wifi_mac, ip, source, os_family) VALUES (?, ?, ?, ?, ?::inet, ?, ?) RETURNING id',
                [$r['hostname'] ?: $r['ip_text'], $r['hostname'] ?: null, $r['mac1'], $wifi, $r['ip_text'], $r['source'], $r['family']]
            );
        }
        // Katılımdan önce var olan bileşenler cihaza yazılır (istemci kaldırılırken dokunulmaz — göç 108). Yalnız katılım betiği
        // bildirdiyse (komutla gelen istek); taramayla bulunan isteklerin değeri boştur ve var olan kayıt ezilmez.
        if ((string) $r['source'] === 'enroll' && trim((string) ($r['preexisting'] ?? ''), '{}') !== '') {
            Db::exec('UPDATE devices SET preexisting = ?::text[] WHERE id = ?', [$r['preexisting'], $id]);
        }
        // Katılım betiğiyle gelen istemcinin sürümü hemen bilinir (kullanıcı isteği 2026-12-27); taramayla bulunan istekte betik yoktur.
        if ((string) $r['source'] === 'enroll') {
            ClientComponents::recordEnroll($id, (string) $r['family']);
        }
        // Katılım komutuyla gelen ve anahtarla girilebilen: anahtar. Anahtarsız taranan cihaz: yöneticinin onayıyla parola.
        $auth = $r['key_ok'] ? 'key' : 'password';
        Db::exec(
            "INSERT INTO device_ssh_trust (device_id, auth, host_keys, host_keys_at, approved_by, approved_at, first_approved_at, hostkey_renew_due)
             VALUES (?, ?, ?::text[], now(), ?, now(), now(), true)
             ON CONFLICT (device_id) DO UPDATE SET auth = EXCLUDED.auth, host_keys = EXCLUDED.host_keys, host_keys_at = now(),
               pending_host_keys = '{}', pending_at = NULL, key_tried_at = NULL, key_error = '',
               approved_by = EXCLUDED.approved_by, approved_at = now(),
               hostkey_renew_due = device_ssh_trust.hostkey_renew_due OR device_ssh_trust.first_approved_at IS NULL,
               first_approved_at = COALESCE(device_ssh_trust.first_approved_at, now())",
            [$id, $auth, $r['host_keys'], $decidedBy]
        );
        // Bilgisayarı daha önce başka bir Ankamon yönetiyordu (betiğin imzalı ön denetim olgusu «baska»): worker bu Ankamon'un
        // anahtarıyla girip öncekinin izlerini siler (kullanıcı kararı 2026-12-27; executor/client_takeover.py, göç 138).
        $others = $r['key_ok'] ? (string) Db::value(
            "SELECT facts->>'baska' FROM device_enroll_checks WHERE code = ? AND macs && ?::text[] ORDER BY id DESC LIMIT 1",
            [$r['code'], $r['macs']]) : '';
        $previous = AnkamonKeyLabel::names($others);
        if ($previous) {
            Db::exec("UPDATE device_ssh_trust SET takeover_due = true, takeover_from = ?, takeover_tried_at = NULL WHERE device_id = ?", [$others, $id]);
        }
        Db::exec(
            "UPDATE device_enroll_requests SET status = 'approved', decided_at = now(), decided_by = ?, device_id = ? WHERE id = ?",
            [$decidedBy, $id, $r['id']]
        );
        // Aynı bilgisayarın daha ESKİ bekleyen istekleri de kapanır (vaka 2026-12-04: yarıda kalan katılım yeni komutla
        // yinelenince eskisi Varlıklar'da «Onay bekliyor» diye asılı kalıyordu). Daha yeni istek yeni kimlik taşıyabilir: dokunulmaz.
        Db::exec(
            "UPDATE device_enroll_requests SET status = 'approved', decided_at = now(), decided_by = ?, device_id = ?
              WHERE status = 'pending' AND id < ? AND macs && ?::text[]",
            [$decidedBy, $id, $r['id'], $r['macs']]
        );
        // Ayrıcalıklı kipte ("godmode") üretilen komutla gelen istemci "gizli yönetilen" olur: MAC'leri hidden_devices'a
        // yazılır; bundan sonra yönetilebilirliği ayrıcalıklı olmayan kullanıcılardan gizlenir (bkz. Core\PrivilegedMode,
        // göç 105). Hem elle onay hem otomatik onay (EnrollApi::done) buradan geçtiği için tek yer yeter.
        // ?::integer şart: SELECT DISTINCT türü bilinmeyen parametreyi metne çözer, «created_by is of type integer» hatası bütün
        // onayı geri alıyordu (gizli istemci onaylanamıyordu; log penceresinden bulundu 2026-12-25).
        if (Db::value('SELECT 1 FROM device_enroll_tokens WHERE code = ? AND hidden', [$r['code']])) {
            // ?::integer zorunlu: SELECT DISTINCT listesindeki türsüz parametreyi PostgreSQL text sayar, created_by (integer) ile bütün
            // onay düşerdi — bu komutla gelen istemci ne otomatik ne elle onaylanabiliyordu (kullanıcı bildirimi 2026-12-25).
            Db::exec(
                "INSERT INTO hidden_devices (mac, created_by)
                 SELECT DISTINCT lower(m), ?::integer FROM unnest(?::text[] || COALESCE(?::text[], ARRAY[]::text[])) AS m
                  WHERE m IS NOT NULL AND m <> ''
                 ON CONFLICT (mac) DO NOTHING",
                [$user['id'] ?? null, $r['macs'], $r['wifi_macs'] ?? null]
            );
        }
        // Açık onay: «İstemciyi kaldır» ile çıkarılmış bilgisayarsa yeniden eklenme engeli kalkar (göç 096).
        ClientUnenrollItems::readmit($id, $decidedBy);
        Audit::log($user, $request, 'device.ssh.approve', $r['hostname'] . ' ' . $r['mac1'],
            ['device_id' => $id, 'auth' => $auth, 'by' => $decidedBy] + ($previous ? ['devralindi' => implode(', ', $previous)] : []));
        return [$r, $id];
    }

    /**
     * POST …/requests/{id}/reject — istek reddedilir: bilgisayara bağlanılmaz, yeniden sorulmaz. Aynı bilgisayarın daha ESKİ
     * bekleyen istekleri de kapanır (kullanıcı isteği 2026-12-25): yoksa son istek reddedilince altından eskisi çıkar,
     * «İstemcileri onayla (1)» yerinde kalırdı.
     */
    public function reject(Request $request, array $user): array
    {
        $r = Db::transaction(static function () use ($request, $user): ?array {
            $r = Db::one(
                "UPDATE device_enroll_requests SET status = 'rejected', decided_at = now(), decided_by = ?
                  WHERE id = ? AND status = 'pending' RETURNING id, hostname, macs, macs[1] AS mac1",
                [$user['username'], $request->arg('id')]
            );
            if ($r !== null) {
                Db::exec(
                    "UPDATE device_enroll_requests SET status = 'rejected', decided_at = now(), decided_by = ?
                      WHERE status = 'pending' AND id < ? AND macs && ?::text[]",
                    [$user['username'], $r['id'], $r['macs']]
                );
            }
            return $r;
        });
        if ($r === null) {
            throw ApiError::notFound('Onay bekleyen istek bulunamadı; başka bir yerden sonuçlandırılmış olabilir.');
        }
        Audit::log($user, $request, 'device.ssh.reject', trim($r['hostname'] . ' ' . $r['mac1']), ['istek' => (int) $r['id']]);
        self::listChanged();
        return ['ok' => true];
    }

    /**
     * Sonuçlanmamış ya da reddedilmiş son katılım istekleri, MAC → istek (kullanıcı isteği 2026-12-25). Varlıklar'ın ve grup
     * sayfalarının «Yönetilebilir» hücresi «Onay bekliyor» / «Hayır (reddedildi)» yazar; «İstemcileri onayla» bu kimlikle
     * çalışır. Bekleyen istek reddedilenden, yenisi eskisinden önce gelir. Reddin ardından başka bir istekle onaylanan bilgisayar
     * reddedilmiş sayılmaz. $privileged false ise ayrıcalıklı kipte üretilen komutun isteği verilmez (bkz. Core\PrivilegedMode).
     * @return array<string, array{enroll_request_id: ?int, enroll_request_source: ?string, enroll_rejected: ?array<string,mixed>}>
     */
    public static function openRequestsByMac(bool $privileged): array
    {
        $visible = $privileged ? 'true'
            : 'NOT EXISTS (SELECT 1 FROM device_enroll_tokens tk WHERE tk.code = q.code AND tk.hidden)';
        $rows = Db::all(
            "SELECT q.id, q.source, q.status, COALESCE(q.decided_by, '') AS decided_by, extract(epoch FROM q.decided_at)::bigint AS decided_at,
                    array_to_json(q.macs) AS macs
               FROM device_enroll_requests q
              WHERE $visible AND (" . self::shownRequestSql('q') . " OR (q.status = 'rejected' AND NOT EXISTS (
                        SELECT 1 FROM device_enroll_requests a
                         WHERE a.status = 'approved' AND a.macs && q.macs AND a.decided_at > q.decided_at)))
              ORDER BY q.status = 'pending' DESC, q.id DESC"
        );
        $out = [];
        foreach ($rows as $q) {
            $pending = $q['status'] === 'pending';
            foreach (json_decode((string) $q['macs'], true) ?: [] as $mac) {
                $out[strtolower((string) $mac)] ??= [
                    'enroll_request_id' => $pending ? (int) $q['id'] : null,
                    'enroll_request_source' => $pending ? $q['source'] : null,
                    'enroll_rejected' => $pending ? null
                        : ['id' => (int) $q['id'], 'source' => $q['source'], 'by' => $q['decided_by'], 'at' => (int) $q['decided_at']],
                ];
            }
        }
        return $out;
    }

    /**
     * Satırın MAC'lerinden birine düşen istek; yoksa boş alanlar (openRequestsByMac biçiminde).
     * @param array<string, array<string,mixed>> $byMac
     * @param list<?string> $macs
     * @return array<string,mixed>
     */
    public static function openRequestOf(array $byMac, array $macs): array
    {
        foreach ($macs as $mac) {
            $q = $byMac[strtolower((string) $mac)] ?? null;
            if ($q !== null) {
                return $q;
            }
        }
        return ['enroll_request_id' => null, 'enroll_request_source' => null, 'enroll_rejected' => null];
    }

    /** POST …/devices {op, ids}: allow_password | block | accept_identity. */
    public function devices(Request $request, array $user): array
    {
        $ids = '{' . implode(',', array_map('intval', (array) $request->input('ids', []))) . '}';
        $op = (string) $request->input('op');
        Db::exec('INSERT INTO device_ssh_trust (device_id) SELECT id FROM devices WHERE id = ANY(?::int[]) ON CONFLICT DO NOTHING', [$ids]);
        $sql = [
            'allow_password' => "auth = 'password', approved_by = ?, approved_at = now(), key_tried_at = NULL, key_error = '',
                                 hostkey_renew_due = hostkey_renew_due OR first_approved_at IS NULL, first_approved_at = COALESCE(first_approved_at, now())",
            'block' => "auth = 'none', approved_by = ?, approved_at = now()",
            // Yeni kimlikte anahtar durmayabilir (imaj yenilendi): parola yolu yönetici ayrıca izin verince açılır.
            'accept_identity' => "host_keys = pending_host_keys, host_keys_at = now(), pending_host_keys = '{}', pending_at = NULL,
                                  approved_by = ?, approved_at = now()",
        ][$op] ?? throw ApiError::badRequest('Bilinmeyen işlem.');
        $where = $op === 'accept_identity' ? ' AND cardinality(pending_host_keys) > 0' : '';
        $n = Db::exec("UPDATE device_ssh_trust SET $sql WHERE device_id = ANY(?::int[])$where", [$user['username'], $ids]);
        Audit::log($user, $request, 'device.ssh.' . $op, $ids);
        self::listChanged();
        return ['count' => $n];
    }

    /** POST …/devices/{id}/reveal — cihaza özel root parolası (denetim kaydına yazılır). */
    public function reveal(Request $request, array $user): array
    {
        $key = trim((string) @file_get_contents(self::DIR . '/cred.key'));
        if ($key === '') {
            throw ApiError::badRequest('Şifre çözme anahtarı okunamadı.');
        }
        $password = Db::value(
            'SELECT pgp_sym_decrypt(root_secret, ?) FROM device_ssh_trust WHERE device_id = ? AND root_secret IS NOT NULL',
            [$key, $request->arg('id')]
        ) ?? throw ApiError::notFound();
        Audit::log($user, $request, 'device.ssh.reveal', (string) $request->arg('id'));
        return ['password' => $password];
    }

    /** GET …/devices/{id}/login — cihaza özel uzak kullanıcı adı ve bağlantının son durumu (parola dönmez). */
    public function login(Request $request, array $user): array
    {
        return Db::one(
            "SELECT b.id, COALESCE(t.auth, 'none') AS auth, COALESCE(t.login_user, '') AS \"user\", (t.login_secret IS NOT NULL) AS password_set,
                    COALESCE(t.key_error, '') AS key_error, extract(epoch FROM t.key_tried_at)::bigint AS key_tried_at,
                    cardinality(COALESCE(t.host_keys, '{}')) > 0 AS identity_known,
                    cardinality(COALESCE(t.pending_host_keys, '{}')) > 0 AS identity_changed, b.ssh_ok,
                    COALESCE(b.ssh_ok AND b.session_checked_at > now() - interval '3 minutes'
                             AND (t.approved_at IS NULL OR b.session_checked_at > t.approved_at), false) AS connected
               FROM devices b LEFT JOIN device_ssh_trust t ON t.device_id = b.id WHERE b.id = ?",
            [$request->arg('id')]
        ) ?? throw ApiError::notFound();
    }

    /**
     * POST /api/ssh-trust/login {device_id | asset_id, user, password} ya da {device_id, clear: true}: cihaza özel uzak kullanıcı
     * adı ve parola (kullanıcı isteği 2026-12-01; Cihaz ayrıntıları ▸ Uzak bağlantı). Girmek cihazı onaylar (auth = password):
     * parola yalnız sabitlenmiş kimliğe gider; Linux'ta Ankamon bu hesapla anahtarını kurup anahtara geçer (worker
     * tasks/ssh_trust_upkeep). Cihaz kaydı olmayan varlıkta (asset_id) kayıt açılır. Kimliği değişmiş cihazda kimlik kabulü
     * ayrı adımdır (SSH güveni) — burada kendiliğinden kabul edilmez.
     */
    public function saveLogin(Request $request, array $user): array
    {
        $id = (int) $request->input('device_id', 0);
        if ($request->input('clear')) {
            // Genel parola izinsiz denenmesin: parolayla bağlanılan cihaz onaysıza döner (yönetici SSH güveni'nden yeniden izin verir).
            // Cihaz güveni ▸ «Cihaza özel parola» penceresi (kullanıcı isteği 2026-12-22) Ankamon'un verdiği rastgele parolayı da
            // (root_secret) bununla siler: cihaza özel parola tek yerden temizlenir.
            $n = Db::exec("UPDATE device_ssh_trust SET login_user = '', login_secret = NULL, root_secret = NULL, root_rotated_at = NULL,
                           auth = CASE WHEN auth = 'password' AND login_secret IS NOT NULL THEN 'none' ELSE auth END
                           WHERE device_id = ? AND (login_secret IS NOT NULL OR root_secret IS NOT NULL)", [$id]);
            Audit::log($user, $request, 'device.ssh.login.clear', (string) $id);
            self::listChanged();
            return ['id' => $id, 'count' => $n];
        }
        $name = trim((string) $request->input('user', ''));
        $password = (string) $request->input('password', '');
        if (!preg_match('/^[\p{L}\p{N}_][\p{L}\p{N}_.@\\\\-]{0,63}$/u', $name)) {
            throw ApiError::badRequest('Kullanıcı adı geçersiz (harf, rakam, . _ - @ \\ olabilir; boşluk olamaz).');
        }
        if ($password === '' || strlen($password) > 200 || preg_match('/[\x00-\x1f\x7f]/', $password)) {
            throw ApiError::badRequest('Parola gerekli (en çok 200 karakter, tek satır).');
        }
        $key = trim((string) @file_get_contents(self::DIR . '/cred.key'));
        if ($key === '') {
            throw ApiError::badRequest('Şifreleme anahtarı okunamadı; birkaç saniye sonra yeniden deneyin.');
        }
        $pdo = Db::pdo();
        $pdo->beginTransaction();
        try {
            if ($id <= 0) {
                $a = Db::one('SELECT d.*, host(d.ip) AS ip_text FROM net_devices d WHERE d.id = ? FOR UPDATE', [(int) $request->input('asset_id', 0)])
                    ?? throw ApiError::notFound();
                if (empty($a['ip_text'])) {
                    throw ApiError::badRequest('Bu varlığın IP adresi bilinmiyor; önce ağda görülmeli.');
                }
                $id = (int) (Db::value('SELECT id FROM devices WHERE mac = ?::macaddr OR wifi_mac = ?::macaddr ORDER BY id LIMIT 1', [$a['mac'], $a['mac']])
                    ?? Db::value('INSERT INTO devices (label, hostname, mac, ip, source) VALUES (?, ?, ?::macaddr, ?::inet, ?) RETURNING id',
                        [$a['label'] ?: ($a['hostname'] ?: $a['ip_text']), $a['hostname'] ?: null, $a['mac'], $a['ip_text'], 'manual']));
                // Varlığa uzak bağlantı bilgisi girmek açık yeniden eklemedir: «İstemciyi kaldır» engeli kalkar (göç 096).
                ClientUnenrollItems::readmit($id, (string) $user['username']);
            }
            Db::value('SELECT 1 FROM devices WHERE id = ?', [$id]) ?? throw ApiError::notFound();
            // Anahtarla yönetilen cihaz anahtarda kalır (Cihaz güveni ▸ Cihaza özel parola, kullanıcı isteği 2026-12-22): parola
            // yalnız anahtar ileride geçmezse kullanılır; öteki cihazlar parolayla onaylanır.
            Db::exec(
                "INSERT INTO device_ssh_trust (device_id, auth, login_user, login_secret, approved_by, approved_at, first_approved_at, hostkey_renew_due)
                 VALUES (?, 'password', ?, pgp_sym_encrypt(?, ?), ?, now(), now(), true)
                 ON CONFLICT (device_id) DO UPDATE SET login_user = EXCLUDED.login_user, login_secret = EXCLUDED.login_secret,
                   auth = CASE WHEN device_ssh_trust.auth = 'key' THEN 'key' ELSE 'password' END,
                   key_tried_at = CASE WHEN device_ssh_trust.auth = 'key' THEN device_ssh_trust.key_tried_at END,
                   key_error = CASE WHEN device_ssh_trust.auth = 'key' THEN device_ssh_trust.key_error ELSE '' END,
                   approved_by = EXCLUDED.approved_by, approved_at = now(), scanned_at = NULL,
                   hostkey_renew_due = device_ssh_trust.hostkey_renew_due OR device_ssh_trust.first_approved_at IS NULL,
                   first_approved_at = COALESCE(device_ssh_trust.first_approved_at, now())",
                [$id, $name, $password, $key, $user['username']]
            );
            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }
        Audit::log($user, $request, 'device.ssh.login', (string) $id, ['user' => $name]);
        self::listChanged();
        return ['id' => $id];
    }

    /**
     * GET /api/ssh-trust/feed?after=<unix> — o andan beri katılan istemciler (kullanıcı isteği 2026-12-01: sahibin açık arayüzünde
     * sağ altta biriken bildirim): pending = katılım komutunu çalıştırdı, onay bekliyor; added = onaylandı. after yoksa
     * yalnız sunucu saati. Son 10 sn yinelenir (geç kapanan işlem kaçmasın); arayüz key ile eler.
     * 2026-12-03 (kullanıcı isteği): "added" her ONAYLANAN katılım isteğinden de üretilir — zaten kayıtlı bir bilgisayar komutu
     * yeniden çalıştırdığında istemci "eklendi" derken arayüzde kart çıkmıyordu (yalnız ilk onay sayılıyordu). again = cihaz
     * bu katılımdan önce de kayıtlıydı. İstek dışı ilk onaylar (taramadan elle onay) eskisi gibi güven kaydından gelir.
     * 2026-12-23 (kullanıcı isteği): yeni istemci kartı onay anında değil, istemci YÖNETİLEBİLİR olunca (first_managed_at,
     * göç 129) çıkar; parolası/anahtarı tutmayan onaylı istemci için «eklendi» denmez.
     */
    public function feed(Request $request, array $user): array
    {
        $now = (float) Db::value('SELECT extract(epoch FROM clock_timestamp())');
        $after = (float) ($request->query('after') ?? 0);
        if ($after <= 0) {
            return ['now' => $now, 'events' => []];
        }
        // pending_ids: hâlâ onay bekleyen katılım istekleri — başka yerden onaylanan ya da reddedilenin kartı arayüzde kapanır
        // (kullanıcı isteği 2026-12-25).
        $open = Db::all("SELECT id FROM device_enroll_requests WHERE status = 'pending' AND source = 'enroll'");
        return ['now' => $now, 'pending_ids' => array_map('intval', array_column($open, 'id')), 'events' => Db::all(
            "SELECT 'pending:' || r.id AS key, 'pending' AS kind, r.id AS request_id, NULL::int AS device_id, r.hostname AS name, r.hostname, host(r.ip) AS ip,
                    r.macs[1] AS mac, r.os, '' AS approved_by, extract(epoch FROM r.created_at)::bigint AS at, false AS again
               FROM device_enroll_requests r
              WHERE r.status = 'pending' AND r.source = 'enroll' AND r.created_at > to_timestamp(?::float8 - 10)
             UNION ALL
             -- Komutla yeniden katılan, zaten yönetilebilmiş bilgisayar: onay anında «yeniden eklendi».
             SELECT 'added:r' || r.id, 'added', r.id, b.id,
                    COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip), ''), COALESCE(b.hostname, ''), host(b.ip), COALESCE(b.mac, b.wifi_mac)::text,
                    r.os, COALESCE(r.decided_by, ''), extract(epoch FROM r.decided_at)::bigint, true
               FROM device_enroll_requests r JOIN devices b ON b.id = r.device_id
               JOIN device_ssh_trust t ON t.device_id = b.id
              WHERE r.status = 'approved' AND r.source = 'enroll' AND r.decided_at > to_timestamp(?::float8 - 10)
                AND t.first_managed_at < r.decided_at - interval '5 seconds'
             UNION ALL
             -- Yeni istemci: yalnız YÖNETİLEBİLİR olduğu an (onaydan sonraki ilk başarılı giriş — göç 129; kullanıcı isteği
             -- 2026-12-23). Cihaz güveninden onaylanıp parolası/anahtarı tutmayan istemci için kart çıkmaz; girilebilir olunca çıkar.
             SELECT 'added:m' || b.id || ':' || extract(epoch FROM t.first_managed_at)::bigint, 'added', NULL, b.id,
                    COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip), ''), COALESCE(b.hostname, ''), host(b.ip), COALESCE(b.mac, b.wifi_mac)::text,
                    COALESCE((SELECT q.os FROM device_enroll_requests q WHERE q.device_id = b.id ORDER BY q.id DESC LIMIT 1), ''),
                    COALESCE((SELECT q.decided_by FROM device_enroll_requests q WHERE q.device_id = b.id AND q.status = 'approved'
                               ORDER BY q.decided_at DESC NULLS LAST LIMIT 1), t.approved_by),
                    extract(epoch FROM t.first_managed_at)::bigint, false
               FROM device_ssh_trust t JOIN devices b ON b.id = t.device_id
              WHERE t.first_managed_at > to_timestamp(?::float8 - 10)
              ORDER BY at LIMIT 100",
            [$after, $after, $after]
        )];
    }

    /** Katılım bildirimi geldi (EnrollApi::done): istemci Varlıklar'da hemen görünür, açık grid'ler tazelenir. */
    public static function enrollNoticed(int $requestId): void
    {
        $r = Db::one('SELECT host(ip) AS ip, macs, hostname FROM device_enroll_requests WHERE id = ?', [$requestId]);
        if ($r) {
            self::showAsset((string) $r['ip'], self::textArray((string) $r['macs']), (string) $r['hostname']);
        }
    }

    /**
     * Onaylanan katılımda cihazın KENDİ bildirdiği işletim sistemi Varlıklar'a hemen yazılır (kullanıcı isteği 2026-12-03): ağ
     * taraması MAC bloğuna bakıp (ör. ETAP tahtalarıyla aynı Clevo bloğundaki Windows dizüstü) "Akıllı tahta" / "Pardus ETAP"
     * diyordu. Windows/macOS → "Bilgisayar"; Linux'ta tür, akıllı tahta tahmini ise "Bilgisayar" olur, değilse taramaya kalır.
     * Kendini ETAP olarak bildiren cihaza dokunulmaz. Elle seçilmiş tür (device_type) ezilmez. Worker tarafı aynı kuralı
     * sonraki taramalarda korur (netscan store.self_reported).
     */
    private static function applyReportedOs(string $macs, string $os, string $family): void
    {
        $os = trim($os);
        if ($os === '' || stripos($os, 'etap') !== false) {
            return;
        }
        $pc = in_array($family, ['windows', 'macos'], true);
        Db::exec(
            "UPDATE net_devices SET os_guess = ?, os_guess_at = now(), etap = NULL,
                    type_auto = CASE WHEN ?::boolean OR type_auto IN ('', 'Akıllı tahta') THEN 'Bilgisayar' ELSE type_auto END
              WHERE mac::text = ANY(?::text[])",
            [$os, $pc ? 'true' : 'false', $macs]
        );
        Db::exec('UPDATE devices SET etap = NULL WHERE mac::text = ANY(?::text[]) OR wifi_mac::text = ANY(?::text[])', [$macs, $macs]);
        self::listChanged();
    }

    /** "{a,b}" → ['a', 'b'] (MAC dizisi: tırnaksız). */
    private static function textArray(string $pg): array
    {
        return array_values(array_filter(explode(',', trim($pg, '{}'))));
    }

    /**
     * İstemcinin MAC'lerinden hiçbiri varlık olarak kayıtlı değilse satırını açar (ağ taraması beklenmez); liste sürümü artar.
     * Sanal kartlar yüzünden MAC'lerin ilki ağdaki kart olmayabilir: sunucunun ARP tablosunda o IP'nin MAC'i tercih edilir.
     */
    private static function showAsset(string $ip, array $macs, string $hostname): void
    {
        if ($ip !== '' && $macs && !Db::value('SELECT 1 FROM net_devices WHERE mac::text = ANY(?::text[])', [self::pgArray($macs)])) {
            $mac = $macs[0];
            foreach (@file('/proc/net/arp') ?: [] as $line) {
                $f = preg_split('/\s+/', trim($line)) ?: [];
                if (($f[0] ?? '') === $ip && in_array(strtolower($f[3] ?? ''), $macs, true)) {
                    $mac = strtolower($f[3]);
                }
            }
            Db::exec(
                "INSERT INTO net_devices (network_id, mac, ip, hostname, source, online, first_seen_at, last_seen_at, state_changed_at)
                 SELECT n.id, ?::macaddr, ?::inet, ?, 'scan', true, now(), now(), now() FROM net_networks n WHERE ?::inet << n.cidr
                  ORDER BY masklen(n.cidr) DESC LIMIT 1 ON CONFLICT (mac) DO NOTHING",
                [$mac, $ip, $hostname, $ip]
            );
            Db::exec("SELECT pg_notify('ankamon_netscan', 'sweep')");  // üretici, tür ve öteki bilgiler taramayla dolar
        }
        self::listChanged();
    }

    /** Komut bir varlık grubu için üretildiyse (göç 121) eklenen istemcinin varlık kaydı o gruba girer. */
    private static function joinTokenGroup(string $code, string $macs): void
    {
        $group = $code === '' ? 0 : (int) Db::value('SELECT group_id FROM device_enroll_tokens WHERE code = ?', [$code]);
        if ($group > 0) {
            // Kayıtlı ağların dışından (ör. yönlendirilen başka alt ağ) katılan istemcide showAsset varlık açmaz: grup ataması
            // düşmesin, ekleyen kullanıcı istemcisini görebilsin diye varlık ilk ağın altına (elle eklenen gibi) açılır.
            Db::exec(
                "INSERT INTO net_devices (network_id, mac, ip, hostname, source)
                 SELECT (SELECT min(id) FROM net_networks), COALESCE(d.mac, d.wifi_mac), d.ip, COALESCE(d.hostname, ''), 'manual' FROM devices d
                  WHERE EXISTS (SELECT 1 FROM net_networks) AND (d.mac::text = ANY(?::text[]) OR d.wifi_mac::text = ANY(?::text[]))
                    AND NOT EXISTS (SELECT 1 FROM net_devices n WHERE n.mac::text = ANY(?::text[]))
                  LIMIT 1 ON CONFLICT DO NOTHING", [$macs, $macs, $macs]);
            Db::exec(
                'INSERT INTO net_device_group_members (group_id, device_id)
                 SELECT ?, n.id FROM net_devices n WHERE n.mac::text = ANY(?::text[])
                 ON CONFLICT (group_id, device_id) DO UPDATE SET auto = false WHERE net_device_group_members.auto',
                [$group, $macs]
            );
            self::listChanged();
        }
    }

    /** Varlıklar sayfaları sürüm değişince listeyi hemen yeniden okur (NetworkApi::state); worker da hemen uyanır. */
    private static function listChanged(): void
    {
        Db::exec('UPDATE netscan_state SET version = version + 1 WHERE id = 1');
        self::wakeWorker();
    }

    /**
     * Worker'ın hızlı görevleri (SSH güveni bakımı: süzgeç dosyaları, kimlik sabitleme, anahtara geçiş; oturum yoklaması) beklemeden
     * çalışsın (kullanıcı isteği 2026-12-07: onay/işlem «Yönetilebilir»e ve SSH güveni tablosuna hemen yansısın — önceden bir sonraki
     * worker turunu, ~10 sn ve üstü, bekliyordu). Bildirim işlem içindeyse commit'te gider (bkz. worker ankamon/__main__.py LISTEN).
     */
    public static function wakeWorker(): void
    {
        Db::exec("SELECT pg_notify('ankamon_worker', 'ssh_trust')");
    }

    /** ssh-keygen -l ile aynı yazım; ed25519 varsa o, yoksa ilk anahtar. */
    private static function fingerprint(array $keys): string
    {
        foreach ($keys as $k) {
            if (str_starts_with((string) $k, 'ssh-ed25519 ')) {
                $keys = [$k];
                break;
            }
        }
        if (!$keys) {
            return '';
        }
        $raw = base64_decode(explode(' ', (string) $keys[0])[1] ?? '', true);
        return $raw ? 'SHA256:' . rtrim(base64_encode(hash('sha256', $raw, true)), '=') : '';
    }
}
