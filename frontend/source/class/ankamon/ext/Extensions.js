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

/**
 * Eklenti noktaları. Eklentiler public depoda DEĞİL, ext/<ad>/ altında ayrı (ör. private) depolarda durur
 * (bkz. ext/README.md); bu dosya yalnız genel kancaları tanımlar, hiçbir eklentiyi adıyla bilmez.
 *
 * Derleme (Dockerfile "frontend" aşaması, frontend/ext-libs.js) ext/<ad>/frontend'i qooxdoo kütüphanesi
 * olarak ekler ve "ankamonext.*" sınıflarını pakete katar. Oturum açılınca start() her
 * "ankamonext.<ad>.Extension" sınıfının statik init(context) metodunu bir kez çağırır. Eklenti yoksa
 * hiçbir şey olmaz.
 *
 * Kancalar: on(ad, işleyici) ile kaydolunur; çekirdek handle(ad, ...) ile sorar. İşleyicilerden biri true
 * döndürürse olay "işlendi" sayılır ve çekirdek kendi varsayılan davranışını atlar. Kancalar:
 *  - "nav.search" (metin, kabuk): sol menünün «Menüde ara…» kutusuna yazılan boş olmayan metin (kullanıcı isteği 2026-12-22).
 *    İşlendi ise kutu boşaltılır, menü süzülmez (ör. god mode kelimesi).
 *  - "network.statusFilter" (metin, sayfa): Ağ ▸ Varlıklar grid'inin (grup süzmesi açıkken de) Durum süzgeç kutusuna yazılan
 *    boş olmayan metin. İşlendi ise kutu temizlenir, süzme yapılmaz.
 *  - "devices.statusFilter" (metin, sayfa): grup sayfalarındaki (Akıllı Tahtalar vb.) cihaz grid'inin Durum süzgeç kutusuna
 *    yazılan metin. İşlendi ise kutu temizlenir, süzme yapılmaz. (Eski kanca; yeni eklentiler "network.statusFilter"ı kullanır.)
 *  - "settings.extensionHidden" (eklenti adı): Sistem ▸ Eklentiler listesi. İşlendi ise (true) o eklentinin
 *    bölümü gösterilmez (yalnız arayüz; API yönetici yetkisiyle yine erişilebilir).
 *  - "statusBar.usersVisible" (): alt çubuktaki oturum açmış kullanıcılar göstergesi (👤 + ipucu).
 *    Varsayılan gizli; işlendi ise (true) görünür.
 *  - "loginPresence.rowMenu" (menü, oturum, yenile): Bağlı Ankamon kullanıcıları penceresinde satırın sağ tık menüsü (kullanıcı
 *    isteği 2026-12-25). İşleyici boş menüye maddelerini ekleyip true döndürür; üstlenen yoksa menü açılmaz. oturum:
 *    GET /login-sessions/active satırı ({user_id, username, full_name, ip, sessions, mine, active, locked, …}); yenile():
 *    listeyi hemen tazeler.
 *  - "statusBar.logsVisible" (): alt çubuktaki "Ankamon logs" şeridi (ok düğmesi, başlık, tıklayınca açılan log listesi).
 *    Varsayılan gizli ve kullanılamaz; işlendi ise (true) görünür.
 *  - "ext.privilegedFeature" (işlev anahtarı, ör. "wifi.frames"): eklentilerin ayrıcalıklı kipe bağlı işlevleri. Eklenti
 *    işlevi göstermeden/çalıştırmadan önce sorar; işlendi ise (true) gösterilir. Yanıtlayan yoksa işlev hiç görünmez.
 *  - "device.networkBoot" (soru): eklentiden eklentiye — verilen cihazların açılışı uzaktan ağa (PXE) alınabilir mi (kullanıcı isteği
 *    2026-12-29; soran Ağdan Kurulum, yanıtlayan ETAP). soru: {devices, user}; yanıtlayan supported (desteklenen cihazlar), note, revert
 *    (kullanıcıya gösterilen açıklamalar) ve run(cihazlar) alanlarını doldurur. İşlendi (true): en az bir cihaz destekleniyor.
 *  - "device.foreignReboot" (soru): kendi işletim sistemi dışında bir sistemle açık olduğu için yönetilemeyen cihazlar (cihaz kaydının
 *    foreign_system alanı — backend Core\ForeignSystem) uzaktan yeniden başlatılabilir mi (kullanıcı isteği 2026-12-30). soru: {devices,
 *    user}; yanıtlayan supported ve run(cihazlar) alanlarını doldurur, onayı kendisi alır. İşlendi (true): en az bir cihaz destekleniyor.
 * Kanca dışındaki eklenti noktaları: addMaintenanceTab (Bakım sekmesi), addPageTab (çekirdek sayfasına sekme — Sağlık),
 * addDeviceMenu (Cihazlar sağ menüsü
 * maddesi ve isteğe bağlı araç çubuğu düğmesi), addPage (sol menüde eklentinin kendi sayfası), addWifiTrustedAction
 * (Wi-Fi Monitör güvenilir listesinde işaretli kayıtlara düğme), addDiskUsageTab (Sistem ▸ Disk kullanımı'nda eklentinin
 * verisi için sekme), addSettingsTab (Sistem ▸ Eklentiler'de eklentinin bölümüne ayar formunun yanında ek sekme),
 * addReadyCommandSource (Komut çalıştır penceresinin, Komut menüsü sabitlerinin ve zamanlanmış görevlerin hazır komut listesine
 * eklentinin kendi hazır komutları), addStatusIndicator (alt çubukta eklentinin süren işini gösteren dönen simge),
 * addUserMenuItem (profil menüsü maddesi), addProfileTab (Profil penceresi sekmesi), addRecommendation (Genel bakış ▸ Öneriler satırı).
 *
 * Bir eklentinin durumu değişip kanca yanıtları farklılaşınca changed() çağrılır (CHANGED mesajı): kancayı
 * sürekli gösterilen bir öğe için soran çekirdek bileşenleri (ör. alt çubuk) yanıtı yeniden değerlendirir.
 *
 * Yalnız eklentilerin kullandığı çekirdek sınıfları: eklenti onları qx.Class.getByName ile arar (eski çekirdekte de çalışsın
 * diye); derleyici yalnız koddan başvurulan sınıfı pakete aldığından burada @use ile katılır. Yoksa sınıf derlemeye hiç girmez,
 * eklenti «çekirdekte yok» sanıp özelliği gizler (antivirüs «Dizin tara» gezgini böyle hiç görünmüyordu; 2026-12-24).
 *
 * @use(ankamon.ui.files.DirPicker)
 * @use(ankamon.ui.FacilityWorkHoursEditor)
 */
