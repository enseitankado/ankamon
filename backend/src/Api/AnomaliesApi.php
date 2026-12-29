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
use Ankamon\Core\AssetGroupScope;
use Ankamon\Core\Audit;
use Ankamon\Core\Auth;
use Ankamon\Core\Db;
use Ankamon\Core\PrivilegedMode;
use Ankamon\Core\Request;
use Ankamon\Core\Settings;

/**
 * Anomaliler (Cihazlar ▸ Anomaliler): worker'ın kurallarla ön hesapladığı sıra dışı durum aralıkları
 * (bkz. db/migrations/033_anomalies.sql, worker/ankamon/anomaly). İstek başına hesap yapılmaz.
 *
 * Yanıt: {"kinds": {tür: {label, description, scan, source, source_detail, every}}, "anomalies": [{id, kind, device_id, device, host,
 * started_at, ended_at|null, detail}], "computed_at", "last_scan_job"} — sürenlerin TÜMÜ + [from, to] aralığıyla
 * örtüşen bitmişler (epoch saniye). device: cihazın güncel adı; cihaz silindiyse kayıttaki ad.
 */
final class AnomaliesApi
{
    /**
     * level: bulgunun düzeyi (bad = Acil, warn = Dikkat — Bakım raporuyla aynı adlar; Cihaz sağlığı ▸ Durum en kötüsünü gösterir).
     * Tür adları ve açıklamaları — arayüz metni tek yerde (worker yalnız kind yazar). scan: Anomaliler ▸
     * Tarama'da seçilen cihazlarda anlık taranabilir (kuralın PROBE'u var — bkz. worker anomaly/scan.py).
     * source/source_detail/every: otomatik tespitin veri kaynağı ve sıklığı (Anlık sekmesi). Otomatik tespit cihaza
     * bağlanıp komut çalıştırmaz: worker 60 sn'lik turda kuralları Ankamon'daki veriden hesaplar, log tarayan
     * kurallar en çok 5 dk'da bir (EVERY). Kural ya da kaynağı değişirse burası da güncellenir.
     *
     * KALICI KURAL — user_behavior (kullanıcı isteği 2026-12-29): bulgu cihazın arızasından değil başındaki kişinin
     * davranışından doğuyorsa (fişten çekme, açık bırakma, kablo çıkarma…) türe 'user_behavior' => true yazılır; Sağlık ▸
     * Rapor'daki «Kullanıcı davranışları» süzgeci yalnız bu alana bakar. YENİ BİR TÜR EKLERKEN (çekirdekte burada, eklentide
     * anomaly_kinds.json'da "user_behavior": true) bu soru mutlaka sorulur: davranış kaynaklı tür işaretlenmezse süzgeçte görünmez.
     */
    private const KINDS = [
        'no_login' => [
            'user_behavior' => true,
            'detector' => 'Cihazın gönderdiği loglar',
            'trigger' => 'Cihaz açık, kimse oturum açmamış',
            'delay' => 'Açık kalma 15 dk\'yı geçince, en geç 1 dk içinde',
            'label' => 'Oturumsuz açık',
            'description' => 'Cihaz en az 15 dakikadır açık ve kimse oturum açmamış (açılıştan beri ya da son oturum kapandıktan sonra).',
            'level' => 'warn',
            'scan' => true,
            'source' => 'Log',
            'source_detail' => 'Cihazın gönderdiği loglardan çıkarılan açık kalma ve oturum aralıkları (Ankamon bağlanmaz).',
            'every' => '60 sn',
        ],
        'ntp_unsynced' => [
            'detector' => 'Ankamon\'un 9100 portundan sensör okuması (60 sn\'de bir)',
            'trigger' => 'Saat 15 dk eşitsiz ya da 30 sn\'den fazla sapmış',
            'delay' => 'Yaklaşık 15–16 dk',
            'label' => 'NTP eşitlenmemiş',
            'description' => 'Cihazın saati en az 15 dakikadır NTP sunucusuyla eşitlenmiyor (eşitleme kapalı, sunucuya ulaşılamıyor) ya da saati Ankamon sunucusundan 30 sn\'den fazla sapıyor.',
            'level' => 'warn',
            'scan' => true,
            'source' => 'Ölçüm',
            'source_detail' => 'Ankamon\'un cihazın 9100 portundan 60 sn\'de bir okuduğu saat ölçümleri (komut çalışmaz).',
            'every' => '60 sn',
        ],
        // Eski «İşlemci sıcaklığı yüksek» (cpu_temp_high, grubun ortalamasının %25 üzeri) yerine (kullanıcı isteği 2026-12-14;
        // worker anomaly/cpu_cooling.py, göç 111). Her odada tek cihaz olduğundan oda sıcaklığı ayrıca ölçülemez: aynı günün
        // boşta sıcaklığına göre ısınma kullanılır.
        'cpu_cooling_weak' => [
            'detector' => 'Ankamon\'un 9100 portundan sensör okuması (60 sn\'de bir)',
            'trigger' => 'Aynı yükte olağandan fazla ısınma (14 günlük ölçüm)',
            'delay' => 'Günler; hesap saatte bir',
            'label' => 'İşlemci soğutması yetersiz',
            'description' => 'İşlemci aynı yükte olağandan belirgin şekilde daha çok ısınıyor: fan verimsiz çalışıyor ya da işlemci ile soğutucu arasındaki termal macun ısıyı aktaramıyor. '
                . 'Ölçülen, işlemcinin sıcaklığı değil yük altındaki ısınmasıdır: her 5 dakikada işlemci kullanımı ve sıcaklığı alınır, sıcaklıktan aynı günün boşta (kullanım %15\'in altında) sıcaklığı çıkarılır — oda sıcaklığı ve sensör farkı böylece düşer. Isınma hafif (%20–40), orta (%40–65) ve ağır (%65–100) yükte ayrı ayrı özetlenir; makineler aynı yük düzeyinde karşılaştırılır. '
                . 'Üç durumda kayıt açılır (son 14 günün ölçümü): (1) ısınma aynı işlemci modelindeki diğer cihazların medyanının en az 1,5 katı ve 6 °C üstünde ve dağılıma göre belirgin (aynı modelden en az 3 cihaz yoksa aynı nesil karşılaştırılır; ağır yük ağır yükle); '
                . '(2) ısınma cihazın 60–120 gün önceki ısınmasının en az 1,4 katı ve 5 °C üstünde (macun yavaş kurur); (3) işlemci son 24 saatte en az 3 kez ısınma yüzünden kendini yavaşlattı (ısıl kısma; Intel bildirir — aynı modelin çoğu da kısıyorsa sayılmaz). '
                . 'Kayıt durum düzelene (fan değişti, macun yenilendi) dek açık kalır. Değerlendirme için işlemci modeli (Bilgi kartı) ve yeterli yük altında ölçüm gerekir; hiç yük görmeyen cihaz yalnız ısıl kısmayla saptanır.',
            'level' => 'warn',
            'scan' => true,
            'source' => 'Ölçüm',
            'source_detail' => 'Ankamon\'un cihazın 9100 portundan 60 sn\'de bir okuduğu sıcaklık, işlemci kullanımı, ısıl kısma ve frekans ölçümleri ile Bilgi kartındaki işlemci modeli (komut çalışmaz). Hesap saatte bir yapılır.',
            'every' => '1 saat',
        ],
        'disk_temp_high' => [
            'detector' => 'Ankamon\'un 9100 portundan sensör okuması (60 sn\'de bir)',
            'trigger' => 'Disk 15 dk kendi ortalamasının %30 üstünde (en az 24 saat geçmiş)',
            'delay' => 'Yaklaşık 15–16 dk',
            'label' => 'Disk sıcaklığı yüksek',
            'description' => 'Disk sıcaklığı en az 15 dakikadır cihazın kendi ortalamasının %30 üzerinde (ortalama: son 30 günün saatlik ortalamaları; en az 24 saatlik geçmiş gerekir).',
            'level' => 'warn',
            'scan' => true,
            'source' => 'Ölçüm',
            'source_detail' => 'Ankamon\'un cihazın 9100 portundan 60 sn\'de bir okuduğu disk sıcaklığı ölçümleri (komut çalışmaz).',
            'every' => '60 sn',
        ],
        'net_link_lost' => [
            'user_behavior' => true,
            'detector' => 'Cihazın gönderdiği loglar',
            'trigger' => 'Açık cihazın logları sonradan toplu gelmiş',
            'delay' => 'Bağlantı geri gelince, en geç 5 dk',
            'label' => 'Ağ bağlantısı koptu',
            'description' => 'Cihaz açıkken ağa ulaşamadı: ağ kablosu çıkarıldı ya da ağ anahtarı/port kesildi. Bağlantı gelince cihazın kuyrukta bekletip geç gönderdiği loglardan geriye dönük saptanır (o sürede sensör verisi de alınamamış, başka cihazlar ise ulaşıyor olmalı). Cihaz kabloyu kaybettiğini logla bildirdiyse "Ağ kablosu çıkarıldı" yazar. Tarama: kablonun şu anki durumu ve son 7 gündeki kopmalar.',
            'level' => 'bad',
            'scan' => true,
            'source' => 'Log',
            'source_detail' => 'Cihazın loglarının geç ve toplu gelmesi (Ankamon bağlanmaz).',
            'every' => '5 dk',
        ],
        'log_delayed' => [
            'detector' => 'Cihazın gönderdiği loglar ve sensör okuması',
            'trigger' => 'Loglar en az 10 dk geç gelmiş',
            'delay' => 'Loglar gelince, en geç 5 dk',
            'label' => 'Log iletimi gecikti',
            'description' => 'Cihaza ulaşılabildiği halde (sensör verisi geliyordu) logları en az 10 dakika geç geldi: sorun log iletim yolunda — cihaz log sunucusunun adını (<sunucu adı>.local) çözemedi, sunucunun log portu ya da cihazın rsyslog\'u. Ağ bağlantısı kopukluğu ayrı türdür.',
            'level' => 'warn',
            'scan' => false,
            'source' => 'Log',
            'source_detail' => 'Cihazın loglarının geç gelmesi (Ankamon bağlanmaz).',
            'every' => '5 dk',
        ],
        'power_loss' => [
            'user_behavior' => true,
            'detector' => 'Cihazın gönderdiği loglar; uzaktan yönetim bağlantısıyla güç yoklaması (açılıştan sonra ve 30 dk\'da bir)',
            'trigger' => 'Kapanış izi yok ve diskin ani güç kaybı sayacı artmış',
            'delay' => 'Cihaz yeniden açıldıktan sonra, genellikle 5–25 dk',
            'label' => 'Fişten çekme / elektrik kesintisi',
            'description' => 'Cihaz işletim sistemi kapatmadan güçsüz kaldı ve bu SMART ile TEYİT EDİLDİ: fişi ya da priz anahtarı çekildi, elektrik kesildi (güç düğmesine basılı tutarak kapatma da aynı görünür). Cihaz yeniden açılınca saptanır: önceki çalışmanın sonunda kapanış logu gelmemiş, cihazın kendi günlüğü kapanış izi olmadan bitmiş ve sistem diskinin SMART ani güç kaybı sayacı iki açılış arasında artmış. '
                . 'Akıllı tahtanın "Zorla kapat" düğmesi ve otomatik kapanma ayarı da günlükte iz bırakmaz ama diski düzgün durdurur, sayaç artmaz — bunlar sayılmaz. SMART teyidi olmayan ani kapanmalar ayrı türdür (Ani kapanma — olası). Kayıt kesinti anından yeniden açılışa kadar sürer; '
                . 'ayrıntısında ve bildiriminde o sırada bir kullanıcının oturumunun açık olup olmadığı da yazar.',
            'level' => 'bad',
            'scan' => true,
            'source' => 'Log + Cihaz verisi',
            'source_detail' => 'Cihazın logları ve her açılıştan sonra (ayrıca 30 dk\'da bir) uzaktan yönetim bağlantısıyla bir kez okunan SMART güç sayaçları ile önceki açılışın günlük sonu.',
            'every' => '5 dk',
        ],
        'power_loss_possible' => [
            'user_behavior' => true,
            'detector' => 'Cihazın gönderdiği loglar; güç yoklaması',
            'trigger' => 'Kapanış izi yok, sayaçla teyit edilemiyor',
            'delay' => 'Cihaz yeniden açıldıktan sonra; yoklanamazsa 20 dk beklenir',
            'label' => 'Ani kapanma (olası elektrik kesintisi)',
            'description' => 'Cihaz kapanış izi bırakmadan kapandı ama SMART ile teyit edilemedi: disk ani güç kaybı sayacı sunmuyor ya da karşılaştırılacak önceki ölçüm yok. Elektrik kesintisi, fişten çekme ya da güç düğmesine basılı tutarak kapatma olabilir. '
                . 'Cihazın otomatik kapanma ayarı (saatli ya da boşta kapanma) kapanışı açıklayabiliyorsa kayıt yazılmaz. Cihaz bir sonraki açılışında SMART ile teyit edilirse kayıt «Fişten çekme / elektrik kesintisi» türüne geçer. Kaydın ayrıntısında o sırada bir kullanıcının oturumunun açık olup olmadığı da yazar.',
            'level' => 'warn',
            'scan' => false,
            'source' => 'Log + Cihaz verisi',
            'source_detail' => 'Cihazın logları ve her açılıştan sonra uzaktan yönetim bağlantısıyla okunan önceki açılışın günlük sonu.',
            'every' => '5 dk',
        ],
        'power_outage_area' => [
            'detector' => 'Güç kayıtları, 10 sn\'lik çevrim içi yoklaması, konum kodları',
            'trigger' => 'Aynı bina/katta birden çok cihaz birlikte güçsüz kaldı',
            'delay' => 'Kesintiden sonra en geç 5 dk',
            'label' => 'Toplu elektrik kesintisi',
            'description' => 'Aynı bina ya da kattaki birden çok cihaz aynı anda (birkaç dakika içinde) güçsüz kaldı. Yalnız fiziksel konumu (Tesis Envanteri kodu il.ilçe.tesis.bina.kat.salon) girilmiş cihazlar değerlendirilir; kayıt ortak konuma göre salon, kat, bina ya da tesis düzeyindedir. '
                . 'Cihazlar hâlâ kapalıyken de saptanır (aynı anda çevrim dışı olan, Ankamon\'dan kapatılmamış ve kapanış logu göndermemiş cihazlar — o yerdeki cihazların en az yarısı); cihazlar açılınca elektrik kesintisi kayıtları ve SMART ile doğrulanır, doğrulanmazsa kayıt silinir. Aynı yerde açık kalan cihazlar sayılır: kesinti yalnız bir hatta ya da sigortada olabilir.',
            'level' => 'bad',
            'scan' => false,
            'source' => 'Log + Cihaz verisi',
            'source_detail' => 'Elektrik kesintisi kayıtları, cihazların çevrim içi yoklaması (10 sn) ve fiziksel konum kodları.',
            'every' => '5 dk',
        ],
        // Ankamon'un kendi yedekleri (kullanıcı isteği 2026-12-29; worker anomaly/backup_health.py, ekran Sistem ▸ Yedekler).
        'backup_failing' => [
            'detector' => 'Yedekleme hizmeti',
            'trigger' => 'Son yedek alınamadı ya da 2 gündür sağlam yedek yok',
            'delay' => 'En geç 5 dk',
            'label' => 'Yedek alınamıyor',
            'description' => 'Ankamon\'un kendi verilerinin yedeği alınamadı, alınan yedek denetimden geçmedi ya da 2 gündür sağlam yedek yok. Bilgisayar bozulursa son sağlam yedekten sonrası kaybolur. '
                . 'Nedeni ve son sağlam yedeğin zamanı Sistem ▸ Yedekler\'de yazar; en sık neden diskte yer kalmamasıdır. Otomatik yedek kapatılmışsa kayıt yazılmaz. Sağlam bir yedek alınınca kayıt kapanır.',
            'level' => 'bad',
            'scan' => false,
            'source' => 'Ankamon sunucusu',
            'source_detail' => 'Yedekleme hizmetinin son sonucu ve denetlenmiş yedeklerin listesi (cihaza bağlanılmaz).',
            'every' => '5 dk',
        ],
        'backup_copy_failing' => [
            'detector' => 'Yedekleme hizmeti',
            'trigger' => 'Başka yerdeki kopya 3 gündür gönderilemiyor',
            'delay' => 'İlk başarısız denemeden 3 gün sonra',
            'label' => 'Yedek kopyası gönderilemiyor',
            'description' => 'Yedeklerin başka yerdeki kopyası (ağdaki paylaşılan klasör ya da SFTP sunucusu) 3 gündür yenilenemiyor. Kısa kesintiler sayılmaz; gönderme kendiliğinden yeniden denenir. '
                . 'Kopya yerinin açık, parolasının geçerli ve diskinde yer olduğunu denetleyin; nedeni Sistem ▸ Yedekler\'de yazar. Kopya gönderilince kayıt kapanır.',
            'level' => 'warn',
            'scan' => false,
            'source' => 'Ankamon sunucusu',
            'source_detail' => 'Kopya göndermenin son sonucu (cihaza bağlanılmaz).',
            'every' => '5 dk',
        ],
        'net_new_device' => [
            'detector' => 'Ağ taraması',
            'trigger' => 'Bir MAC adresi ilk kez görüldü',
            'delay' => 'Tarama turuna bağlı: birkaç dakika',
            'label' => 'Ağa yeni eklenen cihaz',
            'description' => 'Ağ taramasında bir cihaz (MAC adresi) ilk kez görüldü: ağa yeni bir bilgisayar, telefon, yazıcı, kamera… bağlandı. Ankamon bir ağı 1 hafta izledikten (Varlıklar dolduktan) sonra çalışır; ilk hafta bulunan cihazlar, elle eklenen varlıklar ve başka ağa geçen cihazlar yeni sayılmaz. '
                . 'Telefon ve tabletler rastgele MAC adresi kullanabildiğinden aynı cihaz yeni adresle yeniden görünebilir; ayrıntıda yazar. Bir olaydır (süren bir sorun değil): Rapor\'da görülür, bildirimi bir kez gider.',
            'level' => 'info',
            'scan' => false,
            'source' => 'Ağ taraması',
            'source_detail' => 'Varlıklar\'ı dolduran ağ taraması: MAC adresinin ilk görülme anı (cihaza bağlanılmaz).',
            'every' => '60 sn',
        ],
        // Kullanıcının yapılandırması gereken tür (kullanıcı isteği 2026-12-09): configurable — Denetim türleri penceresinde
        // "Yapılandır…" (ui.anomaly.AfterHoursWindow, Api\AfterHoursWatchApi); kinds() çalışma durumunu ekler. Sayılar
        // AfterHoursWatchApi::LIMITS ve worker anomaly/after_hours.py, tasks/ntfy_after_hours.py ile aynı.
        'after_hours_on' => [
            'user_behavior' => true,
            'detector' => 'Ağ taraması, loglar, 10 sn\'lik çevrim içi yoklaması',
            'trigger' => 'Çalışma saatleri dışında cihaz açık görülüyor',
            'delay' => 'Kapanıştan en az 30 dk sonra, 1 dk içinde',
            'label' => 'Açık kalan cihaz',
            'description' => 'Tesisin mesai saatleri dışında çevrim içi görülen varlık: kapanıştan sonra açık bırakılan ya da mesai dışında açılan bilgisayar, akıllı tahta, yazıcı… '
                . 'Yapılandırma gerektirir: tesisin açılış ve kapanış saatleri Sistem ▸ Ayarlar ▸ Kuruluş ▸ Kurum çalışma saatleri\'nde girilir (her gün aynı ya da hafta içi / hafta sonu ayrı), denetlenecek varlıklar bu satırın ayarlarında seçilir — başlangıçta bütün varlıklar seçilidir, istenmeyenler çıkarılır; sonradan eklenen varlıklar kendiliğinden denetlenir, Ankamon sunucusu sayılmaz. Yalnız yönetici yapılandırır. '
                . 'Denetim kapanıştan 30 dakika sonra başlar (kapanma işlemleri için pay). Varlık ağ taramasında görülürse, log gönderirse ya da yönetilen cihazın Ankamon yoklamasına yanıt verirse açık sayılır; 15 dakika hiçbir yoldan görülmezse kayıt kapanır, mesai başlayınca bütün kayıtlar kapanır. '
                . 'Bildirim topludur: bir bildirimde açık kalan cihazların sayısı ve adları yazar; aynı gün en çok 3 bildirim gider (ilki denetim başladıktan 10 dakika sonra — her açık cihaz bir kez görülsün diye —, sonrakiler en az 2 saat arayla ve cihazlar hâlâ açıksa). Gün tesisin açılış saatinde başlar: akşam kapanıştan ertesi sabah açılışa kadarki süre tek gün sayılır.',
            'level' => 'warn',
            'scan' => false,
            'source' => 'Ağ taraması + Log',
            'source_detail' => 'Varlıklar\'ı dolduran ağ taraması (son görülme), cihazların gönderdiği loglar ve yönetilen cihazlarda Ankamon\'un 10 sn\'lik çevrim içi yoklaması (cihazda komut çalışmaz).',
            'every' => '60 sn',
            'configurable' => true,
        ],
        'ssh_bruteforce' => [
            'detector' => 'Cihazın gönderdiği loglar',
            'trigger' => 'Aynı kaynaktan en az 10 başarısız giriş',
            'delay' => 'En geç 5 dk',
            'label' => 'Uzak giriş kaba kuvvet denemesi',
            'description' => 'Aynı kaynaktan en az 10 başarısız uzak giriş (yönetim servisine; aralarında 10 dakikadan uzun ara yok). Kaynak adres ve denenen hesaplar ayrıntıda; kaynak Ankamon\'un kendisi de olabilir (ayarlardaki parola cihazınkinden farklıysa).',
            'level' => 'bad',
            'scan' => true,
            'source' => 'Log',
            'source_detail' => 'Cihazın yönetim servisi logları: başarısız giriş satırları (Ankamon bağlanmaz).',
            'every' => '5 dk',
        ],
        'dhcp_issue' => [
            'detector' => 'Cihazın gönderdiği loglar (NetworkManager)',
            'trigger' => '15 dk içinde en az 3 adres alma hatası',
            'delay' => 'En geç 5 dk',
            'label' => 'DHCP adres alamadı',
            'description' => 'Cihaz bir ağ arabiriminde (kablolu ya da Wi-Fi) DHCP ile adres alamadı (15 dakika içinde en az 3 kez). Yalnız NetworkManager satırlarını gönderen cihazlarda görülür.',
            'level' => 'warn',
            'scan' => true,
            'source' => 'Log',
            'source_detail' => 'Cihazın NetworkManager logları: DHCP hataları (Ankamon bağlanmaz).',
            'every' => '5 dk',
        ],
        'nic_error' => [
            'detector' => 'Cihazın gönderdiği loglar (çekirdek)',
            'trigger' => 'Ağ kartı sürücüsü takılma satırı',
            'delay' => 'En geç 5 dk',
            'label' => 'Ağ kartı hatası',
            'description' => 'Ağ kartı sürücüsü takılma/zaman aşımı bildirdi (NETDEV WATCHDOG, tx timeout, Hardware Unit Hang). Kart, kablo ya da sürücü sorunu.',
            'level' => 'bad',
            'scan' => true,
            'source' => 'Log',
            'source_detail' => 'Cihazın çekirdek logları: ağ kartı hataları (Ankamon bağlanmaz).',
            'every' => '5 dk',
        ],
        'identity_conflict' => [
            'detector' => 'Cihazın gönderdiği loglar ve cihaz kayıtları',
            'trigger' => 'Aynı ad birden çok IP\'den ya da iki kayıtta aynı IP',
            'delay' => 'En geç 5 dk',
            'label' => 'Ad / IP çakışması',
            'description' => 'Aynı bilgisayar adı aynı anda birden çok IP\'den log gönderdi (aynı kalıptan kurulmuş cihazlar adı değiştirilmeden) ya da iki cihaz kaydı aynı IP\'yi taşıyor. Aynı IP durumu düzelene dek açık kalır.',
            'level' => 'warn',
            'scan' => false,
            'source' => 'Log',
            'source_detail' => 'Loglardaki bilgisayar adı ve gönderen IP (Ankamon bağlanmaz).',
            'every' => '5 dk',
        ],
        'subnet_changed' => [
            'detector' => 'Cihazın gönderdiği loglar',
            'trigger' => 'Loglar başka bir IP ağından geliyor',
            'delay' => 'Yeni ağdan log gelince, en geç 5 dk',
            'label' => 'Cihaz başka ağda',
            'description' => 'Cihazın logları başka bir IP ağından gelmeye başladı: cihaz taşındı, başka VLAN\'a bağlandı ya da Wi-Fi\'ye geçti.',
            'level' => 'warn',
            'scan' => false,
            'source' => 'Log',
            'source_detail' => 'Loglardaki gönderen IP (Ankamon bağlanmaz).',
            'every' => '5 dk',
        ],
        'clock_skew' => [
            'detector' => 'Cihazın gönderdiği loglar',
            'trigger' => 'Log zamanı ile varış zamanı 10 dk\'dan fazla farklı',
            'delay' => 'Saatte en az 5 satır gelince, en geç 5 dk',
            'label' => 'Cihaz saati yanlış',
            'description' => 'Cihazın saati sunucununkinden en az 10 dakika sapıyor (logların cihaz zamanına göre). NTP eşitlenmemiş kuralı sensör verisi olan cihazları görür, bu kural log gönderen her cihazı.',
            'level' => 'warn',
            'scan' => true,
            'source' => 'Log',
            'source_detail' => 'Log satırının cihazdaki zamanı ile Ankamon\'a varış zamanı farkı (Ankamon bağlanmaz).',
            'every' => '5 dk',
        ],
        'cmos_battery_low' => [
            'detector' => 'Ankamon\'un 9100 portundan sensör okuması (60 sn\'de bir)',
            'trigger' => 'Pil gerilimi 2,4 V altında',
            'delay' => 'Yaklaşık 15–20 dk',
            'label' => 'BIOS pili zayıf',
            'description' => 'BIOS (CMOS) pilinin gerilimi 2,4 V\'un altında. Sağlam bir okuma gelene (pil değişene) dek sürer. Yalnız pil sensörü etkinleştirilmiş cihazlarda ölçülür.',
            'level' => 'warn',
            'scan' => true,
            'source' => 'Ölçüm',
            'source_detail' => 'Ankamon\'un cihazın 9100 portundan 60 sn\'de bir okuduğu pil gerilimi ölçümü (komut çalışmaz).',
            'every' => '60 sn',
        ],
        'disk_health_bad' => [
            'detector' => 'Günlük «Disk sağlığı denetimi» görevi',
            'trigger' => 'SMART verisinde ciddi bulgu',
            'delay' => 'En geç yaklaşık 1 gün',
            'label' => 'Disk arızası riski',
            'description' => 'Diskin SMART verisi ciddi bir sorun gösteriyor: sağlık testi başarısız ya da bir öznitelik eşiğin altında; okunamayan (bekleyen) / düzeltilemeyen sektör var; 10 ya da daha çok sektör yedeğe taşınmış; SSD/NVMe\'nin yazma ömrü %10 ve altına inmiş ya da NVMe kritik uyarı verdi; sıcaklık 65 °C ve üstü. Disk yakında arızalanabilir: önce verileri yedekleyin, sonra diski değiştirin. Hafif bulgular (az sayıda taşınmış sektör, arabirim/CRC hatası, ömrün %20\'ye inmesi, yaşlı disk) anomali sayılmaz, ayrıntıda yazar. Okunamayan aygıt (boş yuva, kart okuyucu) sorun değildir. Kayıt, disk değiştirilince ya da sorun giderilince bir sonraki okumada biter.',
            'level' => 'bad',
            'scan' => true,
            'source' => 'Cihaz verisi',
            'source_detail' => 'Günde bir kez bütün açık cihazlarda çalışan «Disk sağlığı denetimi» zamanlanmış görevinin («Disklerin SMART verisini oku» hazır komutu; Linux ve Windows) son okuması (komut bitince tam çıktı çözümlenir); kural cihaza bağlanmaz. Denetle ▸ ② Tara aynı denetimi Linux cihazlarda anında yapar.',
            'every' => '30 dk (veri günde bir tazelenir)',
        ],
        'uefi_nvram_high' => [
            'detector' => 'Donanım bilgisi (ilk tanıma, Bilgi kartı, haftalık tarama)',
            'trigger' => 'UEFI değişken deposunda boş alan %10 altında',
            'delay' => 'En geç yaklaşık 1 hafta',
            'label' => 'UEFI NVRAM dolu',
            // Cihazdan, markadan/modelden ve işletim sisteminden bağımsız anlatım (kullanıcı isteği 2026-11-12: izlenen
            // cihaz tamamen farklı bir platform olabilir). Saha ölçümleri worker/ankamon/anomaly/uefi_nvram_high.py'de.
            'description' => 'UEFI değişken deposunun (NVRAM) boş alanı %10\'un altında. Depo dolarsa firmware yeni açılış girdisi/değişken yazamaz: işletim sistemi güncellemesinde önyükleyici kaydı başarısız olabilir, cihaz açılmayabilir. Yüksek doluluk tek başına sorun değildir: firmware her yazmada değişkenin yeni kopyasını ekler, eskileri ancak toplama (reclaim) sırasında atar; bu yüzden doluluk cihazdan cihaza geniş bir aralıkta değişir. Ayrıntıda canlı içerik de gösterilir (kalanı eskimiş kopya). '
                . 'Firmware her açılışta da yazabilir (açılış sayacı, giriş aygıtları, CSM/legacy açıksa eski tip açılış girdileri). Bazı firmware\'ler depo dolunca açılışta kendiliğinden toplar, bazıları toplamaz. '
                . 'Çözüm: cihazın başında firmware (BIOS/UEFI) kurulumuna girip HİÇBİR ayarı değiştirmeden "Save & Exit" — çoğu firmware kaydetmeden önce toplar; ayarlar ve açılış girdileri korunur. İşletim sisteminden uzaktan tetiklemek dolu depoda genellikle işe yaramaz. '
                . 'Önlem: cihaz UEFI kipinde açılıyorsa firmware\'de CSM/legacy desteği kapatılırsa eski tip açılış girdisi yazmaları biter, depo çok daha yavaş dolar. '
                . 'Değer Bilgi kartı, ilk tanıma ve haftalık otomatik sorun taramasında toplanır.',
            // Varsayılan düzey Bilgi (kullanıcı isteği 2026-11-23): doluluk tek başına arıza değil, bakımda bakılacak bilgi.
            'level' => 'info',
            'scan' => true,
            'source' => 'Cihaz verisi',
            'source_detail' => 'Daha önce uzaktan yönetim bağlantısıyla toplanan donanım bilgisi: cihaz ilk tanındığında ve Bilgi kartı açıldığında (1 sa önbellek) tazelenir. Kural 60 sn\'de bir bakar ama veri bu kadar güncel değildir.',
            'every' => '60 sn',
        ],
    ];

