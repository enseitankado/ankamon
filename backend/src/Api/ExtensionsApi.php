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

use Ankamon\Core\Actions;
use Ankamon\Core\ApiError;
use Ankamon\Core\Audit;
use Ankamon\Core\ExtensionInstaller;
use Ankamon\Core\ExtensionPurge;
use Ankamon\Core\Extensions;
use Ankamon\Core\ExtensionSchedules;
use Ankamon\Core\NetifControl;
use Ankamon\Core\Request;
use Ankamon\Core\Settings;
use Ankamon\Core\UpdateControl;

/**
 * Yüklü eklentiler ve ayarları — yalnız yönetici. Çekirdek eklentileri adıyla bilmez; EXT_DIR taranır
 * (bkz. Core\Extensions). Ayar şeması action.json "params" biçimindedir → doğrulama Core\Actions ile
 * ortaktır. Parolalar yanıtta maskelenir ('***'); kaydederken '***' / boş gelen parola "değiştirme"dir. Şemada "default_from"
 * (ör. "organization.name") olan alan boşken çekirdek ayarından doldurulur (bkz. Core\Extensions::coreDefault).
 */
final class ExtensionsApi
{
    public function list(Request $request, array $user): array
    {
        $out = [];
        foreach (Extensions::all() as $name => $ext) {
            $ext = Extensions::describe($ext);
            $ext['values'] = self::readValues($name, $ext['settings']);
            // Çekirdek ayarı asıl kaynak olan ve orada dolu alanlar (formda salt okunur; bkz. Extensions::coreLocked).
            $ext['core_locked'] = array_values(array_map(static fn($p) => $p['key'],
                array_filter($ext['settings'], static fn($p) => Extensions::coreLocked($p))));
            $out[] = $ext;
        }
        return ['extensions' => $out, 'helper' => UpdateControl::installed(), 'can_install_helper' => UpdateControl::canInstallHelper(), 'operation' => self::busy()];
    }

    /** Ana makine işlemi (eklenti ekleme/silme, güncelleme) sürüyor mu. */
    private static function busy(): bool
    {
        return UpdateControl::run()['state'] === 'running' || is_file(UpdateControl::DIR . '/update-request');
    }

    private function requireReady(): void
    {
        // Yardımcı yoksa önce kendimiz kurdurmayı deneriz (kullanıcıdan komut istenmez).
        if (!UpdateControl::ensureInstalled()) {
            throw new ApiError(503, 'Güncelleme yardımcısı sunucuda kurulu değil ve kendiliğinden kurulamadı; sistem yöneticisine başvurun.');
        }
        if (self::busy()) {
            throw new ApiError(409, 'Başka bir işlem (güncelleme ya da eklenti değişikliği) sürüyor; bitmesini bekleyin.');
        }
    }

    /**
     * POST /api/extensions/stage {filename, data: base64 zip} — yüklenen eklenti zip'ini doğrular ve hazırlık dizinine açar;
     * onay penceresi için eklentinin ad/sürüm bilgisini döner. Hiçbir şeyi kurmaz (bkz. install).
     */
    public function stage(Request $request, array $user): array
    {
        $this->requireReady();
        $data = (string) $request->input('data');
        if ($data === '') {
            throw ApiError::badRequest('Dosya boş.');
        }
        $bin = base64_decode($data, true);
        unset($data);
        if ($bin === false || strlen($bin) < 100) {
            throw ApiError::badRequest('Dosya okunamadı.');
        }
        if (strlen($bin) > 16 * 1024 * 1024) {
            throw ApiError::badRequest('Dosya çok büyük (en çok 16 MB).');
        }
        $tmp = tempnam(sys_get_temp_dir(), 'ankext');
        try {
            file_put_contents($tmp, $bin);
            unset($bin);
            $info = ExtensionInstaller::stage($tmp, (string) $request->input('filename'));
        } finally {
            @unlink((string) $tmp);
        }
        Audit::log($user, $request, 'extensions.stage', $info['name']);
        return $info;
    }

    /** POST /api/extensions/install {name} — hazırlanmış eklentiyi kurar (imaj yeniden derlenir, Ankamon yeniden başlar). */
    public function install(Request $request, array $user): array
    {
        $name = (string) $request->input('name');
        if (ExtensionInstaller::staged($name) === null) {
            throw ApiError::badRequest('Yüklenecek eklenti hazır değil; dosyayı yeniden seçin.');
        }
        $this->requireReady();
        NetifControl::hostExt('ext-install', $name, (int) $user['id']);
        Audit::log($user, $request, 'extensions.install', $name);
        return ['ok' => true];
    }

    /**
     * DELETE /api/extensions {name, purge?} — eklentiyi dosyalarıyla siler; imaj yeniden derlenir. purge: ayarları ve veritabanı
     * verileri de silinir (Core\ExtensionPurge — silme başarıyla bitince), yoksa kalır.
     */
    public function remove(Request $request, array $user): array
    {
        $name = (string) $request->input('name');
        if (Extensions::get($name) === null) {
            throw ApiError::badRequest('Bilinmeyen eklenti.');
        }
        $this->requireReady();
        $purge = (bool) $request->input('purge', false);
        ExtensionPurge::request($name, $purge);
        try {
            NetifControl::hostExt('ext-remove', $name, (int) $user['id']);
        } catch (\Throwable $e) {
            ExtensionPurge::request($name, false);
            throw $e;
        }
        Audit::log($user, $request, 'extensions.remove', $name . ($purge ? ' (verileriyle)' : '') . ExtensionSchedules::auditNote($name));
        return ['ok' => true];
    }

