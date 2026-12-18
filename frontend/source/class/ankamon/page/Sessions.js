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
 * Oturumlar: cihazlarda greeter (lightdm) ile oturum açan gerçek kullanıcıların açma/kapama
 * kayıtları — worker/ankamon/tasks/device_sessions.py'nin logs'tan çıkardığı veri (bkz.
 * db/migrations/007_device_sessions.sql) — ve Ankamon üzerinden cihazlara açılan web terminal
 * oturumları (kullanıcı adı orada Ankamon kullanıcısıdır — bkz. db/migrations/011_webshell_sessions.sql).
 * Ankamon'un kendi arayüz kullanıcılarıyla (page.Users, sol menüdeki "Kullanıcılar") KARIŞTIRILMASIN
 * diye ağaçta "Oturumlar" adıyla ayrı bir yaprak — bkz. ui.Shell.PAGES.
 *
 * İlk iki sekme kısa aralıkla tazelenir (yalnız açık olanı):
 *  - "Zaman çizelgesi" (ui.sessions.Users, ilk sekme): kullanıcı/cihaz bazında zaman çizelgesi ve özet; son kayıtları
 *    toptan alır. Grid'de sağ tık → "Oturum geçmişi" buraya, o kullanıcı seçili olarak geçer (showUserHistory).
 *  - "Oturumlar" (ui.sessions.List): tüm kayıtların sunucuda sayfalanan, süzülebilir grid'i.
 * Ötekiler verisini kendisi çeker: "Hareketler" (ui.sessions.Movements), "Sohbet geçmişi" (ui.sessions.Chats) ve "Kullanımlar"
 * (ui.sessions.UsageRankings): kullanıcı / bilgisayar bazında kullanım ve teneffüs sıralamaları tek ekranda — eski ayrı "Ligler"
 * sayfası (kullanıcı isteği 2026-12-17).
 *
 * Oturum kapanışı her zaman güvenilir biçimde loglanmaz (elektrik kesintisi, fiziksel güç
 * düğmesiyle zorla kapatma, çok hızlı "Kapat"); bkz. util.Format.SESSION_END_REASON ve worker
 * tarafındaki ayrıntılı gerekçe.
 */
