<?php
// SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
// SPDX-License-Identifier: AGPL-3.0-or-later

declare(strict_types=1);

namespace Ankamon\Core;

/**
 * Eklenti isteklerinde `devices` yalnız YÖNETİLEN cihazlardır (yetki denetimi 2026-12-25). Göç 132 ağdaki her varlığa (yazıcı,
 * telefon…) bir cihaz kaydı açar (asset_only); eklentiler bu ayrımı bilmez, listeleri bu kayıtları «Ağ» yetkisi olmayana da
 * gösterirdi. Şemasız `devices` (ve eski adı `boards`), post.sql'in kurduğu süzülmüş ankamon_managed görünümlerine çözülür; yönetilmeyen
 * varlıkla bilerek çalışacak eklenti public.devices yazar ve yetkisini kendi denetler.
 */
final class ManagedDevices
{
    /** Kapsamlı rolde (AssetGroupScope) gölge görünümlerin yolu korunur. AssetGroupScope::apply'dan sonra çağrılır. */
    public static function apply(): void
    {
        Db::exec('SET search_path = ankamon_managed, ' . (AssetGroupScope::active() ? 'ankamon_scoped, public' : 'public'));
    }
}
