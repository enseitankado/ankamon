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

/**
 * "SSH güveni" (kullanıcı isteği 2026-11-30; backend Api/SshTrustApi, göç 072): üstte onay bekleyen cihazlar, altta cihazların
 * bağlanma yöntemi (Parola / Anahtar / İzni kapalı), MAC adresi ve SSH kimliği. «settings.trust» görür; işlem düğmeleri
 * «settings.trust.manage» ister, Ankamon anahtarının kurtarma kopyası ve parola gösterme yalnız yöneticide (2026-12-22).
 *
 * 2026-12-07 (kullanıcı isteği): ayrı pencere değil, Sistem ▸ Ayarlar ▸ «Cihaz güveni» (eski adı «SSH güveni») sekmesidir (page.Settings bu paneli
 * kurar). Başka yerden açmak için show(ids) — sekmeyi açar, verilen cihazları Onaylı Cihazlar tablosunda seçer. İşlemden sonra
 * tablo hemen yeniden okunur ve FOLLOW_MS boyunca saniyede bir izlenir: worker'ın sonradan yaptığı değişiklikler (kimlik
 * sabitleme, anahtara geçiş) beklemeden görünür; sunucu da işlemde worker'ı uyandırır (SshTrustApi::wakeWorker). Kuyruktan
 * geçen işlerde (Anahtara geçir, kimlik yenileme, root parolası) iş bitene dek satırın Not hücresinde dönen halka durur.
 *
 * 2026-12-22 (kullanıcı isteği): «Onaylı cihazlar otomatik olarak eklenir» kutusu Cihaz erişimi'nden buraya taşındı (açıklaması
 * yalnız ipucunda, değişince hemen kaydedilir). Grid'lerde satır başı onay kutuları (seçimin aynası; başlıktaki kutu hepsi /
 * hiçbiri), hazır seçenekli sütun süzgeçleri ve her hücrede değerin ne anlama geldiğini sade dille anlatan ipucu. Düğmeler
 * yalnız seçimde gerçekten işe yarayacakları bir cihaz varken açık. «Cihaza özel parola» bir pencere açar: parola verilir
 * (cihaz açıksa hemen denenir), gösterilir ya da silinir — ayrı «Cihaz yönetici parolasını göster» düğmesi kaldırıldı.
 *
 * 2026-12-29 (kullanıcı bildirimi): «Onaylı Cihazlar»da yalnız kararı verilmiş cihazlar durur (onaylı ya da izni kapatılmış). Hiç
 * onaylanmamış kayıt orada «Onaysız» diye görünüyordu; artık onay bekleyenlerdedir, sorulamıyorsa «Onaylanmamış cihazlar» grid'inde.
 *
 * 2026-12-30 (kullanıcı isteği): onaylanmamış cihazlar uzun bir yazı satırında değil, öteki iki bölümle aynı kalıpta kendi grid'inde
 * (cihaz, adresleri, neden onaylanmadığı, ne yapılacağı); üç bölümün başlığında cihaz sayısı rozeti var.
 */
