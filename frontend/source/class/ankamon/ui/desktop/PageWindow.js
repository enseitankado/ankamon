/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Masaüstü modunda bir sayfayı taşıyan pencere. Ayrıntı pencereleriyle aynı katmandadır (kök): küçültme, döşeme ve odak kuralları
 * ortaktır. Ayrıldığı yerler: Esc kapatmaz (kapanınca kaybolan iş yoktur, yanlışlıkla kapanması can sıkar), kapatılınca yok edilmez
 * (yeniden açılınca son hâliyle gelir; ui.desktop.Desktop eskileri zamanla atar) ve «kaydedilmemiş değişiklik» sorusu çıkmaz.
 *
 * Görünüm, sekme ve süzgeç PENCEREYE aittir: sayfaya kullanıcının kendisi değil, ondan türeyen bir katman verilir. Katmanda olmayan
 * tercih hesaptakinden okunur; pencerede değişen (page.Base.savePref) o pencerede kalır, hesaba da yeni pencerelerin başlangıcı olarak yazılır.
 *
 * Varlık grubunun ekranı tek penceredir: Cihazlar, Oturumlar ve Sensörler alttaki sekmelerle (ui.GroupScreenTabs) aynı pencerede değişir
 * (kullanıcı isteği 2027-01-02); pencerenin sayfası o an açık sekmeninkidir (setPage).
 */
