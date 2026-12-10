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
 * İstemci katılımının işletim sistemi ailesine göre sağlayıcıları (genel kanca; kullanıcı isteği 2026-12-10: Windows katılım
 * parçaları Windows eklentisine taşındı, işletim sistemi tespiti çekirdekte kaldı). Çekirdek Linux katılımını kendisi yapar
 * (backend/config/enroll/enroll-linux.sh); başka bir ailenin katılım betiğini, tek satırlık komutunu, paket kararını ve
 * talimatını o aileyi sağlayan eklenti backend/boot.php'den kaydeder:
 *
 *   EnrollFamilyProviders::add('<aile>', [
 *       'ext' => '<eklenti dizin adı>',            // eklenti kapalıysa (Sistem ▸ Eklentiler) sağlayıcı yok sayılır
 *       'template' => '<betik şablonunun yolu>',    // yer tutucular __ANKAMON_*__ (bkz. EnrollApi::scriptBody)
 *       'url_suffix' => '.ps1',                     // betik adresi /k/<kod><uzantı> (nginx aileyi uzantıdan seçer)
 *       'placeholders' => fn(string $base): array,  // aileye özgü ek yer tutucular (çekirdeğinkilere eklenir)
 *       'command' => fn(string $url, string $sha, string $secret): string,   // hedefte yapıştırılan tek satır
 *       'decide' => fn(array $facts): array,        // ön denetim kararı (EnrollPlatform::decide biçimi)
 *       'howto' => fn(array $client): array,        // talimat adımları (EnrollPlatform::fromHeaders sınıfına göre)
 *       'repo' => fn(string $key, string $base): ?string,   // paket anahtarının Ankamon'daki deposu (yoksa null)
 *   ]);
 *
 * Sağlayıcısı olmayan ailede bilgisayar yine TANINIR (tespit çekirdekte: EnrollPlatform::fromHeaders, parseFacts,
 * systemLabel) ama komut verilmez; platforms/catalog.json'da ailenin "enroll_ext"i (o aileyi sağlayan eklentinin adı)
 * varsa giriş ekranı, metin tarayıcı sayfası, yönetici penceresi ve ön denetim missingMessage() iletisini gösterir.
 * Kanca hiçbir eklentiyi adıyla anmaz; eklentinin adı katalogdaki veridir.
 */
final class EnrollFamilyProviders
{
    /** @var array<string, array<string, mixed>> */
    private static array $providers = [];

    private const TEXT_KEYS = ['ext', 'template', 'url_suffix'];
    private const FN_KEYS = ['placeholders', 'command', 'decide', 'howto', 'repo'];

    /** @param array<string, mixed> $spec bkz. sınıf notu */
    public static function add(string $family, array $spec): void
    {
        if ($family === 'linux' || !preg_match('/^[a-z][a-z0-9_]{0,31}$/', $family)) {
            throw new \InvalidArgumentException("Katılım sağlayıcısı: geçersiz aile «$family».");
        }
        foreach (self::TEXT_KEYS as $key) {
            if (!is_string($spec[$key] ?? null) || $spec[$key] === '') {
                throw new \InvalidArgumentException("Katılım sağlayıcısı ($family): «$key» eksik.");
            }
        }
        foreach (self::FN_KEYS as $key) {
            if (!is_callable($spec[$key] ?? null)) {
                throw new \InvalidArgumentException("Katılım sağlayıcısı ($family): «$key» işlev değil.");
            }
        }
        if (!preg_match('/^\.[a-z0-9]{1,8}$/', $spec['url_suffix'])) {
            throw new \InvalidArgumentException("Katılım sağlayıcısı ($family): «url_suffix» geçersiz.");
        }
        self::$providers[$family] = $spec;
    }

    /**
     * Ailenin kullanılabilir sağlayıcısı: kaydedilmiş VE eklentisi etkin. Yoksa null (bilgisayar tanınır, komut verilmez).
     * @return array<string, mixed>|null
     */
    public static function get(string $family): ?array
    {
        $spec = self::$providers[$family] ?? null;
        return $spec !== null && Extensions::active((string) $spec['ext']) ? $spec : null;
    }

    /**
     * Komutu verilebilen Linux dışı aileler (etkin sağlayıcısı olanlar), platforms/catalog.json family_order sırasıyla.
     * @return list<string>
     */
    public static function families(): array
    {
        return array_values(array_filter(self::catalogOrder(), static fn(string $f): bool => self::get($f) !== null));
    }

    /**
     * Katılım için tanınan Linux dışı aileler: etkin sağlayıcısı olanlar + sağlayıcısı eksik olduğu için ileti gösterilecekler
     * (katalogda enroll_ext). İşletim sistemi bilinmeyen tarayıcıya bunların hepsi (ve Linux) gösterilir.
     * @return list<string>
     */
    public static function known(): array
    {
        return array_values(array_filter(self::catalogOrder(),
            static fn(string $f): bool => self::get($f) !== null || self::missingMessage($f) !== null));
    }

    /**
     * Sağlayıcısı olmayan (eklentisi yüklü değil ya da kapalı) ailelerin iletileri: aile → ileti.
     * @return array<string, string>
     */
    public static function missing(): array
    {
        $out = [];
        foreach (self::catalogOrder() as $family) {
            $message = self::get($family) === null ? self::missingMessage($family) : null;
            if ($message !== null) {
                $out[$family] = $message;
            }
        }
        return $out;
    }

    /**
     * Ailenin sağlayıcısı yokken gösterilecek ileti (kullanıcı isteği 2026-12-10); katalogda ailenin enroll_ext'i yoksa null.
     * Ör. "ankamon-windows eklentisi Ankamon'da yüklü değil veya etkin değil; bu nedenle Ankamon'a bir Windows cihazını
     * ekleyemezsiniz."
     */
    public static function missingMessage(string $family): ?string
    {
        $def = Platforms::catalog()['families'][$family] ?? null;
        $ext = is_array($def) ? trim((string) ($def['enroll_ext'] ?? '')) : '';
        if ($ext === '') {
            return null;
        }
        $label = (string) ($def['label'] ?? $family);
        return "$ext eklentisi Ankamon'da yüklü değil veya etkin değil; bu nedenle Ankamon'a bir $label cihazını ekleyemezsiniz.";
    }

    /** @return list<string> katalogdaki Linux dışı aileler (family_order sırasıyla) */
    private static function catalogOrder(): array
    {
        $catalog = Platforms::catalog();
        $order = (array) ($catalog['family_order'] ?? array_keys((array) ($catalog['families'] ?? [])));
        return array_values(array_filter(array_map('strval', $order), static fn(string $f): bool => $f !== 'linux'));
    }
}
