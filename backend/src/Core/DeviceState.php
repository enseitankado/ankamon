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
 * Cihazın süren işinin Ekranlar kutucuğunun ortasında simgeyle yazılan kısa durumu (genel kanca; çekirdek eklentiyi adıyla bilmez.
 * Kullanıcı isteği 2026-12-31: ağdan kurulum sürecindeki cihazda hangi aşamada olduğu yazsın). Core\ForeignSystem'den ayrıdır: cihaz bu
 * sırada kendi işletim sistemiyle açık ve yönetilebilir de olabilir (ör. yeniden başlatılmadan önceki hazırlık). Eklenti
 * backend/boot.php'den kaydeder:
 *
 *   DeviceState::add('netboot', static fn(): array => ['<mac>' => 'Açılış menüsünde']);
 *
 * İlk değer simgedir (docker/rootfs/screen/index.html STATE_ICON); aynı işin bütün aşamalarında aynıdır. Üçüncü değer verilirse simgenin
 * altında, durum yazısının üstünde işin adı olarak yazar (kullanıcı isteği 2027-01-01). Aynı cihazı birden çok kaynak bildirirse ilk
 * kaydedilen geçerlidir. İşlev yalnız eklenti etkinken ve liste başına bir kez çağrılır; gruplarla sınırlı kullanıcının veritabanı rolüyle çalışır.
 */
final class DeviceState
{
    /** @var list<array{ext: string, icon: string, caption: string, find: callable(): array<string, string>}> */
    private static array $sources = [];

    /** @param callable(): array<string, string> $find MAC → durum yazısı (düz metin) */
    public static function add(string $icon, callable $find, string $caption = ''): void
    {
        self::$sources[] = ['ext' => JobTypes::$loading, 'icon' => $icon, 'caption' => $caption, 'find' => $find];
    }

    /**
     * Cihaz satırlarına activity alanını ekler: {icon, caption, text} ya da null. Eklentinin hatası cihaz listesini düşürmez.
     * @param list<array<string, mixed>> $rows mac ve wifi_mac alanlı satırlar  @return list<array<string, mixed>>
     */
    public static function mark(array $rows): array
    {
        $found = [];
        foreach (self::$sources as $source) {
            if ($source['ext'] !== '' && !Extensions::active($source['ext'])) {
                continue;
            }
            try {
                foreach (($source['find'])() as $mac => $text) {
                    $found[strtolower((string) $mac)] ??= ['icon' => $source['icon'], 'caption' => $source['caption'], 'text' => (string) $text];
                }
            } catch (\Throwable $e) {
                error_log('DeviceState ' . $source['ext'] . ': ' . $e->getMessage());
            }
        }
        return array_map(static fn(array $row): array => ['activity' => $found[strtolower((string) ($row['mac'] ?? ''))]
            ?? $found[strtolower((string) ($row['wifi_mac'] ?? ''))] ?? null] + $row, $rows);
    }
}
