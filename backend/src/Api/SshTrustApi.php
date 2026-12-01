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

namespace Ankamon\Api;

use Ankamon\Core\ApiError;
use Ankamon\Core\Audit;
use Ankamon\Core\Db;
use Ankamon\Core\Request;

/**
 * SSH güveni (kullanıcı isteği 2026-11-30; göç 072, worker ankamon/ssh_trust.py): onay bekleyen cihazlar, cihazların SSH
 * kimliği ve bağlanma yöntemi (onaysız / parola / anahtar), cihaza özel root parolası. Yalnız yönetici.
 */
final class SshTrustApi
{
    private const DIR = '/data/ssh';

    public static function publicKey(): string
    {
        return trim((string) @file_get_contents(self::DIR . '/ankamon_ed25519.pub'));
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

    /** GET /api/ssh-trust — pencere verisi. */
    public function index(Request $request, array $user): array
    {
        $requests = Db::all(
            "SELECT r.id, r.source, r.hostname, r.os, r.family, array_to_json(r.macs) AS macs, host(r.ip) AS ip, r.key_ok, r.code,
                    array_to_json(r.host_keys) AS host_keys, extract(epoch FROM r.updated_at)::bigint AS at,
                    d.id AS device_id, COALESCE(NULLIF(d.label, ''), d.hostname) AS device_name, host(d.ip) AS device_ip
               FROM device_enroll_requests r
               LEFT JOIN LATERAL (SELECT * FROM devices x WHERE COALESCE(x.mac::text, '') = ANY(r.macs)
                                     OR COALESCE(x.wifi_mac::text, '') = ANY(r.macs) ORDER BY x.id LIMIT 1) d ON true
              WHERE r.status = 'pending' ORDER BY r.updated_at DESC"
        );
        $devices = Db::all(
            "SELECT b.id, COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip), b.mac::text) AS name, host(b.ip) AS ip, b.ssh_ok,
                    COALESCE(t.auth, 'none') AS auth, array_to_json(COALESCE(t.host_keys, '{}')) AS host_keys,
                    array_to_json(COALESCE(t.pending_host_keys, '{}')) AS pending_host_keys,
                    (t.root_secret IS NOT NULL) AS has_secret, extract(epoch FROM t.root_rotated_at)::bigint AS root_rotated_at,
                    t.key_error, t.approved_by, COALESCE(t.hostkey_renew_due, false) AS renew_due,
                    (SELECT count(*) FROM device_ssh_trust o WHERE o.device_id <> b.id AND o.host_keys && t.host_keys) AS twins
               FROM devices b LEFT JOIN device_ssh_trust t ON t.device_id = b.id
              ORDER BY name, b.id"
        );
        foreach ($devices as &$d) {
            $d['fingerprint'] = self::fingerprint(json_decode((string) $d['host_keys'], true) ?: []);
            $d['pending_fingerprint'] = self::fingerprint(json_decode((string) $d['pending_host_keys'], true) ?: []);
            unset($d['host_keys'], $d['pending_host_keys']);
        }
        unset($d);
        foreach ($requests as &$r) {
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
     */
    public static function approveRequest(Request $request, ?array $user, int $requestId, string $decidedBy): int
    {
        $pdo = Db::pdo();
        $pdo->beginTransaction();
        $r = Db::one("SELECT *, host(ip) AS ip_text, macs[1] AS mac1, wifi_macs[1] AS wifi1 FROM device_enroll_requests
                       WHERE id = ? AND status = 'pending' FOR UPDATE", [$requestId]);
        if (!$r) {
            $pdo->rollBack();
            throw ApiError::notFound();
        }
        $found = Db::all(
            "SELECT id FROM devices WHERE COALESCE(mac::text, '') = ANY(?::text[]) OR COALESCE(wifi_mac::text, '') = ANY(?::text[]) FOR UPDATE",
            [$r['macs'], $r['macs']]
        );
        if (count($found) > 1) {
            $pdo->rollBack();
            throw ApiError::badRequest("Bu MAC adresleri birden çok kayıtlı cihaza ait; önce Varlıklar'da kayıtları düzeltin.");
        }
        if ($found) {
            $id = (int) $found[0]['id'];
            Db::exec('UPDATE devices SET ip = COALESCE(?::inet, ip) WHERE id = ?', [$r['ip_text'], $id]);
        } else {
            $wifi = $r['wifi1'] !== $r['mac1'] ? $r['wifi1'] : null;
            $id = (int) Db::value(
                'INSERT INTO devices (label, hostname, mac, wifi_mac, ip, source, os_family) VALUES (?, ?, ?, ?, ?::inet, ?, ?) RETURNING id',
                [$r['hostname'] ?: $r['ip_text'], $r['hostname'] ?: null, $r['mac1'], $wifi, $r['ip_text'], $r['source'], $r['family']]
            );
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
        Db::exec(
            "UPDATE device_enroll_requests SET status = 'approved', decided_at = now(), decided_by = ?, device_id = ? WHERE id = ?",
            [$decidedBy, $id, $r['id']]
        );
        Audit::log($user, $request, 'device.ssh.approve', $r['hostname'] . ' ' . $r['mac1'],
            ['device_id' => $id, 'auth' => $auth, 'by' => $decidedBy]);
        $pdo->commit();
        return $id;
    }

    public function reject(Request $request, array $user): array
    {
        Db::exec(
            "UPDATE device_enroll_requests SET status = 'rejected', decided_at = now(), decided_by = ? WHERE id = ? AND status = 'pending'",
            [$user['username'], $request->arg('id')]
        );
        Audit::log($user, $request, 'device.ssh.reject', (string) $request->arg('id'));
        return ['ok' => true];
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
