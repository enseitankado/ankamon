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
use Ankamon\Core\Db;
use Ankamon\Core\PrivilegedMode;
use Ankamon\Core\Request;
use Ankamon\Core\SessionGridQuery;
use Ankamon\Core\Storage;

/**
 * Oturumlar — iki tür, tek listede (her satırda `kind`):
 *  - "device": cihaz (greeter) oturumları — worker/ankamon/tasks/device_sessions.py'nin lightdm PAM
 *    loglarından çıkardığı gerçek kullanıcı oturum açma/kapama kayıtları (bkz. 007_device_sessions.sql).
 *  - "webshell": Ankamon üzerinden açılan web terminal (SSH) oturumları; username Ankamon
 *    kullanıcısıdır (bkz. 011_webshell_sessions.sql, docker/rootfs/webssh-hook.py).
 * Silmede kimlikler türe göre ayrı gelir (ids / webshell_ids) — iki tablonun kimlikleri çakışabilir.
 * "Oturumlar" grid'i sayfayı sunucudan ister (`size` parametresi — bkz. page()); zaman çizelgesi yalnız bir tarih
 * aralığıyla kesişen kayıtları alır (`from`/`to` — bkz. range()) ya da süzgecin ilk/son anını sorar (`bounds`).
 */
final class SessionsApi
{
    // locked: sürmekte olan oturum ekran kilidinde mi — Cihazlar grid'iyle aynı kaynak (session_probe'un
    // devices.session_* alanları, bkz. 012_device_session_state.sql). Yalnız cihazdaki etkin oturumun
    // kullanıcısı bu satırın kullanıcısıysa ve bilgi tazeyse (yoklama cihaz erişilebilirken 30 sn'de bir).
    private const COLUMNS = "s.id, s.device_id, COALESCE(NULLIF(b.label, ''), s.host) AS device, s.host,
        s.username, s.uid,
        extract(epoch FROM s.started_at)::bigint AS started_at,
        extract(epoch FROM s.ended_at)::bigint AS ended_at,
        s.end_reason, s.end_detail,
        (s.ended_at IS NULL AND b.session_locked AND b.session_username = s.username
         AND b.session_checked_at > now() - interval '5 minutes') AS locked";

    /** Aralık yanıtında tür başına en çok satır. */
    private const RANGE_LIMIT = 5000;

    public function index(Request $request, ?array $user = null): array
    {
        if ($request->query('size') !== null) {
            return $this->page($request, $user);
        }
        return $request->query('bounds') === '1' ? $this->bounds($request, $user) : $this->range($request, $user);
    }

    /**
     * Zaman çizelgesinin süzgeçleri: gizli cihazlar (bkz. Core\PrivilegedMode), varlık grubu / tek cihaz (`device_ids`),
     * tek kullanıcı (`username`) ve tür (`kind`: device|webshell).
     * @return array<string,array{0:list<string>,1:list<mixed>}> tür => [koşullar, değerler]; dışarıda kalan tür yok
     */
    private function scope(Request $request, ?array $user): array
    {
        $out = [];
        foreach (['device' => ['s', PrivilegedMode::pHostname('s.host')], 'webshell' => ['w', PrivilegedMode::pIp('w.ip')]] as $kind => [$a, $other]) {
            if ($request->query('kind', $kind) !== $kind) {
                continue;
            }
            $where = [$kind === 'device' ? 'TRUE' : 'w.started_at IS NOT NULL'];
            $args = [];
            if ($ex = PrivilegedMode::excludeWhere($user, PrivilegedMode::pDeviceId("$a.device_id") . ' OR ' . $other)) {
                $where[] = $ex;
            }
            if (($ids = $request->query('device_ids')) !== null) {
                $where[] = "$a.device_id = ANY (?::int[])";
                $args[] = '{' . implode(',', array_map('intval', explode(',', $ids))) . '}';
            }
            if (($name = $request->query('username')) !== null) {
                $where[] = "ankamon_grid_fold($a.username) = ankamon_grid_fold(?)";
                $args[] = $name;
            }
            $out[$kind] = [$where, $args];
        }
        return $out;
    }

