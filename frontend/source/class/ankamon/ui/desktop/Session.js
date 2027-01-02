/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Masaüstünün kaldığı yerden sürmesi. F5'te pencereler olduğu gibi gelir (sessionStorage); yeni girişte yalnız Genel bakış açılır ve son
 * düzen önerilir (hesapta: ui_prefs["desktop.last"]) — ekran gibi paylaşılan bir yerde açılışta bir düzine pencere kimseyi karşılamasın.
 * Yerler çalışma alanına oranla saklanır; başka boyda ekranda da yerini bulur.
 *
 * Terminal ve uzak ekran kendiliğinden yeniden bağlanmaz: yerlerine «Yeniden bağlan» düğmeli pencere gelir. Formlar ve sorular gelmez.
 * Hesaba yalnız düzenin sahibi olan sekme yazar (Web Locks): ikinci sekme birincinin düzenini silmesin.
 */
qx.Class.define("ankamon.ui.desktop.Session", {
  extend: qx.core.Object,

  construct(desktop, user) {
    super();
    this.__desktop = desktop;
    this.__user = user;
    this.__timer = new qx.event.Timer(ankamon.ui.desktop.Session.TICK_MS);
    this.__timer.addListener("interval", () => this.__tick());
    this.__onHide = () => this.__store();
    window.addEventListener("pagehide", this.__onHide);
    this.__onFlush = () => this.__tick(true);
    qx.event.message.Bus.subscribe(ankamon.ui.desktop.Session.FLUSH, this.__onFlush);
    this.__onLeave = e => {
      // Yenileme, sekmeyi kapatma: açık terminal, uzak ekran ya da yarım form varsa tarayıcı kendi sorusunu sorar.
      if (!ankamon.ui.desktop.Mode.leaving && ankamon.ui.desktop.Mode.isDesktop() && ankamon.ui.desktop.Mode.liveText()) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", this.__onLeave);
  },

  destruct() {
    this.__timer.stop();
    this.__timer.dispose();
    window.removeEventListener("pagehide", this.__onHide);
    qx.event.message.Bus.unsubscribe(ankamon.ui.desktop.Session.FLUSH, this.__onFlush);
    window.removeEventListener("beforeunload", this.__onLeave);
    this.__release && this.__release();
    try {
      sessionStorage.removeItem(ankamon.ui.desktop.Session.STORE_KEY); // oturum kapandı: sıradaki kullanıcıya gelmesin
    } catch (e) {
      // sessionStorage yok
    }
  },

  statics: {
    STORE_KEY: "ankamon.desktop.windows",
    /** Düzen hesaba hemen yazılsın (çıkıştan önce). */
    FLUSH: "ankamon.desktop.flush",
    LAST_KEY: "desktop.last",
    RESTORE_KEY: "desktop.restore",
    /** Girişte son düzen: [değer, ad]. */
    RESTORE: [["ask", "Öner"], ["always", "Her zaman aç"], ["never", "Açma"]],
    TICK_MS: 3000,
    /** Hesaba en sık bu aralıkla yazılır. */
    SERVER_MS: 20000,
    MAX: 16,
    MAX_BYTES: 14000,
    JOB_HOURS: 24
  },

  members: {
    __desktop: null,
    __user: null,
    __timer: null,
    __onHide: null,
    __onFlush: null,
    __onLeave: null,
    __release: null,
    __owner: false,
    __ready: false,
    __saved: "",
    __candidate: "",
    __sentAt: 0,
    __prev: null,

    /** Önceki oturumun düzeni (yeni girişte önerilen); yoksa null. */
    previous() {
      return this.__prev;
    },

    // ---- saklama ----

    /**
     * @param withPrefs {Boolean} pencerenin bütün tercihleri (F5, son düzen). Yoksa adlı düzendir: yalnız görünüm ve süzgeç; f: süzgeci yazılı
     *   olmayan pencere süzgeçsiz açılır, hesapta o an duranı devralmaz (yoksa bir pencerenin süzgeci ötekine geçiyordu, 2026-12-30).
     * @return {Map[]} öndeki ilk sırada
     */
    capture(withPrefs) {
      const a = ankamon.ui.desktop.WindowArea.area();
      const round = n => Math.round(n * 1e4) / 1e4;
      const order = this.__desktop.windowsInOrder();
      return this.__desktop.windowsByUse().map(win => {
        let spec = null;
        if (win instanceof ankamon.ui.desktop.PageWindow) {
          if (win.isGone() || !win.getNav()) {
            return null;
          }
          spec = Object.assign({ t: "page" }, win.getNav(), win.getCopy() > 1 ? { copy: win.getCopy() } : {});
          const prefs = Object.assign(win.viewPrefs(), withPrefs ? win.ownPrefs() : win.filterPrefs());
          withPrefs || (spec.f = 1);
          if (Object.keys(prefs).length) {
            spec.prefs = prefs;
          }
        } else if (win.getUserData("ankamon.restore")) {
          spec = Object.assign({}, win.getUserData("ankamon.restore"));
        }
        if (!spec) {
          return null;
        }
        const max = win.isMaximized() || (!win.isVisible() && win.getUserData("ankamon.dock.maximized"));
        const snap = win.getUserData("ankamon.snap");
        const b = max ? win.getUserData("ankamon.normal") || win.getBounds() : win.getBounds();
        if (b && a.width && a.height) {
          spec.r = snap ? snap.map(round) : [(b.left - a.left) / a.width, (b.top - a.top) / a.height, b.width / a.width, b.height / a.height].map(round);
        }
        snap && (spec.snap = 1);
        max && (spec.max = 1);
        win.isVisible() || (spec.min = 1);
        spec.o = order.indexOf(win); // görev çubuğundaki sırası
        return spec;
      }).filter(Boolean).slice(0, ankamon.ui.desktop.Session.MAX);
    },

    __store() {
      if (!this.__ready || this.isDisposed() || ankamon.ui.profile.IdleLock.isLocked()) {
        return null; // kilit ekranı pencereleri gizler: gizlenmiş hâl düzenin yerine yazılmasın
      }
      const list = this.capture(true);
      try {
        sessionStorage.setItem(ankamon.ui.desktop.Session.STORE_KEY, JSON.stringify({ user: this.__user.id, w: list }));
      } catch (e) {
        // sessionStorage dolu ya da kapalı: yalnız F5'te pencereler gelmez
      }
      return list;
    },

    __tick(now) {
      const S = ankamon.ui.desktop.Session;
      const list = document.hidden ? null : this.__store();
      // Yalnız ilk sayfa açıkken yazılmaz: önceki oturumun düzeni önerilmeyi beklesin.
      if (!list || !this.__owner || list.length < 2) {
        return;
      }
      let value = { w: list };
      for (let i = list.length - 1; i >= 0 && JSON.stringify(value).length > S.MAX_BYTES; i--) {
        value = { w: value.w.map((spec, k) => (k === i ? Object.assign({}, spec, { prefs: undefined }) : spec)) };
      }
      const text = JSON.stringify(value);
      // Durulunca yazılır: sürüklenen pencere her adımda istek üretmesin.
      if (text !== this.__saved && (now || (text === this.__candidate && Date.now() - this.__sentAt > S.SERVER_MS))) {
        this.__saved = text;
        this.__sentAt = Date.now();
        this.__desktop.setPref(S.LAST_KEY, value);
      }
      this.__candidate = text;
    },

    // ---- açılış ----

    async start(data) {
      const S = ankamon.ui.desktop.Session;
      let stored = null;
      try {
        stored = JSON.parse(sessionStorage.getItem(S.STORE_KEY) || "null");
      } catch (e) {
        stored = null;
      }
      const link = this.__link();
      const last = this.__desktop.pref(S.LAST_KEY);
      const list = last && Array.isArray(last.w) && last.w.length > 1 ? last.w : null;
      const own = await this.__own();
      if (this.isDisposed()) {
        return;
      }
      if (link) {
        // «Ayrı tarayıcı penceresinde aç»: yalnız o sayfa, kaplı.
        this.__owner = false;
        this.__desktop.whenGroups(() => {
          this.__desktop.openPage(link);
          const win = qx.core.Init.getApplication().getRoot().getActiveWindow();
          win && win.getAllowMaximize() && win.maximize();
          this.__go();
        });
        return;
      }
      this.__owner || this.__standby();
      if (stored && stored.user === this.__user.id && own.first && Array.isArray(stored.w) && stored.w.length) {
        this.__desktop.whenGroups(() => this.apply(stored.w, true).then(() => {
          data && this.__desktop.openPage(data);
          this.__go();
        }));
        return;
      }
      const mode = this.__desktop.pref(S.RESTORE_KEY) || "ask";
      this.__prev = own.first ? list : null;
      if (data) {
        this.__desktop.openPage(data);
      } else if (this.__prev && mode === "always") {
        this.__desktop.whenGroups(() => this.apply(list, true).then(() => this.__go()));
        return;
      } else {
        this.__desktop.openFirst();
      }
      if (this.__prev && mode === "ask" && !data) {
        this.__toast = ankamon.ui.Toast.show(`Son düzen: ${list.length} pencere`, {
          kind: "info", ms: 20000, action: { label: "Aç", run: () => {
            ankamon.ui.Toast.hideToast(this.__toast);
            this.apply(list);
          } }
        });
      }
      this.__go();
    },
    __toast: null,

    __go() {
      if (!this.isDisposed()) {
        this.__ready = true;
        this.__timer.start();
      }
    },

    /** Adresteki «#ac={…}» (Ayrı tarayıcı penceresinde aç). @return {Map|null} {page, tab?, group?} */
    __link() {
      const m = /^#ac=(.+)$/.exec(location.hash);
      if (!m) {
        return null;
      }
      history.replaceState(history.state, "", location.pathname + location.search);
      try {
        const nav = JSON.parse(decodeURIComponent(m[1]));
        return nav && typeof nav.page === "string" ? { page: nav.page, tab: nav.tab ? String(nav.tab) : undefined, group: Number(nav.group) || undefined } : null;
      } catch (e) {
        return null;
      }
    },

    /**
     * Sekmenin kimliği ve düzenin sahipliği. first: bu sekme çoğaltılmış değil (sessionStorage'ı başka açık sekmeninki değil).
     * Web Locks yoksa (güvensiz bağlantı) sekme tek sayılır.
     */
    async __own() {
      if (!navigator.locks) {
        this.__owner = true;
        return { first: true };
      }
      const TAB = "ankamon.desktop.tab";
      let id = null;
      try {
        id = sessionStorage.getItem(TAB);
      } catch (e) {
        id = null;
      }
      const until = this.__until = new Promise(resolve => {
        this.__release = resolve;
      });
      const take = (name, retry) => new Promise(resolve => {
        navigator.locks.request(name, { ifAvailable: true }, lock => {
          if (!lock && retry) {
            setTimeout(() => take(name, false).then(resolve), 250); // yenilenen sayfanın eskisi kilidini henüz bırakmamış olabilir
            return undefined;
          }
          resolve(!!lock);
          return lock ? until : undefined;
        }).catch(() => resolve(true));
      });
      const first = !id || await take(`ankamon-tab-${id}`, true);
      if (!id || !first) {
        id = String(Math.random()).slice(2);
        try {
          sessionStorage.setItem(TAB, id);
        } catch (e) {
          // sessionStorage yok: her yenileme yeni sekme sayılır
        }
        await take(`ankamon-tab-${id}`, false);
      }
      this.__owner = await take(`ankamon-desktop-${this.__user.id}`, true);
      return { first };
    },
    __until: null,

    /** Düzeni başka sekme yazıyor: o sekme kapanınca görev buna geçer. */
    __standby() {
      navigator.locks.request(`ankamon-desktop-${this.__user.id}`, () => {
        this.__owner = !this.isDisposed();
        return this.__until;
      }).catch(() => {});
    },

    /**
     * Düzeni açar: zaten açık olanlar yerine ve görünümüne döner, ötekiler eklenir; düzende olmayanlar kapatılmaz, küçültülür.
     * @param list {Map[]} capture() çıktısı @param reload {Boolean?} sayfa açılışı: iş çıktıları da saatine bakılmadan
     */
    async apply(list, reload) {
      const T = ankamon.ui.winfleet.WinFleetTracker;
      T.mute(true);
      try {
        const wins = [];
        for (const spec of list.slice().sort((a, b) => (a.o || 0) - (b.o || 0))) { // görev çubuğundaki sıra korunur
          const win = spec.t === "page" ? this.__desktop.restorePage(spec, wins.map(x => x.win)) : await this.__openOther(spec, reload);
          if (this.isDisposed()) {
            return;
          }
          if (win && !win.isDisposed()) {
            this.__position(win, spec);
            wins.push({ win, spec });
          }
        }
        if (!reload && wins.length) {
          const mine = new Set(wins.map(x => x.win));
          await ankamon.ui.winfleet.WinFleetOps.minimize(this.__desktop.windowsInOrder().filter(w => !mine.has(w) && w.isVisible()));
        }
        const front = wins.filter(x => !x.spec.min && !x.win.isDisposed()).sort((a, b) => list.indexOf(b.spec) - list.indexOf(a.spec));
        if (front.length) {
          ankamon.ui.winfleet.WinFleetOps.bringToFront(front.map(x => x.win)); // sonuncusu en önde
        } else if (!wins.length) {
          this.__desktop.openFirst();
        }
        ankamon.ui.desktop.Cover.schedule();
      } finally {
        qx.event.Timer.once(() => T.mute(false), null, 1500);
      }
    },

    __position(win, spec) {
      const A = ankamon.ui.desktop.WindowArea;
      const a = A.area();
      const open = win.isVisible();
      if (Array.isArray(spec.r) && spec.r.length === 4) {
        const [x, y, w, h] = spec.r.map(Number);
        const left = Math.round(a.left + x * a.width);
        const top = Math.round(a.top + y * a.height);
        const width = Math.max(200, Math.round(w * a.width));
        const height = Math.max(120, Math.round(h * a.height));
        if (win.getResizableRight()) {
          win.set({ width, height });
        }
        win.moveTo(left, Math.max(0, top));
        win.setUserData("ankamon.normal", { left, top, width, height });
      }
      if (!open) {
        win.open();
      }
      qx.ui.core.queue.Manager.flush();
      if (spec.snap && spec.r) {
        A.pin(win, spec.r);
      } else {
        A.fit(win);
      }
      if (spec.max && win.getAllowMaximize()) {
        win.maximize();
      }
      if (spec.min) {
        win.minimize();
      }
    },

    /** Sayfa olmayan pencereler. @return {Promise<Window|null>} */
    async __openOther(spec, reload) {
      const S = ankamon.ui.desktop.Session;
      if (spec.t === "device" && spec.id) {
        return ankamon.ui.network.DeviceWindow.open({ device: { id: spec.id }, user: this.__user, quiet: true });
      }
      if (spec.t === "job" && spec.id && (reload || Date.now() - (spec.at || 0) < S.JOB_HOURS * 3600000)) {
        const files = spec.files ? { progress: true, downloads: ankamon.ui.Jobs.BACKUP_URL } : {};
        return ankamon.ui.Jobs.show(Number(spec.id), String(spec.caption || "Görev çıktısı"), Object.assign({ restored: true }, files));
      }
      if ((spec.t === "terminal" || spec.t === "screen") && Array.isArray(spec.ids)) {
        return this.__reconnect(spec);
      }
      return null;
    },

    /** Kopmuş terminalin ya da uzak ekranın yerini tutan pencere. */
    __reconnect(spec) {
      const what = spec.t === "terminal" ? "Terminal bağlantısı" : "Ekran bağlantısı";
      const caption = String(spec.caption || what);
      const win = ankamon.ui.Dialog.window(caption, 520, { maximizable: true });
      win.set({ modal: false });
      win.setUserData("ankamon.restore", { t: spec.t, ids: spec.ids, caption });
      win.setUserData("ankamon.icon", spec.t === "terminal" ? "terminal2" : "deviceDesktop");
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(14, "middle"));
      box.add(new qx.ui.basic.Label(`${what} sayfa yenilenirken kapandı.<br>Yarım kalan komut varsa cihazda sürüyor olabilir.`)
        .set({ rich: true, wrap: true, textAlign: "center", alignX: "center" }));
      const button = new qx.ui.form.Button("Yeniden bağlan").set({ allowGrowX: false, alignX: "center" });
      button.addListener("execute", async () => {
        try {
          const want = new Set(spec.ids.map(Number));
          const devices = (await ankamon.io.Api.get("/devices")).devices.filter(d => want.has(d.id));
          if (!devices.length) {
            ankamon.ui.Dialog.alert("Bu cihaz artık yok ya da görme yetkiniz kalktı.", caption);
            return;
          }
          win.close();
          const Ops = ankamon.ui.DeviceOps;
          if (spec.t === "screen") {
            Ops.screen(devices, this.__user);
          } else if (devices.length > 1) {
            Ops.webshellMulti(devices);
          } else {
            Ops.webshell(devices[0]);
          }
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        }
      });
      box.add(button);
      win.add(box, { flex: 1 });
      return win;
    }
  }
});
