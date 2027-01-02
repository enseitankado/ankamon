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
 * Ağ envanteri (sol menü "Ağ"): sunucunun bağlı olduğu BÜTÜN ağların cihazları tek listede — o an çevrim dışı
 * olanlar dahil (kullanıcı isteği 2026-11-09: ağ başına alt menü yok; cihazın ağı "Ağ", "IP/Maske" ve "Ağ arabirimi"
 * sütunlarında, ağ işlemleri — yeniden adlandır, taramayı durdur/başlat, bağlı olmayan ağı sil — "Ağlar" düğmesinde; tarama
 * ağ başına değil, "Şimdi tara" ile bütün ağlarda ve ardından servis taramasıyla — kullanıcı isteği 2026-11-24). Cihazların kimliği MAC adresidir. Cihazlar grid'iyle aynı kalıp (satır başı onay
 * kutuları, sütun süzgeçleri, sütun genişliği/görünürlüğü kullanıcıya göre saklanır, sağ menü).
 *
 * Her cihaz satırının altında açık portları/servisleri alt satırlar olarak durur (varsayılan kapalı;
 * baştaki ▸ ile açılır). Sıralama cihaz satırları üzerinden yapılır, alt satırlar kendi cihazının
 * altında kalır (bkz. ui.table.GroupModel).
 *
 * Canlı güncelleme: STATE_MS'de bir /network/state okunur (tarayıcının durumu + liste sürümü);
 * sürüm değiştiyse — tarayıcı yeni cihaz/durum değişikliği yazdıysa — liste hemen yeniden çekilir.
 * Ayrıca "Son görülme" gibi süreler bayatlamasın diye LIST_MS'de bir koşulsuz tazelenir.
 * Tarayıcı: worker/ankamon/netscan (yüke göre kendi sıklığını ayarlar), API: backend NetworkApi.
 *
 * Varlık grupları (kullanıcı isteği 2026-11-10; sol menü Varlıklar ▸ Tüm Varlıklar / <grup>): "Grup oluştur" işaretli
 * varlıklardan adlı grup kurar. Grup görünümü AYRI bir grid değildir: bu sayfa setGroup(id) ile o grubun üyelerine
 * süzülür — sütunlar, süzgeçler, sağ menü ve canlı güncelleme Tüm Varlıklar'ınkiyle aynıdır, grubun kendi taraması
 * yoktur. Varlık silinince bütün gruplarından düşer (onay penceresi grupları sayar; sunucuda FK CASCADE). API:
 * backend NetDeviceGroupsApi.
 */