    /** [from, to] (epoch saniye; varsayılan son 7 gün) aralığıyla kesişen oturumlar, en yeni önce. */
    private function range(Request $request, ?array $user): array
    {
        $now = time();
        $to = $request->queryInt('to', $now + 86400, 0, 4102444800);
        $from = $request->queryInt('from', $now - 7 * 86400, 0, $to);
        $all = [];
        $limited = false;
        foreach ($this->scope($request, $user) as $kind => [$where, $args]) {
            $a = $kind === 'device' ? 's' : 'w';
            $where[] = "($a.ended_at >= to_timestamp(?) OR $a.ended_at IS NULL) AND $a.started_at <= to_timestamp(?)";
            array_push($args, $from, $to);
            $select = $kind === 'device'
                ? 'SELECT ' . self::COLUMNS . ' FROM device_sessions s LEFT JOIN devices b ON b.id = s.device_id'
                : "SELECT w.id, w.device_id, COALESCE(NULLIF(b.label, ''), NULLIF(w.device_name, ''), w.ip) AS device, w.ip AS host,
                        w.username, NULL::integer AS uid,
                        extract(epoch FROM w.started_at)::bigint AS started_at,
                        extract(epoch FROM w.ended_at)::bigint AS ended_at,
                        w.end_reason, NULL::text AS end_detail, false AS locked
                   FROM webshell_sessions w LEFT JOIN devices b ON b.id = w.device_id";
            $rows = Db::all("$select WHERE " . implode(' AND ', $where) . " ORDER BY $a.started_at DESC LIMIT " . self::RANGE_LIMIT, $args);
            $limited = $limited || count($rows) >= self::RANGE_LIMIT;
            foreach ($rows as $row) {
                $all[] = $row + ['kind' => $kind];
            }
        }
        usort($all, fn($a, $b) => $b['started_at'] <=> $a['started_at']);
        return ['sessions' => $all, 'limited' => $limited];
    }

