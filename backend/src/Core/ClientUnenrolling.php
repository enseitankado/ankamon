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
 * Kaldırılmakta olan istemci (kullanıcı isteği 2026-12-28): «İstemciyi kaldır» görevi sırada ya da çalışırken o istemcide hiçbir
 * kullanıcı yeni işlem, terminal, görev yöneticisi, dosya yöneticisi ya da sohbet başlatamaz. Durum görevden türer (SQL
 * device_unenroll_job, göç 139). Süren bağlantıları worker keser (ankamon/unenroll_lock.py). Ekran, görev yöneticisi ve sohbet burada
 * reddedilmez: köprü nedenini kapanış koduyla (4032) bildirir, kutucuk «kaldırılıyor» yazar.
 */
final class ClientUnenrolling
{
    /**
     * @param list<int> $deviceIds
     * @return array<int,string> kaldırılmakta olanlar: kimlik → ad
     */
    public static function active(array $deviceIds): array
    {
        if (!$deviceIds) {
            return [];
        }
        $rows = Db::all(
            "SELECT id, COALESCE(NULLIF(label, ''), hostname, host(ip)) AS name FROM devices
              WHERE id = ANY(?::int[]) AND device_unenroll_job(id) IS NOT NULL",
            ['{' . implode(',', array_map('intval', $deviceIds)) . '}']
        );
        return array_column($rows, 'name', 'id');
    }

    /** @param list<int> $deviceIds */
    public static function guard(array $deviceIds): void
    {
        $names = self::active($deviceIds);
        if (!$names) {
            return;
        }
        throw new ApiError(409, count($deviceIds) === 1
            ? 'Bu istemci Ankamon\'dan kaldırılıyor; işlem başlatılamaz.'
            : 'Ankamon\'dan kaldırılan istemcide işlem başlatılamaz: ' . implode(', ', $names) . '. Seçimden çıkarıp yeniden deneyin.');
    }

    /** Eklenti uçlarının cihazda iş yapan istekleri (Router): gövdede ya da sorguda kaldırılmakta olan istemci varsa reddedilir. */
    public static function guardRequest(Request $request): void
    {
        $ids = [];
        foreach (['device_id', 'device_ids', 'board_id', 'board_ids'] as $key) {
            $values = [$request->input($key), $request->query($key)];
            array_walk_recursive($values, static function (mixed $raw) use (&$ids): void {
                foreach (preg_split('/[\s,]+/', is_scalar($raw) ? (string) $raw : '', -1, PREG_SPLIT_NO_EMPTY) as $id) {
                    if (ctype_digit($id) && strlen($id) < 10) {
                        $ids[(int) $id] = true;
                    }
                }
            });
        }
        self::guard(array_keys($ids));
    }
}
