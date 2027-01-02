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
 * Cihaz envanteri: durum, anlık göstergeler, satır başı onay kutularıyla çoklu seçim, durum + sütun
 * bazlı süzme ve cihaz işlemleri. Eski "Uzaktan işlemler" sayfasının işlevi buraya taşındı
 * ("Komut çalıştır" — hazır işlem ve serbest komutu aynı pencerede sunar).
 *
 * Yenilenme: sayfa her açıldığında (activate) + arka planda REFRESH_MS'de bir kendiliğinden.
 *
 * "online" gecikmesi iki ayrı yoldan beslenir (bkz. DevicesApi::FROM):
 *   - Log: rsyslog bir satırı logs tablosuna yazdığı anda (worker'ı beklemeden) cihaz "çevrimiçi"
 *     sayılır — API, son 2 dakikadaki logu burada canlı sorgular. Gecikme ≈ REFRESH_MS (bu sayfa).
 *   - Yoklama (SSH/sensör portu): worker/tasks/device_status, log göndermeyen ama erişilebilen
 *     cihazları STATUS_TICK_SECONDS'ta bir (varsayılan 10 sn) yoklar; çevrimdışıya dönüş,
 *     titremeyi önlemek için üst üste 2 başarısız yoklama ister (bkz. device_status.py).
 * Yeni bir cihazın burada görünmesi (henüz kayıtlı değilse) ayrıca tasks/devices_from_logs'un
 * WORKER_TICK_SECONDS'ta (varsayılan 60 sn) bir çalışmasını gerektirir — bu yalnız ilk kayıt içindir,
 * var olan cihazın çevrimiçi/çevrimdışı durumu yukarıdaki iki yoldan çok daha hızlı yansır.
 *
 * "Web terminal": üst araç çubuğunda düğmesi yok, yalnız satır sağ menüsünden açılır (bkz. __rowMenu).
 * O satır işaretli ÇOKLU seçimin bir parçasıysa hepsi için ortak bir pencerede yan yana
 * panolar (toplu komut yazılabilen) çoklu terminal açılır (DeviceOps.webshellMulti — bkz. /multishell/);
 * değilse yalnız o cihazın tekli terminali (DeviceOps.webshell) açılır — ikisi de aynı pencere
 * deseniyle (DeviceOps.__terminalWindow), yeni sekme YOKTUR.
 */
qx.Class.define("ankamon.page.Devices", {
  extend: ankamon.page.Base,

  /**
   * @param user {Map} oturum kullanıcısı
   * @param embed {Map?} Ağ ▸ Varlıklar'ın ekran görünümü bu sayfayı gömer (kullanıcı isteği 2026-12-11 — kod kopyalanmaz):
   *   {barHost: araç çubuğunun ekleneceği kap, counts: () → araç çubuğundaki sayılar (Varlıklar'ın listesinden), assets: () → {rank: Map(cihaz kaydı → Varlıklar'daki sırası), sorted: sütunla sıralı mı,
   *   live: ölçüm sütunuyla mı sıralı (o zaman rank varsayılan sıradır, sorted false)},
   *   modes: Varlıklar'ın görünüm biçimleri (ui.network.AssetViewModes; «Liste» menüsü), onList: () → menüden biçim seçildi, onSelect: () → kutucuk seçimi değişti (Varlıklar'ın «Grup oluştur» düğmesi sayıyı gösterir)}
   */
  construct(user, embed = null) {
    super(user, "Cihazlar"); // başlık gösterilmez (page.Base); sayfa her varlık grubunun cihaz listesidir
    this.__embed = embed;
    this.__whoamiState = ankamon.page.Devices.TILE_STATES;
    // Üstteki düğme satırı (Yenile, Tümünü işaretle, İşaretleri kaldır, Ekle, Düzenle, Sil, Komut çalıştır,
    // Yansıt, Kapat, Uyandır) kaldırıldı (kullanıcı isteği): hepsi satır/kutucuk sağ menüsünde (bkz.
    // __rowMenu — işaretleme orada; «Varlık ekle…» araç çubuğunun Varlık düğmesinde ve boş alanın sağ menüsünde); sayfa REFRESH_MS'de bir kendiliğinden yenilenir.
    this._actions.exclude();

    // Sütun tanımları: hem tabloya hem de her sütunun altındaki süzgeç kutusuna aynı dizi verilir.
    // Başlıklar kısa (kullanıcı isteği; ör. üç ayrı "Disk" sütunu); "hint" tam adı verir — sütun
    // gizleme menüsünde ve süzgeç ipucunda o görünür (bkz. Base _createTable/_addColumnFilters).
    // live: değeri her ölçümde değişen sütun; liste ona göre sıralansa da Ekranlar kutucukları yer değiştirmez (kullanıcı
    // isteği 2026-12-23; bkz. __syncShownOrder). Eklenti sütunu da (addDeviceColumn) aynı bayrağı verebilir.
    this.__columns = [
      // KALICI KURAL (kullanıcı 2026-11-10): Durum = ağda canlı mı (Varlıklar'la aynı); SSH erişimi ayrı "Yönetilebilir".
      { id: "status", label: "Durum", width: 100, hint: "Çevrimiçi: cihaz ağda canlı (Varlıklar'daki durumla aynı — ağ taraması görüyor ya da uzaktan yönetim bağlantısı yanıt veriyor). Kapalı: ağda görülmüyor." },
      { id: "manageable", label: "Yönetilebilir", width: 120, choices: true, hint: ankamon.page.Devices.MANAGEABLE_HINT },
      // İstemci sürümü (kullanıcı isteği 2026-12-27; 2026-12-22'den beri en sonda ve gizli «Kurulum sürümü» idi): cihazı Ankamon
      // istemcisi yapan kurulum betiğinin sürümü. Kimliği yeni: eski kimlik (enroll_version) kullanıcıların gizli listesinde.
      { id: "client_version", label: "İstemci sürümü", width: 115, choices: true, hint: ankamon.page.Devices.CLIENT_VERSION_HINT },
      { id: "name", label: "Takma ad / Ad" },
      { id: "hostname", label: "Bilgisayar adı", width: 150 },
      { id: "ip", label: "IP", width: 120 },
      // Kablolu MAC: kablolu ağ kartının MAC'i (devices.mac — cihazın kimliği, uzaktan uyandırma, ağ taraması).
      // Kablosuz MAC: Wi-Fi kartının kalıcı (fabrika) MAC'i (devices.wifi_mac, göç 043 — worker oturum yoklaması
      // yazar; NetworkManager'ın taramadaki rastgele adresi değil).
      { id: "mac", label: "Kablolu MAC", hint: "Kablolu ağ kartının MAC adresi (uzaktan uyandırma bununla)", width: 140 },
      { id: "wifi_mac", label: "Kablosuz MAC", hint: "Wi-Fi kartının kalıcı (fabrika) MAC adresi", width: 140 },
      // İşletim sistemi ailesi + adı (göç 052; kullanıcı isteği 2026-11-12): işlevler buna göre seçilir (platforms/README.md).
      { id: "os", label: "İşletim sistemi", hint: "Cihazın işletim sistemi — sağ menü ve araç çubuğu işlevleri buna göre uygulanır (Düzenle ▸ İşletim sistemi ile değiştirilebilir)", width: 170 },
      // Anlık oturum (bkz. worker executor/session_probe.py — 30 sn'de bir SSH ile yoklanır; Oturum aç/
      // kapat/sorgula sonuçları da hemen yazar): kullanıcı adı, "(kilitli)" ya da "Oturum kapalı".
      { id: "session", label: "Oturum", width: 140 },
      // Wi-Fi kartı etkin mi (bkz. ui.FactsView.wifiStatus — Bilgi kartıyla aynı kural). Donanım
      // bilgisiyle birlikte toplanır; Wi-Fi aç/kapat işlemi sonrası runner hemen günceller.
      { id: "wifi", label: "Wi-Fi", width: 110 },
      // Cihaz yerel ağa kablolu kartıyla bağlı mı (internet değil) — bkz. Devices.cableText.
      { id: "cable", label: "Kablo", hint: "Yerel ağa kablolu ağ kartıyla bağlı mı", width: 100 },
      // Ses durumu (kullanıcı isteği 2026-11-23; göç 059/069, worker executor/soundstate.py): düzey sürekli yoklanmaz — her ses
      // işleminden sonra ve "Ses durumunu oku" ile okunur (kullanıcı isteği 2026-11-26). Kısa değer "%65", sessizde "Sessiz", ses
      // sınırı varsa " ≤50" eki (göç 060), ayrıntı ve okunma anı hücre ipucunda; bilinmiyorsa boş (ipucu nedenini yazar).
      // Bkz. Devices.soundText, ui.devices.SoundControl.tip.
      { id: "sound", label: "Ses", hint: "Bilgisayarın sesi: %65 = düzey, Sessiz = ses kapalı, ≤50 = Yönet ▸ Ses kontrolü ▸ Sesi sınırla ile "
        + "konan en yüksek düzey (ayrıntı hücre ipucunda)", width: 110, choices: true },
      // Disk ve RAM yalnız fiziksel donanımdan (facts.phys_* — worker executor/hwphys; Cihaz ayrıntıları ▸ Donanım ile aynı,
      // okunmadıysa boş). Aşağıdaki diğer donanım sütunları (bkz. worker/ankamon/executor/hwfacts.py): cihaz ilk kez tanınırken (MAC
      // öğrenilirken) bir kez SSH ile toplanır; satır sağ menüsündeki "Bilgi kartı" bunu canlı
      // tazeler (60dk önbellekli). Değer yoksa (henüz toplanmadıysa) hücre boş kalır.
      { id: "disk_total", label: "Disk", hint: "Disk kapasitesi", width: 110 },
      { id: "ram_total", label: "RAM", hint: "RAM miktarı", width: 90 },
      { id: "bios", label: "BIOS", hint: "BIOS sürümü", width: 130 },
      { id: "kernel", label: "Çekirdek", hint: "Çekirdek sürümü", width: 150 },
      { id: "board_model", label: "Anakart modeli", width: 170 },
      { id: "cpu_model", label: "İşlemci modeli", width: 180 },
      // cpu_phys_cores (FİZİKSEL çekirdek) — cpu_cores mantıksal/iş parçacığı sayısıdır (nproc,
      // Hyper-Threading'de fiziksel olandan büyük çıkar, ör. i3-4000M: 2 fiziksel/4 mantıksal).
      // "CPU core" etiketi kullanıcının beklediği anlamla (fiziksel) eşleşsin diye bu kullanılır.
      { id: "cpu_phys_cores", label: "CPU core", hint: "Fiziksel çekirdek sayısı", width: 110 },
      { id: "cpu", live: true, label: "İşlemci", width: 80 },
      { id: "mem", live: true, label: "Bellek", width: 80 },
      { id: "disk", label: "Disk", hint: "Disk doluluğu", width: 70 },
      // Ağ trafiği, Mbit/sn (bkz. backend MetricsApi::latest — node_exporter sayaçlarının son tarama aralığı).
      // Başlıkta birim (kullanıcı isteği: "D:/U:Mbit/sn", hücrede yalnız sayı); ne olduğu ipucunda açıkça.
      { id: "net_rx", live: true, label: "D:Mbit/sn", hint: "D (download / indirme): cihazın ağdan ALDIĞI trafik, Mbit/sn — son ölçüm aralığının ortalaması", width: 95 },
      { id: "net_tx", live: true, label: "U:Mbit/sn", hint: "U (upload / yükleme): cihazın ağa GÖNDERDİĞİ trafik, Mbit/sn — son ölçüm aralığının ortalaması", width: 95 },
      // Sensörler (bkz. backend Core/DeviceSensors.php). Fan/pil/anakart, cihazda Super I/O sürücüsü
      // yüklüyse gelir ("Metrik izlemeyi kur" işlemi); Kasa yoksa ACPI bölgesidir.
      { id: "temp", live: true, label: "CPU sıcaklığı", width: 100 },
      { id: "case_temp", live: true, label: "Kasa", hint: "Kasa sıcaklığı", width: 100 },
      { id: "disk_temp", live: true, label: "Disk", hint: "Disk sıcaklığı", width: 100 },
      { id: "fan_rpm", live: true, label: "Fan", hint: "Fan devri", width: 90 },
      { id: "battery_v", live: true, label: "CMOS pili", width: 90 },
      // Dizüstü pili (kullanıcı isteği 2026-12-27): "%98 · prizde" / "%64 · pilde"; pilsiz bilgisayarda boş.
      { id: "charge", live: true, label: "Pil", hint: "Dizüstü pilinin doluluğu", width: 100 },
      // Son 24 saatte sensör verisi geldi mi — Var/Yok (Varlıklar'la aynı ölçüt; backend Core\DeviceSensors::lastSeenAll).
      { id: "sensors", label: "Sensörler", hint: "Sensör verisi geliyor mu (son 24 saat)", width: 90, choices: true },
      ankamon.ui.network.AddedTime.column(),   // Eklenme zamanı: Varlıklar'daki sütunla aynı (kullanıcı isteği 2026-12-30)
      { id: "seen", live: true, label: "Son görülme", width: 120 },
      { id: "log", live: true, label: "Son log", width: 120 },
      // Fiziksel konum (kullanıcı isteği 2026-11-13): Varlıklar'daki ile aynı değer (bkz. ui.network.PhysicalLocation, göç 054).
      { id: "location", label: ankamon.ui.network.PhysicalLocation.LABEL, hint: ankamon.ui.network.PhysicalLocation.HINT, width: 150, choices: true },
      // Ağ (kullanıcı isteği 2026-11-27): Varlıklar'daki Ağ sütunuyla aynı — IP'nin düştüğü ağın adı, yoksa arabirim adı.
      { id: "net", label: "Ağ", hint: "Cihazın IP adresinin düştüğü ağ: Varlıklar ▸ Ağlar düğmesinden verilen ad, ad verilmemişse sunucunun o ağa bağlı arabirimi", width: 120, choices: true },
      // Varlıklar'daki Marka (MAC) ve Marka / model (kullanıcı isteği 2026-12-07; grup grid'leri Varlıklar'dan türer): başta gizli,
      // sütun menüsünden açılır. Değerler Varlıklar'la aynı (DevicesApi mac_vendor, asset_model; yoksa donanım bilgisi).
      { id: "mac_vendor", label: "Marka (MAC)", hint: "Ağ kartını üreten firma — MAC adresinden bulunur; cihazın kendi markası olmayabilir", width: 170, hidden: true, choices: true },
      { id: "brand_model", label: "Marka / model", hint: "Cihazın kendi markası ve modeli (Cihaz ayrıntıları ▸ Marka / model): elle yazılan, yoksa otomatik bulunan, o da yoksa cihazın donanım bilgisi", width: 170, hidden: true },
      // Başarım skoru (kullanıcı isteği 2026-12-13): hazır komut «Başarım skorunu ölç» (7-Zip benchmark, MIPS); başta gizli.
      { id: "perf_score", label: "Başarım", hint: ankamon.ui.network.PerfScore.COLUMN_HINT, width: 100, hidden: true },
      // Başlatma (kullanıcı isteği 2026-12-30): Varlıklar'daki sütunla aynı — BIOS'ta ayarlı açılış sırası.
      ankamon.ui.network.BootSettings.column()
    ];
    // Eklentilerin sütunları (ankamon.ext.Extensions.addDeviceColumn — ör. ETAP eklentisinin Tahta sınıfı): "after" sütununun
    // hemen sağına; hücre değeri __load'da spec.value(device) ile aynı konuma girer (bkz. __extCells).
    this.__extColumns = ankamon.ext.Extensions.deviceColumns().filter(spec => spec && spec.column && spec.column.id &&
      !this.__columns.some(c => c.id === spec.column.id));
    this.__extColumns.forEach(spec => {
      const at = this.__columns.findIndex(c => c.id === spec.after);
      // Döngüsel başvuru kurulmaz (sütun tanımları JSON'a çevrilebilir): yalnız değer işlevi ve görünürlük bayrağı.
      spec.column.extValue = spec.value;
      spec.column.extBoardsOnly = !!spec.boardsOnly;
      this.__columns.splice(at < 0 ? this.__columns.length : at + 1, 0, spec.column);
    });
    // storageKey: sütun genişliği + görünürlüğü localStorage'da kalıcı olur, sütun görünürlüğü
    // menüsü açılır (bkz. Base.js _createTable).
    this.__table = this._createTable(this.__columns, { checkable: true, storageKey: "devices.columns" });
    // Başarım sütunu sayı olarak sıralanır ("9.800" < "13.409"; boşlar sonda) — satır dizileri karşılaştırılır.
    const perfCol = 2 + this.__columns.findIndex(c => c.id === "perf_score");
    this.__table.getTableModel().setSortMethods(perfCol, {
      ascending: (a, b) => ankamon.ui.network.PerfScore.sortValue(a[perfCol]) - ankamon.ui.network.PerfScore.sortValue(b[perfCol]),
      descending: (a, b) => ankamon.ui.network.PerfScore.sortValue(b[perfCol]) - ankamon.ui.network.PerfScore.sortValue(a[perfCol])
    });
    const added = row => ankamon.ui.network.AddedTime.sortValue(this.__devices && this.__devices.get(row[0]));
    this.__table.getTableModel().setSortMethods(2 + this.__columns.findIndex(c => c.id === "added"), {
      ascending: (a, b) => added(a) - added(b), descending: (a, b) => added(b) - added(a)
    });
    // Sütun başlığıyla sıralama kullanıcı adına sunucuda saklanır, sayfa açılınca geri yüklenir (kullanıcı isteği).
    if (!embed) { // gömülü görünümde kutucuk sırasını Varlıklar grid'i belirler (bkz. __apply)
      ankamon.page.Base.rememberSort(this.__table, this.__columns, this.__table.getUserData("offset"), "devices.columns", this._user);
    }
    // "Durum" sütununun yazısı renksiz; çevrim içi ve «Yönetilebilir: Evet» cihazda yalnız baştaki yuvarlak yeşil (kullanıcı isteği
    // 2026-12-29; Varlıklar'la aynı — bkz. ui.table.StatusRenderer). Durum ipucu: satırın "Son görülme" hücresi (kullanıcı isteği 2026-11-10).
    this.__table.getTableColumnModel().setDataCellRenderer(2 + this.__columns.findIndex(c => c.id === "status"),
      new ankamon.ui.table.StatusRenderer(2 + this.__columns.findIndex(c => c.id === "seen"), true,
        2 + this.__columns.findIndex(c => c.id === "manageable")));
    // "Oturum" sütunu: ekran kilitliyse "(kilitli)" ifadesi kırmızı+kalın (bkz. ui.table.SessionRenderer).
    this.__table.getTableColumnModel().setDataCellRenderer(2 + this.__columns.findIndex(c => c.id === "session"),
      new ankamon.ui.table.SessionRenderer());
    // "Wi-Fi" sütunu: erişim noktası olarak ayarlanmış cihaz yeşil + ipucu (bkz. ui.table.WifiRenderer, 2026-11-24).
    this.__table.getTableColumnModel().setDataCellRenderer(2 + this.__columns.findIndex(c => c.id === "wifi"),
      new ankamon.ui.table.WifiRenderer());
    // "Pil" sütunu: prize takılı dizüstünde fiş simgesi (bkz. ui.table.LaptopChargeRenderer, 2026-12-27).
    this.__table.getTableColumnModel().setDataCellRenderer(2 + this.__columns.findIndex(c => c.id === "charge"),
      new ankamon.ui.table.LaptopChargeRenderer());
    // Hücre ipuçları: sütunun görevi ve verinin kaynağı (kullanıcı isteği 2026-11-12; bkz. ui.network.AssetCellHints).
    // Özel çiziciler (Durum, Oturum) atandıktan SONRA: onların kendi ipucu açıklamanın üstünde kalır.
    ankamon.ui.network.AssetCellHints.apply(this.__columns, ankamon.ui.network.AssetCellHints.DEVICES, {
      manageable: row => {
        const device = this.__devices && this.__devices.get(row[0]);
        return device ? ankamon.page.Devices.manageableCellHint(device) : null;
      },
      // Ses: gerçek durum + veri yaşı ya da bilinmeme nedeni (kullanıcı isteği 2026-11-26; pasif satırda boş).
      sound: row => {
        const device = this.__devices && this.__devices.get(row[0]);
        return device && !device.passive ? ankamon.ui.devices.SoundControl.tip(device) : null;
      },
      perf_score: (row, value) => ankamon.ui.network.PerfScore.cellHint(value),
      added: row => ankamon.ui.network.AddedTime.cellHint(this.__devices && this.__devices.get(row[0])),
      boot_order: row => ankamon.ui.network.BootSettings.cellHint(this.__devices && this.__devices.get(row[0])),
      disk_total: row => {
        const device = this.__devices && this.__devices.get(row[0]);
        return device ? ankamon.ui.network.HardwareColumns.diskHint(device.facts) : null;
      },
      ram_total: row => {
        const device = this.__devices && this.__devices.get(row[0]);
        return device ? ankamon.ui.network.HardwareColumns.ramHint(device.facts) : null;
      },
      sensors: row => {
        const device = this.__devices && this.__devices.get(row[0]);
        return device && device.sensors_at ? "Son sensör verisi: " + ankamon.util.Format.ago(device.sensors_at) : null;
      },
      // İstemci sürümü: kurulu ve son sürüm, bilinmiyorsa nedeni (kullanıcı isteği 2026-12-22, 2026-12-27).
      client_version: row => {
        const device = this.__devices && this.__devices.get(row[0]);
        return device ? ankamon.page.Devices.enrollVersionHint(device) : null;
      }
    });
    // Değerin zamanı (kullanıcı isteği 2026-12-21): anlık ölçümler MetricsApi::latest «times»ından, donanım bilgisi cihazdan
    // okunduğu andan (facts.phys_at — fiziksel disk/RAM; facts.hw_collected_at — öteki donanım alanları).
    const metricTime = key => row => {
      const m = this.__metrics && this.__metrics[row[0]];
      return (m && m.times && m.times[key]) || null;
    };
    const factTime = key => row => {
      const device = this.__devices && this.__devices.get(row[0]);
      const ts = device && device.facts && Number(device.facts[key]);
      return ts > 0 ? ts : null;
    };
    const column = id => this.__columns.find(c => c.id === id);
    [["cpu", "cpu"], ["mem", "mem"], ["disk", "disk"], ["net_rx", "net"], ["net_tx", "net"], ["temp", "cpu_temp"],
      ["case_temp", "case_temp"], ["disk_temp", "disk_temp"], ["fan_rpm", "fan_rpm"], ["battery_v", "battery_v"],
      ["charge", "charge_pct"]]
      .forEach(([id, key]) => ankamon.page.Devices.timedHint(column(id), metricTime(key), "Ölçüldü"));
    ["disk_total", "ram_total"].forEach(id => ankamon.page.Devices.timedHint(column(id), factTime("phys_at"), "Cihazdan okundu"));
    ["bios", "kernel", "board_model", "cpu_model", "cpu_phys_cores"]
      .forEach(id => ankamon.page.Devices.timedHint(column(id), factTime("hw_collected_at"), "Cihazdan okundu"));
    ankamon.page.Base.setCellHints(this.__table, this.__columns);
    // İşaretler Ekranlar kutucuklarına yansır — bkz. __updateActionState.
    this.__table.getTableModel().addListener("dataChanged", this.__updateActionState, this);
    // Ekranlar kutucukları listenin O ANKİ satır sırasıyla dizilir (sütun başlığıyla sıralama dahil) — bkz. __syncShownOrder.
    // Başlıkla sıralama dataChanged değil metaDataChanged yayar (qx Simple.sortByColumn).
    this.__table.getTableModel().addListener("dataChanged", this.__syncShownOrder, this);
    this.__table.getTableModel().addListener("metaDataChanged", this.__syncShownOrder, this);
    // Satır menüsünün simgeli karşılığı; liste ve ekran görünümünün üstünde (bkz. ui.devices.ActionBar).
    this.__actionBar = new ankamon.ui.devices.ActionBar((device, devices) => this.__rowMenu(device, devices, this.__barSessionOps()),
      // Pasif satırlar (grubun cihaz kaydı olmayan üyeleri — bkz. setGroup) araç çubuğuna girmez: düğmeler yalnız
      // yönetilebilir varlıklarda kullanılabilir (kullanıcı isteği 2026-11-23). İstisna uyandırma: kablolu MAC yettiğinden kapalı
      // pasif satır da girer, ona yalnız «Bilgisayarı aç (WoL)» sunulur; tek başına seçili çevrim içi pasif satıra da elle girişli
      // Web terminal (kullanıcı istekleri 2026-12-29 — bkz. __menuDevices, __rowMenu).
      // getAll/getListed verilmez: çubukta çevrim içi/dışı sayacı yok (kullanıcı isteği 2026-11-27, Varlıklar'la aynı); sağda toplam,
      // süzülen ve seçili varlık sayısı var (kullanıcı isteği 2026-12-30). Gömülü görünümde sayılar Varlıklar'ın listesindendir.
      () => this.__menuDevices(this._checkedIds(this.__table).map(id => this.__devices && this.__devices.get(id))),
      { getCounts: () => (embed ? embed.counts() : this.__counts()) });
    // Ekle (kullanıcı isteği 2026-12-20): grup sayfasında da istemci ekleme komutu; istemci açık gruba konur. Varlıklar'a gömülü
    // görünümde yok — orada sayfanın kendi «Ekle» düğmesi var.
    if (!embed && ankamon.ui.devices.EnrollDialog.allowed(user)) {
      // İşaretli satırlar (cihaz kaydı olmayanlar dahil) «Seçili cihazlar» sekmesine gider (kullanıcı isteği 2026-12-24).
      this.__actionBar.addTool({ label: "Ekle", icon: "plus",
        tip: "İşaretli cihazları Ankamon istemcisi yapar; işaretli satır yoksa bir bilgisayarı Ankamon'a katıp bu gruba eklemek " +
          "için çalıştırılacak yükleme komutunu üretir",
        handler: () => ankamon.ui.devices.EnrollDialog.open(this.__group,
          this._checkedIds(this.__table).map(id => this.__devices && this.__devices.get(id)).filter(Boolean)
            .map(b => ankamon.ui.devices.EnrollDialog.deviceTarget(b)), user) });
    }
    // Eklentilerin düğmeleri (Extensions.addAssetBarTool — kullanıcı isteği 2026-12-21: Mimari ▾ binalar ▸ katlar ▸ kat planı;
    // plandaki salonun sağ menüsü bu grid'in satır sağ menüsüdür — bkz. __assetToolContext). Gömülü görünümde Varlıklar'ın kendi
    // çubuğunda durur. «Ekle»den sonra (addTool at: «Ekle» ve ayırıcısı başta).
    if (!embed) {
      let at = ankamon.ui.devices.EnrollDialog.allowed(user) ? 2 : 0;
      ankamon.ext.Extensions.assetBarTools().forEach(spec => {
        const tool = this.__actionBar.addTool({ label: spec.label + " ▾", icon: spec.icon, tip: spec.tip, at,
          handler: () => ankamon.ext.Extensions.openAssetBarTool(spec, tool, this.__assetToolContext()) });
        at += 2;
      });
    }
    if (embed) {
      embed.barHost.add(this.__actionBar, { flex: 1 });
      this.setPadding(0); // Varlıklar sayfasının iç boşluğu yeter
    } else {
      this.add(this.__actionBar);
    }
    this.__table.addListener("cellDbltap", e => {
      const id = this.__table.getTableModel().getValue(0, e.getRow());
      // Açık, kapalı ve Ankamon istemcisi olmayan bütün satırlarda Cihaz ayrıntıları (kullanıcı isteği 2026-12-28): pencerede ne
      // düzenlenebildiğini kullanıcının yetkisi belirler, yetkisizde salt okunurdur.
      this.__details(this.__devices.get(id));
    });
    // Satır sağ menüsü: ağaçtaki cihaz düğümüyle aynı menü (Web terminal / Komut çalıştır / Kapat / WoL)
    // + bu sayfaya özgü kayıt işlemleri (Düzenle / Sil) — bkz. __rowMenu. Sağ tıklanan satır onay
    // kutusuyla işaretli ÇOKLU seçimin bir parçasıysa, "Web terminal" o seçimin TÜMÜ için açılır.
    // Satırların altındaki boş alanın kendi menüsü var (kullanıcı isteği 2026-12-30 — bkz. __emptyMenu).
    this.__table.setContextMenuFromDataCellsOnly(false);
    this.__table.addListener("cellContextmenu", e => {
      if (e.getRow() === null || e.getRow() < 0) {
        this.__table.setContextMenu(this.__emptyMenu());
        return;
      }
      const id = this.__table.getTableModel().getValue(0, e.getRow());
      const device = this.__devices.get(id);
      if (!device || device.passive) {
        // Yönetilemeyen varlık (cihaz kaydı yok): işleri Varlıklar'da; grup görünümünde yalnız «Gruptan çıkar» (kullanıcı
        // isteği 2026-12-10 — bkz. ui.network.GroupMemberRemoval).
        const chosen = device ? this.__groupLeaveRows(device, [device]) : [];
        const leave = device && this.__leaveButton(chosen);
        const removal = device && ankamon.ui.network.AssetRemovalWindow.menuButton(chosen, this._user, () => this.__afterGroupLeave());
        // Alt grup oluştur… (kullanıcı isteği 2026-12-11 — ui.network.SubgroupCreateWindow): pasif üye de alt gruba girebilir.
        const sub = device && ankamon.ui.network.SubgroupCreateWindow.menuButton(this.__group,
          this.__groupLeaveRows(device, [device]), this._user);
        // Yeni grup oluştur… (kullanıcı isteği 2026-12-28): seçili satırlardan bağımsız.
        const fresh = device && ankamon.ui.network.SubgroupCreateWindow.newButton(this.__group, this._user);
        // «İstemci ekle…» sağ menüden kalktı (kullanıcı isteği 2026-12-21): araç çubuğundaki «Ekle» düğmesinde.
        // Uyandırma istemci olmayan varlıkta da (kullanıcı bildirimi 2026-12-29).
        const wake = device && this._can("power")
          ? ankamon.ui.DeviceOps.wakeButton(this.__groupLeaveRows(device, [device]), this._user) : null;
        // Çevrim içi varlıkta, tek seçimde, elle girişli Web terminal (kullanıcı isteği 2026-12-29).
        const shell = device && ankamon.ui.DeviceOps.manualShellGroup(device, this._user, this.__groupLeaveRows(device, [device]).length);
        let menu = null;
        const grouping = ankamon.ui.DeviceOps.groupMenuButton([leave, sub, fresh]);
        if (shell || wake || grouping || removal) {
          menu = new qx.ui.menu.Menu();
          [shell, wake, grouping, removal].filter(Boolean).forEach(item => menu.add(item));
        }
        this.__table.setContextMenu(menu);
        return;
      }
      const checkedIds = this._checkedIds(this.__table);
      const devices = checkedIds.includes(id) && checkedIds.length > 1
        ? this.__menuDevices(checkedIds.map(cid => this.__devices.get(cid)))
        : [device];
      this.__table.setContextMenu(this.__rowMenu(device, devices));
    });

    // Süzgeç kutuları artık her sütunun kendi başlık hücresinin içinde (bkz. Base.js
    // _addColumnFilters) — ayrı bir satır/widget olarak sayfaya eklenmesi gerekmez.
    // Süzgeçler görünüm başına saklanır (kullanıcı isteği 2026-12-09): her varlık grubu (sol menüde bu sayfayı açan grup
    // düğümleri — bkz. setGroup) kendi süzgeciyle açılır. Bir grupta yazılan süzgeç öteki grupların grid'ine sızıyordu: sayfa
    // tek widget, anahtar tekti ("devices.columns.filters"). Grupsuz görünüm eski anahtarı korur.
    this.__filterFields = this._addColumnFilters(this.__table, this.__columns, this.__apply,
      { rows: () => (this.__rows || []).map(r => r.cells),
        // Gömülü görünümün listesi hiç gösterilmez: Cihazlar'ın kayıtlı süzgeçleri kutucukları gizlemesin.
        persist: () => embed ? "network.screens" : "devices.columns" + (this.__group ? ".group." + this.__group : "") });

    // Tek ekran, iki görünüm (sekme yok, kullanıcı isteği): grid'deki cihazların canlı ekran önizlemeleri (varsayılan) ya da
    // "Liste" seçiliyken grid (araç çubuğunun başındaki görünüm bölümü). Sağ menü işlemleri işaretli cihazlara ikisinden de uygulanır. "screen" yetkisi yoksa yalnız grid.
    this.__views = new qx.ui.container.Stack();
    const listPage = new qx.ui.container.Composite(new qx.ui.layout.VBox(8)).set({ padding: [8, 8, 0, 8] });
    // Liste'nin görünüm biçimleri: simgeler, döşe, içerik, ayrıntılar (kullanıcı isteği 2026-12-30). Gömülü görünümde liste Varlıklar'ındır.
    this.__listModes = embed ? embed.modes : new ankamon.ui.network.AssetViewModes({ user, prefKey: "devices.listMode", table: this.__table,
      columns: this.__columns, asset: row => {
        const device = this.__devices && this.__devices.get(row[0]);
        return device ? { type: device.device_type || (device.asset_is_board ? "Akıllı tahta" : "Bilgisayar") } : null;
      } });
    listPage.add(embed ? this.__table : this.__listModes.getStage(), { flex: 1 });
    this.__note = new qx.ui.basic.Label("").set({ textColor: "app-muted", rich: true, wrap: true, visibility: "excluded" });
    listPage.add(this.__note);
    this.__views.add(listPage);
    this.__listPage = listPage;
    if (this._can("screen")) {
      this.__views.add(this.__createScreensPage());
      this.__showListView(this.__createViewControls());
      // Kayıtlı görünüm bir eklenti görünümüyse (ör. Mimari — kullanıcı isteği 2026-12-22) onunla açılır.
      if (this.__initialPlan) {
        this.__showPlanView(this.__initialPlan);
      }
    } else if (!embed) {
      // Ekran yetkisi olmayan kullanıcıda tek görünüm listedir; biçimini o da seçer.
      this.__actionBar.addViewControls(ankamon.page.Devices.viewItems(this.__listModes).filter(item => item.id === "list"), () => {})
        .get("list").setValue(true);
    }
    if (!embed) {
      this.__listModes.restore();
    }
    this.add(this.__views, { flex: 1 });

    // Sayfa açık kalsa bile kendiliğinden tazelenir (bkz. sınıf başı not — worker zinciriyle birlikte).
    this.__timer = this._autoRefresh(ankamon.page.Devices.REFRESH_MS, () => this.__feedScreenWindows());
    // İstemci katıldı/onaylandı: yoklama beklenmeden tazelenir (kullanıcı isteği 2026-12-01).
    qx.event.message.Bus.subscribe(ankamon.ui.network.JoinedClientNotices.CHANGED, this.__onClientsChanged, this);
    // Varlık grubu üyeliği/yetkisi bu ya da başka bir oturumda değişti (kullanıcı isteği 2026-12-07): grup görünümünde gruba
    // eklenen varlık hemen listeye girer, çıkarılan düşer; kısıtlı kullanıcının cihaz listesi de kapsamla birlikte değişir.
    qx.event.message.Bus.subscribe(ankamon.ui.network.Ops.MEMBERSHIP_CHANGED, this.__onMembershipChanged, this);
    qx.event.message.Bus.subscribe(ankamon.ui.devices.SensorSetupNotice.STARTED, this.__showSensors, this);

    this.__updateActionState(); // başlangıçta hiç satır işaretli değil: ilgili düğmeler devre dışı.

    // Ctrl/⌘+A sayfa düzeyinde (kullanıcı isteği, 2026-11-05): odak tabloda ya da Ekranlar iframe'inde değilken
    // (ör. araç çubuğuna tıkladıktan sonra) tarayıcının kendi "tümünü seç"i Ekranlar alanını mavi saydam kutuyla
    // kaplıyordu. Görünen (süzülmüş) bütün cihazlar işaretlenir; Ekranlar'da işaretler kutucukların seçim
    // çerçevesine yansır (bkz. __pushSelection). Tablo odaktaysa Base'in kendi Ctrl+A'sı, iframe odaktaysa
    // screen/index.html'inki çalışır (ikisi de aç/kapa).
    this.__onSelectAllKey = e => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== "a" || !this.isSeeable()) {
        return;
      }
      const el = document.activeElement;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT|IFRAME)$/.test(el.tagName))) {
        return;
      }
      if (!ankamon.ui.desktop.Cover.isFront(this)) {
        return;   // masaüstünde yalnız öndeki pencerenin sayfası
      }
      const focused = qx.ui.core.FocusHandler.getInstance().getFocusedWidget();
      for (let w = focused; w; w = w.getLayoutParent()) {
        if (w === this.__table || (w instanceof qx.ui.window.Window && !qx.ui.core.Widget.contains(w, this))) {
          return;   // tablonun kendi işleyicisi / başka bir pencere (ör. terminal); masaüstünde sayfanın kendi penceresi değil
        }
      }
      e.preventDefault();
      const rows = this.__table.getTableModel().getRowCount();
      const all = rows > 0 && this._checkedIds(this.__table).length === rows;
      this._checkAll(this.__table, !all);
      if (this.__views.getSelection()[0] === this.__listPage) {
        if (all) {
          this.__table.getSelectionModel().resetSelection();
        } else if (rows) {
          this.__table.getSelectionModel().setSelectionInterval(0, rows - 1);
        }
      }
    };
    window.addEventListener("keydown", this.__onSelectAllKey, true);
  },

  statics: {
    /**
     * Araç çubuğunun başındaki görünüm bölümü — alt grup sayfaları ve Ağ ▸ Varlıklar AYNI listeyi kullanır (KALICI KURAL,
     * kullanıcı 2026-12-11: birinin araç çubuğunda yapılan değişiklik ötekine de uygulanır). Sıra: kullanıcı isteği 2026-11-12.
     * parent: Sensörler ve Başarım Ekranlar'ın alt seçeneği — Ekranlar'ın ▾ menüsünde (kullanıcı isteği 2026-12-21).
     */
    VIEW_ITEMS: [
      { id: "list", label: "Liste", icon: "list", group: true, tip: "Cihazları liste olarak gösterir" },
      { id: "screens", label: "Ekranlar", icon: "layoutGrid", group: true, tip: "Cihazların canlı ekran kutucukları" },
      { id: "stats", parent: "screens", label: "Sensörler", icon: "temperature", tip: "Kutucukların alt barında, ağ simgelerinin sağında işlemci, bellek, disk sıcaklığı, fan ve pil voltajı" },
      { id: "perf", parent: "screens", label: "Başarım", icon: "gauge", tip: "Ekran alanında cihazın anlık işlemci çekirdekleri, bellek, görevler ve yük (htop gibi, saniyelik)" }
    ],

    /**
     * Görünüm bölümü: VIEW_ITEMS + eklentilerin görünümleri (Extensions.addAssetView — kullanıcı isteği 2026-12-22: Mimari, Liste ve
     * Ekranlar'ın yanında üçüncü görünüm). Eklenti görünümünün kimliği "ext:<key>".
     * @param modes {ankamon.ui.network.AssetViewModes} «Liste» düğmesinin görünüm biçimleri (kullanıcı isteği 2026-12-30)
     */
    viewItems(modes) {
      return ankamon.page.Devices.VIEW_ITEMS.map(item => (item.id === "list" ? Object.assign({ modes }, item) : item)).concat(ankamon.ext.Extensions.assetViews().map(spec => ({
        id: "ext:" + spec.key, label: spec.label, icon: spec.icon, group: true, tip: spec.tip, ext: spec
      })));
    },

    /** @return {Map|null} görünüm kimliği "ext:<key>" ise eklentinin addAssetView kaydı. */
    extView(id) {
      return typeof id === "string" && id.startsWith("ext:")
        ? ankamon.ext.Extensions.assetViews().find(spec => "ext:" + spec.key === id) || null : null;
    },

    /**
     * Cihaz kaydı maddeleri (Düzenle / Sil) — alt grup sayfaları ve Ağ ▸ Varlıklar araç çubuğu aynısını kullanır (kullanıcı
     * isteği 2026-12-11). Çoklu seçimde toplu düzenleme (ui.network.DeviceBulkEdit — kullanıcı isteği 2026-11-10).
     */
    recordButtons(device, devices, user, onChange) {
      const ICON = ankamon.ui.Shell.ICON;
      const count = devices.length > 1 ? ` (${devices.length} cihaz)` : "";
      return [
        ankamon.ui.DeviceOps.menuButton(ICON.edit, "Düzenle" + count, () => (devices.length > 1
          ? ankamon.ui.network.DeviceBulkEdit.open({ devices, user, onSaved: onChange })
          : ankamon.ui.DeviceOps.editDevice(device, onChange, user))),
        ankamon.ui.network.AssetRemovalWindow.menuButton(devices, user, onChange)
      ].filter(Boolean);
    },

    /**
     * Hücre ipucunun başına değerin hangi zamana ait olduğunu ekler (kullanıcı isteği 2026-12-21: Varlıklar ve ondan türeyen
     * grup grid'lerinde işlemci, sıcaklık, bellek, disk, ağ… hücreleri). 1 saatten yakınsa «3 dk. 10 sn. önce», 24 saatten
     * eskiyse tam tarih (util.Format.whenText). Hücre boşsa ya da zaman bilinmiyorsa sütunun kendi ipucu olduğu gibi kalır.
     * @param column {Map} sütun tanımı (cellHint'i sarılır) @param when {Function} (rowData) → epoch saniye | null
     * @param label {String} satırın başı (ör. «Ölçüldü»)
     */
    timedHint(column, when, label) {
      if (!column) {
        return;
      }
      const base = column.cellHint;
      column.cellHint = (row, value) => {
        const own = typeof base === "function" ? base(row, value) : (base || null);
        const ts = value === "" || value === null || value === undefined ? null : when(row);
        if (!ts) {
          return own;
        }
        const line = `${label}: ${ankamon.util.Format.whenText(ts * 1000)}`;
        return own ? `${line}\n\n${own}` : line;
      };
    },

    /** Elle cihaz ekleme maddesi (aynı iki yerde, yalnız araç çubuğunun Varlık düğmesinde). Adı «Cihaz ekle…»ydi (kullanıcı isteği
     * 2026-12-21: «Varlık ekle…»). */
    addButton(user, onChange) {
      return ankamon.ui.DeviceOps.menuButton(ankamon.ui.Shell.ICON.add || "＋", "Varlık ekle…",
        () => ankamon.ui.DeviceOps.editDevice(null, onChange, user));
    },

    /** Cihaz ekle/düzenle MAC biçimi (DevicesApi::validatedDeviceFields ile aynı): de:ad:de:ad:de:ad. */
    MAC_RE: /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i,

    /** Alt bardaki göstergeler (sağ menüdeki sırayla) — anahtarlar screen/index.html Tile.setStats ile aynı. */
    STATS_ITEMS: [
      ["net", "Ağ arabirimleri"], ["disks", "Disk simgeleri"], ["cpu", "İşlemci kullanımı"], ["temp", "İşlemci sıcaklığı"], ["mem", "Bellek (RAM)"],
      ["disk_temp", "Disk sıcaklığı (HDD)"], ["fan", "Fan hızı"], ["battery", "CMOS pili"],
      ["charge", "Dizüstü pili"]
    ],

    /** «CMOS pili» sütunu: gerilim; dizüstü donanımı bildirmiyorsa boş yerine «ölçülemiyor» (kullanıcı isteği 2026-12-27). */
    cmosText(m) {
      if (m.battery_v === null || m.battery_v === undefined) {
        return m.charge_pct === null || m.charge_pct === undefined ? "" : "ölçülemiyor";
      }
      return m.battery_v.toFixed(2) + " V";
    },

    /** «Pil» sütunu: dizüstü pilinin doluluğu ve güç kaynağı (MetricsApi charge_pct, ac_online); pil yoksa boş. */
    chargeText(m) {
      if (m.charge_pct === null || m.charge_pct === undefined) {
        return "";
      }
      return `%${Math.round(m.charge_pct)}` + (m.ac_online === null || m.ac_online === undefined ? "" : m.ac_online ? " · prizde" : " · pilde");
    },

    /** Oturum yoklamasının ağ kartı bilgisi (netifs) bu kadar saniyeden eskiyse "Kablo" logdan kanıta bakar. */
    CABLE_FRESH_S: 300,

    /**
     * "Kablo" sütununun metni: cihaz yerel ağa KABLOLU kartıyla bağlı mı (internet değil; Wi-Fi ile de bağlı
     * olabilir). Asıl kaynak oturum yoklaması (30 sn, aynı SSH turu — bkz. worker executor/netif.py): kablolu
     * kartta kablo sinyali (carrier) + NetworkManager "bağlı" (100) + IPv4 → "Bağlı"; sinyal var ama bağlantı
     * yoksa "Bağlantı yok"; sinyal yoksa "Takılı değil"; kablolu kart yoksa "Kart yok". Yoklama eskiyse
     * (CABLE_FRESH_S) logdan kanıt: son 2 dk'da cihazın IP'sinden log geldi ve o IP'nin MAC'i kablolu kartınki
     * (DevicesApi cable_log) → "Bağlı (log)". Kapalı cihazda boş (bilinmiyor).
     */
    /** "Durum" sütunu: ağda canlı (DevicesApi alive — Varlıklar'la aynı ölçü) → "Çevrimiçi", değilse "Kapalı". SSH erişimi
     * ayrı "Yönetilebilir" sütununda (device.online) — bkz. bellek smart-devices-online-vs-manageable. */
    /** "Yönetilebilir" sütununun başlık ipucu (Akıllı Tahtalar/grup grid'i ve Varlıklar aynı metni kullanır): bütün durumlar.
     * Hücre ipucu yalnız o hücrenin durumunu anlatır (manageableCellHint — kullanıcı isteği 2026-12-01). */
    // Kullanıcı isteği 2026-12-09: «SSH» yerine «yönetim servisi», genel parola = cihaz yönetici hesabı (Linux / Windows ayrı).
    MANAGEABLE_HINT: "Ankamon bu cihazı uzaktan (yönetim servisi üzerinden) yönetebiliyor mu?\n\n" +
      "Evet — yönetebiliyor. Cihaz kapalıyken de Evet kalır. Parantezde bağlanma yolu yazar:\n" +
      "• anahtar: parolasız, Ankamon'un kendi anahtarıyla\n" +
      "• parola: Cihaz erişimi'nde tanımlı cihaz yönetici hesabıyla\n" +
      "• cihaza özel parola: yalnız bu cihaz için girilen parolayla\n\n" +
      "Hayır — yönetemiyor. Parantezde nedeni yazar:\n" +
      "• istemci değil: Ankamon'a istemci olarak eklenmemiş\n" +
      "• onaysız: yönetici henüz onaylamamış\n" +
      "• reddedildi: eklenme isteği reddedilmiş; Varlıklar'da satırı işaretleyip «İstemcileri onayla» ile sonradan onaylanabilir\n" +
      "• yönetim kimliği değişti: kayıtlı olandan farklı bir cihaz yönetim kimliği gösteriyor\n" +
      "• anahtar / parola / cihaza özel parola: cihaz açık ama bu yolla giriş yapılamıyor (girişi kabul etmiyor ya da yönetim " +
      "servisi yanıt vermiyor)\n" +
      "• servis kapalı: yönetim servisine bugüne dek bağlanılamadı\n" +
      "• başka bir durum (ör. ağdan kurulumda): cihaz şu an kendi işletim sistemiyle çalışmıyor; kendi diskinden açılınca " +
      "güncellenir\n\n" +
      "Onay bekliyor — katılım komutu çalıştırılmış, yöneticinin onayı bekleniyor.",

    /**
     * Onaysız satırın katılım isteği (kullanıcı isteği 2026-12-25): bekliyorsa «Onay bekliyor», reddedildiyse «Hayır
     * (reddedildi)»; istek yoksa null. Satır Varlıklar'ın varlığı ya da cihaz kaydı olabilir: alanlar ikisinde aynıdır
     * (backend SshTrustApi::openRequestsByMac).
     */
    enrollStateText(row) {
      return !row ? null : row.enroll_request_id ? "Onay bekliyor" : row.enroll_rejected ? "Hayır (reddedildi)" : null;
    },

    /** enrollStateText'in ipucu: ne olduğu ve onay vermek için yapılacak iş (kullanıcı isteği 2026-12-25); istek yoksa null. */
    enrollStateHint(row) {
      if (!this.enrollStateText(row)) {
        return null;
      }
      const rejected = row.enroll_request_id ? null : row.enroll_rejected;
      const scan = (rejected ? rejected.source : row.enroll_request_source) === "scan";
      const how = "Onay vermek için: Ağ ▸ Varlıklar'da bu satırı işaretleyin, üstteki araç çubuğundan «İstemcileri onayla»ya basın " +
        "ve açılan pencerede «Onayla»yı seçin (yönetici yetkisi gerekir).";
      if (rejected) {
        const who = [rejected.by, rejected.at ? ankamon.util.Format.dateTime(rejected.at * 1000) : ""].filter(Boolean).join(", ");
        return `Bu bilgisayarın Ankamon'a eklenmesi reddedildi${who ? ` (${who})` : ""}. Ankamon bu bilgisayara bağlanmaz ve ` +
          `onu yeniden sormaz.\n\n${how}`;
      }
      // Ağ taramasıyla gelen istek (kullanıcı isteği 2026-12-09): yönetim servisi açık bilgisayar; onay = cihaz yönetici hesabıyla bağlanma.
      return (scan
        ? "Ağ taramasında bu bilgisayarın yönetim servisi açık bulundu. Onaylarsanız Ankamon ona Sistem ▸ Ayarlar ▸ Cihaz " +
          "erişimi'ndeki cihaz yönetici hesabıyla bağlanmayı dener; cihazdaki parola farklıysa yönetilemez. Yönetmeyeceğiniz " +
          "cihazı aynı pencereden reddedin; bir daha sorulmaz."
        : "Bu bilgisayar Ankamon'a katılma komutunu çalıştırdı ve güvenilir istemci olarak onayınızı bekliyor. Onay, " +
          "Ankamon'un bu bilgisayarı uzaktan güvenle yönetebilmesi için gerekir.") + `\n\n${how}`;
    },

    /**
     * Onaysız cihaz neden «Onay bekleyen cihazlar»da değil ve ne yapılır (SshTrustApi APPROVAL_STATE_SQL; kullanıcı bildirimi
     * 2026-12-29). Aynı metin Cihaz güveni sekmesinin onaysızlar satırında da kullanılır.
     */
    approvalNote(device) {
      const account = family => `${family} cihaz yönetici hesabının parolası tanımlı değil; bu yüzden onay sorulmuyor. Sistem ▸ Ayarlar ▸ ` +
        "Cihaz erişimi'nde tanımlayın; bilgisayar birkaç dakika içinde Cihaz güveni sekmesinde onayınıza sunulur. Parola tanımlamadan " +
        "eklemek için Ağ ▸ Varlıklar'da «Ekle»ye basıp çıkan komutu o bilgisayarda çalıştırın.";
      return {
        no_windows_account: "Windows yüklü ve " + account("Windows"),
        no_linux_account: account("Linux"),
        service_closed: "Yönetim servisi şu an yanıt vermiyor; yanıt verince Sistem ▸ Ayarlar ▸ Cihaz güveni sekmesinde onayınıza sunulur.",
        soon: "Birkaç dakika içinde Sistem ▸ Ayarlar ▸ Cihaz güveni sekmesinde onayınıza sunulur.",
        unenrolled: "«İstemciyi kaldır» ile çıkarıldığı için yeniden sorulmaz; eklemek için araç çubuğundaki «Ekle»ye basın.",
        rejected: "Katılım isteği reddedildi; Ağ ▸ Varlıklar'da satırı işaretleyip «İstemcileri onayla» ile onaylayabilirsiniz."
      }[device && device.approval_state] || "Sistem ▸ Ayarlar ▸ Cihaz güveni sekmesinden onaylanır.";
    },

    /** "Yönetilebilir" hücresinin ipucu: yalnız bu hücredeki değerin anlamı (kullanıcı isteği 2026-12-01). */
    manageableCellHint(device) {
      const text = this.manageableText(device);
      if (text === this.enrollStateText(device)) {
        return this.enrollStateHint(device);
      }
      const foreign = this.foreignSystem(device);
      if (foreign) {
        return foreign.hint;
      }
      const note = this.manageableNote(device);
      const yes = {
        "anahtar": "Ankamon bu cihazı yönetebiliyor. Parola kullanmadan, kendi anahtarıyla bağlanıyor.",
        "parola": "Ankamon bu cihazı yönetebiliyor. Sistem ▸ Ayarlar ▸ Cihaz erişimi'nde tanımlı cihaz yönetici hesabıyla bağlanıyor.",
        "cihaza özel parola": "Ankamon bu cihazı yönetebiliyor. Yalnız bu cihaz için tanımlı parolayla bağlanıyor."
      };
      const own = "Cihaz ayrıntıları ▸ Uzak bağlantı'dan bu cihaza özel kullanıcı adı ve parola girilebilir.";
      const no = {
        "istemci değil": "Bu varlık Ankamon'a istemci olarak eklenmemiş; uzaktan yönetilemez. Eklemek için satırı işaretleyip araç " +
          "çubuğundaki «Ekle»ye basın.",
        "onaysız": "Yönetici bu cihazı henüz onaylamadı; Ankamon bağlanmıyor. " + this.approvalNote(device) + " " + own,
        "izni kapalı": "Yönetici Ankamon'un bu cihaza bağlanma iznini kapattı. Yeniden açmak için: Sistem ▸ Ayarlar ▸ Cihaz güveni " +
          "sekmesinde cihazı seçip «Parolaya izin ver»e basın.",
        "yönetim kimliği değişti": "Cihaz kayıtlı olandan farklı bir cihaz yönetim kimliği gösteriyor; güvenlik için bağlanılmıyor. İmajı yenilendiyse yeni " +
          "cihaz yönetim kimliği Sistem ▸ Ayarlar ▸ Cihaz güveni sekmesinden «Kimliği onayla» ile kabul edilir.",
        "yavaş yanıt veriyor": "Cihaz açık ve Ankamon'un bağlantısını kabul ediyor, ama oturum bilgisini süresinde veremiyor: bilgisayar " +
          "çok yavaş ya da şu an çok meşgul. Anahtarı ya da parolayı değiştirmek gerekmez; cihaz rahatlayınca kendiliğinden «Evet» olur.",
        // Kullanıcı isteği 2026-12-07: ortak parolayla yönetilebilecek cihazın SSH güveninde onay beklediği ve onayın yolu açıkça yazılır.
        "anahtar": "Cihaz açık ama Ankamon'un anahtarını kabul etmiyor (imajı yenilenince Ankamon'un anahtarı silinmiş olabilir). " +
          "Cihaz ortak parolayla yönetilebilir, ancak Cihaz güveni'nde bu cihaza parolayla bağlanma onayı yok.\n\n" +
          "Onay vermek için: Sistem ▸ Ayarlar ▸ Cihaz güveni sekmesinde cihazı seçip «Parolaya izin ver»e basın. Ankamon ortak " +
          "parolayla bağlanır, anahtarını yeniden kurar ve cihaz «Evet (anahtar)» olur. " + own,
        "parola": device && device.admin_password_missing
          ? `${device.os_family === "windows" ? "Windows" : "Linux"} cihazlar için cihaz yönetici parolası tanımlı değil; Ankamon bu ` +
            "cihaza bağlanamıyor. Sistem ▸ Ayarlar ▸ Cihaz erişimi'nden tanımlayın. " + own
          : "Cihaz açık ama Sistem ▸ Ayarlar ▸ Cihaz erişimi'nde tanımlı cihaz yönetici hesabını kabul etmiyor (cihazdaki parola " +
            "farklı). " + own,
        "cihaza özel parola": "Cihaz açık ama bu cihaz için tanımlı kullanıcı adını ya da parolayı kabul etmiyor. Cihaz ayrıntıları ▸ " +
          "Uzak bağlantı'dan düzeltilir.",
        "servis kapalı": "Ankamon bu cihazın yönetim servisine bugüne dek bağlanamadı: cihaz kapalı ya da yönetim servisi çalışmıyor."
      };
      // Servis yanıt vermiyorsa «girişi kabul etmiyor» açıklaması yanlış olur: yalnız anlık durum notu.
      if (this.serviceSilent(device)) {
        return `${note}\n\n${own}`;
      }
      const m = /^(Evet|Hayır) \((.*)\)$/.exec(text);
      const body = m ? (m[1] === "Evet" ? yes : no)[m[2]] : null;
      return [note, body].filter(Boolean).join("\n\n") || null;
    },

    /** Ankamon'un cihaza bağlanma yöntemi (kullanıcı isteği 2026-12-01; DevicesApi ssh_auth, ssh_own_password). */
    sshMethodText(device) {
      return device.ssh_auth === "key" ? "anahtar" : device.ssh_own_password ? "cihaza özel parola" : "parola";
    },

    /**
     * "Yönetilebilir" sütunu — TEK KAYNAK (Akıllı Tahtalar/grup grid'i, Ağ ▸ Varlıklar, Cihaz ayrıntıları). Açık (ağda canlı)
     * cihazda anlık ölçü (kullanıcı isteği 2026-12-11): yönetim girişi şu an başarılı değilse (DevicesApi manageable) —
     * servis kapalı ya da giriş reddediliyor — hemen «Hayır (yöntem)». Kapalı cihazda kararlı ölçü (kullanıcı isteği
     * 2026-11-24): daha önce en az bir kez başarılı oturum yoklaması (session_checked_at; worker tasks/session_probe yalnız
     * başarılı girişte yazar) varsa «Evet (yöntem)».
     * Giriş reddedilmeyip yoklama süresinde bitmiyorsa (DevicesApi ssh_slow) «yavaş yanıt veriyor» (kullanıcı isteği 2026-12-26).
     * Cihaz kendi sistemi dışında bir sistemle açıksa neden odur, ör. «ağdan kurulumda» (kullanıcı isteği 2026-12-30).
     */
    manageableText(device) {
      if (!device || device.passive) {
        return this.enrollStateText(device) || "Hayır (istemci değil)";
      }
      const method = this.sshMethodText(device);
      if (device.ssh_auth === "none") {
        return this.enrollStateText(device) || (device.approval_state === "declined" ? "Hayır (izni kapalı)" : "Hayır (onaysız)");
      }
      const foreign = this.foreignSystem(device);
      if (foreign) {
        return `Hayır (${foreign.text})`;
      }
      if (device.ssh_identity_changed) {
        return "Hayır (yönetim kimliği değişti)";
      }
      if (device.manageable ?? device.online) {
        return `Evet (${method})`;
      }
      if (device.ssh_slow) {
        return "Hayır (yavaş yanıt veriyor)";
      }
      if (device.ssh_login_failing || (device.alive ?? device.online)) {
        return `Hayır (${method})`;
      }
      return device.session_checked_at ? `Evet (${method})` : "Hayır (servis kapalı)";
    },

    /**
     * Onaylı ama şu an yönetilemeyen cihaz kendi işletim sistemi dışında bir sistemle mi açık: {text, hint} (backend
     * Core\ForeignSystem — eklentiler bildirir) ya da null.
     */
    foreignSystem(device) {
      return device && !device.passive && device.ssh_auth !== "none" && !(device.manageable ?? device.online)
        ? device.foreign_system || null
        : null;
    },

    /** manageableText "Evet" mi (yöntem parantezi sayılmadan). */
    manageableYes(device) {
      return this.manageableText(device).startsWith("Evet");
    },

    /**
     * SSH isteyen işler bu cihazda ŞU AN yapılamıyor mu (kullanıcı isteği 2026-12-04, vaka b8:27:eb:c3:a5:90 — Raspberry Pi 3):
     * cihaz açık (ağda canlı) ama «Yönetilebilir» Hayır — yönetim servisi yanıt vermiyor, giriş reddediliyor, cihaz onaysız ya da
     * SSH kimliği değişmiş. Böyle cihazda araç çubuğu ve sağ menünün SSH isteyen maddeleri kapalıdır (ui.DeviceOps.sshView —
     * menü gövdesi cihazı kapalı sayar), düğme ipucu nedeni söyler. Kapalı cihazda null (menü zaten kapalı cihaz menüsü).
     * @return {String|null} «Yönetilebilir» metni (ör. "Hayır (anahtar)") ya da null
     */
    sshBlocked(device) {
      if (!device || !(device.alive ?? device.online) || device.passive) {
        return null;
      }
      const text = this.manageableText(device);
      return text.startsWith("Evet") ? null : text;   // «Onay bekliyor» da yönetilemez
    },

    /** Cihaz açık, onaylı, kimliği aynı ama yönetim servisi yanıt vermiyor mu (giriş reddi değil). */
    serviceSilent(device) {
      return !!device && !device.passive && device.ssh_auth !== "none" && !device.ssh_identity_changed && !this.foreignSystem(device) &&
        !(device.manageable ?? device.online) && !device.ssh_login_failing && !!(device.alive ?? device.online);
    },

    /** Yönetim bağlantısı yanıt vermiyorsa hücre ipucu / Cihaz ayrıntıları notu (anlık durum); değilse null. */
    manageableNote(device) {
      const foreign = this.foreignSystem(device);
      if (foreign) {
        return foreign.hint;
      }
      const silent = this.serviceSilent(device);
      if (!silent && (!device || device.passive || (device.manageable ?? device.online) || !this.manageableYes(device))) {
        return null;
      }
      const last = device.session_checked_at
        ? `Son başarılı giriş: ${ankamon.util.Format.ago(device.session_checked_at)}.`
        : "Bugüne dek başarılı giriş yok.";
      const why = silent
        ? "Cihaz açık ama uzaktan yönetim servisi yanıt vermiyor (servis çalışmıyor ya da güvenlik duvarı engelliyor olabilir)."
        : "Uzaktan yönetim bağlantısı şu an yanıt vermiyor (cihaz kapalı olabilir).";
      return `${why} ${last} Komut, ekran gibi işlemler cihaz yeniden yanıt verince çalışır.`;
    },

    /**
     * "Marka / model" hücresi (kullanıcı isteği 2026-12-07): Varlıklar'daki Marka / model (elle > otomatik — DevicesApi asset_model),
     * yoksa cihazın donanım bilgisi (üretici + ürün adı; Cihaz ayrıntıları ▸ Cihaz ▸ Model). Varlıklar'daki karşılığı
     * page.Network.brandModel.
     */
    brandModel(device) {
      return String(device.asset_model || (device.facts && device.facts.product) || "").trim();
    },

    statusText(device) {
      return (device.alive ?? device.online) ? "Çevrimiçi" : "Kapalı";
    },

    /** «İstemci sürümü» sütununun (iki grid) başlık ipucu. */
    CLIENT_VERSION_HINT: "Cihazı Ankamon istemcisi yapan kurulum betiğinin bu cihazdaki sürümü. ⬆: daha yeni sürüm var; hazır komut " +
      "«İstemci güncelle» istemciyi en güncel betikle yeniden kurar. Bilinmiyor: istemci sürüm takibinden önce ya da kurulum betiği " +
      "kullanılmadan eklenmiş, veya sürümü henüz okunmamış.",

    /** Cihaz kaydı Ankamon istemcisi mi (kaydı var ve onaylı; varlığı yalnız temsil eden satır ile onaysız kayıt değil). */
    isClient(device) {
      return !!device && !device.passive && !device.asset_only && device.ssh_auth !== "none";
    },

    /**
     * «İstemci sürümü» hücresi (kullanıcı isteği 2026-12-22, 2026-12-27): cihazı Ankamon istemcisi yapan kurulum (katılım) betiğinin
     * bu cihazdaki sürümü. Son sürümün altındaysa yanında ⬆; izi olmayan istemcide «Bilinmiyor» (süzülüp toplu güncellenebilsin),
     * istemci olmayan varlıkta boş. DevicesApi/NetworkApi: enroll_version (kurulu) / enroll_latest (katalogdaki son). Tek kaynak: iki
     * grid ve Cihaz ayrıntıları kullanır.
     * @param device {Map} cihaz kaydı ya da varlık satırı
     * @param client {Boolean?} varlık istemci mi — varlık satırında çağıran söyler (isClient, bağlı cihaz kaydıyla)
     */
    enrollVersionText(device, client = this.isClient(device)) {
      const v = device.enroll_version;
      if (v === null || v === undefined) {
        return client ? "Bilinmiyor" : "";
      }
      const latest = device.enroll_latest;
      return latest !== null && latest !== undefined && v < latest ? `${v} ⬆` : String(v);
    },

    /** «İstemci sürümü» ipucu: kurulu ve son sürüm (eski → yeni), bilinmiyorsa nedeni ve ne yapılacağı; istemci değilse null. */
    enrollVersionHint(device, client = this.isClient(device)) {
      const v = device.enroll_version;
      if (v === null || v === undefined) {
        return client ? "Bu istemcinin kurulum sürümü bilinmiyor: sürüm takibi başlamadan (21.12.2026) ya da kurulum betiği kullanılmadan " +
          "eklenmiş, veya sürümü henüz okunmamış. Hazır komut «İstemci güncelle» en güncel betikle yeniden kurar ve sürümü yazar." : null;
      }
      const latest = device.enroll_latest;
      const latestDate = this.__dayText(device.enroll_latest_date);
      if (latest !== null && latest !== undefined && v < latest) {
        return `Kurulum betiği eski: sürüm ${v} → ${latest}${latestDate}. Hazır komut «İstemci güncelle» ile en güncel ` +
          "betikle istemcinin başına gidilmeden yeniden kurulur.";
      }
      return `İstemci en güncel kurulum betiğiyle kurulu: sürüm ${v}` +
        (latest !== null && latest !== undefined ? latestDate : "") + ".";
    },

    /** Cihaz ayrıntıları ▸ «İstemci sürümü» satırı: sürüm, tarihi ve güncel olup olmadığı (kullanıcı isteği 2026-12-27). */
    enrollVersionInfo(device, client = this.isClient(device)) {
      const v = device.enroll_version;
      if (v === null || v === undefined) {
        return client ? "Bilinmiyor — hazır komut «İstemci güncelle» güncel betikle kurunca yazılır" : "— (Ankamon istemcisi değil)";
      }
      const latest = device.enroll_latest;
      return v + this.__dayText(device.enroll_date) + (latest === null || latest === undefined ? ""
        : v < latest ? ` ⬆ — daha yeni sürüm var: ${latest}${this.__dayText(device.enroll_latest_date)}` : " — güncel");
    },

    /** «2026-12-25» → « (25.12.2026)»; tarih yoksa boş. */
    __dayText(iso) {
      return /^\d{4}-\d\d-\d\d$/.test(iso || "") ? ` (${iso.split("-").reverse().join(".")})` : "";
    },

    /** Ağ kartı bilgisi taze mi: okunma anı netifs_at (Windows'ta oturumdan daha seyrek okunur — göç 137), yoksa oturum yoklaması. */
    netifsFresh(device) {
      const at = device.netifs_at || device.session_checked_at;
      return !!(device.netifs && at) && Date.now() / 1000 - at < ankamon.page.Devices.CABLE_FRESH_S;
    },

    /**
     * "Wi-Fi" sütunu (ui.FactsView.wifiStatus kuralı). Bağlı/bağlı değil ve ağ adı, oturum yoklaması tazeyse
     * (netifs, 30 sn — CABLE_FRESH_S) ondan alınır; donanım bilgisi (facts) yalnız ilk tanınmada/Bilgi kartında
     * toplandığından günlerce eski kalabiliyor (bağlı görünüp bağlı olmayan cihaz). Bağlıysa "Bağlı (Ağ adı)".
     */
    wifiText(device) {
      const f = device.facts || {};
      const fresh = this.netifsFresh(device);
      const live = fresh && (device.netifs.ifaces || []).find(i => i.kind === "wifi");
      const merged = live ? Object.assign({}, f, live.state === 100
        ? { wifi_state: "connected", wifi_ssid: live.ssid || live.connection || "" }
        : { wifi_state: "disconnected" }) : f;
      return (ankamon.ui.FactsView.wifiStatus(merged) || { text: "" }).text;
    },

    cableText(device) {
      const wired = ((device.netifs && device.netifs.ifaces) || []).filter(i => i.kind === "ethernet");
      if (!device.online) {
        return "";
      }
      const fresh = this.netifsFresh(device);
      if (fresh) {
        if (!wired.length) {
          return "Kart yok";
        }
        if (wired.some(i => i.carrier && i.state === 100 && (i.ipv4 || []).length)) {
          return "Bağlı";
        }
        return wired.some(i => i.carrier) ? "Bağlantı yok" : "Takılı değil";
      }
      return device.cable_log ? "Bağlı (log)" : "";
    },

    /**
     * "Ses" sütunu (kullanıcı isteği 2026-11-23): son okunan ses durumu — sessizse "Sessiz", değilse "%45"; ses sınırı varsa
     * " ≤70" eki. Düzey sürekli yoklanmaz (2026-11-26: Ses kontrolü işleminden sonra / Ses durumunu oku — göç 069), sınır oturum
     * yoklamasından (göç 060, worker executor/soundstate.py); bkz. ui.devices.SoundControl.text.
     */
    soundText(device) {
      return ankamon.ui.devices.SoundControl.text(device);
    },

    /**
     * "Oturum" sütununun metni: çevrimdışı ya da henüz yoklanmamış cihazda boş (bilinmiyor), oturum
     * yoksa "Oturum kapalı", varsa kullanıcı adı — oturum kilitliyse (dm-tool lock) "(kilitli)" ekiyle.
     * Ankamon ekran kilidi (Ekran ▸ Kilitle) ayrıca " / Kilitli" ile eklenir (bkz. worker executor/screenlock.py).
     */
    sessionText(device) {
      if (!device.online || !device.session_checked_at) {
        return "";
      }
      if (device.no_graphics === true && !device.session_username) {
        return ankamon.ui.table.SessionRenderer.NO_GFX;
      }
      let text = "Oturum kapalı";
      if (device.session_username) {
        text = device.session_locked ? `${device.session_username} (kilitli)` : device.session_username;
      }
      const names = { keyboard: "Klavye", mouse: "Fare", touch: "Dokunmatik" };
      const input = (device.input_locks || []).map(d => names[d] || d).join("+");
      return (device.screen_locked ? `${text} / Kilitli` : text) + (input ? ` / ${input} kilitli` : "");
    },

    // Kilit teyidinden sonra kutucuk akışının yenilenmesi için en uzun bekleme (bkz. __refreshTile).
    TILE_REFRESH_MS: 8000,
    // "Kapanıyor…" yazısı (bkz. __sessionOps shutdownSent) cihaz bu süre içinde kapanmadıysa kalkar.
    SHUTDOWN_NOTE_MS: 3 * 60 * 1000,
    // "Yeniden başlatılıyor…" (bkz. __sessionOps rebootSent) en çok bu süre; cihaz kapanıp açılınca daha önce kalkar.
    REBOOT_NOTE_MS: 5 * 60 * 1000,
    // Yeniden başlatmada kutucuk bu süreden sonra yeniden canlıya geçerse cihaz açılmış sayılır (cihaz listesi kısa
    // yeniden başlatmada çevrim dışını hiç görmeyebilir — oturum yoklaması 30 sn'de bir; bkz. __queueLiveWhoami).
    REBOOT_LIVE_MS: 20 * 1000,
    // Bilgisayarı aç (WoL) sonrası kapalı kutucuğun ortasında "Cihazın açılması bekleniyor… 3:42" geri sayımı bu süre
    // sürer (kullanıcı isteği 2026-11-26; bkz. __wolWaitUntil, screen/index.html Tile.wolWaitText).
    WOL_WAIT_MS: 4 * 60 * 1000,
    // WoL zamanları sayfa yenilense de geri sayım sıfırlanmasın diye bu sekmede saklanır (sessionStorage).
    WOL_WAIT_STORE: "ankamon.devices.wolSentAt",
    // Cihazın Wi-Fi radyosu değişti (Wi-Fi Monitör eklentisi geçici açıp kapattı): liste bir kez tazelenir. Ad eklentideki
    // ankamonext.wifi.WifiMonitor.RADIO_CHANGED ile aynı (çekirdek eklentiyi adıyla bilmez).
    WIFI_RADIO_CHANGED: "ankamon.wifimon.radio",
    // "Kapanıyor…" yazan cihaz kapanınca kutucukta bu süre "Kapandı" görünür, sonra kutucuk kalkar/kapalıya döner
    // (kullanıcı isteği 2026-11-13; süre iframe'de: screen/index.html CLOSED_NOTE_MS). Bilgi biraz daha uzun gönderilir.
    CLOSED_NOTE_MS: 3000,

    // Ekran görünümü kapandıktan (Liste ya da başka sayfa) bu kadar sonra önizleme akışları duraklar
    // (kutucuklar son görüntüleriyle kalır — bkz. __pausePreview).
    SCREENS_STOP_MS: 10000,

    // "online" artık API'de canlı hesaplanıyor (bkz. sınıf başı not); bu süre doğrudan algılama
    // gecikmesine eklenir, o yüzden eskisinden (20000) küçültüldü.
    REFRESH_MS: 5000,
    /** Ekran pencerelerinin gizli sayfadan son beslendiği an (iki örnek ortak; bkz. __feedScreenWindows). */
    __fedAt: 0,

    /**
     * Kutucukların oturum/işlem durumu (cihaz id → durum). Varlıklar ve varlık gruplarının Ekranlar görünümleri aynı kutucukları
     * paylaşır (bkz. ui.devices.ScreenFrame): sol alttaki yazı ve süren işlem de ortaktır, görünüm değişince yeniden sorgulanmaz.
     */
    TILE_STATES: new Map()
  },

  destruct() {
    qx.event.message.Bus.unsubscribe(ankamon.ui.network.JoinedClientNotices.CHANGED, this.__onClientsChanged, this);
    qx.event.message.Bus.unsubscribe(ankamon.ui.network.Ops.MEMBERSHIP_CHANGED, this.__onMembershipChanged, this);
    qx.event.message.Bus.unsubscribe(ankamon.ui.devices.SensorSetupNotice.STARTED, this.__showSensors, this);
    qx.event.message.Bus.unsubscribe(ankamon.ui.PageSwitch.REVEALED, this.__checkScreens, this);
    if (this.__timer) {
      this.__timer.stop();
      this.__timer.dispose();
    }
    if (this.__screensTimer) {
      this.__screensTimer.stop();
      this.__screensTimer.dispose();
    }
    // Eklenti görünümünün (Mimari) planı açıksa eklentinin kaynakları (görünmeyen kroki çerçevesi, dinleyicisi) bırakılır.
    const plan = this.__plan;
    this.__plan = null;
    if (plan && plan.handle && plan.handle.close) {
      try {
        plan.handle.close();
      } catch (e) {
        // yok ediliyor: eklentinin kapanış hatası önemsiz
      }
    }
    ankamon.ui.devices.ScreenFrame.release(this);
    if (this.__onMessage) {
      window.removeEventListener("message", this.__onMessage);
    }
    if (this.__onSelectAllKey) {
      window.removeEventListener("keydown", this.__onSelectAllKey, true);
    }
    if (this.__sliderThemeListener) {
      qx.theme.manager.Meta.getInstance().removeListenerById(this.__sliderThemeListener);
    }
    if (this.__onScreenWindows) {
      qx.event.message.Bus.unsubscribe(ankamon.ui.DeviceOps.SCREEN_WINDOWS, this.__onScreenWindows, this);
    }
    if (this.__onChatWindows) {
      qx.event.message.Bus.unsubscribe(ankamon.ui.chat.Window.CHANGED, this.__onChatWindows, this);
    }
    if (this.__onWifiRadio) {
      qx.event.message.Bus.unsubscribe(ankamon.page.Devices.WIFI_RADIO_CHANGED, this.__onWifiRadio, this);
    }
    if (this.__onScreenKvkk) {
      qx.event.message.Bus.unsubscribe(ankamon.ui.devices.EkranIzlemeKvkk.CHANGED, this.__onScreenKvkk, this);
    }
    if (this.__onExtChanged) {
      qx.event.message.Bus.unsubscribe(ankamon.ext.Extensions.CHANGED, this.__onExtChanged, this);
    }
  },

  members: {
    __onClientsChanged() {
      if (this.isSeeable()) {
        this.refresh();
      }
    },

    /** Grup üyeliği/yetkisi değişti: görünürse hemen, art arda gelenler birleştirilerek tazelenir (bkz. Ops.refreshOnMembership). */
    __onMembershipChanged() {
      ankamon.ui.network.Ops.refreshOnMembership(this);
    },

    __timer: null,
    __table: null,
    __note: null,
    __shownDevices: null,
    __columns: null,
    __filterFields: null,
    __views: null,
    __viewButtons: null,
    __viewReady: false,
    __listPage: null,
    /** Liste'nin görünüm biçimleri (ui.network.AssetViewModes; gömülüyken Varlıklar'ınki). */
    __listModes: null,
    __actionBar: null,
    __onSelectAllKey: null,

    /** Ekran görünümündeyken araç çubuğu da sağ menü gibi sonucu kutucuklarda gösterir. */
    __barSessionOps() {
      const screens = this.__screensPage && this.__views.getSelection()[0] === this.__screensPage;
      return screens ? this.__sessionOps() : null;
    },

    /**
     * Shell OPEN_PAGE (Genel bakış kartları): liste görünümüne geçer ve Durum süzgecini verilen
     * metne ("Çevrimiçi" | "Kapalı" | "" = hepsi) ayarlar; diğer sütun süzgeçleri temizlenir.
     * Süzgeç kutuları başlık ilk çizildiğinde oluşur (bkz. Base._addColumnFilters) — henüz yoksa
     * kısa aralıklarla yeniden denenir.
     */
    openWith(opts, tries = 0) {
      if (!("status" in opts)) {
        return;
      }
      if (this.__viewButtons) {
        this.__viewButtons.get("list").setValue(true);
      }
      const fields = this.__filterFields || {};
      if (!fields.status) {
        if (tries < 20) {
          qx.event.Timer.once(() => this.openWith(opts, tries + 1), this, 100);
        }
        return;
      }
      Object.entries(fields).forEach(([id, field]) => field.setValue(id === "status" ? opts.status : ""));
    },
    __devices: null,
    __rows: null,
    __screensPage: null,
    __screenView: null,
    __frame: null,
    /** Kullanıcının ekran izleme onayı yokken önizleme yerine gösterilen bilgi kutusu (bkz. __buildKvkkNotice, __checkScreens). */
    __kvkkNotice: null,
    /** «Ekranlar şu an öteki pencerede» (masaüstü modunda iki pencere; bkz. __checkScreens). */
    __elsewhere: null,
    __screensTimer: null,
    __screensHiddenAt: null,
    __screensRunning: false,
    __previewKey: null,
    __previewMenu: null,
    __onMessage: null,
    __screenRes: null,
    __sizeLabel: null,
    __autoSize: false,
    __fitting: false,
    __fitReset: false,
    __fitResizeId: null,
    __shownDevices: null,
    __whoamiState: null,
    __wolSentAt: null,
    __offlineRefreshQueued: false,
    __liveQueue: null,
    __applyingPreview: false,
    __metrics: null,

    /** Sol menüde seçili varlık grubu (0: grupsuz — eski Akıllı Tahtalar listesi). */
    __group: 0,

    /** Ağ ▸ Varlıklar'a gömülüyse ayarları (bkz. construct), değilse null. */
    __embed: null,

    /** Gömülü görünümün seçimi: Varlıklar grid'indeki işaretler kutucuklara taşınır. @param ids {Array} cihaz kayıt kimlikleri */
    setCheckedDevices(ids) {
      const wanted = new Set(ids);
      (this.__rows || []).forEach(row => { row.cells[1] = wanted.has(row.device.id); });
      this.__apply();
      this.__updateActionState();
    },

    /** @return {Array} işaretli cihaz kayıtlarının kimlikleri */
    getCheckedDeviceIds() {
      return this.__table ? this._checkedIds(this.__table) : [];
    },

    /** Gömülü görünümde Varlıklar'ın süzgeci/listesi değişti: kutucuklar yeniden süzülür. */
    applyScope() {
      if (this.__rows) {
        this.setCheckedDevices(this.getCheckedDeviceIds());
      }
    },

    /**
     * Sol menüde bir varlık grubu seçildi (kullanıcı isteği 2026-11-23: Akıllı Tahtalar sabit menü değil, her grup bu sayfayı
     * araç çubuğu ve Ekranlar ile açar): liste o grubun üyeleri olur — cihaz kaydı olanlar yönetilebilir, olmayanlar pasif
     * satır (GET /devices?group=). Grup değişince liste hemen boşaltılır (öteki grubun satırları görünmesin).
     * @param id {Integer} varlık grubu (0: grupsuz)
     */
    setGroup(id) {
      id = id || 0;
      if (id === this.__group) {
        return;
      }
      this.__group = id;
      if (this.__table) {
        this.__devices = new Map();
        this.__rows = [];
        this.__groupLoading = true;
        // Eski kutucuklar yeni liste gelene dek durur (bkz. __pushPreview); liste gecikirse artık o grubun olmadıklarından kalkar.
        qx.event.Timer.once(() => !this.isDisposed() && this.__group === id && this.__groupLoading && this.__pushPreview(true), this,
          ankamon.ui.PageSwitch.REVEAL_MAX_MS);
        // Bu grubun kayıtlı süzgeçleri; önceki grubun kutulardaki değerleri bu gruba taşınmaz (kullanıcı isteği 2026-12-09).
        if (this.__filterFields && this.__filterFields.restoreSaved) {
          this.__filterFields.restoreSaved();
        }
        this.__apply();
      }
    },

    /** @return {Integer} seçili varlık grubu (0: yok). */
    getGroup() {
      return this.__group;
    },

    /** Grup değişti, listesi henüz gelmedi (bkz. setGroup). */
    __groupLoading: false,

    /**
     * Sayfa gizliyken açık duran ekran pencereleri (ui.DeviceOps): başlıkları, kilitleri, sesi ve alt barı bu sayfanın
     * yenilemesiyle besleniyordu. Pencere varsa yalnız onların verisi okunur, gizli tablo çizilmez. Cihazlar'ın iki örneği
     * (grup sayfası ve Varlıklar'a gömülü) olabilir: turu ilk gelen yapar.
     */
    async __feedScreenWindows() {
      const D = ankamon.page.Devices;
      if (!ankamon.ui.DeviceOps.hasScreenWindows() || Date.now() - D.__fedAt < D.REFRESH_MS / 2) {
        return;
      }
      D.__fedAt = Date.now();
      try {
        const [devices, metrics] = await Promise.all([ankamon.io.Api.get("/devices?all=1"), ankamon.io.Api.get("/metrics/latest")]);
        ankamon.ui.DeviceOps.syncScreenLocks(devices.devices, { metrics: metrics.latest || {}, hidden: this.__statsHidden(),
          statsOn: (this.__screenView || this.__loadScreenView()).stats });
      } catch (e) {
        // arka plan beslemesi: sonraki turda yeniden denenir
      }
    },

    async _refresh() {
      const F = ankamon.util.Format;
      const group = this.__group;
      const [devices, metrics] = await Promise.all([
        // Gömülü görünüm bütün cihaz kayıtlarından seçer (Varlıklar araç çubuğuyla aynı küme).
        ankamon.io.Api.get("/devices" + (this.__embed ? "?all=1" : group ? `?group=${group}` : "")),
        ankamon.io.Api.get("/metrics/latest"),
        // Kutucuklardaki ağ simgelerinin renkleri (bkz. ui.network.Ops.colorNetifs); 2 dk önbellekli, hata tazelemeyi bozmaz.
        ankamon.ui.network.Ops.ensureNetworks(this._user)
      ]);
      if (group !== this.__group) {
        return; // yanıt gelene dek başka gruba geçildi: eski grubun listesi yenisini ezmesin
      }
      this.__groupLoading = false;
      // Kendiliğinden tazelemede kullanıcının o anki işaretlemeleri kaybolmasın. İstek SONRASI okunur: önce okununca
      // istek sürerken yapılan işaretleme (fare, Ctrl+A) yanıt gelince eski listeyle geri alınıyordu (2026-11-05).
      const wasChecked = this.__table ? new Set(this._checkedIds(this.__table)) : new Set();
      this.__devices = new Map(devices.devices.map(b => [b.id, b]));
      this.__metrics = metrics.latest || {};
      ankamon.ui.DeviceOps.syncScreenLocks(devices.devices, { metrics: this.__metrics, hidden: this.__statsHidden(),
        statsOn: (this.__screenView || this.__loadScreenView()).stats });
      const unit = (v, suffix) => v === null || v === undefined ? "" : v + suffix;
      const mbit = v => v === null || v === undefined ? "" : v.toFixed(v < 10 ? 2 : 1);   // birim sütun başlığında
      // cells[0]=kimlik, cells[1]=onay kutusu, cells[2..]=sütunlar.
      this.__rows = devices.devices.map(device => {
        const m = metrics.latest[device.id] || {};
        return {
          device,
          cells: [
            device.id, wasChecked.has(device.id),
            ankamon.page.Devices.statusText(device),
            ankamon.page.Devices.manageableText(device),
            ankamon.page.Devices.enrollVersionText(device),
            device.label || device.hostname || device.ip,
            device.hostname, device.ip, device.mac, device.wifi_mac || "", device.passive ? device.os_name || "" : ankamon.ui.devices.Platforms.label(ankamon.ui.devices.Platforms.familyOf(device)) + (device.os_name ? " — " + device.os_name : ""),
            ankamon.page.Devices.sessionText(device),
            ankamon.page.Devices.wifiText(device),
            ankamon.page.Devices.cableText(device),
            ankamon.page.Devices.soundText(device),
            // Disk ve RAM: Cihaz ayrıntıları ▸ Donanım ile TEK kaynak (facts.phys_* — kullanıcı isteği 2026-12-16).
            ankamon.ui.network.HardwareColumns.disk(device.facts),
            ankamon.ui.network.HardwareColumns.ram(device.facts),
            device.facts.bios_version || "", device.facts.kernel_version || "", device.facts.motherboard_model || "",
            device.facts.cpu_model || "", device.facts.cpu_phys_cores || "",
            F.percent(m.cpu_percent), F.percent(m.mem_percent), F.percent(m.disk_percent),
            mbit(m.net_rx_mbit), mbit(m.net_tx_mbit),
            unit(m.cpu_temp, " °C"), unit(m.case_temp, " °C"), unit(m.disk_temp, " °C"),
            unit(m.fan_rpm, " RPM"), ankamon.page.Devices.cmosText(m),
            ankamon.page.Devices.chargeText(m),
            device.sensors_at ? "Var" : "Yok",
            ankamon.ui.network.AddedTime.text(device), F.ago(device.last_seen_at), F.ago(device.last_log_at),
            device.location || "",
            device.network_name || "",
            device.mac_vendor || "",
            ankamon.page.Devices.brandModel(device),
            ankamon.ui.network.PerfScore.text(device),
            ankamon.ui.network.BootSettings.text(device)
          ]
        };
      });
      this.__rows.forEach(row => this.__extCells(row));
      this.__syncClassColumn(group, devices.devices);
      this.__apply();
      this.__actionBar.refresh();
      this.__syncScreensButton(devices.devices);
      // Yalnız liste boşken nedenini yazar; sayılar ve açıklamalar grid'in altında durmaz (kullanıcı isteği 2026-12-30).
      const note = devices.devices.length ? ""
        : group ? "Bu grupta varlık yok. Ağ ▸ Varlıklar'da işaretleyip sağ menüdeki Grup ▸ Gruba ekle ile ekleyebilirsiniz."
          : "Henüz kayıtlı cihaz yok. Cihazlar log göndermeye başladığında kendiliğinden listelenir; elle de ekleyebilirsiniz.";
      this.__note.set({ value: note, visibility: note ? "visible" : "excluded" });
    },

    /**
     * Eklenti sütunlarının hücreleri (bkz. constructor __extColumns): satırın çekirdek hücreleri arasına, sütunun __columns'taki
     * konumuna girer (soldan sağa — önceki eklentilerin hücreleri sonrakilerin konumunu zaten kaydırmıştır). Hata veren eklenti
     * hücresi boş kalır.
     */
    __extCells(row) {
      this.__columns.forEach((column, index) => {
        if (typeof column.extValue !== "function") {
          return;
        }
        let value = "";
        try {
          value = column.extValue(row.device) ?? "";
        } catch (e) {
          qx.log.Logger.error(this, `Eklenti sütunu (${column.id}) değeri alınamadı: ${e}`);
        }
        row.cells.splice(2 + index, 0, value);
      });
    },

    /**
     * Varlık grubunda yalnız akıllı tahtalara ait eklenti sütunları (addDeviceColumn boardsOnly — ör. Tahta sınıfı) grupta en az
     * bir akıllı tahta varsa görünür, yoksa gizlidir (kullanıcı isteği 2026-12-01). Yalnız grup ya da durum değişince uygulanır:
     * kullanıcı o sırada sütun menüsünden değiştirebilir.
     */
    __syncClassColumn(group, devices) {
      const state = group ? `${group}:${devices.some(b => b.asset_is_board)}` : "";
      if (state === this.__classColumnState) {
        return;
      }
      this.__classColumnState = state;
      if (group) {
        this.__table.setUserData("visibilityAuto", true);
        try {
          this.__columns.forEach((column, index) => {
            if (column.extBoardsOnly) {
              this.__table.getTableColumnModel().setColumnVisible(2 + index, state.endsWith("true"));
            }
          });
        } finally {
          this.__table.setUserData("visibilityAuto", null);
        }
      }
    },
    __classColumnState: "",
    __extColumns: null,

    /**
     * Araç çubuğunun sağındaki sayılar (ui.devices.ActionBar getCounts): grubun/listenin bütün varlıkları ve sütun süzgeçlerine
     * uyanlar. Çevrim içi = ağda canlı (alive), Durum sütunuyla aynı ölçü. @return {Map|null} liste henüz okunmadıysa null
     */
    __counts() {
      if (!this.__rows || this.__groupLoading) {
        return null;
      }
      const shown = this.__shownDevices || [];
      const online = shown.filter(b => !!(b.alive ?? b.online)).length;
      const passive = shown.filter(b => b.passive).length;
      return {
        total: this.__rows.length,
        shown: shown.length,
        filtered: this.__columns.some(c => this.__filterFields[c.id] && (this.__filterFields[c.id].getValue() || "").trim()),
        tip: [`Süzülenlerin ${online} tanesi çevrim içi, ${shown.length - online} tanesi çevrim dışı`,
          passive ? `${passive} tanesi Ankamon istemcisi değil` : ""].filter(Boolean)
      };
    },

    /** Araç çubuğundaki sayıları tazeler (gömülü görünümde Varlıklar çağırır: süzgeç orada). */
    refreshCounts() {
      if (this.__actionBar) {
        this.__actionBar.refreshCounts();
      }
    },

    /** Boş alana sağ tık (kullanıcı isteği 2026-12-30): Varlık ekle… (satır menüsünde yok), Ağı tara, Listeyi tazele. */
    __emptyMenu() {
      const menu = new qx.ui.menu.Menu();
      if (this._can("devices.manage")) {
        menu.add(ankamon.page.Devices.addButton(this._user, () => this.refresh()));
        menu.add(new qx.ui.menu.Separator());
      }
      ankamon.ui.DeviceOps.emptyAreaItems(this._user, () => this.refresh()).forEach(item => menu.add(item));
      return menu;
    },

    /** Her sütunun altındaki metin kutularını (Excel tarzı sütun filtresi) uygular. */
    __apply() {
      // Eklenti kancası: Durum kutusuna yazılan metni bir eklenti üstlenebilir (bkz. ankamon.ext.Extensions).
      const status = this.__filterFields && this.__filterFields.status;
      if (status && ankamon.ext.Extensions.handle("devices.statusFilter", (status.getValue() || "").trim(), this)) {
        status.setValue("");
        return;
      }
      if (!this.__rows) {
        return;
      }
      // cells[0] kimlik, cells[1] onay kutusu; sütun i'nin değeri cells[i + 2]'dedir.
      const colFilters = this.__columns
        // Süzgeç kutusu başlık hücresi ilk çizildiğinde oluşur (bkz. Base._addColumnFilters); henüz
        // çizilmemiş (ekran dışı/gizli) sütunda yoktur — süzgeçsiz sayılır.
        .map((column, index) => ({ index: index + 2, text: ((this.__filterFields[column.id] || { getValue: () => "" }).getValue() || "").toLowerCase().trim() }))
        .filter(f => f.text);

      // Gömülü görünüm: yalnız Varlıklar grid'inde o an listelenen (süzülmüş) varlıkların cihaz kayıtları.
      const scope = this.__embed ? this.__embed.assets() : null;
      let shown = this.__rows.filter(({ cells, device }) =>
        (!scope || scope.rank.has(device.id)) && colFilters.every(f => ankamon.page.Base.filterMatch(cells[f.index], f.text)));
      if (scope) { // kutucuk sırası = Varlıklar grid'inin satır sırası
        shown = shown.sort((a, b) => scope.rank.get(a.device.id) - scope.rank.get(b.device.id));
      }
      // Sıralı listede setData önce sırasız veriyle dataChanged, sonra yeniden sıralayıp metaDataChanged yayar
      // (Base.keepSortOnReload): aradaki sırasız sıra kutucuklara gitmesin — her tazelemede kutucuklar iki kez
      // yer değiştiriyor, tam ekrandaki kutucuk DOM'da taşınınca tam ekrandan düşüyordu. Sıra bir kez, sonda eşitlenir.
      this.__settingRows = true;
      try {
        // Varlıklar grid'i sütunla sıralıysa o sıra, değilse (gömülü ya da değil) sürükle-bırak sırası.
        const steady = scope && scope.sorted ? shown : this.__inScreenOrder(shown);
        this.__steadyIds = steady.map(r => r.device.id);
        this.__table.getTableModel().setData(steady.map(r => r.cells));
      } finally {
        this.__settingRows = false;
      }
      // __shownDevices'ı __syncShownOrder tablonun satır sırasıyla kurar; burada süzgeç sırasıyla (sırasız) yeniden
      // yazmak, sütunla sıralı listede bir sonraki kutucuk güncellemesinde Ekranlar'ı sürükle-bırak sırasına döndürüyordu.
      this.__syncShownOrder();
      this.refreshCounts();
    },

    /**
     * Listenin sütunla sıralanmamış (varsayılan) sırası: kutucukların sürükle-bırakla kaydedilen sırası
     * (bkz. __screenOrder, AuthApi::screenOrder) — o sıradakiler önce, sıralanmamışlar (yeni cihaz) doğal
     * sırayla sona. Sütun başlığıyla sıralanınca o sıra geçerlidir (Base.keepSortOnReload).
     */
    __inScreenOrder(rows) {
      const order = this.__screenOrder || (this._user && this._user.screen_order) || [];
      const rank = new Map(order.map((id, i) => [id, i]));
      const ranked = rows.filter(r => rank.has(r.device.id)).sort((a, b) => rank.get(a.device.id) - rank.get(b.device.id));
      return ranked.concat(rows.filter(r => !rank.has(r.device.id)));
    },

    /** Kutucukların tablo sıralamasından bağımsız sırası (cihaz kimlikleri; bkz. __apply, __syncShownOrder). */
    __steadyIds: null,

    /** Tablo, değeri her ölçümde değişen bir sütuna (live) göre mi sıralı. */
    __sortedLive() {
      const column = this.__columns[this.__table.getTableModel().getSortColumnIndex() - 2];
      return !!(column && column.live);
    },

    /**
     * Gösterilen cihazlar, tablonun o anki satır sırasıyla; Ekranlar kutucukları aynı sırada çizilir. Liste ölçüm sütununa göre
     * (live — CPU, ağ trafiği, sıcaklık…) sıralıysa satırlar her tazelemede yer değiştirir; kutucuklar sıralama yokmuş gibi
     * yerinde kalır (kullanıcı isteği 2026-12-23).
     */
    __syncShownOrder() {
      if (!this.__rows || this.__settingRows) {
        return;
      }
      const byId = new Map(this.__rows.map(r => [r.device.id, r.device]));
      const model = this.__table.getTableModel();
      const shown = [];
      for (let i = 0; i < model.getRowCount(); i++) {
        const device = byId.get(model.getValue(0, i));
        if (device) {
          shown.push(device);
        }
      }
      if (this.__sortedLive()) {
        const rank = new Map((this.__steadyIds || []).map((id, i) => [id, i]));
        shown.sort((a, b) => rank.get(a.id) - rank.get(b.id));
      }
      this.__shownDevices = shown;
      this.__pushPreview();
    },

    /**
     * Ekran görünümü: grid'de o an listelenen (süzülmüş) cihazların canlı ekran önizlemeleri.
     * Önizlemeler /screen/ sayfasının gömülü kipidir (spec.embed, q=thumb — küçük ve düşük kare hızlı;
     * komut loguna yazılmaz, bkz. ekran köprüsü nolog). Görünüm kapanınca (Liste işaretlendi ya da
     * başka bir sayfa) SCREENS_STOP_MS sonra akışlar duraklatılır (yük tasarrufu; bkz. __pausePreview) —
     * iframe ve kutucuklar son görüntüleriyle yerinde kalır, yeniden kurulmaz; dönülünce akışlar sürer.
     * Kutucuklar alttaki slider'la topluca, kenarlarından sürükleyerek tek tek boyutlandırılır.
     * Kutucuk sağ menüsü grid satırınınkiyle AYNI (__rowMenu); "Kullanıcı/oturum ▸ Oturumları sorgula" (bkz.
     * __openPreviewMenu, DeviceOps.menu) — SSH ile anlık sorgu sonucu (bkz. __whoamiState, worker/ankamon/executor/
     * whoami.py) sol altta gösterilir (bkz. __previewList, docker/rootfs/screen'de Tile.setWhoami).
     * "Oturum aç"/"Oturumu kapat" da önizlemeden açılınca iş penceresi açmaz; ilerleme ve sonuç aynı
     * yerde görünür (bkz. __sessionJob). Eskiden device_sessions'ın (log tabanlı)
     * kaydı otomatik gösteriliyordu; bazen yanlış/bayat çıktığı bildirildiğinden kaldırıldı — artık
     * yalnız kullanıcı isteğiyle, anlık sorgulanır.
     *
     * Kutucuklar tıklanınca seçilir (Shift ile aralık, Ctrl ile tekli ekleme, boş alana basılı
     * tutup sürükleyerek dikdörtgenle çoklu seçim — hepsi iframe içinde, bkz. docker/rootfs/
     * screen/index.html). Çoklu seçimde sağ menünün toplu etki gösteren maddeleri (bkz. __rowMenu/
     * DeviceOps.menu) seçili TÜM cihazlara uygulanır. Kutucuklar sürükle-bırakla yeniden sıralanabilir;
     * yeni sıra "tm-reorder" ile buraya iletilip kullanıcı başına kalıcı kaydedilir (bkz.
     * __saveScreenOrder, AuthApi::screenOrder) — __previewList bu sırayı uygular.
     */
    __createScreensPage() {
      const page = new qx.ui.container.Composite(new qx.ui.layout.VBox());
      // qx.ui.embed.Iframe yerine düz <iframe> (Html bileşeni): Iframe her pointerdown'da üstüne saydam
      // bir "blocker" koyuyor ve sekme düğmesine tıklandıktan sonra bu katman açık kalıp kutucuklara
      // tıklama/sağ tığı yutuyordu (ölçüldü). Html bileşeninde böyle bir katman yok.
      this.__frame = new qx.ui.embed.Html("").set({ overflowX: "hidden", overflowY: "hidden" });
      // Eklenti görünümünün (Mimari) sekme ve yakınlık satırı: kutucukların üstünde, yalnız o görünümde (bkz. __showPlanView).
      page.add(this.__createPlanRow());
      page.add(this.__frame, { flex: 1 });
      // Kullanıcı ekran izleme bildirimini onaylamadıysa çerçeve yerine bu bilgi kutusu gösterilir (bkz. __checkScreens).
      this.__kvkkNotice = this.__buildKvkkNotice();
      this.__kvkkNotice.exclude();
      page.add(this.__kvkkNotice, { flex: 1 });
      this.__elsewhere = this.__buildElsewhere();
      page.add(this.__elsewhere, { flex: 1 });
      this.__screenRes = new Map(); // cihaz id → ekran genişliği (px), bkz. "tm-res"
      this.__sizeRow = this.__createSizeRow();
      page.add(this.__sizeRow);
      this.__screensPage = page;
      this.__screenOrder = (this._user && this._user.screen_order) || [];

      this.__onMessage = e => {
        const el = this.__iframeEl();
        if (!el || e.source !== el.contentWindow || e.origin !== window.location.origin || !e.data) {
          return;
        }
        if (e.data.type === "tm-spread") {
          this.__expandFrame(!!e.data.on);
        } else if (e.data.type === "tm-ready") {
          this.__expandFrame(false); // sayfa yeni yüklendi: yayılmış çerçeve kalmaz
          this.__previewKey = null; // sayfa yeni yüklendi: güncel listeyi yeniden gönder
          this.__planSentKey = null; // plan da (yoksa "plan yok": önceki sahibin planı kalmasın)
          this.__pushPlan();
          this.__pushPreview();
          this.__pushSize(false);
          if (this.__autoSize) {
            this.__requestFit(false);
          }
          if (!this.__fitResizeId) {
            // Varsayılan boyuttayken pencere/kenar çubuğu genişliği değişince satırdaki ekran sayısı korunur.
            this.__fitResizeId = this.__frame.addListener("resize", () => this.__autoSize && this.__requestFit(false));
          }
          this.__pushView();
          this.__pausePreview(this.__screensPaused); // sayfayı duraklamış bir görünümden devralmış olabilir
          this.__pushSelection();
          this.__pushPopped();
          this.__pushChat();
        } else if (e.data.type === "tm-planzoom") {
          this.__planZoomLabel.setValue(Math.round((Number(e.data.zoom) || 1) * 100) + " %");
        } else if (e.data.type === "tm-planmenu") {
          this.__openPlanRoomMenu(e.data.floor, e.data.room, e.data.x, e.data.y);
        } else if (e.data.type === "tm-select") {
          this.__checkFromPreview(e.data.ids || []);
        } else if (e.data.type === "tm-click") {
          qx.ui.menu.Manager.getInstance().hideAll();
        } else if (e.data.type === "tm-areamenu") {
          this.__openAreaMenu(e.data.x, e.data.y);
        } else if (e.data.type === "tm-menu") {
          this.__openPreviewMenu(e.data.id, e.data.x, e.data.y, e.data.ids);
        } else if (e.data.type === "tm-soundmenu") {
          // Kutucuktaki ses simgesi = sağ menü Yönet ▸ Ses kontrolü (seçimin parçasıysa bütün seçime — kullanıcı isteği 2026-11-24).
          const device = this.__devices.get(e.data.id);
          const ids = e.data.ids && e.data.ids.includes(e.data.id) ? e.data.ids : [e.data.id];
          if (device) {
            ankamon.ui.devices.SoundControl.openMenuAt(ids.map(i => this.__devices.get(i)).filter(Boolean), this._user,
              this.__iframeEl(), e.data.x, e.data.y);
          }
        } else if (e.data.type === "tm-statsmenu") {
          this.__openStatsMenu(e.data.id, e.data.x, e.data.y, e.data.ids);
        } else if (e.data.type === "tm-show") {
          // Kutucuğun ekran alanına çift tıklama = sağ menüdeki "Ekranı göster" (yalnız o cihaz).
          const device = this.__devices.get(e.data.id);
          if (device && device.online && this._can("screen")) {
            if (e.data.nosession && this._can("devices.login") && ankamon.ui.devices.Platforms.familyOf(device) === "windows") {
              // Açık oturumu olmayan Windows: büyük kutu açılmadan önce hesaplar listelenir, seçilene parolayla oturum açılır
              // (kullanıcı isteği 2026-12-13); «Giriş ekranını izle» doğrudan büyük kutuyu açar.
              ankamon.ui.devices.SessionLoginDialog.open(device).then(r => {
                if (!r) {
                  return;
                }
                if (r.acc) {
                  this.__sessionOps().login([device], r.acc, r.password);
                }
                ankamon.ui.DeviceOps.screen([device], this._user);
              });
              return;
            }
            ankamon.ui.DeviceOps.screen([device], this._user);
          }
        } else if (e.data.type === "tm-details") {
          // Önizlemesi sağlıklı gelmeyen kutucuğa çift tıklama: Cihaz ayrıntıları (kullanıcı isteği 2026-12-27).
          this.__details(this.__devices.get(e.data.id));
        } else if (e.data.type === "tm-diskmenu") {
          // Alt bardaki disk/USB simgesine sağ tıklama: o diskin hazır komutları (kullanıcı isteği 2026-12-27).
          ankamon.ui.devices.DiskIconMenu.openAt(this.__devices.get(e.data.id), this._user, this.__iframeEl(), e.data);
        } else if (ankamon.ui.DeviceOps.ICON_MESSAGES.includes(e.data.type)) {
          ankamon.ui.DeviceOps.iconMessage(e.data, this.__devices.get(e.data.id), this._user, this.__iframeEl());
        } else if (e.data.type === "tm-exticon") {
          // Eklenti kutucuk simgesine (ör. mic/cam) çift tıklama: eklenti kancası ele alır (bkz. ext.Extensions).
          ankamon.ext.Extensions.handle("screen.iconMessage", e.data, this.__devices.get(e.data.id), this._user, this.__iframeEl());
        } else if (e.data.type === "tm-wake") {
          // Güç tasarrufundaki kutucuğa basıldı = sağ menü Ekran ▸ Uyandır (yalnız o cihaz).
          const device = this.__devices.get(e.data.id);
          if (device && device.online && this._can("screen")) {
            this.__sessionOps().wake([device]);
          }
        } else if (e.data.type === "tm-reorder") {
          this.__saveScreenOrder(e.data.order || []);
        } else if (e.data.type === "tm-live") {
          if (!e.data.held || !this.__whoamiState.has(e.data.id)) { // held: devralınan, zaten canlı kutucuk
            this.__queueLiveWhoami(e.data.id);
          }
        } else if (e.data.type === "tm-refreshed") {
          this.__tileRefreshed(e.data.id);
        } else if (e.data.type === "tm-fit") {
          this.__applyFit(e.data.px);
        } else if (e.data.type === "tm-res") {
          // Cihazın ekran çözünürlüğü (VNC çerçeve boyutu): slider'ın yanındaki % değeri buna göre.
          this.__screenRes.set(e.data.id, e.data.w);
          this.__updateSizeLabel();
        }
      };
      window.addEventListener("message", this.__onMessage);
      // Ayrı pencerede açık ekranlar (DeviceOps.screen): o cihazların önizlemesi durur, yerine not yazar.
      this.__onScreenWindows = () => this.__pushPopped();
      qx.event.message.Bus.subscribe(ankamon.ui.DeviceOps.SCREEN_WINDOWS, this.__onScreenWindows, this);
      // Sohbet açık cihazın kutucuğu yüksek çözünürlükte akar: cihazdaki sohbet penceresi okunur.
      this.__onChatWindows = () => this.__pushChat();
      qx.event.message.Bus.subscribe(ankamon.ui.chat.Window.CHANGED, this.__onChatWindows, this);
      // Wi-Fi Monitör bir cihazın kartını açtı/eski durumuna döndürdü: Wi-Fi sütunu anında güncellensin (kullanıcı isteği).
      // Aynı anda birçok cihazdan gelebilir — tek tazelemede toplanır.
      this.__onWifiRadio = () => {
        if (!this.__wifiRefreshQueued) {
          this.__wifiRefreshQueued = true;
          qx.event.Timer.once(() => {
            this.__wifiRefreshQueued = false;
            this._refresh().catch(() => {});
          }, this, 300);
        }
      };
      qx.event.message.Bus.subscribe(ankamon.page.Devices.WIFI_RADIO_CHANGED, this.__onWifiRadio, this);
      // Kullanıcı onayını Ayarlar'da verdi ya da geri aldı (EkranIzlemeKvkk.apply): kapı yeniden değerlendirilir.
      this.__onScreenKvkk = () => {
        if (!this.isDisposed()) {
          this.__checkScreens();
        }
      };
      qx.event.message.Bus.subscribe(ankamon.ui.devices.EkranIzlemeKvkk.CHANGED, this.__onScreenKvkk, this);
      // Eklenti kancaları değişince (ör. bir eklenti açıldı/kapandı): çalışan önizleme tazelenir ki spec'teki eklenti
      // bayrakları (screen.previewFlags — ör. mic/cam simgeleri) yeni duruma göre yeniden alınsın (kullanıcı isteği 2026-12-22).
      this.__onExtChanged = () => {
        if (!this.isDisposed() && this.__screensRunning) {
          ankamon.ui.devices.ScreenFrame.release(this);
          this.__screensRunning = false;
          this.__checkScreens();
        }
      };
      qx.event.message.Bus.subscribe(ankamon.ext.Extensions.CHANGED, this.__onExtChanged, this);

      // Görünürlük yoklaması: hem görünüm değişimini hem Shell'deki sayfa değişimini yakalar.
      this.__screensTimer = new qx.event.Timer(1000);
      this.__screensTimer.addListener("interval", this.__checkScreens, this);
      this.__screensTimer.start();
      // Sayfa/grup değişince saniyelik yoklama beklenmesin (ortak ekran sayfası hemen devralınır).
      page.addListener("appear", () => qx.event.Timer.once(() => !this.isDisposed() && this.__checkScreens(), this, 0));
      qx.event.message.Bus.subscribe(ankamon.ui.PageSwitch.REVEALED, this.__checkScreens, this);
      return page;
    },

    /**
     * Araç çubuğunun başındaki görünüm bölümü (bkz. ui.devices.ActionBar.addViewControls):
     *  - Ekranlar | Liste: iki durumlu; ekran kutucukları ya da grid (seçim kullanıcı başına kalıcı).
     *  - Sensörler (varsayılan kapalı, seçim hesapta): kutucukların alt barında, ağ/Wi-Fi/USB simgelerinin sağında
     *    CPU/RAM/HDD/fan/pil verisi. Alt barın kendisi (simgeler) her zaman görünür (kullanıcı isteği 2026-11-26).
     *  - Başarım: kutucuğun ekran alanında htop'un üst panelleri, saniyelik (bkz. screen/index.html Tile.syncPerf,
     *    worker/ankamon/screen/perf.py — yalnız açıkken ve görünen cihazlar için SSH açılır; seçim tarayıcıda kalıcı).
     * Sensörler ve Başarım kutucuklara ait olduğundan Liste'deyken devre dışıdır.
     */
    __createViewControls() {
      this.__screenView = this.__loadScreenView();
      // Varsayılan görünüm Liste (kullanıcı isteği 2026-11-12); kullanıcı Ekranlar'ı seçtiyse o hatırlanır.
      // Gömülü (Varlıklar) görünüm hep ekran kutucuklarıyla açılır: Liste, Varlıklar'ın kendi grid'idir.
      const list = !this.__embed && (this._user.ui_prefs || {})["devices.listView"] !== false;
      // Eklenti görünümü (kullanıcı isteği 2026-12-22): Ekranlar'ın kutucukları planın üstünde (bkz. __showPlanView). Grup sayfası
      // açılışta kayıtlı görünümüne döner; Varlıklar'a gömülü görünümde seçimi Varlıklar yapar (selectView).
      const savedPlan = !list && !this.__embed ? ankamon.page.Devices.extView("ext:" + ((this._user.ui_prefs || {})["devices.planView"] || "")) : null;
      this.__initialPlan = savedPlan;
      this.__viewButtons = this.__actionBar.addViewControls(ankamon.page.Devices.viewItems(this.__listModes), (id, on) => {
        if (!this.__viewReady) {
          return;     // açılışta kayıtlı seçim uygulanıyor: yeniden kaydedilmez
        }
        const ext = ankamon.page.Devices.extView(id);
        if (ext) {
          if (on) {
            this.__showPlanView(ext);
            if (!this.__embed && !this.__screensForced) {
              ankamon.page.Base.savePref(this._user, "devices.listView", false);
            }
            this.__savePlanPref(ext.key);
          }
          return;
        }
        if (id === "screens" && on && !this.__embed && !this.__screensForced) {
          this.__showListView(false);
          ankamon.page.Base.savePref(this._user, "devices.listView", false);
          this.__savePlanPref("");
          return;
        }
        if (id === "list" && this.__embed) {
          if (on) {
            this.__viewButtons.get("screens").setValue(true); // bir sonraki gösterimde yine Ekranlar seçili
            this.__embed.onList();
          }
        } else if (id === "screens" && this.__embed) {
          if (on) {
            this.__showListView(false);
            this.__savePlanPref("");
          }
        } else if (id === "list") {
          if (on) {   // kapanışını yeni seçilen görünüm (Ekranlar ya da eklenti görünümü) işler
            this.__showListView(true);
            if (!this.__screensForced) {   // yönetilebilir varlık olmadığı için zorunlu geçiş kullanıcının seçimi sayılmaz
              ankamon.page.Base.savePref(this._user, "devices.listView", true);
            }
          } else if (this.__screensForced) {
            this.__showListView(false);
          }
        } else if (id === "stats" || id === "perf") {
          this.__screenView[id] = on;
          this.__saveScreenView();
          if (id === "stats") {
            // Sensör verisi seçimi kullanıcı hesabında (sonraki oturumlarda ve başka tarayıcıda da hatırlanır).
            ankamon.page.Base.savePref(this._user, "devices.screenStats", on);
          }
          this.__pushView();
        }
      });
      this.__viewButtons.get("stats").setValue(this.__screenView.stats);
      this.__viewButtons.get("perf").setValue(this.__screenView.perf);
      this.__viewButtons.get(list ? "list" : savedPlan ? "ext:" + savedPlan.key : "screens").setValue(true);
      this.__viewReady = true;
      ankamon.ui.devices.EkranIzlemeKvkk.guardViews(this.__viewButtons, this._user);
      return list;
    },

    /** Açılışta seçilecek eklenti görünümü (bkz. __createViewControls). */
    __initialPlan: null,

    /** Seçili eklenti görünümünün anahtarı ("" = Ekranlar) kullanıcı tercihinde (Varlıklar'a gömülüyken Varlıklar'ınkinde). */
    __savePlanPref(key) {
      ankamon.page.Base.savePref(this._user, this.__embed ? "network.planView" : "devices.planView", key || "");
    },

    /**
     * Görünümü dışarıdan seçer (Varlıklar sayfası kendi görünüm bölümünden bir eklenti görünümü seçince — kullanıcı isteği
     * 2026-12-22). @param id {String} "screens" ya da "ext:<key>"
     */
    selectView(id) {
      const button = this.__viewButtons && this.__viewButtons.get(id);
      if (button && !button.getValue()) {
        button.setValue(true);
      }
    },

    /** Ekranlar düğmesinin ipucu (yönetilebilir varlık varken). */
    SCREENS_TIP: "Cihazların canlı ekran kutucukları",

    /** Yönetilebilir varlık olmadığı için Liste'ye zorla geçiliyor (kullanıcının görünüm tercihi kaydedilmez). */
    __screensForced: false,

    /**
     * Sayfada (grup) hiç yönetilebilir varlık yoksa — hepsi cihaz kaydı olmayan pasif satır ya da liste boş — Ekranlar
     * düğmesi devre dışı, ipucu nedenini söyler ve görünüm Liste'ye geçer (kullanıcı isteği 2026-11-23; pasif satırlar
     * Ekranlar'da kutucuk almaz). Yönetilebilir varlık gelince düğme açılır; kullanıcının kayıtlı tercihi Ekranlar ise
     * görünüm geri döner. Tercih (ui_prefs devices.listView) bu zorunlu geçişte değişmez.
     */
    __syncScreensButton(list) {
      const btn = this.__viewButtons && this.__viewButtons.get("screens");
      if (!btn || this.__embed) { // gömülü görünümde düğmeyi Varlıklar yönetir
        return;
      }
      const usable = list.some(b => !b.passive);
      const wasForced = btn.getUserData("ankamon.forcedOff");
      if (usable) {
        btn.set({ enabled: true, toolTipText: this.SCREENS_TIP });
        btn.setUserData("ankamon.forcedOff", false);
        if (wasForced && (this._user.ui_prefs || {})["devices.listView"] === false) {
          const plan = ankamon.page.Devices.extView("ext:" + ((this._user.ui_prefs || {})["devices.planView"] || ""));
          (plan && this.__viewButtons.get("ext:" + plan.key) || btn).setValue(true);
        }
        return;
      }
      btn.setToolTipText(list.length
        ? "Ekranlar kullanılamıyor: bu gruptaki varlıkların hiçbiri yönetilebilir değil (Ankamon'da cihaz kaydı yok) — ekran kutucukları yalnız yönetilebilir cihazlarda gösterilir."
        : "Ekranlar kullanılamıyor: listede yönetilebilir cihaz yok.");
      btn.setUserData("ankamon.forcedOff", true);
      if (btn.getValue()) {
        this.__screensForced = true;
        try {
          this.__viewButtons.get("list").setValue(true);
        } finally {
          this.__screensForced = false;
        }
      }
      btn.setEnabled(false);
    },

    /** Liste / ekran görünümü arasında geçer; kutucuğa ait düğmeler Liste'de devre dışı. */
    __showListView(list) {
      this.__leavePlan();
      this.__views.setSelection([list ? this.__listPage : this.__screensPage]);
      ["stats", "perf"].forEach(id => this.__viewButtons.get(id).setEnabled(!list));
    },

    /**
     * Eklenti görünümü (kullanıcı isteği 2026-12-22 — Extensions.addAssetView, ör. Mimari): Ekranlar'ın sayfası ve kutucukları,
     * ama kutucuklar sarılan satırlar yerine bir planın salonlarında. Üstte eklentinin sekmeleri (binalar), sağda yakınlık;
     * Boyut satırı gizlenir (kutucuğun boyutu salonundan gelir). Listede olup plana bağlı olmayan cihazların kutucukları bu sürede
     * bekletilir (iframe park — Ekranlar'a dönünce aynı bağlantıyla geri gelir).
     */
    __showPlanView(spec) {
      this.__views.setSelection([this.__screensPage]);
      ["stats", "perf"].forEach(id => this.__viewButtons.get(id).setEnabled(true));
      if (this.__plan && this.__plan.spec === spec) {
        return;
      }
      this.__leavePlan();
      const plan = this.__plan = { spec, tabId: null, handle: null, data: null, seq: 0, tabs: [] };
      this.__planRow.show();
      this.__sizeRow.exclude();
      this.__planTabs.removeAll().forEach(w => w.dispose());
      this.__planTabs.add(new qx.ui.basic.Label("Yükleniyor…").set({ textColor: "app-muted", alignY: "middle" }));
      this.__planNote.setValue("");
      this.__pushPlan();
      this.__pushPreview();
      Promise.resolve().then(() => spec.tabs(this.__assetToolContext())).then(tabs => {
        if (this.__plan !== plan || this.isDisposed()) {
          return;
        }
        plan.tabs = Array.isArray(tabs) ? tabs : [];
        this.__planTabs.removeAll().forEach(w => w.dispose());
        if (!plan.tabs.length) {
          this.__planTabs.add(new qx.ui.basic.Label(`${spec.label}: gösterilecek bir şey yok.`).set({ textColor: "app-muted", alignY: "middle" }));
          plan.data = { floors: [], empty: `${spec.label}: gösterilecek bir şey yok.` };
          plan.seq++;
          this.__pushPlan();
          return;
        }
        plan.tabs.forEach(tab => {
          const button = new ankamon.ui.devices.PlanTab(String(tab.label), tab.tip);
          button.setUserData("ankamon.tabId", tab.id);
          button.addListener("execute", () => this.__selectPlanTab(plan, tab.id));
          this.__planTabs.add(button);
        });
        let saved = null;
        try {
          saved = localStorage.getItem("ankamon.devices.planTab." + spec.key);
        } catch (e) {
          // depolama kapalı: ilk sekme
        }
        const first = plan.tabs.find(t => String(t.id) === saved) || plan.tabs[0];
        this.__selectPlanTab(plan, first.id);
      }).catch(err => {
        if (this.__plan === plan) {
          this.__planTabs.removeAll().forEach(w => w.dispose());
          plan.data = { floors: [], empty: String((err && err.message) || err) };
          plan.seq++;
          this.__pushPlan();
        }
      });
    },

    /** Sekmeyi açar: eklenti planı kurar, hazır oldukça (ve değiştikçe — canlı) update ile verir. */
    __selectPlanTab(plan, tabId) {
      if (this.__plan !== plan) {
        return;
      }
      this.__planTabs.getChildren().forEach(button => button.setActive(button.getUserData("ankamon.tabId") === tabId));
      if (plan.tabId === tabId) {
        return;
      }
      try {
        localStorage.setItem("ankamon.devices.planTab." + plan.spec.key, String(tabId));
      } catch (e) {
        // kalıcılık önemsiz
      }
      if (plan.handle && plan.handle.close) {
        plan.handle.close();
      }
      plan.tabId = tabId;
      plan.data = null;
      plan.seq++;
      this.__pushPlan();
      this.__pushPreview();
      try {
        plan.handle = plan.spec.open(tabId, this.__assetToolContext(), data => {
          if (this.__plan !== plan || plan.tabId !== tabId || this.isDisposed()) {
            return;
          }
          plan.data = data || { floors: [] };
          plan.seq++;
          this.__pushPlan();
          this.__pushPreview();
        });
      } catch (err) {
        plan.data = { floors: [], empty: String((err && err.message) || err) };
        plan.seq++;
        this.__pushPlan();
      }
    },

    /** Eklenti görünümünden çıkılır (Liste ya da Ekranlar seçildi): plan kapanır, kutucuklar satırlara döner. */
    __leavePlan() {
      const plan = this.__plan;
      if (!plan) {
        return;
      }
      this.__plan = null;
      if (plan.handle && plan.handle.close) {
        try {
          plan.handle.close();
        } catch (e) {
          // eklentinin kapanış hatası görünümü bozmasın
        }
      }
      if (this.__planMenu && !this.__planMenu.isDisposed()) {
        this.__planMenu.destroy();
      }
      this.__planRow.exclude();
      this.__sizeRow.show();
      this.__pushPlan();
      this.__pushPreview();
    },

    /** @return {Set} planın salonlarına bağlı cihazlar (plan yoksa null). */
    __planDeviceIds() {
      const data = this.__plan && this.__plan.data;
      if (!this.__plan) {
        return null;
      }
      const ids = new Set();
      ((data && data.floors) || []).forEach(f => (f.rooms || []).forEach(r => (r.ids || []).forEach(id => ids.add(Number(id)))));
      return ids;
    },

    /** Planı iframe'e gönderir (yalnız değişince; plan yoksa "plan yok"). Salonlar yalnız düz alanlarıyla gider. */
    __pushPlan() {
      const plan = this.__plan;
      const key = plan ? `${plan.spec.key}:${plan.tabId}:${plan.seq}` : "";
      const el = this.__iframeEl();
      if (key === this.__planSentKey || !el || !el.contentWindow) {
        return;
      }
      this.__planSentKey = key;
      let payload = null;
      if (plan) {
        const data = plan.data;
        const num = v => Number(v) || 0;
        payload = {
          key: `${plan.spec.key}:${plan.tabId}`,
          floors: ((data && data.floors) || []).map(f => ({
            id: String(f.id), title: String(f.title || ""), sub: String(f.sub || ""), image: String(f.image || ""), w: num(f.w), h: num(f.h),
            rooms: (f.rooms || []).map(r => ({ key: String(r.key), label: String(r.label || ""), x: num(r.x), y: num(r.y), w: num(r.w),
              h: num(r.h), ids: (r.ids || []).map(Number) }))
          })),
          empty: !data ? "Yükleniyor…" : String(data.error || data.empty || "")
        };
      }
      el.contentWindow.postMessage({ type: "tm-plan", plan: payload }, window.location.origin);
    },

    /** Plan satırının durum yazısı: salonlarda kaç cihazın kutucuğu var, eklentinin notu. */
    __updatePlanNote(shown) {
      const plan = this.__plan;
      if (!plan || !this.__planNote) {
        return;
      }
      const data = plan.data;
      const ids = this.__planDeviceIds();
      let text = "";
      if (data && !data.error && (data.floors || []).length) {
        text = shown
          ? `Salonlarda ${shown} cihaz`
          : ids.size ? "Salonlara bağlı cihazlar bu listede değil" : "Salonlarla ilişkilendirilmiş cihaz yok";
      }
      if (data && data.note) {
        text += (text ? " · " : "") + qx.bom.String.escape(String(data.note));
      }
      this.__planNote.setValue(text);
    },

    /** Kutucuğu olmayan salona sağ tık: eklentinin salon menüsü (neden cihaz görünmediğini söyler). */
    async __openPlanRoomMenu(floorId, roomKey, x, y) {
      const plan = this.__plan;
      const el = this.__iframeEl();
      const off = () => {
        const frame = this.__iframeEl();
        if (frame && frame.contentWindow) {
          frame.contentWindow.postMessage({ type: "tm-planmenu-off" }, window.location.origin);
        }
      };
      const floor = plan && plan.data && (plan.data.floors || []).find(f => String(f.id) === String(floorId));
      const room = floor && (floor.rooms || []).find(r => String(r.key) === String(roomKey));
      if (!room || !plan.spec.roomMenu || !el) {
        off();
        return;
      }
      let menu = null;
      try {
        menu = await plan.spec.roomMenu(room, this.__assetToolContext());
      } catch (err) {
        off();
        ankamon.ui.Dialog.error(err);
        return;
      }
      if (!menu || this.__plan !== plan || this.isDisposed()) {
        if (menu) {
          menu.destroy();
        }
        off();
        return;
      }
      if (this.__planMenu && !this.__planMenu.isDisposed()) {
        const old = this.__planMenu;
        qx.event.Timer.once(() => !old.isDisposed() && old.destroy(), null, 0);
      }
      this.__planMenu = menu;
      menu.addListener("disappear", off);
      const rect = el.getBoundingClientRect();
      menu.openAtPoint({ left: Math.round(rect.left + x), top: Math.round(rect.top + y) });
    },

    /** Sekme ve yakınlık satırı (bkz. __showPlanView); başta gizli. */
    __createPlanRow() {
      const row = this.__planRow = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" })).set({
        padding: [4, 8, 2, 8], visibility: "excluded"
      });
      this.__planTabs = new qx.ui.container.Composite(new qx.ui.layout.Flow(4, 4));
      row.add(this.__planTabs, { flex: 1 });
      this.__planNote = new qx.ui.basic.Label("").set({ rich: true, font: "small", textColor: "app-muted", alignY: "middle" });
      row.add(this.__planNote);
      const zoom = (label, tip, msg) => {
        const button = new qx.ui.form.Button(label).set({ minWidth: 28, padding: [2, 6], toolTipText: tip });
        button.addListener("execute", () => {
          const el = this.__iframeEl();
          if (el && el.contentWindow) {
            el.contentWindow.postMessage(Object.assign({ type: "tm-planzoom" }, msg), window.location.origin);
          }
        });
        return button;
      };
      row.add(zoom("−", "Uzaklaştır (Ctrl + tekerlek)", { step: -1 }));
      this.__planZoomLabel = new qx.ui.basic.Label("100 %").set({ font: "small", textColor: "app-muted", minWidth: 40, textAlign: "center",
        alignY: "middle", toolTipText: "Yakınlık: 100 % en geniş kat alana sığar. Ctrl + tekerlekle (dokunmatik yüzeyde kıstırarak) imlecin olduğu yer yakınlaşır." });
      row.add(this.__planZoomLabel);
      row.add(zoom("+", "Yakınlaştır (Ctrl + tekerlek)", { step: 1 }));
      row.add(zoom("Sığdır", "Katları alana sığdırır (100 %)", { fit: true }));
      return row;
    },

    __plan: null,
    __planRow: null,
    __planTabs: null,
    __planNote: null,
    __planZoomLabel: null,
    __planSentKey: null,
    __planMenu: null,
    __sizeRow: null,

    /** «Metrik izlemeyi kur» başlatıldı: ölçümler gelince görünsün diye «Sensörler» açılır (kullanıcı isteği 2026-12-31). */
    __showSensors() {
      const button = this.__viewButtons && this.__viewButtons.get("stats");
      if (this.__viewReady && button) {
        button.setValue(true);   // dinleyicisi görünümü ve hesaptaki seçimi yazar
      } else {
        ankamon.page.Base.savePref(this._user, "devices.screenStats", true);
      }
    },

    __loadScreenView() {
      const view = { stats: true, perf: false };
      try {
        Object.assign(view, JSON.parse(localStorage.getItem("ankamon.devices.screenView") || "{}"));
      } catch (e) {
        // localStorage erişilemiyor ya da bozuk — varsayılana düş.
      }
      // Sensör verisi varsayılan KAPALI (kullanıcı isteği 2026-11-13; alt bar ve ağ simgeleri hep açık — 2026-11-26);
      // kullanıcı açarsa hesabında saklanır
      // (ui_prefs "devices.screenStats") ve sonraki oturumlarda açık gelir. Başarım seçimi tarayıcıda kalıcıdır.
      const prefs = this._user.ui_prefs || {};
      return { stats: prefs["devices.screenStats"] === true, perf: view.perf === true };
    },

    __saveScreenView() {
      try {
        localStorage.setItem("ankamon.devices.screenView", JSON.stringify(this.__screenView));
      } catch (e) {
        // sorun değil — yalnız kalıcılık kaybolur.
      }
    },

    __pushView() {
      const el = this.__iframeEl();
      if (el && el.contentWindow && this.__screenView) {
        el.contentWindow.postMessage(Object.assign({ type: "tm-view" }, this.__screenView), window.location.origin);
      }
    },

    /** Ekran görünümünün altındaki, önizleme kutucuklarının boyutunu ayarlayan slider satırı. */
    __createSizeRow() {
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" })).set({
        padding: [2, 8]
      });
      const caption = new qx.ui.basic.Label("Boyut:").set({ font: "small", textColor: "app-muted" });
      row.add(caption);
      // İnce ve narin (kullanıcı isteği): temanın kalın slider'ı yerine 2 px'lik ray + küçük yuvarlak tutamaç.
      // Renkler etkin temadan (ray app-border, tutamaç temanın seçim rengi); tema değişince yeniden boyanır.
      const slider = new qx.ui.form.Slider().set({
        minimum: 140, maximum: 640, singleStep: 10, value: this.__loadTileSize() || 300, width: 200,
        height: 12, maxHeight: 12, allowGrowY: false, alignY: "middle", decorator: null, padding: 0,
        toolTipText: "Bütün kutucukları aynı genişlik ve yüksekliğe getirir (tek tek boyut: kutucuğun kenarından sürükleyin)"
      });
      const knob = slider.getChildControl("knob").set({
        width: 12, height: 12, minWidth: 12, minHeight: 12, maxHeight: 12, decorator: null, alignY: "middle"
      });
      const paint = () => {
        const mgr = qx.theme.manager.Color.getInstance();
        const pick = (names, fallback) => {
          const name = names.find(n => mgr.isDynamic(n));
          return name ? mgr.resolve(name) : fallback;
        };
        const line = pick(["app-border"], "#c8c8c8");
        const accent = pick(["primary", "background-selected", "selected-start", "table-row-background-selected"], "#0067c0");
        slider.getContentElement().setStyle("background", `linear-gradient(transparent 5px, ${line} 5px, ${line} 7px, transparent 7px)`);
        knob.getContentElement().setStyles({ background: accent, borderRadius: "50%" });
      };
      paint();
      this.__sliderThemeListener = qx.theme.manager.Meta.getInstance().addListener("changeTheme", () => qx.event.Timer.once(paint, this, 0));
      this.__sizeSlider = slider;
      this.__autoSize = !this.__loadTileSize();
      slider.addListener("changeValue", e => {
        if (this.__fitting) {
          return;     // varsayılan boyut uygulanıyor: kaydedilmez, gönderimi __applyFit yapar
        }
        const v = e.getData();
        this.__autoSize = false;
        this.__tileSize = v;
        this.__saveTileSize(v);
        this.__pushSize(true);
        this.__updateSizeLabel();
      });
      this.__tileSize = slider.getValue();
      row.add(slider);
      this.__sizeLabel = new qx.ui.basic.Label("").set({ font: "small", textColor: "app-muted", minWidth: 36 });
      row.add(this.__sizeLabel);
      // Tık (kullanıcı isteği 2026-12-13): tek tek boyutlar silinir, bütün kutucuklar ortak boya döner. Çubuk da aynısını yapar; ortak
      // genişlik ve yükseklik (kullanıcı isteği 2026-12-30) screen/index.html updateWallAspect ve syncBars'ta. Çift tık: ayrıca varsayılan boyuta
      // (satırdaki ekran sayısı ekran çözünürlüğünden).
      [caption, this.__sizeLabel].forEach(label => {
        label.setCursor("pointer");
        label.addListener("click", () => this.__equalizeTiles());
        label.addListener("dblclick", () => this.__resetTileSize());
      });
      caption.setToolTipText(`Tıklayın: bütün kutucuklar aynı boyuta. Çift tıklayın: varsayılan boyuta (satırda ${this.__defaultColumns()} ekran)`);
      this.__updateSizeLabel();
      // Yardım: önizleme ve veri toplama bağlantıları — paylaşılan yayın, müdahale, kullanıcı başına bağlantılar (bkz. ui.devices.ScreenFeedHelp).
      row.add(new qx.ui.core.Spacer(), { flex: 1 });
      const help = new qx.ui.form.Button("?").set({
        width: 26, minWidth: 26, padding: [1, 0], font: "bold",
        toolTipText: "Ekranlar ve veri toplama: cihazlara hangi bağlantılar açılır, kullanıcı sayısı yükü artırır mı?"
      });
      help.addListener("execute", () => ankamon.ui.devices.ScreenFeedHelp.open());
      row.add(help);
      return row;
    },

    /** Varsayılan boyutta satırdaki ekran sayısı: kullanıcının ekran genişliğinden (1920 → 5, 1366 → 4, 2560 → 7). */
    __defaultColumns() {
      return Math.min(8, Math.max(2, Math.round(window.screen.width / 384)));
    },

    /** Bütün önizleme kutucuklarını aynı genişlik ve yüksekliğe getirir (ortak genişlik: slider'ın değeri). */
    __equalizeTiles() {
      const el = this.__iframeEl();
      if (el && el.contentWindow) {
        el.contentWindow.postMessage({ type: "tm-equalize" }, window.location.origin);
      }
    },

    __resetTileSize() {
      this.__autoSize = true;
      try {
        localStorage.removeItem("ankamon.devices.screenTileSize");
      } catch (e) {
        // sorun değil
      }
      this.__requestFit(true);
    },

    /** Genişliği iframe ölçer (kaydırma çubuğu, boşluklar onda); yanıt "tm-fit" ile __applyFit'e gelir. */
    __requestFit(reset) {
      this.__fitReset = this.__fitReset || reset;
      const el = this.__iframeEl();
      if (el && el.contentWindow) {
        el.contentWindow.postMessage({ type: "tm-fit", cols: this.__defaultColumns() }, window.location.origin);
      }
    },

    __applyFit(px) {
      const value = Math.min(640, Math.max(140, Math.floor(px)));
      const reset = this.__fitReset;
      this.__fitReset = false;
      if (!this.__autoSize || (value === this.__tileSize && !reset)) {
        return;
      }
      this.__fitting = true;
      try {
        this.__sizeSlider.setValue(value);
      } finally {
        this.__fitting = false;
      }
      this.__tileSize = value;
      this.__pushSize(reset);
      this.__updateSizeLabel();
    },

    /**
     * Slider'ın yanındaki % değeri: kutucuk genişliğinin cihaz ekranının gerçek genişliğine oranı (ör. 1920
     * px'lik ekran 300 px'lik kutucukta %16). Cihazların çözünürlüğü önizleme bağlanınca öğrenilir
     * ("tm-res"); farklı çözünürlükte cihazlar varsa en yaygın olanınki, hiç bilinmiyorsa 1920 esas alınır.
     */
    __updateSizeLabel() {
      if (!this.__sizeLabel) {
        return;
      }
      const counts = new Map();
      this.__screenRes.forEach(w => counts.set(w, (counts.get(w) || 0) + 1));
      let width = 1920;
      let best = 0;
      counts.forEach((n, w) => {
        if (n > best) {
          best = n;
          width = w;
        }
      });
      const pct = Math.max(1, Math.round(this.__tileSize * 100 / width));
      this.__sizeLabel.setValue("%" + pct);
      this.__sizeLabel.setToolTipText(`Kutucuk genişliği ${this.__tileSize} px, cihaz ekranı ${width} px genişlikte (%${pct} oranında)` +
        (this.__autoSize ? " · varsayılan boyut" : ` · çift tıklayın: varsayılan boyut (satırda ${this.__defaultColumns()} ekran)`));
    },

    __loadTileSize() {
      try {
        const v = parseInt(localStorage.getItem("ankamon.devices.screenTileSize"), 10);
        if (v && v >= 140 && v <= 640) {
          return v;
        }
      } catch (e) {
        // localStorage erişilemiyor olabilir — varsayılana düş.
      }
      return null;    // kayıt yok: varsayılan boyut (bkz. __defaultColumns)
    },

    __saveTileSize(v) {
      try {
        localStorage.setItem("ankamon.devices.screenTileSize", String(v));
      } catch (e) {
        // sorun değil — yalnız kalıcılık kaybolur.
      }
    },

    /**
     * Kutucuk seçimi ile grid onay kutuları TEK seçimdir (kullanıcı isteği): araç çubuğundaki
     * Tümünü işaretle / İşaretleri kaldır / Sil / Komut çalıştır / Kapat / Uyandır, Ekranlar
     * sekmesinde seçili kutucuklara da uygulansın. iframe'de seçim değişince ("tm-select") grid
     * işaretleri ona eşitlenir; grid işaretleri değişince (tablo modelinin dataChanged'i — bkz.
     * constructor) __pushSelection kutucuklara yansıtır. Döngü olmaz: iframe, üst sayfadan gelen
     * seçimi geri bildirmez (bkz. screen/index.html setSelected fromParent).
     */
    __checkFromPreview(ids) {
      const want = new Set(ids);
      const tm = this.__table.getTableModel();
      this.__applyingPreview = true;
      try {
        for (let row = 0; row < tm.getRowCount(); row++) {
          const on = want.has(tm.getValue(0, row));
          if (!!tm.getValue(1, row) !== on) {
            tm.setValue(1, row, on);
          }
        }
      } finally {
        this.__applyingPreview = false;
      }
      this.__updateActionState();
    },

    /** Grid'deki işaretli cihazları önizleme kutucuklarına seçili olarak bildirir (bkz. __checkFromPreview). */
    __pushSelection() {
      if (this.__applyingPreview || !this.__screensRunning) {
        return;
      }
      const el = this.__iframeEl();
      if (el && el.contentWindow) {
        el.contentWindow.postMessage({ type: "tm-selection", ids: this._checkedIds(this.__table) },
          window.location.origin);
      }
    },

    /** Ekran penceresi açık cihazları iframe'e bildirir (kutucuk akışı keser, "Ayrı pencerede izleniyor"). */
    __pushPopped() {
      const el = this.__iframeEl();
      if (el && el.contentWindow) {
        // frames: kapanan pencerelerin son kareleri, kutucuk "Bağlanıyor…" yerine onları gösterir (bkz. Tile.setLastFrame).
        el.contentWindow.postMessage({ type: "tm-popped", ids: ankamon.ui.DeviceOps.screenWindowIds(),
          frames: ankamon.ui.DeviceOps.takeLastFrames() }, window.location.origin);
      }
    },

    __pushChat() {
      const el = this.__iframeEl();
      if (el && el.contentWindow) {
        el.contentWindow.postMessage({ type: "tm-chat", ids: ankamon.ui.chat.Window.openIds() }, window.location.origin);
      }
    },

    /**
     * Önizleme kutucuklarının ortak boyutunu (CSS değişkeni --tile-min) iframe'e bildirir. reset: slider
     * oynatıldı — kenardan tek tek verilmiş boyutlar silinir, hepsi aynı boyuta gelir (bkz. screen setTileSize).
     */
    __pushSize(reset) {
      const el = this.__iframeEl();
      if (el && el.contentWindow) {
        el.contentWindow.postMessage({ type: "tm-size", px: this.__tileSize, reset: !!reset }, window.location.origin);
      }
    },

    /**
     * Kutucukların sürükle-bırakla değiştirilen sırasını kullanıcı başına kalıcı kaydeder (bkz.
     * AuthApi::screenOrder, nav_order ile aynı desen). __previewList bu sırayı bir dahaki
     * __pushPreview'da uygular.
     */
    async __saveScreenOrder(shownOrder) {
      // iframe yalnız GÖSTERİLEN (süzülmüş) kutucukların sırasını bilir; süzgeçle gizli cihazların
      // önceki kayıtlı sırası kaybolmasın diye onlar sona eklenir.
      const shown = new Set(shownOrder);
      const order = shownOrder.concat((this.__screenOrder || []).filter(id => !shown.has(id)));
      this.__screenOrder = order;
      // Liste ile kutucuklar hep aynı sırada: sütunla sıralı liste sürüklenen sıraya geçer (sıralama kalkar).
      const model = this.__table.getTableModel();
      if (model.getSortColumnIndex() >= 0) {
        model.clearSorting();
      }
      this.__apply();
      try {
        await ankamon.io.Api.put("/auth/screen-order", { order });
      } catch (e) {
        // sessizce yok sayılır — sıradaki sürükleme yine gönderir, kalıcılık kaybı önemsiz.
      }
    },

    __iframeEl() {
      return ankamon.ui.devices.ScreenFrame.element(this);
    },

    /** Ortak ekran sayfasını başka bir görünüm devraldı (bkz. ui.devices.ScreenFrame); bu sayfa görünürse geri alır. */
    screenFrameLost() {
      this.__expandFrame(false);
      this.__screensRunning = false;
      this.__screensPaused = false;
      this.__screensHiddenAt = null;
      this.__previewKey = null;
    },

    /**
     * Ekranlar kutucuğunda Müdahale ya da tam ekran: ekran sayfasının iframe'i bütün tarayıcı penceresini kaplar (bkz.
     * ui.devices.ScreenFrame.spread; kutucuk iframe'in içinde sabit konumla onu doldurur), bitince eski yerine döner.
     *
     * Bulgu (kullanıcı 2026-12-14): bu yüksek z-index yalnız iframe'i kendi KAPSAYICISI (__frame) içinde en
     * üste çıkarıyordu; __frame'in qx kardeşi olan boyut/yardım satırı (__createSizeRow, page.add'de __frame'den
     * SONRA eklenmiş) her qx bileşeni gibi position:absolute + sayısal z-index (varsayılan 10) ile kendi yığılma
     * bağlamını kurduğundan, eşit z-index'te DOM sırası kazanıyor ve müdahale alanının üstünde kalmaya devam
     * ediyordu — iframe'in z-index'i bir üst (kardeşler arası) katmana hiç sızamaz. Çözüm: karşılaştırmayı doğru
     * düzeyde (__frame'in KENDİ qx zIndex'i) yapmak; __frame açılırken kardeşlerinin üstüne, kapanınca eski
     * (varsayılan) değerine döner.
     */
    __expandFrame(on) {
      ankamon.ui.devices.ScreenFrame.spread(this.__iframeEl(), on);
      // setZIndex(null) qx'te 0'a düşer (varsayılan kardeşlerin 10'undan DÜŞÜK kalır, kapanınca ters bir
      // yığılma hatası doğar) — resetZIndex() asıl init (10) değerine döner.
      if (on) {
        this.__frame.setZIndex(1e6);
      } else {
        this.__frame.resetZIndex();
      }
    },

    __checkScreens() {
      // Stack seçili olmayan görünümü "hidden" yapar ve isSeeable() bunu yakalamaz; Shell sayfa
      // değiştirince ise üst kapsayıcı "excluded" olur ve onu isSeeable() yakalar — ikisine de bakılır.
      const page = this.__screensPage;
      const opened = page.getVisibility() === "visible" && page.isSeeable();
      // Kullanıcı ekran izleme bildirimini onaylamadıysa hiçbir cihazın ekranı çekilmez; çerçeve yerine onayın verildiği bölüme
      // (Ayarlar ▸ Cihaz erişimi ▸ Ekran izleme) yönlendiren bilgi gösterilir. Onay hesaba bağlıdır ve sunucuda da aranır
      // (kullanıcı isteği 2026-12-22; bkz. ui.devices.EkranIzlemeKvkk, Core\ScreenConsent).
      const consented = ankamon.ui.devices.EkranIzlemeKvkk.isAccepted(this._user);
      this.__setKvkkGate(opened && !consented);
      if (!consented) {
        if (this.__screensRunning) {
          ankamon.ui.devices.ScreenFrame.release(this);
          this.__screensRunning = false;
        }
        return;
      }
      // Masaüstünde pencerenin tümü örtülüyse de bakılmıyor demektir (ui.desktop.Cover; Standart modda hep görünür sayılır).
      const seen = opened && !document.hidden && ankamon.ui.desktop.Cover.rate(this) > 0;
      // Kutucuklar sekmede tek yerde canlıdır (ui.devices.ScreenFrame): onları gösteren başka bir pencere açıkken çekilip alınmaz.
      const other = seen && !this.__screensRunning && ankamon.ui.desktop.Mode.isDesktop() ? ankamon.ui.devices.ScreenFrame.owner() : null;
      const elsewhere = !!other && other !== this && other.isShowingScreens();
      if (this.__elsewhere.isVisible() !== elsewhere) {
        this.__elsewhere.setVisibility(elsewhere ? "visible" : "excluded");
        this.__frame.setVisibility(elsewhere ? "excluded" : "visible");
      }
      if (elsewhere) {
        return;
      }
      if (seen) {
        this.__screensHiddenAt = null;
        if (!this.__screensRunning) {
          // Sayfa henüz hazırlanıyor, ekranda duran eski sayfa kutucukları gösteriyor (ui.PageSwitch): sayfa belirince devralınır.
          if (!ankamon.ui.devices.ScreenFrame.isOnHeldPage() || !ankamon.ui.PageSwitch.isIncoming(page)) {
            this.__startPreview();
          }
        } else if (this.__screensPaused) {
          this.__pausePreview(false);
        }
      } else if (this.__screensRunning && !this.__screensPaused) {
        const now = Date.now();
        if (this.__screensHiddenAt === null) {
          this.__screensHiddenAt = now;
        } else if (now - this.__screensHiddenAt >= ankamon.page.Devices.SCREENS_STOP_MS) {
          this.__pausePreview(true);
        }
      }
    },

    /** Ekranlar görünümü şu an bu sayfada canlı ve görünür mü. */
    isShowingScreens() {
      const page = this.__screensPage;
      return !!page && !this.isDisposed() && this.__screensRunning && page.getVisibility() === "visible" && page.isSeeable() &&
        ankamon.ui.desktop.Cover.rate(this) > 0;
    },

    __buildElsewhere() {
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(12, "middle")).set({ visibility: "excluded", backgroundColor: "surface" });
      box.add(new qx.ui.basic.Label("Ekranlar şu an öteki pencerede.").set({ font: "bold", alignX: "center" }));
      box.add(new qx.ui.basic.Label("Cihazların yükünü artırmamak için ekranlar tek pencerede canlı izlenir.")
        .set({ rich: true, wrap: true, textAlign: "center", alignX: "center", textColor: "app-muted" }));
      const take = new qx.ui.form.Button("Buraya al").set({ allowGrowX: false, alignX: "center" });
      take.addListener("execute", () => {
        box.exclude();
        this.__frame.show();
        qx.ui.core.queue.Manager.flush();
        this.__startPreview();
      });
      box.add(take);
      return box;
    },

    /** KVKK onayı yokken çerçeve yerine bilgi kutusunu gösterir (show), aksi halde çerçeveye döner. */
    __setKvkkGate(show) {
      if (!this.__kvkkNotice || !this.__frame) {
        return;
      }
      const showing = this.__kvkkNotice.getVisibility() === "visible";
      if (show === showing) {
        return;
      }
      if (show) {
        this.__frame.exclude();
        this.__kvkkNotice.show();
      } else {
        this.__kvkkNotice.exclude();
        this.__frame.show();
      }
    },

    /**
     * Kullanıcı ekran izleme bildirimini onaylayana dek önizleme yerine gösterilen bilgi kutusu: orta boy anlamlı simge
     * (kalkan), kısa açıklama ve onayın verildiği bölüme götüren düğme (kullanıcı isteği 2026-12-22).
     */
    __buildKvkkNotice() {
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(12).set({ alignX: "center", alignY: "middle" }));
      const inner = new qx.ui.container.Composite(new qx.ui.layout.VBox(12).set({ alignX: "center" })).set({ allowGrowX: false, maxWidth: 520 });
      inner.add(new qx.ui.basic.Label(ankamon.ui.IconSet.svg("shield", 52)).set({ rich: true, textColor: "app-muted", alignX: "center" }));
      inner.add(new qx.ui.basic.Label("Ekran izleme için onayınız gerekli").set({
        font: "bold", rich: true, textAlign: "center", alignX: "center"
      }));
      inner.add(new qx.ui.basic.Label("Cihazların ekranlarını görebilmek için <b>Ayarlar ▸ Cihaz erişimi ▸ Ekran izleme</b> bölümündeki " +
        "kişisel verilerin korunması (KVKK) bildirimini okuyup kendi hesabınızla onaylayın. Onaylayana kadar hiçbir cihazın ekranı " +
        "gösterilmez.").set({
        rich: true, wrap: true, textAlign: "center", alignX: "center", maxWidth: 480, textColor: "app-muted"
      }));
      const go = new qx.ui.form.Button("Bildirimi aç ve onayla").set({ allowGrowX: false, alignX: "center", marginTop: 4 });
      go.addListener("execute", () => ankamon.ui.devices.EkranIzlemeKvkk.openSettings());
      inner.add(go);
      box.add(new qx.ui.core.Spacer(), { flex: 1 });
      box.add(inner);
      box.add(new qx.ui.core.Spacer(), { flex: 1 });
      return box;
    },

    /**
     * Ekranlar uzun süre görünmeyince akışlar durur ama önizleme sayfası (iframe) kaldırılmaz (kullanıcı
     * isteği: sekme hiçbir zaman yeniden kurulmasın): kutucuklar son görüntüleriyle yerinde kalır; cihaz
     * listesi/oturum/durum/sensör güncellemeleri gizliyken de iletilir. Görününce akışlar kaldığı yerden sürer.
     */
    __pausePreview(paused) {
      this.__screensPaused = paused;
      const el = this.__iframeEl();
      if (el && el.contentWindow) {
        el.contentWindow.postMessage({ type: "tm-pause", paused }, window.location.origin);
      }
    },

    __screensPaused: false,

    /** __apply'ın setData'sı sürerken true: ara (sırasız) model olayları kutucuk sırasına yansımaz (bkz. __syncShownOrder). */
    __settingRows: false,

    /** Wi-Fi Monitör'ün radyo değişikliği bildirimiyle sıraya alınmış tek tazeleme (bkz. __onWifiRadio). */
    __wifiRefreshQueued: false,

    /**
     * O an GÖSTERİLEN (süzülmüş) cihazlar, listenin satır sırasıyla (bkz. __syncShownOrder): liste
     * sütunla sıralıysa o sıra, değilse kutucukların sürükle-bırak sırası (__inScreenOrder).
     */
    __orderedShown() {
      return this.__shownDevices || [];
    },

    /** "Kapanıyor…" yazıp kapanan cihazlar: id → kapandığı an (bkz. __previewList, __pushPreview closed). */
    __closedNotes: null,

    /**
     * WoL bekleme haritası (id → paketin gönderildiği an, epoch ms): sayfa içi bellek, ilk kullanımda bu sekmenin
     * sessionStorage'ından yüklenir — sayfa yenilense de geri sayım sıfırlanmaz (kullanıcı isteği 2026-11-26).
     */
    __wolMap() {
      if (!this.__wolSentAt) {
        this.__wolSentAt = new Map();
        try {
          const saved = JSON.parse(window.sessionStorage.getItem(ankamon.page.Devices.WOL_WAIT_STORE) || "{}");
          Object.keys(saved).forEach(id => this.__wolSentAt.set(Number(id), Number(saved[id])));
        } catch (e) {
          // sessionStorage yok/engelli: yalnız sayfa içi bellek
        }
      }
      return this.__wolSentAt;
    },

    __saveWolMap() {
      try {
        window.sessionStorage.setItem(ankamon.page.Devices.WOL_WAIT_STORE, JSON.stringify(Object.fromEntries(this.__wolMap())));
      } catch (e) {
        // sessionStorage yok/engelli
      }
    },

    /**
     * Kutucuğun WoL geri sayımının bittiği an (epoch ms) ya da null: cihaz açılınca (SSH ile çevrim içi) ya da
     * WOL_WAIT_MS dolunca kayıt silinir, kutucuk olağan görünümüne/"Cihaz kapalı"ya döner.
     */
    __wolWaitUntil(b) {
      const map = this.__wolMap();
      const at = map.get(b.id);
      if (!at) {
        return null;
      }
      const until = at + ankamon.page.Devices.WOL_WAIT_MS;
      if (b.online || until <= Date.now()) {
        map.delete(b.id);
        this.__saveWolMap();
        return null;
      }
      return until;
    },

    __previewList() {
      const whoami = this.__whoamiState || new Map();
      const metrics = this.__metrics || {};
      // "Kapanıyor…" (shutdownSent) yazan cihaz kapandı: BÜTÜN cihazlarda bakılır — kapanan cihaz süzgeçle (ör. yalnız
      // çevrimiçi) listeden düşse de kutucuğu kalkmadan önce "Kapandı" gösterir (bkz. __pushPreview closed).
      // Kapanış yalnız cihaz ağda da görünmeyince (alive) sayılır (kullanıcı isteği 2026-12-09): uzaktan yönetim bağlantısı
      // kapanışta ağdan önce düşer; o arada kutucuk "Kapanıyor…" demeyi sürdürür, «bağlantı yanıt vermiyor» demez.
      // Yeniden başlatma (w.reboot) "Kapandı" göstermez: cihaz bir kez çevrim dışı görülür (down), açılınca yazı kalkar.
      whoami.forEach((w, id) => {
        const device = this.__devices && this.__devices.get(id);
        if (!w.off || !device) {
          return;
        }
        if (w.reboot) {
          if (!device.online) {
            w.down = true;
          } else if (w.down) {
            whoami.delete(id);
          }
          return;
        }
        if (!device.online && !(device.alive ?? device.online)) {
          whoami.delete(id);
          if (!this.__closedNotes) {
            this.__closedNotes = new Map();
          }
          this.__closedNotes.set(id, Date.now());
        }
      });
      // Pasif satırlar (cihaz kaydı yok) Ekranlar'da kutucuk almaz.
      return this.__orderedShown().filter(b => !b.passive).map(b => {
        // WoL yazısı (bkz. __sessionOps wolSent) cihaz açılınca kalkar; "Kapanıyor…" (shutdownSent) cihaz kapanınca
        // (yukarıda) ya da kapanmadıysa SHUTDOWN_NOTE_MS sonra.
        const w = whoami.get(b.id);
        const noteMs = w && w.reboot ? ankamon.page.Devices.REBOOT_NOTE_MS : ankamon.page.Devices.SHUTDOWN_NOTE_MS;
        if (w && ((w.wol && b.online) || (w.off && Date.now() - w.off > noteMs))) {
          whoami.delete(b.id);
        }
        const closing = whoami.get(b.id) && whoami.get(b.id).off ? (whoami.get(b.id).reboot ? "reboot" : "shutdown") : null;
        // Kutucuğun alt barı (bkz. screen/index.html Tile.setStats): grid'in İşlemci/Bellek/sensör
        // sütunlarıyla aynı son ölçümler — yalnız çevrimiçi cihazda (eski ölçüm kapalı cihazda yanıltır).
        const m = b.online ? metrics[b.id] : null;
        return {
          id: b.id, name: b.label || b.hostname || b.ip || ("#" + b.id), online: !!b.online, alive: !!(b.alive ?? b.online),
          // Müdahale bandı (fare/dokunmatik kilidi) yalnız Linux cihazda (bkz. screen/index.html setControl).
          os_family: b.os_family || null,
          whoami: whoami.get(b.id) || null,
          // Süren işin durumu, önizlemenin ortasında simgeyle: ağdan kurulumun aşaması (kullanıcı isteği 2026-12-31; Core\DeviceState).
          activity: b.activity || null,
          // Kapatma/yeniden başlatma komutu cihaza ulaştı ("shutdown" | "reboot" | null): kutucuk bu sürede akış hatası,
          // "Bağlanıyor…" ya da «bağlantı yanıt vermiyor» yerine "Kapanıyor…"/"Yeniden başlatılıyor…" gösterir (kullanıcı isteği 2026-12-09).
          closing,
          // WoL sonrası "Cihazın açılması bekleniyor… m:ss" geri sayımının bittiği an (epoch ms) ya da null.
          wolUntil: this.__wolWaitUntil(b),
          // "Oturumu açık kullanıcı yok (23 dk)": oturumsuz durumun başladığı an (epoch sn; bkz. DevicesApi
          // no_session_since) — kutucuk süreyi kendisi sayar.
          noSessionSince: b.online ? b.no_session_since || null : null,
          // Cihazın açıldığı an (epoch sn): başlıktaki adın ipucu (kullanıcı isteği 2027-01-02; bkz. Tile.nameTip).
          bootAt: b.boot_at || null,
          refresh: (this.__tileRefresh && this.__tileRefresh.get(b.id)) || 0,
          // Monitör DPMS ile kapalı (bkz. 025_device_display_state.sql): kutucukta "Ekran güç tasarrufu kipinde".
          powersave: !!b.online && ["Off", "Standby", "Suspend"].includes(b.display_state),
          // Ses durumu (sessiz/düzey/sınır): başlıkta klasörün ve Müdahale'nin solunda ses simgesi, müdahale kipinden bağımsız
          // hep görünür (kullanıcı isteği 2026-11-23/24 — bkz. screen/index.html Tile.showSound); null = bilinmiyor.
          sound: ankamon.ui.devices.SoundControl.state(b),
          // Ses simgesinin ipucu: ayarlar + veri yaşı ya da bilinmeme nedeni (kullanıcı isteği 2026-11-26; SoundControl.tip).
          soundTip: ankamon.ui.devices.SoundControl.tip(b),
          // Alt bardaki ağ simgeleri ve güç tasarrufu yazısının altındaki TiHA otomatik kapatma geri sayımı
          // (bkz. migration 026, worker executor/netif.py + autoshutdown.py) — yalnız çevrimiçi cihazda.
          // Simgeler bulundukları ağın renginde (kullanıcı isteği 2026-12-03 — Varlıklar ▸ Ağlar menüsüyle aynı renkler).
          net: b.online ? ankamon.ui.network.Ops.colorNetifs(b.netifs || null) : null,
          autoshutdown: b.online ? b.autoshutdown || null : null,
          // Taşınabilir disk yedekleme kurulu (kullanıcı isteği 2026-12-22): alt barda simge, ipucunda ayarın özeti
          // (bkz. DevicesApi removable_backup, ui.homebackup.RemovablePanel).
          rbk: b.removable_backup ? ankamon.ui.homebackup.RemovablePanel.describe(b.removable_backup) : null,
          hide: this.__statsHidden()[b.id] || [],
          hw: ankamon.ui.network.HardwareColumns.summary(b.facts),
          // İşlemci ve RAM simgelerinin ipucundaki donanım bilgisi (kullanıcı isteği 2026-12-28).
          hwHint: ankamon.ui.network.HardwareColumns.tileHints(b.facts),
          // Ölçüm yokken alt barda yazacak neden: «Sensör izleme kurulu değil» (kullanıcı isteği 2026-12-30 — bkz. Tile.sensorNone).
          sensorSetup: b.online ? b.sensor_setup || null : null,
          stats: m ? {
            cpu: m.cpu_percent ?? null, mem: m.mem_percent ?? null, temp: m.cpu_temp ?? m.temp_max ?? null,
            disk_temp: m.disk_temp ?? null, fan: m.fan_rpm ?? null, battery: m.battery_v ?? null,
            charge: m.charge_pct ?? null, ac: m.ac_online ?? null
          } : null
        };
      });
    },

    __startPreview() {
      const host = this.__frame.getContentElement().getDomElement();
      if (!host || !host.isConnected) {
        return; // henüz çizilmedi: sonraki yoklamada
      }
      const control = this._user.is_admin || this._user.features.includes("screen.control");
      // files: alt bardaki disk/USB simgesine çift tıklama (dosya yöneticisi yetkisi); disks: simgelerin sağ menüsünde olabilecekler;
      // wifi: Wi-Fi simgesine çift tıklamanın tanımlı olduğu işletim sistemi aileleri (bkz. DeviceOps.iconMessage).
      // sound: ses simgesine basınca Yönet ▸ Ses kontrolü alt menüsü açılır (yetki devices.sound — bkz. "tm-soundmenu").
      const spec = { devices: this.__previewList(), q: "thumb", control, embed: true, files: this._can("filemanager"),
        sound: this._can("devices.sound"),
        rbk: this._can("devices.removable_backup"),
        disks: ankamon.ui.devices.DiskIconMenu.uses(this._user),
        wifi: ankamon.ui.DeviceOps.wifiOnFamilies(this._user),
        accent: qx.theme.manager.Color.getInstance().resolve("primary") }; // seçim çerçevesi; tuval saydam: tema zemini görünür
      // Eklentiler spec'e kutucuk bayrağı katabilir (ör. mic/cam — yalnız eklenti etkinken; bkz. ext.Extensions).
      ankamon.ext.Extensions.handle("screen.previewFlags", spec, this._user);
      this.__screensRunning = true;
      this.__previewKey = null;
      const url = "/screen/#" + btoa(unescape(encodeURIComponent(JSON.stringify(spec))));
      ankamon.ui.devices.ScreenFrame.claim(this, host, url);
    },

    /** Grid'in cihaz listesi (süzgeç/yenileme) değiştiyse önizleme sayfasına bildirir; yalnız fark varsa. */
    __pushPreview(late) {
      if (!this.__frame || !this.__screensRunning) {
        return;
      }
      if (this.__groupLoading && this.__previewKey && !late) {
        return; // grup değişti, listesi yolda: kutucuklar boşalmasın (kullanıcı isteği 2026-12-23)
      }
      let list = this.__previewList();
      // Eklenti görünümünde (plan) yalnız salonlara bağlı cihazların kutucukları; ötekiler iframe'de bekletilir.
      const planIds = this.__planDeviceIds();
      if (planIds) {
        list = list.filter(b => planIds.has(b.id));
        this.__updatePlanNote(list.length);
      }
      // Yeni kapanan cihazlar {id: an}: iframe kutucukta CLOSED_NOTE_MS "Kapandı" gösterir, listede yoksa sonra kaldırır.
      const closed = {};
      (this.__closedNotes || new Map()).forEach((at, id) => {
        if (Date.now() - at < ankamon.page.Devices.CLOSED_NOTE_MS) {
          closed[id] = at;
        } else {
          this.__closedNotes.delete(id);
        }
      });
      const loading = this.__groupLoading;
      const key = JSON.stringify([list, closed, loading]);
      const el = this.__iframeEl();
      if (key === this.__previewKey || !el || !el.contentWindow) {
        return;
      }
      this.__previewKey = key;
      // Sayfa henüz yükleniyorsa mesaj kaybolabilir; sayfa hazır olunca "tm-ready" ile yeniden ister.
      el.contentWindow.postMessage({ type: "tm-devices", devices: list, closed, loading }, window.location.origin);
    },

    /**
     * Önizleme kutucuğunun sağ menüsü — grid satırınınkiyle AYNI (__rowMenu); yalnız "Kullanıcılar" altındaki
     * Oturum aç / Oturumu kapat / Oturumları sorgula burada sessionOps ile iş penceresi yerine kutucuk
     * durumuna yönlendirilir (bkz. __sessionOps). Çoklu seçim: iframe'de Shift/Ctrl ile seçilenler (bkz.
     * docker/rootfs/screen/index.html "tm-menu").
     * @param ids {Array?} iframe'deki o anki çoklu seçim (sağ tıklanan dahil); verilmezse/tek
     *   elemanlıysa yalnız bu tek cihaz — bkz. DeviceOps.menu devices parametresiyle aynı desen.
     */
    __openPreviewMenu(id, x, y, ids) {
      this.__openPreviewMenuAt(id, x, y, ids, this.__iframeEl());
    },

    /**
     * Önizleme kutucuğunun sağ menüsü, konum verilen iframe öğesine GÖRE hesaplanır (x/y iframe içi
     * koordinat) — menü içeriği grid satırıyla AYNI (__rowMenu).
     */
    __openPreviewMenuAt(id, x, y, ids, el) {
      const device = this.__devices && this.__devices.get(id);
      if (!device) {
        return;
      }
      const devices = ids && ids.length > 1 ? ids.map(i => this.__devices.get(i)).filter(Boolean) : [device];
      const menu = this.__rowMenu(device, devices, this.__sessionOps());
      if (!menu) {
        return; // hiç yetki yok: boş menü açılmaz
      }
      if (this.__previewMenu) {
        const old = this.__previewMenu;
        qx.event.Timer.once(() => old.destroy(), null, 0);
      }
      this.__previewMenu = menu;
      if (!el) {
        return;
      }
      const rect = el.getBoundingClientRect();
      menu.openAtPoint({ left: Math.round(rect.left + x), top: Math.round(rect.top + y) });
    },

    /**
     * Ekranlar'da boş alana sağ tık (kullanıcı isteği 2026-12-07; screen/index.html "tm-areamenu"): süzme ve sıralama. Kutucuklar
     * Liste'nin satırlarından ve sırasından türediği için (bkz. __syncShownOrder) değişiklik Liste'nin KENDİ süzgeç kutularına
     * (__filterFields — kalıcı süzgeç kaydı dahil) ve tablo sıralamasına (rememberSort kaydı dahil) yazılır: iki görünüm hep aynı.
     * Süz ▸ <sütun>: Liste'deki ▾ hazır listesiyle aynı değerler (öteki süzgeçlere uyan satırlardan, sayılarıyla); bir değere
     * basmak onu seçime ekler/çıkarır. Sırala ▸ <sütun>: artan; seçili sütuna yeniden basmak yönü çevirir.
     */
    __openAreaMenu(x, y) {
      const B = ankamon.page.Base;
      const el = this.__iframeEl();
      if (!el || !this.__rows) {
        return;
      }
      const offset = this.__table.getUserData("offset") ?? 2;
      const model = this.__table.getTableModel();
      const columnModel = this.__table.getTableColumnModel();
      const fields = this.__filterFields || {};
      const valueOf = id => ((fields[id] && fields[id].getValue()) || "").trim();
      const strip = v => String(v ?? "").replace(/<[^>]*>/g, "").trim();
      // Liste hiç çizilmediyse (Ekranlar'la açılan sayfa) kutular başlık hücresine bağlanmamış yedektir, dinleyicisi yoktur:
      // süzme burada ayrıca uygulanır (gerçek kutu çizilince değeri devralır ve kaydeder — bkz. Base._addColumnFilters).
      const setFilter = (id, value) => {
        fields[id].setValue(value);
        this.__apply();
      };
      // Aynı etiketli sütunlar (üç "Disk") menüde ipucuyla ayrılır.
      const labelOf = column => this.__columns.filter(c => c.label === column.label).length > 1 && column.hint &&
        column.hint.length <= B.MENU_HINT_MAX ? column.hint : column.label;
      const visible = this.__columns.map((column, i) => ({ column, i })).filter(({ i }) => columnModel.isColumnVisible(i + offset));
      const menu = new qx.ui.menu.Menu();

      // Süz
      const filterMenu = new qx.ui.menu.Menu();
      const active = this.__columns.filter(c => valueOf(c.id));
      visible.forEach(({ column, i }) => {
        const others = this.__columns.map((c, j) => ({ j, text: c === column ? "" : valueOf(c.id) })).filter(f => f.text);
        const counts = new Map();
        this.__rows.map(r => r.cells).filter(cells => others.every(f => B.filterMatch(cells[f.j + offset], f.text)))
          .forEach(cells => {
            const label = strip(cells[i + offset]);
            const key = B.filterText(label);
            const entry = counts.get(key) || { label, n: 0 };
            entry.n++;
            counts.set(key, entry);
          });
        const suitable = column.choices === undefined ? B.choicesSuitable([...counts.values()].map(e => e.label)) : !!column.choices;
        const current = valueOf(column.id);
        if (!column.label || (!suitable && !current)) {
          return;
        }
        const chosen = new Set((B.parseChoices(current) || []).map(v => B.filterText(v)));
        const sub = new qx.ui.menu.Menu();
        const keys = [...counts.keys()].filter(k => !/["|]/.test(counts.get(k).label))
          .sort((a, b) => (a === "") - (b === "") || a.localeCompare(b, "tr", { numeric: true }));
        keys.forEach(k => {
          const item = new qx.ui.menu.CheckBox(`${counts.get(k).label || "(Boş)"} (${counts.get(k).n})`).set({ value: chosen.has(k) });
          item.addListener("execute", () => {
            const next = new Set(chosen);
            next.has(k) ? next.delete(k) : next.add(k);
            const labels = keys.filter(key => next.has(key)).map(key => `"${counts.get(key).label}"`);
            setFilter(column.id, labels.join(" | "));
          });
          sub.add(item);
        });
        if (current) {
          if (keys.length) {
            sub.add(new qx.ui.menu.Separator());
          }
          const clear = new qx.ui.menu.Button(`Bu süzgeci kaldır («${current.length > 40 ? current.slice(0, 40) + "…" : current}»)`);
          clear.addListener("execute", () => setFilter(column.id, ""));
          sub.add(clear);
        }
        filterMenu.add(new qx.ui.menu.Button((current ? "● " : "") + labelOf(column), null, null, sub));
      });
      if (active.length) {
        filterMenu.add(new qx.ui.menu.Separator());
        const clearAll = new qx.ui.menu.Button(`Bütün süzgeçleri kaldır (${active.length})`);
        clearAll.addListener("execute", () => active.forEach(c => setFilter(c.id, "")));
        filterMenu.add(clearAll);
      }
      if (!filterMenu.getChildren().length) {
        filterMenu.add(new qx.ui.menu.Button("Hazır değer listesi olan görünür sütun yok").set({ enabled: false }));
      }
      menu.add(new qx.ui.menu.Button(active.length ? `Süz (${active.length} süzgeç etkin)` : "Süz", null, null, filterMenu));

      // Sırala
      const sortMenu = new qx.ui.menu.Menu();
      const sortCol = model.getSortColumnIndex();
      const asc = model.isSortAscending();
      // Ölçüm sütunları (live) kutucuk sırasını belirlemez (bkz. __syncShownOrder): burada seçenek olarak da çıkmaz.
      const liveSort = sortCol >= offset ? this.__sortedLive() : !!(this.__embed && this.__embed.assets().live);
      visible.filter(({ column }) => column.label && !column.live).forEach(({ column, i }) => {
        const on = sortCol === i + offset;
        const item = new qx.ui.menu.Button((on ? (asc ? "▲ " : "▼ ") : "") + labelOf(column));
        item.addListener("execute", () => model.sortByColumn(i + offset, on ? !asc : true));
        sortMenu.add(item);
      });
      sortMenu.add(new qx.ui.menu.Separator());
      const sortedBy = !this.__sortedLive() && sortCol >= offset && this.__columns[sortCol - offset];
      const unsort = new qx.ui.menu.Button("Sıralamayı kaldır (kutucukların sürükle-bırak sırası)").set({ enabled: !!sortedBy });
      unsort.addListener("execute", () => {
        model.clearSorting();
        this.__apply();
      });
      sortMenu.add(unsort);
      menu.add(new qx.ui.menu.Button(sortedBy ? `Sırala (${labelOf(sortedBy)} ${asc ? "▲" : "▼"})` : "Sırala", null, null, sortMenu));
      menu.add(new qx.ui.menu.Separator());
      menu.add(new qx.ui.menu.Button(liveSort ? "Liste bir ölçüm sütununa göre sıralı; kutucuklar yer değiştirmez."
        : "Süzme ve sıralama Liste görünümüyle ortaktır.").set({ enabled: false }));

      if (this.__previewMenu) {
        const old = this.__previewMenu;
        qx.event.Timer.once(() => old.destroy(), null, 0);
      }
      this.__previewMenu = menu;
      const rect = el.getBoundingClientRect();
      menu.openAtPoint({ left: Math.round(rect.left + x), top: Math.round(rect.top + y) });
    },

    /** Bu kullanıcının cihaz başına gizlediği göstergeler: {"<cihaz id>": ["fan", …]} (users.ui_prefs["screens.stats"]). */
    __statsHidden() {
      return ((this._user && this._user.ui_prefs) || {})["screens.stats"] || {};
    },

    /**
     * Kutucuğun alt barına sağ tık (bkz. screen/index.html "tm-statsmenu"): hangi göstergelerin görüneceği.
     * İşaretler sağ tıklanan cihazın durumunu gösterir; değişiklik o an seçili TÜM kutucuklara uygulanır
     * (seçim dışına sağ tıklanınca seçim o kutucuğa iner). Seçim kullanıcının tercihi olarak sunucuda saklanır
     * (AuthApi::prefs, "screens.stats") — sekmeye her girişte ve başka tarayıcıda da aynı görünür.
     */
    __openStatsMenu(id, x, y, ids) {
      const targets = (ids && ids.length ? ids : [id]).map(String);
      const hiddenOf = bid => new Set(this.__statsHidden()[bid] || []);
      const current = hiddenOf(String(id));
      const menu = new qx.ui.menu.Menu();
      menu.add(new qx.ui.menu.Button(targets.length > 1 ? `Göstergeler — seçili ${targets.length} cihaz` : "Göstergeler").set({ enabled: false }));
      menu.add(new qx.ui.menu.Separator());
      const apply = mutate => {
        const map = Object.assign({}, this.__statsHidden());
        targets.forEach(bid => {
          const set = hiddenOf(bid);
          mutate(set);
          if (set.size) {
            map[bid] = [...set];
          } else {
            delete map[bid];
          }
        });
        [this._user, this._user.accountUser].filter(Boolean).forEach(u => {
          (u.ui_prefs || (u.ui_prefs = {}))["screens.stats"] = map;
        });
        ankamon.io.Api.put("/auth/prefs", { key: "screens.stats", value: map }).catch(e => ankamon.ui.Dialog.error(e));
        this.__pushPreview();
      };
      ankamon.page.Devices.STATS_ITEMS.forEach(([key, label]) => {
        const box = new qx.ui.menu.CheckBox(label).set({ value: !current.has(key) });
        box.addListener("changeValue", e => apply(set => (e.getData() ? set.delete(key) : set.add(key))));
        menu.add(box);
      });
      menu.add(new qx.ui.menu.Separator());
      const all = new qx.ui.menu.Button("Tümünü göster");
      all.addListener("execute", () => apply(set => set.clear()));
      menu.add(all);
      if (this.__previewMenu) {
        const old = this.__previewMenu;
        qx.event.Timer.once(() => old.destroy(), null, 0);
      }
      this.__previewMenu = menu;
      const el = this.__iframeEl();
      if (el) {
        const rect = el.getBoundingClientRect();
        menu.openAtPoint({ left: Math.round(rect.left + x), top: Math.round(rect.top + y) });
      }
    },

    /** "Oturumları sorgula": seçili cihazlarda o an oturum açmış kullanıcıyı paralel sorgular;
     * eşzamanlılık worker'da yüke göre dinamik (bkz. whoami.dynamic_concurrency). */
    __startWhoamiQuery(deviceIds, quiet = false) {
      if (quiet) {
        // Kendiliğinden sorgu (kutucuk canlıya geçti) "Kapanıyor…" yazan cihazı atlar (bkz. __sessionOps shutdownSent).
        deviceIds = deviceIds.filter(id => !((this.__whoamiState && this.__whoamiState.get(id)) || {}).off);
      }
      this.__sessionJob(deviceIds, { type: "whoami" }, () => "Oturum sorgulanıyor…", t => {
        if (t.status === "ok") {
          return { status: "ok", text: t.output };
        }
        // Worker önce kısa canlılık yoklaması yapar; ağda yanıt yoksa SSH zaman aşımını beklemeden "Cihaz kapalı…" döner
        // ve cihazı durum tablolarında çevrim dışı yapar (worker executor/whoami.py WHOAMI_OFFLINE_TEXT, mark_device_offline
        // — kullanıcı isteği 2026-11-26). Kutucuk liste tazelenmesini beklemeden olağan "Cihaz kapalı" görünümüne düşer.
        if (t.status === "unreachable" && /^Cihaz kapalı/.test(t.output || "")) {
          const device = this.__devices && this.__devices.get(t.device_id);
          if (device) {
            Object.assign(device, { online: false, alive: false, net_online: false });
          }
          if (!this.__offlineRefreshQueued) {   // aynı turda kapalı çıkan birden çok cihaz için tek tazeleme
            this.__offlineRefreshQueued = true;
            qx.event.Timer.once(() => {
              this.__offlineRefreshQueued = false;
              this._refresh().catch(() => {});
            }, this, 300);
          }
          return null;
        }
        return { status: "error", text: "Sorgulanamadı" };
      }, quiet, "Oturum sorgulama komutu gönderildi");
    },

    /**
     * Ekranlar kutucuğu "Bağlanıyor…"dan canlıya geçti ("tm-live", bkz. screen/index.html connect): o cihazın
     * oturumu kendiliğinden sorgulanır. Aynı anda bağlanan kutucuklar 1,5 sn içinde TEK işte toplanır; zaten
     * sorgulanan/işlem süren cihaz atlanır; hata penceresi açılmaz (kutucukta "Başlatılamadı" görünür).
     */
    __queueLiveWhoami(id) {
      const device = this.__devices.get(id);
      const st = this.__whoamiState && this.__whoamiState.get(id);
      // Yeniden başlatılan cihazın ekranı yeniden canlı: açıldı, "Yeniden başlatılıyor…" kalkar (bkz. rebootSent).
      if (st && st.reboot && (st.down || Date.now() - st.off > ankamon.page.Devices.REBOOT_LIVE_MS)) {
        this.__whoamiState.delete(id);
        this.__pushPreview();
      }
      const cur = this.__whoamiState && this.__whoamiState.get(id);
      // "Kapanıyor…" (bkz. __sessionOps shutdownSent) kapanana dek kalır: kendiliğinden oturum sorgusu üstüne yazmaz.
      if (!device || !device.online || !this._can("screen") || (cur && (cur.status === "querying" || cur.off))) {
        return;
      }
      if (!this.__liveQueue) {
        this.__liveQueue = new Set();
        qx.event.Timer.once(() => {
          const ids = [...this.__liveQueue];
          this.__liveQueue = null;
          this.__startWhoamiQuery(ids, true);
        }, this, 1500);
      }
      this.__liveQueue.add(id);
    },

    /**
     * DeviceOps.menu'ye verilen önizleme işleyicileri: "Oturum aç"/"Oturumu kapat" onaydan sonra iş
     * penceresi açmadan çalışır; kutucuğun sol altında "x oturumu açılıyor/kapatılıyor…", bitince
     * kullanıcı adı (ya da "Oturumu açık kullanıcı yok") görünür.
     */
    __sessionOps() {
      const known = id => {
        const st = this.__whoamiState && this.__whoamiState.get(id);
        return st && st.status === "ok" && st.text ? st.text : "";
      };
      return {
        // Bilgisayarı aç (WoL): görev başlayınca kapalı kutucuğun kullanıcı adı alanında "SS:DD:sn Magic paket
        // gönderildi" (kullanıcı isteği). Cihaz çevrimiçi olunca kalkar (bkz. __previewList).
        wolSent: devices => {
          if (!this.__whoamiState) {
            this.__whoamiState = new Map();
          }
          const at = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
          devices.forEach(b => this.__whoamiState.set(b.id, { status: "ok", text: `${at} Magic paket gönderildi`, wol: true }));
          // Kapalı kutucuğun ortasında WOL_WAIT_MS boyunca açılma geri sayımı (kullanıcı isteği 2026-11-26).
          const now = Date.now();
          devices.filter(b => !b.online).forEach(b => this.__wolMap().set(b.id, now));
          this.__saveWolMap();
          this.__pushPreview();
        },
        // Bilgisayarı kapat: komut cihaza ulaşınca (iş hedefi "ok" — "Kapatma komutu verildi.") kutucuğun sol altında
        // "Kapanıyor…" (kullanıcı isteği 2026-11-10); ulaşamazsa kutucuk olduğu gibi kalır (hata çıktı penceresinde).
        // Cihaz kapanınca kalkar (bkz. __previewList).
        shutdownSent: (jobId, devices) => {
          if (!this.__whoamiState) {
            this.__whoamiState = new Map();
          }
          const before = new Map(devices.map(b => [b.id, this.__whoamiState.get(b.id)]));
          this.__pollSession(jobId, new Set(devices.map(b => b.id)),
            t => (t.status === "ok" ? { status: "ok", text: "Kapanıyor…", off: Date.now() } : before.get(t.device_id)));
        },
        // Bilgisayarı yeniden başlat: kapatmanın eşi (kullanıcı isteği 2026-12-09) — komut ulaşınca kutucukta "Yeniden
        // başlatılıyor…"; cihaz kapanıp açılana dek kutucuk bağlantı hatası ("ulaşılamadı", "Bağlanıyor…") göstermez. Cihaz bir kez
        // çevrim dışı görülüp yeniden çevrimiçi olunca (ya da REBOOT_NOTE_MS sonra) yazı kalkar (bkz. __previewList).
        rebootSent: (jobId, devices) => {
          if (!this.__whoamiState) {
            this.__whoamiState = new Map();
          }
          const before = new Map(devices.map(b => [b.id, this.__whoamiState.get(b.id)]));
          this.__pollSession(jobId, new Set(devices.map(b => b.id)),
            t => (t.status === "ok" ? { status: "ok", text: "Yeniden başlatılıyor…", off: Date.now(), reboot: true } : before.get(t.device_id)));
        },
        query: devices => this.__startWhoamiQuery(devices.map(b => b.id)),
        login: (devices, acc, password) => this.__sessionJob(devices.map(b => b.id),
          Object.assign({ type: "login", username: acc.name }, password ? { password } : {}),
          () => `${acc.name} oturumu açılıyor…`,
          t => (t.status === "ok" ? { status: "ok", text: acc.name } : { status: "error", text: "Oturum açılamadı" }),
          false, `${acc.name} oturumunu açma komutu gönderildi`),
        logout: devices => this.__sessionJob(devices.map(b => b.id), { type: "logout" },
          id => (known(id) ? `${known(id)} oturumu kapatılıyor…` : "Oturum kapatılıyor…"),
          t => (t.status === "ok" ? { status: "ok", text: "" } : { status: "error", text: "Oturum kapatılamadı" }),
          false, "Oturumu kapatma komutu gönderildi"),
        // Ekran ▸ Uyandır: kutucukta geçici "Ekran uyandırılıyor…"; bitince önceki oturum bilgisi geri gelir
        // (uyandırma oturumu değiştirmez), hata olursa "Uyandırılamadı".
        wake: devices => {
          const before = new Map(devices.map(b => [b.id, this.__whoamiState && this.__whoamiState.get(b.id)]));
          this.__sessionJob(devices.map(b => b.id), { type: "wake" }, () => "Ekran uyandırılıyor…",
            t => {
              if (t.status !== "ok") {
                return { status: "error", text: "Uyandırılamadı" };
              }
              // "Güç tasarrufu" yazısı cihaz listesinin bir sonraki tazelenmesini beklemeden kalksın.
              const device = this.__devices.get(t.device_id);
              if (device) {
                device.display_state = "On";
              }
              return before.get(t.device_id) || { status: "ok", text: known(t.device_id) };
            }, false, "Ekranı uyandırma komutu gönderildi");
        },
        // Ekran ▸ Uyut: Uyandır'ın eşi; başarılıysa kutucuk hemen "güç tasarrufu" yazısına geçer.
        sleep: devices => {
          const before = new Map(devices.map(b => [b.id, this.__whoamiState && this.__whoamiState.get(b.id)]));
          this.__sessionJob(devices.map(b => b.id), { type: "sleep" }, () => "Ekran uyutuluyor…",
            t => {
              if (t.status !== "ok") {
                return { status: "error", text: "Uyutulamadı" };
              }
              const device = this.__devices.get(t.device_id);
              if (device) {
                device.display_state = "Off";
              }
              return before.get(t.device_id) || { status: "ok", text: known(t.device_id) };
            }, false, "Ekranı uyutma komutu gönderildi");
        },
        // Ekran ▸ Kilitle / Kilidi aç: cihaz işi teyit edene dek kutucukta "Kilitleniyor…"; teyitten sonra akış
        // yeniden kurulur (kilit görseli görünür), yeni görüntü gelince önceki oturum bilgisi geri döner (ekran
        // kilidi oturumu değiştirmez). Grid'in "Oturum" hücresi tazelemeyi beklemeden "/ Kilitli" alır/bırakır.
        screenLock: (devices, on) => {
          const before = new Map(devices.map(b => [b.id, this.__whoamiState && this.__whoamiState.get(b.id)]));
          const pending = on ? "Kilitleniyor…" : "Kilit açılıyor…";
          this.__sessionJob(devices.map(b => b.id), { type: on ? "screen_lock" : "screen_unlock" }, () => pending,
            t => {
              if (t.status !== "ok") {
                return { status: "error", text: on ? "Kilitlenemedi" : "Kilit açılamadı" };
              }
              const device = this.__devices.get(t.device_id);
              if (device) {
                device.screen_locked = on;
                if (on) {
                  device.display_state = "On"; // kilitleme ekranı uyandırır: "güç tasarrufu" örtüsü kilidi kapatmasın
                }
              }
              this.__refreshTile(t.device_id, () => {
                const prev = before.get(t.device_id);
                if (prev) {
                  this.__whoamiState.set(t.device_id, prev);
                } else {
                  this.__whoamiState.delete(t.device_id);
                }
                this.__pushPreview();
              });
              return { status: "querying", text: pending };
            }, false, on ? "Ekranı kilitleme komutu gönderildi" : "Ekran kilidini açma komutu gönderildi");
        },
        // Kilitte oturum açık kalır: kutucukta kullanıcı adı "(kilitli)" ile görünür (çıktının ilk satırı).
        lock: devices => this.__sessionJob(devices.map(b => b.id), { type: "lock" },
          id => (known(id) ? `${known(id)} oturumu kilitleniyor…` : "Oturum kilitleniyor…"),
          t => {
            const user = ((t.output || "").split("\n")[0] || "").trim();
            return t.status === "ok" ? { status: "ok", text: user ? `${user} (kilitli)` : "" } : { status: "error", text: "Kilitlenemedi" };
          }, false, "Oturumu kilitleme komutu gönderildi")
      };
    },

    /**
     * Kutucuğun akışını yeniden kurdurur (bkz. screen/index.html Tile.refreshStream); yeni görüntü gelince
     * ("tm-refreshed") ya da en geç TILE_REFRESH_MS sonra done() çağrılır — kutucuk o an görünmüyor, akış
     * kurulamıyor olsa da yazı takılı kalmaz.
     */
    __refreshTile(id, done) {
      this.__tileRefresh = this.__tileRefresh || new Map();
      this.__tileRefreshDone = this.__tileRefreshDone || new Map();
      this.__tileRefresh.set(id, (this.__tileRefresh.get(id) || 0) + 1);
      this.__tileRefreshDone.set(id, done);
      qx.event.Timer.once(() => {
        if (this.__tileRefreshDone.get(id) === done) {
          this.__tileRefreshed(id);
        }
      }, this, ankamon.page.Devices.TILE_REFRESH_MS);
    },

    __tileRefreshed(id) {
      const done = this.__tileRefreshDone && this.__tileRefreshDone.get(id);
      if (done) {
        this.__tileRefreshDone.delete(id);
        done();
      }
    },

    /**
     * Cihaz başına tek satırlık sonuç üreten bir görevi (whoami/login/logout) kuyruğa alır; cihazlar
     * hemen `pendingText(id)` durumuna geçer, sonuçlar __pollSession ile bitirdikçe `resultOf(target)`
     * ile kutucuklara yansır (bkz. __whoamiState, __previewList).
     */
    async __sessionJob(deviceIds, body, pendingText, resultOf, quiet = false, badge = null) {
      if (!deviceIds.length) {
        return;
      }
      if (!this.__whoamiState) {
        this.__whoamiState = new Map();
      }
      deviceIds.forEach(id => this.__whoamiState.set(id, { status: "querying", text: pendingText(id) }));
      this.__pushPreview();
      let res;
      try {
        res = await ankamon.io.Api.post("/jobs", Object.assign({ device_ids: deviceIds }, body));
      } catch (e) {
        deviceIds.forEach(id => this.__whoamiState.set(id, { status: "error", text: "Başlatılamadı" }));
        this.__pushPreview();
        if (!quiet) {
          ankamon.ui.Dialog.error(e);
        }
        return;
      }
      // Pencere açmayan iş: komutun gittiği ekranın ortasında beliren, kendiliğinden solan rozetle bildirilir (kullanıcı isteği
      // 2026-12-09); kendiliğinden yapılan sorgu (quiet — kutucuk canlıya geçti) rozet göstermez.
      if (!quiet && badge) {
        ankamon.ui.CommandBadge.show(badge, { sub: ankamon.ui.CommandBadge.target(deviceIds.map(id => this.__devices.get(id) || { id })) });
      }
      this.__pollSession(res.id, new Set(deviceIds), resultOf);
    },

    /** /api/jobs/{id}'yi kısa aralıkla okur; bitiren her cihazın sonucunu ANINDA (en yavaşı
     * beklemeden) yansıtır — hepsi bitince kendiliğinden durur (bkz. ui.Jobs'taki aynı desen). */
    __pollSession(jobId, pending, resultOf) {
      ankamon.io.Api.get(`/jobs/${jobId}`).then(res => {
        let changed = false;
        ((res.job && res.job.targets) || []).forEach(t => {
          if (!pending.has(t.device_id) || ["queued", "running"].includes(t.status)) {
            return;
          }
          pending.delete(t.device_id);
          const state = resultOf(t);
          const cur = this.__whoamiState.get(t.device_id);
          if (cur && cur.off && !(state && state.off)) {
            return; // kapatma komutu ulaştı: öncesinde başlamış bir sorgunun sonucu "Kapanıyor…"yu silmesin
          }
          if (state) {
            this.__whoamiState.set(t.device_id, state);
          } else {
            this.__whoamiState.delete(t.device_id);
          }
          changed = true;
        });
        if (changed) {
          this.__pushPreview();
        }
        if (pending.size) {
          qx.event.Timer.once(() => this.__pollSession(jobId, pending, resultOf), this, 800);
        }
      }).catch(() => {
        // Ağ/istek hatası: kalanları hata say, kullanıcıyı sonsuza dek "sürüyor" durumunda bırakma.
        pending.forEach(id => this.__whoamiState.set(id, { status: "error", text: "Sonuç alınamadı" }));
        this.__pushPreview();
      });
    },

    /**
     * Grid'deki işaretleri Ekranlar kutucuklarına yansıtır (bkz. __pushSelection). Tablo modelinin
     * "dataChanged" olayına bağlıdır (onay kutusu tıklaması, Tümünü işaretle/kaldır, süzgeç/yenileme).
     */
    __updateActionState() {
      if (this.__applyingPreview) {
        return; // __checkFromPreview satır satır işaretlerken her satırda değil, sonunda bir kez
      }
      this.__pushSelection();
      if (this.__actionBar) {
        this.__actionBar.refresh();
      }
      if (this.__embed && this.__embed.onSelect) {
        this.__embed.onSelect();
      }
    },

    /** Çift tıkla düzenleme — pencere ortak (bkz. ui.DeviceOps.editDevice; Bakım ▸ Ahenk sağ menüsü de kullanır). */
    __edit(device) {
      ankamon.ui.DeviceOps.editDevice(device, () => this.refresh(), this._user);
    },

    /** Çift tıklamanın açtığı Cihaz ayrıntıları; cihaz kaydı olmayan (pasif) satırda ağ envanteri kaydıyla. */
    __details(device) {
      if (!device) {
        return;
      }
      if (!device.passive) {
        this.__edit(device);
        return;
      }
      ankamon.ui.network.DeviceWindow.open({ assetId: ankamon.ui.network.GroupMemberRemoval.assetIds([device])[0], user: this._user,
        onSaved: () => this.refresh() });
    },

    /**
     * «Gruptan çıkar»ın satırları: sağ tıklanan satır işaretli çoklu seçimin parçasıysa işaretli BÜTÜN satırlar (cihaz kaydı
     * olmayan pasif satırlar dahil — araç çubuğu ve sağ menü onları dışarıda bırakır), değilse verilenler.
     */
    __groupLeaveRows(device, devices) {
      const checked = this.__table && this.__devices
        ? this._checkedIds(this.__table).map(id => this.__devices.get(id)).filter(Boolean) : [];
      return checked.length > 1 && checked.some(b => b.id === device.id) ? checked : devices;
    },

    /** «Gruptan çıkar» maddesi; gruplarla sınırlı kullanıcının kendi eklediği varlıkta yoktur, yerini «Sil» alır. */
    __leaveButton(rows) {
      return ankamon.ui.network.AssetRemovalWindow.replacesLeave(rows, this._user) ? null
        : ankamon.ui.network.GroupMemberRemoval.menuButton(this.__group, rows, this._user, () => this.__afterGroupLeave());
    },

    /** Gruptan çıkarıldı ya da silindi: işaretler kalkar, liste hemen tazelenir (sol menü sunucu sayacıyla eşitlenir). */
    __afterGroupLeave() {
      if (this.__table) {
        this._checkAll(this.__table, false);
      }
      this.refresh();
    },

    /**
     * Satır sağ menüsü: DeviceOps.menu() çevrimiçi/çevrimdışına göre Komut çalıştır / Ekran / … ve
     * yan yana Bilgisayarı aç (WoL) + Bilgisayarı kapat ekler (bkz. ui.DeviceOps) — burada bu sayfaya
     * özgü kayıt işlemleri (Düzenle / Sil), Logları göster (Loglar sayfasını bu cihaza süzülmüş
     * açar — bkz. ui.Shell.OPEN_LOGS) ve hemen altında Bilgi kartı eklenir.
     */
    /**
     * Eklenti araç çubuğu düğmelerinin bağlamı (bkz. ankamon.ext.Extensions.addAssetBarTool): rowMenu verilen cihazlardan bu
     * grid'de (grubun yönetilebilir üyeleri) olanların satır sağ menüsünü kurar — sağ tıklanmış gibi (kullanıcı isteği 2026-12-21:
     * Mimari kat planında salonun sağ menüsü).
     */
    __assetToolContext() {
      return {
        user: this._user,
        page: "group",
        group: this.__group || null,
        rowMenu: ({ deviceIds }) => {
          const wanted = new Set((deviceIds || []).map(Number));
          const devices = [...(this.__devices || new Map()).values()].filter(b => !b.passive && wanted.has(Number(b.id)));
          return devices.length ? this.__rowMenu(devices[0], devices) : null;
        }
      };
    },

    /** Menünün ve araç çubuğunun alacağı satırlar (bkz. ui.DeviceOps.selectionTargets). */
    __menuDevices(rows) {
      return ankamon.ui.DeviceOps.selectionTargets(rows.filter(b => b && !b.passive), rows.filter(b => b && b.passive), this._user);
    },

    __rowMenu(device, devices = [device], sessionOps = null) {
      const total = devices.total ?? devices.length;
      const passive = devices.filter(b => b.passive);
      devices = devices.filter(b => !b.passive);
      device = device.passive && devices.length ? devices[0] : device;
      // Ortak gövde (DeviceOps.menu + eklenti maddeleri + Bilgi kartı) — Ağ ▸ Varlıklar araç çubuğu da aynısını kullanır
      // (bkz. ui.DeviceOps.managedDeviceMenuBody). Bilgisayarı aç (WoL) DeviceOps.menu'de "Bilgisayarı kapat"ın yanında.
      // Bu sayfaya özgü: Düzenle / Sil (Bilgi kartı'yla aynı bölümde) ve — yalnız araç çubuğunda — Varlık ekle….
      const tail = [];
      // Grup görünümünde «Gruptan çıkar» (kullanıcı isteği 2026-12-10; yetki network.manage — ui.network.GroupMemberRemoval).
      // Araç çubuğunda Varlık düğmesinde (ActionBar ITEMS), Ekranlar kutucuğunda da (aynı menü).
      const chosen = this.__groupLeaveRows(device, devices.length ? devices : passive);
      const leave = this.__leaveButton(chosen);
      // Alt grup oluştur… (kullanıcı isteği 2026-12-11): seçili satırlarla bu grubun altında alt grup — Varlıklar'a gitmeden;
      // grubu yalnız bu gruba yetkili kullanıcı da kurar (ui.network.SubgroupCreateWindow, göç 103).
      const sub = ankamon.ui.network.SubgroupCreateWindow.menuButton(this.__group,
        chosen, this._user);
      // Yeni grup oluştur… (kullanıcı isteği 2026-12-28): seçili istemcilerden bağımsız, boş da kurulabilen grup.
      const fresh = ankamon.ui.network.SubgroupCreateWindow.newButton(this.__group, this._user);
      // Üçü de «Grup ▸» alt menüsünde (kullanıcı isteği 2026-12-30).
      const grouping = ankamon.ui.DeviceOps.groupMenuButton([leave, sub, fresh]);
      if (grouping) {
        tail.push(grouping);
      }
      if (!devices.length) {
        // Yalnız istemci olmayan varlıklar seçili (araç çubuğu): uyandırma, Web terminal, grup maddeleri, Sil ve seçimsiz de duran
        // «Varlık ekle…».
        const removal = ankamon.ui.network.AssetRemovalWindow.menuButton(passive, this._user, () => this.__afterGroupLeave());
        if (removal) {
          tail.push(removal);
        }
        if (this._can("devices.manage")) {
          tail.push(ankamon.page.Devices.addButton(this._user, () => this.refresh()));
        }
        return ankamon.ui.DeviceOps.passiveMenu(passive, this._user, sessionOps, tail, total);
      }
      if (this._can("devices.manage")) {
        tail.push(...ankamon.page.Devices.recordButtons(device, devices, this._user, () => this.refresh()));
      } else {
        // Cihaz kayıtlarını yönetemeyen kullanıcı da kendi eklediği varlığı siler (kullanıcı isteği 2026-12-30).
        const own = ankamon.ui.network.AssetRemovalWindow.menuButton(devices, this._user, () => this.__afterGroupLeave());
        if (own) {
          tail.push(own);
        }
      }
      // İstemciyi kaldır… (kullanıcı isteği 2026-12-10): Sil'in yanında; Ankamon izlerini cihazdan kaldırıp kaydı siler, cihaz
      // Varlıklar'da standart ağ varlığı olarak kalır (ui.network.ClientUnenrollWindow; Varlıklar'ın sağ menüsünde de).
      const unenroll = ankamon.ui.network.ClientUnenrollWindow.menuButton(devices.filter(b => !b.passive), this._user,
        () => this.refresh());
      if (unenroll) {
        tail.push(unenroll);
      }
      // Kapsam (kullanıcı isteği 2026-11-27): eklenti maddeleri sayfanın o anki bütün cihazlarını sorabilsin — ör. Wi-Fi Monitör
      // "çevrim içi sensörleri otomatik dahil et" (grubun sonradan çevrim içi olan cihazları). Pasif (cihaz kaydı olmayan) satırlar hariç.
      const scope = { all: () => Array.from((this.__devices && this.__devices.values()) || []).filter(b => b && !b.passive) };
      const menu = ankamon.ui.DeviceOps.managedDeviceMenuBody(device, this._user, devices, sessionOps, tail, scope, passive, total);
      // "Tümünü işaretle / İşaretleri kaldır" sağ menüden kalktı (kullanıcı isteği 2026-11-11): başlıktaki onay kutusu
      // görünen satırların hepsini işaretler/kaldırır. Elle cihaz ekleme yalnız araç çubuğunun Varlık düğmesinde; «Cihaz ekle…»
      // ve «İstemci ekle…» sağ menüden kalktı (kullanıcı isteği 2026-12-21 — istemci ekleme çubuktaki «Ekle» düğmesinde).
      if (this._can("devices.manage") && ankamon.ext.Extensions.buildingBar()) {
        menu.add(new qx.ui.menu.Separator());
        menu.add(ankamon.page.Devices.addButton(this._user, () => this.refresh()));
      }
      // İşletim sistemine göre (kullanıcı isteği 2026-11-12): seçili cihazların hiçbirinde uygulaması olmayan madde devre
      // dışı + ipucu (araç çubuğu aynı maddeleri kullanır) — bkz. ui.devices.Platforms, platforms/README.md.
      return ankamon.ui.devices.Platforms.decorate(menu, devices);
    }
  }
});
