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
 * Kontrollü kapatma (Sistem ▸ Kapat — kullanıcı isteği 2026-12-09). Kapatmayı root çalışan yürütücü yapar (supervisord programı
 * "shutdown-ops", worker/ankamon/shutdown): PHP servisler durunca kendisi de duracağından sürecin sonunu göremezdi. Konuşma
 * dosyalarla: istek /run/ankamon/shutdown-req/{start.json,cancel} (nobody yazar), durum /run/ankamon/shutdown/status.json
 * (root yazar, nobody okur). Durum açılış kimliğiyle (boot_id) damgalıdır; konteyner açılışında silinir (entrypoint.sh).
 *
 * Kapatma sürerken (ACTIVE_PHASES) giriş ve yeni görev reddedilir (guard), açık oturumların alt çubuğu duyuruyu
 * /system/stats'tan alır (notice — geri sayım penceresi, ui.system.ShutdownNotice).
 */
final class Shutdown
{
    public const REQ_DIR = '/run/ankamon/shutdown-req';
    public const STATUS = '/run/ankamon/shutdown/status.json';
    public const READY = '/run/ankamon/shutdown/ready';
    /** Host yardımcısının (install.sh ankamon-hostctl) desteklediği işler: "poweroff" varsa bilgisayar da kapatılabilir. */
    public const HOSTCTL_FEATURES = '/data/hostctl/features';
    /** Kapatmanın sürdüğü (engel sayıldığı) evreler; "failed"/"cancelled" bitmiştir (giriş ve görevler yeniden açık). */
    public const ACTIVE_PHASES = ['countdown', 'running', 'stopping', 'poweroff', 'done'];
    /** Geri sayım seçenekleri (sn) — arayüzdeki seçim de bunlar (ui.system.Shutdown). */
    public const COUNTDOWNS = [30, 60, 120, 300, 600];
    public const OPTIONS = ['notify', 'wait_jobs', 'unlock', 'backup_config', 'backup_full', 'backup_files', 'poweroff'];

    private static bool $loaded = false;
    private static ?array $status = null;

    /** @return array<string,mixed>|null bu açılışın kapatma durumu */
    public static function status(): ?array
    {
        if (!self::$loaded) {
            self::$loaded = true;
            $raw = @file_get_contents(self::STATUS);
            $data = $raw === false ? null : json_decode($raw, true);
            self::$status = is_array($data) && ($data['boot_id'] ?? '') === self::bootId() ? $data : null;
        }
        return self::$status;
    }

    public static function bootId(): string
    {
        return trim((string) @file_get_contents('/proc/sys/kernel/random/boot_id'));
    }

    public static function active(): bool
    {
        $s = self::status();
        return $s !== null && in_array($s['phase'] ?? '', self::ACTIVE_PHASES, true);
    }

    /** Yürütücü istek kabul ediyor mu (açılışta veritabanını bekler, hazır olunca bayrağı yazar). */
    public static function ready(): bool
    {
        return is_file(self::READY) && is_dir(self::REQ_DIR) && is_writable(self::REQ_DIR);
    }

    public static function powerAvailable(): bool
    {
        $raw = @file_get_contents(self::HOSTCTL_FEATURES);
        return $raw !== false && in_array('poweroff', preg_split('/\s+/', trim($raw)) ?: [], true);
    }

    /** Kapatma sürüyorsa 503 (giriş, görev başlatma). @throws ApiError */
    public static function guard(string $what): void
    {
        if (self::active()) {
            throw new ApiError(503, 'Ankamon kapatılıyor; ' . $what, ['shutdown' => true]);
        }
    }

    /**
     * Alt çubuğun duyurusu (/system/stats): kapatma yoksa null. Biten (vazgeçilen/başarısız) kapatma 2 dk daha bildirilir ki
     * geri sayım penceresi «vazgeçildi» deyip kapansın. mine: isteği yapan bu oturum (o, ilerleme penceresini görür).
     * @param array<string,mixed>|null $user
     * @return array<string,mixed>|null
     */
    public static function notice(?array $user): ?array
    {
        $s = self::status();
        if ($s === null) {
            return null;
        }
        $phase = (string) ($s['phase'] ?? '');
        if (!in_array($phase, self::ACTIVE_PHASES, true) && time() - (float) ($s['finished_at'] ?? 0) > 120) {
            return null;
        }
        $ends = $s['countdown_ends_at'] ?? null;
        $by = is_array($s['by'] ?? null) ? $s['by'] : [];
        return [
            'id' => (string) ($s['id'] ?? ''),
            'phase' => $phase,
            'seconds_left' => $ends !== null && $phase === 'countdown' ? max(0, (int) ceil((float) $ends - microtime(true))) : null,
            'by' => (string) (($by['name'] ?? '') !== '' ? $by['name'] : ($by['username'] ?? '')),
            'reason' => (string) ($s['reason'] ?? ''),
            'message' => (string) ($s['message'] ?? ''),
            'cancellable' => (bool) ($s['cancellable'] ?? false),
            'mine' => $user !== null && ($s['session'] ?? '') !== ''
                && hash_equals((string) $s['session'], (string) ($user['session_id'] ?? '')),
        ];
    }

    /**
     * Kapatma isteğini yürütücüye bırakır. @param array<string,bool> $options @return string isteğin kimliği
     * @param array<string,mixed> $user
     */
    public static function start(array $user, int $countdown, string $reason, array $options): string
    {
        $id = bin2hex(random_bytes(16));
        $req = [
            'id' => $id,
            'by' => ['id' => (int) $user['id'], 'username' => (string) $user['username'],
                     'name' => (string) (($user['full_name'] ?? '') !== '' ? $user['full_name'] : $user['username'])],
            'session' => (string) ($user['session_id'] ?? ''),
            'reason' => $reason,
            'countdown' => $countdown,
            'options' => $options,
            'requested_at' => time(),
        ];
        $tmp = self::REQ_DIR . '/start.json.tmp';
        if (@file_put_contents($tmp, json_encode($req, JSON_UNESCAPED_UNICODE)) === false
            || !@rename($tmp, self::REQ_DIR . '/start.json')) {
            throw new ApiError(503, 'Kapatma isteği yürütücüye yazılamadı (shutdown-ops).');
        }
        return $id;
    }

    /** Vazgeç: yürütücü bir sonraki denetimde (≤1 sn) durur ve durdurduğu servisleri geri başlatır. */
    public static function cancel(): void
    {
        if (@file_put_contents(self::REQ_DIR . '/cancel', (string) time()) === false) {
            throw new ApiError(503, 'Vazgeçme isteği yürütücüye yazılamadı (shutdown-ops).');
        }
    }

    /** Süren görevleri beklemeyi bırak: yürütücü bitmeyen görevleri yarıda bırakıp sonraki adıma geçer. */
    public static function skipWait(): void
    {
        if (@file_put_contents(self::REQ_DIR . '/skip', (string) time()) === false) {
            throw new ApiError(503, 'İstek yürütücüye yazılamadı (shutdown-ops).');
        }
    }

    /** İstek yazıldıktan sonra yürütücü durumu kendi kimliğiyle yazana dek kısa bekleme (arayüz ilerlemeyi hemen gösterir). */
    public static function waitFor(string $id, float $seconds = 3.0): ?array
    {
        $until = microtime(true) + $seconds;
        do {
            self::$loaded = false;
            $s = self::status();
            if ($s !== null && ($s['id'] ?? '') === $id) {
                return $s;
            }
            usleep(200_000);
        } while (microtime(true) < $until);
        return null;
    }
}