qx.Class.define("ankamon.page.Network", {
  extend: ankamon.page.Base,

  construct(user) {
    super(user, "Ağ");
    this._compact = true;
    this.__expanded = new Set();
    this.__networkId = 0;
    this.__groupId = 0;
    const Ops = ankamon.ui.network.Ops;
    this.__groups = [];
    this.__groupTipShown = false;

    // Sayfanın işleri ayrı bir düğme satırında değil: cihaz araç çubuğunun (ui.devices.ActionBar) SOLUNDA, aynı satırda
    // ve aynı görünümde ikinci bir panel (kullanıcı isteği 2026-11-24 — dikey alan kazanıldı). Üstte Ekle/Düzenle/Sil/
    // Servisleri tara yok: Düzenle/Sil/Servisleri tara sağ menüde (Varlık ekle… boş alanın sağ menüsünde), tarama alt çubuktaki Ağ taraması panelinde.
    // "Tümünü işaretle"/"İşaretleri kaldır" yok (kullanıcı isteği 2026-11-10/11): başlıktaki onay kutusu işaretler.
    const bar = this.__assetBar = new ankamon.ui.network.AssetToolbar();
    // Yenile yok (kullanıcı isteği 2026-11-26): liste kendiliğinden güncellenir — sayfa görünürken STATE_MS'de bir liste
    // sürümü yoklanır (tarama/servis taraması yeni bilgi yazınca hemen), ayrıca LIST_MS'de bir koşulsuz (bkz. __pollState).
    // Yetki: kendi istemcilerini ekleyebilen kullanıcı da görür (kullanıcı isteği 2026-12-20 — EnrollDialog.allowed).
    if (ankamon.ui.devices.EnrollDialog.allowed(this._user)) {
      // Ekle (kullanıcı isteği 2026-11-30): Genel bakış'taki "Ankamon istemcisi ekle" penceresini açar — ağda görünen
      // ama Ankamon'un yönetemediği bir cihazda çalıştırılacak tek komutu üretir (bkz. ui.devices.EnrollDialog).
      // İşaretli satır varsa pencere «Seçili cihazlar» sekmesiyle açılır ve onları sırayla istemci yapar; yoksa «Yükleme betiği»
      // sekmesiyle (kullanıcı isteği 2026-12-24). Ekranlar görünümünde seçili ekranların varlıkları (__groupSource).
      bar.addTool({ label: "Ekle", icon: "plus",
        tip: "İşaretli cihazları Ankamon istemcisi yapar; işaretli satır yoksa bir bilgisayarda çalıştırılacak yükleme komutunu " +
          "üretir («Ankamon istemcisi ekle» penceresi)",
        handler: () => ankamon.ui.devices.EnrollDialog.open(this.__groupId,
          this.__groupSource().map(d => ankamon.ui.devices.EnrollDialog.assetTarget(d)), this._user) });
      // «Şimdi tara» düğmesi yok (kullanıcı isteği 2026-12-13): alt çubuktaki «Ağ taraması» panelinde («Taranıyor…», «Tarama az önce»)
      // tıklamak bütün ağlarda taramayı anında başlatır (bkz. ui.StatusBar __onPanelActivate).
    }
    // İstemcileri onayla (kullanıcı isteği 2026-12-01): katılım komutunu çalıştırıp "Onay bekliyor" durumunda kalan
    // istemcileri güvenilir istemci (SSH güveni) yapar — yöneticinin Sistem ▸ Ayarlar ▸ Cihaz güveni sekmesine gitmesine
    // gerek kalmadan. Onay yöneticiye özel (SshTrustPanel gibi), düğme de yalnız yöneticide. Sayı rozeti __updateActionState'te.
    if (this._user && this._user.is_admin) {
      this.__approveButton = bar.addTool({ label: "İstemcileri onayla", icon: "checkbox",
        tip: "Onay bekleyen istemcileri (katılım komutunu çalıştıranlar ve ağ taramasında yönetim servisi açık bulunan " +
          "bilgisayarlar) listeler: Ankamon'un uzaktan güvenle yönetebileceği cihazlar olarak onaylar ya da reddedersiniz. İşaretli " +
          "satır varsa yalnız onlar, yoksa onay bekleyenlerin tümü gelir. Reddedilmiş bir bilgisayara onay vermek için satırını " +
          "işaretleyin.",
        handler: () => this.__approveClients() });
      this.__approveButton.exclude();  // onay bekleyen istemci yokken gizli (bkz. __updateActionState).
    }
    // Servisler iki durumlu (kullanıcı isteği 2026-11-26): basılıyken bütün cihazların port/servis/paylaşım alt satırları
    // açık (sonradan servisi bulunan cihazlarınki de), normalde kapalı; durum kullanıcı tercihi (ui_prefs network.services).
    this.__servicesOn = ((user && user.ui_prefs) || {})["network.services"] === true;
    this.__servicesButton = bar.addTool({ label: "Servisler", icon: "listTree", toggle: true, value: this.__servicesOn,
      tip: "Basılıyken bütün cihazların port/servis ve paylaşım alt satırları açık gösterilir; tekrar basınca kapanır. " +
        "Tek bir cihazınkini satır başındaki ▸ ile açıp kapatabilirsiniz.",
      handler: (button, on) => this.__setServices(on) });
    if (this._can("network.manage")) {
      // Grup oluştur ▾ (kullanıcı isteği 2026-12-13): yeni grup kurma + işaretlileri var olan bir gruba ekleme + gruptan çıkarma
      // (sağ menüdeki Gruba ekle / Gruptan çıkar ile aynı alt menüler).
      this.__groupButton = bar.addTool({ label: "Grup oluştur", icon: "categoryPlus", menu: true,
        tip: "İşaretli varlıklardan adlı bir grup kurar (grup sol menüde Ağ altında görünür); işaretlileri var olan bir gruba " +
          "ekler ya da gruptan çıkarır",
        handler: button => this.__openGroupCreateMenu(button) });
      // Grup görünümünde: gruptan çıkarma, yeniden adlandırma, grubu silme (varlıklar Tüm Varlıklar'da kalır).
      this.__groupMenuButton = bar.addTool({ label: "Grup", icon: "list", menu: true,
        tip: "Bu grubun işlemleri: işaretlileri gruptan çıkar, yeniden adlandır, grubu sil",
        handler: button => this.__openGroupMenu(button) });
      this.__groupMenuButton.exclude();
      // Ağ işlemleri (eskiden sol menüdeki ağ düğümlerinin sağ menüsü): ağ başına alt menü — tarama yok, o alt çubuktaki Ağ taraması panelinde.
      bar.addTool({ label: "Ağlar", icon: "network", menu: true,
        tip: "Ağ başına işlemler: yeniden adlandır, taramayı durdur/başlat, bağlı olmayan ağı sil; ayrıca Hız testi",
        handler: button => this.__openNetworksMenu(button) });
    }
    // Eklentilerin düğmeleri (Extensions.addAssetBarTool — kullanıcı isteği 2026-12-21: Mimari ▾ binalar ▸ katlar ▸ kat planı;
    // plandaki salonun sağ menüsü bu listenin satır sağ menüsüdür — bkz. __assetToolContext).
    ankamon.ext.Extensions.assetBarTools().forEach(spec => {
      bar.addTool({ label: spec.label, icon: spec.icon, tip: spec.tip, menu: true,
        handler: button => ankamon.ext.Extensions.openAssetBarTool(spec, button, this.__assetToolContext()) });
    });

    // Tarayıcı durumu (varlık/servis/paylaşım taraması) grid'in başında değil, alt çubukta "Ağ taraması" mini
    // panelinde (kullanıcı isteği 2026-11-10 — bütün ekranlardan görünür; bkz. ui.statusbar.ScanPanel).

    // live: değeri her taramada değişen sütun; liste ona göre sıralansa da Ekranlar kutucukları yer değiştirmez (kullanıcı
    // isteği 2026-12-23; bkz. __shownScope, page.Devices).
    this.__columns = [
      { id: "exp", label: "", menuLabel: "▸ Servis satırlarını açan ok", width: 30 },
      { id: "status", label: "Durum", width: 90 },
      // Yönetilebilir (kullanıcı isteği 2026-11-24): Akıllı Tahtalar/grup grid'iyle AYNI ölçü ve metin — tek kaynak
      // page.Devices.manageableText (cihaz kaydı + SSH ile root girişi biliniyor; açık cihazda anlık durum, kapalı cihazda son bilinen).
      // Cihaz kaydı olmayan varlık (yazıcı, kamera…) Hayır. Cihaz kayıtları okunamıyorsa (yetki yok) boş.
      { id: "manageable", label: "Yönetilebilir", width: 105, choices: true, hint: ankamon.page.Devices.MANAGEABLE_HINT },
      // İstemci sürümü (kullanıcı isteği 2026-12-27; 2026-12-22'den beri sonda ve gizli «Kurulum sürümü» idi): cihazı Ankamon
      // istemcisi yapan kurulum betiğinin sürümü — grup grid'iyle aynı (tek kaynak page.Devices.enrollVersionText). Kimliği yeni:
      // eski kimlik (enroll_version) kullanıcıların gizli sütun listesinde duruyor.
      { id: "client_version", label: "İstemci sürümü", width: 115, choices: true, hint: ankamon.page.Devices.CLIENT_VERSION_HINT },
      // Ses (kullanıcı isteği 2026-11-26): Akıllı Tahtalar'daki Ses sütunuyla aynı kısa değer ("%65", "Sessiz", " ≤50") —
      // tek kaynak ui.devices.SoundControl.text/tip; yalnız cihaz kaydı olan satırlarda, diğerlerinde boş.
      { id: "sound", label: "Ses", hint: "Yönetilebilir cihazın son okunan sesi: %65 = düzey, Sessiz = ses kapalı, ≤50 = ses sınırı (ayrıntı ve okunma anı hücre ipucunda)",
        width: 90, choices: true },
      { id: "name", label: "Takma ad / Ad", width: 200 },
      // IP/maske (ör. 10.255.187.23/24) ve sunucunun o ağa bağlı olduğu arabirim — kullanıcı isteği 2026-11-09.
      { id: "ip_mask", label: "IP/Maske", width: 140 },
      { id: "mac", label: "MAC", width: 140 },
      // "Marka (MAC)" (kullanıcı isteği 2026-12-07; önce "Marka (üretici)"): ağ kartının MAC adresinden bulunan üretici — cihazın
      // kendi markası olmayabilir. Cihazın markası/modeli ayrı, başta gizli "Marka / model" sütununda (brand_model).
      { id: "vendor", label: "Marka (MAC)", width: 180 },
      { id: "type", label: "Varlık türü", width: 140 },
      { id: "model", label: "Model", width: 180 },
      { id: "hostname", label: "Bilgisayar adı", width: 150 },
      { id: "os", label: "İşletim sistemi", width: 160 },
      { id: "ports", label: "Açık port", width: 80 },
      { id: "iface", label: "Ağ arabirimi", hint: "Sunucunun bu cihazı gördüğü ağ arabirimi", width: 110 },
      { id: "first", label: "İlk görülme", width: 110 },
      ankamon.ui.network.AddedTime.column(),   // Eklenme zamanı (kullanıcı isteği 2026-12-30)
      { id: "seen", live: true, label: "Son görülme", width: 110 },
      // Cihaz log gönderiyorsa son gönderme anı (son 24 saatte "x saat y dakika önce", daha eskiyse tarih) — kullanıcı isteği 2026-11-09.
      { id: "lastlog", live: true, label: "Son log", hint: "Cihazın Ankamon'a son log gönderdiği an (son 24 saatte ne kadar önce, daha eskiyse tarih ve saat)", width: 140 },
      // Keşif: satırın listeye nasıl girdiği — ağ taraması, log gönderimi ya da elle ekleme (kullanıcı isteği 2026-11-09).
      { id: "discovery", label: "Keşif", hint: "Cihazı bulan bütün kaynaklar (ilk sıradaki listeye ilk giriş yolu): Ankamon sunucusu, ağ taraması, log gönderimi, elle ekleme", width: 160 },
      { id: "notes", label: "Not", width: 150 },
      // "Faz" sütunu yok (kullanıcı isteği 2026-11-13): FATİH fazı yalnız MEB akıllı tahtalarına özgü, genel varlık
      // listesinde anlamsız — Akıllı Tahtalar'da "Tahta sınıfı" olarak durur (bkz. page.Devices, util.Format.etap).
      // Ağ etkinliği: IP ID örneklemesinden yaklaşık pkt/sn (yalnız Windows; bkz. worker netscan/activity.py,
      // bellek network-usage-study). Boş = ölçülmedi/güvenilmez (Linux/kamera/yanıt yok). Sona eklendi:
      // servis/paylaşım alt satırları sabit (düşük) sütun sırası kullanır, boş kalır.
      { id: "activity", live: true, label: "Ağ etkinliği", hint: "Göreli ağ yoğunluğu 0–100 (anlık en yüksek görülen akış = 100; pasif gözlem). Ham değer: 'Ağ akışı' sütunu.", width: 120 },
      { id: "activity_detail", live: true, label: "Ağ akışı", hint: "Görülen akış ayrıntısı: kbit/sn + baskın protokol; görünür akış yoksa Windows IP-ID gönderim hızı (sakin/boş).", width: 170 },
      // Sensörler: bağlı cihaz kaydına son 24 saatte sensör verisi geldi mi — Var/Yok (kullanıcı isteği 2026-11-12;
      // backend Core\DeviceSensors::lastSeenAll). Sona eklendi: servis/paylaşım alt satırları sabit sütun sırası kullanır.
      { id: "sensors", label: "Sensörler", hint: "Sensör verisi geliyor mu (son 24 saat)", width: 90, choices: true },
      // Fiziksel konum (kullanıcı isteği 2026-11-13): Tesis Envanteri kodu il.ilçe.tesis.bina.kat.salon ya da serbest metin
      // (bkz. ui.network.PhysicalLocation, göç 054). Sona eklendi: servis/paylaşım alt satırları sabit sütun sırası kullanır.
      { id: "location", label: ankamon.ui.network.PhysicalLocation.LABEL, hint: ankamon.ui.network.PhysicalLocation.HINT, width: 150, choices: true },
      // Gruplar (kullanıcı isteği 2026-11-26): varlığın üye olduğu varlık grupları, virgülle. Sona eklendi (alt satırlar sabit sıra).
      { id: "groups", label: "Gruplar", hint: "Varlığın üye olduğu varlık grupları", width: 180 },
      // Ağ (kullanıcı isteği 2026-11-27): IP'nin düştüğü ağ — Ağlar ▸ Yeniden adlandır ile verilen ad, yoksa sunucunun
      // o ağa bağlı arabirimi (backend NetworkApi network_name). Sona eklendi (alt satırlar sabit sıra).
      { id: "net", label: "Ağ", hint: "Varlığın IP adresinin düştüğü ağ: Ağlar düğmesinden verilen ad, ad verilmemişse sunucunun o ağa bağlı arabirimi", width: 120, choices: true },
      // Marka / model (kullanıcı isteği 2026-12-07): Cihaz ayrıntıları penceresindeki "Marka / model" bilgisi — elle yazılan, yoksa
      // otomatik bulunan değer, o da yoksa bağlı cihaz kaydının donanım bilgisi (Cihaz ▸ Model). Başta gizli (sütun menüsünden
      // açılır). Sona eklendi (alt satırlar sabit sıra).
      { id: "brand_model", label: "Marka / model", hint: "Cihazın kendi markası ve modeli (Cihaz ayrıntıları ▸ Marka / model): elle yazılan, yoksa otomatik bulunan, o da yoksa cihazın donanım bilgisi", width: 180, hidden: true },
      // Başarım skoru (kullanıcı isteği 2026-12-13): hazır komut «Başarım skorunu ölç» (7-Zip benchmark, MIPS); başta gizli.
      // Sona eklendi (alt satırlar sabit sıra).
      { id: "perf_score", label: "Başarım", hint: ankamon.ui.network.PerfScore.COLUMN_HINT, width: 100, hidden: true }
      // Donanım sütunları (kullanıcı isteği 2026-12-15): Marka, Donanım modeli, Seri no, Disk, İşlemci, RAM, Donanım alındı ve
      // donanımın ayrıntıları — hepsi başta gizli; cihazdan uzaktan yönetim bağlantısıyla toplanan bilgi (bkz. ui.network.HardwareColumns).
      // Sona eklendi (alt satırlar sabit sıra); hücre değerleri __load'da aynı sırayla eklenir.
      // Ayrı "Takma ad" (MAC kaydı) sütunu yok (kullanıcı isteği, 2026-10-19: "Takma ad / Ad" ile yineleniyordu);
      // MAC ↔ takma ad kaydı "Takma ad / Ad"ın kendisini besler — bkz. ui.network.Ops.deviceName (known_alias).
    ].concat(ankamon.ui.network.HardwareColumns.columns()).concat([
      // Erişim (kullanıcı isteği 2026-12-25): Durum ve Yönetilebilir'den ayrı, kendiliğinden belirlenir (göç 135). En sona eklendi.
      { id: "access", label: "Erişim", width: 120, choices: true,
        hint: "Ankamon varlığa IP ile ulaşabiliyor mu: «Yalnız görünür» varlık ağda ARP ile görülür ama IP ile ulaşılamaz" },
      // Başlatma (kullanıcı isteği 2026-12-30): BIOS'ta ayarlı açılış sırası, yalnız cihazdan teyit edilmiş değer. En sona eklendi.
      ankamon.ui.network.BootSettings.column()
    ]);
    this.__model = new ankamon.ui.table.GroupModel(() => this.__apply());
    this.__table = this._createTable(this.__columns, { checkable: true, storageKey: "network.columns", model: this.__model, persistSort: true });
    // Yalnız cihaz satırları işaretlenir (başlıktaki onay kutusu ve Tümünü işaretle alt satırları saymaz).
    this.__table.setUserData("checkableRow", id => typeof id === "number");
    // Servis/paylaşım (alt) satırları yalnız farklı yazı rengiyle, zeminleri öteki satırlar gibi (kullanıcı isteği
    // 2026-11-30; bkz. ui.table.GroupRowRenderer). ▸ sütunu: satırın açılabildiğini gösteren ok daha büyük.
    // Açılan grup tek blok: aralarında yatay çizgi yok, alt satırlar üst satırın zemininde; onay kutusu da yok (checkableRow
    // → ui.table.CheckRenderer) — kullanıcı isteği 2026-12-04.
    this.__table.setDataRowRenderer(new ankamon.ui.table.GroupRowRenderer(row => /^[hs]:/.test(String(row[0])), true, true));
    this.__table.getTableColumnModel().setDataCellRenderer(2, new ankamon.ui.table.ExpandArrowRenderer());
    // "Durum" sütununun yazısı renksiz; çevrim içi ve «Yönetilebilir: Evet» cihazda yalnız baştaki yuvarlak yeşil (kullanıcı isteği
    // 2026-12-29; bkz. ui.table.StatusRenderer). Sütun indeksi: id + onay kutusu (2) + "exp" (0) + "status" (1) = 3.
    // Durum ipucu: satırın "Son görülme" hücresi (kullanıcı isteği 2026-11-10; varlık grupları da bu grid).
    this.__table.getTableColumnModel().setDataCellRenderer(3,
      new ankamon.ui.table.StatusRenderer(2 + this.__columns.findIndex(c => c.id === "seen"), true,
        2 + this.__columns.findIndex(c => c.id === "manageable")));
    // "Varlık türü" hücresine türe özgü minik ikon (bkz. ui.table.DeviceTypeRenderer).
    this.__table.getTableColumnModel().setDataCellRenderer(2 + this.__columns.findIndex(c => c.id === "type"),
      new ankamon.ui.table.DeviceTypeRenderer());
    // Hücre ipuçları: sütunun görevi ve verinin kaynağı (kullanıcı isteği 2026-11-12; bkz. ui.network.AssetCellHints).
    // Yalnız cihaz satırlarında — servis/paylaşım alt satırlarının hücreleri başka anlam taşır.
    const deviceRow = row => typeof row[0] === "number";
    ankamon.ui.network.AssetCellHints.apply(this.__columns, ankamon.ui.network.AssetCellHints.NETWORK, {
      manageable: row => {
        const d = deviceRow(row) && this.__devices && this.__devices.get(row[0]);
        if (!d) {
          return null;
        }
        // Onay bekleyen ve reddedilen istek: durum ve yapılacak iş (page.Devices.enrollStateHint).
        const managed = this.__managedFor(d);
        return this.__managed ? (!managed && ankamon.page.Devices.enrollStateHint(d)) || ankamon.page.Devices.manageableCellHint(managed) : null;
      },
      // İstemci sürümü: kurulu ve son sürüm, bilinmiyorsa nedeni (kullanıcı isteği 2026-12-22, 2026-12-27; tek kaynak page.Devices).
      client_version: row => {
        const d = deviceRow(row) && this.__devices && this.__devices.get(row[0]);
        return d ? ankamon.page.Devices.enrollVersionHint(d, ankamon.page.Devices.isClient(this.__managedFor(d))) : null;
      },
      sound: row => {
        const b = deviceRow(row) && this.__devices && this.__managedFor(this.__devices.get(row[0]));
        return b && !b.passive ? ankamon.ui.devices.SoundControl.tip(b) : null;
      },
      perf_score: (row, value) => ankamon.ui.network.PerfScore.cellHint(value),
      added: row => ankamon.ui.network.AddedTime.cellHint(deviceRow(row) && this.__devices && this.__devices.get(row[0])),
      boot_order: row => ankamon.ui.network.BootSettings.cellHint(deviceRow(row) && this.__devices && this.__devices.get(row[0])),
      sensors: row => {
        const d = deviceRow(row) && this.__devices && this.__devices.get(row[0]);
        return d && d.sensors_at ? "Son sensör verisi: " + ankamon.util.Format.ago(d.sensors_at) : null;
      }
    });
    // Disk ve RAM hücrelerinin ipucu satıra özgü (kullanıcı isteği 2026-12-15): disk türü/modeli, bellek teknolojisi ve hızı.
    const HW = ankamon.ui.network.HardwareColumns;
    [["hw_disk", "diskHint"], ["hw_ram", "ramHint"]].forEach(([id, fn]) => {
      const column = this.__columns.find(c => c.id === id);
      const general = column.hint;
      column.cellHint = row => {
        const d = deviceRow(row) && this.__devices && this.__devices.get(row[0]);
        return (d && HW[fn](d.hw)) || general;
      };
    });
    // Değerin zamanı (kullanıcı isteği 2026-12-21 — bkz. page.Devices.timedHint): donanım hücreleri cihazdan okunduğu an
    // (fiziksel Disk/RAM: phys_at, ötekiler: hw_at), Ağ etkinliği/akışı son gözlem anı (akış tazeyse flow_at, yoksa activity_at).
    const asset = row => (deviceRow(row) && this.__devices && this.__devices.get(row[0])) || null;
    this.__columns.filter(c => /^hw_/.test(c.id) && c.id !== "hw_at").forEach(c => ankamon.page.Devices.timedHint(c, row => {
      const d = asset(row);
      return d ? ((["hw_disk", "hw_ram"].includes(c.id) && d.phys_at) || d.hw_at || null) : null;
    }, "Cihazdan okundu"));
    ["activity", "activity_detail"].forEach(id => ankamon.page.Devices.timedHint(this.__columns.find(c => c.id === id), row => {
      const d = asset(row);
      if (!d) {
        return null;
      }
      const flowFresh = d.flow_at && d.flow_kbps != null && Date.now() / 1000 - d.flow_at < 600;
      return (flowFresh ? d.flow_at : d.activity_at) || d.flow_at || null;
    }, "Gözlendi"));
    this.__columns.forEach(column => {
      const hint = column.cellHint;
      column.cellHint = (row, value) => {
        if (row[0] === ankamon.page.Network.VISIBLE_ROW) {
          return "Tıklayınca açılır, yeniden tıklayınca kapanır. " + Ops.VISIBLE_ONLY_TIP;
        }
        return hint && deviceRow(row) ? (typeof hint === "function" ? hint(row, value) : hint) : null;
      };
    });
    ankamon.page.Base.setCellHints(this.__table, this.__columns);
    // Süzgeçler görünüm başına saklanır: Varlıklar ve her varlık grubu kendi süzgeciyle açılır (bkz. setGroup).
    this.__filterFields = this._addColumnFilters(this.__table, this.__columns, this.__apply,
      { rows: () => (this.__rows || []).map(r => r.cells),
        persist: () => "network.columns" + (this.__groupId ? ".group." + this.__groupId : "") });
    this.__model.addListener("dataChanged", this.__onDataChanged, this);

    // ▸ sütunu alt satırları açar/kapar; alt (servis) satırları işaretlenemez (Base'in işaretlemesinden sonra geri alınır).
    this.__table.addListener("cellTap", e => {
      const row = e.getRow();
      if (row === null || row === undefined) {
        return;
      }
      const id = this.__model.getValue(0, row);
      if (id === ankamon.page.Network.VISIBLE_ROW) {
        // Çift tıklamanın ikinci tıklaması açılanı geri kapatmasın.
        if (Date.now() - this.__visibleTapAt > 400) {
          this.__visibleTapAt = Date.now();
          this.__visibleOpen = !this.__visibleOpen;
          this.__keepChecks(() => this.__apply());
        }
        return;
      }
      if (typeof id !== "number") {
        return;
      }
      if (e.getColumn() === 2) {
        this.__toggle(id);
      }
    });
    // Çift tıklama = Cihaz ayrıntıları (kullanıcı isteği; düzenleme sağ menüde ve ayrıntılar penceresinde).
    this.__table.addListener("cellDbltap", e => {
      const id = this.__model.getValue(0, e.getRow());
      if (typeof id === "number" && e.getColumn() !== 2) {
        this.__showDetails(this.__devices.get(id));
      }
    });
    // Satırların altındaki boş alan da olay verir: Varlık ekle…, Ağı tara, Listeyi tazele oradadır (kullanıcı isteği 2026-12-30).
    this.__table.setContextMenuFromDataCellsOnly(false);
    this.__table.addListener("cellContextmenu", e => {
      const row = e.getRow();
      const rawId = row === null || row < 0 ? null : this.__model.getValue(0, row);
      const id = typeof rawId === "number" ? rawId : (rawId ? Number(String(rawId).split(":")[1]) : null);
      const device = id ? this.__devices.get(id) : null;
      if (!device) {
        this.__table.setContextMenu(this.__emptyMenu());
        return;
      }
      const checked = this.__checkedDevices();
      const devices = checked.includes(device) && checked.length > 1 ? checked : [device];
      this.__table.setContextMenu(this.__rowMenu(device, devices));
    });
    // Grup sayfalarındaki (page.Devices) araç çubuğunun aynısı, aynı kurallarla (kullanıcı isteği 2026-11-23): düğmeler
    // yalnız YÖNETİLEBİLİR varlıklarda — cihaz kaydı olan (MAC'i devices satırına düşen) işaretli varlıklar; kaydı
    // olmayan varlık (yazıcı, kamera…) çubuğa girmez, yalnız onlar seçiliyse düğmeler devre dışı. Kaydı olup da açıkken
    // yönetilemeyen cihaz (Yönetilebilir «Hayır» — SSH girişi reddediliyor, onaysız…) SSH isteyen işlerde kapalı sayılır
    // (kullanıcı isteği 2026-12-04, vaka b8:27:eb:c3:a5:90; page.Devices.sshBlocked → ui.DeviceOps.sshView). Menü page.Devices
    // satır menüsünün ortak gövdesi (ui.DeviceOps.managedDeviceMenuBody) + cihaz kaydı maddeleri (page.Devices.recordButtons);
    // Varlıklar'ın kendi sağ menüsü (__rowMenu) ayrı kalır. Cihaz kayıtları: /devices?all=1 (bkz. __loadManaged).
    // Tek satır: solda sayfanın çubuğu (AssetToolbar), sağda cihaz araç çubuğu (kullanıcı isteği 2026-11-24).
    const barRow = new qx.ui.container.Composite(new qx.ui.layout.HBox(0));
    barRow.add(this.__assetBar);
    if (this._can("devices")) {
      this.__actionBar = new ankamon.ui.devices.ActionBar(
        (device, selected) => {
          // İstemci olmayan varlıklar (passive) yalnız uyandırma ve — tek başına seçiliyse — elle girişli Web terminal için
          // seçimdedir (kullanıcı istekleri 2026-12-29).
          const passive = selected.filter(b => b.passive);
          const devices = selected.filter(b => !b.passive);
          if (!devices.length) {
            return ankamon.ui.DeviceOps.passiveMenu(passive, this._user, null,
              this._can("devices.manage") ? [ankamon.page.Devices.addButton(this._user, () => this.refresh())] : [], selected.total);
          }
          const menu = ankamon.ui.DeviceOps.managedDeviceMenuBody(device, this._user, devices, null,
            // İstemciyi kaldır… (kullanıcı isteği 2026-12-10): satır menüsündeki maddenin aynası («Varlık» düğmesinde).
            // Düzenle / Sil / Varlık ekle: alt grup sayfalarının «Varlık» düğmesiyle aynı (kullanıcı isteği 2026-12-11).
            (this._can("devices.manage") ? ankamon.page.Devices.recordButtons(device, devices, this._user, () => this.refresh())
              : [ankamon.ui.network.AssetRemovalWindow.menuButton(devices, this._user, () => this.refresh())])
              .concat([ankamon.ui.network.ClientUnenrollWindow.menuButton(devices, this._user, () => this.refresh())]).filter(Boolean),
            { all: () => this.__managedOf([...(this.__devices || new Map()).values()]) }, passive, selected.total);
          if (this._can("devices.manage")) {
            menu.add(new qx.ui.menu.Separator());
            menu.add(ankamon.page.Devices.addButton(this._user, () => this.refresh()));
          }
          return ankamon.ui.devices.Platforms.decorate(menu, devices);
        },
        // scope (eklenti menüleri): sayfanın o anki bütün yönetilebilir varlıkları (ör. Wi-Fi Monitör'ün çevrim içileri kendiliğinden
        // dahil etmesi). getAll/getListed verilmez: çubukta çevrim içi/dışı sayacı yok (kullanıcı isteği 2026-11-27); sağda toplam,
        // süzülen ve seçili varlık sayısı var, ayrıntısı ipucunda (kullanıcı isteği 2026-12-30 — bkz. __counts).
        () => {
          const checked = this.__checkedDevices();
          return ankamon.ui.DeviceOps.selectionTargets(this.__managedOf(checked), this.__passiveOf(checked), this._user);
        }, { getCounts: () => this.__counts() });
      barRow.add(this.__actionBar, { flex: 1 });
    } else {
      barRow.add(new qx.ui.core.Spacer(), { flex: 1 });
    }
    this.add(barRow);
    this.__barRow = barRow;
    const list = this.__listBox = new qx.ui.container.Composite(new qx.ui.layout.VBox(8));
    // Liste'nin görünüm biçimleri: simgeler, döşe, içerik, ayrıntılar (kullanıcı isteği 2026-12-30). Servis ve paylaşım alt satırları
    // yalnız ayrıntılarda; «Yalnız görünür» özet satırı simgelerin arasında tıklanan bir şerit olur.
    this.__listModes = new ankamon.ui.network.AssetViewModes({ user, prefKey: "network.listMode", table: this.__table, columns: this.__columns,
      asset: row => (typeof row[0] === "number" ? {}
        : row[0] === ankamon.page.Network.VISIBLE_ROW ? { strip: `${row[2]} ${row[2 + this.__columns.findIndex(c => c.id === "name")]}`,
          hint: "Tıklayınca açılır, yeniden tıklayınca kapanır. " + Ops.VISIBLE_ONLY_TIP }
          : null) });
    this.__listModes.addListener("changeMode", () => this.__syncServicesButton());
    list.add(this.__listModes.getStage(), { flex: 1 });
    // Yalnız liste boşken nedenini yazar; sayılar ve açıklamalar grid'in altında durmaz (kullanıcı isteği 2026-12-30).
    this.__note = new qx.ui.basic.Label("").set({ textColor: "app-muted", rich: true, wrap: true, visibility: "excluded" });
    list.add(this.__note);
    this.add(list, { flex: 1 });
    // Alt grup sayfalarındaki görünüm bölümünün aynısı (kullanıcı isteği 2026-12-11): Liste · Ekranlar · Sensörler · Başarım.
    if (this.__actionBar && this._can("screen")) {
      this.__createViewControls();
    } else if (this.__actionBar) {
      this.__actionBar.addViewControls(ankamon.page.Devices.viewItems(this.__listModes).filter(item => item.id === "list"), () => {})
        .get("list").setValue(true);
    }
    if (this.__actionBar) {
      this.__listModes.restore();   // düğmesi olmayan (cihaz yetkisi yok) kullanıcı ayrıntılarda kalır
    }

    this.__timer = new qx.event.Timer(ankamon.page.Network.STATE_MS);
    this.__timer.addListener("interval", this.__pollState, this);
    this.__timer.start();
    // İstemci katıldı/onaylandı: yoklama beklenmeden tazelenir (kullanıcı isteği 2026-12-01).
    qx.event.message.Bus.subscribe(ankamon.ui.network.JoinedClientNotices.CHANGED, this.__onClientsChanged, this);
    // Varlık grubu üyeliği/yetkisi bu ya da başka bir oturumda değişti (kullanıcı isteği 2026-12-07): gruplar, "Gruplar" sütunu,
    // grup görünümü ve — kısıtlı kullanıcıda — görünen varlıklar hemen tazelenir (bkz. ui.network.Ops.MEMBERSHIP_CHANGED).
    qx.event.message.Bus.subscribe(Ops.MEMBERSHIP_CHANGED, this.__onMembershipChanged, this);
    this.__updateActionState();
  },

  statics: {
    /** Yalnız görünür varlıkların özet satırının kimliği (bkz. __apply). */
    VISIBLE_ROW: "v:0",
    STATE_MS: 3000,
    // Tarama sürerken ilerleme çubuğu akıcı ilerlesin diye daha sık okunur.
    STATE_FAST_MS: 700,
    // Koşulsuz tazeleme aralığı: liste sürümü değişmeden değişen bilgiler (Yönetilebilir, "Son görülme" süreleri) için.
    // Yenile düğmesi kalktığından 60 sn'den 30 sn'ye indi (kullanıcı isteği 2026-11-26).
    LIST_MS: 30000,
    // «Varlıklar'da göster» odağının bekleme süresi (bkz. openWith): katılan istemcinin satırı bu süre içinde listeye girmezse vazgeçilir.
    FOCUS_MS: 20000,

    /** Cihazın açılabilir alt satırı (servis/paylaşım) var mı. */
    hasSub(d) {
      return !!(d.services.length || (d.shares && d.shares.length));
    },

    /** IPv4 → sıralanabilir sayı (boş en sona). */
    ipKey(ip) {
      if (!ip) {
        return Number.MAX_SAFE_INTEGER;
      }
      return ip.split(".").reduce((acc, part) => acc * 256 + (parseInt(part, 10) || 0), 0);
    },

    /** Sıralanmamış listenin sırası: önce çevrim içi, sonra IP. */
    defaultOrder(a, b) {
      return (b.online - a.online) || (ankamon.page.Network.ipKey(a.ip) - ankamon.page.Network.ipKey(b.ip));
    },

    /**
     * "Marka / model" (kullanıcı isteği 2026-12-07): Cihaz ayrıntıları penceresindeki Marka / model — elle yazılan, yoksa otomatik
     * bulunan (pencerede "otomatik: …"), o da yoksa bağlı cihaz kaydının donanım bilgisi (Cihaz ▸ Model; NetworkApi hw_product).
     */
    brandModel(d) {
      return String(d.model_manual || d.model_auto || d.hw_product || "").trim();
    },

    /** "Son log" hücresi: son 24 saatte "SS:DD", daha eskiyse "GG.AA.YYYY SS:DD"; log yoksa boş. */
    /** Keşif sütunu: NetworkApi "discovery" → metin. */
    DISCOVERY: { scan: "Ağ taraması", syslog: "Log gönderimi", manual: "Elle eklendi", self: "Ankamon sunucusu" },

    logTime(secs) {
      if (!secs) {
        return "";
      }
      const d = new Date(secs * 1000);
      const pad = n => String(n).padStart(2, "0");
      const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
      const ago = Math.max(0, Math.floor((Date.now() - d.getTime()) / 60000)); // dakika
      if (ago < 24 * 60) {
        const h = Math.floor(ago / 60);
        const m = ago % 60;
        return ago < 1 ? "az önce" : (h ? `${h} saat ` : "") + (m || !h ? `${m} dakika ` : "") + "önce";
      }
      return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${hm}`;
    },

    /** "Ağ etkinliği" sütununun sayısal sıralama anahtarı (büyüklük; göreli). Hücre metni "N kbit/sn · PROTO"
     * olduğundan sözlüksel sıralanırdı; bunun yerine cihaz verisinden sayı üretilir (bkz. flowText):
     * gözlenen akış (kbit/sn) en üst bant, Windows IP-ID gönderim hızı (pkt/sn) orta bant, ölçülmemiş en altta. */
    activityKey(d) {
      const fresh = d.flow_at && (Date.now() / 1000 - d.flow_at) < 600;
      return fresh && d.flow_kbps != null ? d.flow_kbps : -1;
    }
  },

  destruct() {
    qx.event.message.Bus.unsubscribe(ankamon.ui.network.JoinedClientNotices.CHANGED, this.__onClientsChanged, this);
    qx.event.message.Bus.unsubscribe(ankamon.ui.network.Ops.MEMBERSHIP_CHANGED, this.__onMembershipChanged, this);
    if (this.__timer) {
      this.__timer.stop();
      this.__timer.dispose();
    }
  },

  members: {
    __barRow: null,
    __listBox: null,
    /** Liste'nin görünüm biçimleri (ui.network.AssetViewModes). */
    __listModes: null,
    __viewButtons: null,
    /** Gömülü ekran görünümü (page.Devices) ve araç çubuğunun kabı; ilk Ekranlar basışında kurulur. */
    __screens: null,
    /** Ekranlar görünümü açık (Liste ↔ Ekranlar geçişinde __showScreens/__showList ayarlar; isVisible ilk gösterimde güvenilmez). */
    __screensOn: false,
    __servicesButton: null,
    __screensBar: null,

    /**
     * Görünüm düğmeleri. Ekran görünümü kod kopyalamaz: alt grup sayfası (page.Devices) gömülü kipte kendi araç çubuğuyla
     * (aynı düğmeler: Liste, Ekranlar, Sensörler, Başarım, cihaz işlemleri) bu sayfanın çubuğunun ve grid'inin yerini alır.
     */
    __createViewControls() {
      // Eklenti görünümleri (kullanıcı isteği 2026-12-22 — Extensions.addAssetView, ör. Mimari) Ekranlar'ın yanında: gömülü ekran
      // görünümü o görünümle açılır (page.Devices selectView). Seçim tercihte: network.planView ("" = Ekranlar).
      this.__viewButtons = this.__actionBar.addViewControls(ankamon.page.Devices.viewItems(this.__listModes), (id, on) => {
        const ext = ankamon.page.Devices.extView(id);
        if ((id === "screens" || ext) && on && this.__viewReady) {
          ankamon.page.Base.savePref(this._user, "network.listView", false);
          ankamon.page.Base.savePref(this._user, "network.planView", ext ? ext.key : "");
          this.__showScreens(id);
        }
      });
      this.__viewButtons.get("list").setValue(true);
      ["stats", "perf"].forEach(id => this.__viewButtons.get(id).setEnabled(false)); // kutucuklara ait
      this.__viewReady = true;
      ankamon.ui.devices.EkranIzlemeKvkk.guardViews(this.__viewButtons, this._user);
      this.__screensPending = (this._user.ui_prefs || {})["network.listView"] === false;
    },

    __viewReady: false,
    /** Kayıtlı görünüm Ekranlar: liste ilk kez dolunca açılır. */
    __screensPending: false,

    /**
     * Grid'de o an listelenen varlıkların cihaz kayıtları (kimlik → sıra). Liste ölçüm sütununa (live — Ağ etkinliği, Son
     * görülme…) göre sıralıysa satırlar birkaç saniyede bir yer değiştirir: kutucuklara o sıra değil, sıralanmamış listenin
     * sırası verilir ki Ekranlar yerinde kalsın (kullanıcı isteği 2026-12-23).
     */
    __shownScope() {
      const col = this.__model.getSortColumnIndex();
      const live = col >= 2 && !!(this.__columns[col - 2] || {}).live;
      const shown = (this.__shownDevices || []).concat(this.__collapsedManaged || []);
      const assets = live ? shown.slice().sort(ankamon.page.Network.defaultOrder) : shown;
      return { rank: new Map(this.__managedOf(assets).map((b, i) => [b.id, i])), sorted: col >= 2 && !live, live };
    },

    /** @param view {String?} gömülü görünümde seçilecek görünüm: "screens" ya da "ext:<key>" (verilmezse kayıtlı tercih) */
    __showScreens(view) {
      if (!view) {
        const saved = ankamon.page.Devices.extView("ext:" + ((this._user.ui_prefs || {})["network.planView"] || ""));
        view = saved ? "ext:" + saved.key : "screens";
      }
      const checked = this.__managedOf(this.__checkedDevices()).map(b => b.id);
      if (!this.__screens) {
        this.__screensBar = new qx.ui.container.Composite(new qx.ui.layout.HBox(0));
        this.__barRow.add(this.__screensBar, { flex: 1 });
        this.__screens = new ankamon.page.Devices(this._user, { barHost: this.__screensBar,
          assets: () => this.__shownScope(), counts: () => this.__counts(), modes: this.__listModes, onList: () => this.__showList(), onSelect: () => this.__updateActionState() });
        this.add(this.__screens, { flex: 1 });
      }
      this.__actionBar.exclude();
      this.__listBox.exclude();
      this.__screensBar.show();
      this.__screens.show();
      this.__screens.selectView(view);
      this.__screensOn = true;
      this.__syncServicesButton();
      this.__updateActionState();
      this.__screens.refresh().then(() => this.__screens.setCheckedDevices(checked));
    },

    /** Ekranlar'dan Liste'ye: kutucuklardaki seçim grid işaretlerine döner. */
    __showList() {
      ankamon.page.Base.savePref(this._user, "network.listView", true);
      const checked = new Set(this.__screens.getCheckedDeviceIds());
      this.__screens.exclude();
      this.__screensBar.exclude();
      this.__actionBar.show();
      this.__listBox.show();
      this.__screensOn = false;
      this.__syncServicesButton();
      this.__updateActionState();
      (this.__rows || []).forEach(r => {
        const managed = this.__managedFor(r.device);
        r.cells[1] = !!(managed && checked.has(managed.id));
      });
      this.__apply();
      this.__viewButtons.get("list").setValue(true);
    },

    /** Grup üyeliği/yetkisi değişti: görünürse hemen, art arda gelenler birleştirilerek tazelenir (bkz. Ops.refreshOnMembership). */
    __onMembershipChanged() {
      ankamon.ui.network.Ops.refreshOnMembership(this);
    },

    /** İstemci katıldı/onaylandı: sayfa görünürse hemen tazelenir (görünmüyorsa açılınca). */
    __onClientsChanged() {
      if (this.isSeeable()) {
        this.refresh();
      }
    },

    /**
     * OPEN_PAGE yüküyle açılış (ui.Shell __openPage → openWith): {focusMac} verilirse o MAC'li varlığın satırı işaretlenip seçilir
     * ve görünür kılınır — katılan istemci bildirimindeki «Varlıklar'da göster» (kullanıcı isteği 2026-12-10). Sayfa açılırken
     * zaten tazelenir; satır henüz listede yoksa her tazelemenin sonunda (__apply) FOCUS_MS boyunca yeniden denenir.
     */
    openWith(data) {
      if (!data || !data.focusMac) {
        return;
      }
      this.__focusMac = String(data.focusMac).toLowerCase();
      this.__focusUntil = Date.now() + ankamon.page.Network.FOCUS_MS;
      if (this.__screens && this.__screens.isVisible()) {
        this.__showList(); // odaklanan satır grid'de gösterilir
      }
      if (this.__networkId) {
        this.setNetwork(0); // tek ağ görünümündeyken yeni istemci başka ağda olabilir: bütün ağlar
        this.refresh();
        return;
      }
      this.__tryFocus();
    },

    /**
     * Bekleyen odak (bkz. openWith): satır bulunursa öteki işaretler kalkar, bu satır işaretlenir (araç çubuğu ona uygulanır),
     * seçilir ve kaydırılarak görünür kılınır. Varlık listede ama sütun süzgeçlerine takılmışsa süzgeçler boşaltılır (grup görünümü
     * Shell'de zaten Tüm Varlıklar'a döner). @return {Boolean} odaklandı mı
     */
    __tryFocus() {
      const mac = this.__focusMac;
      if (!mac || !this.__rows || !this.__table) {
        return false;
      }
      if (Date.now() > this.__focusUntil) {
        this.__focusMac = null;
        return false;
      }
      const hit = this.__rows.find(r => r.device.mac && String(r.device.mac).toLowerCase() === mac);
      if (!hit) {
        return false; // varlık henüz listede yok: bir sonraki tazelemede yeniden denenir
      }
      const tm = this.__table.getTableModel();
      const indexOf = () => {
        for (let i = 0; i < tm.getRowCount(); i++) {
          if (tm.getValue(0, i) === hit.device.id) {
            return i;
          }
        }
        return -1;
      };
      this.__focusMac = null; // süzgeç temizlenirken tetiklenen iç içe __apply'lar yeniden denemesin
      let index = indexOf();
      if (index < 0) {
        Object.keys(this.__filterFields).forEach(key => {
          const field = this.__filterFields[key];
          if (field && field.getValue && field.getValue()) {
            field.setValue("");
          }
        });
        this.__visibleOpen = this.__visibleOpen || ankamon.ui.network.Ops.visibleOnly(hit.device); // özet satırında toplanmış olabilir
        this.__apply();
        index = indexOf();
        if (index < 0) {
          return false;
        }
      }
      this._checkAll(this.__table, false);
      tm.setValue(1, index, true);
      const sel = this.__table.getSelectionModel();
      sel.resetSelection();
      sel.setSelectionInterval(index, index);
      this.__table.scrollCellVisible(2, index);
      // Satır görünür alanın ortasına: kenarda kalırsa sağ alttaki bildirim kartı (JoinedClientNotices) onu örtebiliyordu.
      const scroller = this.__table.getPaneScroller(0);
      const pane = scroller.getPaneClipper().getBounds();
      if (pane) {
        const rowHeight = this.__table.getRowHeight();
        scroller.setScrollY(Math.max(0, index * rowHeight - Math.round((pane.height - rowHeight) / 2)));
      }
      this.__updateActionState();
      return true;
    },

    __model: null,
    __table: null,
    __columns: null,
    __filterFields: null,
    __devices: null,
    __rows: null,
    __shownDevices: null,
    /** Yalnız görünür varlıkların özet satırı açık mı; özet satırında toplanan (listelenmeyen) varlık sayısı. */
    __visibleOpen: false,
    __visibleTapAt: 0,
    __collapsedCount: 0,
    /** Grup ve sütun süzgeçlerine uyan varlıklar; özet satırında toplananlar dahil (bkz. __counts). */
    __matchedDevices: null,
    /** Özet satırında toplanan varlıklardan istemcisi kurulu olanlar: listede yokken de Ekranlar'da görünürler. */
    __collapsedManaged: null,
    __focusMac: null,
    __focusUntil: 0,
    __expanded: null,
    __networkId: null,
    __networks: null,
    __version: null,
    __loadedAt: 0,
    __note: null,
    __timer: null,
    __polling: false,
    __polls: 0,
    __assetBar: null,
    __fixingChecks: false,
    __netsMenu: null,
    __groupId: 0,
    __groups: null,
    __groupsLoad: null,
    __groupButton: null,
    __groupMenuButton: null,
    __netNote: "",
    __actionBar: null,
    __managed: null,
    __managedById: null,
    __managedByMac: null,
    __passiveById: null,

    /**
     * Araç çubuğu için bütün cihaz kayıtları (LISTED süzgeci yok — türü ne olursa olsun; bkz. backend DevicesApi::index
     * all=1). Yetki ya da ağ hatasında boş: çubuk devre dışı kalır, liste yine çizilir.
     */
    async __loadManaged() {
      if (!this.__actionBar) {
        return;
      }
      try {
        // Yalnız varlığı temsil eden kayıtlar (asset_only, göç 132) yönetilmez: «Yönetilebilir»e girmez, araç çubuğunda yalnız
        // uyandırılır (bkz. __passiveOf).
        const data = await ankamon.io.Api.get("/devices", { all: 1 });
        this.__managed = (data.devices || []).filter(b => !b.asset_only);
        this.__passiveById = new Map((data.devices || []).filter(b => b.asset_only).map(b => [b.id, b]));
      } catch (e) {
        this.__managed = [];
        this.__passiveById = new Map();
      }
      this.__managedById = new Map(this.__managed.map(b => [b.id, b]));
      this.__managedByMac = new Map();
      this.__managed.forEach(b => [b.mac, b.wifi_mac].filter(Boolean)
        .forEach(m => this.__managedByMac.set(String(m).toLowerCase(), b)));
    },

    /** Varlığın cihaz kaydı: bağlı cihaz kimliği (NetworkApi device_id) ya da kablolu/kablosuz MAC eşleşmesi; yoksa null. */
    __managedFor(d) {
      if (!this.__managed || !d) {
        return null;
      }
      return (d.device_id != null && this.__managedById.get(d.device_id)) ||
        (d.mac && this.__managedByMac.get(String(d.mac).toLowerCase())) || null;
    },

    /**
     * "Yönetilebilir" hücresi (page.Devices.manageableText — tek kaynak); cihaz kayıtları okunamadıysa boş. Henüz cihaz
     * kaydı olmayan ama katılım komutunu çalıştırıp onay bekleyen istemci (NetworkApi enroll_request_id) "Onay bekliyor"
     * gösterir (kullanıcı isteği 2026-12-01), reddedilen "Hayır (reddedildi)" (kullanıcı isteği 2026-12-25) — ikisi de üstteki
     * «İstemcileri onayla» düğmesiyle onaylanır.
     */
    __manageableCell(d) {
      if (!this.__managed) {
        return "";
      }
      const managed = this.__managedFor(d);
      return (!managed && ankamon.page.Devices.enrollStateText(d)) || ankamon.page.Devices.manageableText(managed);
    },

    /**
     * Varlığın onaylanabilecek katılım isteği (kullanıcı isteği 2026-12-25): cihaz kaydı yoksa varlık satırından, kaydı olup
     * onaysızsa kayıttan; onaylı cihazda null. @return {Map|null} ClientApprovalDialog öğesi
     */
    __enrollItem(d) {
      const managed = this.__managedFor(d);
      const row = !managed ? d : managed.ssh_auth === "none" ? managed : null;
      if (!row || !(row.enroll_request_id || row.enroll_rejected)) {
        return null;
      }
      const rejected = !row.enroll_request_id;
      return {
        id: rejected ? row.enroll_rejected.id : row.enroll_request_id,
        name: ankamon.ui.network.Ops.deviceName(d), ip: d.ip, mac: d.mac, os: d.os_guess, rejected,
        scan: (rejected ? row.enroll_rejected.source : row.enroll_request_source) === "scan"
      };
    },

    /** Varlıkların istekleri; kablolu ve Wi-Fi kartı ayrı satır olan bilgisayarın isteği bir kez. */
    __enrollItems(devices) {
      const seen = new Set();
      return devices.map(d => this.__enrollItem(d)).filter(item => item && !seen.has(item.id) && seen.add(item.id));
    },

    /**
     * "İşletim sistemi" hücresi: cihaz kaydında elle seçilen aile (Cihaz ayrıntıları ▸ İşletim sistemi) varsa o, yoksa ağ
     * taramasının tahmini — pencerede yapılan seçim grid'de de görünür (kullanıcı isteği 2026-12-16).
     */
    __osCell(d) {
      const b = this.__managedFor(d);
      return b && b.os_family_manual ? ankamon.ui.devices.Platforms.label(b.os_family_manual) : d.os_guess || "";
    },

    /** "Ses" hücresi (kullanıcı isteği 2026-11-26; ui.devices.SoundControl.text — tek kaynak); cihaz kaydı yoksa boş. */
    __soundCell(d) {
      const b = this.__managedFor(d);
      return b && !b.passive ? ankamon.ui.devices.SoundControl.text(b) : "";
    },

    /** Varlıklar → cihaz kayıtları (araç çubuğu; aynı kayıt bir kez). */
    /**
     * Eklenti araç çubuğu düğmelerinin bağlamı (bkz. ankamon.ext.Extensions.addAssetBarTool): rowMenu verilen cihaz kayıtlarına
     * denk gelen varlık satırlarının (cihaz no ya da MAC) Varlıklar sağ menüsünü kurar — sağ tıklanmış gibi (kullanıcı isteği
     * 2026-12-21: Mimari kat planında salonun sağ menüsü).
     */
    __assetToolContext() {
      return {
        user: this._user,
        page: "network",
        group: this.__groupId || null,
        rowMenu: ({ deviceIds }) => {
          const wanted = new Set((deviceIds || []).map(Number));
          const assets = [...(this.__devices || new Map()).values()].filter(d => {
            const b = this.__managedFor(d);
            return (b && wanted.has(b.id)) || (d.device_id != null && wanted.has(Number(d.device_id)));
          });
          return assets.length ? this.__rowMenu(assets[0], assets) : null;
        }
      };
    },

    __managedOf(assets) {
      const out = new Map();
      assets.forEach(d => {
        const b = this.__managedFor(d);
        if (b) {
          out.set(b.id, b);
        }
      });
      return [...out.values()];
    },

    /** İstemci olmayan varlıkların kayıtları (NetworkApi record_id): uyandırma görevi kayıt kimliğiyle verilir; açık/kapalı varlıktan. */
    __passiveOf(assets) {
      return assets.filter(d => !this.__managedFor(d)).map(d => {
        const b = this.__passiveById && this.__passiveById.get(d.record_id);
        return b ? Object.assign({}, b, { label: b.label || ankamon.ui.network.Ops.deviceName(d), mac: d.mac, ip: d.ip, alive: !!d.online }) : null;
      }).filter(Boolean);
    },

    /**
     * Sol ağaçtan ağ seçimi (0: bütün ağlar). Shell sayfayı göstermeden ÖNCE çağırır; liste
     * activate()'in yenilemesiyle gelir.
     */
    setNetwork(id) {
      if (this.__networkId !== id) {
        this.__networkId = id;
        this.__rows = null;
        this.__model.setData([], false);
      }
    },

    /**
     * Sol ağaçtan varlık grubu seçimi (0: Tüm Varlıklar). Veri yeniden çekilmez: satırlar Tüm Varlıklar'ın
     * listesinden süzülür (grup kendi başına tarama/sorgu yapmaz).
     */
    setGroup(id) {
      if (this.__groupId !== id) {
        this.__groupId = id;
        this._checkAll(this.__table, false);
        // Bu görünümün (Varlıklar ya da grup) kayıtlı süzgeçleri (kullanıcı isteği 2026-11-10).
        this.__filterFields.restoreSaved();
        this.__apply();
        this.__updateNote();
      }
      if (this.__groupMenuButton) {
        this.__groupMenuButton.setVisibility(id ? "visible" : "excluded");
      }
    },

    /**
     * Gruplar (bkz. NetDeviceGroupsApi); sol menü düğümleri GROUPS_CHANGED ile eşitlenir. En son başlatılan okuma kazanır:
     * eş zamanlı iki okumadan eskisinin yanıtı geç dönerse yenisinin üstüne yazılmaz, eski çağıran da en yeni okumayı bekler.
     * Yoksa art arda üyelik değişikliklerinde (başka oturumdan «Bütün gruplarından çıkar») gruptan çıkarılan varlık eski
     * listeyle grid'e geri dönüp sonraki tazelemeye kadar kalıyordu (2026-12-07 canlı sınama).
     */
    __loadGroups() {
      const load = (async () => {
        const data = await ankamon.io.Api.get("/network/groups");
        if (load !== this.__groupsLoad) {
          return this.__groupsLoad;
        }
        // Otomatik üyeliği yalnız kısıtsız kullanıcı açabilir (NetDeviceGroupsApi::autoRules); silinen grubun yetkilerini
        // yalnız yönetici geri verir (lostGrants).
        this.__canAutoRules = data.can_auto_rules !== false;
        this.__canRestoreGrants = !!data.can_restore_grants;
        return this.__takeGroups(data.groups || []);
      })();
      this.__groupsLoad = load;
      return load;
    },

    /** Okunan grup listesini uygular: sol menü, silinmiş grup görünümü, "Gruplar" hücreleri (bkz. __loadGroups). */
    __takeGroups(groups) {
      this.__groups = groups;
      qx.event.message.Bus.dispatchByName(ankamon.ui.network.Ops.GROUPS_CHANGED, { groups: this.__groups });
      if (this.__groupId && !this.__currentGroup()) {
        this.setGroup(0); // grup silinmiş (başka oturumda): Tüm Varlıklar
      }
      // Grup oluştur/üye ekle-çıkar/ad değiştir sonrası "Gruplar" hücreleri tam tazelemeyi beklemeden güncellensin.
      if (this.__rows) {
        const col = 3 + this.__columns.findIndex(c => c.id === "groups") - 1;
        this.__rows.forEach(r => { r.cells[col] = this.__groupsText(r.device.id); });
        this.__apply();
      }
      return this.__groups;
    },

    /**
     * İlk kurulumda grup ipucu (kullanıcı isteği 2026-11-26): kullanıcı Varlıklar'ı açmış, ilk taramanın sonuçları gelmeye
     * başlamış ve henüz kendi grubu yoksa (yalnız kurulumun açtığı Akıllı Tahtalar) bir kez bilgi penceresi gösterilir;
     * görüldüğü kullanıcı tercihine (network.groupTip) yazılır, bir daha çıkmaz.
     */
    __maybeGroupTip(devices) {
      const prefs = this._user.ui_prefs || {};
      if (this.__groupTipShown || prefs["network.groupTip"] || this.__groupId || !this.isSeeable() ||
          this.__groups.length > 1 || devices.filter(d => d.source !== "self").length < 2) {
        return;
      }
      this.__groupTipShown = true;
      ankamon.page.Base.savePref(this._user, "network.groupTip", 1);
      ankamon.ui.Dialog.alert("Ağdaki varlıklar bulundukça bu listeye ekleniyor.<br><br>" +
        "İstediğiniz varlıkları seçerek <b>gruplar</b> oluşturabilirsiniz (örneğin <i>Lab-1</i>, <i>Akıllı Tahtalar</i>, " +
        "<i>A-Blok Bilgisayarlar</i> vb.): satırların başındaki kutuları işaretleyip araç çubuğundaki " +
        "<b>Grup oluştur</b> düğmesiyle ya da sağ menüdeki <b>Grup ▸ Gruba ekle ▸ Yeni grup…</b> ile. Her grup sol menüde kendi listesi, ekranları, oturumları ve sensörleriyle görünür.",
      "Varlık grupları");
    },

    /** "Gruplar" hücresi (kullanıcı isteği 2026-11-26): varlığın üye olduğu grupların adları, ada göre sıralı, virgülle. */
    __groupsText(id) {
      return this.__groups.filter(g => g.members.includes(id)).map(g => this.__groupLabel(g))
        .sort((a, b) => a.localeCompare(b, "tr")).join(", ");
    },

    /** Grubun görünen adı: alt grupta «Üst / Alt» (göç 095; üstü görünmüyorsa yalnız kendi adı). */
    __groupLabel(group) {
      return ankamon.ui.network.Ops.groupLabel(group, this.__groups);
    },

    /** Gruplar menü sırasıyla: kök gruplar ada göre, her birinin alt grupları hemen ardında (görünen ada göre sıralama). */
    __groupsInMenuOrder() {
      return ankamon.ui.network.Ops.sortGroups(this.__groups);
    },

    /** Grubun alt grupları (göç 095; yalnız bir düzey). */
    __subgroupsOf(group) {
      return this.__groups.filter(g => g.parent_id === group.id);
    },

    __currentGroup() {
      return this.__groupId ? this.__groups.find(g => g.id === this.__groupId) || null : null;
    },

    async _refresh() {
      const F = ankamon.util.Format;
      const Ops = ankamon.ui.network.Ops;
      const [nets, data] = await Promise.all([
        ankamon.io.Api.get("/network"),
        ankamon.io.Api.get("/network/devices", { network: this.__networkId || 0 }),
        this.__loadGroups().catch(() => this.__groups),
        this.__loadManaged()
      ]);
      this.__networks = nets.networks;
      Ops.rememberNetworks(nets.networks); // ağ renkleri (Ekranlar kutucukları da kullanır)
      qx.event.message.Bus.dispatchByName(Ops.NETWORKS_CHANGED, { networks: nets.networks });
      this.__version = data.version;
      this.__loadedAt = Date.now();
      this.__showState(data);

      const wasChecked = new Set(this.__checkedDevices().map(d => d.id));
      // "Ağ etkinliği" hücresi: öncelik PASİF görülen akış yoğunluğu (tüm cihazlar; flow_kbps/pps + baskın
      // protokol — bkz. worker netscan/flows.py). Görünürde akış yoksa Windows gönderim hızı (IP ID,
      // activity_pps) yedek gösterilir. flow_at 10 dk'dan eskiyse görülen akış yok sayılır.
      // "Ağ etkinliği" STANDART sayısal metrik: görülen akış yoğunluğu, kbit/sn (pasif gözlem, flows.py).
      // Hücre tek bir SAYI (birim sütun başlığında); ölçüm yoksa (flow_at 10 dk'dan eski) null = boş.
      // Baskın protokol ve Windows IP-ID gönderim hızı artık grid'de değil, Cihaz ayrıntıları penceresinde.
      // İki sütun aynı pasif gözlem verisinden (flows.py):
      //  - "Ağ etkinliği": 0–100 GÖRELİ yoğunluk — referans o anki tüm cihazların görülen akışı (en yüksek = 100).
      //  - "Ağ akışı": insan-okur ayrıntı (kbit/sn + baskın protokol; görünür akış yoksa Windows IP-ID gönderim hızı).
      const freshKbps = d => {
        const fresh = d.flow_at && (Date.now() / 1000 - d.flow_at) < 600;
        return fresh && d.flow_kbps != null ? d.flow_kbps : null;
      };
      const maxFlow = Math.max(0, ...data.devices.map(d => freshKbps(d) || 0));
      const normNum = d => {
        const v = freshKbps(d);
        return v == null ? null : (maxFlow > 0 ? Math.round(100 * v / maxFlow) : 0);
      };
      const flowText = d => {
        const v = freshKbps(d);
        if (v != null && (d.flow_kbps >= 1 || d.flow_pps >= 1)) {
          const rate = d.flow_kbps >= 1 ? Math.round(d.flow_kbps) + " kbit/sn" : d.flow_pps.toFixed(1) + " pkt/sn";
          return d.flow_proto ? rate + " · " + d.flow_proto : rate;
        }
        if (d.activity_pps != null && d.activity_pps >= 1) {
          return "gönderim ~" + Math.round(d.activity_pps) + " pkt/sn";
        }
        return (v != null || d.activity_pps != null) ? "sakin" : "";
      };
      // Servisler basılıyken yeni servisi/paylaşımı görünen cihazın alt satırları da açılır; kullanıcının ▸ ile
      // kapattığı (önceki tazelemede de alt satırı olan) cihaz kapalı kalır.
      if (this.__servicesOn) {
        const had = this.__devices || new Map();
        data.devices.filter(d => ankamon.page.Network.hasSub(d) && !(had.has(d.id) && ankamon.page.Network.hasSub(had.get(d.id))))
          .forEach(d => this.__expanded.add(d.id));
      }
      this.__devices = new Map(data.devices.map(d => [d.id, d]));
      // cells: [kimlik, işaret, ▸, …sütunlar] — alt satırlar __apply'da eklenir.
      this.__rows = data.devices.map(d => ({
        device: d,
        cells: [
          d.id, wasChecked.has(d.id), (d.services.length + (d.shares ? d.shares.length : 0)) ? "▸" : "",
          d.online ? "Çevrim içi" : "Çevrim dışı",
          this.__manageableCell(d),
          ankamon.page.Devices.enrollVersionText(d, ankamon.page.Devices.isClient(this.__managedFor(d))),
          this.__soundCell(d),
          Ops.deviceName(d), d.ip_mask || "", Ops.macText(d.mac, d.host_iface), d.vendor || (d.mac && /^.[26ae]/i.test(d.mac) ? "(rastgele MAC)" : ""),
          d.device_type || "", d.model || "", d.hostname || "", this.__osCell(d),
          d.services_scanned_at ? String(d.services.length) : "",
          d.iface || "",
          F.ago(d.first_seen_at), ankamon.ui.network.AddedTime.text(d), d.online ? "şimdi" : F.ago(d.last_seen_at), ankamon.page.Network.logTime(d.last_log_at),
          // Bütün keşif kaynakları; ilk sıradaki satırın listeye ilk giriş yolu (kullanıcı isteği 2026-11-09).
          [...new Set([d.discovery].concat(d.discoveries || []))].filter(Boolean)
            .map(k => ankamon.page.Network.DISCOVERY[k] || k).join(", "),
          d.notes || "",
          normNum(d), flowText(d),
          d.sensors_at ? "Var" : "Yok",
          d.location || "",
          this.__groupsText(d.id),
          d.network_name || "",
          ankamon.page.Network.brandModel(d),
          ankamon.ui.network.PerfScore.text(d)
        ].concat(ankamon.ui.network.HardwareColumns.cells(d)).concat([Ops.accessText(d), ankamon.ui.network.BootSettings.text(d)])
      }));
      this.__apply();
      this.__maybeGroupTip(data.devices);
      // "İstemcileri onayla" düğmesini tazele (onay bekleyen istemci sayısı değişmiş olabilir).
      this.__updateActionState();

      const net = this.__networkId ? nets.networks.find(n => n.id === this.__networkId) : null;
      let note = "";
      if (!nets.networks.length) {
        note = "Henüz ağ bulunmadı. Tarayıcı açıldıktan sonra sunucunun bağlı olduğu fiziksel ağlar burada listelenir.";
      } else if (net && !net.attached) {
        note = "Sunucu artık bu ağa bağlı değil — kayıtlar son bilinen durumlarıyla gösteriliyor.";
      } else if (net && !net.scan_enabled) {
        note = "Bu ağın taraması kapalı (Ağlar düğmesinden açılabilir).";
      }
      const paused = nets.networks.filter(n => n.attached && !n.scan_enabled);
      if (!net && paused.length) {
        note = `Taraması kapalı ağ: ${paused.map(n => qx.bom.String.escape(Ops.networkLabel(n))).join(", ")} (Ağlar düğmesinden açılabilir).`;
      }
      this.__netNote = note;
      this.__updateNote();
    },

    /** Liste boşsa nedeni, değilse hiçbir şey; araç çubuğundaki sayılar da tazelenir (ağ uyarısı ve grup kuralı ipucundadır). */
    __updateNote() {
      if (!this.__rows) {
        return;
      }
      const note = this.__rows.length ? "" : this.__netNote || "";
      this.__note.set({ value: note, visibility: note ? "visible" : "excluded" });
      const bar = this.__screensShown() ? this.__screens : this.__actionBar;
      if (bar) {
        bar.refreshCounts();
      }
    },

    /**
     * Araç çubuğunun sağındaki sayılar (ui.devices.ActionBar getCounts): toplam = bu görünümün (Varlıklar, grup, tek ağ) bütün
     * varlıkları; süzülen = sütun süzgeçlerine uyanlar (özet satırında toplanan yalnız görünür varlıklar dahil; servis ve paylaşım
     * alt satırları sayılmaz). @return {Map|null} liste henüz okunmadıysa null
     */
    __counts() {
      if (!this.__rows) {
        return null;
      }
      const esc = qx.bom.String.escape;
      const group = this.__currentGroup();
      const members = group ? new Set(group.members) : null;
      const shown = this.__matchedDevices || [];
      const online = shown.filter(d => d.online).length;
      const Rules = ankamon.ui.network.GroupAutoRules;
      return {
        total: members ? this.__rows.filter(r => members.has(r.device.id)).length : this.__rows.length,
        shown: shown.length,
        filtered: !!this.__filterFields && this.__columns.some(c => (this.__filterFields[c.id].getValue() || "").trim()),
        tip: [`Süzülenlerin ${online} tanesi çevrim içi, ${shown.length - online} tanesi çevrim dışı`,
          this.__collapsedCount ? `${this.__collapsedCount} yalnız görünür varlık listenin sonundaki özet satırında` : "",
          group && Rules.ofGroup(group) ? `${esc(this.__groupLabel(group))}: otomatik üyelik açık — ${Rules.summaryHtml(group)}` : "",
          this.__netNote || ""].filter(Boolean)
      };
    },

    /** Süzgeçleri ve sıralamayı uygular, açık cihazların servis satırlarını altlarına ekler. */
    __apply() {
      // Eklenti kancası: Durum kutusuna yazılan metni bir eklenti üstlenebilir (bkz. ankamon.ext.Extensions "network.statusFilter").
      const status = this.__filterFields && this.__filterFields.status;
      const statusText = status ? (status.getValue() || "").trim() : "";
      if (statusText && ankamon.ext.Extensions.handle("network.statusFilter", statusText, this)) {
        status.setValue("");
        return;
      }
      if (!this.__rows) {
        return;
      }
      const colFilters = this.__columns
        .map((column, index) => ({ index: index + 2, text: (this.__filterFields[column.id].getValue() || "").toLowerCase().trim() }))
        .filter(f => f.text);
      const group = this.__currentGroup();
      const members = group ? new Set(group.members) : null;
      let shown = this.__rows.filter(({ device, cells }) => (!members || members.has(device.id)) &&
        colFilters.every(f => ankamon.page.Base.filterMatch(cells[f.index], f.text)));

      const col = this.__model.getSortColumnIndex();
      const asc = this.__model.isSortAscending();
      const ipMaskCol = 2 + this.__columns.findIndex(c => c.id === "ip_mask");
      const logCol = 2 + this.__columns.findIndex(c => c.id === "lastlog");
      const activityCol = 2 + this.__columns.findIndex(c => c.id === "activity");
      const detailCol = 2 + this.__columns.findIndex(c => c.id === "activity_detail");
      const perfCol = 2 + this.__columns.findIndex(c => c.id === "perf_score");
      const addedCol = 2 + this.__columns.findIndex(c => c.id === "added");
      // Donanım sütunlarından sayı/zaman olanlar (Disk, RAM, Donanım alındı) gerçek değerine göre sıralanır.
      const hwKey = col >= 2 ? ankamon.ui.network.HardwareColumns.sortKey((this.__columns[col - 2] || {}).id) : null;
      if (col >= 2) {
        const key = col === ipMaskCol ? (r => ankamon.page.Network.ipKey(r.device.ip))
          : col === logCol ? (r => r.device.last_log_at || 0)
          : col === perfCol ? (r => r.device.perf_score || 0)
          : col === addedCol ? (r => ankamon.ui.network.AddedTime.sortValue(r.device))
          : hwKey ? (r => hwKey(r.device))
          : (col === activityCol || col === detailCol) ? (r => ankamon.page.Network.activityKey(r.device))
          : (r => String(r.cells[col] ?? "").toLocaleLowerCase("tr"));
        shown = shown.slice().sort((a, b) => {
          const ka = key(a);
          const kb = key(b);
          const c = ka < kb ? -1 : ka > kb ? 1 : 0;
          return asc ? c : -c;
        });
      } else {
        shown = shown.slice().sort((a, b) => ankamon.page.Network.defaultOrder(a.device, b.device));
      }

      // Yalnız görünür varlıklar varsayılan listede tek özet satırında toplanır (kullanıcı isteği 2026-12-25); satıra tıklayınca
      // açılır. Süzgeç yazılmışsa, bir grup ya da tek ağ seçiliyse doğrudan listelenir: orada aranan onlardır. İstemcisi kurulu
      // cihaz da toplanır; Ekranlar listedeki satırlardan beslendiğinden toplananlar ona ayrıca verilir (__collapsedManaged).
      this.__matchedDevices = shown.map(r => r.device);
      const collapsible = !group && !colFilters.length && !this.__networkId;
      const quiet = collapsible ? shown.filter(r => ankamon.ui.network.Ops.visibleOnly(r.device)) : [];
      if (quiet.length) {
        const set = new Set(quiet);
        const listed = shown.filter(r => !set.has(r));
        shown = this.__visibleOpen ? listed.concat(quiet) : listed;
      }
      this.__collapsedCount = this.__visibleOpen ? 0 : quiet.length;
      this.__collapsedManaged = this.__visibleOpen ? [] : quiet.map(r => r.device).filter(d => this.__managedFor(d));
      this.__shownDevices = shown.map(r => r.device);
      const out = [];
      const blank = this.__columns.map(() => "");
      const ix = id => 2 + this.__columns.findIndex(c => c.id === id); // alt satır hücreleri sütun kimliğiyle
      const summary = () => {
        const cells = [ankamon.page.Network.VISIBLE_ROW, false].concat(blank);
        const online = quiet.filter(r => r.device.online).length;
        cells[2] = this.__visibleOpen ? "▾" : "▸";
        cells[ix("name")] = `Yalnız görünür: ${quiet.length} varlık`;
        cells[ix("type")] = `${online} açık, ${quiet.length - online} kapalı`;
        cells[ix("access")] = "Yalnız görünür";
        out.push(cells);
      };
      shown.forEach(row => {
        const d = row.device;
        if (row === quiet[0]) {
          summary(); // açık özet: satırı, topladığı varlıkların hemen üstünde
        }
        const subCount = d.services.length + (d.shares ? d.shares.length : 0);
        const open = this.__expanded.has(d.id) && subCount;
        row.cells[2] = subCount ? (open ? "▾" : "▸") : "";
        out.push(row.cells);
        if (open) {
          // Önce ağ paylaşımları (klasör/yazıcı simgesiyle), sonra açık portlar/servisler.
          (d.shares || []).forEach(sh => {
            const cells = [`h:${d.id}:${sh.name}`, false].concat(blank);
            cells[ix("status")] = "paylaşım";
            cells[ix("name")] = `└ ${sh.stype === "printer" ? "🖨" : "📁"} ${sh.path || sh.name}`;
            cells[ix("model")] = sh.comment || "";
            out.push(cells);
          });
          d.services.forEach(s => {
            const cells = [`s:${d.id}:${s.proto}/${s.port}`, false].concat(blank);
            cells[ix("status")] = "açık";
            cells[ix("name")] = `└ ${s.port}/${s.proto}  ${s.service || ""}`;
            cells[ix("model")] = [s.product, s.version].filter(Boolean).join(" ");
            cells[ix("os")] = s.extra || "";
            out.push(cells);
          });
        }
      });
      if (quiet.length && !this.__visibleOpen) {
        summary();
      }
      this.__model.setData(out, false);
      this.__updateNote();
      if (this.__screens && this.__screens.isVisible()) {
        this.__screens.applyScope();
      }
      if (this.__screensPending && this.__managed && this.__managedOf(this.__shownDevices.concat(this.__collapsedManaged)).length) {
        this.__screensPending = false;
        const saved = ankamon.page.Devices.extView("ext:" + ((this._user.ui_prefs || {})["network.planView"] || ""));
        this.__viewButtons.get(saved ? "ext:" + saved.key : "screens").setValue(true);
      }
      if (this.__focusMac) {
        this.__tryFocus(); // bekleyen «Varlıklar'da göster» odağı (bkz. openWith)
      }
    },

    __toggle(id) {
      if (this.__expanded.has(id)) {
        this.__expanded.delete(id);
      } else {
        this.__expanded.add(id);
      }
      this.__keepChecks(() => this.__apply());
    },

    /** Servisler düğmesi (iki durumlu): bütün alt satırları açar / kapatır, durumu kullanıcı tercihine yazar. */
    __setServices(on) {
      this.__servicesOn = on;
      ankamon.page.Base.savePref(this._user, "network.services", on || null);
      const withSub = [...(this.__devices || new Map()).values()].filter(ankamon.page.Network.hasSub);
      this.__expanded = on ? new Set(withSub.map(d => d.id)) : new Set();
      this.__keepChecks(() => this.__apply());
    },

    /** __apply satırları cells dizilerinden yeniden kurar; o anki işaretler kaybolmasın. */
    __keepChecks(fn) {
      const checked = new Set(this.__checkedDevices().map(d => d.id));
      (this.__rows || []).forEach(r => { r.cells[1] = checked.has(r.device.id); });
      fn();
    },

    /** Alt satırlar işaretlenemez; işaret sayısına göre düğmeler güncellenir. */
    __onDataChanged() {
      if (this.__fixingChecks) {
        return;
      }
      this.__fixingChecks = true;
      try {
        for (let row = 0; row < this.__model.getRowCount(); row++) {
          if (typeof this.__model.getValue(0, row) !== "number" && this.__model.getValue(1, row)) {
            this.__model.setValue(1, row, false);
          }
        }
      } finally {
        this.__fixingChecks = false;
      }
      this.__updateActionState();
    },

    __checkedDevices() {
      if (!this.__table || !this.__devices) {
        return [];
      }
      return this._checkedIds(this.__table).filter(id => typeof id === "number")
        .map(id => this.__devices.get(id)).filter(Boolean);
    },

    /** Ekranlar görünümü açık mı (gömülü page.Devices görünür). */
    __screensShown() {
      return this.__screensOn;
    },

    /**
     * «Grup oluştur»un varlıkları (kullanıcı isteği 2026-12-12): Liste görünümünde grid'de işaretliler; Ekranlar görünümünde
     * kutucuklarda seçili ekranlar — cihaz kayıtlarının Varlıklar'daki karşılığı (aynı cihaz kaydına bağlı varlık).
     */
    __groupSource() {
      if (!this.__screensShown() || !this.__devices) {
        return this.__checkedDevices();
      }
      const picked = new Set(this.__screens.getCheckedDeviceIds());
      return [...this.__devices.values()].filter(d => {
        const b = this.__managedFor(d);
        return !!b && picked.has(b.id);
      });
    },

    /** Servisler: Ekranlar görünümünde anlamsız (alt satırlar listeye ait) — düğme kapalı. */
    __syncServicesButton() {
      if (this.__servicesButton) {
        const off = this.__screensShown() || !this.__listModes.isTable();
        this.__servicesButton.setEnabled(!off);
        this.__servicesButton.setToolTipText(off ? "Servisler yalnız Liste ▸ Ayrıntılar görünümünde kullanılır (port/servis alt satırları tablodadır)."
          : this.__servicesButton.getUserData("ankamon.assetTool").tip);
      }
    },

    __updateActionState() {
      const count = this.__checkedDevices().length;
      if (this.__groupButton) {
        // Ekranlar görünümünde sayı, o görünümde seçili ekranlardır (kutucuk seçimi); grup onlardan kurulur.
        const picked = this.__screensShown() ? this.__groupSource().length : count;
        this.__assetBar.setToolLabel(this.__groupButton, picked ? `Grup oluştur (${picked})` : "Grup oluştur");
      }
      // "İstemcileri onayla": onay bekleyen istemci varken görünür, sayı rozetiyle. Bekleyen yokken yalnız reddedilmiş bir satır
      // işaretliyse çıkar, sayısız (kullanıcı isteği 2026-12-25: reddedilene sonradan onay verilebilsin); yoksa gizli.
      if (this.__approveButton) {
        const pending = this.__pendingClients().length;
        if (pending || (count && this.__enrollItems(this.__checkedDevices()).length)) {
          this.__approveButton.show();
          this.__assetBar.setToolLabel(this.__approveButton, pending ? `İstemcileri onayla (${pending})` : "İstemcileri onayla");
        } else {
          this.__approveButton.exclude();
        }
      }
      if (this.__actionBar) {
        this.__actionBar.refresh();
      }
    },

    /** Onay bekleyen istekler (reddedilenler sayılmaz) — «İstemcileri onayla»nın sayısı. */
    __pendingClients() {
      return this.__devices ? this.__enrollItems(Array.from(this.__devices.values())).filter(item => !item.rejected) : [];
    },

    /**
     * İşaretli (varsa yalnız onlar, yoksa onay bekleyenlerin tümü) istemcileri onaylama / reddetme penceresi
     * (ui.network.ClientApprovalDialog). Karardan sonra liste tazelenir; onaylanan cihazlar "Evet (anahtar)" olur.
     */
    async __approveClients() {
      const checked = this.__enrollItems(this.__checkedDevices());
      const list = checked.length ? checked : this.__pendingClients();
      if (!list.length) {
        ankamon.ui.Dialog.alert("Onay bekleyen istemci yok.");
        return;
      }
      const marked = new Set(this.__checkedDevices().filter(d => this.__enrollItem(d)).map(d => d.id));
      if (await ankamon.ui.network.ClientApprovalDialog.open(list, this) && !this.isDisposed()) {
        // Karar verilen satırların işareti kalkar: reddedilen satır işaretli kalınca düğme araç çubuğunda dururdu.
        for (let row = 0; row < this.__model.getRowCount(); row++) {
          if (this.__model.getValue(1, row) && marked.has(this.__model.getValue(0, row))) {
            this.__model.setValue(1, row, false);
          }
        }
        await this._refresh();
      }
    },

    /** Tarayıcı durumu + sürüm; sürüm değiştiyse listeyi hemen tazeler. Sayfa görünmüyorsa çalışmaz. */
    async __pollState() {
      const every = this.isSeeable() && !document.hidden ? ankamon.ui.desktop.Cover.rate(this) : 0; // masaüstünde öndeki değilse seyrek
      if (this.__polling || !every || ++this.__polls % every) {
        return;
      }
      this.__polling = true;
      try {
        const st = await ankamon.io.Api.get("/network/state");
        this.__showState(st);
        if (st.version !== this.__version || Date.now() - this.__loadedAt > ankamon.page.Network.LIST_MS) {
          await this._refresh();
        }
      } catch (e) {
        // geçici ağ/oturum hatası: bir sonraki yoklamada yeniden denenir
      } finally {
        this.__polling = false;
      }
    },

    __showState(st) {
      // Durum metni alt çubuktaki panelde; burada yalnız yoklama hızı (tarama sürerken liste daha sık tazelenir).
      const s = ankamon.ui.network.Ops.status(st.state, st.now || Date.now() / 1000);
      const ms = s.sweepPct === null ? ankamon.page.Network.STATE_MS : ankamon.page.Network.STATE_FAST_MS;
      if (this.__timer && this.__timer.getInterval() !== ms) {
        this.__timer.setInterval(ms);
      }
    },

    __single(handler) {
      const devices = this.__checkedDevices();
      if (devices.length !== 1) {
        ankamon.ui.Dialog.alert("Önce listeden tek bir cihazı işaretleyin.");
        return;
      }
      handler(devices[0]);
    },

    __withSome(handler, devices = this.__checkedDevices()) {
      if (!devices.length) {
        ankamon.ui.Dialog.alert(this.__screensShown() ? "Önce bir ya da daha fazla ekran seçin."
          : "Önce bir ya da daha fazla cihaz işaretleyin.");
        return;
      }
      handler(devices);
    },

    async __edit(device) {
      if (device) {
        this.__showDetails(device); // düzenleme Cihaz ayrıntıları penceresinde
        return;
      }
      const networks = (this.__networks || []).filter(n => n.attached || (device && n.id === device.network_id));
      if (!device && !networks.length) {
        ankamon.ui.Dialog.alert("Henüz bağlı bir ağ yok; cihaz eklenecek ağ bulunamadı.");
        return;
      }
      if (await ankamon.ui.network.Ops.edit(device, networks, this.__networkId)) {
        this.refresh();
      }
    },

    /** Tek varlık: Cihaz ayrıntıları; birden çok: toplu düzenleme. */
    __editMany(devices) {
      if (devices.length === 1) {
        this.__showDetails(devices[0]);
        return;
      }
      ankamon.ui.network.DeviceBulkEdit.open({ assets: devices, user: this._user, onSaved: () => this.refresh() });
    },

    /** «Sil» maddesi (ui.network.AssetRemovalWindow); silinince işaretler kalkar ve liste tazelenir. */
    __removeButton(devices) {
      return ankamon.ui.network.AssetRemovalWindow.menuButton(devices, this._user, () => {
        this._checkAll(this.__table, false);
        this.refresh();
      }, this.__groups);
    },

    /**
     * "Grup oluştur": ad ve otomatik üyelik kuralları sorulur, işaretli varlıklarla grup kurulur ve sol menüde o grup açılır.
     * Aşamalar modal günlük penceresinde yüzdelik ilerleme çubuğu, süren aşamanın açıklaması ve satır satır sonuçlarla görünür;
     * başarıda pencere birkaç saniye sonra solup kapanır, hata olursa açık kalır (ui.network.GroupBuildLog — kullanıcı isteği
     * 2026-11-24, yüzde 2026-12-09). Her aşama ayrı istektir: kurallar ya da yetkiler yazılamazsa grup yine kurulmuş olur ve
     * günlük bunu söyler (Grup ▾ ▸ Otomatik üyelik… / Kullanıcılar'dan tamamlanabilir).
     * Aynı adla silinmiş grupta yetkisi olan kullanıcılar varsa (yönetici) yetkilerin yeni gruba tanımlanması sorulur
     * (kullanıcı isteği 2026-12-09; NetDeviceGroupsApi::lostGrants).
     */
    /**
     * Grup oluştur (araç çubuğu, sağ menü ▸ Grup ▸ Gruba ekle ▸ Yeni grup…) ya da parent verilince o kök grubun alt grubu (Grup ▾ ▸
     * İşaretlilerden alt grup oluştur…, kullanıcı isteği 2026-12-10; göç 095 — yalnız bir düzey). Alt grubun üyeleri bağımsızdır:
     * varlıklar üst grupta da kalır.
     */
    async __createGroup(devices, parent = null) {
      const answer = await this.__askGroupName(devices, parent);
      if (!answer) {
        return;
      }
      const { name, rules, lostGrants } = answer;
      const Rules = ankamon.ui.network.GroupAutoRules;
      const stages = 3 + (rules ? 1 : 0) + (lostGrants ? 1 : 0);
      const log = new ankamon.ui.network.GroupBuildLog(parent ? `Alt grup oluşturuluyor: ${parent.name} / ${name}`
        : `Grup oluşturuluyor: ${name}`, stages);
      const managed = this.__managedOf(devices).length;
      log.info(`${devices.length} varlık seçili` + (this.__managed ? `; ${managed} tanesinin cihaz kaydı var (yönetilebilir), ` +
        `${devices.length - managed} tanesi pasif üye olacak` : ""));
      let res = null;
      try {
        res = await log.step(`Grup kaydı ve ${devices.length} varlık üyeliği yazılıyor`,
          () => ankamon.io.Api.post("/network/groups", Object.assign({ name, ids: devices.map(d => d.id) },
            parent ? { parent_id: parent.id } : {})),
          r => `grup no ${r.id}`,
          "Grup adı kaydediliyor ve işaretli varlıklar gruba üye yapılıyor. Varlıklar Varlıklar'da kalır; grup yalnız onlara bağlantıdır.");
        this._checkAll(this.__table, false);
      } catch (e) {
        log.fail("Grup oluşturulamadı. Ayrıntı yukarıdaki kırmızı satırda.");
        return;
      }
      const problems = [];
      if (rules) {
        try {
          await log.step("Otomatik üyelik kuralları uygulanıyor",
            () => ankamon.io.Api.patch("/network/groups/" + res.id, { auto: rules }),
            r => (r.auto_added > 0 ? `kurala uyan ${r.auto_added} varlık daha eklendi` : "şu an kurala uyan başka varlık yok"),
            (rules.vendors && rules.type_rule ? "Marka ve türü tutan varlıklar" : rules.vendors ? "Aynı markadaki varlıklar"
              : "Aynı türdeki varlıklar") + " aranıp gruba ekleniyor; bundan sonra ağda bulunan ya da türü değiştirilen varlıklar " +
            "da kendiliğinden eklenecek.");
        } catch (e) {
          problems.push("otomatik üyelik kuralları yazılamadı (Grup ▾ ▸ Otomatik üyelik… ile yeniden deneyin)");
        }
      }
      if (lostGrants) {
        try {
          await log.step(lostGrants.restore ? `${lostGrants.users.length} kullanıcıya önceki yetkileri geri veriliyor`
            : "Önceki yetkiler unutuluyor",
          () => ankamon.io.Api.patch("/network/groups/" + res.id, { lost_grants: lostGrants.restore ? "restore" : "forget" }),
          r => (lostGrants.restore ? `${r.grants_restored} kullanıcının yetkisi tanımlandı` : "bir daha sorulmayacak"),
          lostGrants.restore ? "Aynı adla silinmiş gruptaki Okuma / Yönetme / Değiştirme yetkileri aynı düzeylerle bu gruba yazılıyor."
            : "Silinmiş gruptaki yetkiler yeni gruba verilmiyor; kayıtları siliniyor.");
        } catch (e) {
          problems.push("önceki yetkiler geri verilemedi (Kullanıcılar'dan elle verilebilir)");
        }
      }
      try {
        const group = await log.step("Gruplar yeniden okunuyor, sol menü güncelleniyor",
          async () => (await this.__loadGroups()).find(g => g.id === res.id),
          g => (g ? `${g.members.length} üye` : "grup listede görünmedi"),
          "Grup listesi sunucudan yeniden alınıyor; sol menüde grubun düğümü ve altındaki sayfalar kuruluyor.");
        if (group && !Rules.ofGroup(group) && group.members.length !== devices.length) {
          log.info(`Uyarı: ${devices.length} varlık gönderildi, grupta ${group.members.length} üye var ` +
            "(bu arada silinmiş varlıklar olabilir).");
        }
        await log.step("Grup sayfası açılıyor", async () => {
          qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, { page: "network", group: res.id });
        }, null, "Varlıklar grubun üyeleriyle süzülerek açılıyor.");
      } catch (e) {
        problems.push("grup kuruldu ama sayfası açılamadı (sol menüden açılabilir)");
      }
      const made = parent ? `«${name}» alt grubu «${parent.name}» grubunun altında` : `«${name}» grubu`;
      if (problems.length) {
        log.fail(`${made} oluşturuldu, ancak ${problems.join("; ")}.`);
      } else {
        log.finish(`${made} oluşturuldu.`);
      }
    },

    /**
     * Aynı adla silinmiş grupta yetkisi olan kullanıcılar (yalnız yönetici; NetDeviceGroupsApi::lostGrants). Varsa yetkilerin
     * yeni gruba tanımlanması sorulur. @return {Promise<Map|null>} {restore: Boolean, users} ya da null (soru yok / okunamadı)
     */
    async __askLostGrants(name, parent = null) {
      if (!this.__canRestoreGrants) {
        return null;
      }
      let users = [];
      try {
        // Alt grupta arşiv adı «Üst / Alt» (göç 095): sunucu parent_id ile kurar.
        users = (await ankamon.io.Api.get("/network/groups/lost-grants?name=" + encodeURIComponent(name) +
          (parent ? "&parent_id=" + parent.id : ""))).users || [];
      } catch (e) {
        return null;
      }
      if (!users.length) {
        return null;
      }
      const esc = qx.bom.String.escape;
      const LEVELS = { 1: "Okuma", 2: "Yönetme", 3: "Değiştirme" };
      const list = users.slice(0, 12).map(u => `<li><b>${esc(u.username)}</b>${u.full_name ? " (" + esc(u.full_name) + ")" : ""} — ` +
        `${LEVELS[u.level] || u.level}${u.is_active ? "" : " · hesap pasif"}</li>`).join("") +
        (users.length > 12 ? `<li>… ve ${users.length - 12} kullanıcı daha</li>` : "");
      const shown = parent ? `${parent.name} / ${name}` : name;
      const restore = await ankamon.ui.Dialog.confirm(`Daha önce <b>${esc(shown)}</b> adlı bir grup vardı ve silindi. O grupta yetkisi ` +
        `olan <b>${users.length}</b> kullanıcı grubun silinmesiyle bu yetkiyi kaybetti:<ul style="margin:4px 0 4px 18px;padding:0">` +
        list + "</ul>Bu kullanıcılara yeni grupta aynı yetkiler tanımlansın mı? «Vazgeç» derseniz yetkiler verilmez ve bir daha " +
        "sorulmaz; Kullanıcılar'dan elle verebilirsiniz.", "Aynı yetkileri tanımla");
      return { restore, users };
    },

    /**
     * Grup oluştur penceresi: grup adı + otomatik üyelik kuralları (işaretlilerin hepsi aynı türdeyse markaya ve/veya türe göre;
     * hepsi tek markadansa markaya göre — kullanıcı isteği 2026-12-09, ui.network.GroupAutoRules). Oluştur'a basılınca aynı adla
     * silinmiş grubun yetkileri sorulur.
     * @return {Promise<Map|null>} {name, rules (kural ya da null), lostGrants ({restore, users} ya da null)} / vazgeçilince null
     */
    __askGroupName(devices, parent = null) {
      return new Promise(resolve => {
        const win = ankamon.ui.Dialog.window(parent ? "Alt grup oluştur" : "Grup oluştur", 500);
        let answer = null;
        win.add(new qx.ui.basic.Label(parent
          ? `<b>${qx.bom.String.escape(parent.name)}</b> grubunun altında, işaretli <b>${devices.length}</b> varlıktan alt grup ` +
            "oluşturulacak (varlıklar bu grupta da kalır; alt grubun altına grup açılamaz). Alt grup adı:"
          : `İşaretli <b>${devices.length}</b> varlıktan grup oluşturulacak. Grup adı:`)
          .set({ rich: true, wrap: true }));
        const field = new qx.ui.form.TextField("");
        win.add(field);
        const rules = this.__canAutoRules !== false ? ankamon.ui.network.GroupAutoRules.build(win, {
          members: devices, all: this.__devices ? this.__devices.values() : [] }) : null;
        const cancel = new qx.ui.form.Button("Vazgeç");
        const ok = new qx.ui.form.Button("Oluştur");
        let busy = false;
        const accept = async () => {
          const name = (field.getValue() || "").trim();
          if (!name) {
            field.focus();
            return;
          }
          if (busy) {
            return;
          }
          busy = true;
          ok.setEnabled(false);
          const lostGrants = await this.__askLostGrants(name, parent);
          busy = false;
          ok.setEnabled(true);
          answer = { name, rules: rules ? rules.get() : null, lostGrants };
          win.close();
        };
        cancel.addListener("execute", () => win.close());
        ok.addListener("execute", accept);
        field.addListener("keypress", e => {
          if (e.getKeyIdentifier() === "Enter") {
            accept();
          }
        });
        win.addListener("close", () => resolve(answer));
        ankamon.ui.Dialog.buttons(win, [cancel, ok]);
        // open()'dan önce: "appear" open() içinde eşzamanlı tetiklenir (bkz. ui.profile.ProfileWindow.open).
        win.addListenerOnce("appear", () => field.focus());
        win.open();
      });
    },

    /**
     * Grup ▾ ▸ Otomatik üyelik…: grubun markaya ve/veya türe göre otomatik üyelik kurallarını açar, değiştirir ya da kapatır
     * (kullanıcı isteği 2026-12-07, 2026-12-09; ui.network.GroupAutoRules, göç 092).
     */
    async __editAutoRules(group) {
      const members = group.members.map(id => this.__devices && this.__devices.get(id)).filter(Boolean);
      const rules = await ankamon.ui.network.GroupAutoRules.ask(group, members, this.__devices ? this.__devices.values() : [],
        this.__canAutoRules !== false);
      if (rules === undefined) {
        return;
      }
      try {
        await ankamon.io.Api.patch("/network/groups/" + group.id, { auto: rules });
        await this.__loadGroups();
        this.__keepChecks(() => this.__apply());
        this.__updateNote();
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    /** Varlıkları gruba ekler (sağ menü ▸ Grup ▸ Gruba ekle) ya da çıkarır. */
    async __changeMembers(group, devices, remove) {
      try {
        await ankamon.io.Api.patch("/network/groups/" + group.id, { [remove ? "remove" : "add"]: devices.map(d => d.id) });
        if (remove) {
          this._checkAll(this.__table, false);
        }
        await this.__loadGroups();
        this.__keepChecks(() => this.__apply());
        this.__updateNote();
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    /**
     * Varlıkları üye oldukları bütün gruplardan çıkarır (sağ menü ▸ Grup ▸ Gruptan çıkar ▸ Bütün gruplarından çıkar): grup başına
     * bir PATCH; hata veren grup yazılır, ötekiler yine çıkarılır. Varlıklar Varlıklar'da kalır.
     */
    async __leaveGroups(groups, devices) {
      const names = groups.map(g => "<b>" + qx.bom.String.escape(this.__groupLabel(g)) + "</b>").join(", ");
      const what = devices.length > 1 ? `Seçili ${devices.length} varlık` : `<b>${qx.bom.String.escape(ankamon.ui.network.Ops.deviceName(devices[0]))}</b>`;
      const autos = groups.filter(g => ankamon.ui.network.GroupAutoRules.ofGroup(g)).map(g => "<b>" + qx.bom.String.escape(this.__groupLabel(g)) + "</b>");
      if (!await ankamon.ui.Dialog.confirm(`${what} şu gruplardan çıkarılsın mı?<br>${names}<br><br>` +
        "Varlıklar Varlıklar'da kalır; yalnız grup üyelikleri silinir." +
        (autos.length ? `<br>Otomatik üyeliği açık ${autos.join(", ")} grubu çıkarılan varlıkları bir daha kendiliğinden eklemez.` : ""),
      "Bütün gruplarından çıkar")) {
        return;
      }
      const errors = [];
      for (const g of groups) {
        try {
          await ankamon.io.Api.patch("/network/groups/" + g.id, { remove: devices.filter(d => g.members.includes(d.id)).map(d => d.id) });
        } catch (e) {
          errors.push(this.__groupLabel(g) + ": " + e.message);
        }
      }
      this._checkAll(this.__table, false);
      await this.__loadGroups().catch(() => {});
      this.__keepChecks(() => this.__apply());
      this.__updateNote();
      if (errors.length) {
        ankamon.ui.Dialog.alert("Şu gruplardan çıkarılamadı:<br>" + qx.bom.String.escape(errors.join("\n")).replace(/\n/g, "<br>"));
      }
    },

    async __renameGroup(group) {
      const name = await ankamon.ui.Dialog.prompt("Grubun yeni adı:", group.name, "Kaydet", "Grubu yeniden adlandır");
      if (!name || name === group.name) {
        return;
      }
      try {
        await ankamon.io.Api.patch("/network/groups/" + group.id, { name });
        await this.__loadGroups();
        this.__updateNote();
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    async __deleteGroup(group) {
      const esc = qx.bom.String.escape;
      // Üst grup silinince alt grupları da silinir (göç 095, CASCADE): onaydan önce adlarıyla söylenir.
      const subs = this.__subgroupsOf(group);
      const sure = await ankamon.ui.Dialog.confirm(`<b>${esc(this.__groupLabel(group))}</b> ${group.parent_id ? "alt grubu" : "grubu"} ` +
        `silinsin mi?<br>Gruptaki ${group.members.length} varlık Varlıklar'da kalır; yalnız grup kaldırılır.` +
        (subs.length ? `<br><span style="color:#c5221f">Alt grupları da silinir: ${subs.map(s => "<b>" + esc(s.name) + "</b>").join(", ")} ` +
          "(üyeleri Varlıklar'da kalır).</span>" : ""), "Grubu sil");
      if (!sure) {
        return;
      }
      try {
        await ankamon.io.Api.del("/network/groups/" + group.id);
        // Alt grup silindiyse üst grubu açılır (kullanıcı isteği 2026-12-28), kök grup silindiyse Tüm Varlıklar.
        const parent = group.parent_id && this.__groups.some(g => g.id === group.parent_id) ? group.parent_id : 0;
        qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, { page: "network", group: parent });
        await this.__loadGroups();
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    /** «Yeni grup oluştur…» (kullanıcı isteği 2026-12-28): işaretli/seçili varlıklardan bağımsız grup (SubgroupCreateWindow). */
    __addNewGroupItem(menu) {
      const fresh = ankamon.ui.network.SubgroupCreateWindow.newButton(this.__groupId || 0, this._user);
      if (fresh) {
        menu.add(fresh);
      }
    },

    /** Grup görünümündeki "Grup ▾" düğmesinin menüsü. */
    __openGroupMenu(button) {
      const group = this.__currentGroup();
      if (!group) {
        return;
      }
      const menu = new qx.ui.menu.Menu();
      const checked = this.__checkedDevices();
      const add = (label, handler, enabled = true) => {
        const item = new qx.ui.menu.Button(label);
        item.setEnabled(enabled);
        item.addListener("execute", handler);
        menu.add(item);
      };
      // İşaretlileri gruptan çıkarma «Grup oluştur ▸ Gruptan çıkar»da (kullanıcı isteği 2026-12-13).
      // Alt grup (kullanıcı isteği 2026-12-10, göç 095): işaretli varlıklardan bu grubun altında alt grup. Yalnız bir düzey — alt
      // grubun görünümünde madde kapalı, nedeni ipucunda.
      const sub = new qx.ui.menu.Button(`İşaretlilerden alt grup oluştur…${checked.length ? ` (${checked.length})` : ""}`);
      // Grupta Değiştirme yetkisi yoksa (kısıtlı kullanıcı, göç 103) kapalı — neden ipucunda (ui.network.SubgroupCreateWindow).
      const blocked = ankamon.ui.network.SubgroupCreateWindow.blockedReason(group);
      sub.setEnabled(!blocked && checked.length > 0);
      sub.setShowToolTipWhenDisabled(true);
      sub.setToolTipText(blocked ? blocked
        : checked.length ?`İşaretli ${checked.length} varlıktan «${group.name}» grubunun altında alt grup kurar; sol menüde bu grubun ` +
          "altında, kendi ekranıyla (Cihazlar, Oturumlar, Sensörler) görünür. Varlıklar bu grupta da kalır."
          : "Önce alt gruba girecek varlıkları işaretleyin.");
      sub.addListener("execute", () => this.__createGroup(checked, group));
      menu.add(sub);
      // Otomatik üyelik… (kullanıcı isteği 2026-12-07, 2026-12-09): markaya ve/veya türe göre kuralları açan pencere; açıkken
      // her zaman kapatılabilir. Kısıtlı kullanıcı açamaz (kapsam genişler) — pencere bunu söyler.
      const Rules = ankamon.ui.network.GroupAutoRules;
      const shortName = Rules.shortName(group);
      const autoItem = new qx.ui.menu.Button(`Otomatik üyelik…${shortName ? ` (açık: ${shortName})` : ""}`);
      autoItem.setEnabled(!!shortName || this.__canAutoRules !== false);
      autoItem.setToolTipText(shortName ? "Açık: " + qx.bom.String.unescape(Rules.summaryHtml(group).replace(/<[^>]+>/g, "")) +
        ". Gruptan elle çıkarılan varlık bir daha eklenmez. Değiştirmek ya da kapatmak için tıklayın."
        : this.__canAutoRules === false ? "Otomatik üyeliği yalnız bütün varlıkları görebilen kullanıcı açabilir."
          : "Aynı markadaki ve/veya aynı türdeki varlıkları (ör. akıllı tahtalar) gruba kendiliğinden ekler; ağda yeni bulunanlar " +
            "da bulundukları an eklenir.");
      autoItem.addListener("execute", () => this.__editAutoRules(group));
      menu.add(autoItem);
      add("Grubu yeniden adlandır…", () => this.__renameGroup(group));
      add("Grubu sil…", () => this.__deleteGroup(group));
      menu.setOpener(button);
      menu.addListenerOnce("disappear", () => qx.event.Timer.once(() => menu.destroy(), null, 0));
      menu.open();
    },

    /**
     * «Gruba ekle ▸» ve «Gruptan çıkar ▸» maddeleri: sağ menüdeki «Grup ▸» ve araç çubuğundaki «Grup oluştur ▾» ortak kullanır.
     * @param count {String} başlıklara eklenen " (n cihaz)" soneki @return {Array} menü maddeleri
     */
    __groupItems(devices, count) {
      const groupMenu = new qx.ui.menu.Menu();
      this.__groupsInMenuOrder().forEach(g => {
        const all = devices.every(d => g.members.includes(d.id));
        const item = new qx.ui.menu.Button(this.__groupLabel(g) + (all ? " ✓" : ""));
        item.setEnabled(!all);
        item.addListener("execute", () => this.__changeMembers(g, devices, false));
        groupMenu.add(item);
      });
      if (this.__groups.length) {
        groupMenu.add(new qx.ui.menu.Separator());
      }
      const fresh = new qx.ui.menu.Button("Yeni grup…");
      fresh.addListener("execute", () => this.__createGroup(devices));
      groupMenu.add(fresh);
      const join = ankamon.ui.DeviceOps.menuButton("⊕", "Gruba ekle" + count, null, groupMenu);
      // Gruptan çıkar ▸ (kullanıcı isteği 2026-12-07 — Gruba ekle'nin tersi, Tüm Varlıklar'da da): seçili varlıklardan en az
      // birinin üyesi olduğu gruplar (grup görünümündeyken o grup en üstte); birden çok grup varsa "Bütün gruplarından çıkar".
      // Çıkarma bütün açık oturumlara hemen yansır (göç 083 sayacı → ui.network.Ops.MEMBERSHIP_CHANGED).
      const current = this.__currentGroup();
      const holding = this.__groupsInMenuOrder().filter(g => devices.some(d => g.members.includes(d.id)))
        .sort((a, b) => (b === current) - (a === current));
      const leaveMenu = new qx.ui.menu.Menu();
      holding.forEach(g => {
        const n = devices.filter(d => g.members.includes(d.id)).length;
        const item = new qx.ui.menu.Button(this.__groupLabel(g) + (g === current ? " (bu grup)" : "") + (devices.length > 1 ? ` — ${n} üye` : ""));
        item.addListener("execute", () => this.__changeMembers(g, devices.filter(d => g.members.includes(d.id)), true));
        leaveMenu.add(item);
      });
      if (holding.length > 1) {
        leaveMenu.add(new qx.ui.menu.Separator());
        const every = new qx.ui.menu.Button(`Bütün gruplarından çıkar (${holding.length} grup)`);
        every.addListener("execute", () => this.__leaveGroups(holding, devices));
        leaveMenu.add(every);
      }
      const leave = ankamon.ui.DeviceOps.menuButton("⊖", "Gruptan çıkar" + count, null, holding.length ? leaveMenu : null);
      leave.setEnabled(holding.length > 0);
      if (!holding.length) {
        leave.setToolTipText(devices.length > 1 ? "Seçili varlıkların hiçbiri bir grupta değil." : "Bu varlık hiçbir grupta değil.");
      }
      return [join, leave];
    },

    /** «Grup oluştur ▾» düğmesinin menüsü: yeni grup, işaretlileri gruba ekle, gruptan çıkar (kullanıcı isteği 2026-12-13). */
    __openGroupCreateMenu(button) {
      const devices = this.__groupSource();
      const count = devices.length > 1 ? ` (${devices.length} cihaz)` : "";
      const menu = new qx.ui.menu.Menu();
      this.__addNewGroupItem(menu);
      if (devices.length) {
        menu.add(ankamon.ui.DeviceOps.menuButton(ankamon.ui.Shell.GROUP_ICON, "İşaretlilerden yeni grup…" + count, () => this.__createGroup(devices)));
        this.__groupItems(devices, count).forEach(item => menu.add(item));
      } else {
        const none = new qx.ui.menu.Button("İşaretlilerden grup kurmak için önce varlıkları işaretleyin");
        none.setEnabled(false);
        menu.add(none);
      }
      menu.setOpener(button);
      menu.addListenerOnce("disappear", () => qx.event.Timer.once(() => menu.destroy(), null, 0));
      menu.open();
    },

    async __scanServices(devices) {
      await ankamon.ui.network.Ops.scanServices(devices);
      devices.forEach(d => this.__expanded.add(d.id));
      this.__pollState();
    },

    async __scanShares(devices) {
      await ankamon.ui.network.Ops.scanShares(devices);
      devices.forEach(d => this.__expanded.add(d.id));
      this.__pollState();
    },

    /**
     * Cihaz ayrıntıları (çift tıklama, sağ menü, Düzenle — kullanıcı isteği 2026-11-09): düzenle kipinde açılan
     * sekmeli pencere (Genel / Cihaz / Portlar), alt düğme Kaydet — bkz. ui.network.DeviceWindow.
     */
    __showDetails(device) {
      if (device) {
        ankamon.ui.network.DeviceWindow.open({ asset: device, user: this._user, onSaved: () => this.refresh() });
      }
    },

    /**
     * "Ağlar" düğmesinin menüsü: ağ başına alt menü (bkz. ui.network.Ops.networkMenu). Sunucu arabirimlerinin ağları eth0, eth1,
     * eth2… sırasıyla; IP/maskesi hiçbir arabirimin kapsamına girmeyen, ARP ya da DHCP duyumuyla bulunmuş bloklar tek başlığın
     * altında (kullanıcı isteği 2026-12-25).
     */
    __openNetworksMenu(button) {
      const Ops = ankamon.ui.network.Ops;
      const nets = this.__networks || [];
      if (this.__netsMenu) {
        this.__netsMenu.destroy();
      }
      const menu = this.__netsMenu = new qx.ui.menu.Menu();
      // Her ağın solunda kendi renginde ağ simgesi (kullanıcı isteği 2026-12-03): en kalabalık ağ yeşil; Ekranlar
      // kutucuklarındaki ağ simgeleri aynı renkleri kullanır (bkz. Ops.networkColors / colorNetifs).
      const colors = Ops.networkColors(nets);
      // Sunucunun artık bağlı olmadığı ağ (kullanıcı isteği 2026-12-27): madde devre dışı maddelerin soluk rengiyle, simgesi gri
      // çizilir. Alt menüsü yine açılır (ad ver, kayıtlarıyla sil); taranamayacağından «tarama kapalı» yazılmaz.
      const addNet = (target, net) => {
        const label = `${Ops.networkLabel(net)} (${net.online}/${net.devices})` + (net.attached ? "" : " — bağlı değil") +
          (Ops.isInterfaceNetwork(net) ? "" : ` — ${net.source === "dhcp" ? "DHCP" : "ARP"}${net.scan_iface ? `, ${net.scan_iface}` : ""}`) +
          (net.scan_enabled || !net.attached ? "" : " — tarama kapalı");
        const item = ankamon.ui.DeviceOps.menuButton(Ops.networkIcon(net.attached ? colors.get(net.id) : "currentColor"), label, null,
          Ops.networkMenu(net, () => this.refresh()));
        if (!net.attached) {
          ankamon.ui.DeviceOps.fadeMenuButton(item);
        }
        // İpucu: ağ adresi, maske, geçit, sunucunun IP'leri, DHCP ayarları alt alta (kullanıcı isteği 2026-12-23; bkz. Ops.networkTip).
        item.setToolTipText(Ops.networkTip(net));
        target.add(item);
      };
      Ops.sortNetworks(nets.filter(net => Ops.isInterfaceNetwork(net))).forEach(net => addNet(menu, net));
      const heard = nets.filter(net => !Ops.isInterfaceNetwork(net));
      if (heard.length) {
        const sum = key => heard.reduce((total, net) => total + (Number(net[key]) || 0), 0);
        const sub = new qx.ui.menu.Menu();
        Ops.sortNetworks(heard).forEach(net => addNet(sub, net));
        const parent = ankamon.ui.DeviceOps.menuButton(Ops.networkIcon(Ops.NET_UNKNOWN_COLOR),
          `Kapsam dışı ağlar — ARP duyumları (${sum("online")}/${sum("devices")})`, null, sub);
        parent.setToolTipText("Sunucunun hiçbir arabiriminin IP/maskesiyle kapsamadığı, kablodaki ARP ya da DHCP trafiğinden bulunan " +
          "adres blokları. Buradaki cihazlar ağda görünür ama sunucudan IP ile ulaşılamayabilir.");
        if (heard.every(net => !net.attached)) {
          ankamon.ui.DeviceOps.fadeMenuButton(parent);
        }
        menu.add(parent);
      }
      // Hız testi (kullanıcı isteği 2026-12-14): ağa değil sunucunun bütün arabirimlerine ait olduğundan ağ listesinin altında.
      if (nets.length) {
        menu.add(new qx.ui.menu.Separator());
      }
      const speed = new qx.ui.menu.Button("⚡ Hız testi…");
      speed.setToolTipText("Sunucunun her arabiriminin bağlantı (L2) hızını ve internet gecikme/indirme/yükleme hızını ölçer");
      speed.addListener("execute", () => ankamon.ui.network.SpeedTestWindow.show());
      menu.add(speed);
      menu.setOpener(button);
      menu.open();
    },

    /**
     * Varlık olmayan yere (boş alan, özet satırı) sağ tık (kullanıcı isteği 2026-12-24): Varlık ekle… (yalnız burada, satır
     * menüsünde yok), Ağı tara, Listeyi tazele (kullanıcı isteği 2026-12-30), Ping, Servisleri tara ve Ağ servislerini
     * göster/gizle. Ping ve tarama işaretli varlıklara, işaretli yoksa listede görünen bütün varlıklara uygulanır;
     * Ağ servislerini göster/gizle araç çubuğundaki «Servisler» düğmesiyle aynıdır (bütün alt satırlar). «İstemci ekle…» araç
     * çubuğundaki «Ekle» düğmesindedir (2026-12-21).
     */
    __emptyMenu() {
      const menu = new qx.ui.menu.Menu();
      const ICON = ankamon.ui.Shell.ICON;
      const add = (icon, label, handler) => menu.add(ankamon.ui.DeviceOps.menuButton(icon, label, handler));
      const checked = this.__checkedDevices();
      const targets = checked.length ? checked : (this.__shownDevices || []);
      const whose = checked.length ? "işaretli" : "listedeki";
      if (this._can("network.manage")) {
        add(ICON.add || "＋", "Varlık ekle…", () => this.__edit(null));
        menu.add(new qx.ui.menu.Separator());
      }
      ankamon.ui.DeviceOps.emptyAreaItems(this._user, () => this.refresh(), () => this.__pollState()).forEach(item => menu.add(item));
      if (this._can("network.manage")) {
        const pingable = targets.filter(ankamon.ui.network.Ops.canReach);
        const scannable = targets.filter(d => !ankamon.ui.network.Ops.visibleOnly(d));
        if (pingable.length) {
          menu.add(new qx.ui.menu.Separator());
          add("⇄", `Ping... (${whose} ${pingable.length} varlık)`, () => ankamon.ui.network.PingWindow.show(pingable));
        }
        if (scannable.length) {
          if (!pingable.length) {
            menu.add(new qx.ui.menu.Separator());
          }
          add("⟳", `Servisleri tara (${whose} ${scannable.length} varlık)`, () => this.__scanServices(scannable));
        }
      }
      if ((this.__devices || new Map()).size) {
        menu.add(new qx.ui.menu.Separator());
        add("▾", this.__servicesOn ? "Ağ servislerini gizle" : "Ağ servislerini göster",
          () => this.__servicesButton.setValue(!this.__servicesOn));
      }
      return menu;
    },

    __rowMenu(device, devices) {
      const menu = new qx.ui.menu.Menu();
      const ICON = ankamon.ui.Shell.ICON;
      const add = (icon, label, handler) => menu.add(ankamon.ui.DeviceOps.menuButton(icon, label, handler));
      const count = devices.length > 1 ? ` (${devices.length} cihaz)` : "";
      // IP isteyen maddeler (kullanıcı isteği 2026-12-25): yalnız görünür varlıklar atlanır, hepsi öyleyse madde kapalıdır.
      const reachable = devices.filter(d => !ankamon.ui.network.Ops.visibleOnly(d));
      const reachCount = reachable.length > 1 ? ` (${reachable.length} cihaz)` : "";
      const addIp = (icon, label, handler, on = reachable.length > 0) => {
        const item = ankamon.ui.DeviceOps.menuButton(icon, label, handler);
        if (!on) {
          item.set({ enabled: false, showToolTipWhenDisabled: true, toolTipText: ankamon.ui.network.Ops.VISIBLE_ONLY_TIP });
        }
        menu.add(item);
      };
      // İstemciyi kaldır… (kullanıcı isteği 2026-12-10): yalnız cihaz kaydı olan (yönetilen istemci) satırlarda; seçimde kaydı olmayan
      // varlıklar atlanır. Ankamon izleri cihazdan kaldırılır, kayıt silinir, varlık standart ağ varlığı olarak kalır.
      const unenroll = this.__managed
        ? ankamon.ui.network.ClientUnenrollWindow.menuButton(this.__managedOf(devices), this._user, () => this.refresh()) : null;
      add(ICON.info, "Cihaz ayrıntıları", () => this.__showDetails(device));
      // Uyandırma (kullanıcı bildirimi 2026-12-29): istemci olsun olmasın seçimdeki kapalı varlıklar.
      if (this.__managed && this._can("devices") && this._can("power")) {
        const managed = this.__managedOf(devices);
        menu.add(ankamon.ui.DeviceOps.wakeButton(managed.concat(this.__passiveOf(devices)), this._user));
        const restart = ankamon.ui.DeviceOps.foreignRebootButton(managed, this._user);
        if (restart) {
          menu.add(restart);
        }
      }
      menu.add(new qx.ui.menu.Separator());
      if (device.services.length || (device.shares && device.shares.length)) {
        // "Ağ servislerini göster/gizle" (kullanıcı isteği 2026-11-26; eski adı "Ayrıntıları göster"): açık port ve paylaşım alt satırları.
        add("▾", this.__expanded.has(device.id) ? "Ağ servislerini gizle" : "Ağ servislerini göster", () => this.__toggle(device.id));
      }
      // NetBIOS/SMB portu açıksa ağ paylaşımlarını tara (ayrı kanal).
      const smb = device.services.some(s => [139, 445].includes(s.port));
      if (smb && this._can("network.manage")) {
        addIp("📁", "Ağ paylaşımlarını tara" + reachCount, () => this.__scanShares(reachable));
      }
      const web = device.services.find(s => s.proto === "tcp" && [80, 443, 8080, 8443].includes(s.port));
      if (web && device.ip) {
        const scheme = [443, 8443].includes(web.port) ? "https" : "http";
        // Aynı ağdaysa yeni sekmede, değilse konteyner vekiliyle pencerede (bkz. ui.network.Ops.openWeb).
        addIp("⇗", `Web arayüzünü aç (${web.port})`, () => ankamon.ui.network.Ops.openWeb(device, web.port, scheme),
          ankamon.ui.network.Ops.canReach(device));
      }
      if (device.ip) {
        add(ICON.copy, "IP adresini kopyala", () => ankamon.util.Clipboard.copy(device.ip));
      }
      add(ICON.copy, "MAC adresini kopyala", () => ankamon.util.Clipboard.copy(device.mac));
      // Eklentinin bu menüye de açtığı grupları (Extensions.addDeviceMenu assetMenu): yalnız yönetilebilir varlıklarda, araç
      // çubuğuyla aynı cihaz kayıtları ve kapsamla (bkz. ui.DeviceOps.assetMenuItems). "Wi-Fi ▸" 2026-12-10'da buraya gelmişti,
      // 2026-12-11'de bütün sağ menülerden kalktı, yalnız araç çubuğunda (kullanıcı isteği — Extensions barOnly).
      const managed = this._can("devices") ? this.__managedOf(devices) : [];
      if (managed.length) {
        const items = ankamon.ui.DeviceOps.assetMenuItems(this.__managedFor(device) || managed[0], managed, this._user,
          { all: () => this.__managedOf([...(this.__devices || new Map()).values()]) });
        if (items.length) {
          // İşletim sistemine göre devre dışı bırakma yalnız bu maddelere (Varlıklar'ın kendi maddelerinin işlev anahtarı yok).
          const box = new qx.ui.menu.Menu();
          items.forEach(item => box.add(item));
          ankamon.ui.devices.Platforms.decorate(box, managed);
          menu.add(new qx.ui.menu.Separator());
          box.getChildren().slice().forEach(item => {
            box.remove(item);
            menu.add(item);
          });
          box.dispose();
        }
      }
      // Eklentilerin düzenleme maddeleri (ör. Demirbaş ▸ «Demirbaş düzenle» — kullanıcı isteği 2026-12-15): «Varlığı düzenle»nin
      // hemen altında; varlığı düzenleme yetkisi olmayan kullanıcıda ayrı bölümde (eklentinin kendi yetkisini eklenti denetler).
      const extEdits = this.__assetEditItems(device, devices);
      if (this._can("network.manage")) {
        menu.add(new qx.ui.menu.Separator());
        const pingable = reachable.filter(d => d.ip);
        if (devices.some(d => d.ip)) {
          addIp("⇄", "Ping..." + (pingable.length > 1 ? ` (${pingable.length} cihaz)` : ""),
            () => ankamon.ui.network.PingWindow.show(pingable), pingable.length > 0);
        }
        addIp("⟳", "Servisleri tara" + reachCount, () => this.__scanServices(reachable));
        // Varlık grupları tek alt menüde (kullanıcı isteği 2026-12-30): Grup ▸ Gruba ekle ▸, Gruptan çıkar ▸, Yeni grup oluştur….
        menu.add(ankamon.ui.DeviceOps.groupMenuButton(this.__groupItems(devices, count)
          .concat([ankamon.ui.network.SubgroupCreateWindow.newButton(this.__groupId || 0, this._user)])));
        // «Düzenle» → «Varlığı düzenle» (kullanıcı isteği 2026-12-15: altındaki eklenti düzenleme maddelerinden ayrılsın).
        add(ICON.edit, "Varlığı düzenle" + count, () => this.__editMany(devices));
        extEdits.forEach(item => menu.add(item));
        [this.__removeButton(devices), unenroll].filter(Boolean).forEach(item => menu.add(item));
        // «Varlık ekle…» satır menüsünde yok, boş alana sağ tıkla açılan menüde (kullanıcı isteği 2026-12-30 — bkz. __emptyMenu).
      } else {
        const rest = [...extEdits, this.__removeButton(devices), unenroll].filter(Boolean);
        if (rest.length) {
          menu.add(new qx.ui.menu.Separator());
          rest.forEach(item => menu.add(item));
        }
      }
      // «İstemci ekle…» sağ menüden kalktı (kullanıcı isteği 2026-12-21): araç çubuğundaki «Ekle» düğmesinde.
      return menu;
    },

    /**
     * Eklentilerin Varlıklar düzenleme maddeleri (ankamon.ext.Extensions.addAssetEditAction): sağ tıklanan varlık için; çoklu
     * seçimde etikete o varlığın adı eklenir. Eklentiye varlık satırı ve — varsa — cihaz kaydı verilir. «multi» maddesi seçili
     * varlıkların tümüne uygulanır (kullanıcı isteği 2026-12-30).
     */
    __assetEditItems(asset, assets) {
      const actions = ankamon.ext.Extensions.assetEditActions();
      if (!actions.length) {
        return [];
      }
      const name = ankamon.ui.network.Ops.deviceName(asset) || asset.ip || asset.mac;
      const suffix = multi => (assets.length < 2 ? "" : multi ? ` (${assets.length} cihaz)` : ` (${name})`);
      return actions.map(a => {
        const item = ankamon.ui.DeviceOps.menuButton(a.icon || ankamon.ui.Shell.ICON.edit, a.label + suffix(a.multi), async () => {
          try {
            await a.run({ asset, device: this.__managedFor(asset), user: this._user, refresh: () => this.refresh(),
              ...(a.multi ? { assets: assets.map(d => ({ asset: d, device: this.__managedFor(d) })) } : {}) });
          } catch (e) {
            ankamon.ui.Dialog.error(e);
          }
        });
        if (a.hint) {
          item.setToolTipText(a.hint);
        }
        return item;
      });
    }
  }
});
