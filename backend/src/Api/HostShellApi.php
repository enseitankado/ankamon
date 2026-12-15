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
use Ankamon\Core\Auth;
use Ankamon\Core\Request;

/**
 * Sistem ▸ Sunucu kabuğu: ana makineye (Ankamon'u çalıştıran bilgisayar) tarayıcıdan SSH — YALNIZ sistem sahibi (ankamon).
 * Bağlantı /hostshell/ (nginx + webssh yaması) üzerinden kurulur; kimlik bilgisi tarayıcıya hiç gelmez. Bu uç kabuğu
 * açmadan önce kurulumun hazır olduğunu söyler ve açılışı denetim kaydına yazar.
 */
final class HostShellApi
{
    /** install.sh'ın host'ta yetkilendirince yazdığı "<kullanıcı> <port>" dosyası (webssh-hostshell-patch.py okur). */
    private const CONF = '/data/ssh/host-shell.conf';

    /** POST /api/system/host-shell → {user, port}; kurulu değilse 409. */
    public function open(Request $request, array $user): array
    {
        if (($user['username'] ?? '') !== Auth::ADMIN_USERNAME) {
            throw ApiError::forbidden('Sunucu kabuğunu yalnız ' . Auth::ADMIN_USERNAME . ' hesabı açabilir.');
        }
        $parts = is_readable(self::CONF) ? preg_split('/\s+/', trim((string) file_get_contents(self::CONF))) : [];
        if (count($parts) < 2 || $parts[0] === '') {
            throw new ApiError(409, 'Sunucu kabuğu bu kurulumda hazır değil: kurulum betiğini yeniden çalıştırın '
                . '(sudo ./install.sh --update); ana makinede SSH sunucusu da kurulu olmalıdır.');
        }
        Audit::log($user, $request, 'system.host_shell', 'Sunucu', ['host_user' => $parts[0]]);
        return ['user' => $parts[0], 'port' => (int) $parts[1]];
    }
}
