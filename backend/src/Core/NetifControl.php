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
 * Sunucunun ağ kartını etkin/pasif yapma isteği (Ayarlar ▸ Ağ arabirimleri; kullanıcı isteği 2026-11-10). PHP (nobody)
 * `ip link` çalıştıramaz: istek root çalışan netif-ops servisine dosyayla iletilir ve sonucu beklenir (bkz.
 * docker/rootfs/services/netif-ops.sh — adı orada da katı doğrulanır; pasif kartlar /data/netif/disabled'da saklanır).
 * Aynı kanal sunucunun bilgisayar adını da değiştirir (setHostname — Ayarlar ▸ Ağ, kullanıcı isteği 2026-11-26).
 */
final class NetifControl
{
    private const REQUESTS = '/run/ankamon/netif-ops';
    private const WAIT_SECONDS = 15;
    public const STATE_FILE = '/data/netif/disabled';
    /** Host yardımcısının (ankamon-hostctl, install.sh) yazdığı güncel host adı. */
    public const HOSTCTL_CURRENT = '/data/hostctl/current';
    /** RFC 1123 etiketi, küçük harf, en çok 63 karakter, tire ile başlayıp bitmez (netif-ops.sh ve ankamon-hostctl'de de aynı). */
    public const HOSTNAME_PATTERN = '/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/';

    /** @throws ApiError servis yoksa, zaman aşımında ya da `ip link` hata verirse */
    public static function setEnabled(string $name, bool $enabled): void
    {
        if (!preg_match('/^[A-Za-z0-9_.:@-]{1,15}$/', $name) || preg_match('/^(lo|docker|br-|veth)/', $name)) {
            throw ApiError::badRequest('Geçersiz arabirim adı.');
        }
        self::request(($enabled ? 'up' : 'down') . "\n$name\n", self::WAIT_SECONDS, "Arabirim değiştirilemedi ($name)");
    }

    /**
     * Sunucunun güncel adı ve değiştirilebilir mi (Ayarlar ▸ Ağ; kullanıcı isteği 2026-11-26). Asıl kaynak host yardımcısının
     * (ankamon-hostctl) açılışta ve her değişiklikte yazdığı dosyadır; yoksa (eski kurulum — install.sh --update gerekir) ad
     * konteynerin adından okunur ve değiştirilemez.
     * @return array{hostname: string, changeable: bool}
     */
    public static function hostname(): array
    {
        $current = is_readable(self::HOSTCTL_CURRENT) ? trim((string) file_get_contents(self::HOSTCTL_CURRENT)) : '';
        return [
            'hostname' => $current !== '' ? $current : (string) gethostname(),
            'changeable' => $current !== '',
        ];
    }

    /**
     * Sunucunun bilgisayar adını değiştirir: konteynerin kendi UTS ad alanı vardır, host'un adını root servis de değiştiremez —
     * netif-ops isteği host'taki ankamon-hostctl yardımcısına (install.sh kurar: systemd path birimi, /data/hostctl) iletir;
     * yardımcı hostnamectl + /etc/hosts (127.0.1.1) + avahi-daemon'ı uygular, netif-ops ardından konteynerin adını ve TLS
     * sertifikasını (SAN <ad>.local) yeniler, nginx'i yeniden yükler.
     * @throws ApiError ad geçersizse, yardımcı yoksa, zaman aşımında ya da host değişikliği reddederse
     */
    public static function setHostname(string $name): void
    {
        if (!preg_match(self::HOSTNAME_PATTERN, $name)) {
            throw ApiError::badRequest('Geçersiz bilgisayar adı: yalnız küçük harf (a-z), rakam ve tire; en çok 63 karakter; tire ile başlayıp bitemez.');
        }
        if (!self::hostname()['changeable']) {
            throw new ApiError(503, 'Sunucudaki ad değiştirme yardımcısı (ankamon-hostctl) kurulu değil — sunucuda install.sh --update çalıştırın.');
        }
        // Host yardımcısı + avahi yeniden başlatma + TLS sertifikası üretimi: netif-ops kendi içinde 30 sn'ye kadar bekler.
        self::request("hostname\n$name\n", 45, 'Bilgisayar adı değiştirilemedi');
    }

    /** Sistem ▸ Güncelle: "update-check" / "update-apply" isteğini netif-ops aracılığıyla ana makine yardımcısına iletir. @throws ApiError */
    public static function hostUpdate(string $action): void
    {
        if (!in_array($action, ['update-check', 'update-apply'], true)) {
            throw ApiError::badRequest('Geçersiz işlem.');
        }
        self::request("$action\n\n", self::WAIT_SECONDS, 'Güncelleme isteği iletilemedi');
    }

    /**
     * Ana makinedeki güncelleme yardımcısını (ankamon-update) kurdurur (netif-ops → ankamon-hostctl helper-request; kullanıcı
     * isteği 2026-12-14: son kullanıcı sunucuda komut çalıştıramaz). Zaten kuruluysa hiçbir şey yapmaz. @throws ApiError
     */
    public static function hostHelperInstall(): void
    {
        self::request("helper-install\n\n", 60, 'Güncelleme yardımcısı kurulamadı');
    }

    /** Eklenti hazırlık dizini: PHP'nin yazabildiği, root netif-ops'un okuduğu yer (bkz. Extensions::stage). */
    public static function stageDir(string $name): string
    {
        return self::REQUESTS . '/stage-' . $name;
    }

    /**
     * Sistem ▸ Eklentiler: "ext-remove" / "ext-install" isteğini netif-ops aracılığıyla ana makine yardımcısına iletir
     * (silme/yerleştirme, imaj yeniden derleme ve yeniden başlatma orada; ilerleme update-run + update.log, bkz. UpdateControl).
     * @throws ApiError
     */
    public static function hostExt(string $action, string $name, int $byUserId): void
    {
        if (!in_array($action, ['ext-remove', 'ext-install'], true) || !preg_match('/^[a-z0-9][a-z0-9_-]{0,40}$/', $name)) {
            throw ApiError::badRequest('Geçersiz eklenti işlemi.');
        }
        self::request("$action\n$name\n$byUserId\n", 60, 'Eklenti isteği iletilemedi');
    }

    /** İsteği root netif-ops servisine dosyayla iletir ve sonucunu bekler. @throws ApiError */
    private static function request(string $body, int $waitSeconds, string $failPrefix): void
    {
        if (!is_dir(self::REQUESTS) || !is_writable(self::REQUESTS)) {
            throw new ApiError(503, 'Arabirim servisi (netif-ops) istek kabul etmiyor — servis çalışmıyor olabilir.');
        }
        $id = self::REQUESTS . '/' . bin2hex(random_bytes(8));
        file_put_contents("$id.tmp", $body);
        rename("$id.tmp", "$id.req");
        $deadline = microtime(true) + $waitSeconds;
        while (!is_file("$id.done")) {
            if (microtime(true) > $deadline) {
                @unlink("$id.req");
                throw new ApiError(504, 'Arabirim servisi zamanında yanıt vermedi.');
            }
            usleep(200_000);
        }
        $result = trim((string) file_get_contents("$id.done"));
        @unlink("$id.done");
        if ($result !== 'ok') {
            throw new ApiError(500, "$failPrefix: " . preg_replace('/^hata:\s*/u', '', $result));
        }
    }

    /** Ankamon ayarıyla pasif yapılmış kartlar (servisin durum dosyası). @return list<string> */
    public static function disabled(): array
    {
        $lines = is_readable(self::STATE_FILE) ? (file(self::STATE_FILE, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: []) : [];
        return array_values(array_unique(array_map('trim', $lines)));
    }
}
