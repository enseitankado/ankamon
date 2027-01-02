/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Masaüstü modunun merkezi (kullanıcı isteği 2026-12-29): sayfaları pencerelere dağıtır, masaüstünü (Surface), görev çubuğunu (TaskBar) ve
 * Başlat'ı (StartMenu) aynı veriyle besler. Sayfa açma, yetki ve adlar ui.Shell'indir: Standart modda ne açılıyorsa burada da aynı yoldan
 * açılır; Shell yalnız «hangi pencerede» sorusunu buraya sorar (aim → placeOf → reveal).
 *
 * Bir sayfanın bir grubu = bir pencere; aynısı istenince o pencere öne gelir. İkincisi ancak «Yeni pencerede aç» ile. Kapatılan sayfa
 * penceresi atılmaz, saklanır (yeniden açılınca son hâliyle gelir); saklananların eskileri zamanla atılır.
 */
qx.Class.define("ankamon.ui.desktop.Desktop", {
  extend: qx.core.Object,

  /**
   * @param shell {ankamon.ui.Shell}
   * @param user {Map} oturum sahibi
   * @param statusBar {ankamon.ui.StatusBar} masaüstü kipinde kurulmuş
   */
  construct(shell, user, statusBar) {
    super();
    this.__shell = shell;
    this.__user = user;
    this.__wins = [];
    this.__aims = {};
    this.__mru = [];
    ankamon.ui.desktop.Look.install();
    const height = ankamon.ui.desktop.Mode.barHeight();
    const root = this.__root = qx.core.Init.getApplication().getRoot();
    root.setPaddingBottom(height);
    this.__surface = new ankamon.ui.desktop.Surface(this);
    this.applyWall();
    this.__taskBar = new ankamon.ui.desktop.TaskBar(this, statusBar).set({ zIndex: 450000 });
    root.add(this.__taskBar, { left: 0, right: 0, bottom: -height });
    ankamon.ui.winfleet.WinFleetTracker.setBottomWidget(this.__taskBar);
    this.__startMenu = new ankamon.ui.desktop.StartMenu(this, user);
    root.add(this.__startMenu);
    // Elle çizilen katmanlar (not, pencere geçiş listesi) kendi bileşeninde: qx, tanımadığı öğeyi kökten siler.
    this.__layer = new qx.ui.core.Widget().set({ zIndex: 470000, width: 0, height: 0, minWidth: 0, minHeight: 0 });
    root.add(this.__layer, { left: 0, top: 0 });
    this.__startMenu.addListener("toggled", () => this.__taskBar.schedule());

    this.__activeId = root.addListener("changeActiveWindow", e => this.__onActive(e.getData()));
    this.__onMenu = msg => this.__extendMenu(msg.getData());
    qx.event.message.Bus.subscribe(ankamon.ui.desktop.WindowMenu.EXTEND, this.__onMenu);
    this.__onCover = () => {
      this.__loadUncovered();
      this.__pauseScreens();
    };
    qx.event.message.Bus.subscribe(ankamon.ui.desktop.Cover.CHANGED, this.__onCover);
    this.__onOptions = msg => {
      msg.getData().wall && this.applyWall();
      msg.getData().icons && this.__surface.reset();
    };
    qx.event.message.Bus.subscribe(ankamon.ui.desktop.Options.CHANGED, this.__onOptions);
    this.__session = new ankamon.ui.desktop.Session(this, user);
    ankamon.ui.desktop.Keys.start(this);
    this.__healthTimer = new qx.event.Timer(ankamon.ui.desktop.Desktop.HEALTH_MS);
    this.__healthTimer.addListener("interval", () => this.__loadHealth());
    this.__healthTimer.start();
    qx.event.Timer.once(() => this.__loadHealth(), this, 3000);
  },

  destruct() {
    ankamon.ui.desktop.Keys.stop();
    clearTimeout(this.__focusTimer);
    this.__healthTimer.stop();
    this.__healthTimer.dispose();
    qx.event.message.Bus.unsubscribe(ankamon.ui.desktop.WindowMenu.EXTEND, this.__onMenu);
    qx.event.message.Bus.unsubscribe(ankamon.ui.desktop.Cover.CHANGED, this.__onCover);
    qx.event.message.Bus.unsubscribe(ankamon.ui.desktop.Options.CHANGED, this.__onOptions);
    this.__root.removeListenerById(this.__activeId);
    this.__session.dispose();
    this.__layer.destroy();
    this.__wins.forEach(win => !win.isDisposed() && win.destroy());
    this.__startMenu.destroy();
    this.__taskBar.destroy();
    ankamon.ui.desktop.WindowMenu.begin();
    this.__root.setPaddingBottom(0);
    ankamon.ui.desktop.Look.remove();
    ankamon.ui.desktop.Cover.reset();
  },

  statics: {
    /** Aynı anda açık sayfa penceresi; aşılınca en uzun süredir bakılmayan kapanır (içeriği durur, veri kaybı olmaz). */
    MAX_PAGES: 12,
    /** Kapatılmış, saklanan sayfa penceresi. */
    MAX_KEPT: 8,
    HEALTH_MS: 60000,
    PAUSE_MS: 10000,
    /** İkinci penceresi açılabilen sayfalar. */
    DUPLICABLE: ["network", "devices", "sessions", "diagnose", "logs"],
    PINS_KEY: "desktop.pins",
    NOTE_KEY: "desktop.noteSeen",
    LAYOUTS_KEY: "desktop.layouts",
    MAX_LAYOUTS: 8,

    keyOf(page, tab, group) {
      return page + (tab ? `:${tab}` : "") + (group ? `/${group}` : "");
    }
  },

  members: {
    __shell: null,
    __user: null,
    __root: null,
    __surface: null,
    __taskBar: null,
    __startMenu: null,
    __session: null,
    __healthTimer: null,
    __health: null,
    __activeId: null,
    __onMenu: null,
    __onCover: null,
    __onOptions: null,
    __note: null,
    __layoutToast: null,
    __layer: null,
    /** Bütün sayfa pencereleri (açık, kapatılmış, önceden kurulmuş). */
    __wins: null,
    /** Sayfa kimliği → o sayfanın son hedeflenen penceresi. */
    __aims: null,
    /** Açık pencereler, en son kullanılan önde. */
    __mru: null,
    __model: null,
    /** Bir sonraki aim'in hedefi: {fresh: Boolean} ya da {win}. */
    __want: null,
    __silent: false,
    __hiddenBy: null,

    /** Pencerelerin üstünde, sabit konumlu DOM öğesi gösterir. */
    addLayer(el) {
      this.__layer.getContentElement().getDomElement().appendChild(el);
    },

    getSurface() {
      return this.__surface;
    },

    getSession() {
      return this.__session;
    },

    getUser() {
      return this.__user;
    },

    can(feature) {
      return this.__user.is_admin || (this.__user.features || []).includes(feature);
    },

    pref(key) {
      return (this.__user.ui_prefs || {})[key];
    },

    setPref(key, value) {
      ankamon.page.Base.savePref(this.__user, key, value);
    },

    applyWall() {
      const L = ankamon.ui.desktop.Look;
      this.__surface.setWall(L.wall(this.pref(L.WALL_KEY), L.colors()));
    },

    // ---- gezinme modeli ----

    /** Menü ağacı, masaüstünün anladığı biçimde. */
    tree() {
      if (this.__model) {
        return this.__model.roots;
      }
      const N = ankamon.ui.TazeNav;
      const all = [];
      const keys = new Set();
      const build = (item, parent) => {
        const page = item.getUserData("page");
        if (!page) {
          return null;
        }
        const group = item.getUserData("assetGroup") || 0;
        const info = group ? this.__shell.navGroup(group) : null;
        const tab = item.getUserData("tab") || null;
        const isGroup = !!(info && !tab && item.getUserData("groupSig"));
        let key = ankamon.ui.desktop.Desktop.keyOf(page.id, tab, group);
        while (keys.has(key)) {
          key += "~"; // sekme grubunun düğümü ilk sekmesiyle aynı yeri açar
        }
        keys.add(key);
        const own = !tab && !isGroup;
        const text = isGroup ? info.name : ankamon.ui.ShellNavPath.text(item);
        const online = info && typeof info.online === "number" ? info.online : null;
        const entry = {
          key, page: page.id, tab, group, text, item, parent,
          path: parent && !(parent.page === "devices" && !parent.group) ? `${parent.path} ▸ ${text}` : text,
          svg: isGroup ? "smartBoard" : own ? N.ICONS[page.id] || "extension" : N.TAB_ICONS[`${page.id}:${tab}`] || N.TAB_ICON_DEFAULT,
          hidden: !!item.getUserData("pathOnly"),
          managed: isGroup && (info.devices || []).length > 0,
          count: isGroup ? (online === null ? String(info.members.length) : `${online}/${info.members.length}`) : "",
          tip: isGroup && online !== null ? `${info.members.length} cihazın ${online} tanesi çevrim içi` : "",
          children: []
        };
        if (isGroup && !(info.smart || 0)) {
          entry.svg = "folder";
        }
        entry.icon = own ? this.__isDeskPage(page, group) : isGroup && !(parent && parent.group);
        all.push(entry);
        if (item instanceof qx.ui.tree.TreeFolder) {
          entry.children = item.getChildren().map(kid => build(kid, entry)).filter(Boolean);
        }
        return entry;
      };
      const roots = this.__shell.navTree().getRoot().getChildren().map(item => build(item, null)).filter(Boolean);
      this.__model = { roots, all };
      return roots;
    },

    /** Masaüstünde simgesi hazır gelen sayfa: çekirdekten birkaçı ve eklentilerin kökte duran sayfaları. */
    __isDeskPage(page, group) {
      return !group && (ankamon.ui.desktop.Surface.CORE.includes(page.id) ||
        (!page.parent && ankamon.ext.Extensions.pages().some(p => p && p.id === page.id)));
    },

    /** Bütün girişler düz dizi olarak. */
    entries() {
      this.tree();
      return this.__model.all;
    },

    entry(key) {
      return this.entries().find(e => e.key === key) || null;
    },

    /** Simgenin rozeti. @return {Map|null} {text, tip, level?} */
    badge(entry) {
      if (entry.count && entry.tip) {
        return { text: entry.count, tip: entry.tip };
      }
      const h = this.__health;
      return entry.key === "anomalies" && h && h.total ? { text: String(h.total), tip: h.tip, level: h.bad ? "bad" : "warn" } : null;
    },

    health() {
      return this.__health;
    },

    /** Acil ve dikkat isteyen sağlık bulguları (Genel bakış'taki listeyle aynı kaynak). */
    async __loadHealth() {
      if (document.hidden || !this.__shell.navPage("anomalies") || this.isDisposed()) {
        return;
      }
      let data;
      try {
        data = await ankamon.io.Api.get("/device-health");
      } catch (e) {
        return; // yetki yok ya da bağlantı koptu: gösterge kalkmaz, eskisi durur
      }
      if (this.isDisposed()) {
        return;
      }
      const count = level => (data.findings || []).filter(f => f.level === level).length;
      const bad = count("bad");
      const warn = count("warn");
      this.__health = { bad, total: bad + warn, tip: [bad && `${bad} acil`, warn && `${warn} dikkat isteyen`].filter(Boolean).join(", ") + " bulgu" };
      this.__surface.updateBadges();
      this.__taskBar.renderRight();
    },

    // ---- hangi pencerede (ui.Shell çağırır) ----

    /**
     * Sayfa penceresinin kimliği: Varlıklar'da grup yalnız süzgeçtir, gruba bağlı sayfalarda grup başına ayrı pencere. Grubun
     * ekranındaki sekmeler (Cihazlar, Oturumlar, Sensörler) aynı penceredir (kullanıcı isteği 2027-01-02).
     */
    __winKey(page, group, tab) {
      const scoped = page.id === "devices" || page.groupScoped;
      const id = scoped && group && this.__shell.groupScreenKey(page.id, tab) ? "devices" : page.id;
      return ankamon.ui.desktop.Desktop.keyOf(id, null, scoped ? group : 0);
    },

    aim(page, group, tab) {
      const D = ankamon.ui.desktop.Desktop;
      const want = this.__want;
      this.__want = null;
      const key = this.__winKey(page, group, tab);
      const same = this.__wins.filter(w => w.getKey() === key && !w.isGone());
      let win = want && want.win;
      if (!win && !(want && want.fresh)) {
        // Önce açık olan (en son kullanılanı), yoksa en son kapatılan.
        const active = page.groupScoped || page.id === "devices" ? null : this.__aims[page.id]; // grup penceresinde en son kullanılan
        win = same.filter(w => this.__isOpen(w)).sort((a, b) => (b === active) - (a === active) || this.__rank(a) - this.__rank(b))[0] ||
          same.sort((a, b) => (b.getUserData("ankamon.closedAt") || 0) - (a.getUserData("ankamon.closedAt") || 0))[0];
      }
      if (!win) {
        win = this.__wins.find(w => w.getKey() === null && w.getPage() === page) || this.__create(page);
        const used = new Set(same.map(w => w.getCopy()));
        let copy = 1;
        while (used.has(copy)) {
          copy++;
        }
        win.assign(key, page.id === "network" ? 0 : group, copy);
      }
      if (win.getPage() !== page) {
        win.setPage(page);
        this.__setIcon(win);
      }
      if (!this.__isOpen(win)) {
        const open = this.__wins.filter(w => this.__isOpen(w));
        if (open.length >= D.MAX_PAGES) {
          const oldest = open.sort((a, b) => this.__rank(b) - this.__rank(a))[0];
          oldest.close();
          ankamon.ui.Toast.show(`En çok ${D.MAX_PAGES} sayfa penceresi açık kalır: «${oldest.getCaption()}» kapatıldı. Yeniden açınca kaldığı yerden gelir.`,
            { kind: "info" });
        }
      }
      this.__aims[page.id] = win;
      win.setNav(Object.assign({ page: page.id }, tab ? { tab } : {}, win.getGroup() ? { group: win.getGroup() } : {}));
      this.__caption(win);
    },

    __create(page, prefs) {
      const win = new ankamon.ui.desktop.PageWindow(page, this.__user, prefs);
      this.__wins.push(win);
      this.__setIcon(win);
      win.addListener("groupScreen", e => {
        this.__want = { win };
        this.__shell.openGroupScreen(win.getGroup(), e.getData(), win.getPlace());
        this.__want = null;
      });
      win.addListener("close", () => {
        win.setUserData("ankamon.closedAt", Date.now());
        this.__trim();
      });
      return win;
    },

    __setIcon(win) {
      const id = win.getPage().id;
      win.setUserData("ankamon.icon", id === "devices" ? "smartBoard" : ankamon.ui.TazeNav.ICONS[id] || "extension");
      this.__taskBar && this.__taskBar.schedule();
    },

    /** Saklanan kapatılmış pencerelerin eskileri atılır. */
    __trim() {
      const kept = this.__wins.filter(w => w.getKey() !== null && !this.__isOpen(w))
        .sort((a, b) => (b.getUserData("ankamon.closedAt") || 0) - (a.getUserData("ankamon.closedAt") || 0));
      kept.filter((w, i) => i >= ankamon.ui.desktop.Desktop.MAX_KEPT || w.isGone()).forEach(win => qx.event.Timer.once(() => {
        if (!win.isDisposed() && !this.__isOpen(win) && !this.isDisposed()) {
          this.__discard(win);
        }
      }, this, 0));
    },

    /** Pencereyi sayfasıyla birlikte atar (yeniden istenince baştan kurulur). */
    __discard(win) {
      this.__wins = this.__wins.filter(w => w !== win);
      this.__mru = this.__mru.filter(w => w !== win);
      Object.keys(this.__aims).filter(id => this.__aims[id] === win).forEach(id => delete this.__aims[id]);
      if (this.__isOpen(win)) {
        win.close();
      }
      win.destroy();
    },

    /** Pencereyi öne getirir, klavye odağını da ona verir. */
    show(win) {
      ankamon.ui.winfleet.WinFleetOps.bringToFront([win]);
      this.focusSoon(win, true);
    },

    /**
     * Pencere etkinleşti: odak da ona geçsin (açan kod ve ui.WindowFocus odağı kendisi verebilsin diye kısa süre sonra).
     * @param wanted {Boolean?} pencereyi kullanıcı istedi. Yoksa çubukta ya da masaüstünde duran odağa dokunulmaz: qx, odak pencereden
     *   çıkınca en üstteki pencereyi kendiliğinden yeniden etkinleştirir.
     */
    focusSoon(win, wanted) {
      clearTimeout(this.__focusTimer);
      const force = wanted || (this.__focusWanted === win);
      this.__focusWanted = force ? win : null;
      this.__focusTimer = setTimeout(() => {
        this.__focusWanted = null;
        this.__focusInto(win, force);
      }, 80);
    },
    __focusTimer: null,
    __focusWanted: null,

    /**
     * Klavye odağı öndeki pencerededir: görev düğmesi, geçiş listesi, kapanan ya da küçülen pencerenin ardından öne gelen… hepsi buradan
     * geçer (yoksa yazılan arkadaki pencereye gider, komisyon bulgusu 2026-12-30). Sıra: terminalin/uzak ekranın çerçevesi, pencerede en
     * son odaklanan öğe (bkz. Keys), pencerenin kendisi. Odak zaten pencerenin içindeyse dokunulmaz.
     */
    __focusInto(win, force) {
      if (this.isDisposed() || win.isDisposed() || !win.isVisible() || this.__root.getActiveWindow() !== win || this.isStartOpen() ||
          ankamon.ui.desktop.Keys.locked()) {
        return;
      }
      const el = win.getContentElement().getDomElement();
      const now = document.activeElement;
      const inside = w => w.getContentElement().getDomElement()?.contains(now);
      if (!el || (!force && (inside(this.__taskBar) || inside(this.__surface)))) {
        return;
      }
      const live = ["terminal", "screen"].includes(win.getUserData("ankamon.live"));
      if (el.contains(now) && !(live && !["IFRAME", "INPUT", "TEXTAREA", "SELECT"].includes(now.tagName))) {
        return;
      }
      const own = key => {
        const x = win.getUserData(key);
        return x && x.isConnected && el.contains(x) && x.getClientRects().length ? x : null;
      };
      const frame = live && (own("ankamon.lastFrame") || el.querySelector("iframe")); // toplu terminalde en son yazılan
      if (frame) {
        try {
          frame.contentWindow.focus();
          const doc = frame.contentWindow.document;
          const input = doc.activeElement === doc.body && doc.querySelector(".xterm-helper-textarea, textarea");
          input && input.focus();
        } catch (e) {
          // başka kaynaktan ya da kapanmakta olan çerçeve
        }
        return;
      }
      const last = own("ankamon.lastFocus");
      // Dokunmatikte yazı alanına odak ekran klavyesini açar: pencerenin kendisi yeter.
      if (last && !(window.matchMedia("(pointer: coarse)").matches && /^(INPUT|TEXTAREA)$/.test(last.tagName))) {
        const widget = qx.ui.core.Widget.getWidgetByElement(last);
        if (widget && widget.isFocusable() && widget.getFocusElement().getDomElement() === last) {
          widget.focus();
        } else {
          last.focus();
        }
        return;
      }
      win.focus();
    },

    /** Başlat ya da görev çubuğu bırakıldı: klavye en son kullanılan görünür pencereye, yoksa masaüstüne döner. */
    focusBack() {
      const win = this.windowsByUse().find(w => w.isVisible());
      if (win) {
        this.show(win);
      } else {
        this.__surface.focus();
      }
    },

    focusBar() {
      this.blockedByModal() || this.__taskBar.focusKeys();
    },

    __isOpen(win) {
      return !win.isDisposed() && (win.isVisible() || ankamon.ui.winfleet.WinFleetTracker.isMinimized(win));
    },

    __rank(win) {
      const i = this.__mru.indexOf(win);
      return i < 0 ? 999 : i;
    },

    /** Sayfanın o anki yeri: son hedeflenen penceresi; hiç açılmadıysa (önceden kurulurken) kimsenin olmayan yeni pencere. */
    placeOf(page) {
      let win = this.__aims[page.id];
      if (!win || win.isDisposed()) {
        win = this.__wins.find(w => w.getPage() === page) || this.__create(page);
        this.__aims[page.id] = win;
      }
      return win.getPlace();
    },

    places() {
      return this.__wins.filter(w => !w.isDisposed()).map(w => w.getPlace());
    },

    reveal(place) {
      const win = place.window;
      win.setUserData("ankamon.pending", null);
      if (this.__silent) {
        return; // geri yüklenen düzende arkadaki pencere: yalnız içeriği yükleniyor
      }
      const A = ankamon.ui.desktop.WindowArea;
      if (!this.__isOpen(win)) {
        if (!win.getUserData("ankamon.placed")) {
          win.setUserData("ankamon.placed", true);
          A.placeNew(win, this.__surface.iconsWidth(), this.__wins.filter(w => this.__isOpen(w)).length);
        }
        win.open();
        if (win.getUserData("ankamon.openMax")) {
          win.setUserData("ankamon.openMax", null);
          win.maximize();
        }
        A.fit(win);
      }
      this.show(win);
      this.__hiddenBy = null;
    },

    /** Pencerenin başlığı: ayırt edici kısım önde («Akıllı Tahtalar», «Sensörler · Akıllı Tahtalar», «Sistem: Güncelle (2)»). */
    __caption(win) {
      const page = win.getPage();
      const nav = win.getNav() || {};
      const info = win.getGroup() ? this.__shell.navGroup(win.getGroup()) : null;
      const up = info && info.parent_id ? this.__shell.navGroup(info.parent_id) : null;
      const group = info ? info.name + (up ? ` · ${up.name}` : "") : "";
      const tab = this.__shell.navTabLabel(page, nav.tab);
      let text = page.id === "devices" ? group || page.label
        : page.groupScoped ? [page.id === "sessions" ? page.label : tab || page.label, group].filter(Boolean).join(" · ")
          : page.label + (tab && tab !== page.label ? `: ${tab}` : "");
      if (win.getCopy() > 1) {
        text += ` (${win.getCopy()})`;
      }
      if (win.getCaption() !== text) {
        win.setCaption(text);
        this.__taskBar.schedule();
      }
      const screen = info ? this.__shell.groupScreenKey(page.id, nav.tab) : null;
      win.presentGroupTabs(screen ? this.__shell.groupScreens(win.getGroup()) : [], screen);
    },

    noteNav(nav) {
      const win = this.__aims[nav.page];
      if (win && !win.isDisposed() && win.getKey() !== null && win.getPage().id === nav.page &&
        win.getKey() === this.__winKey(win.getPage(), nav.page === "network" ? 0 : nav.group || 0, nav.tab)) {
        win.setNav(nav);
        this.__caption(win);
      }
    },

    tabChanged(widget, tab) {
      const win = this.__wins.find(w => w.getWidget() === widget);
      if (!win || win.getKey() === null) {
        return;
      }
      win.setNav(Object.assign({}, win.getNav(), { tab: tab || undefined }));
      this.__caption(win);
      if (this.__root.getActiveWindow() === win) {
        this.__shell.navFollow(win.getNav());
      }
    },

    __onActive(win) {
      if (!win || win.isDisposed()) {
        return;
      }
      this.__mru = [win].concat(this.__mru.filter(w => w !== win && !w.isDisposed()));
      this.focusSoon(win);
      if (win.getUserData("ankamon.pending")) {
        this.__load(win);
      } else if (win instanceof ankamon.ui.desktop.PageWindow && win.getKey() !== null && !this.__silent) {
        this.__aims[win.getPage().id] = win;
        this.__shell.navFollow(win.getNav());
      }
    },

    __pageWin(nav) {
      const page = nav && this.__shell.navPage(nav.page);
      const key = page && this.__winKey(page, nav.group || 0, nav.tab);
      return (page && this.__wins.filter(w => w.getKey() === key && this.__isOpen(w)).sort((a, b) => this.__rank(a) - this.__rank(b))[0]) || null;
    },

    hasPage(nav) {
      return !!this.__pageWin(nav);
    },

    /** Tarayıcının Geri/İleri düğmesi: o sayfanın penceresi açıksa öne gelir. @return {Boolean} bulundu mu */
    focusPage(nav) {
      const win = this.__pageWin(nav);
      if (!win) {
        return false;
      }
      if (win.getPage().id !== nav.page) {
        this.__want = { win };
        this.__shell.openPage(nav); // grup penceresinde öteki alt sekme
        this.__want = null;
        return true;
      }
      this.show(win);
      const widget = win.getWidget();
      if (nav.tab && widget && widget.currentTab && widget.currentTab() !== nav.tab) {
        widget.selectTab(nav.tab);
      }
      return true;
    },

    /** Gruplar geldi ya da değişti: sayılar, adlar; silinen grubun penceresi bunu söyler. */
    groupsChanged() {
      this.__model = null;
      this.__surface.updateBadges();
      this.__wins.filter(w => w.getKey() !== null).forEach(win => {
        if (win.getGroup() && !this.__shell.navGroup(win.getGroup())) {
          win.showGone("<b>Bu grup artık yok ya da görme yetkiniz kalktı.</b><br>Cihazlar silinmedi; Varlıklar'da durur.");
        } else {
          this.__caption(win);
        }
      });
      this.__taskBar.schedule();
      const run = this.__onGroups;
      this.__onGroups = null;
      run && run();
    },
    __onGroups: null,

    /** Grup listesi geldikten sonra çalıştırır (geri yüklenen pencerelerin grubu var mı bilinsin). */
    whenGroups(run) {
      if (this.__shell.navGroups() || !(this.can("devices") || this.can("network"))) {
        run();
      } else {
        this.__onGroups = run;
        qx.event.Timer.once(() => {
          const late = this.__onGroups;
          this.__onGroups = null;
          !this.isDisposed() && late && late();
        }, this, 6000);
      }
    },

    // ---- açma ----

    start(data) {
      this.__surface.render();
      this.__session.start(data);
      if (!this.pref(ankamon.ui.desktop.Desktop.NOTE_KEY)) {
        qx.event.Timer.once(() => !this.isDisposed() && this.__showNote(), this, 600);
      }
    },

    /** İlk sayfa (Genel bakış; yetkisi yoksa ağaçtaki ilk seçenek). */
    openFirst() {
      const first = this.tree()[0];
      if (first) {
        this.openEntry(first.key);
      }
    },

    openPage(data) {
      this.__shell.openPage(data);
    },

    /** @param fresh {Boolean?} açık penceresi olsa da yeni pencerede */
    openEntry(key, fresh) {
      let entry = this.entry(key);
      if (entry && entry.page === "devices" && !entry.group) {
        entry = this.entry("network") || entry; // «Ağ» kökünün kendi sayfası yok
      }
      if (!entry || entry.item.isDisposed()) {
        ankamon.ui.Toast.show("Bu sayfa artık yok ya da yetkiniz kalktı.", { kind: "warn" });
        return;
      }
      const page = entry.item.getUserData("page");
      const winKey = this.__winKey(page, entry.group, entry.tab);
      const open = this.__wins.filter(w => w.getKey() === winKey && this.__isOpen(w)).sort((a, b) => this.__rank(a) - this.__rank(b))[0];
      if (!fresh && !entry.tab && open && (entry.page === "devices" || open.getPage() === page)) {
        this.show(open); // açık sayfa olduğu gibi öne gelir; sekmesi değişmez
        this.__hiddenBy = null;
        return;
      }
      this.__want = fresh ? { fresh: true } : null;
      this.__shell.navOpen(entry.item);
      this.__want = null;
    },

    canDuplicate(key) {
      const entry = this.entry(key);
      return !!entry && ankamon.ui.desktop.Desktop.DUPLICABLE.includes(entry.page) && (entry.page !== "devices" || !!entry.group);
    },

    openDevice(device) {
      ankamon.ui.network.DeviceWindow.open({ device: { id: device.id }, user: this.__user });
    },

    /**
     * Saklanan düzendeki sayfa penceresi. Öndeki hemen yüklenir; ötekiler görünür olunca (bkz. __load).
     * @param spec {Map} {page, tab?, group?, copy?, prefs?}
     * @param taken {Array?} bu düzende yeri dolmuş pencereler: grubun Cihazlar ve Oturumlar pencereleri ayrıyken saklanmış düzende
     *   ikinci kayıt ötekinin penceresini almaz, kendi penceresiyle gelir
     * @return {ankamon.ui.desktop.PageWindow|null} yetkisi ya da grubu kalkmışsa null
     */
    restorePage(spec, taken = []) {
      const page = this.__shell.navPage(spec.page);
      const scoped = page && (page.id === "devices" || page.groupScoped);
      if (!page || (scoped && !this.__shell.navGroup(spec.group))) {
        return null;
      }
      const key = this.__winKey(page, spec.group || 0, spec.tab);
      let copy = spec.copy || 1;
      while (taken.some(w => w.getKey && w.getKey() === key && w.getCopy() === copy)) {
        copy++;
      }
      let win = this.__wins.find(w => w.getKey() === key && w.getCopy() === copy && !w.isGone());
      if (win && spec.prefs) {
        const view = win.viewPrefs();
        const plain = v => (v === true || v === null || v === undefined ? "" : v); // Liste: true ya da hiç seçilmemiş
        const filters = map => JSON.stringify(Object.keys(map).filter(k => k.endsWith(".filters") && map[k]).sort().map(k => [k, map[k]]));
        if (Object.keys(view).some(k => k in spec.prefs && plain(view[k]) !== plain(spec.prefs[k])) ||
            (spec.f && filters(win.filterPrefs()) !== filters(spec.prefs))) {
          this.__discard(win); // düzen başka görünüm (Liste/Ekranlar) ya da süzgeçle kaydedilmiş: sayfa öyle yeniden kurulur
          win = null;
        }
      }
      if (!win) {
        const none = {};
        spec.f && Object.keys(this.__user.ui_prefs || {}).filter(k => k.endsWith(".filters")).forEach(k => {
          none[k] = null;
        });
        win = this.__create(page, Object.assign(none, spec.prefs));
        win.assign(key, scoped ? spec.group : 0, copy);
      }
      if (!win.getWidget() || win.getPage() !== page) {
        win.setPage(page);
        this.__setIcon(win);
        win.setNav(Object.assign({ page: page.id }, spec.tab ? { tab: spec.tab } : {}, scoped ? { group: spec.group } : {}));
        win.setUserData("ankamon.pending", true);
      }
      win.setUserData("ankamon.placed", true);
      this.__caption(win);
      return win;
    },

    /** Bekleyen pencerenin içeriğini yükler; öne getirmez. */
    __load(win) {
      win.setUserData("ankamon.pending", null);
      this.__silent = this.__root.getActiveWindow() !== win;
      try {
        this.__want = { win };
        this.__shell.openPage(win.getNav());
      } finally {
        this.__want = null;
        this.__silent = false;
      }
      const active = this.__root.getActiveWindow();
      if (active instanceof ankamon.ui.desktop.PageWindow && active.getKey() !== null) {
        this.__aims[active.getPage().id] = active;
        this.__shell.navFollow(active.getNav());
      }
    },

    /** Arka plandaki yükleme ağacı, tarayıcı başlığını ve geçmişi değiştirmez (ui.Shell.__rememberNav). */
    isSilent() {
      return this.__silent;
    },

    __loadUncovered() {
      if (!this.isDisposed()) {
        this.__wins.filter(w => w.getUserData("ankamon.pending") && w.isVisible() && ankamon.ui.desktop.Cover.rate(w)).slice(0, 1).forEach(w => {
          this.__load(w);
          ankamon.ui.desktop.Cover.schedule(); // sıradaki bir sonraki turda: açılışta istekler üst üste binmesin
        });
      }
    },

    /**
     * Bakılmayan uzak ekran penceresi PAUSE_MS sonra duraklar, görününce hemen sürer. Fare/klavye müdahalesi açıksa ekran sayfası
     * duraklamayı kendisi reddeder (screen/index.html "tm-pause").
     */
    __pauseScreens() {
      if (this.isDisposed()) {
        return;
      }
      ankamon.ui.winfleet.WinFleetTracker.list().filter(w => w.getUserData("ankamon.pause")).forEach(win => {
        const seen = win.isVisible() && ankamon.ui.desktop.Cover.rate(win) > 0;
        const state = win.getUserData("ankamon.pauseState"); // undefined | "wait" | "paused"
        if (seen && state) {
          win.setUserData("ankamon.pauseState", null);
          win.getUserData("ankamon.pause")(false);
        } else if (!seen && !state) {
          win.setUserData("ankamon.pauseState", "wait");
          qx.event.Timer.once(() => {
            if (!win.isDisposed() && win.getUserData("ankamon.pauseState") === "wait") {
              win.setUserData("ankamon.pauseState", "paused");
              win.getUserData("ankamon.pause")(true);
            }
          }, this, ankamon.ui.desktop.Desktop.PAUSE_MS);
        }
      });
    },

    // ---- görev çubuğu ----

    /** Görev düğmesi olan pencereler, açılış sırasıyla. */
    windowsInOrder() {
      return ankamon.ui.winfleet.WinFleetTracker.list().filter(w => !w.isModal() || w.getUserData("ankamon.windowKind"));
    },

    /** En son kullanılan önde; küçültülmüşler sonda. */
    windowsByUse() {
      const list = this.windowsInOrder();
      return list.sort((a, b) => (b.isVisible() - a.isVisible()) || this.__rank(a) - this.__rank(b));
    },

    pins() {
      const saved = this.pref(ankamon.ui.desktop.Desktop.PINS_KEY);
      return (Array.isArray(saved) ? saved : []).map(key => this.entry(key)).filter(Boolean).slice(0, ankamon.ui.desktop.TaskBar.MAX_PINS);
    },

    isPinned(key) {
      return this.pins().some(e => e.key === key);
    },

    setPinned(key, on) {
      const keys = this.pins().map(e => e.key).filter(k => k !== key);
      if (on && keys.length >= ankamon.ui.desktop.TaskBar.MAX_PINS) {
        ankamon.ui.Toast.show(`Görev çubuğuna en çok ${ankamon.ui.desktop.TaskBar.MAX_PINS} sayfa sabitlenir. Önce birini kaldırın.`, { kind: "info" });
        return;
      }
      const next = on ? keys.concat(key) : keys;
      this.setPref(ankamon.ui.desktop.Desktop.PINS_KEY, next.length ? next : null);
      this.__taskBar.schedule();
    },

    openPinMenu(key, e) {
      const M = ankamon.ui.desktop.WindowMenu;
      const menu = M.begin();
      M.item(menu, "Aç", () => this.openEntry(key));
      M.item(menu, "Görev çubuğundan kaldır", () => this.setPinned(key, false));
      M.openAt(menu, e);
    },

    /** Önde soru penceresi varken çubuk çalışmaz: soru öne gelir. @return {Boolean} */
    blockedByModal() {
      const modal = this.__root.getWindows().filter(w => w.isModal() && w.isVisible()).pop();
      modal && modal.setActive(true);
      return !!modal;
    },

    isStartOpen() {
      return this.__startMenu.isVisible();
    },

    toggleStart() {
      if (this.isStartOpen()) {
        this.__startMenu.close(true);
      } else if (!this.blockedByModal()) {
        this.__model = null;
        this.__startMenu.show();
      }
    },

    isDesktopShown() {
      return !!this.__hiddenBy && !this.windowsInOrder().some(w => w.isVisible());
    },

    /** Bütün pencereleri gizler; ikinci basış yalnız kendi gizlediklerini, eski sırasıyla geri getirir. */
    toggleDesktop() {
      if (this.blockedByModal()) {
        return;
      }
      const visible = this.windowsByUse().filter(w => w.isVisible() && w.getAllowMinimize());
      if (visible.length) {
        this.__hiddenBy = visible;
        ankamon.ui.winfleet.WinFleetOps.minimize(visible);
        this.__surface.focus();
      } else if (this.__hiddenBy) {
        const back = this.__hiddenBy.filter(w => this.__isOpen(w)).reverse();
        this.__hiddenBy = null;
        ankamon.ui.winfleet.WinFleetOps.bringToFront(back);
        back.length && this.focusSoon(back[back.length - 1], true);
      }
      this.__taskBar.schedule();
    },

    // ---- menüler ----

    /** Pencereye özgü maddeler (ui.desktop.WindowMenu ▸ Diğer). */
    __extendMenu({ win, menu }) {
      const M = ankamon.ui.desktop.WindowMenu;
      if (!(win instanceof ankamon.ui.desktop.PageWindow) || win.isGone()) {
        return;
      }
      const nav = win.getNav();
      const key = win.getKey();
      menu.addSeparator();
      if (this.canDuplicate(key)) {
        M.item(menu, "Yeni pencerede aç", () => {
          this.__want = { fresh: true };
          this.__shell.openPage(nav);
          this.__want = null;
        });
      }
      M.item(menu, "Ayrı tarayıcı penceresinde aç", () => {
        // Yeni pencere bu sekmenin sessionStorage'ını devralmasın: noopener.
        window.open(`${location.pathname}#ac=${encodeURIComponent(JSON.stringify(nav))}`, "_blank", "noopener,popup,width=1280,height=860");
      });
      if (win.getCopy() === 1 && this.entry(key)) {
        const pinned = this.isPinned(key);
        M.item(menu, pinned ? "Görev çubuğundan kaldır" : "Görev çubuğuna sabitle", () => this.setPinned(key, !pinned));
      }
    },

    /**
     * Pencereler menüsü: listeleme ve düzenleme. Görev çubuğundaki «Pencereler (n)», çubuğun ve masaüstünün boş yerine sağ tık.
     * @param e {MouseEvent} @param button {Boolean?} çubuktaki düğmeden mi (menü düğmenin üstünde açılır)
     */
    openWindowsMenu(e, button) {
      const M = ankamon.ui.desktop.WindowMenu;
      const menu = M.begin();
      this.__fillWindows(menu);
      if (button) {
        const r = e.target.closest("button").getBoundingClientRect();
        menu.setPosition("top-left");
        menu.openAtPoint({ left: Math.round(r.left), top: Math.round(r.top) - 4 });
      } else {
        M.openAt(menu, e);
      }
    },

    openDesktopMenu(e) {
      const M = ankamon.ui.desktop.WindowMenu;
      const menu = M.begin();
      if (this.windowsInOrder().length) {
        this.__fillWindows(menu);
        menu.addSeparator();
      }
      M.item(menu, "Masaüstü ayarları…", () => this.openPage({ page: "settings", tab: "Görünüm" }));
      M.openAt(menu, e);
    },

    __fillWindows(menu) {
      const M = ankamon.ui.desktop.WindowMenu;
      const Ops = ankamon.ui.winfleet.WinFleetOps;
      const wins = this.windowsByUse();
      const visible = wins.filter(w => w.isVisible());
      wins.slice(0, 15).forEach(win => M.item(menu, this.__taskBar.menuLabel(win), () => this.show(win)));
      if (wins.length > 15) {
        M.item(menu, `… ${wins.length - 15} pencere daha`, () => ankamon.ui.winfleet.WinFleetManager.toggle());
      }
      if (wins.length) {
        menu.addSeparator();
      }
      M.item(menu, "Döşe", () => Ops.tile(visible), visible.length > 1);
      M.item(menu, "Yan yana", () => Ops.sideBySide(visible), visible.length > 1);
      M.item(menu, "Basamakla", () => Ops.cascade(visible), visible.length > 1);
      M.item(menu, "Tümünü küçült", () => Ops.minimize(visible), visible.length > 0);
      M.item(menu, "Tümünü geri getir", () => Ops.bringToFront(wins.filter(w => !w.isVisible()).reverse()), visible.length < wins.length);
      const layouts = this.layouts();
      const last = this.__session.previous();
      if (this.__layoutToast) {
        ankamon.ui.Toast.hideToast(this.__layoutToast); // «kaydedildi» bildirimi, tarif ettiği menünün üstünde durmasın
        this.__layoutToast = null;
      }
      if (layouts.length || last) {
        const sub = M.sub(menu, "Düzenler");
        if (last) {
          M.item(sub, `Önceki oturumdaki düzen (${last.length} pencere)`, () => this.__session.apply(last));
        }
        layouts.forEach(l => M.item(sub, l.name, () => this.openLayout(l)));
        if (layouts.length) {
          const del = M.sub(sub, "Düzen sil");
          layouts.forEach(l => M.item(del, l.name, () => this.__storeLayouts(this.layouts().filter(x => x.name !== l.name))));
        }
      }
      const more = M.sub(menu, "Diğer");
      M.item(more, "Düzeni kaydet…", () => this.__saveLayout(), wins.length > 0);
      M.item(more, "Pencere listesi (Alt+Shift+W)", () => ankamon.ui.winfleet.WinFleetManager.toggle());
      M.item(more, "Klavye kısayolları", () => ankamon.ui.desktop.Keys.showHelp());
    },

    openLayout(layout) {
      this.whenGroups(() => this.__session.apply(layout.w));
    },

    layouts() {
      const saved = this.pref(ankamon.ui.desktop.Desktop.LAYOUTS_KEY);
      return Array.isArray(saved) ? saved.filter(l => l && l.name && Array.isArray(l.w)) : [];
    },

    __storeLayouts(list) {
      this.setPref(ankamon.ui.desktop.Desktop.LAYOUTS_KEY, list.length ? list : null);
    },

    async __saveLayout() {
      const D = ankamon.ui.desktop.Desktop;
      const name = await ankamon.ui.Dialog.prompt("Düzenin adı (ör. «Sabah kontrolü»):", "", "Kaydet", "Pencere düzenini kaydet");
      const text = String(name || "").trim().slice(0, 40);
      if (!text) {
        return;
      }
      const others = this.layouts().filter(l => l.name !== text);
      if (others.length >= D.MAX_LAYOUTS) {
        ankamon.ui.Dialog.alert(`En çok ${D.MAX_LAYOUTS} düzen saklanır. Önce Düzenler ▸ Düzen sil ile birini silin.`, "Pencere düzeni");
        return;
      }
      this.__storeLayouts(others.concat({ name: text, w: this.__session.capture(false).slice(0, 12) }));
      this.__layoutToast = ankamon.ui.Toast.show(`«${text}» düzeni kaydedildi. Başlat'tan ya da Pencereler ▸ Düzenler'den açılır.`);
      this.__taskBar.schedule();
    },

    // ---- ilk açılış notu ----

    __showNote() {
      const el = this.__note = document.createElement("div");
      el.className = "ankd ankd-note";
      el.setAttribute("role", "note");
      el.innerHTML = "<b>Masaüstü görünümü</b><ul><li>Simgeye <b style=\"display:inline\">bir kez</b> tıklayın; sayfa kendi penceresinde açılır.</li>" +
        "<li>Bütün sayfalar ve arama sol alttaki <b style=\"display:inline\">Başlat</b>'ta.</li>" +
        "<li>Eski görünüm: Başlat ▸ Standart görünüme geç.</li></ul><button type=\"button\">Anladım</button>";
      el.querySelector("button").addEventListener("click", () => {
        ankamon.ui.desktop.Shield.arm();
        el.remove();
        this.__note = null;
        this.setPref(ankamon.ui.desktop.Desktop.NOTE_KEY, true);
      });
      this.addLayer(el);
    }
  }
});
