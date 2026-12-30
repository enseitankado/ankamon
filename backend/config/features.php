<?php
/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

declare(strict_types=1);

// ankamon yöneticisinin kullanıcılara tek tek açıp kapatabildiği arayüz özellikleri.
// Kullanıcı ve ayar yönetimi listede yoktur: yalnız yöneticiye açıktır.
// Adlandırma (kullanıcı isteği 2026-12-10): ekran/sekme başına görme yetkisi X (ör. "anomalies.history"), değiştirme yetkisi
// X.manage; feature_deps.php'de X.manage → X. Kullanıcılar penceresi böyle her çifti tek satırda Yok / Görür / Yönetir
// seçimi olarak gösterir (eklenti yetkileri de bu adlandırmaya uyarsa kendiliğinden — bkz. ui.users.FeatureRolePicker).
$ozellikKatalogu = [
    'dashboard' => 'Genel bakış',
    'devices' => 'Cihazları görüntüleme',
    'devices.manage' => 'Cihaz kayıtlarını ekleme, düzenleme ve silme',
    'devices.enroll' => 'İstemci ekleme (Varlıklar ve varlık gruplarında «Ekle», giriş ekranında «İstemci ekle»): bilgisayarı Ankamon\'a katan süreli komutu üretme. Bu yetki ankamon dışında birine verilince giriş ekranı ankamon parolası yerine kullanıcı adı ve parola sorar. Yalnız kendi ürettiği komutları görür; komut her çalıştığında üretenin yetkisi yeniden doğrulanır. Varlık erişimi gruplarla sınırlıysa istemci yalnız Yönetme yetkisi olan gruba eklenir',
    'devices.unenroll' => 'İstemciyi Ankamon\'dan çıkarma (sağ menü "İstemciyi kaldır…"): seçilen Ankamon izleri (ekran izleme, log yönlendirme, sensör toplama, bağlantı anahtarı, yönetim servisi…) cihazdan kaldırılır, cihaz kaydı ve cihaza özel parolası silinir; varlık standart ağ varlığı olarak kalır',
    // Kayıtların temel yetkisi: Oturumlar (Kullanımlar dahil), sohbet geçmişi, ekran görüntüleri ve eklentilerin günlük okuması. Loglar
    // sayfasının sekmeleri ayrı yetkilerdir (logs.system / logs.command — kullanıcı isteği 2026-12-10, göç 094).
    'logs' => 'Logları ve kayıtları görüntüleme: Oturumlar (zaman çizelgesi, hareketler, kullanım sıralamaları), sohbet geçmişi (alınmış ekran görüntüleri için ayrıca «ekranları izleme» gerekir; Loglar sayfasının sekmeleri aşağıda ayrıca seçilir)',
    'logs.system' => 'Loglar ▸ Sistem logları sekmesi: cihazların gönderdiği sistem loglarını görme',
    'logs.exclude' => 'Loglar ▸ Sistem logları: önemsiz mesajları dışlama ve dışlamaları kaldırma (tüm kullanıcılar için gizler, kayıt silinmez)',
    'logs.command' => 'Loglar ▸ Komut logları sekmesi: cihazlarda çalıştırılan komutları görme',
    // Disk kullanımı: görme (diskusage) ve silme/dışa aktarma (logs.manage — eski anahtar korunur; arayüzde Disk kullanımı'nın
    // «Yönetir» düzeyi, bkz. ui.users.FeatureRolePicker MANAGE_OF).
    'diskusage' => 'Sistem ▸ Disk kullanımı: logların, sensör verilerinin, görev kayıtlarının ve yedeklerin kapladığı alanı görme',
    'logs.manage' => 'Sistem ▸ Disk kullanımı: logları, sensör verilerini, görev kayıtlarını ve yedekleri kalıcı olarak silme ve dışa aktarma (indirme) — yalnız görme yetkisi de olan veriler indirilir; yedekleri ve görev kayıtlarını yalnız yönetici indirir',
    'metrics' => 'Sensörler (Grafana grafikleri)',
    'actions' => 'Uzaktan hazır işlemleri çalıştırma',
    'power' => 'Cihazları açma, kapatma, yeniden başlatma',
    'shell' => 'Cihazlarda serbest komut çalıştırma',
    'screen' => 'Cihaz ekranlarını canlı izleme — her kullanıcı önce kendi KVKK onayını verir (Ayarlar ▸ Cihaz erişimi ▸ Ekran izleme; bu yetkiyle kendiliğinden açılır)',
    'screen.control' => 'Cihaz ekranını uzaktan yönetme (fare/klavye ile müdahale)',
    'screen.lock' => 'Cihaz ekranını kilitleme / kilidini açma (kilitliyken cihazda büyük "Kilitli" yazısı; klavye, fare ve dokunmatik çalışmaz)',
    'cast' => 'Kendi ekranını seçili cihazlara yansıtma (cihazda tam ekran gösterilir)',
    'taskmgr' => 'Görev yöneticisi: cihazdaki işlemleri, performansı, hizmetleri, başlangıç uygulamalarını ve oturumları canlı görme; işlem sonlandırma, öncelik, hizmet başlatma/durdurma (cihazda cihaz yönetici yetkisiyle). Yeni görev çalıştırmak için ayrıca «serbest komut çalıştırma», oturum kapatmak için «parolasız oturum açma» gerekir',
    'filemanager' => 'Cihazın tüm dosya sistemine (cihaz yönetici yetkisiyle) web üzerinden erişim — gezinme, indirme, yükleme',
    'screen.screenshot' => 'Cihazın ekran görüntüsünü alma (sağ menü Ekran ▸ Ekran görüntüsü al); görüntüler Oturumlar ▸ Zaman çizelgesi\'nde görünür',
    'screen.input' => 'Cihazın klavye, fare ve dokunmatiğini kilitleme / açma (sağ menü Ekran); klavye kilidi ekran klavyesini, fare kilidi dokunmayı da kapatır',
    'screen.relay' => 'Bir cihazın ekranını başka cihazların ekranına aktarma ve durdurma (sağ menü Ekran ▸ Ekranı başka bilgisayara aktar)',
    'devices.chat' => 'Cihazdaki kullanıcıyla sohbet (sağ menü Sohbet); geçmiş Oturumlar ▸ Sohbet geçmişi\'nde görünür',
    'devices.backup' => 'Cihazdaki hesapların ev dizinini (kişisel dosyalar dahil), parola özeti ve PIN anahtarıyla yedekleyip indirme (sağ menü "Yedekle/Geri al")',
    'devices.restore' => 'Yedek dosyasından cihazda kullanıcı hesabını, ev dizinini ve PIN anahtarını yeniden oluşturma (sağ menü "Yedekle/Geri al" ▸ Geri al) — yüklenen dosya cihaza cihaz yönetici yetkisiyle yazılır',
    'devices.removable_backup' => 'İstemciye taşınabilir disk (USB) yedekleme servisi kurma, ayarlama ve kaldırma: takılan diskin içeriği seçilen hedefe (bu cihaz, başka bir cihaz, SSH, Samba, FTP) arşivlenir (sağ menü "Yedekle/Geri al" ▸ Taşınabilir Disk)',
    // Sağlık: iki bulgu yolu (anomalies = sürekli izleme, diagnose = uzak bağlantı denetimi) hangi bulguların görüneceğini, sekme
    // yetkileri hangi sekmelerin açılacağını belirler; X.manage = o sekmede değişiklik (kullanıcı isteği 2026-12-10, göç 094).
    'anomalies' => 'Sağlık ▸ sürekli izleme bulguları: cihazlardaki sıra dışı durumlar (ör. açık ama oturum açılmamış cihaz) — hangi sekmelerde görüneceği sekme yetkileriyle',
    'anomalies.status' => 'Sağlık ▸ Durum sekmesi: her cihazın şu anki sağlığı (iki bulgu yetkisinden en az biri gerekir)',
    'anomalies.reports' => 'Sağlık ▸ Denetle sekmesi: denetim raporlarını ve tarama sonuçlarını görme',
    'anomalies.reports.manage' => 'Sağlık ▸ Denetle sekmesi: seçili cihazlarda anlık yoklama ve tam denetim başlatma (zamanlanmış görevde de)',
    'anomalies.history' => 'Sağlık ▸ Rapor sekmesi: sürekli izleme kayıtlarını seçilen dönem için görme',
    'anomalies.notify' => 'Sağlık ▸ Bildirimler sekmesi: ntfy konusunu, bildirim kurallarını ve bildirim geçmişini görme',
    'anomalies.notify.manage' => 'Sağlık ▸ Bildirimler sekmesi: ntfy konusunu ve bildirim kurallarını düzenleme, deneme gönderme, bildirim geçmişini silme — bildirim metni dış sunucuya gider',
    'anomalies.kinds' => 'Sağlık ▸ Yardım ▸ Denetim türleri: denetimlerin sıklığını, bulgu düzeyini ve kaynağını görme',
    'anomalies.kinds.manage' => 'Sağlık ▸ Yardım ▸ Denetim türleri: sıklık, bulgu düzeyi, otomatik denetim aralığı ve açık kalan cihaz denetimi ayarlarını değiştirme (bütün tesisi etkiler; varlık erişimi kısıtlı kullanıcıya kapalı)',
    'screen.web' => 'Oturumu açık cihazda varsayılan tarayıcıyla web sitesi açma ve önce ön izleme (sağ menü "Web sitesi aç"; ön izleme için sunucu genel İnternet adresini okur)',
    'devices.sound' => 'Cihazın sesini kapatma/açma, ses düzeyini ayarlama ve en yüksek ses sınırı koyma — cihazdaki kullanıcı sesi sınırın üstüne çıkaramaz (sağ menü "Yönet ▸ Ses kontrolü", hazır işlem "Ses kontrolü")',
    'diagnose' => 'Sağlık ▸ uzak bağlantı denetimi bulguları: donanım, disk sağlığı (SMART), sıcaklık ve sistem denetimi raporları (denetim başlatmak için Denetle sekmesinde Yönetir; eklentilerin bakım sekmeleri de bunu ister)',
    'devices.users' => 'Cihaza kullanıcı hesabı ekleme (hazır işlem "Kullanıcı ekle") ve hesapları silme, isteğe bağlı tüm dosyalarıyla (sağ menü "Kullanıcı/oturum ▸ Kullanıcı sil…" ve hazır işlem "Kullanıcı sil") — silme geri alınamaz; hesapları kilitleme (parola, PIN, USB, QR ile giriş kapanır, istenirse açık oturum kapatılır) ve kilidini açma (sağ menü "Kullanıcı/oturum ▸ Hesabı kilitle… / Kilitli hesaplar…")',
    'devices.passwords' => 'Cihazdaki kullanıcı hesaplarının parolasını ayarlama, tek tek ya da topluca (sağ menü "Kullanıcı/oturum ▸ Parola ayarla…" ve hazır işlem "Kullanıcı parolası ayarla") — cihazın yönetici hesapları hariç (ayrı yetkiler)',
    'devices.passwords.root' => 'Cihaz yönetici hesabının parolasını ayarlama — Ankamon cihazlara bu hesapla bağlanır; yeni parola cihaza özel kaydedilir, bağlantı onunla sürer',
    'devices.login' =>'Cihazda seçilen hesapla parolasız oturum açma (sağ menü "Oturum aç" — açık oturum kapanır)',
    'network' => 'Ağ envanteri: bağlı ağlardaki çevrim içi/dışı cihazları ve açık servislerini görüntüleme',
    'network.manage' => 'Ağ envanterinde cihaz ekleme, düzenleme, silme; ağ adı/tarama ayarı; taramayı hemen başlatma',
    'users.create' => 'Ankamon\'a yeni kullanıcı ekleme (Sistem ▸ Kullanıcılar ▸ Hesaplar ▸ Ekle): eklenen kullanıcıya yalnız kendi yetkileri ve kendi varlık erişimi kadarı verilebilir; yönetici (ankamon düzeyinde) kullanıcı eklenemez, bu yetki başkasına verilemez; yalnız kendi eklediği hesapları görür, var olan hesapları düzenleme ve silme yöneticidedir',
    'logins' => 'Ankamon oturumlarını görme (Kullanıcılar ▸ Oturumlar): kim, ne zaman, hangi IP\'den giriş/çıkış yaptı, hangi işlemleri yaptı; alt çubukta oturum açmış kullanıcıların ayrıntısı',
    'sessions.manage' => 'Kullanıcı oturum kayıtlarını silme (Kullanıcı oturumları sayfasında, süzgece göre)',
    'leagues.exclude' => 'Oturumlar ▸ Kullanımlar (Kullanım sıralaması / Teneffüsler): görev gereği sürekli açık kalan cihazları ve kullanıcıları sıralama dışı bırakma, listeyi düzenleme (herkesin sıralama görünümünü değiştirir, veri silinmez)',
    'sessions.hosts' => 'Oturumlar ▸ Kullanıcılar zaman çizelgesinde Cihazlar\'a kayıtlı olmayan bilgisayarın kayıtlarını silme (satırın sağ menüsü: oturumlar, açık/kapalı aralıkları, isteğe bağlı ham logları)',
    // Sistem menüsünün eskiden yalnız yöneticiye açık ekranları (kullanıcı isteği 2026-12-10): sekme başına Görür (X) / Yönetir
    // (X.manage). Göçte kimseye verilmez; yönetici (is_admin) hepsine yetkilidir. Kullanıcı ve yetki yönetimi, Ayarlar (cihaz
    // yönetici hesabı, uzak bağlantı güveni, sunucunun ağı) ve denetim kaydı yine yalnız yöneticidedir.
    'system.overview' => 'Sistem ▸ Genel: Ankamon sunucusunun genel durumunu görme (sürüm, çalışma süresi, disk ve veritabanı özeti)',
    'system.schedules' => 'Sistem ▸ Zamanlanmış görevler: görevleri, sonuçlarını ve sistem işlerini görme',
    'system.schedules.manage' => 'Sistem ▸ Zamanlanmış görevler: görev ekleme, düzenleme, açma/kapatma, şimdi çalıştırma, silme ve sistem işini elle çalıştırma (yalnız kendisinin başlatabildiği görev türlerinde)',
    'infra.services' => 'Sistem ▸ Altyapı ▸ Servisler: Ankamon içindeki servislerin durumunu görme',
    'infra.services.manage' => 'Sistem ▸ Altyapı ▸ Servisler: servisleri başlatma, durdurma ve yeniden başlatma',
    'infra.database' => 'Sistem ▸ Altyapı ▸ Veritabanı: tablo boyutları, sıkıştırma ve bağlantı bilgisini görme',
    'infra.config' => 'Sistem ▸ Altyapı ▸ Yapılandırma: kurulum ayarlarını görme (parolalar yalnız «tanımlı / tanımsız»)',
    'infra.software' => 'Sistem ▸ Altyapı ▸ Yazılımlar: kullanılan yazılımları ve sürümlerini görme',
    'backups' => 'Sistem ▸ Yedekler: yedekleme planını, son yedeklerin durumunu ve veri depolarını görme',
    'backups.manage' => 'Sistem ▸ Yedekler: yedekleme planını değiştirme ve hemen yedek alma',
    'system.extensions' => 'Sistem ▸ Eklentiler: yüklü eklentileri ve ayarlarını görme (parolalar gizli)',
    'system.extensions.manage' => 'Sistem ▸ Eklentiler: eklenti yükleme/silme (imaj yeniden derlenir, Ankamon yeniden başlar), açma/kapatma ve ayarlarını değiştirme',
    'system.update' => 'Sistem ▸ Güncelle: Ankamon ve eklentilerin yeni sürümü olup olmadığını görme (Genel bakış\'ta da bildirim çıkar)',
    'system.update.manage' => 'Sistem ▸ Güncelle: yeni sürümü denetleme ve Ankamon ile eklentileri uzak depodan güncelleyip canlıya alma — güncelleme sırasında Ankamon kısa süre yeniden başlar',
    'system.shutdown' => 'Sistem ▸ Kapat: kapatma önizlemesini görme (açık oturumlar, süren görevler)',
    'system.shutdown.manage' => 'Sistem ▸ Kapat: Ankamon\'u (isteğe bağlı bilgisayarı da) kontrollü kapatma ve kapatmadan vazgeçme — bütün oturumlar kapanır',
    // Sistem ▸ Ayarlar'ın bölümleri (kullanıcı isteği 2026-12-22; Core\SettingsAccess): yetkisi olmayan bölüm görünmez. Ekran izleme
    // onayı ayrı yetki istemez: cihaz ekranı görebilen herkes ("screen", "logs", "logs.manage" — Core\ScreenConsent) kendi onayını
    // Ayarlar ▸ Cihaz erişimi'nden verir. Tesis geneli
    // olduklarından varlık erişimi gruplarla sınırlı kullanıcıda geçmezler.
    'settings.organization' => 'Ayarlar ▸ Kuruluş: kuruluş bilgisini, tesis envanter kodunu ve çalışma saatlerini görme',
    'settings.organization.manage' => 'Ayarlar ▸ Kuruluş: kuruluş bilgisini, tesis envanter kodunu ve çalışma saatlerini değiştirme',
    'settings.accounts' => 'Ayarlar ▸ Cihaz erişimi ▸ Cihaz yönetici hesapları: hesap adlarını görme (parolalar hiçbir zaman gösterilmez)',
    'settings.accounts.manage' => 'Ayarlar ▸ Cihaz erişimi ▸ Cihaz yönetici hesapları: Ankamon\'un cihazlara bağlandığı hesapları ve parolalarını değiştirme (bütün cihazların yönetimini etkiler)',
    'settings.trust' => 'Ayarlar ▸ Cihaz güveni: onay bekleyen cihazları, bağlanma yöntemlerini ve cihaz yönetim kimliklerini görme',
    'settings.trust.manage' => 'Ayarlar ▸ Cihaz güveni: cihaz onaylama ve reddetme, bağlantıya izin verme ve engelleme, cihaza özel parola (parolayı görme ve Ankamon anahtarının kurtarma kopyası yalnız ankamon hesabında)',
    'settings.network' => 'Ayarlar ▸ Ağ: sunucunun bilgisayar adını ve ağ kartlarını görme',
    'settings.network.manage' => 'Ayarlar ▸ Ağ: sunucunun bilgisayar adını değiştirme, ağ kartlarını açma/kapatma, cihazlara ad tanıtma (yanlış değişiklik panele erişimi kesebilir)',
    'settings.screen_install' => 'Ayarlar ▸ Cihaz erişimi ▸ Ekran paylaşımı: ekran paylaşım programının cihazlara otomatik kurulmasını açma/kapatma',
    'settings.wol' => 'Ayarlar ▸ Cihaz erişimi ▸ Uzaktan açma (WoL): yönetilebilir cihazlarda ağdan uyandırmayı BIOS\'ta ve işletim sisteminde kendiliğinden açık tutan görevi açma/kapatma',
];

// Eklentilerin kendi yetkileri: ext/<ad>/features.php aynı biçimde dizi döndürür (çekirdek hiçbir eklentiyi adıyla
// bilmez). Çekirdek anahtarı ezilemez; etkin olmayan eklentinin yetkisi de listelenir (yönetici önceden verebilsin).
foreach (glob(\Ankamon\Core\Extensions::dir() . '/*/features.php') ?: [] as $eklentiDosyasi) {
    $ozellikKatalogu += (array) require $eklentiDosyasi;
}
return $ozellikKatalogu;