qx.Class.define("ankamon.page.Sessions", {
  extend: ankamon.page.Base,

  construct(user) {
    // Başlık yok (kullanıcı isteği): ilk sekmenin adı zaten "Oturumlar"; Yenile de sekmenin içinde.
    super(user, null);
    this._actions.exclude();

    this.__tabs = new qx.ui.tabview.TabView();
    this.__list = new ankamon.ui.sessions.List(this);
    this.__users = new ankamon.ui.sessions.Users(this);
    // Zaman çizelgesi ilk sekme (kullanıcı isteği 2026-11-23): Oturumlar düğümü — hatırlanan son sekme yoksa — onunla açılır;
    // sol menüdeki sekme sırası da aynı (ui.Shell PAGES "sessions" tabs).
    this.__tabs.add(this.__users);
    this.__tabs.add(this.__list);
    this.__movements = new ankamon.ui.sessions.Movements(this);
    this.__tabs.add(this.__movements);
    this.__chats = new ankamon.ui.sessions.Chats(this);
    this.__tabs.add(this.__chats);
    this.__usage = new ankamon.ui.sessions.UsageRankings(this);
    this.__tabs.add(this.__usage);
    this._rememberTab(this.__tabs, "sessions"); // son seçili sekme (bkz. Base._rememberTab)
    // Yalnız açık sekmenin verisi yüklenir (Hareketler, Sohbet geçmişi ve Kullanımlar kendileri, görününce).
    this.__tabs.addListener("changeSelection", () => this.__tabs.getSelection()[0] === this.__users && this.refresh());
    this.add(this.__tabs, { flex: 1 });

    // Oturum açma/kapama worker'da "anında" (hızlı döngü) işlendiğinden, sayfa da kısa aralıkla
    // kendiliğinden tazelenir — bkz. page.Devices'taki aynı desen.
    this.__timer = new qx.event.Timer(ankamon.page.Sessions.REFRESH_MS);
    this.__timer.addListener("interval", this.refresh, this);
    this.__timer.start();
  },

  statics: {
    REFRESH_MS: 10000
  },

  destruct() {
    if (this.__timer) {
      this.__timer.stop();
      this.__timer.dispose();
    }
  },

  members: {
    __timer: null,
    __tabs: null,
    __list: null,
    __users: null,
    __movements: null,
    __usage: null,

    /** Sol menüde grubun altından açıldıysa o grubun cihaz kayıtları (Set); null: bütün cihazlar. */
    __groupDevices: null,
    __sessions: null,

    /**
     * Oturumlar her varlık grubunun altında (kullanıcı isteği 2026-11-23 — kök menüden kalktı): liste ve zaman çizelgesi o
     * grubun cihazlarına süzülür. @param id {Integer} grup (0: hepsi) @param devices {Array} grubun cihaz kaydı kimlikleri
     */
    setGroup(id, devices) {
      // Her grubun kendi süzgeçleri (kullanıcı isteği 2026-12-09): sekmeler her grupta aynı widget, değerler grup başına ayrılır.
      [this.__list, this.__movements, this.__chats].forEach(tab => tab.scopeFilters(id));
      this.__groupDevices = id ? new Set(devices || []) : null;
      // Hareketler, Sohbet geçmişi ve Kullanımlar da aynı grubun cihazlarıyla.
      this.__list.setGroupDevices(this.__groupDevices);
      this.__movements.setGroupDevices(this.__groupDevices);
      this.__chats.setGroupDevices(this.__groupDevices);
      this.__usage.setGroupDevices(this.__groupDevices);
      if (this.__sessions) {
        this.__applySessions();
      }
    },

    __chats: null,

    async _refresh() {
      const tab = this.__tabs.getSelection()[0];
      if (tab === this.__list) {
        await this.__list.reload();
      } else if (tab === this.__users) {
        const data = await ankamon.io.Api.get("/device-sessions");
        this.__sessions = data.sessions;
        this.__applySessions();
      }
    },

    __applySessions() {
      const g = this.__groupDevices;
      this.__users.setData(g ? this.__sessions.filter(s => g.has(s.device_id)) : this.__sessions);
    },

    /**
     * Shell.OPEN_PAGE {page: "sessions", device: {id, name}} — Cihazlar/Ekranlar sağ menüsü "Oturum geçmişi":
     * Kullanıcılar sekmesi (zaman çizelgesi) o cihaza süzülmüş açılır (kullanıcı isteği).
     */
    openWith(data) {
      if (data && data.movements) {
        this.showMovements(data.movements);
      } else if (data && data.device) {
        this.__tabs.setSelection([this.__users]);
        this.__users.showDevice(data.device);
      } else if (data && data.tab) {
        this.selectTab(data.tab); // sol menü / bağlantı: {tab} o sekme (bkz. ui.Shell.__openPage)
        if (data.usageView) {
          this.__usage.showView(data.usageView); // eski Ligler bağlantısı: o sıralama (ui.sessions.UsageRankings.LEGACY_LEAGUE_TABS)
        }
      }
    },

    /** "Oturum hareketleri": Hareketler sekmesine süzülmüş geçer. @param filter {Map} bkz. ui.sessions.Movements.applyFilter */
    showMovements(filter) {
      this.__tabs.setSelection([this.__movements]);
      this.__movements.applyFilter(filter);
    },

    /** Kullanıcılar sekmesine geçip o kullanıcının oturum geçmişini gösterir (grid sağ menüsü). */
    showUserHistory(username, kind) {
      this.__tabs.setSelection([this.__users]);
      this.__users.showUser(username, kind);
    }
  }
});
