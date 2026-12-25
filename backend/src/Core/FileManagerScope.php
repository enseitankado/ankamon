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
 * Dosya yöneticisinde (/filemanager/, FileBrowser) varlık kapsamı (yetki denetimi 2026-12-24). FileBrowser'ın kökünde O AN bağlı
 * bütün cihazlar durur ve kullanıcı ayrımı yapmaz: varlık erişimi gruplarla sınırlı kullanıcı, başkasının bağladığı kapsam dışı
 * cihazın (ya da ayrıcalıklı kipte gizlenmiş bir cihazın) dosyalarını görebiliyordu.
 *
 * Kural: kapsam dışında bağlı cihaz yoksa her istek geçer. Varsa yalnız adresindeki bütün yolların kapsam içindeki bir cihaza
 * ait olduğu kesin okunan istekler ile içerik taşımayan sayfalar geçer; anlaşılamayan her istek reddedilir.
 */
final class FileManagerScope
{
    private const BRIDGE = 'http://127.0.0.1:8894/mounts';

    /** Dosya içeriği ya da adı taşımayan adresler: uygulama sayfası, durağan dosyalar, oturum ve ayarlar. */
    private const NEUTRAL = '#^/filemanager(?:$|/(?:$|index\.html$|files(?:/|$)|(?:public/)?(?:static|assets|css|fonts|img)/|favicon[^/]*$'
        . '|api/(?:auth/|users$|settings/|health$)))#';

    /** Yolu yalnız adresinde (query) taşıyan istekler; gövdesinde yol taşıyanlar (taşıma, toplu silme, arşiv) burada yok. */
    private const BY_QUERY = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE'];
    private const NEVER_BY_QUERY = '#/(?:bulk|archive|unarchive|share|tools)(?:/|$)#';

    /** @param array<string,mixed> $user */
    public static function guard(array $user): void
    {
        $path = AssetGroupScope::proxiedPath();
        if (preg_match('#^/filemanager(?:/|$)#', $path) !== 1 || preg_match(self::NEUTRAL, $path) === 1) {
            return;
        }
        $scoped = AssetGroupScope::active();
        $hidden = PrivilegedMode::any() && !PrivilegedMode::active($user);
        if (!$scoped && !$hidden) {
            return;
        }
        $mounts = self::mounts();
        $allowed = [];
        foreach ($mounts ?? [] as $name => $id) {
            if ((!$scoped || AssetGroupScope::allowsDevice($id, AssetGroupScope::MANAGE)) && !($hidden && PrivilegedMode::isHiddenDevice($id))) {
                $allowed[(string) $name] = true;
            }
        }
        if ($mounts !== null && count($allowed) === count($mounts)) {
            return;
        }
        if (self::onlyIn($allowed, $path)) {
            return;
        }
        throw ApiError::forbidden('Dosya yöneticisinde şu an yetkiniz dışındaki bir cihaz da bağlı; yalnız kendi cihazlarınızın '
            . 'klasörlerini açabilirsiniz.');
    }

    /** İstekteki bütün yollar izin verilen bağlama dizinlerinden birinin içinde mi. @param array<string,true> $allowed */
    private static function onlyIn(array $allowed, string $path): bool
    {
        if (!in_array((string) ($_SERVER['HTTP_X_ORIGINAL_METHOD'] ?? ''), self::BY_QUERY, true)
            || preg_match(self::NEVER_BY_QUERY, $path) === 1) {
            return false;
        }
        $uri = (string) ($_SERVER['HTTP_X_ORIGINAL_URI'] ?? '');
        $query = str_contains($uri, '?') ? substr($uri, strpos($uri, '?') + 1) : '';
        $found = false;
        foreach (preg_split('/[&;]/', $query) ?: [] as $pair) {
            $value = urldecode(str_contains($pair, '=') ? substr($pair, strpos($pair, '=') + 1) : '');
            if (!str_contains($value, '/') && !str_contains($value, '\\') && !str_contains($value, '%')) {
                continue;   // yol değil (kaynak adı, sayı, bayrak)
            }
            foreach (explode('||', $value) as $one) {
                $one = str_contains($one, '::') ? substr($one, strpos($one, '::') + 2) : $one;
                if (str_contains($one, '..') || str_contains($one, '\\') || str_contains($one, '%2') || str_contains($one, ',/')
                    || !isset($allowed[explode('/', ltrim($one, '/'), 2)[0]])) {
                    return false;
                }
                $found = true;
            }
        }
        return $found;
    }

    /** @return ?array<string, int> bağlama dizini → cihaz; köprüye ulaşılamazsa null (kapsam bilinmez: reddedilir) */
    private static function mounts(): ?array
    {
        $body = @file_get_contents(self::BRIDGE, false, stream_context_create(['http' => ['timeout' => 2]]));
        $data = $body === false ? null : json_decode($body, true);
        return is_array($data) && is_array($data['mounts'] ?? null) ? array_map('intval', $data['mounts']) : null;
    }
}