    /**
     * Süzgece uyan kayıtların ilk ve son anı (çizelgede "Tümü" / "Oturum geçmişi"; kayıt yoksa null).
     * `host` verilirse o kayıtsız bilgisayarın oturum sayısı da döner (silme onayı).
     */
    private function bounds(Request $request, ?array $user): array
    {
        $min = $max = null;
        foreach ($this->scope($request, $user) as $kind => [$where, $args]) {
            [$a, $table] = $kind === 'device' ? ['s', 'device_sessions s'] : ['w', 'webshell_sessions w'];
            $row = Db::one("SELECT extract(epoch FROM min($a.started_at))::bigint AS min,
                    extract(epoch FROM max(coalesce($a.ended_at, now())))::bigint AS max
                FROM $table WHERE " . implode(' AND ', $where), $args);
            if ($row && $row['min'] !== null) {
                $min = min($min ?? (int) $row['min'], (int) $row['min']);
                $max = max($max ?? (int) $row['max'], (int) $row['max']);
            }
        }
        $result = ['min' => $min, 'max' => $max];
        if (($host = $request->query('host')) !== null) {
            $result['host_sessions'] = (int) Db::value('SELECT count(*) FROM device_sessions WHERE host = ? AND device_id IS NULL', [$host]);
        }
        return $result;
    }

    /** "Oturumlar" grid'inin bir sayfası: iki tür tek kaynakta birleşir (bkz. Core\SessionGridQuery). */
    private function page(Request $request, ?array $user): array
    {
        $exS = PrivilegedMode::excludeWhere($user, PrivilegedMode::pDeviceId('s.device_id') . ' OR ' . PrivilegedMode::pHostname('s.host'));
        $exW = PrivilegedMode::excludeWhere($user, PrivilegedMode::pDeviceId('w.device_id') . ' OR ' . PrivilegedMode::pIp('w.ip'));
        $source = "SELECT 'b:' || s.id AS id, s.id AS num, 'device' AS kind, s.device_id,
                COALESCE(NULLIF(b.label, ''), s.host) AS device, s.host, s.username, s.started_at, s.ended_at,
                s.end_reason, s.end_detail,
                COALESCE(s.ended_at IS NULL AND b.session_locked AND b.session_username = s.username
                    AND b.session_checked_at > now() - interval '5 minutes', false) AS locked
            FROM device_sessions s LEFT JOIN devices b ON b.id = s.device_id " . ($exS ? "WHERE $exS" : '') . "
            UNION ALL
            SELECT 'w:' || w.id, w.id, 'webshell', w.device_id,
                COALESCE(NULLIF(b.label, ''), NULLIF(w.device_name, ''), w.ip), w.ip, w.username, w.started_at, w.ended_at,
                w.end_reason, NULL::text, false
            FROM webshell_sessions w LEFT JOIN devices b ON b.id = w.device_id
            WHERE w.started_at IS NOT NULL " . ($exW ? "AND $exW" : '');

        $tz = SessionGridQuery::timeZone($request);
        $seconds = 'greatest(0, round(extract(epoch FROM coalesce(g.ended_at, now()) - g.started_at)))::bigint';
        $duration = "CASE WHEN $seconds >= 3600 THEN ($seconds / 3600) || ' sa ' || ($seconds % 3600 / 60) || ' dk'
            WHEN $seconds >= 60 THEN ($seconds / 60) || ' dk' ELSE $seconds || ' sn' END
            || CASE WHEN g.ended_at IS NULL THEN ' (devam ediyor)' ELSE '' END";
        // Etiketler util.Format.SESSION_END_REASON ile aynı.
        $reason = "CASE WHEN g.locked THEN 'Açık (kilitli)' ELSE coalesce(nullif(g.end_detail, ''), CASE g.end_reason
            WHEN 'logout' THEN 'Çıkış yapıldı'
            WHEN 'offline' THEN 'Bağlantı kesildi (cihaz çevrimdışı oldu)'
            WHEN 'device_off' THEN 'Cihaz kapandı ya da ağdan çıktı'
            WHEN 'shutdown' THEN 'Cihaz kapatıldı'
            WHEN 'reboot' THEN 'Cihaz yeniden başlatıldı'
            WHEN 'auto_idle' THEN 'Otomatik kapandı (işlem yapılmadı)'
            WHEN 'auto_timed' THEN 'Otomatik kapandı (zamanlı)'
            WHEN 'power_loss' THEN 'Elektrik kesintisi / zorla kapatma'
            WHEN 'network' THEN 'Ağ bağlantısı kesildi (cihaz kapanmadı)'
            WHEN 'superseded' THEN 'Kapanmadan yeni oturum açıldı'
            WHEN 'closed' THEN 'Kapatıldı'
            WHEN 'restart' THEN 'Web terminal hizmeti yeniden başladı'
            ELSE coalesce(nullif(g.end_reason, ''), 'Açık') END) END";

        $grid = new SessionGridQuery($source, [], [
            'kind' => ['text' => "CASE g.kind WHEN 'webshell' THEN 'Web terminal' ELSE 'Cihaz oturumu' END",
                'codes' => ['g.kind', ['webshell' => 'Web terminal', 'device' => 'Cihaz oturumu']]],
            'username' => ['text' => 'g.username'],
            'device' => ['text' => 'g.device'],
            'started' => ['text' => SessionGridQuery::dateText('g.started_at', $tz), 'time' => 'g.started_at', 'order' => ['g.started_at']],
            'ended' => ['text' => "coalesce(" . SessionGridQuery::dateText('g.ended_at', $tz) . ", '—')", 'time' => 'g.ended_at',
                'order' => ['g.ended_at']],
            'duration' => ['text' => $duration, 'order' => [$seconds]],
            'reason' => ['text' => $reason],
        ], ['device_sessions', 'webshell_sessions', 'devices', 'hidden_devices']);

        return $grid->deviceScope($request)->respond($request,
            'g.id, g.kind, g.num, g.device_id, g.device, g.host, g.username, g.locked, g.end_reason, g.end_detail,
             extract(epoch FROM g.started_at)::bigint AS started_at, extract(epoch FROM g.ended_at)::bigint AS ended_at',
            'started', 'g.num');
    }

