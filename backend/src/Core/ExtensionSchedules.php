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
 * Bir eklentiye bağlı zamanlanmış görevler (kullanıcı isteği 2026-12-20): eklenti devre dışı bırakılırken ya da kaldırılırken
 * kullanıcı uyarılır. Hiçbir eklenti adıyla bilinmez; bağ üç yoldan kurulur:
 *  - eklentinin hazır işlemi: ext/<ad>/actions/<kimlik>/action.json (ör. TiHA adımı = tiha-calistir),
 *  - eklentinin görev türü: backend/boot.php → JobTypes::add (ör. Antivirüs taraması; varsayılan sistem görevleri dahil),
 *  - çekirdek işleminin, eklentinin sağladığı işletim sistemi betiği (ör. «Yeniden başlat»ın Windows betiği): görev yalnız o
 *    işletim sistemindeki cihazlarda çalışmaz olur ("partial"), hedeflerinde böyle cihaz varsa listelenir.
 */
final class ExtensionSchedules
{
    /** @return list<array{id: int, name: string, enabled: bool, builtin: bool, job_type: string, title: string, partial: string}> */
    public static function of(string $name): array
    {
        $actions = [];   // kimlik → [] (işlem eklentinin) | [aile, …] (yalnız o ailelerin betiği eklentinin)
        foreach (glob(Extensions::dir() . '/' . $name . '/actions/*', GLOB_ONLYDIR) ?: [] as $dir) {
            $families = [];
            if (!is_file($dir . '/action.json')) {
                foreach (Platforms::catalog()['families'] as $family => $def) {
                    if (is_file($dir . '/' . ($def['script'] ?? ''))) {
                        $families[] = (string) $family;
                    }
                }
                if (!$families) {
                    continue;
                }
            }
            $actions[basename($dir)] = $families;
        }
        $types = JobTypes::ofExtension($name);
        $out = [];
        $rows = Db::all("SELECT s.id, s.name, s.enabled, s.builtin, s.job_type, s.job_title, s.job_params->>'action' AS action,
                    s.target_mode, array_to_json(s.target_os) AS target_os,
                    (SELECT json_agg(DISTINCT COALESCE(device_os_family(d.id), 'linux')) FROM devices d
                      WHERE s.target_mode = 'all_online' OR d.id = ANY(s.device_ids)) AS families
             FROM user_schedules s ORDER BY s.name, s.id");
        foreach ($rows as $row) {
            $partial = '';
            if ($row['job_type'] === 'action' && isset($actions[(string) $row['action']])) {
                $families = $actions[(string) $row['action']];
                if ($families) {
                    $targets = (array) json_decode((string) $row['families'], true);
                    $chosen = (array) json_decode((string) $row['target_os'], true);
                    if ($chosen && $row['target_mode'] === 'all_online') {
                        $targets = array_intersect($targets, $chosen);
                    }
                    $hit = array_intersect($families, $targets);
                    if (!$hit) {
                        continue;
                    }
                    $partial = implode(', ', array_map(
                        static fn(string $f): string => (string) (Platforms::catalog()['families'][$f]['label'] ?? $f), $hit));
                }
            } elseif (!in_array((string) $row['job_type'], $types, true)) {
                continue;
            }
            $out[] = ['id' => (int) $row['id'], 'name' => (string) $row['name'], 'enabled' => (bool) $row['enabled'],
                'builtin' => (bool) $row['builtin'], 'job_type' => (string) $row['job_type'], 'title' => (string) $row['job_title'],
                'partial' => $partial];
        }
        return $out;
    }

    /** Kullanıcının görebildikleri + göremediklerinin sayısı (ör. yalnız sistem sahibine açık güncelleme görevleri). */
    public static function visible(string $name, array $user): array
    {
        $all = self::of($name);
        $shown = array_values(array_filter($all, static fn(array $row): bool => ExternalToolUpdates::rowVisible($row, $user)));
        return ['schedules' => $shown, 'hidden' => count($all) - count($shown)];
    }

    /** Denetim kaydına: " (çalışmayacak zamanlanmış görev: 2)" ya da boş. */
    public static function auditNote(string $name): string
    {
        $n = count(array_filter(self::of($name), static fn(array $row): bool => $row['enabled']));
        return $n ? " (çalışmayacak zamanlanmış görev: $n)" : '';
    }
}