qx.Class.define("ankamon.ui.desktop.PageWindow", {
  extend: qx.ui.window.Window,

  events: {
    /** Alttaki grup sekmesine basıldı: anahtarı (ui.Shell.groupScreens). */
    groupScreen: "qx.event.type.Data"
  },

  /**
   * @param page {Map} ui.Shell.PAGES tanımı
   * @param user {Map} oturum sahibi
   * @param prefs {Map?} pencerenin saklanmış tercihleri (oturum geri yüklenirken)
   */
  construct(page, user, prefs) {
    super(page.label);
    this.setLayout(new qx.ui.layout.Grow());
    this.set({
      autoDestroy: false, showStatusbar: false, contentPadding: 0, allowMaximize: true, showMaximize: true, minWidth: 360, minHeight: 240
    });
    this.setUserData("ankamon.page", page.id);
    this.setUserData("ankamon.windowKind", "Sayfa");
    this.setUserData("escDirty", () => false);
    this.setUserData("ankamon.restore", null);
    this.__page = page;
    const shared = user.ui_prefs || (user.ui_prefs = {});
    this.__shared = shared;
    this.__prefs = Object.create(shared);
    Object.keys(prefs || {}).forEach(key => {
      this.__prefs[key] = prefs[key] === null ? undefined : prefs[key]; // null: saklanırken o tercih hiç yoktu (varsayılan)
    });
    ankamon.ui.desktop.PageWindow.__live.push(this);
    const layer = Object.create(user);
    layer.ui_prefs = this.__prefs;
    layer.accountUser = user;
    const stack = this.__stack = new qx.ui.container.Stack().set({ padding: [4, 10, 10, 10] });
    const body = this.__body = new qx.ui.container.Composite(new qx.ui.layout.VBox(0));
    body.add(stack, { flex: 1 });
    this.__groupTabs = new ankamon.ui.GroupScreenTabs();
    this.__groupTabs.addListener("pick", e => this.fireDataEvent("groupScreen", e.getData()));
    body.add(this.__groupTabs);
    this.add(body);
    this.__place = ankamon.ui.Shell.createPlace(stack, layer);
    this.__place.window = this;
    this.getContentElement().addClass("ank-win-page");
    if (ankamon.theme.Registry.isTaze()) {
      ankamon.ui.TazeNav.dressStage(stack); // kart temasının içerik zemini (çerçevesi pencereninki: bkz. ui.desktop.Look)
    }
  },

  statics: {
    /** Sayfanın görünümü (Liste, Ekranlar, eklenti görünümü): adlı düzenlerde de saklanır. */
    VIEW_KEYS: { devices: ["devices.listView", "devices.planView", "devices.listMode"],
      network: ["network.listView", "network.planView", "network.listMode"] },
    __live: [],

    /**
     * Bir pencerede değişen tercih hesaba da yazılır; o tercihe hiç dokunmamış öteki pencereler o ana kadarki değerini kendine alır.
     * Yoksa bir pencerede yazılan süzgeç ya da seçilen görünüm, yenilenince ötekine geçerdi.
     */
    keepOthers(layer, name) {
      this.__live.forEach(win => {
        if (win.__key !== null && win.__prefs !== layer.ui_prefs && !Object.prototype.hasOwnProperty.call(win.__prefs, name)) {
          win.__prefs[name] = win.__shared[name];
        }
      });
    }
  },

  members: {
    __page: null,
    __prefs: null,
    __shared: null,
    __stack: null,
    __body: null,
    __groupTabs: null,
    __place: null,
    /** Pencerenin kimliği «sayfa/grup»; henüz bir sayfaya verilmemiş (önceden kurulmuş) pencerede null. */
    __key: null,
    __nav: null,
    __notice: null,

    getPage() {
      return this.__page;
    },

    /** Grup penceresinde öteki alt sekmeye geçildi: pencere artık o sayfayı gösterir (öteki sayfa yerinde durur). */
    setPage(page) {
      this.__page = page;
      this.setUserData("ankamon.page", page.id);
    },

    /** Alttaki grup sekmeleri (bkz. ui.GroupScreenTabs.present). */
    presentGroupTabs(tabs, selected) {
      this.__groupTabs.present(tabs, selected);
    },

    getPlace() {
      return this.__place;
    },

    getKey() {
      return this.__key;
    },

    /** @return {Map} {page, tab?, group?} — ui.Shell.openPage'in aldığı biçimde */
    getNav() {
      return this.__nav;
    },

    setNav(nav) {
      this.__nav = nav;
    },

    /** Pencerenin sayfası (kurulmadıysa null). */
    getWidget() {
      return this.__place.pages[this.__page.id] || null;
    },

    assign(key, group, copy) {
      this.__key = key;
      this.setUserData("ankamon.group", group || 0);
      this.setUserData("ankamon.copy", copy || 1);
      if (!this.__nav || (this.__nav.group || 0) !== (group || 0)) {
        this.__nav = Object.assign({ page: this.__page.id }, group ? { group } : {});
      }
    },

    getGroup() {
      return this.getUserData("ankamon.group") || 0;
    },

    getCopy() {
      return this.getUserData("ankamon.copy") || 1;
    },

    /** Yalnız bu pencerede değişmiş tercihler (sekme, görünüm, süzgeç, sıralama…): düzenle saklanır. */
    ownPrefs() {
      const out = {};
      Object.keys(this.__prefs).forEach(key => {
        const value = this.__prefs[key] === undefined ? null : this.__prefs[key];
        if (JSON.stringify(value).length < 3000) {
          out[key] = value;
        }
      });
      return out;
    },

    /** Pencerenin o an geçerli görünümü (elle seçilmemiş olsa da). */
    viewPrefs() {
      const out = {};
      const V = ankamon.ui.desktop.PageWindow.VIEW_KEYS;
      (V[this.__page.id] || (this.getGroup() ? V.devices : [])).forEach(key => { // Oturumlar açıkken de grubun Liste/Ekranlar seçimi
        out[key] = this.__prefs[key] === undefined ? null : this.__prefs[key];
      });
      return out;
    },

    /** Pencerede geçerli olan süzgeçler (ui_prefs["<anahtar>.filters"]); süzülmemişse boş. */
    filterPrefs() {
      const own = key => Object.prototype.hasOwnProperty.call(this.__prefs, key);
      const out = {};
      for (const key in this.__prefs) { // hesaptan devralınanlar da
        if (key.endsWith(".filters") && this.__prefs[key] && (own(key) || key.startsWith(`${this.__page.id}.`))) {
          out[key] = this.__prefs[key];
        }
      }
      return out;
    },

    /** Grup silindi ya da yetki kalktı: sayfanın yerini açıklama alır. */
    showGone(text) {
      if (this.__notice) {
        return;
      }
      const box = this.__notice = new qx.ui.container.Composite(new qx.ui.layout.VBox(14, "middle").set({ alignX: "center" })).set({
        padding: 24, backgroundColor: "surface"
      });
      box.add(new qx.ui.basic.Label(text).set({ rich: true, wrap: true, textAlign: "center", maxWidth: 420, alignX: "center" }));
      const close = new qx.ui.form.Button("Pencereyi kapat").set({ allowGrowX: false, alignX: "center" });
      close.addListener("execute", () => this.close());
      box.add(close);
      this.remove(this.__body);
      this.add(box);
    },

    isGone() {
      return !!this.__notice;
    }
  },

  destruct() {
    const P = ankamon.ui.desktop.PageWindow;
    P.__live = P.__live.filter(win => win !== this);
    this.__place.switch.dispose();
    if (this.__stack && !this.__stack.isDisposed()) {
      this.__stack.dispose();
    }
    if (this.__body && !this.__body.isDisposed()) {
      this.__body.dispose();
    }
  }
});