qx.Class.define("ankamon.ui.devices.SshTrustPanel", {
  extend: qx.ui.container.Composite,

  statics: {
    /** page.Settings'teki sekmenin adı ve anahtarı (ui.Shell PAGES settings.tabs). */
    // Eski adı «SSH güveni» (kullanıcı isteği 2026-12-10: görünen metinde SSH yok); kayıtlı eski sekme tercihi page.Settings'te
    // yenisine eşlenir.
    TAB: "Cihaz güveni",
    AUTH: { none: "İzni kapalı", password: "Parola", key: "Anahtar" },
    // İşlemden sonra tablonun saniyede bir okunduğu süre; sonra 5 sn'de bir.
    FOLLOW_MS: 60000,
    // worker tasks/ssh_trust_upkeep.KEY_REJECTED: anahtar cihazda artık geçmiyor (imajı yenilenmiş).
    KEY_REJECTED: "Anahtar reddediliyor",
    /** Onaylanmamış cihaz: approval_state (SshTrustApi::APPROVAL_STATE_SQL) → [neden, yapılacak iş]; uzun açıklaması page.Devices.approvalNote. */
    REASONS: {
      no_windows_account: ["Windows yönetici hesabı tanımlı değil", "Cihaz erişimi'nde Windows hesabının parolasını tanımlayın"],
      no_linux_account: ["Linux yönetici hesabı tanımlı değil", "Cihaz erişimi'nde Linux hesabının parolasını tanımlayın"],
      service_closed: ["Yönetim servisi yanıt vermiyor", "Yanıt verince kendiliğinden onayınıza sunulur"],
      soon: ["Onay isteği hazırlanıyor", "Birkaç dakika içinde yukarıda onayınıza sunulur"],
      rejected: ["Katılım isteği reddedildi", "Varlıklar'da satırı işaretleyip «İstemcileri onayla»ya basın"]
    },
    /** Hesap tanımlanınca çözülen nedenler («Cihaz erişimi» düğmesi). */
    ACCOUNT_STATES: ["no_windows_account", "no_linux_account"],
    /** Onaylanmamış cihazlar grid'i en çok bu kadar satır yüksekliğinde; fazlası içinde kayar. */
    UNASKED_ROWS: 5,
    __wanted: null,

    /** Hücre ipuçları (kullanıcı isteği 2026-12-22: ortaokul öğrencisinin anlayacağı sadelikte). */
    HINTS: {
      name: "Bilgisayarın Ankamon'daki adı.",
      hostname: "Bilgisayarın kendine verdiği ad (bilgisayarın içindeki ayarlarda yazan ad).",
      ip: "Bilgisayarın ağdaki adresi. Bir evin adresi gibidir: Ankamon bilgisayara bu adresle ulaşır.",
      mac: "Ağ kartının hiç değişmeyen seri numarası. IP adresi değişse de bilgisayar bu numarayla tanınır.",
      seen: "Bilgisayarın ağda en son görüldüğü an.",
      os: "Bilgisayarda çalışan işletim sistemi (Windows, Linux gibi).",
      fingerprint: "Bilgisayarın parmak izi gibi bir kod. Ankamon her bağlandığında bu kodu karşılaştırır; tutmazsa bağlanmaz. " +
        "Böylece başka bir cihaz bu bilgisayarın yerine geçemez.",
      online: {
        "Açık": "Bilgisayar şu an açık ve ağda görünüyor.",
        "Kapalı": "Bilgisayar şu an kapalı ya da ağda görünmüyor. Bazı işlemler bilgisayar açılınca yapılabilir."
      },
      auth: {
        "İzni kapalı": "Bağlanma izni kapatıldı; Ankamon bu bilgisayara bağlanmıyor. «Parolaya izin ver» ile yeniden açılır.",
        "Parola": "Ankamon bu bilgisayara kullanıcı adı ve parolayla giriyor. Anahtara geçince parola göndermesine gerek kalmaz.",
        "Anahtar": "Ankamon bu bilgisayara kendi dijital anahtarıyla giriyor; parola göndermez. En güvenli yol budur."
      },
      identity: {
        "Sabit": "Bilgisayarın parmak izi kaydedildi ve her seferinde aynı çıkıyor. Her şey yolunda.",
        "Değişti — onay bekliyor": "Bilgisayar bu kez farklı bir parmak izi gösteriyor. Bilgisayara yeni sistem kurulduysa bu normaldir: " +
          "«Kimliği onayla» ile kabul edin. Kurulmadıysa başka bir cihaz onun yerine geçmiş olabilir, onaylamayın.",
        "Henüz görülmedi": "Ankamon bu bilgisayarın parmak izini henüz okuyamadı (bilgisayar kapalı olabilir).",
        "Yenilenecek (ilk onay)": "Bilgisayar ilk kez onaylandı; Ankamon ona yalnız kendisine ait yeni bir parmak izi verecek.",
        "Kopya": "Bu bilgisayar başka bilgisayarlarla aynı parmak izini taşıyor (aynı kopyadan kurulmuşlar). «Cihaz yönetim kimliğini " +
          "yenile» ile ona özel parmak izi verin.",
        "—": "Ankamon bu bilgisayara bağlanmadığı için parmak izini izlemiyor."
      },
      secret: {
        "Var": "Bu bilgisayar için ayrı bir parola girildi. Ankamon ortak hesap listesini kullanmaz, yalnız bu parolayla girmeyi dener.",
        "Ankamon verdi": "Ankamon bu bilgisayarın yönetici hesabına yalnız ona ait rastgele bir parola verdi ve onu şifreli saklıyor.",
        "Belirsiz": "Ankamon rastgele parola vermeyi denedi ama bağlantı koptu; parolanın değişip değişmediği belli değil.",
        "Yok": "Bu bilgisayar için ayrı parola yok. Ankamon, Ayarlar ▸ Cihaz erişimi'ndeki ortak hesapları sırayla dener."
      },
      from: "Bilgisayarın Ankamon'a nasıl geldiği: katılım komutunu kendisi çalıştırdı ya da ağ taramasında bulundu.",
      known: "Bu bilgisayar Ankamon'da zaten kayıtlıysa o kaydın adı; değilse yeni bir cihazdır.",
      note: "Ankamon'un bu bilgisayarla ilgili son notu (ör. neden bağlanamadığı)."
    },

    /**
     * Sistem ▸ Ayarlar ▸ Cihaz güveni sekmesini açar.
     * @param ids {Array?} Onaylı Cihazlar tablosunda seçili gelecek cihazlar (Öneriler ▸ «… giriş anahtarını kabul etmiyor»: yönetici
     *   «Parolaya izin ver»e doğrudan basabilir — kullanıcı isteği 2026-12-07).
     */
    show(ids) {
      const P = ankamon.ui.devices.SshTrustPanel;
      P.__wanted = ids && ids.length ? ids.slice() : null;
      qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, { page: "settings", tab: P.TAB });
    }
  },

  /** @param page {ankamon.page.Base} sekmeyi kuran sayfa (grid yardımcıları, kullanıcı tercihleri) @param autoEnroll {Boolean}
   * @param access {Map} {manage: işlem yapabilir, admin: yönetici} */
  construct(page, autoEnroll, access) {
    super(new qx.ui.layout.VBox(6));
    this.__access = access;
    const P = ankamon.ui.devices.SshTrustPanel;
    this.__page = page;
    if (P.__wanted) {
      this.__want = new Set(P.__wanted);
      P.__wanted = null;
    }
    // Simgeli araç çubukları (kullanıcı isteği 2026-12-23).
    const button = (bar, icon, label, tip, fn) => {
      const b = bar.addTool({ icon, label, handler: () => fn() });
      b.set({ toolTip: ankamon.ui.ToolTipPolicy.wrapped(tip), enabled: false });
      return b;
    };
    const bar = () => ankamon.ui.network.AssetToolbar.bar();

    // Onaylı cihazları otomatik istemci yap (kullanıcı isteği 2026-12-21; varsayılan açık — worker tasks/auto_client_enroll.py).
    // Cihaz erişimi'nden buraya (kullanıcı isteği 2026-12-22): açıklama yalnız ipucunda, değişince hemen kaydedilir.
    const auto = this.__autoEnroll = new qx.ui.form.CheckBox("Onaylı cihazlar otomatik olarak eklenir").set({ value: autoEnroll !== false, enabled: access.manage });
    auto.setToolTip(ankamon.ui.ToolTipPolicy.wrapped("Açıkken: onayladığınız ama Ankamon'un henüz yönetemediği bilgisayarlara " +
      "Ayarlar ▸ Cihaz erişimi'ndeki yönetici hesaplarıyla sırayla girilir ve «Ankamon istemcisi ekle» kendiliğinden yapılır " +
      "(bilgisayarın özel parolası varsa yalnız o denenir). Girilemeyen bilgisayar daha seyrek aralıklarla yeniden denenir; " +
      "işlemler Görevler listesinde görünür."));
    auto.addListener("changeValue", async e => {
      try {
        await ankamon.io.Api.put("/settings", { auto_enroll_approved: e.getData() });
      } catch (err) {
        ankamon.ui.Dialog.error(err);
      }
    });
    this.add(auto);

    this.__reqTitle = this.__heading();
    this.__reqNone = new qx.ui.basic.Label("Onay bekleyen cihaz yok.").set({ textColor: "app-muted" });
    this.add(this.__reqNone);
    const top = this.__reqBar = bar();
    this.__approve = button(top, "check", "Onayla", "Seçili cihazlar Ankamon'a eklenir ve cihaz yönetim kimlikleri sabitlenir", () => this.__decide("approve"));
    this.__reject = button(top, "x", "Reddet", "Seçili cihazlara bağlanılmaz; aynı cihaz yeniden sorulmaz", () => this.__decide("reject"));
    if (access.manage) {
      this.add(top);
    }
    // Kullanıcı isteği 2026-12-09: bilgisayar adı ve görülme zamanı ayrı sütun; Cihaz = Varlıklar'daki adı.
    const H = P.HINTS;
    this.__reqTable = this.__grid([
      { id: "name", label: "Cihaz", width: 150, cellHint: H.name },
      { id: "hostname", label: "Bilgisayar adı", width: 140, cellHint: H.hostname },
      { id: "ip", label: "IP adresi", width: 115, cellHint: H.ip },
      { id: "mac", label: "MAC adresi", width: 135, cellHint: H.mac },
      { id: "seen", label: "Görülme zamanı", width: 125, cellHint: H.seen },
      { id: "from", label: "Nereden", width: 130, cellHint: H.from, choices: true,
        choiceOf: v => String(v || "").replace(/ \(.*\)$/, "") },
      { id: "known", label: "Kayıtlı cihaz", width: 170, cellHint: H.known },
      { id: "fingerprint", label: "Cihaz yönetim kimliği", width: 230, cellHint: H.fingerprint },
      { id: "os", label: "İşletim sistemi", width: 160, cellHint: H.os, choices: true }
    ], "settings.trust.requests", 150);
    this.add(this.__reqTable);
    this.__createUnasked(bar());

    this.__devTitle = this.__heading();
    const mid = bar();
    // Düğme yalnız seçimde gerçekten işe yarayacağı bir cihaz varken açık (kullanıcı isteği 2026-12-22: durumla tutarlı).
    const has = test => devices => devices.some(test);
    const rejected = d => d.auth === "key" && String(d.key_error || "").startsWith(P.KEY_REJECTED);
    const pinned = d => !!d.fingerprint && !d.pending_fingerprint;
    // Kimliği onayla başta (kullanıcı isteği 2026-12-22).
    this.__devButtons = [
      [button(mid, "shield", "Kimliği onayla", "Bilgisayarın şimdi gösterdiği yeni cihaz yönetim kimliği kabul edilir (ör. bilgisayara yeni " +
        "sistem kuruldu). Yalnız kimliği değişmiş («Değişti — onay bekliyor») bilgisayar seçiliyken açılır.", () => this.__op("accept_identity",
        "Seçili cihazların YENİ cihaz yönetim kimliği kabul edilsin mi? Cihazın imajını siz yenilemediyseniz onaylamayın: yerine başka bir cihaz " +
        "geçmiş olabilir.")), has(d => d.auth !== "none" && !!d.pending_fingerprint)],
      [button(mid, "key", "Anahtara geçir", "Ankamon'un anahtarını kurar ve sınar; tutarsa bilgisayara bir daha parola gönderilmez. Yalnız " +
        "parolayla bağlanılan (ya da anahtarı artık geçmeyen), kimliği kayıtlı ve şu an açık Linux bilgisayar seçiliyken açılır.",
      () => this.__job("ssh_key_install", "Anahtara geçir")),
      has(d => (d.auth === "password" || rejected(d)) && pinned(d) && d.online && !d.windows)],
      [button(mid, "unlock", "Parolaya izin ver", "Bilgisayara (yalnız kayıtlı kimliğine) yönetici hesabıyla bağlanılır; sonra kendiliğinden " +
        "anahtara geçer. Yalnız Ankamon'un bağlanmadığı ya da anahtarı artık geçmeyen bilgisayar seçiliyken açılır.", () => this.__op("allow_password",
        "Seçili cihazlara Sistem ▸ Ayarlar ▸ Cihaz erişimi'ndeki cihaz yönetici hesabıyla (cihaza özel parolası varsa onunla) bağlanılsın mı?")),
      has(d => d.auth === "none" || rejected(d))],
      [button(mid, "blocked", "Bağlantıyı engelle", "Ankamon seçili bilgisayarların yönetim servisine bağlanmaz (bir daha sorulmaz)", () => this.__op("block",
        "Ankamon seçili cihazlara bağlanmasın mı?")), has(d => d.auth !== "none")],
      // «Cihaza özel parola ver» → «Cihaza özel parola» (kullanıcı isteği 2026-12-22): pencere parolayı verir, gösterir ve siler.
      [button(mid, "lock", "Cihaza özel parola", "Seçili bilgisayarlara yalnız onlara ait bir parola verin, görün ya da silin. Özel parolası olan " +
        "bilgisayarda ortak hesap listesi kullanılmaz.", () => this.__secretDialog()), devices => devices.length > 0],
      [button(mid, "refresh", "Kimliği yenile", "Aynı kopyadan kurulan bilgisayarlarda cihaz yönetim kimliği aynıdır; bilgisayara " +
        "yalnız ona ait yenisi üretilir. Kimliği kayıtlı, açık Linux bilgisayar seçiliyken açılır.",
      () => this.__job("ssh_hostkey_renew", "Cihaz yönetim kimliğini yenile", "Seçili cihazların cihaz yönetim kimliği yeniden üretilsin mi?")),
      has(d => d.auth !== "none" && pinned(d) && d.online && !d.windows)]
    ];
    if (access.manage) {
      this.add(mid);
    }
    // «Root parolası» → «Cihaz yönetici parolası» (kullanıcı isteği 2026-12-09: Windows cihazlar da yönetiliyor).
    const pick = map => (row, value) => map[String(value ?? "").replace(/ \(.*\)$/, "")] || null;
    const devColumns = [
      { id: "name", label: "Cihaz", width: 170, cellHint: H.name },
      { id: "ip", label: "IP adresi", width: 115, cellHint: H.ip },
      { id: "mac", label: "MAC adresi", width: 135, cellHint: H.mac },
      { id: "online", label: "Durum", width: 90, cellHint: pick(H.online), choices: true },
      { id: "auth", label: "Bağlanma", width: 105, cellHint: pick(H.auth), choices: true },
      { id: "identity", label: "Kimlik durumu", width: 150, cellHint: pick(H.identity), choices: true,
        choiceOf: v => String(v || "").replace(/ \(.*\)$/, "") },
      { id: "fingerprint", label: "Cihaz yönetim kimliği", width: 230,
        cellHint: (row, value) => String(value || "").endsWith("(yeni)") ? H.identity["Değişti — onay bekliyor"] : value ? H.fingerprint : null },
      { id: "secret", label: "Cihaza özel parola", width: 140, cellHint: pick(H.secret), choices: true,
        choiceOf: v => String(v || "").replace(/ \(.*\)$/, "") },
      { id: "note", label: "Not", width: 220, cellHint: (row, value) => String(value || "").replace(/<[^>]*>/g, "").trim() ? H.note : null }
    ];
    this.__devTable = this.__grid(devColumns, "settings.trust.devices", 220, table =>
      table.getTableColumnModel().setDataCellRenderer(devColumns.length + 1, new qx.ui.table.cellrenderer.Html()));
    this.add(this.__devTable, { flex: 1 });

    const keyTools = [
      { icon: "copy", label: "Açık anahtarı kopyala", handler: () => this.__data && ankamon.util.Clipboard.copy(this.__data.public_key),
        tip: "Kurulum imajında cihaz yönetici hesabının yetkili anahtarlar dosyasına (/root/.ssh/authorized_keys) eklenirse " +
          "yeni cihazlar parolasız yönetilir" }
    ].concat(access.admin ? [
      // Tek kurtarma parolası (kullanıcı isteği 2026-12-29): yedekleri de bu anahtarı da kilitler, Sistem ▸ Yedekler ile aynı pencere.
      { icon: "key", label: "Kurtarma parolası…", tip: "Ankamon'un giriş anahtarı bu parolayla kilitlenip yedeğe girer; yedekler de aynı parolayla kilitlenir (Sistem ▸ Yedekler)",
        handler: () => ankamon.ui.backup.PhraseWindow.openFrom(() => this.__changed()) },
      { icon: "undo", label: "Anahtarı geri yükle…", tip: "Yedekten gelen şifreli kopyadan", handler: async () => {
        if (await ankamon.ui.Dialog.confirm("Ankamon'un şu anki giriş anahtarının yerine kurtarma kopyasındaki yüklensin mi?", "Geri yükle")) {
          this.__recovery();
        }
      } }] : []);
    this.__recoveryLabel = new qx.ui.basic.Label("").set({ rich: true, alignY: "middle", textColor: "app-muted" });
    const foot = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" })).set({ marginTop: 4 });
    foot.add(ankamon.ui.network.AssetToolbar.bar(keyTools));
    foot.add(this.__recoveryLabel, { flex: 1 });
    this.add(foot);

    // Görünürken 5 sn'de bir, işlemden sonra FOLLOW_MS boyunca saniyede bir okunur; görünmezken (başka sekme/sayfa) okunmaz.
    this.__timer = new qx.event.Timer(1000);
    this.__timer.addListener("interval", () => {
      if (this.isSeeable() && (Date.now() < this.__followUntil || ++this.__ticks % 5 === 0)) {
        this.__load();
      }
    });
    this.__timer.start();
    this.addListener("appear", () => this.__load());
    ankamon.theme.SemanticColor.onThemeChange(this, () => this.__render());   // başlık rozetlerinin rengi
    this.__load();
  },

  destruct() {
    this.__timer.stop();
    this.__timer.dispose();
  },

  members: {
    __page: null, __timer: null, __data: null, __sig: null, __want: null, __ticks: 0, __followUntil: 0, __busy: null,
    __reqTable: null, __reqNone: null, __reqBar: null, __reqTitle: null, __unasked: null, __unaskedTitle: null,
    __unaskedTable: null, __unaskedShow: null, __unaskedAccess: null, __devTitle: null, __devTable: null, __approve: null, __reject: null, __devButtons: null,
    __recoveryLabel: null, __autoEnroll: null, __access: null,

    /**
     * Satır başı onay kutulu (seçimin aynası), sütun süzgeçli (hazır seçenekler), hücre ipuçlu grid (page.Base._createTable).
     * Satırlar: [kimlik, işaret (false), …sütunlar].
     */
    __grid(columns, key, height, render) {
      const table = this.__page._createTable(columns, { prefsKey: key, filterable: true, checkSelection: true });
      table.set({ height, minHeight: Math.min(height, 180) });   // sığmazsa sekme kayar (page.Settings), tablolar ezilmez
      if (render) {
        render(table);   // hücre çizicileri ipuçlarından önce
      }
      ankamon.page.Base.setCellHints(table, columns);
      table.getSelectionModel().addListener("changeSelection", () => this.__update());
      return table;
    },

    /** Bölüm başlığı (metni ve sayı rozeti __setHeading ile). */
    __heading(parent = this) {
      const label = new qx.ui.basic.Label("").set({ rich: true, marginTop: 6 });
      parent.add(label);
      return label;
    },

    /** @param role {String} rozetin rengi: ok | warn | info | muted @param icon {String?} başlığın önünde simge (ui.IconSet) */
    __setHeading(label, text, count, role, icon) {
      const S = ankamon.theme.SemanticColor;
      const color = S.status(role);
      label.setValue((icon ? `<span style="color:${color}">${ankamon.ui.IconSet.svg(icon, 17, "display:inline-block;vertical-align:-3px;margin-right:6px")}</span>` : "") +
        `<b>${qx.bom.String.escape(text)}</b><span style="display:inline-block;margin-left:8px;padding:0 8px;border-radius:9px;font-size:12px;` +
        `line-height:18px;font-weight:600;font-variant-numeric:tabular-nums;background:${S.tint(role, 0.16)};color:${color}">${count}</span>`);
    },

    /** «Onaylanmamış cihazlar» bölümü: onay sorulamayan cihazlar, nedeni ve yapılacak işle; böyle cihaz yoksa bölüm görünmez. */
    __createUnasked(bar) {
      const P = ankamon.ui.devices.SshTrustPanel;
      const H = P.HINTS;
      const open = data => qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, data);
      const box = this.__unasked = new qx.ui.container.Composite(new qx.ui.layout.VBox(6)).set({ visibility: "excluded" });
      this.__unaskedTitle = this.__heading(box);
      if (this.__page._can("settings.accounts")) {
        this.__unaskedAccess = bar.addTool({ icon: "key", label: "Cihaz erişimi", handler: () => open({ page: "settings", tab: "Cihaz erişimi" }),
          tip: "Yönetici hesaplarının tanımlandığı sekmeyi açar. Hesap tanımlanınca bilgisayarlar birkaç dakika içinde onayınıza sunulur." });
      }
      if (this.__page._can("network")) {
        this.__unaskedShow = bar.addTool({ icon: "externalLink", label: "Varlıklar'da göster", tip: "Seçili bilgisayarın Ağ ▸ Varlıklar'daki satırını açar",
          handler: () => {
            const [device] = this.__selectedUnasked();
            if (device && device.mac) {
              open({ page: "network", focusMac: device.mac });
            }
          } });
        this.__unaskedShow.setEnabled(false);
      }
      if (this.__unaskedAccess || this.__unaskedShow) {
        box.add(bar);
      } else {
        bar.destroy();
      }
      const note = row => {
        const device = this.__data && this.__data.devices.find(d => d.id === row[0]);
        return device ? ankamon.page.Devices.approvalNote(device) : null;
      };
      this.__unaskedTable = this.__grid([
        { id: "name", label: "Cihaz", width: 170, cellHint: H.name },
        { id: "ip", label: "IP adresi", width: 115, cellHint: H.ip },
        { id: "mac", label: "MAC adresi", width: 135, cellHint: H.mac },
        { id: "online", label: "Durum", width: 90, cellHint: (row, value) => H.online[value] || null, choices: true },
        { id: "reason", label: "Neden onaylanmadı", width: 250, cellHint: note, choices: true },
        { id: "todo", label: "Ne yapılmalı", width: 410, cellHint: note, choices: true }
      ], "settings.trust.unasked", 120, table =>
        ankamon.ui.anomaly.Notifications.colorStatus(table, "reason", { "^(?!Onay isteği)": "warn", "^Onay isteği": "info" }));
      box.add(this.__unaskedTable);
      this.add(box);
    },

    /** Ne onaylı ne onay bekleyen cihazlar. Kaldırılmış istemciler yazılmaz (bilerek çıkarıldılar). */
    __unaskedDevices(res) {
      const asked = new Set(res.requests.map(r => r.device_id));
      return res.devices.filter(d => d.auth === "none" && !["declined", "unenrolled"].includes(d.approval_state) && !asked.has(d.id));
    },

    __selectedUnasked() {
      const ids = new Set(this.__ids(this.__unaskedTable));
      return this.__data ? this.__data.devices.filter(d => ids.has(d.id)) : [];
    },

    __renderUnasked(res) {
      const P = ankamon.ui.devices.SshTrustPanel;
      const devices = this.__unaskedDevices(res);
      this.__unasked.setVisibility(devices.length ? "visible" : "excluded");
      if (!devices.length) {
        return;
      }
      this.__setHeading(this.__unaskedTitle, "Onaylanmamış cihazlar — Ankamon bunlara bağlanmıyor", devices.length, "warn", "warning");
      const table = this.__unaskedTable;
      const height = table.getHeaderCellHeight() + Math.min(devices.length, P.UNASKED_ROWS) * table.getRowHeight() + 20;   // 20: yatay kaydırma çubuğu
      table.set({ height, minHeight: height });
      table.getTableModel().setData(devices.map(d => {
        const [reason, todo] = P.REASONS[d.approval_state] || ["Onaylanmadı", ankamon.page.Devices.approvalNote(d)];
        return [d.id, false, d.name || "#" + d.id, d.ip || "", d.mac || "", d.online ? "Açık" : "Kapalı", reason, todo];
      }));
      if (this.__unaskedAccess) {
        this.__unaskedAccess.setVisibility(devices.some(d => P.ACCOUNT_STATES.includes(d.approval_state)) ? "visible" : "excluded");
      }
    },

    /** İstenen cihazları (show(ids), az önce onaylanan cihazlar) Onaylı Cihazlar tablosunda seçer ve ilkini görünür yapar. */
    __applyWanted() {
      const table = this.__devTable;
      const sm = table.getSelectionModel();
      const model = table.getTableModel();
      let first = -1;
      sm.setBatchMode(true);
      sm.resetSelection();
      for (let i = 0; i < model.getRowCount(); i++) {
        if (this.__want.has(model.getValue(0, i))) {
          sm.addSelectionInterval(i, i);
          first = first < 0 ? i : first;
        }
      }
      sm.setBatchMode(false);
      this.__want = null;
      if (first >= 0) {
        table.scrollCellVisible(2, first);
      }
    },

    __ids(table) {
      const ids = [];
      const model = table.getTableModel();
      table.getSelectionModel().iterateSelection(row => ids.push(model.getValue(0, row)));
      return ids;
    },

    /** Onaylı Cihazlar tablosunda seçili cihazların kayıtları. */
    __selected() {
      const ids = new Set(this.__ids(this.__devTable));
      return this.__data ? this.__data.devices.filter(d => ids.has(d.id)) : [];
    },

    __update() {
      if (!this.__devButtons) {
        return;
      }
      const req = this.__ids(this.__reqTable).length > 0;
      const devices = this.__selected();
      this.__approve.setEnabled(req);
      this.__reject.setEnabled(req);
      if (this.__unaskedShow) {
        const unasked = this.__selectedUnasked();
        this.__unaskedShow.setEnabled(unasked.length === 1 && !!unasked[0].mac);
      }
      this.__devButtons.forEach(([b, usable]) => b.setEnabled(devices.length > 0 && usable(devices)));
    },

    async __load() {
      let res;
      try {
        res = await ankamon.io.Api.get("/ssh-trust");
      } catch (e) {
        return;
      }
      const sig = JSON.stringify(res);
      if (this.isDisposed() || sig === this.__sig) {
        return;
      }
      this.__sig = sig;
      this.__data = res;
      this.__render();
    },

    /** Cihaza özel parola hücresinin metni. */
    __secretText(d) {
      return d.own_login ? `Var (${d.login_user || "ortak kullanıcı"})` : d.root_rotated_at ? "Ankamon verdi" : d.has_secret ? "Belirsiz" : "Yok";
    },

    __render() {
      const res = this.__data;
      if (!res || this.isDisposed()) {
        return;
      }
      const F = ankamon.util.Format;
      const esc = qx.bom.String.escape;
      // Seçim satır kimliğiyle korunur (page.Base checkSelection: veri yenilenince seçim kimlikle yeniden kurulur).
      const hasRequests = res.requests.length > 0;
      this.__setHeading(this.__reqTitle, "Onay bekleyen cihazlar", res.requests.length, hasRequests ? "warn" : "muted");
      this.__reqNone.setVisibility(hasRequests ? "excluded" : "visible");
      this.__reqBar.setVisibility(hasRequests ? "visible" : "excluded");
      this.__reqTable.setVisibility(hasRequests ? "visible" : "excluded");
      this.__reqTable.getTableModel().setData(res.requests.map(r => [r.id, false, r.asset_name || r.hostname || r.ip || "",
        r.hostname || "", r.ip || "", r.macs.join(", "), r.seen_at ? F.dateTime(r.seen_at * 1000) : "",
        r.source === "enroll" ? `Katılım komutu (${r.code})` : (r.key_ok ? "Ağ taraması (anahtar var)" : "Ağ taraması"),
        r.device_id ? `${r.device_name || "#" + r.device_id} (${r.device_ip || "IP yok"})` : "Yeni cihaz", r.fingerprint, r.os]));
      this.__renderUnasked(res);
      const decided = res.devices.filter(d => d.auth !== "none" || d.approval_state === "declined");
      this.__setHeading(this.__devTitle, decided.some(d => d.auth === "none") ? "Onaylı ve izni kapalı cihazlar" : "Onaylı Cihazlar", decided.length, "ok");
      const busy = this.__busy || new Map();
      this.__devTable.getTableModel().setData(decided.map(d => [d.id, false, d.name || "#" + d.id, d.ip || "",
        [d.mac, d.wifi_mac && d.wifi_mac !== d.mac ? `${d.wifi_mac} (Wi-Fi)` : ""].filter(Boolean).join(", "),
        d.online ? "Açık" : "Kapalı",
        ankamon.ui.devices.SshTrustPanel.AUTH[d.auth],
        d.auth === "none" ? "—" : d.pending_fingerprint ? "Değişti — onay bekliyor" : !d.fingerprint ? "Henüz görülmedi"
          : d.renew_due ? "Yenilenecek (ilk onay)" : d.twins > 0 ? `Kopya (${d.twins} cihazla aynı)` : "Sabit",
        d.pending_fingerprint ? `${d.pending_fingerprint} (yeni)` : d.fingerprint,
        this.__secretText(d),
        busy.has(d.id) ? ankamon.ui.JobSpinner.label(`${esc(busy.get(d.id))} sürüyor…`) : esc(d.key_error || "")]));
      if (this.__want) {
        this.__applyWanted();
      }
      this.__recoveryLabel.setValue(res.recovery_at ? `Kurtarma kopyası: ${F.dateTime(res.recovery_at * 1000)}`
        : `<span style="color:${ankamon.theme.SemanticColor.status("bad")}">Anahtarın kurtarma kopyası yok</span>`);
      this.__update();
    },

    /** Bir işlem yapıldı: tablo hemen ve FOLLOW_MS boyunca saniyede bir okunur (worker'ın sonraki adımları da görünsün). */
    __changed() {
      if (this.isDisposed()) {
        return;
      }
      this.__followUntil = Date.now() + ankamon.ui.devices.SshTrustPanel.FOLLOW_MS;
      this.__sig = null;
      this.__load();
    },

    async __decide(what) {
      const ids = this.__ids(this.__reqTable);
      const chosen = this.__data.requests.filter(r => ids.includes(r.id));
      const names = chosen.map(r =>
        `• ${qx.bom.String.escape(r.asset_name || r.hostname || r.ip || "")} (${qx.bom.String.escape(r.ip || "")}) ${r.fingerprint}`).join("<br>");
      // Anahtarla girilemeyen cihazda onay = cihaz yönetici hesabıyla bağlanma (kullanıcı isteği 2026-12-09: onay penceresi bunu söyler).
      const byPassword = chosen.filter(r => !r.key_ok);
      const noPassword = byPassword.filter(r => !r.admin_password_set);
      const warn = !byPassword.length ? "" : "<br><br>" + (noPassword.length
        ? `<b>${noPassword.length} cihazın cihaz yönetici parolası tanımlı değil:</b> onaylasanız da Ankamon bu cihazlara bağlanamaz. ` +
          "Önce Sistem ▸ Ayarlar ▸ Cihaz erişimi'nden parolayı tanımlayın."
        : "Ankamon'un anahtarı bu cihazlarda yok. Onaylarsanız Ankamon onlara Sistem ▸ Ayarlar ▸ Cihaz erişimi'ndeki cihaz " +
          "yönetici hesabıyla bağlanmayı dener (parola cihaza gönderilir). Cihazdaki parola farklıysa cihaz yönetilemez; " +
          "yönetmeyeceğiniz cihazı (modem, başkasına ait bilgisayar…) onaylamayın, reddedin.");
      if (what === "approve" && !await ankamon.ui.Dialog.confirm("Bu cihazlar Ankamon'a eklensin mi? Ad, IP ve MAC'i tanıdığınızdan " +
        "emin olun.<br><br>" + names + warn, "Onayla")) {
        return;
      }
      const approved = [];
      try {
        for (const id of ids) {
          const res = await ankamon.io.Api.post(`/ssh-trust/requests/${id}/${what}`, {});
          if (what === "approve" && res && res.id) {
            approved.push(res.id);
          }
        }
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
      ankamon.ui.network.JoinedClientNotices.refresh();   // sağ alttaki «onay bekliyor» kartı da kalksın
      if (approved.length) {
        this.__want = new Set(approved); // onaylanan cihazlar Onaylı Cihazlar tablosunda seçili görünür
      }
      this.__changed();
    },

    async __op(op, question) {
      const ids = this.__ids(this.__devTable);
      if (!await ankamon.ui.Dialog.confirm(`${question} (${ids.length} cihaz)`, "Evet")) {
        return;
      }
      try {
        const res = await ankamon.io.Api.post("/ssh-trust/devices", { op, ids });
        if (res && res.count === 0) {
          ankamon.ui.Dialog.alert(op === "accept_identity"
            ? "Seçili cihazlarda onay bekleyen yeni cihaz yönetim kimliği yok; değişiklik yapılmadı."
            : "Seçili cihazlarda değişecek bir şey yok.");
        }
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
      this.__changed();
    },

    /** @param ids {Array?} verilmezse Onaylı Cihazlar tablosunda seçili olanlar @param opts {Map?} Jobs.show seçenekleri */
    __job(type, caption, question, ids, opts) {
      ids = ids || this.__ids(this.__devTable);
      const run = () => {
        this.__busy = this.__busy || new Map();
        ids.forEach(id => this.__busy.set(id, caption));
        this.__render();
        const finish = () => {
          if (!this.isDisposed()) {
            ids.forEach(id => this.__busy.get(id) === caption && this.__busy.delete(id));
            this.__changed();
          }
        };
        ankamon.ui.Jobs.show(ankamon.io.Api.post("/jobs", { type, device_ids: ids }).then(r => r.id, e => {
          finish();
          throw e;
        }), caption, Object.assign({}, opts || {}, { onDone: finish }));
      };
      if (!question) {
        run();
        return;
      }
      ankamon.ui.Dialog.confirm(`${question} (${ids.length} cihaz)`, "Devam et").then(ok => ok && run());
    },

    /**
     * «Cihaza özel parola» penceresi (kullanıcı isteği 2026-12-22): seçili cihazlara ayrı kullanıcı adı/parola verilir
     * (SshTrustApi::saveLogin; açık cihazda hemen denenir — iş ssh_login_test), Ankamon'un verdiği rastgele parola gösterilir
     * ya da özel parola silinir. Açıklama ortaokul düzeyinde sade.
     */
    __secretDialog() {
      const devices = this.__selected();
      if (!devices.length) {
        return;
      }
      const esc = qx.bom.String.escape;
      const one = devices.length === 1 ? devices[0] : null;
      const win = ankamon.ui.Dialog.window(`Cihaza özel parola — ${one ? one.name : devices.length + " cihaz"}`, 520);
      win.add(new qx.ui.basic.Label(
        "Ankamon bir bilgisayara girmek için normalde <b>Ayarlar ▸ Cihaz erişimi</b>'ndeki ortak yönetici hesaplarını sırayla dener." +
        "<br><br>Bu bilgisayara <b>özel bir parola</b> verirseniz Ankamon o ortak listeyi artık kullanmaz: <b>yalnız burada yazdığınız " +
        "kullanıcı adı ve parolayla</b> girmeyi dener. Parola yanlışsa başka parola denemez." +
        "<br><br>Kaydettiğinizde bilgisayar açıksa parola hemen denenir ve doğru mu, yanlış mı size söylenir. " +
        "<b>Parolayı sil</b> derseniz özel parola kaldırılır ve Ankamon yeniden ortak listeyi kullanır.")
        .set({ rich: true, wrap: true }));
      const status = devices.map(d => {
        const text = this.__secretText(d);
        return `• ${esc(d.name)}: <b>${esc(text)}</b>${d.online ? "" : " <span style=\"opacity:.7\">(kapalı)</span>"}`;
      }).join("<br>");
      win.add(new qx.ui.basic.Label(status).set({ rich: true, wrap: true, selectable: true }));
      const windows = devices.every(d => d.windows);
      const form = new ankamon.ui.Form();
      form.text("user", "Kullanıcı adı", (one && one.login_user) || (windows ? "Administrator" : "root"),
        "bilgisayardaki yönetici hesabının adı");
      form.password("password", "Parola", "o hesabın parolası");
      form.getField("user").getContentElement().setAttribute("autocomplete", "off");
      win.add(form);

      const save = new qx.ui.form.Button("Kaydet").set({ enabled: false,
        toolTip: ankamon.ui.ToolTipPolicy.wrapped("Parola bu bilgisayarlar için saklanır (şifreli). Açık olanlarda hemen denenir.") });
      form.getField("password").addListener("input", e => save.setEnabled(!!e.getData()));
      save.addListener("execute", async () => {
        const v = form.values();
        try {
          for (const d of devices) {
            await ankamon.io.Api.post("/ssh-trust/login", { device_id: d.id, user: v.user, password: form.getField("password").getValue() || "" });
          }
        } catch (e) {
          ankamon.ui.Dialog.error(e);
          return;
        }
        win.close();
        this.__changed();
        const online = devices.filter(d => d.online).map(d => d.id);
        if (online.length) {
          this.__job("ssh_login_test", "Cihaza özel parolayı dene", null, online);
        } else {
          ankamon.ui.Toast.saved("Parola kaydedildi. Bilgisayar şu an kapalı olduğundan denenemedi; açılınca Ankamon yalnız bu parolayı kullanır.");
        }
      });
      const clearable = devices.filter(d => d.own_login || d.has_secret);
      const clear = new qx.ui.form.Button("Parolayı sil").set({ enabled: clearable.length > 0,
        toolTip: ankamon.ui.ToolTipPolicy.wrapped("Özel parola kaldırılır; Ankamon bu bilgisayarlarda yeniden ortak hesap listesini kullanır. " +
          "Yalnız parolayla bağlanılan bilgisayarın izni kapanır: «Parolaya izin ver» ile yeniden izin verilir.") });
      clear.addListener("execute", async () => {
        const generated = clearable.some(d => d.has_secret && !d.own_login);
        if (!await ankamon.ui.Dialog.confirm(`${clearable.length} cihazın özel parolası silinsin mi?` + (generated
          ? `<br><br>Ankamon'un verdiği rastgele parola da unutulur; gerekiyorsa önce ${this.__access.admin
          ? "<b>Parolayı göster</b> ile not alın" : "yöneticiden parolayı not almasını isteyin"}.` : ""), "Sil")) {
          return;
        }
        try {
          for (const d of clearable) {
            await ankamon.io.Api.post("/ssh-trust/login", { device_id: d.id, clear: true });
          }
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        }
        win.close();
        this.__changed();
      });
      // Ankamon'un verdiği rastgele parola: eski «Cihaz yönetici parolasını göster» düğmesi bu pencereye taşındı.
      const reveal = new qx.ui.form.Button("Parolayı göster").set({ enabled: !!(one && one.has_secret),
        toolTip: ankamon.ui.ToolTipPolicy.wrapped("Ankamon'un bu bilgisayara verdiği rastgele parola gösterilir (tek bilgisayar seçiliyken; " +
          "gösterim denetim kaydına yazılır).") });
      reveal.addListener("execute", () => this.__showPassword(one.id));
      const rotatable = devices.filter(d => d.auth === "key" && !d.windows).map(d => d.id);
      const rotate = new qx.ui.form.Button("Rastgele parola ver").set({ enabled: rotatable.length > 0,
        toolTip: ankamon.ui.ToolTipPolicy.wrapped("Ankamon, anahtarla yönettiği Linux bilgisayarların yönetici hesabına yalnız o " +
          "bilgisayara ait rastgele bir parola verir ve şifreli saklar.") });
      rotate.addListener("execute", () => {
        win.close();
        this.__job("ssh_root_rotate", "Rastgele parola ver",
          "Seçili cihazlarda cihaz yönetici parolası değişecek; eski ortak parola bu cihazlarda geçmez olur. Devam edilsin mi?", rotatable);
      });
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8));
      (this.__access.admin ? [reveal, rotate] : [rotate]).forEach(b => row.add(b)); // parolayı yalnız yönetici görür
      row.add(new qx.ui.core.Spacer(), { flex: 1 });
      [save, clear, close].forEach(b => row.add(b));
      win.add(row);
      win.open();
      form.getField("password").focus();
    },

    async __showPassword(id) {
      try {
        const res = await ankamon.io.Api.post(`/ssh-trust/devices/${id}/reveal`, {});
        ankamon.ui.Dialog.alert(`<code style="font-size:16px;user-select:text">${qx.bom.String.escape(res.password)}</code>`, "Cihaz yönetici parolası");
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    /** Parola ekranda görünmesin diye ayrı, küçük bir pencere (Dialog.prompt düz metin kutusudur). */
    __recovery() {
      const win = ankamon.ui.Dialog.window("Geri yükle", 420);
      win.add(new qx.ui.basic.Label("Kopya alındığında geçerli olan kurtarma parolası").set({ rich: true, wrap: true }));
      const first = new qx.ui.form.PasswordField();
      win.add(first);
      const ok = new qx.ui.form.Button("Geri yükle");
      ok.addListener("execute", () => {
        win.close();
        ankamon.ui.Jobs.show(ankamon.io.Api.post("/jobs", { type: "ssh_key_restore", passphrase: first.getValue() || "" }).then(r => r.id), "Geri yükle",
          { onDone: () => this.__changed() });
      });
      const cancel = new qx.ui.form.Button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [ok, cancel]);
      win.open();
      first.focus();
    }
  }
});