    /**
     * Verilen kimliklerdeki oturum kayıtlarını siler — arayüz, kullanıcının o an UYGULADIĞI
     * süzgeçte GÖRÜNEN satırların kimliklerini gönderir (bkz. page.Sessions): "ekranda ne
     * görüyorsan onu silersin" garantisi, sunucuda ayrı bir süzgeç mantığı tekrarlanmaz. Yetki
     * 'sessions.manage' — yalnız yönetici ya da bu özelliği açıkça açılmış kullanıcı.
     */
    public function delete(Request $request, array $user): array
    {
        $ids = array_values(array_unique(array_map('intval', (array) $request->input('ids', []))));
        $shellIds = array_values(array_unique(array_map('intval', (array) $request->input('webshell_ids', []))));
        if (!$ids && !$shellIds) {
            throw ApiError::badRequest('Silinecek kayıt seçilmedi.');
        }
        $deleted = 0;
        foreach (['device_sessions' => $ids, 'webshell_sessions' => $shellIds] as $table => $list) {
            if ($list) {
                $placeholders = implode(',', array_fill(0, count($list), '?'));
                $deleted += Db::exec("DELETE FROM $table WHERE id IN ($placeholders)", $list);
            }
        }
        Audit::log($user, $request, 'sessions.delete', '', ['count' => $deleted, 'ids' => $ids, 'webshell_ids' => $shellIds]);
        return ['ok' => true, 'deleted' => $deleted];
    }

    /**
     * Cihazlar'a kayıtlı OLMAYAN bir bilgisayarın (log gönderen ama eklenmemiş, ya da yeniden kurulup
     * adı değişmiş eski cihaz) kayıtlarını siler: cihaza bağlanmamış oturumları (device_sessions,
     * device_id NULL) ve açık/kapalı aralıklarını (device_uptime); `logs` verilirse ham loglarını da.
     * Oturum/aralık çıkarıcıları loglarda kaldıkları yerden ilerlediği için silinenler geri gelmez —
     * bilgisayar log göndermeyi sürdürürse yalnız yeni kayıtlar oluşur.
     * Ad kayıtlı bir cihazın bilgisayar adıysa (eski, cihaza bağlanmamış oturum satırları) yalnız o
     * satırlar silinir; açık/kapalı aralıkları ve loglar cihazındır, dokunulmaz.
     */
    public function deleteHost(Request $request, array $user): array
    {
        AnomaliesApi::requireFacilityWide($user);   // kayıtlı olmayan bilgisayar hiçbir varlık grubunun kapsamında değildir
        $host = trim((string) $request->input('host', ''));
        if ($host === '') {
            throw ApiError::badRequest('Bilgisayar seçilmedi.');
        }
        $registered = Db::value('SELECT count(*) FROM devices WHERE lower(hostname) = lower(?)', [$host]) > 0;
        $withLogs = !$registered && (bool) $request->input('logs', false);
        $statements = [['DELETE FROM device_sessions WHERE host = ? AND device_id IS NULL', [$host]]];
        if (!$registered) {
            $statements[] = ['DELETE FROM device_uptime WHERE host = ?', [$host]];
        }
        if ($withLogs) {
            // logs sıkıştırılmış chunk'larda durur: düz DELETE açma sınırına takılır (bkz. Storage).
            $statements[] = ['DELETE FROM logs WHERE lower(host) = lower(?)', [$host]];
        }
        $counts = Storage::delete($statements);
        $result = [
            'sessions' => $counts[0],
            'uptime' => $registered ? 0 : $counts[1],
            'logs' => $withLogs ? $counts[2] : 0,
            'registered' => $registered,
        ];
        Audit::log($user, $request, 'sessions.delete_host', $host, $result);
        return ['ok' => true] + $result;
    }
}