qx.Class.define("ankamon.ext.Extensions", {
  type: "static",

  statics: {
    /** Mesaj veriyolu adı: eklenti durumu değişti, kancalar yeniden sorulmalı (bkz. changed). */
    CHANGED: "ankamon.ext.changed",

    __handlers: {},
    __started: false,
    __enabled: {},          // {eklenti-adı: etkin mi} — start()'ta GET /extensions/active'ten
    __maintenanceTabs: [],  // eklentilerin Bakım sekmeleri (bkz. addMaintenanceTab)
    __pages: [],            // eklentilerin sol menü sayfaları (bkz. addPage)
    __pageTabs: {},         // eklentilerin çekirdek sayfalarına eklediği sekmeler: {sayfa id: [spec]} (bkz. addPageTab)
    __wifiTrustedActions: [], // eklentilerin Wi-Fi Monitör güvenilir listesi düğmeleri (bkz. addWifiTrustedAction)
    __assetDetailsTabs: [], // eklentilerin Cihaz ayrıntıları sekmeleri (bkz. addAssetDetailsTab)
    __assetEditActions: [], // eklentilerin Varlıklar sağ menüsündeki düzenleme maddeleri (bkz. addAssetEditAction)
    __deviceColumns: [],    // eklentilerin Cihazlar grid sütunları (bkz. addDeviceColumn)
    __assetInfoRows: [],    // eklentilerin Cihaz ayrıntıları ▸ Genel satırları (bkz. addAssetInfoRows)
    __deviceSections: [],   // eklentilerin Cihaz ayrıntıları ▸ Cihaz bilgileri bölümleri (bkz. addDeviceDetailsSection)
    __factsRows: [],        // eklentilerin Bilgi kartı satırları (bkz. addFactsRows)
    __deviceMenus: [],       // eklentilerin Cihazlar sağ menüsü maddeleri (bkz. addDeviceMenu)
    __assetBarTools: [],     // eklentilerin Varlıklar / grup sayfası araç çubuğu düğmeleri (bkz. addAssetBarTool)
    __assetViews: [],        // eklentilerin Varlıklar / grup sayfası görünümleri (bkz. addAssetView)
    __barMenuDepth: 0,       // > 0: menü araç çubuğu için kuruluyor — barOnly maddeler de girer (bkz. forBar)
    __diskUsageTabs: [],    // eklentilerin Disk kullanımı sekme tanımı üreticileri (bkz. addDiskUsageTab)
    __settingsTabs: {},     // {eklenti-adı: [{key, label, create}]} Sistem ▸ Eklentiler ek sekmeleri (bkz. addSettingsTab)
    __readyCommandSources: [], // eklentilerin hazır komut kaynakları ({name, list}) (bkz. addReadyCommandSource)
    __statusIndicators: [],  // eklentilerin alt çubuk göstergeleri (bkz. addStatusIndicator)
    __profileTabs: [],      // eklentilerin Profil penceresi sekmeleri (bkz. addProfileTab)
    __userMenuItems: [],     // eklentilerin profil menüsü maddeleri (bkz. addUserMenuItem)
    __recommendations: [],   // eklentilerin Genel bakış ▸ Öneriler satırları (bkz. addRecommendation)
    __featureGroups: [],     // eklentilerin yetki seçicisine kattığı konu grupları (bkz. addFeatureGroup)
    __featureTitles: {},     // eklenti yetkilerinin kısa adları: {yetki: ad} (bkz. addFeatureTitles)
    __context: null,        // start() bağlamı ({user, app}) — readyCommands'ın varsayılan kullanıcısı
    __initializing: null,   // init()'i o an çalışan eklentinin adı (kancanın sahibi — bkz. addWifiTrustedAction)

    /**
     * Oturum açıldığında BİR KEZ, Shell oluşturulmadan ÖNCE (bkz. ankamon.Application): önce eklentilerin
     * etkin/pasif durumu alınır, sonra her "ankamonext.<ad>.Extension" sınıfının init(context)'i çağrılır
     * (sekme/kanca kaydı için; eklenti yalnız etkinse sekme kaydetmeli). Bir eklentinin hatası ötekileri
     * ve uygulamayı durdurmaz.
     * @param context {Map} { user, app }
     */
    async start(context) {
      if (this.__started) {
        return;
      }
      this.__started = true;
      this.__context = context;
      try {
        this.__enabled = (await ankamon.io.Api.get("/extensions/active")).active || {};
      } catch (e) {
        this.__enabled = {}; // ulaşılamazsa hepsi etkin sayılır (enabled varsayılanı: evet)
      }
      Object.keys(qx.Class.$$registry)
        .filter(name => /^ankamonext\.[A-Za-z0-9_]+\.Extension$/.test(name))
        .forEach(name => {
          try {
            this.__initializing = name.split(".")[1];
            qx.Class.getByName(name).init(context);
          } catch (e) {
            qx.log.Logger.error(this, `Eklenti başlatılamadı: ${name}: ${e}`);
          } finally {
            this.__initializing = null;
          }
        });
    },

    /** @return {Boolean} eklenti etkin mi (varsayılan evet; yalnız açıkça false ise pasif). */
    enabled(name) {
      return this.__enabled[name] !== false;
    },

    /** Bir eklenti Bakım sayfasına sekme ekler: {key, label, feature, create(user)}.
     * init() içinde yalnız enabled(ad) ise çağrılmalı. Hem sayfadaki sekme çubuğu hem sol ağaç bunu okur. */
    addMaintenanceTab(spec) {
      this.__maintenanceTabs.push(spec);
    },

    /** @return {Array} kayıtlı Bakım sekmesi tanımları ({key,label,feature,create}). */
    maintenanceTabs() {
      return this.__maintenanceTabs;
    },

    /**
     * Bir eklenti çekirdeğin bir sayfasına sekme ekler: {key, label, feature, before?, help?, create(page)}.
     * Destekleyen sayfa: "anomalies" (Sağlık — page.Anomalies). create(page) bir qx.ui.tabview.Page döndürür (sayfa, sekmeyi
     * kuran kullanıcıya feature yetkisi varsa ekler; page._can/_user/_createTable sekmeye açıktır). before: hangi sekmeden
     * önce durur (sekmenin key'i ya da etiketi; yoksa Yardım'dan önce). Sol ağaçtaki yaprak ve sayfanın görünürlüğü (yalnız
     * bu sekmenin yetkisi olan kullanıcı da sayfayı görür) ui.Shell.mergeExtensionPages'ten gelir. help: sayfanın Yardım ▸
     * Kılavuz'una eklenecek HTML bölümü (yetkili kullanıcıya). Aynı sayfaya aynı key ikinci kez kaydedilmez.
     * init() içinde yalnız enabled(ad) ise çağrılmalı.
     */
    addPageTab(pageId, spec) {
      const list = this.__pageTabs[pageId] = this.__pageTabs[pageId] || [];
      if (spec && spec.key && typeof spec.create === "function" && !list.some(t => t.key === spec.key)) {
        list.push(spec);
      }
    },

    /** @return {Array} bir çekirdek sayfasına eklentilerin eklediği sekmeler (bkz. addPageTab). */
    pageTabs(pageId) {
      return this.__pageTabs[pageId] || [];
    },

    /**
     * Bir eklenti Cihazlar sağ menüsüne (grid satırı ve ekran kutucuğu — ikisi de page.Devices.__rowMenu) madde
     * ekler; araç çubuğu menüden türediği için madde çubukta da görünür (bkz. ui.devices.ActionBar). init() içinde
     * yalnız eklenti etkinse çağrılmalı.
     * @param spec {Map} {
     *   build: (device, devices, user, scope) → qx.ui.menu.Button|null — maddeyi kurar (DeviceOps.menuButton ile; null: yok).
     *     scope (isteğe bağlı, null olabilir): {all: () → menünün açıldığı sayfanın o anki bütün cihazları} — ör. cihaz grubu
     *     sayfası; madde sonradan değişen listeyi izleyebilsin (Wi-Fi Monitör "çevrim içi sensörleri otomatik dahil et").
     *     ActionBar yetkiyi sınamak için sentetik cihazla da çağırır ({id: 0, online, label: ""}).
     *   parent: isteğe bağlı çekirdek grubunun etiketi (ör. "Komut çalıştır"): madde o grubun alt menüsüne girer;
     *     araç çubuğunda da o grubun düğmesinde görünür (grup yoksa — yetki/çevrimdışı — eklentinin kendi bölümüne).
     *   after: isteğe bağlı — parent grubunda hemen ardına girilecek kardeş maddenin menü anahtarı (ör. "TiHA"; eklenti
     *     kayıt sırasından bağımsız). O madde grupta yoksa grubun sonuna. parent verilmezse kardeş ana menüde aranır (kullanıcı
     *     isteği 2026-12-26: Windows ▸); ana menüde yoksa eklentinin kendi bölümüne. Dizi de verilebilir (ör. ["Ekran", "Yönet"]):
     *     menüde bulunan ilk kardeşin ardına girer.
     *   parentOnly: true → parent grubu menüde yoksa madde hiç eklenmez (eklentinin kendi bölümüne düşmez). Aynı maddenin
     *     ikinci bir gruptaki kopyası için (ör. Yönet ▸ Windows'un Komut çalıştır altındaki aynısı): grup yokken çift görünmesin.
     *   bar: {id, label, iconSvg|icon, mirror?, primary?, items?, menuOnly?, sep?, single?, hint?} — isteğe bağlı ayrı araç
     *     çubuğu düğmesi; mirror maddenin etiketiyse düğmenin menüsü maddenin alt menüsünün aynısıdır. items: eklentinin başka
     *     addDeviceMenu kayıtlarıyla eklediği maddelerin etiketleri — onlar da bu düğmenin menüsünde durur ("Diğer"e düşmez).
     *     menuOnly: true → düğmeye basmak birincil maddeyi çalıştırmaz, alt seçenekleri açar (çekirdek GROUPS'takiyle aynı).
     *   platforms: isteğe bağlı — maddenin (ve alt maddelerinin) çalıştığı işletim sistemi aileleri: ["linux", "windows",
     *     "macos", "other"] ya da "*" (hepsi; ör. yalnız Ankamon kaydı tutan işlevler). Verilmezse katalogdaki menü anahtarına,
     *     o da yoksa yalnız Linux'a göre (bkz. ui.devices.Platforms, platforms/README.md).
     *   assetMenu: isteğe bağlı true → madde Varlıklar'ın kendi satır sağ menüsünde de (yönetilebilir varlıkta, parent adlı alt
     *     menünün altında — ör. "Wi-Fi ▸") görünür; o sayfanın araç çubuğundaki düğmesinin sağ menü karşılığı (bkz.
     *     ui.DeviceOps.assetMenuItems, page.Network __rowMenu).
     *   readOnly: isteğe bağlı true → madde cihazda iş yapmaz, yalnız gösterir: varlık grubunda «Okuma» düzeyi olan kullanıcıda da
     *     açık kalır (verilmezse kapalı ve nedeni yazılıdır; platforms "*" olanlar yalnız Ankamon kaydı tuttuğundan açık sayılır).
     *   platformsNote: isteğe bağlı — seçimde platforms'a uyan cihaz yokken kapalı maddenin ipucunda genel metin yerine
     *     nedeni anlatan cümle (ör. aracın hangi sistem için yazıldığı).
     *   barOnly: isteğe bağlı true → madde sağ menülerde (grid satırı, ekran kutucuğu, Varlıklar satırı) görünmez, yalnız araç
     *     çubuğunda (bar düğmesinde ya da parent grubunun düğmesinde) durur; çubuk menüyü forBar içinde kurar. Kullanıcı isteği
     *     2026-12-11: «varlık grid'lerinin sağ menüsünden Wi-Fi'ı kaldır, araç çubuğunda durmaya devam etsin» — sağ menü =
     *     araç çubuğu kuralının (bkz. ui.devices.ActionBar) bilinçli istisnası.
     *   noBar: isteğe bağlı true → barOnly'nin tersi: madde yalnız sağ menülerde; araç çubuğunda düğmesi olmaz, «Diğer»e de düşmez
     *     (kullanıcı isteği 2026-12-21: Termal ▸ yalnız sağ menüde). Eski çekirdek bu anahtarı tanımaz, madde «Diğer»de görünür.
     * }
     */
    addDeviceMenu(spec) {
      this.__deviceMenus.push(spec);
    },

    /**
     * Anakartın BIOS ayarlarını uzaktan değiştirebilen eklenti (kullanıcı isteği 2027-01-02): maddeleri Yönet ▸ BIOS/Setup alt menüsüne girer
     * (ui.devices.BiosSetupMenu). Birden çok eklenti kaydolabilir; menü cihazı tanıyanın maddelerini gösterir, her eklentinin ayrı menüsü olmaz.
     * Maddelerin sonucu ui.devices.BiosSetupResultWindow'da görünür (betikteki «##BIOSEKRAN {json}» satırları orada anlatılır).
     * @param spec {Map} {
     *   modelOf: (cihaz) → {name, has: [ayar, …]} | null   cihazın tanınan modeli ve yapabildiği ayarlar; tanınmıyorsa null,
     *   items: [[hazır komut kimliği, etiket, gereken ayar] | null, …]   null: ayırıcı,
     *   reason: (cihaz) → String | null   neden desteklenmediği; cihaz eklentinin baktığı işletim sisteminde değilse null,
     *   supported: () → [String]   desteklenen modellerin okunur adları,
     *   narrow: isteğe bağlı (hazır komut, cihazlar) → hazır komut   parametre seçeneklerini cihazların yapabildiğine indirir
     * }
     */
    addBiosProvider(spec) {
      ankamon.ui.devices.BiosSetupMenu.register(spec);
    },

    /**
     * Araç çubuğu (ui.devices.ActionBar) sağ menüyü bunun içinde kurar: bu sürede deviceMenuItems barOnly kayıtları da kurar.
     * Menü eşzamanlı kurulur; iç içe çağrı güvenlidir.
     * @param build {Function} () → menü
     * @return {var} build'in döndürdüğü
     */
    forBar(build) {
      this.__barMenuDepth++;
      try {
        return build();
      } finally {
        this.__barMenuDepth--;
      }
    },

    /** @return {Boolean} menü şu an araç çubuğu için kuruluyor mu (forBar içinde) — yalnız çubukta duran çekirdek maddeleri için
     * (ör. Varlık ▸ Varlık ekle…, kullanıcı isteği 2026-12-21: sağ menüden kalktı, çubukta kaldı). */
    buildingBar() {
      return this.__barMenuDepth > 0;
    },

    /** UYUMLULUK (terim geçişi 2026-11-12): eski adı — addDeviceMenu ile aynı. */
    addBoardMenu(spec) {
      this.addDeviceMenu(spec);
    },

    /** @return {Array} eklentilerin bu cihaz(lar) için kurduğu sağ menü maddeleri (hata veren eklenti atlanır); parent
     * verilen maddede userData "ankamon.menuParent" (+ "ankamon.menuAfter", "ankamon.menuParentOnly" — bkz.
     * page.Devices.__rowMenu, ui.DeviceOps.managedDeviceMenuBody).
     * @param opts {Map?} {assetMenu: true} — yalnız Varlıklar sağ menüsüne de açılan kayıtlar (bkz. addDeviceMenu assetMenu) */
    deviceMenuItems(device, devices, user, scope = null, opts = null) {
      return this.__deviceMenus.map(spec => {
        if (opts && opts.assetMenu && !spec.assetMenu) {
          return null;
        }
        if (spec.barOnly && !this.__barMenuDepth) {
          return null;   // yalnız araç çubuğunda (bkz. addDeviceMenu barOnly, forBar)
        }
        try {
          const item = spec.build(device, devices, user, scope) || null;
          if (item && (spec.readOnly || (spec.readOnly === undefined && spec.platforms === "*"))) {
            item.setUserData("ankamon.readOnlyOk", true);   // ui.DeviceOps.__lockForReadOnly dokunmaz
          }
          if (item && spec.noBar) {
            item.setUserData("ankamon.noBar", true);   // ui.devices.ActionBar.__collect atlar
          }
          if (item) {
            item.setUserData("ankamon.menuAfter", spec.after || null);
          }
          if (item && spec.parent) {
            item.setUserData("ankamon.menuParent", spec.parent);
            item.setUserData("ankamon.menuParentOnly", !!spec.parentOnly);
          }
          if (item && spec.platforms) {
            item.setUserData("ankamon.platforms", spec.platforms);
            item.setUserData("ankamon.platformsNote", spec.platformsNote || null);
          }
          return item;
        } catch (e) {
          qx.log.Logger.error(this, `Eklenti sağ menü maddesi kurulamadı: ${e}`);
          return null;
        }
      }).filter(Boolean);
    },

    /**
     * Varlıklar'ın ve varlık grubu sayfalarının (page.Network, page.Devices) araç çubuğuna seçimden bağımsız, menülü bir düğme
     * ekler (kullanıcı isteği 2026-12-21: Mimari ▾ — binalar ▸ katlar ▸ kat planı penceresi). Düğmeye basınca menu(ctx) çağrılır,
     * dönen menü düğmenin altında açılır.
     * @param spec {Map} {key, label, icon (ActionIcons adı), tip?, menu: (ctx) → qx.ui.menu.Menu | Promise<Menu|null> | null}
     *   ctx: {user, page: "network" | "group", group: varlık grubu no | null,
     *         rowMenu({deviceIds: [cihaz no…]}) → qx.ui.menu.Menu | null — o sayfanın listesindeki satır sağ menüsünün aynısı
     *         (Varlıklar'da Varlıklar'ın, grup sayfasında grubun grid'inin); verilen cihazlardan listede olanlar için kurulur,
     *         hiçbiri listede değilse null}
     * init() içinde yalnız eklenti etkin ve kullanıcı yetkiliyse çağrılmalı.
     */
    addAssetBarTool(spec) {
      this.__assetBarTools.push(spec);
    },

    /**
     * Varlıklar'ın ve varlık grubu sayfalarının görünüm bölümüne (Liste | Ekranlar | …) bir görünüm ekler (kullanıcı isteği
     * 2026-12-22: Mimari — binalar sekmelerde, katlar alttan başlayarak alt alta, salona bağlı cihazın ekran kutucuğu salonun
     * içinde). Görünüm Ekranlar'ın kutucuklarını (aynı iframe, aynı bağlantılar, aynı sağ menü) bir planın üstüne dizer; bkz.
     * page.Devices __showPlanView, docker/rootfs/screen/index.html setPlan.
     * @param spec {Map} {key, label, icon (ActionIcons adı), tip?,
     *   tabs: (ctx) → Promise<[{id, label, tip?}]> — sekmeler (ör. binalar),
     *   open: (tabId, ctx, update) → {close()} — sekmenin planını kurar; hazır oldukça (ve değiştikçe) update(plan) çağırır:
     *     plan = {floors: [{id, title, sub?, image (adres, ör. data:image/svg+xml), w, h (görüntünün birimi),
     *             rooms: [{key, label, x, y, w, h (aynı birimde), ids: [cihaz no…], …}]}], empty?: "kat yoksa yazı", note?}
     *     ya da {error: "metin"}; listelenen katlar yukarıdan aşağıya bu sırayla dizilir,
     *   roomMenu?: (room, ctx) → Promise<qx.ui.menu.Menu|null> — kutucuğu olmayan salona sağ tık (room: plan.rooms öğesi)}
     *   ctx: addAssetBarTool'daki gibi.
     * init() içinde yalnız eklenti etkin ve kullanıcı yetkiliyse çağrılmalı.
     */
    addAssetView(spec) {
      this.__assetViews.push(spec);
    },

    /** @return {Array} eklentilerin Varlıklar / grup sayfası görünümleri (bkz. addAssetView). */
    assetViews() {
      return this.__assetViews.slice();
    },

    /** @return {Array} eklentilerin Varlıklar / grup sayfası araç çubuğu düğmeleri (bkz. addAssetBarTool). */
    assetBarTools() {
      return this.__assetBarTools.slice();
    },

    /**
     * addAssetBarTool düğmesine basılınca: menüyü kurar (hata olursa bildirir), düğmenin altında açar. Önceki açılışın menüsü atılır.
     * @param spec {Map} addAssetBarTool kaydı @param button {qx.ui.core.Widget} @param ctx {Map} bkz. addAssetBarTool
     */
    async openAssetBarTool(spec, button, ctx) {
      button.setEnabled(false);
      try {
        const menu = await spec.menu(ctx);
        if (!menu || button.isDisposed()) {
          return;
        }
        const old = button.getUserData("ankamon.toolMenu");
        if (old && old !== menu && !old.isDisposed()) {
          old.destroy();
        }
        button.setUserData("ankamon.toolMenu", menu);
        menu.setOpener(button);
        menu.open();
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      } finally {
        if (!button.isDisposed()) {
          button.setEnabled(true);
        }
      }
    },

    /** @return {Array} eklentilerin Cihazlar araç çubuğu grupları (bkz. addDeviceMenu bar). */
    deviceBarGroups() {
      return this.__deviceMenus.filter(spec => spec.bar).map(spec => spec.bar);
    },

    /**
     * Bir eklenti sol menüye kendi sayfasını ekler — ui.Shell PAGES biçiminde: {id, label, icon?, feature? | features? |
     * admin?, parent?, tabs?, retap?, create(user)}. create bir ankamon.page.Base döndürmelidir (Shell activate/selectTab/
     * currentTab çağırır). parent verilmezse sayfa kökte "Sistem"den önce durur; yol gösterimi ve ağaç sekmeleri
     * kendiliğinden gelir. icon: ağaçtaki metin simgesi (ui.Shell ICON gibi tek karakter). id çekirdek sayfalarla
     * çakışmamalı (çakışan yok sayılır). init() içinde yalnız enabled(ad) ise çağrılmalı.
     * tabsInPathOnly: true → sekmeler sol menüde alt seçenek olarak görünmez, yalnız üst yol gösteriminde (Ankamon > Demirbaş >
     * Cihazlar) ve sayfanın sekme çubuğunda (ui.Shell __buildNode).
     */
    addPage(spec) {
      this.__pages.push(spec);
    },

    /**
     * Wi-Fi Monitör ▸ Güvenilir listesi penceresine düğme ekler (ui.devices.WifimonFixedDialog): {label, hint?, run(rows)}.
     * run, işaretli kayıtlarla çağrılır — [{id, kind, value, label, device_id, device_name}] (kind: bssid erişim noktası,
     * probe Wi-Fi cihazı) — ve Promise döndürebilir. İşaret yoksa düğme uyarır, run çağrılmaz.
     * Kaydı yapan eklentinin adı spec.ext'e yazılır (verilmemişse): pencere açılırken eklenti hâlâ yüklü ve etkin mi diye
     * GET /extensions/active'e sorar, değilse düğmeyi göstermez (kullanıcı isteği 2026-11-26: oturum içinde pasif yapılan
     * Demirbaş'ın "Demirbaş'a ekle" düğmesi kalıyordu).
     */
    addWifiTrustedAction(spec) {
      this.__wifiTrustedActions.push(Object.assign({ ext: this.__initializing }, spec));
    },

    /**
     * Cihaz ayrıntıları penceresine (ui.network.DeviceWindow — Varlıklar, varlık grupları, Akıllı Tahtalar) sekme ekler
     * (kullanıcı isteği 2026-11-26: Demirbaş eklentisinin demirbaş kartı ilişkisi): {key, label, create({asset, device, user,
     * win}) → qx widget | null}. asset ağ envanteri satırı (yoksa null), device cihaz kaydı (yoksa null). null dönen sekme
     * eklenmez; hata veren eklenti atlanır. init() içinde yalnız eklenti etkin ve kullanıcı yetkiliyse çağrılmalı.
     */
    addAssetDetailsTab(spec) {
      this.__assetDetailsTabs.push(spec);
    },

    /** @return {Array} eklentilerin Cihaz ayrıntıları sekmeleri (bkz. addAssetDetailsTab). */
    assetDetailsTabs() {
      return this.__assetDetailsTabs;
    },

    /**
     * Ağ ▸ Varlıklar sağ menüsünde «Varlığı düzenle»nin altına madde ekler (kullanıcı isteği 2026-12-15: Demirbaş eklentisinin
     * «Demirbaş düzenle»si): {label, icon?, hint?, multi?, run({asset, device, user, refresh}) → Promise?}. Madde sağ tıklanan TEK
     * varlık içindir: asset ağ envanteri satırı, device cihaz kaydı (yoksa null), refresh() Varlıklar'ı tazeler (ör. kayıttan
     * sonra). Çoklu seçimde etikete o varlığın adı eklenir. multi: true → madde seçili varlıkların TÜMÜ içindir (kullanıcı isteği
     * 2026-12-30, Ağdan kurulum): run'a ayrıca assets: [{asset, device}] verilir, etikete varlık sayısı eklenir.
     * init() içinde yalnız eklenti etkin ve kullanıcı yetkiliyse çağrılmalı; kaydı yapan eklentinin adı spec.ext'e yazılır ve
     * eklenti sonradan pasif yapılırsa madde görünmez (bkz. assetEditActions).
     */
    addAssetEditAction(spec) {
      this.__assetEditActions.push(Object.assign({ ext: this.__initializing }, spec));
    },

    /** @return {Array} etkin eklentilerin Varlıklar düzenleme maddeleri (bkz. addAssetEditAction). */
    assetEditActions() {
      return this.__assetEditActions.filter(a => !a.ext || this.enabled(a.ext));
    },

    /**
     * Cihazlar grid'ine (page.Devices — Akıllı Tahtalar, varlık grupları) sütun ekler (kullanıcı isteği 2026-12-07: ETAP'a özgü
     * Tahta sınıfı sütunu ETAP eklentisine taşındı): {column: {id, label, hint?, width?, hidden?, choices?, cellHint?},
     * after?: çekirdek sütun kimliği (sütun onun hemen sağına; yoksa sona), value(device) → hücre metni, boardsOnly?: true →
     * varlık grubunda yalnız grupta akıllı tahta varsa görünür}. column.id çekirdek sütunlarla çakışmamalı; kullanıcının kayıtlı
     * sütun sırası/genişliği/süzgeci bu kimlikle tutulur. Sayfa açılırken okunur: init() içinde yalnız eklenti etkinse çağrılmalı.
     */
    addDeviceColumn(spec) {
      this.__deviceColumns.push(spec);
    },

    /** @return {Array} eklentilerin Cihazlar sütunları (bkz. addDeviceColumn). */
    deviceColumns() {
      return this.__deviceColumns;
    },

    /**
     * Cihaz ayrıntıları ▸ Genel tablosuna satır ekler: {rows(asset) → [[ad, değer], …]} (asset: ağ envanteri satırı). Satırlar
     * "Cihaz kaydı" satırından önce durur; boş değer "—" yazılır. Hata veren eklenti atlanır.
     */
    addAssetInfoRows(spec) {
      this.__assetInfoRows.push(spec);
    },

    /** @return {Array} [[ad, değer], …] — eklentilerin bu varlık için Genel satırları (bkz. addAssetInfoRows). */
    assetInfoRows(asset) {
      return this.__assetInfoRows.flatMap(spec => {
        try {
          return spec.rows(asset) || [];
        } catch (e) {
          qx.log.Logger.error(this, `Eklenti Genel satırları kurulamadı: ${e}`);
          return [];
        }
      });
    },

    /**
     * Cihaz ayrıntıları ▸ Cihaz bilgileri sekmesinin altına bölüm ekler (ör. ETAP hesapları — yalnız Pardus ETAP'ta):
     * {create(device, user, plain) → qx widget | null}. plain: panoya kopyalanacak düz metin satırları dizisi (bölüm kendi
     * satırlarını ekleyebilir). null dönen bölüm eklenmez — bölüm cihaza uygun değilse (ör. başka işletim sistemi) null döner.
     */
    addDeviceDetailsSection(spec) {
      this.__deviceSections.push(spec);
    },

    /** @return {Array} eklentilerin bu cihaz için kurduğu bölümler (bkz. addDeviceDetailsSection). */
    deviceDetailsSections(device, user, plain) {
      return this.__deviceSections.map(spec => {
        try {
          return spec.create(device, user, plain) || null;
        } catch (e) {
          qx.log.Logger.error(this, `Eklenti Cihaz bilgileri bölümü kurulamadı: ${e}`);
          return null;
        }
      }).filter(Boolean);
    },

    /**
     * Bilgi kartına (ui.FactsView) satır ekler: {section: "system", rows(facts) → [[ad, değer], …]} — "system": Sistem
     * bölümünde Çekirdek sürümü satırının ardından. Boş değerli satır yazılmaz (değer düz metin; HTML kaçırılır).
     */
    addFactsRows(spec) {
      this.__factsRows.push(spec);
    },

    /** @return {Array} [[ad, değer], …] — eklentilerin bu bölüm için Bilgi kartı satırları (bkz. addFactsRows). */
    factsRows(section, facts) {
      return this.__factsRows.filter(spec => (spec.section || "system") === section).flatMap(spec => {
        try {
          return spec.rows(facts || {}) || [];
        } catch (e) {
          qx.log.Logger.error(this, `Eklenti Bilgi kartı satırları kurulamadı: ${e}`);
          return [];
        }
      });
    },

    /** @return {Array} eklentilerin güvenilir listesi düğmeleri (bkz. addWifiTrustedAction). */
    wifiTrustedActions() {
      return this.__wifiTrustedActions;
    },

    /**
     * Bir eklenti Sistem ▸ Disk kullanımı sayfasına kendi verisi için sekme ekler (Özet dilimi ve sol ağaç alt seçeneği
     * de kendiliğinden gelir). make() her çağrıda YENİ bir sekme tanımı döndürür — ui.DiskUsage.specs() biçiminde:
     * {mode, label, noun, columns, size(), load(), remove(row), download(row), lastDisk(), about?, help?(ctx), unit?} (about: ekrandaki kısa «ne işe yarar» açıklaması, verilmezse genel bir cümle görünür; ayrıntı: ui.DiskUsageTab,
     * ui.DiskUsageHelp). mode çekirdek sekmelerle çakışmamalı (ör. "ext-<ad>"). init() içinde yalnız eklenti etkin ve
     * kullanıcı yetkiliyse çağrılmalı.
     */
    addDiskUsageTab(make) {
      this.__diskUsageTabs.push(make);
    },

    /** @return {Array} eklentilerin Disk kullanımı sekme tanımları (hata veren eklenti atlanır). */
    diskUsageSpecs() {
      return this.__diskUsageTabs.map(make => {
        try {
          return make() || null;
        } catch (e) {
          qx.log.Logger.error(this, `Eklenti disk kullanımı sekmesi kurulamadı: ${e}`);
          return null;
        }
      }).filter(Boolean);
    },

    /**
     * Sistem ▸ Eklentiler'de eklentinin bölümüne ek sekme: {key, label, create()} — create bir qx widget'ı döndürür
     * (bölüm her açılışta yeniden kurulur). Ek sekmesi olan eklentinin bölümünde ilk sekme "Ayarlar" (şema formu) olur.
     * Eklenti devre dışıyken de görünmesi istenen sekme (ör. veri yönetimi) etkinlik denetimi olmadan kaydedilebilir.
     * @param name {String} eklentinin adı (ext/<ad>)
     */
    addSettingsTab(name, spec) {
      (this.__settingsTabs[name] = this.__settingsTabs[name] || []).push(spec);
    },

    /** @return {Array} eklentinin Sistem ▸ Eklentiler ek sekmeleri. */
    settingsTabs(name) {
      return this.__settingsTabs[name] || [];
    },

    /**
     * Bir eklenti hazır komut listesine kendi komutlarını ekler (kullanıcı isteği 2026-11-23): Komut çalıştır penceresinin
     * seçim kutusu, "Komut menüsüne sabitle" (ui.devices.ReadyCommandPins — sağ menü ve araç çubuğu Komut düğmesi) ve
     * Sistem ▸ Zamanlanmış görevler ▸ yeni görev penceresi bu listeyi okur. init() içinde yalnız eklenti etkin ve kullanıcı
     * yetkiliyse çağrılmalı.
     * @param source {Map|Function} {name, list(user)} ya da yalnız list işlevi. name sabitlemelerin anahtarına girer
     *   (eklenti kaldırılınca/kapatılınca o eklentinin sabitleri menüde görünmez). list(user) → Array|Promise<Array>:
     *   [{
     *     id: kaynak içinde tekil kimlik,
     *     label: görünen ad, category: seçim kutusundaki başlık — var olan kategori (ör. "Sistem", "Ağ") verilirse komut oraya girer, hint: açıklama (düz metin),
     *     platforms: isteğe bağlı OS aileleri (yoksa ["linux"]),
     *     os_match: isteğe bağlı — işletim sistemi ADI süzgeci (action.json "os_match" gibi; ör. "etap"): uyan cihaz yoksa listelenmez,
     *     run(devices, user): seçili cihazlarda çalıştırır — parametre/onay gerekiyorsa kendi penceresini açar,
     *     schedule: isteğe bağlı — zamanlanabilirse {
     *       matches(jobRequest) → Boolean: kayıtlı zamanlamanın görevi bu komut mu (düzenlemede seçili gelir),
     *       form(box, jobRequest|null) → {values() → /api/jobs gövdesi ({type, …}; cihazsız) | null (eksik; uyarıyı kendisi gösterir)}
     *     }
     *   }]
     */
    addReadyCommandSource(source) {
      this.__readyCommandSources.push(typeof source === "function" ? { name: "", list: source } : source);
    },

    /** @return {Boolean} bu adla kayıtlı hazır komut kaynağı var mı (eklenti yüklü, etkin, kullanıcı yetkili). */
    hasReadyCommandSource(name) {
      return this.__readyCommandSources.some(src => src.name === name);
    },

    /**
     * Eklentilerin hazır komutları (hata veren kaynak atlanır). Her öğeye source (kaynak adı) ve key ("ext:<kaynak>:<id>" —
     * sabitleme anahtarı) eklenir. @param user {Map?} verilmezse oturum sahibi @return {Promise<Array>}
     */
    async readyCommands(user = null) {
      const who = user || (this.__context && this.__context.user);
      const lists = await Promise.all(this.__readyCommandSources.map(async src => {
        try {
          return ((await src.list(who)) || []).map(entry => Object.assign({}, entry, {
            source: src.name, key: `ext:${src.name}:${entry.id}`
          }));
        } catch (e) {
          qx.log.Logger.error(this, `Eklenti hazır komutları alınamadı: ${src.name}: ${e}`);
          return [];
        }
      }));
      return lists.flat();
    },

    /**
     * Alt çubuğa eklentinin süren işini gösteren simge (kullanıcı isteği 2026-12-10: antivirüs taraması sürerken dönen simge,
     * tıklayınca Antivirüs sekmesi): {key, poll() → Promise<{text, hint?}|null>, open(), intervalMs?}. Alt çubuk (ui.StatusBar)
     * poll'u intervalMs'te bir çağırır (varsayılan 5000, en az 2000; tarayıcı sekmesi gizliyken çağırmaz). Sonuç null ya da
     * hata ise simge gizlenir; değilse dönen halka (ui.JobSpinner) ve text (düz metin, kısa) görünür, hint ipucudur (düz metin).
     * Tıklanınca open() çağrılır (ör. eklentinin sekmesini açar — ui.Shell.OPEN_PAGE). Aynı key ikinci kez kaydedilmez.
     * init() içinde yalnız eklenti etkin ve kullanıcı yetkiliyse çağrılmalı.
     */
    addStatusIndicator(spec) {
      if (spec && spec.key && typeof spec.poll === "function" && !this.__statusIndicators.some(s => s.key === spec.key)) {
        this.__statusIndicators.push(spec);
      }
    },

    /** @return {Array} eklentilerin alt çubuk göstergeleri (bkz. addStatusIndicator). */
    statusIndicators() {
      return this.__statusIndicators;
    },

    /**
     * Profil menüsüne (kullanıcı adı ▾ — ui.profile.UserMenu) madde ekler (kullanıcı isteği 2026-12-20): {key, label,
     * run(user), visible?(user)}. Maddeler Çıkış'ın üstünde ayrı bir bölümde, kayıt sırasıyla durur; visible verilir ve true
     * döndürmezse madde eklenmez. Aynı key ikinci kez kaydedilmez. init() içinde yalnız eklenti etkinse çağrılmalı.
     */
    addUserMenuItem(spec) {
      if (spec && spec.key && spec.label && typeof spec.run === "function" &&
          !this.__userMenuItems.some(s => s.key === spec.key)) {
        this.__userMenuItems.push(spec);
      }
    },

    /** @return {Array} kullanıcının görebildiği eklenti profil menüsü maddeleri (bkz. addUserMenuItem). */
    userMenuItems(user) {
      return this.__userMenuItems.filter(s => !s.visible || s.visible(user) === true);
    },

    /**
     * Profil penceresine (ui.profile.ProfileWindow) sekme ekler (kullanıcı isteği 2026-12-20): {key, label, create(user) →
     * widget, visible?(user)}. Sekmeler Oturum geçmişi'nden önce durur; create sekme ilk açılınca çağrılır. Aynı key ikinci kez
     * kaydedilmez. init() içinde yalnız eklenti etkinse çağrılmalı.
     */
    addProfileTab(spec) {
      if (spec && spec.key && spec.label && typeof spec.create === "function" &&
          !this.__profileTabs.some(s => s.key === spec.key)) {
        this.__profileTabs.push(spec);
      }
    },

    /** @return {Array} kullanıcının görebildiği eklenti profil sekmeleri (bkz. addProfileTab). */
    profileTabs(user) {
      return this.__profileTabs.filter(s => !s.visible || s.visible(user) === true);
    },

    /**
     * Genel bakış ▸ Öneriler'e satır ekler (kullanıcı isteği 2026-12-20): {key, load() → Promise<öneri|null>}. Öneri biçimi
     * Api\RecommendationsApi'dekiyle aynıdır: {level: "info"|"warn", group?: "alert"|"tip", title, text, hint?, action?}. group
     * verilmezse warn «Uyarılar»a, info «Öneriler»e girer (kullanıcı isteği 2026-12-26). Genel bakış her tazelendiğinde
     * sorulur; null dönen ya da hata veren atlanır. init() içinde yalnız eklenti etkin ve kullanıcı yetkiliyse çağrılmalı.
     */
    addRecommendation(spec) {
      if (spec && spec.key && typeof spec.load === "function" && !this.__recommendations.some(s => s.key === spec.key)) {
        this.__recommendations.push(spec);
      }
    },

    /** @return {Promise<Array>} eklentilerin şu an geçerli önerileri (bkz. addRecommendation). */
    async recommendations() {
      const items = await Promise.all(this.__recommendations.map(async spec => {
        try {
          const item = await spec.load();
          return item ? Object.assign({ key: spec.key }, item) : null;
        } catch (e) {
          qx.log.Logger.error(this, `Eklenti önerisi alınamadı: ${spec.key}: ${e}`);
          return null;
        }
      }));
      return items.filter(Boolean);
    },

    /** @return {Array} eklentilerin kayıtlı sayfa tanımları (bkz. addPage). */
    pages() {
      return this.__pages;
    },

    /**
     * Eklenti, kullanıcı/rol yetki seçicisine (ui.users.FeatureRolePicker) kendi konu grubunu katar. Grup yalnız
     * eklenti kuruluyken görünür — çekirdek yetki seçicisi eklenti yetki adlarını barındırmaz (özel eklentilerde yeteneğin
     * public çekirdekte ifşa olmaması için; kullanıcı isteği 2026-12-22, mic/cam). spec: { id, label, hint, keys }
     * (anahtar kataloga ekli değilse seçici onu atlar — eklentinin features.php'si belirler).
     */
    addFeatureGroup(spec) {
      if (spec && spec.id && !this.__featureGroups.some(g => g.id === spec.id)) {
        this.__featureGroups.push(spec);
      }
    },

    /** @return {Array} eklentilerin yetki seçicisine kattığı konu grupları (bkz. addFeatureGroup). */
    featureGroups() {
      return this.__featureGroups.slice();
    },

    /** Eklenti yetkilerinin kısa adlarını katar (bkz. FeatureRolePicker.titleOf): {yetki: ad}. */
    addFeatureTitles(map) {
      Object.assign(this.__featureTitles, map || {});
    },

    /** @return {Map} {yetki: kısa ad} eklenti yetki adları (bkz. addFeatureTitles). */
    featureTitles() {
      return this.__featureTitles;
    },

    /** @param name {String} kanca adı  @param handler {Function} true dönerse olay işlendi sayılır */
    on(name, handler) {
      // Eski kanca adları (terim geçişi 2026-11-12): "boards.…" → "devices.…".
      name = String(name).replace(/^boards\./, "devices.");
      (this.__handlers[name] = this.__handlers[name] || []).push(handler);
    },

    /** Eklentinin kanca yanıtları değişti: CHANGED mesajını dinleyenler ilgili kancaları yeniden sorar. */
    changed() {
      qx.event.message.Bus.dispatchByName(this.CHANGED);
    },

    /** @return {Boolean} bir işleyici olayı üstlendi mi */
    handle(name, ...args) {
      return (this.__handlers[name] || []).some(handler => {
        try {
          return handler(...args) === true;
        } catch (e) {
          qx.log.Logger.error(this, `Eklenti kancası hata verdi: ${name}: ${e}`);
          return false;
        }
      });
    }
  }
});