    /**
     * Bütün türler: çekirdeğinkiler + eklentilerin (ext/<ad>/anomaly_kinds.json — {tür: {label, description,
     * scan?}}; kuralları worker'da ext/<ad>/worker/anomaly_rules.py). Çekirdek eklentiyi adıyla bilmez.
     * Yöneticinin ayarları (settings.anomaly_kind_overrides — Yardım ▸ Denetim türleri) uygulanmış olarak döner:
     * every/every_s (sıklık), level, scan; defaults = ayarsız değerler, scan_supported = kuralın anlık yoklaması var mı.
     */
    public static function kinds(): array
    {
        $kinds = self::baseKinds();
        $over = Settings::get('anomaly_kind_overrides');
        $over = is_array($over) ? $over : [];
        foreach ($kinds as $kind => &$k) {
            $everyS = self::everySeconds((string) ($k['every'] ?? ''));
            $k['scan_supported'] = !empty($k['scan']);
            $k['defaults'] = ['every_s' => $everyS, 'level' => $k['level'] ?? 'warn', 'scan' => $k['scan_supported']];
            $k['every_s'] = $everyS;
            $k['every'] = self::everyText($everyS);
            $o = is_array($over[$kind] ?? null) ? $over[$kind] : [];
            if (isset($o['every_s'])) {
                $k['every_s'] = (int) $o['every_s'];
                $k['every'] = self::everyText($k['every_s']);
            }
            if (isset($o['level'])) {
                $k['level'] = (string) $o['level'];
            }
            if (isset($o['scan'])) {
                $k['scan'] = $k['scan_supported'] && $o['scan'];
            }
            $k['overridden'] = array_keys($o);
        }
        unset($k);
        // Yapılandırılması gereken tür: çalışıyor mu (configured) ve durum metni (Denetim türleri listesi ve penceresi).
        if (isset($kinds[AfterHoursWatchApi::KIND])) {
            $status = AfterHoursWatchApi::status();
            $kinds[AfterHoursWatchApi::KIND]['configured'] = $status['active'];
            $kinds[AfterHoursWatchApi::KIND]['config_text'] = $status['text'];
        }
        return $kinds;
    }

