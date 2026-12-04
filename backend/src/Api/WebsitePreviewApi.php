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
use Ankamon\Core\Request;
use Ankamon\Core\WebsitePreviewFetcher;

/**
 * Cihazlar ▸ Web sitesi aç ▸ Ön izle (kullanıcı isteği 2026-12-04; ön yüz ui.devices.WebsiteOpenWindow). Yetki: görevi
 * başlatmakla aynı ('screen.web', bkz. JobsApi::openUrlJob).
 *
 * check: adresin yanıt başlıklarını sunucudan okur, tarayıcının siteyi Ankamon sayfasının çerçevesinde gösterip
 * göstermeyeceğini söyler (X-Frame-Options / CSP frame-ancestors / HTTPS içinde http). mode:
 *  - direct:     site çerçeveye izin veriyor → ön yüz frame_url'yi doğrudan (sandbox'lı) iframe'de açar;
 *  - proxy:      site engelliyor ama HTML → ön yüz aşağıdaki page ucunu yalıtılmış iframe'de açar;
 *  - unverified: sunucu denetleyemedi (yerel ağ adresi, sunucunun çıkamadığı ağ…) → ön yüz kullanıcının tarayıcısında
 *                doğrudan dener (sunucu aracı olmaz — SSRF yok, bkz. WebsitePreviewFetcher);
 *  - none:       site engelliyor ve web sayfası değil → ön izleme yok, neden gösterilir.
 *
 * page: sitenin HTML'i Ankamon üzerinden: <base href> eklenir (görseller/betikler sitenin kendisinden yüklenir), sitenin
 * başlıkları (çerçeve yasağı dahil) iletilmez; yanıt "Content-Security-Policy: sandbox …" ile döner — allow-same-origin
 * OLMADIĞINDAN belge opak kökenlidir: sitenin (ve gömdüğü üçüncü tarafların) betikleri Ankamon kökenine, çerezine,
 * localStorage'ına dokunamaz, API yanıtlarını okuyamaz; değiştiren API istekleri zaten X-Requested-With ister (Router).
 * Adres doğrudan yeni sekmede açılsa da başlık aynı yalıtımı uygular. Ön yüzdeki iframe de sandbox'lıdır (çift kat).
 */
final class WebsitePreviewApi
{
    /** Ön izleme sayfasında okunacak en çok HTML (bayt); fazlası kesilir, tarayıcı eldekini çizer. */
    private const PAGE_BYTES = 2 * 1024 * 1024;
    /** Opak köken: allow-same-origin bilerek yok (bkz. sınıf açıklaması). */
    private const SANDBOX_CSP = 'sandbox allow-scripts allow-forms allow-popups';

    /** GET /api/website-preview/check?url= → {url, mode, frame_url?, final_url?, status?, type?, reason?} */
    public function check(Request $request, array $user): array
    {
        $url = self::url($request);
        try {
            $res = WebsitePreviewFetcher::fetch($url, 0);
        } catch (\RuntimeException $e) {
            if ($e->getCode() === WebsitePreviewFetcher::INVALID) {
                throw ApiError::badRequest($e->getMessage());
            }
            return ['url' => $url, 'mode' => 'unverified', 'frame_url' => $url, 'reason' => $e->getMessage(),
                'local' => $e->getCode() === WebsitePreviewFetcher::LOCAL];
        }
        $type = self::mime($res['headers']);
        $block = WebsitePreviewFetcher::framingBlock($res['headers']);
        if ($block === null && self::servedOverHttps() && str_starts_with(strtolower($res['url']), 'http:')) {
            // Tarayıcı HTTPS sayfasında http:// çerçeveyi (karışık içerik) yüklemez.
            $block = 'Site güvenli olmayan (http://) bir adreste; Ankamon\'un HTTPS sayfasında doğrudan gösterilemez.';
        }
        $mode = $block === null ? 'direct' : (self::isHtml($type) ? 'proxy' : 'none');
        return [
            'url' => $url, 'mode' => $mode, 'final_url' => $res['url'], 'status' => $res['status'], 'type' => $type,
            // Doğrudan kipte son adres açılır: http → https yönlendirmesinde ilk (http) istek karışık içerik sayılmasın.
            'frame_url' => $mode === 'direct' ? $res['url'] : null,
            'reason' => $block,
        ];
    }

