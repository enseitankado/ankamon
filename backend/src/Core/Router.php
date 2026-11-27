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

namespace Ankamon\Core;

/**
 * Yol tablosunu (config/routes.php) isteğe eşler ve yetkiyi denetler.
 *
 * Yol satırı: [METOD, '/api/devices/{id}', [Sınıf::class, 'metot'], erişim]
 * Erişim: 'public' | 'user' (oturum yeter) | 'locked' (oturum yeter, kilitliyken de — yalnız kilit/çıkış uçları) | 'admin' |
 * bir özellik anahtarı (ör. 'logs'). İsteğe bağlı 5. öğe seçenekler: ['ext' => ad] (index.php eklenti rotalarına koyar),
 * ['pasifken' => true] (eklenti kapalıyken de çalışan yönetici rotası).
 */
final class Router
{
    /** @param list<array{0:string,1:string,2:array{0:class-string,1:string},3:string}> $routes */
    public function __construct(private readonly array $routes)
    {
    }

    public function dispatch(Request $request): mixed
    {
        $pathMatched = false;
        // Eski uç adları (terim geçişi 2026-11-12): /api/boards…, /api/board-… → /api/devices…, /api/device-… — eklentiler
        // ve açık kalmış eski sekmeler bozulmasın.
        $path = (string) preg_replace('#^/api/board(?=s?(/|-|$))#', '/api/device', $request->path);
        foreach ($this->routes as $route) {
            [$method, $pattern, $handler, $access] = $route;
            $regex = '#^' . preg_replace('#\{(\w+)\}#', '(?P<$1>\d+)', $pattern) . '$#';
            if (!preg_match($regex, $path, $matches)) {
                continue;
            }
            $pathMatched = true;
            if ($method !== $request->method) {
                continue;
            }
            $request->args = array_filter($matches, 'is_string', ARRAY_FILTER_USE_KEY);
            $user = $this->authorize($request, $access);
            // Pasif eklentinin rotası (kullanıcı isteği 2026-11-27): eklenti kapalıyken uçları da kapalı — her eklentinin kendi
            // denetimine bırakılmaz. 'pasifken' => true işaretli rota (veri yedeği/dışa aktarma gibi yönetici uçları) hariç.
            $opts = is_array($route[4] ?? null) ? $route[4] : [];
            if (isset($opts['ext']) && empty($opts['pasifken']) && !Extensions::active((string) $opts['ext'])) {
                throw ApiError::forbidden('Bu eklenti devre dışı (Ayarlar ▸ Eklentiler).');
            }
            // Varlık grubu yetkileri: kısıtlı kullanıcının isteği kapsamlı veritabanı rolüyle sürer (bkz. AssetGroupScope).
            AssetGroupScope::apply($user);
            AssetGroupScope::guard($request, $pattern);
            return (new $handler[0]())->{$handler[1]}($request, $user);
        }
        throw new ApiError($pathMatched ? 405 : 404, $pathMatched ? 'Bu yöntem desteklenmiyor.' : 'Böyle bir uç yok.');
    }

    /** @return array<string,mixed>|null oturum sahibi */
    private function authorize(Request $request, string $access): ?array
    {
        if ($access === 'public') {
            return null;
        }
        // Çerez tabanlı oturumda siteler arası istek sahteciliğine karşı: tarayıcı formları bu başlığı koyamaz.
        if ($request->method !== 'GET' && $request->header('X-Requested-With') !== 'ankamon') {
            throw ApiError::forbidden('Geçersiz istek kaynağı.');
        }
        $user = Auth::user($access === 'locked');
        if ($user === null && ($lock = SessionLock::current()) !== null) {
            // Oturum kilitli (kullanıcı isteği 2026-11-27): kilit açılana kadar bütün uçlar reddedilir; arayüz kilit ekranını gösterir.
            throw new ApiError(423, 'Oturum kilitli. Devam etmek için parolanızla kilidi açın.', $lock);
        }
        if ($user === null) {
            // Yönetici oturumu kapattıysa (parola değişti, hesap kapatıldı/silindi) neden söylenir; arayüz açık pencereleri kapatıp
            // giriş ekranında gösterir (kullanıcı isteği 2026-11-26 — bkz. Auth::revokeUserSessions).
            $notice = Auth::revokedNotice();
            throw $notice !== null
                ? new ApiError(401, $notice, ['revoked' => true])
                : new ApiError(401, 'Oturum açmanız gerekiyor.');
        }
        if ($access === 'admin' && !$user['is_admin']) {
            throw ApiError::forbidden();
        }
        if (!in_array($access, ['user', 'locked', 'admin'], true) && !Auth::can($user, Auth::feature($access))) {
            throw ApiError::forbidden();
        }
        return $user;
    }
}
