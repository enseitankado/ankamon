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
use Ankamon\Core\Db;
use Ankamon\Core\FacilityWorkHours;
use Ankamon\Core\Request;
use Ankamon\Core\Settings;

/**
 * Açık kalan cihaz anomalisinin (after_hours_on) yapılandırması — kullanıcı isteği 2026-12-09: kullanıcının yapılandırması
 * gereken bir türdür; Denetim türleri «Yönetir» yetkisi (anomalies.kinds.manage, 2026-12-10'a dek yalnız yönetici) ve varlık
 * erişimi kısıtsız hesap düzenler (varlık listesi bütün ağın MAC/IP'sini taşır, kapsam bütün tesisi etkiler —
 * AnomaliesApi::requireFacilityWide).
 *
 * Saklama: settings.after_hours_watch = {enabled, excluded_macs: ["aa:bb:…"], updated_by}. Kapsam bir DIŞLAMA listesidir:
 * yapılandırma bütün varlıklar (Ağ ▸ Varlıklar, sunucunun kendisi hariç) seçili başlar, kullanıcı istemediklerini çıkarır;
 * sonradan eklenen varlık kendiliğinden kapsama girer. Ayar satırı yoksa tür "yapılandırılmamış"tır ve hiç çalışmaz (yeni
 * kurulum istenmemiş kayıt açmaz). Mesai saatleri ayrıca Ayarlar ▸ Kuruluş'ta girilir (Core\FacilityWorkHours); ikisi
 * birlikte yoksa worker kuralı (worker/ankamon/anomaly/after_hours.py) kayıt üretmez.
 */
final class AfterHoursWatchApi
{
    public const KIND = 'after_hours_on';

    /**
     * Arayüz metinlerindeki sayılar — worker'daki asıl değerlerle aynı tutulur: anomaly/after_hours.py GRACE (kapanıştan sonra
     * bekleme, dk), FRESH (görülmeyince kaydın kapanması, dk); tasks/ntfy_after_hours.py MAX_PER_DAY, REMIND_AFTER (saat),
     * SETTLE (denetim başladıktan sonra ilk bildirimden önceki bekleme, dk).
     */
    public const LIMITS = ['grace_min' => 30, 'fresh_min' => 15, 'max_per_day' => 3, 'remind_hours' => 2, 'settle_min' => 10];

    private const MAX_EXCLUDED = 10000;

