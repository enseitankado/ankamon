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
 * Kullanıcı ekle / düzenle penceresinin yetki seçicisi (kullanıcı isteği 2026-11-23: "çok fazla özellik seçeneği var;
 * kullanım senaryolarına göre hazır seçim sağlayan gruplara ayır"):
 *  - Üstte HAZIR ROLLER (ROLES): okuldaki tipik görevler için yetki ön ayarları — çoklu seçimli, işaret kutulu açılır
 *    liste (kullanıcı isteği 2026-12-03; önce düğme sırasıydı). Rol işaretlenince yetkileri mevcut seçime EKLENİR (roller
 *    birleşir); işaret kaldırılınca o rolün, işaretli kalan başka bir rolde olmayan yetkileri (ve onlara bağlı alt yetkiler)
 *    kalkar. İşaretler kullanıcının seçtiği rollerdir (__checkedRoles): açılışta bütün yetkileri seçili olan EN GENİŞ roller
 *    işaretli gelir (başka bir işaretli rolün alt kümesi olan rol ayrıca işaretlenmez); elle yapılan değişiklikten sonra
 *    yetkileri artık tam seçili olmayan rolün işareti kalkar. Değişiklik durum satırında "+n / −n" olarak yazılır ve
 *    "Geri al" ile önceki seçime dönülür.
 *  - Altta KONU GRUPLARI (GROUPS): başlıklı, katlanır bölümler; başlıktaki üç durumlu kutu grubun hepsini seçer/kaldırır,
 *    sayaç (seçili/toplam) katlıyken de görünür. Pencere açılınca bütün gruplar katlıdır (kullanıcı isteği 2026-12-03 —
 *    collapseAllGroups); rol uygulamak grupları açmaz, değişim sayaçlarda görünür. Tabloda olmayan yetki (yeni çekirdek ya da eklenti yetkisi) "Diğer"e düşer.
 *  - Bağımlılıklar (feature.parent, bkz. backend/config/feature_deps.php): alt yetki seçilince üstü de seçilir, üst
 *    kaldırılınca altları da kalkar (sunucu da kaydederken üstü ekler — UsersApi). Üstü başka grupta olan alt yetkinin
 *    yanında "gerektirir: …" yazar.
 *  - Görür / Yönetir çiftleri (kullanıcı isteği 2026-12-10: ekran ve sekme başına yetki düzeyi): görme yetkisi X ile
 *    değiştirme yetkisi X.manage (ya da MANAGE_OF'taki eski anahtar) TEK satırda «Yok / Görür / Yönetir» seçimi olarak
 *    çizilir; kaydedilen veri yine düz yetki listesidir (Görür = X, Yönetir = X + X.manage). Eşleşme ad son ekinden türer:
 *    eklentilerin bu adlandırmaya uyan yetkileri de kendiliğinden tek satır olur. Çiftin iki kutusu görünmez CheckBox'tır;
 *    roller, gruplar ve bağımlılıklar onlar üzerinden olduğu gibi çalışır (__levelRow).
 *
 * GELECEK YETKİLER: backend/config/features.php'ye (ya da bir eklentinin features.php'sine) yeni yetki eklenince
 * buradaki GROUPS'ta uygun gruba ve ROLES'ta onu alması gereken rollere de eklenmeli; eklenmezse "Diğer" grubunda
 * görünür ve yalnız "all: true" rollere (BT sorumlusu, Tam yetki) girer — yıkıcı (silme vb.) bir yetkiyse BT
 * sorumlusunun "except" listesine de yazılmalı.
 */
qx.Class.define("ankamon.ui.users.FeatureRolePicker", {
  extend: qx.core.Object,

  /**
   * @param features {Array} /api/features kataloğu ([{key, label, parent}])
   * @param selected {Array} başlangıçta seçili yetki anahtarları
   */
  construct(features, selected) {
    super();
    const keys = new Set(features.map(f => f.key));
    this.__features = features;
    this.__parentOf = new Map(features.map(f => [f.key, f.parent && keys.has(f.parent) ? f.parent : null]));
    this.__labelOf = new Map(features.map(f => [f.key, f.label]));
    // Görür/Yönetir çiftleri: görme yetkisi → Yönetir yetkisi (ikisi de katalogdaysa; bkz. MANAGE_OF ve sınıf notu).
    const manageOf = this.constructor.MANAGE_OF;
    this.__pairOf = new Map();
    features.forEach(f => {
      const view = Object.prototype.hasOwnProperty.call(manageOf, f.key) ? manageOf[f.key]
        : f.key.endsWith(".manage") ? f.key.slice(0, -".manage".length) : null;
      if (view && keys.has(view) && !this.__pairOf.has(view)) {
        this.__pairOf.set(view, f.key);
      }
    });
    this.__levelRows = [];
    this.__hiddenBoxes = [];
    this.__boxes = new Map();
    this.__groups = [];
    this.__buildRoleBar();
    this.__buildGroups();
    // Eski kayıtta alt yetki açık ama üstü kapalıysa üst açılır (sunucu da kaydederken aynısını yapar).
    this.__setSelection(this.__closure(selected.filter(key => keys.has(key))));
    this.__boxes.forEach((box, key) => box.addListener("changeValue", e => this.__onBoxChange(key, e.getData())));
    this.__update();
  },

  statics: {
    /**
     * Konu grupları (sırası pencerede görünen sıradır). keys içindeki sıra grubun içindeki sıradır — üst yetki
     * alt yetkisinden önce yazılır (aynı gruptaki altlar girintili çizilir). Katalogda olmayan anahtar atlanır.
     */
    GROUPS: [
      { id: "izleme", label: "Cihaz izleme",
        hint: "Genel bakış, cihaz listesi, ekranları canlı izleme — cihaz yetkilerinin çoğu 'Cihazları görüntüleme'yi gerektirir (kendiliğinden seçilir)",
        keys: ["dashboard", "devices", "screen", "screen.screenshot"] },
      { id: "sinif", label: "Sınıf etkileşimi (ekran ve iletişim)",
        hint: "Sohbet, ekran yansıtma, web sitesi açma, ekran/klavye kilidi, ses kontrolü, ekran aktarımı, uzaktan müdahale",
        keys: ["devices.chat", "cast", "screen.web", "screen.lock", "screen.input", "devices.sound", "screen.relay", "screen.control"] },
      { id: "yonetim", label: "Cihaz yönetimi ve komut",
        hint: "Kayıt düzenleme, istemciyi Ankamon'dan çıkarma, aç/kapat, hazır işlemler, görev yöneticisi, cihaz yönetici yetkisiyle komut ve dosya erişimi",
        keys: ["devices.manage", "devices.unenroll", "power", "actions", "taskmgr", "devices.login", "shell", "filemanager"] },
      { id: "hesap", label: "Cihaz hesapları, parolalar ve yedek",
        hint: "Cihazda kullanıcı açma/silme, parola ayarlama, ev dizini yedekleme ve geri yükleme",
        keys: ["devices.users", "devices.passwords", "devices.passwords.etapadmin", "devices.passwords.root",
          "devices.backup", "devices.restore"] },
      // Sağlık (kullanıcı isteği 2026-12-10): iki bulgu yolu (hangi bulgular) + sekme başına Görür/Yönetir (hangi sekmeler).
      { id: "saglik", label: "Sağlık, bakım ve sensörler",
        hint: "Bulgu yolları (sürekli izleme, uzak bağlantı denetimi) ve Sağlık sekmeleri (Durum, Denetle, Geçmiş, Bildirimler, Denetim "
          + "türleri) ayrı ayrı; antivirüs, sensör grafikleri",
        keys: ["anomalies", "anomalies.history", "anomalies.notify", "anomalies.notify.manage", "diagnose",
          "anomalies.status", "anomalies.reports", "anomalies.reports.manage", "anomalies.kinds", "anomalies.kinds.manage",
          "antivirus", "antivirus.scan", "antivirus.quarantine", "metrics"] },
      { id: "kayit", label: "Oturumlar, kullanımlar ve loglar",
        hint: "Cihaz oturumları, sohbet geçmişi, kullanım sıralamaları ('Logları ve kayıtları görüntüleme' bunları açar) ve Loglar "
          + "sayfasının sekmeleri (Sistem logları, Komut logları)",
        keys: ["logs", "logs.system", "logs.exclude", "logs.command", "leagues.exclude", "sessions.hosts", "sessions.manage"] },
      { id: "ag", label: "Ağ ve varlıklar", hint: "Ağ envanteri (Varlıklar): ağdaki bütün cihazlar ve servisleri",
        keys: ["network", "network.manage"] },
      // Eklenti grupları (kullanıcı isteği 2026-12-10: her eklenti ekranı/sekmesi için Yok / Görür / Yönetir — görme yetkisi
      // X, yönetme X.manage; eklentinin eski geniş yetkisi alan yetkisi olarak kalır, eklentinin göçü onu alt yetkilere dağıttı).
      { id: "demirbas", label: "Demirbaş",
        hint: "Demirbaş sayfası: Cihazlar sekmesi (demirbaş kartları, kart geçmişi, tarihe döndürme) ve Raporlar sekmesi (eklenti)",
        keys: ["demirbas", "demirbas.cihazlar", "demirbas.cihazlar.manage", "demirbas.raporlar", "demirbas.yonetim"] },
      { id: "ariza", label: "Arıza ve servis",
        hint: "Arıza ve servis sayfası: Arızalar sekmesi (künyeler, işlemler, cihazın arıza geçmişi) ve Servis çağrıları sekmesi "
          + "(eklenti; demirbaş kartları Demirbaş'tan)",
        keys: ["ariza", "ariza.arizalar", "ariza.arizalar.manage", "ariza.servis", "ariza.servis.manage", "ariza.yonetim"] },
      // Mimari eklentisi (kullanıcı isteği 2026-12-07 düzenleme, 2026-12-10 görme): cihaz yetkisi gerektirmez — Varlıklar
      // ağacını göremeyen kullanıcıya da verilebilir. "mimari.edit" "mimari"nin Yönetir'idir (MANAGE_OF).
      { id: "mimari", label: "Mimari (bina planları)",
        hint: "Tesis binalarının kat planları, cihazların ve erişim noktalarının yeri (eklenti); cihaz yetkisi gerektirmez",
        keys: ["mimari", "mimari.edit"] },
      { id: "windows", label: "Windows",
        hint: "Windows cihazlarda Yönet ▸ Windows: dosya temizliği, performans, mahremiyet, program kurulumu, Windows ayarları, "
          + "onarım, uygulama kaldırma — her biri ayrı görme / çalıştırma; agresif seçenekler ayrıca (eklenti)",
        keys: ["windows.use", "windows.temizlik", "windows.temizlik.manage", "windows.performans", "windows.performans.manage",
          "windows.mahremiyet", "windows.mahremiyet.manage", "windows.kurulum", "windows.kurulum.manage", "windows.ayarlar",
          "windows.ayarlar.manage", "windows.onarim", "windows.onarim.manage", "windows.kaldirma", "windows.kaldirma.manage",
          "windows.aggressive"] },
      { id: "tiha", label: "TiHA", hint: "TiHA sihirbazı: cihazlarda adımların durumu ve ayarları, uygulama ve geri alma (eklenti)",
        keys: ["tiha", "tiha.manage"] },
      { id: "etap", label: "Ahenk ve Web filtresi",
        hint: "Pardus tahtaları: Sensörler ▸ Ahenk sekmesi, Yönet ▸ Web filtresi (eklenti); yönetici hesabı parolası "
          + "'Cihaz hesapları' grubunda",
        keys: ["etap.ahenk", "etap.ahenk.manage", "devices.webfilter", "devices.webfilter.manage"] },
      { id: "wifi", label: "Wi-Fi Monitör ve erişim noktası",
        hint: "Wi-Fi Monitör (çevredeki erişim noktaları ve Wi-Fi cihazları, güvenilir listesi, verici konumları) ve "
          + "kablosuz erişim noktası (durum, bağlanan cihaz kayıtları, kurma/kaldırma) (eklenti)",
        keys: ["wifi", "wifi.manage", "wifi.ap", "wifi.ap.manage"] },
      { id: "sistem", label: "Sistem", hint: "Ankamon oturum denetimi, Ankamon'a kullanıcı ekleme",
        keys: ["logins", "users.create"] },
      // Sistem menüsünün eskiden yalnız yöneticiye açık ekranları (kullanıcı isteği 2026-12-10). Kullanıcı/yetki yönetimi ve
      // Ayarlar (cihaz yönetici hesabı, uzak bağlantı güveni, sunucunun ağı) burada yok: yalnız yöneticide.
      { id: "sunucu", label: "Ankamon sunucusu (Sistem menüsü)",
        hint: "Genel, Güncelle, Zamanlanmış görevler, Altyapı, Yedekler, Disk kullanımı, Eklentiler, Kapat — ekran başına Görür / Yönetir",
        keys: ["system.overview", "system.update", "system.update.manage", "system.schedules", "system.schedules.manage", "infra.services", "infra.services.manage",
          "infra.database", "infra.config", "infra.software", "backups", "backups.manage", "diskusage", "logs.manage",
          "system.extensions", "system.extensions.manage", "system.shutdown", "system.shutdown.manage"] }
    ],

    /** Tabloda olmayan yetkilerin grubu. */
    OTHER_GROUP: { id: "diger", label: "Diğer", hint: "Gruplanmamış yetkiler (yeni ya da eklenti yetkileri)" },

    /**
     * Ad son ekine uymayan eski «Yönetir» anahtarları → görme yetkisi (anahtarlar kayıtlı kullanıcılarda, eklentilerde ve hazır
     * işlemlerde geçtiği için değiştirilmez). Burada OLMAYAN "X.manage" görme yetkisi X'le kendiliğinden eşleşir; buradaki
     * anahtar son ek kuralına hiç düşmez (ör. "logs.manage" Logları görüntüleme'nin değil Disk kullanımı'nın Yönetir'idir).
     */
    MANAGE_OF: { "logs.manage": "diskusage", "logs.exclude": "logs.system", "mimari.edit": "mimari" },

    /** Çift satırının düzeyleri: [model, etiket]. */
    LEVELS: [["none", "Yok"], ["view", "Görür"], ["manage", "Yönetir"]],

    /**
     * Hazır roller. keys: rolün yetkileri (üst yetkiler kendiliğinden eklenir; katalogda olmayan atlanır — eklenti
     * kurulu değilse ör. "demirbas"). all: true → katalogdaki bütün yetkiler, except hariç.
     */
    ROLES: [
      // Roller 2026-11-26'da her biri geçici bir kullanıcıyla gerçekten girilerek denetlendi (sol menü, cihaz sağ menüsü, API):
      // öğretmen "network" olmadan Akıllı Tahtalar grubunu göremiyordu (grup düğümleri Varlıklar'ın altında, /network/groups
      // "network" ister) — eklendi; ipuçları gördüklerine göre düzeltildi; salt izleme için "Nöbetçi / gözetmen" eklendi.
      { id: "nobetci", label: "Nöbetçi / gözetmen (salt izleme)",
        hint: "Yalnız bakar: genel bakış, cihaz listesi ve varlık grupları, ekranları canlı izleme. Cihazda hiçbir "
          + "işlem yapamaz (yalnız ekranı uyandırıp uyutabilir ve oturumları sorgulayabilir); sohbet, kilit, komut yok. Bina "
          + "planlarını ve Wi-Fi Monitör'ü (çevredeki telefonlar, erişim noktaları) görür, değiştiremez.",
        keys: ["dashboard", "devices", "network", "screen", "mimari", "wifi"] },
      { id: "ogretmen", label: "Ders öğretmeni",
        hint: "Sınıftaki cihazı izler ve öğrenciyle etkileşir: cihaz listesi ve varlık grupları, ekranı izleme ve "
          + "görüntüsünü alma, sohbet, kendi ekranını yansıtma, web sitesi açma, ekran ve klavye/fare/dokunmatik kilidi, sesi "
          + "kapatma/ayarlama/sınırlama; bina planlarını ve Wi-Fi Monitör'ü görme. Komut çalıştıramaz, cihazı kapatamaz, ayar "
          + "değiştiremez.",
        keys: ["dashboard", "devices", "network", "screen", "screen.screenshot", "screen.web", "screen.lock", "screen.input",
          "devices.chat", "cast", "devices.sound", "mimari", "wifi"] },
      { id: "idareci", label: "İdareci / müdür yardımcısı",
        hint: "İzleme ve raporlar: genel bakış, ekranları izleme ve görüntü alma, oturumlar / kullanımlar / loglar, sağlık ve "
          + "sensörler, Varlıklar, Ankamon oturum denetimi, demirbaş kartları (salt okunur) ve raporları, arıza kaydı açma "
          + "(servis çağrılarını görür), bina planları, Wi-Fi Monitör ve erişim noktası kayıtları (salt okunur). Cihaza müdahale "
          + "etmez (yalnız ekranı uyandırıp uyutabilir ve oturumları sorgulayabilir).",
        keys: ["dashboard", "devices", "screen", "screen.screenshot", "logs", "logs.system", "logs.command", "anomalies",
          "anomalies.status", "anomalies.reports", "anomalies.history", "anomalies.notify", "anomalies.kinds", "metrics", "network",
          "logins", "demirbas", "demirbas.cihazlar", "demirbas.raporlar", "ariza", "ariza.arizalar", "ariza.arizalar.manage",
          "ariza.servis", "mimari", "wifi", "wifi.ap"] },
      { id: "demirbas", label: "Demirbaş ve arıza sorumlusu",
        hint: "Demirbaş ve arıza takibi: cihaz ve varlık kayıtlarını düzenleme, demirbaş kartları, arıza künyeleri ve dış "
          + "servis (silme dahil), sağlık / sorun tespiti ve sensörler, bina planları (Mimari). Ekran izleme ve komut yok.",
        keys: ["dashboard", "devices", "devices.manage", "network", "network.manage", "demirbas", "demirbas.cihazlar",
          "demirbas.cihazlar.manage", "demirbas.raporlar", "demirbas.yonetim", "ariza", "ariza.arizalar", "ariza.arizalar.manage",
          "ariza.servis", "ariza.servis.manage", "ariza.yonetim", "anomalies", "diagnose", "anomalies.status", "anomalies.reports",
          "anomalies.reports.manage", "anomalies.history", "anomalies.kinds", "metrics", "mimari", "mimari.edit", "etap.ahenk"] },
      { id: "teknik", label: "Teknik servis / bakım",
        hint: "Donanım bakımı ve arıza giderme: aç/kapat, hazır işlemler, görev yöneticisi, sorun tespiti, antivirüs taraması, uzaktan ekran "
          + "müdahalesi, ses kontrolü, cihazda parolasız oturum açma, cihaz hesapları ve parolaları (yönetici hesapları hariç), ev "
          + "dizini yedek/geri al, loglar, demirbaş ve arıza kaydı, bina planları (Mimari), Wi-Fi Monitör ve kablosuz erişim noktası, "
          + "Ahenk sekmesi. Cihaz yönetici yetkisiyle serbest komut, web terminal, dosya sistemi, TiHA, Windows bakım işlemleri ve kalıcı silme yok.",
        keys: ["dashboard", "devices", "devices.manage", "power", "actions", "taskmgr", "diagnose", "antivirus", "antivirus.scan", "anomalies", "metrics",
          "anomalies.status", "anomalies.reports", "anomalies.reports.manage", "anomalies.history", "anomalies.notify", "anomalies.kinds",
          "logs", "logs.system", "logs.command", "screen", "screen.control", "screen.screenshot", "network", "devices.backup", "devices.restore",
          "devices.users", "devices.passwords", "devices.login", "devices.sound", "demirbas", "demirbas.cihazlar",
          "demirbas.cihazlar.manage", "demirbas.raporlar", "ariza", "ariza.arizalar", "ariza.arizalar.manage", "ariza.servis",
          "ariza.servis.manage", "mimari", "mimari.edit", "etap.ahenk", "etap.ahenk.manage", "wifi", "wifi.manage", "wifi.ap",
          "wifi.ap.manage"] },
      { id: "bt", label: "Bilişim öğretmeni / BT sorumlusu",
        hint: "Tesisin günlük işletmesi: cihaz ve ağ yönetiminin tamamı (cihaz yönetici yetkisiyle komut, dosya sistemi, TiHA, parolalar, web "
          + "filtresi, bildirimler, zamanlanmış görevler dahil; Sistem ekranlarını görür). Kalıcı veri silme (loglar/oturum "
          + "kayıtları/demirbaş ve arıza kayıtları), Ankamon oturum denetimi ve Ankamon sunucusunun yönetimi (servisler, "
          + "eklentiler, yedek planı, kapatma) hariç.",
        all: true, except: ["logs.manage", "sessions.manage", "sessions.hosts", "demirbas.yonetim", "ariza.yonetim", "logins", "users.create",
          "infra.services.manage", "backups.manage", "system.extensions.manage", "system.update.manage", "system.shutdown", "system.shutdown.manage"] },
      { id: "tam", label: "Tam yetki (yönetici olmadan)",
        hint: "Listedeki bütün yetkiler (kendi yetkileri kadarıyla kullanıcı ekleme dahil). Var olan hesapları düzenleme/silme ve " +
          "Ayarlar yine yalnız ankamon hesabındadır.",
        all: true }
    ]
  },

  members: {
    __features: null,
    __parentOf: null,
    __labelOf: null,
    __pairOf: null,
    __levelRows: null,
    __hiddenBoxes: null,
    __boxes: null,
    __groups: null,
    __roleBar: null,
    __roleButtons: null,
    __roleDrop: null,
    __rolePopup: null,
    __checkedRoles: null,
    __unchecking: null,
    __status: null,
    __undo: null,
    __undoButton: null,
    __list: null,
    __quiet: false,

    /** Pencerenin üstüne konacak rol düğmeleri + durum satırı. */
    getRoleBar() {
      return this.__roleBar;
    },

    /** Katlanır grupların listesi (pencere bunu kaydırılabilir alana koyar). */
    getList() {
      return this.__list;
    },

    /** Seçili yetki anahtarları (katalog sırasıyla). */
    getSelected() {
      return this.__features.map(f => f.key).filter(key => this.__boxes.get(key).getValue());
    },

    /** Bütün grupları katlar (pencere açılışında — kullanıcı isteği 2026-12-03: liste her zaman katlı gelsin). */
    collapseAllGroups() {
      this.__groups.forEach(group => this.__setOpen(group, false));
    },

    /** Rolün yetki kümesi (yalnız katalogdakiler, üstleri dahil). */
    roleKeys(role) {
      const keys = this.__features.map(f => f.key);
      const wanted = role.all ? keys.filter(key => !(role.except || []).includes(key)) : role.keys.filter(key => this.__boxes.has(key));
      return this.__closure(wanted);
    },

    __closure(keys) {
      const out = new Set();
      keys.forEach(key => {
        for (let k = key; k && !out.has(k); k = this.__parentOf.get(k)) {
          out.add(k);
        }
      });
      return out;
    },

    __buildRoleBar() {
      const Policy = ankamon.ui.ToolTipPolicy;
      this.__roleBar = new qx.ui.container.Composite(new qx.ui.layout.VBox(4));
      const head = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      head.add(new qx.ui.basic.Label("Hazır roller").set({ font: "bold" }));
      // Çoklu seçimli açılır liste (kullanıcı isteği 2026-12-03): düğme seçili rolleri yazar, basınca işaret kutulu rol
      // listesi açılır; liste dışına tıklayınca kapanır.
      this.__roleDrop = new qx.ui.form.Button("").set({ allowGrowX: true, alignX: "left", minWidth: 320 });
      this.__roleDrop.getChildControl("label").set({ allowGrowX: true });
      this.__roleDrop.setToolTip(Policy.wrapped("Hazır rolleri seçin (birden çok rol işaretlenebilir; yetkileri birleşir)."));
      this.__roleDrop.addListener("execute", () => this.__openRoles());
      head.add(this.__roleDrop, { flex: 1 });
      this.__roleBar.add(head);
      this.__roleBar.add(new qx.ui.basic.Label("İşaretlenen rolün yetkileri seçime eklenir; işaret kaldırılınca o rolün (başka işaretli "
        + "rolde olmayan) yetkileri kalkar.").set({ textColor: "text-placeholder" }));

      this.__rolePopup = new qx.ui.popup.Popup(new qx.ui.layout.VBox(4)).set({ padding: [6, 10], minWidth: 320, autoHide: true });
      this.__roleButtons = [];
      this.constructor.ROLES.forEach(role => {
        const box = new qx.ui.form.CheckBox(role.label);
        box.setToolTip(Policy.wrapped(role.hint + "\n\nİşaretlemek: rolün yetkileri mevcut seçime EKLENİR (birden çok rol "
          + "birleşir).\nİşareti kaldırmak: bu rolün, işaretli kalan başka rolde olmayan yetkileri kalkar.\nİşaretli görünüyorsa "
          + "rolün bütün yetkileri seçili demektir.", 460));
        box.addListener("changeValue", e => {
          if (!this.__quiet) {
            this.__toggleRole(role, e.getData());
          }
        });
        this.__roleButtons.push({ role, button: box });
        this.__rolePopup.add(box);
      });
      this.__rolePopup.add(new qx.ui.core.Spacer(1, 2));
      const none = new qx.ui.form.Button("Hiçbiri (bütün yetkileri kaldır)").set({ alignX: "left", allowGrowX: false, padding: [2, 8] });
      none.setToolTip(Policy.wrapped("Bütün yetki işaretlerini kaldırır (\"Geri al\" ile dönülebilir)."));
      none.addListener("execute", () => this.__applySet(new Set(), "Bütün yetkiler kaldırıldı"));
      this.__rolePopup.add(none);

      const statusRow = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      this.__status = new qx.ui.basic.Label("").set({ rich: true });
      this.__undoButton = new qx.ui.form.Button("Geri al").set({ visibility: "excluded", padding: [1, 8] });
      this.__undoButton.setToolTip(Policy.wrapped("Rol uygulanmadan / grup değiştirilmeden önceki seçime döner."));
      this.__undoButton.addListener("execute", () => {
        if (this.__undo) {
          const prev = this.__undo;
          this.__undo = null;
          this.__setSelection(prev);
          this.__undoButton.exclude();
          this.__update("Önceki seçime dönüldü.");
        }
      });
      statusRow.add(this.__status);
      statusRow.add(this.__undoButton);
      this.__roleBar.add(statusRow);
    },

    __buildGroups() {
      const statics = this.constructor;
      const known = new Set();
      const groups = statics.GROUPS.map(g => {
        const keys = g.keys.filter(key => this.__labelOf.has(key) && !known.has(key));
        keys.forEach(key => known.add(key));
        return Object.assign({}, g, { keys });
      });
      groups.push(Object.assign({}, statics.OTHER_GROUP, { keys: this.__features.map(f => f.key).filter(key => !known.has(key)) }));
      // Çiftin Yönetir anahtarı görme anahtarının grubunda, hemen ardında durur (tabloda başka yerde yazılmış olsa da).
      const managed = new Set(this.__pairOf.values());
      groups.forEach(g => {
        g.keys = g.keys.filter(key => !managed.has(key));
        this.__pairOf.forEach((manage, view) => {
          const at = g.keys.indexOf(view);
          if (at >= 0) {
            g.keys.splice(at + 1, 0, manage);
          }
        });
      });
      const groupOf = new Map();
      groups.forEach(g => g.keys.forEach(key => groupOf.set(key, g.id)));
      const childCount = new Map();
      this.__parentOf.forEach(parent => parent && childCount.set(parent, (childCount.get(parent) || 0) + 1));

      this.__list = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
      groups.filter(g => g.keys.length).forEach(g => {
        const header = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
        const toggle = new qx.ui.form.Button("▾").set({ appearance: "button", padding: [0, 6], width: 26, focusable: false });
        toggle.setToolTip(ankamon.ui.ToolTipPolicy.wrapped("Grubu aç / kapat"));
        const all = new qx.ui.form.CheckBox(g.label).set({ triState: true, font: "bold" });
        all.setToolTip(ankamon.ui.ToolTipPolicy.wrapped("Bu gruptaki bütün yetkileri seç / kaldır"
          + " (başka gruptaki gerekli üst yetkiler de seçilir)."));
        const count = new qx.ui.basic.Label("").set({ textColor: "text-placeholder", minWidth: 36 });
        const hint = new qx.ui.basic.Label(qx.bom.String.escape(g.hint)).set({ textColor: "text-placeholder", rich: true, wrap: true });
        header.add(toggle);
        header.add(all);
        header.add(count);
        header.add(hint, { flex: 1 });
        const body = new qx.ui.container.Composite(new qx.ui.layout.VBox(2)).set({ marginLeft: 32, marginBottom: 4 });
        g.keys.forEach(key => {
          if (managed.has(key)) {
            return; // görme yetkisinin satırında (__levelRow)
          }
          let depth = 0;
          for (let p = this.__parentOf.get(key); p && groupOf.get(p) === g.id; p = this.__parentOf.get(p)) {
            depth++;
          }
          const parent = this.__parentOf.get(key);
          let label = qx.bom.String.escape(this.__labelOf.get(key));
          let tip = null;
          if (parent && groupOf.get(parent) !== g.id) {
            // Üstü başka grupta: neden kendiliğinden işaretlendiği/kalktığı belli olsun. Çok yetkinin ortak üstü
            // ("Cihazları görüntüleme") her satırda tekrarlanınca liste kalabalıklaşıyordu: o yalnız ipucunda.
            const short = this.__labelOf.get(parent).split(/[:(—]/)[0].trim();
            tip = `Gerektirir: ${short} — bu yetki seçilince o da seçilir, o kaldırılınca bu da kalkar.`;
            if (childCount.get(parent) < 8) {
              label += ` <span style="opacity:.6">— gerektirir: ${qx.bom.String.escape(short)}</span>`;
            }
          }
          if (this.__pairOf.has(key)) {
            body.add(this.__levelRow(key, this.__pairOf.get(key), label, tip, depth));
            return;
          }
          const box = new qx.ui.form.CheckBox(label).set({ rich: true, marginLeft: depth * 22 });
          if (tip) {
            box.setToolTip(ankamon.ui.ToolTipPolicy.wrapped(tip));
          }
          box.setUserData("key", key);
          this.__boxes.set(key, box);
          body.add(box);
        });
        const group = { id: g.id, keys: g.keys, header, toggle, all, count, body, open: true };
        toggle.addListener("execute", () => this.__setOpen(group, !group.open));
        all.addListener("changeValue", e => {
          if (this.__quiet) {
            return;
          }
          const on = e.getData() !== false; // üç durumlu kutu kullanıcı tıklamasında null olmaz; olursa seç sayılır
          const next = new Set(this.getSelected());
          if (on) {
            this.__closure(g.keys).forEach(key => next.add(key));
          } else {
            // Grubun yetkileri ve (başka gruptaki) altları kalkar.
            const drop = new Set(g.keys);
            this.__features.forEach(f => {
              for (let p = this.__parentOf.get(f.key); p; p = this.__parentOf.get(p)) {
                if (drop.has(p)) {
                  drop.add(f.key);
                  break;
                }
              }
            });
            drop.forEach(key => next.delete(key));
          }
          this.__applySet(next, `«${g.label}» grubu ${on ? "seçildi" : "kaldırıldı"}`);
        });
        this.__list.add(header);
        this.__list.add(body);
        this.__groups.push(group);
      });
    },

    /**
     * Görür/Yönetir çiftinin satırı: «Yok / Görür / Yönetir» radyo düğmeleri + görme yetkisinin etiketi. İki yetkinin kutusu
     * görünmez CheckBox'tır (__boxes); seçim onları değiştirir, bağımlılıklar ve roller onlar üzerinden çalışır, __update
     * düğmeleri kutulardan yeniden işaretler.
     */
    __levelRow(view, manage, label, tip, depth) {
      const Policy = ankamon.ui.ToolTipPolicy;
      const viewBox = new qx.ui.form.CheckBox();
      const manageBox = new qx.ui.form.CheckBox();
      viewBox.setUserData("key", view);
      manageBox.setUserData("key", manage);
      this.__boxes.set(view, viewBox);
      this.__boxes.set(manage, manageBox);
      this.__hiddenBoxes.push(viewBox, manageBox);

      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" })).set({ marginLeft: depth * 22 });
      const radios = new qx.ui.form.RadioGroup();
      const buttons = this.constructor.LEVELS.map(([level, caption]) => {
        const button = new qx.ui.form.RadioButton(caption).set({ model: level, focusable: false });
        radios.add(button);
        row.add(button);
        return button;
      });
      const text = new qx.ui.basic.Label(label).set({ rich: true, wrap: true, allowGrowX: true, marginLeft: 6 });
      row.add(text, { flex: 1 });
      // İpucu satırın tamamında (qx ipucu yöneticisi alt öğeden üst öğeye bakar); düz metin — wrapped kaçışlar.
      row.setToolTip(Policy.wrapped(`Yok: bu ekran/sekme görünmez.\nGörür: ${this.__labelOf.get(view)}\n`
        + `Yönetir: ${this.__labelOf.get(manage)}` + (tip ? `\n\n${tip}` : ""), 520));
      radios.addListener("changeSelection", e => {
        const picked = e.getData()[0];
        if (this.__quiet || !picked) {
          return;
        }
        // Kutuların dinleyicileri bağımlılıkları uygular ve düğmeleri yeniden işaretler (__update): ara durum görünmesin diye
        // önce Yönetir kutusu (Yönetir'de üstü olan görme kutusunu da seçer), sonra görme kutusu.
        const level = picked.getModel();
        manageBox.setValue(level === "manage");
        viewBox.setValue(level !== "none");
      });
      this.__levelRows.push({ viewBox, manageBox, radios, buttons });
      return row;
    },

    __setOpen(group, open) {
      group.open = open;
      group.toggle.setLabel(open ? "▾" : "▸");
      group.body.setVisibility(open ? "visible" : "excluded");
    },

    /** Kullanıcı tek kutuyu değiştirdi: alt seçilince üst seçilir, üst kalkınca altlar kalkar. */
    __onBoxChange(key, on) {
      if (this.__quiet) {
        return;
      }
      this.__quiet = true;
      try {
        if (on) {
          for (let p = this.__parentOf.get(key); p; p = this.__parentOf.get(p)) {
            this.__boxes.get(p).setValue(true);
          }
        } else {
          this.__features.forEach(f => {
            for (let p = this.__parentOf.get(f.key); p; p = this.__parentOf.get(p)) {
              if (p === key) {
                this.__boxes.get(f.key).setValue(false);
                break;
              }
            }
          });
        }
      } finally {
        this.__quiet = false;
      }
      this.__update();
    },

    __openRoles() {
      this.__rolePopup.setMinWidth(Math.max(320, (this.__roleDrop.getBounds() || {}).width || 0));
      this.__rolePopup.placeToWidget(this.__roleDrop, false);
      this.__rolePopup.show();
    },

    /**
     * Açılır listede rol işaretlendi/işareti kaldırıldı. Ekleme: rolün yetkileri (üstleriyle) seçime eklenir. Kaldırma: rolün,
     * işaretli kalan başka bir rolde olmayan yetkileri ve onlara bağlı alt yetkiler kalkar.
     */
    __toggleRole(role, on) {
      const next = new Set(this.getSelected());
      if (on) {
        this.__checkedRoles.add(role);
        this.roleKeys(role).forEach(key => next.add(key));
      } else {
        this.__checkedRoles.delete(role);
        const keep = new Set();
        this.__checkedRoles.forEach(other => this.roleKeys(other).forEach(key => keep.add(key)));
        const drop = new Set([...this.roleKeys(role)].filter(key => !keep.has(key)));
        this.__features.forEach(f => {
          for (let p = this.__parentOf.get(f.key); p; p = this.__parentOf.get(p)) {
            if (drop.has(p)) {
              drop.add(f.key);
              break;
            }
          }
        });
        drop.forEach(key => next.delete(key));
      }
      // İşareti kaldırılan rol, yetkileri başka işaretli rollerce tam kapsansa da yeniden işaretlenmez (bkz. __update).
      this.__unchecking = on ? null : role;
      try {
        this.__applySet(next, `«${role.label}» ${on ? "seçime eklendi" : "kaldırıldı"}`);
      } finally {
        this.__unchecking = null;
      }
    },

    /** Seçimi topluca değiştirir; farkı ve "Geri al"ı gösterir (gruplar katlı kalır — sayaçları değişimi gösterir). */
    __applySet(next, what) {
      const before = new Set(this.getSelected());
      const added = [...next].filter(key => !before.has(key));
      const removed = [...before].filter(key => !next.has(key));
      if (added.length || removed.length) {
        this.__undo = before;
        this.__undoButton.show();
      }
      this.__setSelection(next);
      const diff = added.length || removed.length
        ? `<b>+${added.length}</b> eklendi, <b>−${removed.length}</b> kaldırıldı` : "seçim zaten böyleydi";
      this.__update(`${qx.bom.String.escape(what)}: ${diff}.`);
    },

    __setSelection(keys) {
      this.__quiet = true;
      try {
        this.__boxes.forEach((box, key) => box.setValue(keys.has(key)));
      } finally {
        this.__quiet = false;
      }
    },

    /** Grup sayaçları, grup kutuları, rol düğmeleri ve durum satırı. */
    __update(message) {
      const selected = new Set(this.getSelected());
      this.__quiet = true;
      try {
        this.__groups.forEach(group => {
          const n = group.keys.filter(key => selected.has(key)).length;
          group.count.setValue(`${n}/${group.keys.length}`);
          group.all.setValue(n === 0 ? false : n === group.keys.length ? true : null);
        });
        // Çift satırları kutulardan (Yönetir seçiliyse Yönetir, yalnız görme seçiliyse Görür, yoksa Yok).
        this.__levelRows.forEach(row => {
          const at = row.manageBox.getValue() ? 2 : row.viewBox.getValue() ? 1 : 0;
          row.radios.setSelection([row.buttons[at]]);
        });
        const exact = [];
        const contained = new Set();
        this.__roleButtons.forEach(({ role }) => {
          const keys = this.roleKeys(role);
          if (keys.size > 0 && [...keys].every(key => selected.has(key))) {
            contained.add(role);
            if (keys.size === selected.size) {
              exact.push(role.label);
            }
          }
        });
        // İşaretli roller: kullanıcının seçtikleri (yetkileri hâlâ tam seçili olanlar) + tam seçili olup başka bir tam seçili
        // rolün alt kümesi OLMAYAN roller (açılış ve elle yapılan değişiklikler — bkz. sınıf notu).
        const subsetOf = (a, b) => a !== b && [...this.roleKeys(a)].every(key => this.roleKeys(b).has(key));
        const widest = [...contained].filter(role => role !== this.__unchecking && ![...contained].some(other => subsetOf(role, other)));
        this.__checkedRoles = new Set([...(this.__checkedRoles || [])].filter(role => contained.has(role)).concat(widest));
        const checked = [];
        this.__roleButtons.forEach(({ role, button }) => {
          button.setValue(this.__checkedRoles.has(role));
          if (this.__checkedRoles.has(role)) {
            checked.push(role.label);
          }
        });
        // Açılır liste düğmesi: işaretli roller (çoksa ilk ikisi + sayı).
        const shown = checked.length > 2 ? `${checked.slice(0, 2).join(", ")} +${checked.length - 2}` : checked.join(", ");
        this.__roleDrop.setLabel(`${shown || "Rol seçin…"} ▾`);
        const summary = exact.length ? `Seçim: <b>${qx.bom.String.escape(exact[0])}</b> rolüyle aynı`
          : `Seçim: özel (${selected.size} yetki)`;
        this.__status.setValue(message ? `${message} ${summary}.` : summary + ".");
      } finally {
        this.__quiet = false;
      }
    }
  },

  destruct() {
    if (this.__rolePopup) {
      this.__rolePopup.destroy(); // köke eklenen açılır liste pencereyle birlikte gitmez
    }
    this.__rolePopup = null;
    // Çift satırlarının görünmez kutuları hiçbir kapsayıcıda değil: pencereyle birlikte gitmez.
    (this.__hiddenBoxes || []).forEach(box => box.dispose());
    this.__hiddenBoxes = null;
  }
});
