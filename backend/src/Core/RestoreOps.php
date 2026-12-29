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
 * Sistem ▸ Yedekler'in root işleri (kullanıcı isteği 2026-12-29): yedeğe dönüş, başka yerdeki kopya, şifreli indirme ve açma. PHP (nobody)
 * yedek dizinini okuyamaz; iş restore-ops servisinindir (docker/rootfs/services/restore-ops.sh ▸ worker/ankamon/restorepoint). İstek
 * REQ_DIR/<kimlik>.json, yanıt <kimlik>.done (JSON {ok, hata, kod, …}). Parola taşıyan istek dosyası okununca silinir.
 */
final class RestoreOps
{
    private const REQ_DIR = '/run/ankamon/restore-ops';
    private const PROGRESS = '/run/ankamon/restore/public.json';
    private const OVERVIEW = '/run/ankamon/restore/overview.json';
    /** Yüklenen .ankamon dosyaları (nobody yazar, root açar). */
    public const INBOX = '/data/restore/gelen';
    /** Geri dönüşün sürdüğü evreler (worker restorepoint/status.py). */
    private const ACTIVE = ['hazirlik', 'takas', 'acilis'];

    /**
     * İsteği verir, yanıtı bekler. @param array<string,mixed> $fields @return array<string,mixed>
     * @throws ApiError işlem reddedildiyse 409 (extra.code: «phrase» = kurtarma parolası gerekli/yanlış)
     */
    public static function call(string $op, array $fields = [], int $wait = 60): array
    {
        if (!is_dir(self::REQ_DIR) || !is_writable(self::REQ_DIR)) {
            throw new ApiError(503, 'Yedekleme hizmeti yanıt vermiyor. Sistem ▸ Altyapı ▸ Servisler\'e bakın.');
        }
        $id = bin2hex(random_bytes(16));
        $path = self::REQ_DIR . "/$id";
        $mask = umask(0077);
        // Önce .tmp, sonra yeniden adlandırma: servis yarım yazılmış isteği okumasın.
        file_put_contents("$path.tmp", json_encode(['islem' => $op, 'id' => $id] + $fields, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
        umask($mask);
        rename("$path.tmp", "$path.json");
        set_time_limit($wait + 30);
        $until = microtime(true) + $wait;
        do {
            usleep(150_000);
            clearstatcache(true, "$path.done");
            if (is_file("$path.done")) {
                $reply = json_decode((string) file_get_contents("$path.done"), true);
                @unlink("$path.done");
                if (!is_array($reply) || empty($reply['ok'])) {
                    throw new ApiError(409, (string) ($reply['hata'] ?? 'İşlem tamamlanamadı.'), array_filter(['code' => $reply['kod'] ?? '']));
                }
                unset($reply['ok']);
                return $reply;
            }
        } while (microtime(true) < $until);
        @unlink("$path.json");   // servis henüz almadıysa sonradan çalışmasın
        throw new ApiError(504, 'İşlem beklenenden uzun sürdü; sonucu birazdan bu ekranda görünür.');
    }

    /** Süren geri dönüşten vazgeçer (veriler yerine konmaya başlamadıysa). */
    public static function cancel(): void
    {
        if (@file_put_contents(self::REQ_DIR . '/cancel', (string) time()) === false) {
            throw new ApiError(503, 'Yedekleme hizmeti yanıt vermiyor. Sistem ▸ Altyapı ▸ Servisler\'e bakın.');
        }
    }

    public static function active(): bool
    {
        return in_array(self::json(self::PROGRESS)['evre'] ?? '', self::ACTIVE, true);
    }

    /** Geri dönüş sürerken başlatılamayacak işler (Sistem ▸ Kapat, güncelleme, yeni görev). @throws ApiError */
    public static function guard(string $what): void
    {
        if (self::active()) {
            throw new ApiError(503, 'Ankamon bir yedeğe dönüyor; ' . $what);
        }
    }

    /**
     * Ekranın özeti: kurtarma parolasının durumu, kopya yeri, açılmış yedekler, son geri dönüş. Kopya yerinin hesabı yalnız sahibine.
     * @return array<string,mixed>
     */
    public static function overview(bool $owner): array
    {
        $o = self::json(self::OVERVIEW);
        if (!$owner && is_array($o['hedef'] ?? null)) {
            $o['hedef'] = array_intersect_key($o['hedef'], ['tur' => 1, 'yer' => 1]);
        }
        if (!$owner && is_array($o['son'] ?? null)) {   // programların ham hata iletisi dosya adı taşıyabilir
            unset($o['son']['ayrinti']);
        }
        return $o + ['hazir' => $o !== []];
    }

    /** Geri dönme, indirme ve yükleme: cihaz parolalarını da içeren bütün veri. Yalnız sistem sahibi. @throws ApiError */
    public static function requireOwner(array $user): void
    {
        if (($user['username'] ?? '') !== Auth::ADMIN_USERNAME) {
            throw ApiError::forbidden('Geri dönme, indirme ve yükleme yalnız ' . Auth::ADMIN_USERNAME . ' hesabıyla yapılır.');
        }
    }

    /** @return array<string,mixed> */
    private static function json(string $path): array
    {
        $raw = @file_get_contents($path);
        $data = $raw === false ? null : json_decode($raw, true);
        return is_array($data) ? $data : [];
    }
}