    /**
     * Varlığın görünen adı: Varlıklar'ın "Takma ad / Ad"ı — varlığın ve bağlı cihazın takma adı, bilinen takma ad, bilgisayar
     * adı, IP, MAC (worker anomaly/after_hours._ASSETS ve tasks/ntfy_after_hours._OPEN ile aynı sıra). n: net_devices,
     * b: bağlı cihaz kaydı, k: net_known_aliases.
     */
    private const ASSET_NAME_SQL = "COALESCE(NULLIF(n.label, ''), NULLIF(b.label, ''), NULLIF(k.label, ''), NULLIF(n.hostname, ''),
                                             NULLIF(b.hostname, ''), host(n.ip), n.mac::text)";

    /** Kayıtlı yapılandırma: {configured (ayar satırı var mı), enabled, excluded_macs}. */
    public static function config(): array
    {
        $value = Settings::get('after_hours_watch');
        return [
            'configured' => is_array($value),
            'enabled' => is_array($value) && !empty($value['enabled']),
            'excluded_macs' => is_array($value) && is_array($value['excluded_macs'] ?? null)
                ? array_values(array_filter(array_map('strval', $value['excluded_macs']))) : [],
        ];
    }

    /**
     * Türün çalışma durumu (Denetim türleri, AnomaliesApi::kinds): {active, text}. active = mesai saatleri girili ve denetim
     * yapılandırılıp etkinleştirilmiş.
     */
    public static function status(): array
    {
        $hours = FacilityWorkHours::get();
        $cfg = self::config();
        if ($hours === null) {
            return ['active' => false, 'text' => "Yapılandırılmamış: önce Sistem ▸ Ayarlar ▸ Kuruluş'ta tesisin çalışma saatlerini girin."];
        }
        if (!$cfg['configured']) {
            return ['active' => false, 'text' => 'Yapılandırılmamış: denetlenecek varlıklar seçilip kaydedilmedi.'];
        }
        if (!$cfg['enabled']) {
            return ['active' => false, 'text' => 'Kapalı (yapılandırmada etkin değil).'];
        }
        $n = count($cfg['excluded_macs']);
        return ['active' => true, 'text' => 'Etkin — çalışma saatleri: ' . FacilityWorkHours::summary($hours)
            . ($n ? "; $n varlık denetim dışında" : '; bütün varlıklar denetleniyor')];
    }

    /** Yapılandırma penceresi: kayıtlı ayar, mesai saatleri, bütün varlıklar (kapsamda mı, şu an açık kalmış mı), bildirim durumu. */
    public function show(Request $request, array $user): array
    {
        AnomaliesApi::requireFacilityWide($user);
        $cfg = self::config();
        $hours = FacilityWorkHours::get();
        $excluded = array_flip($cfg['excluded_macs']);
        $assets = Db::all(
            "SELECT n.id, n.mac::text AS mac, host(n.ip) AS ip, " . self::ASSET_NAME_SQL . " AS name,
                    COALESCE(NULLIF(n.device_type, ''), n.type_auto) AS type, n.vendor, n.location, n.online,
                    (SELECT " . NetworkApi::NETWORK_LABEL_SQL . " FROM net_networks nw WHERE nw.id = n.network_id) AS network,
                    extract(epoch FROM n.last_seen_at)::bigint AS last_seen_at,
                    extract(epoch FROM GREATEST(n.last_log_at, b.last_log_at))::bigint AS last_log_at,
                    b.id AS device_id,
                    (SELECT extract(epoch FROM a.started_at)::bigint FROM anomalies a
                     WHERE a.kind = ? AND a.host = n.mac::text AND a.ended_at IS NULL ORDER BY a.started_at DESC LIMIT 1) AS open_since
             FROM net_devices n
             LEFT JOIN devices b ON b.id = (SELECT x.id FROM devices x WHERE x.mac = n.mac OR x.wifi_mac = n.mac
                                           ORDER BY (x.mac = n.mac) IS TRUE DESC, x.id LIMIT 1)
             LEFT JOIN net_known_aliases k ON k.mac = n.mac
             -- Ankamon sunucusunun kendisi denetlenmez (her zaman açık).
             WHERE n.source <> 'self'
             ORDER BY lower(" . self::ASSET_NAME_SQL . "), n.mac",
            [self::KIND]
        );
        foreach ($assets as &$asset) {
            $asset['online'] = (bool) $asset['online'];
            $asset['in_scope'] = !isset($excluded[$asset['mac']]);
        }
        unset($asset);
        $ntfy = Settings::get('ntfy');
        return [
            'configured' => $cfg['configured'],
            // İlk açılışta (hiç kaydedilmemiş) denetim "etkin" önerilir: Kaydet tek adımda başlatır.
            'enabled' => $cfg['configured'] ? $cfg['enabled'] : true,
            'work_hours' => $hours,
            'work_hours_text' => FacilityWorkHours::summary($hours),
            'status' => self::status(),
            'assets' => $assets,
            'notify' => [
                'topic_set' => trim((string) ($ntfy['topic'] ?? '')) !== '',
                // Bu türü kapsayan açık "Anomali başlayınca" kuralları (toplu bildirim yalnız bunlarla gider).
                'live_rules' => (int) Db::value(
                    "SELECT count(*) FROM ntfy_rules WHERE enabled AND mode = 'live' AND (kinds = '{}' OR ? = ANY(kinds))",
                    [self::KIND]
                ),
            ],
            'limits' => self::LIMITS,
        ];
    }

    /** Gövde {enabled, excluded_macs: [MAC]}: dışlama listesi bütünüyle yazılır. */
    public function update(Request $request, array $user): array
    {
        AnomaliesApi::requireFacilityWide($user);
        $macs = $request->input('excluded_macs', []);
        if (!is_array($macs)) {
            throw ApiError::badRequest('Dışlanan varlık listesi geçersiz.');
        }
        $clean = [];
        foreach ($macs as $mac) {
            $mac = strtolower(trim((string) $mac));
            if (!preg_match('/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/', $mac)) {
                throw ApiError::badRequest('Geçersiz MAC adresi.');
            }
            $clean[$mac] = true;
        }
        if (count($clean) > self::MAX_EXCLUDED) {
            throw ApiError::badRequest('Dışlanan varlık sayısı en çok ' . self::MAX_EXCLUDED . ' olabilir.');
        }
        $enabled = (bool) $request->input('enabled', false);
        Settings::set('after_hours_watch', [
            'enabled' => $enabled,
            'excluded_macs' => array_keys($clean),
            'updated_by' => (string) ($user['username'] ?? ''),
        ]);
        Audit::log($user, $request, 'anomaly.after_hours.update',
            ($enabled ? 'etkin' : 'kapalı') . ', ' . count($clean) . ' varlık denetim dışında');
        return ['ok' => true, 'status' => self::status()];
    }
}
