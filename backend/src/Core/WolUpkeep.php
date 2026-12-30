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
 * «Uzaktan açmayı (WoL) açık tut» (kullanıcı isteği 2026-12-30; göç 146): çevrim içi, yönetilebilir cihazlarda ağdan uyandırmayı önce
 * BIOS'ta, sonra işletim sisteminde açan varsayılan zamanlanmış görev (worker tasks/wol_upkeep.py, executor/wol_upkeep.py).
 *
 * Ayarlar ▸ Cihaz erişimi ▸ «Uzaktan açma (WoL)» anahtarı ayrı bir ayar değildir: o görevin açık/kapalı durumudur. Görev Zamanlanmış
 * görevler'den durdurulunca Ayarlar'da da kapalı görünür, tersi de öyle; iki yer birbirinden ayrılamaz. Yetkisi "settings.wol".
 */
final class WolUpkeep
{
    public const JOB_TYPE = 'wol_upkeep';
    public const TITLE = 'Uzaktan açmayı (WoL) açık tut';

    /**
     * Görevin durumu; görev yoksa null (varsayılan görev silinemez, yalnız elle bozulmuş veritabanında olur).
     * @return array{enabled: bool, every_minutes: ?int, next_run_at: ?int, last_run_at: ?int, running: bool, last_summary: ?string}|null
     */
    public static function status(): ?array
    {
        $row = Db::one(
            "SELECT s.enabled, CASE WHEN s.repeat = 'interval' THEN s.interval_minutes END AS every_minutes,
                    extract(epoch FROM s.next_run_at)::bigint AS next_run_at, extract(epoch FROM s.last_run_at)::bigint AS last_run_at,
                    COALESCE(j.status IN ('queued', 'running'), false) AS running, j.summary AS last_summary
               FROM user_schedules s LEFT JOIN jobs j ON j.id = s.last_job_id
              WHERE s.builtin AND s.job_type = ? ORDER BY s.id LIMIT 1",
            [self::JOB_TYPE]
        );
        if ($row === null) {
            return null;
        }
        $int = static fn(mixed $v): ?int => $v === null ? null : (int) $v;
        return ['enabled' => (bool) $row['enabled'], 'every_minutes' => $int($row['every_minutes']), 'next_run_at' => $int($row['next_run_at']),
            'last_run_at' => $int($row['last_run_at']), 'running' => (bool) $row['running'], 'last_summary' => $row['last_summary']];
    }

    /** Görevi açar ya da durdurur; sonraki zamanı worker hesaplar (SchedulesApi::setEnabled ile aynı). Döner: durum değişti mi. */
    public static function setEnabled(bool $enabled): bool
    {
        return Db::exec(
            'UPDATE user_schedules SET enabled = ?::boolean, next_run_at = NULL, updated_at = now()
              WHERE builtin AND job_type = ? AND enabled IS DISTINCT FROM ?::boolean',
            [$enabled, self::JOB_TYPE, $enabled]
        ) > 0;
    }
}