    /** DELETE /api/extensions/stage {name} — hazırlanmış (kurulmamış) eklentiyi atar. */
    public function discard(Request $request, array $user): array
    {
        ExtensionInstaller::discard((string) $request->input('name'));
        return ['ok' => true];
    }

    /** GET /api/extensions/operation — süren/biten eklenti işleminin adımı, yüzdesi ve günlüğü. */
    public function operation(Request $request, array $user): array
    {
        return UpdateControl::operation();
    }

    /** Eklentilerin etkin/pasif durumu (ad → bool); 'user' erişimi — frontend sekmeleri buna göre gösterir. */
    public function active(Request $request, array $user): array
    {
        $out = [];
        foreach (Extensions::all() as $name => $ext) {
            $out[$name] = Extensions::active($name);
        }
        return ['active' => (object) $out];
    }

    /**
     * GET /api/extensions/schedules?name=<ad> — eklenti kapatılırsa ya da kaldırılırsa çalışmayacak zamanlanmış görevler
     * (kullanıcı isteği 2026-12-20; arayüz ikisinden önce de uyarır). Kullanıcının göremediği görevler adsız sayılır.
     */
    public function schedules(Request $request, array $user): array
    {
        $name = (string) $request->query('name', '');
        if (Extensions::get($name) === null) {
            throw ApiError::badRequest('Bilinmeyen eklenti.');
        }
        return ExtensionSchedules::visible($name, $user);
    }

    public function saveSettings(Request $request, array $user): array
    {
        $name = (string) $request->input('name');
        $ext = Extensions::get($name);
        if ($ext === null) {
            throw ApiError::badRequest('Bilinmeyen eklenti.');
        }
        if (!$ext['settings']) {
            throw ApiError::badRequest('Bu eklentinin ayarı yok.');
        }
        $input = is_array($request->input('values')) ? $request->input('values') : [];

        // Parola alanı: maske ('***') ya da boş gelirse mevcut değer korunur (bkz. SettingsApi samba).
        foreach ($ext['settings'] as $param) {
            if (($param['type'] ?? 'text') === 'password') {
                $sent = (string) ($input[$param['key']] ?? '');
                if ($sent === '' || $sent === '***') {
                    $input[$param['key']] = (string) (Settings::get('ext.' . $name . '.' . $param['key']) ?? '');
                }
            }
        }

        $wasActive = Extensions::active($name);
        // action.json "params" ile aynı şema → aynı doğrulama (required, number, select, pattern).
        $values = Actions::values(['params' => $ext['settings']], $input);

        foreach ($ext['settings'] as $param) {
            $key = $param['key'];
            $type = $param['type'] ?? 'text';
            $value = $values[$key] ?? '';
            if ($type === 'checkbox') {
                $value = $value !== '' && $value !== '0' && $value !== 'false';
            } elseif ($type === 'number' && $value !== '') {
                $value = (int) $value;
            }
            // Kuruluş'tan dolan değer olduğu gibi kaydedilirse boş saklanır: ayar çekirdek ayarını izlemeyi sürdürür.
            // core_source alanı çekirdekte doluyken eklentiye yazılmaz (asıl kaynak çekirdek; eklentinin eski kaydı dokunulmadan kalır).
            if (Extensions::coreLocked($param)) {
                continue;
            }
            if (isset($param['default_from']) && $value !== ''
                && (string) $value === (string) Extensions::coreDefault((string) $param['default_from'])) {
                $value = '';
            }
            Settings::set('ext.' . $name . '.' . $key, $value);
        }
        $closed = $wasActive && !Extensions::active($name);
        Audit::log($user, $request, 'extensions.settings', $name . ($closed ? ' kapatıldı' . ExtensionSchedules::auditNote($name) : ''));
        return ['ok' => true];
    }

    /** Şemadaki her alan için saklı değer (yoksa varsayılan); parolalar maskeli. */
    private static function readValues(string $name, array $settings): array
    {
        $values = [];
        foreach ($settings as $param) {
            $key = $param['key'];
            $stored = Settings::get('ext.' . $name . '.' . $key);
            if (($param['type'] ?? 'text') === 'password') {
                $values[$key] = ($stored !== null && $stored !== '') ? '***' : '';
            } elseif (Extensions::coreLocked($param)) {
                $values[$key] = Extensions::coreDefault((string) $param['default_from']);
            } elseif (($stored === null || $stored === '') && isset($param['default_from'])) {
                // Boş ayar çekirdek ayarından dolar (ör. "organization.name" — Ayarlar ▸ Kuruluş); bkz. Extensions::coreDefault.
                $values[$key] = Extensions::coreDefault((string) $param['default_from']) ?? ($param['default'] ?? '');
            } else {
                $values[$key] = $stored ?? ($param['default'] ?? '');
            }
        }
        return $values;
    }
}