    /**
     * Cihaz kaydına değil ağ varlığına (host = MAC) bağlı türler: kayıt yönetilen bir cihaza bağlı değilse device_id boştur.
     * device_id boş kayıt RLS'te herkese açık olduğundan varlık grubu kısıtlı kullanıcıya yalnız varlığın kendisini
     * görebiliyorsa (net_devices RLS) açılır — kapsam dışı varlığın adı/MAC'i/IP'si sızmasın (bkz. assetScopeSql).
     */
    public const ASSET_KINDS = ['net_new_device', AfterHoursWatchApi::KIND];

    /** Anomali satırı süzgeci (WHERE'e AND ile eklenir); $a: anomalies tablosunun takma adı. */
    public static function assetScopeSql(string $a): string
    {
        $kinds = "'" . implode("', '", self::ASSET_KINDS) . "'";
        return "($a.kind NOT IN ($kinds) OR $a.device_id IS NOT NULL OR CURRENT_USER <> 'ankamon_scoped'
                 OR EXISTS (SELECT 1 FROM net_devices n WHERE n.mac::text = $a.host))";
    }

    /** "60 sn" / "5 dk" / "1 saat" → saniye (worker kuralının EVERY'si; bilinmiyorsa her tur = 60 sn). */
    private static function everySeconds(string $text): int
    {
        if (preg_match('/(\d+)\s*(sn|dk|saat)/u', $text, $m)) {
            return (int) $m[1] * ['sn' => 1, 'dk' => 60, 'saat' => 3600][$m[2]];
        }
        return 60;
    }

    public static function everyText(int $seconds): string
    {
        if ($seconds < 120) {
            return $seconds . ' sn';
        }
        if ($seconds % 3600 === 0) {
            return ($seconds / 3600) . ' saat';
        }
        return (int) round($seconds / 60) . ' dk';
    }

    /**
     * Denetim türleri ayarları (tür sıklığı/düzeyi, otomatik denetim aralığı, açık kalan cihaz denetimi) bütün tesisi etkiler:
     * rota yetkisi (anomalies.kinds.manage) yetse de varlık erişimi gruplarla kısıtlı kullanıcı değiştiremez — göremediği
     * varlıkların denetimi de değişirdi (kullanıcı isteği 2026-12-10; bkz. AfterHoursWatchApi, DiagnoseApi::setInterval).
     */
    public static function requireFacilityWide(array $user): void
    {
        if (AssetGroupScope::restricted($user)) {
            throw ApiError::forbidden('Bu ayar bütün tesisi etkiler; varlık erişimi gruplarla sınırlı hesap değiştiremez.');
        }
    }

    /**
     * Bir sürekli izleme türünün sıklığı, bulgu düzeyi ve anlık taranıp taranmayacağı (Yardım ▸ Denetim türleri penceresi;
     * yetki Denetim türleri «Yönetir»). Gövde {kind, every_s|null, level|null, scan|null}; null = varsayılan. Sıklık worker'ın
     * 60 sn'lik turuna bağlı: en az 60 sn, en çok 1 gün.
     */
    public function updateKind(Request $request, array $user): array
    {
        self::requireFacilityWide($user);
        $kind = (string) $request->input('kind', '');
        $base = self::baseKinds();
        if (!isset($base[$kind])) {
            throw ApiError::badRequest('Bilinmeyen denetim türü.');
        }
        $o = [];
        $every = $request->input('every_s');
        if ($every !== null && $every !== '') {
            $every = (int) $every;
            if ($every < 60 || $every > 86400) {
                throw ApiError::badRequest('Sıklık 60 sn ile 1 gün arasında olmalı.');
            }
            $o['every_s'] = $every;
        }
        $level = $request->input('level');
        if ($level !== null && $level !== '') {
            if (!in_array($level, ['bad', 'warn', 'info'], true)) {
                throw ApiError::badRequest('Geçersiz bulgu düzeyi.');
            }
            $o['level'] = $level;
        }
        $scan = $request->input('scan');
        if ($scan !== null && !empty($base[$kind]['scan'])) {
            $o['scan'] = (bool) $scan;
        }
        $all = Settings::get('anomaly_kind_overrides');
        $all = is_array($all) ? $all : [];
        if ($o) {
            $all[$kind] = $o;
        } else {
            unset($all[$kind]);
        }
        Settings::set('anomaly_kind_overrides', (object) $all);
        Audit::log($user, $request, 'anomaly.kind.update', $kind . ' ' . json_encode($o, JSON_UNESCAPED_UNICODE));
        return ['ok' => true, 'kind' => self::kinds()[$kind]];
    }

    /** Ayarsız türler (çekirdek + eklentiler). */
    private static function baseKinds(): array
    {
        static $kinds = null;
        if ($kinds === null) {
            $kinds = self::KINDS;
            $dir = defined('EXT_DIR') ? EXT_DIR : '/opt/ankamon/ext';
            foreach (glob($dir . '/*/anomaly_kinds.json') ?: [] as $file) {
                $extra = json_decode((string) file_get_contents($file), true);
                // origin: kaydı üreten eklenti (Cihaz sağlığı ▸ Denetimler, Durum) — extension.json başlığı, yoksa dizin adı.
                $meta = json_decode((string) @file_get_contents(dirname($file) . '/extension.json'), true);
                $origin = is_array($meta) && !empty($meta['title']) ? (string) $meta['title'] : basename(dirname($file));
                foreach (is_array($extra) ? $extra : [] as $kind => $def) {
                    if (is_string($kind) && is_array($def) && !isset($kinds[$kind])) {
                        $kinds[$kind] = $def + ['origin' => $origin];
                    }
                }
            }
        }
        return $kinds;
    }

    /** Anlık taranabilen türler (JobsApi "anomaly_scan" doğrulaması). */
    public static function scannable(): array
    {
        return array_filter(self::kinds(), static fn(array $k) => !empty($k['scan']));
    }

    public function index(Request $request, array $user): array
    {
        // Rota bulgu yolunu ('anomalies') ister; kayıtlar Sağlık ▸ Geçmiş ve Denetle sekmelerinde görünür (kullanıcı isteği
        // 2026-12-10): ikisinden birinin yetkisi de gerekir (Denetle'nin «Yönetir»i Görür'ü kapsar — feature_deps).
        if (!Auth::can($user, 'anomalies.history') && !Auth::can($user, 'anomalies.reports')) {
            throw ApiError::forbidden();
        }
        $now = time();
        $to = $request->queryInt('to', $now, 0, $now + 86400);
        $from = $request->queryInt('from', $to - 30 * 86400, 0, $to);
        $limit = $request->queryInt('limit', 20000, 1, 100000);
        // Gizli cihazların anomalileri ayrıcalıklı olmayan kullanıcıdan gizlenir (device_id, hostname ya da MAC — host
        // varlık anomalilerinde MAC olabilir; bkz. Core\PrivilegedMode).
        $ex = PrivilegedMode::excludeWhere($user, PrivilegedMode::pDeviceId('a.device_id') . ' OR '
            . PrivilegedMode::pHostname('a.host') . ' OR ' . PrivilegedMode::pMac('a.host'));

        $rows = Db::all(
            "SELECT a.id, a.kind, a.device_id, COALESCE(NULLIF(b.label, ''), NULLIF(a.device_name, ''), a.host) AS device, a.host,
                    extract(epoch FROM a.started_at)::bigint AS started_at,
                    extract(epoch FROM a.ended_at)::bigint AS ended_at,
                    a.detail
             FROM anomalies a LEFT JOIN devices b ON b.id = a.device_id
             WHERE (a.ended_at IS NULL OR (a.ended_at >= to_timestamp(?) AND a.started_at <= to_timestamp(?)))
               -- Cihaz kaydı olmayan varlığın kaydı (device_id boş) varlık grubu kısıtlı kullanıcıya yalnız varlığın
               -- kendisini görebiliyorsa (net_devices RLS) açılır: kapsam dışı cihazın MAC/IP'si sızmasın.
               AND " . self::assetScopeSql('a') . ($ex ? " AND $ex" : '') . "
             ORDER BY a.started_at DESC LIMIT ?",
            [$from, $to, $limit]
        );
        foreach ($rows as &$row) {
            $row['detail'] = json_decode((string) $row['detail'], true) ?: [];
        }
        unset($row);
        $computed = Db::value(
            "SELECT extract(epoch FROM max(value))::bigint FROM task_cursors WHERE name LIKE 'anomaly.%'"
        );
        // Tarama sekmesi açılınca son taramanın sonuçlarını gösterir: kullanıcının kendi son taraması (görev
        // ayrıntısını JobsApi::show yalnız başlatana ve yöneticiye verir); yöneticide herkesinki.
        $lastScan = Db::value(
            "SELECT max(id) FROM jobs WHERE type = 'anomaly_scan' AND (created_by = ? OR ?::boolean)",
            [$user['id'], $user['is_admin'] ? 'true' : 'false']
        );
        return [
            'kinds' => self::kinds(),
            'anomalies' => $rows,
            'computed_at' => $computed === null ? null : (int) $computed,
            'last_scan_job' => $lastScan === null ? null : (int) $lastScan,
        ];
    }
}