    /** GET /api/website-preview/page?url= → sitenin yalıtılmış HTML'i (JSON değil; hata da küçük bir HTML sayfası olarak). */
    public function page(Request $request, array $user): never
    {
        $url = self::url($request);
        $charset = 'utf-8';
        try {
            $res = WebsitePreviewFetcher::fetch($url, self::PAGE_BYTES);
            $type = self::mime($res['headers']);
            if (!self::isHtml($type)) {
                throw new \RuntimeException('Adres bir web sayfası değil (' . ($type !== '' ? $type : 'türü bilinmiyor') . ').');
            }
            $charset = self::charset($res['headers']);
            if ($charset !== null && str_starts_with($charset, 'utf-16')) {
                throw new \RuntimeException('Sayfanın karakter kodlaması (UTF-16) ön izlemede desteklenmiyor.');
            }
            $html = self::withBase($res['body'], $res['url']);
        } catch (\RuntimeException $e) {
            $charset = 'utf-8';
            $html = self::messagePage($e->getMessage());
        }
        // Kodlama belirtilmediyse tarayıcı sayfanın <meta charset>'ına bakar (eklenen <base> ilk 1024 baytı az kaydırır).
        header('Content-Type: text/html' . ($charset !== null ? '; charset=' . $charset : ''));
        header('Content-Security-Policy: ' . self::SANDBOX_CSP);
        header('Cache-Control: no-store');
        header('X-Robots-Tag: noindex, nofollow');
        echo $html;
        exit;
    }

    /** Görevle aynı kural (JobsApi::openUrlJob, worker open_url.URL_RE); ön yüz adresi önce URL ayrıştırıcısıyla kodlar. */
    private static function url(Request $request): string
    {
        $url = trim((string) $request->query('url', ''));
        if (!preg_match('~^https?://[^\s"\'`<>\\\\]{1,2000}$~i', $url)) {
            throw ApiError::badRequest('Adres http:// ya da https:// ile başlamalı, boşluk ve tırnak içermemeli.');
        }
        return $url;
    }

    private static function servedOverHttps(): bool
    {
        return !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
    }

    private static function mime(array $headers): string
    {
        $type = WebsitePreviewFetcher::header($headers, 'content-type') ?? '';
        return strtolower(trim(explode(';', $type)[0]));
    }

    private static function isHtml(string $mime): bool
    {
        return $mime === 'text/html' || $mime === 'application/xhtml+xml';
    }

    /** Content-Type'taki charset (yalnız güvenli simgeler); yoksa null. */
    private static function charset(array $headers): ?string
    {
        $type = WebsitePreviewFetcher::header($headers, 'content-type') ?? '';
        return preg_match('/;\s*charset\s*=\s*"?([a-z0-9._:-]{1,40})/i', $type, $m) ? strtolower($m[1]) : null;
    }

    /**
     * <base href> ekler: göreli adresler (görsel, stil, betik, bağlantı) sitenin kendisine gider. Sayfanın kendi <base>'i varsa
     * (göreli olabilir) çözülmüş hâli verilir — belgedeki ilk <base> geçerlidir. Doctype'tan önceye eklenmez (quirks kipi olmasın).
     */
    private static function withBase(string $html, string $pageUrl): string
    {
        $base = $pageUrl;
        if (preg_match('~<base\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s>]+))~i', $html, $m)) {
            $own = html_entity_decode(($m[1] ?? '') . ($m[2] ?? '') . ($m[3] ?? ''), ENT_QUOTES | ENT_HTML5, 'UTF-8');
            $base = WebsitePreviewFetcher::resolve($own, $pageUrl) ?? $pageUrl;
        }
        $tag = '<base href="' . htmlspecialchars($base, ENT_QUOTES | ENT_HTML5, 'UTF-8') . '">';
        foreach (['~<head(?=[\s>/])[^>]*>~i', '~<html(?=[\s>/])[^>]*>~i', '~<!doctype[^>]*>~i'] as $re) {
            if (preg_match($re, $html, $m, PREG_OFFSET_CAPTURE)) {
                $at = $m[0][1] + strlen($m[0][0]);
                return substr($html, 0, $at) . $tag . substr($html, $at);
            }
        }
        return $tag . $html;
    }

    private static function messagePage(string $message): string
    {
        $text = htmlspecialchars($message, ENT_QUOTES | ENT_HTML5, 'UTF-8');
        return '<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>Ön izleme</title></head>'
            // Ön izleme 1920×1080 belgeyi küçülterek gösterir: yazılar o ölçeğe göre büyük.
            . '<body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#f4f4f4;'
            . 'font:44px/1.5 system-ui,sans-serif;color:#444;text-align:center;padding:0 10%">'
            . '<div><div style="font-size:120px">⚠</div><p>' . $text . '</p><p style="font-size:36px;color:#777">Bu site ön izlenemedi; '
            . '«Aç» ile cihazlarda yine de açılabilir.</p></div></body></html>';
    }
}
