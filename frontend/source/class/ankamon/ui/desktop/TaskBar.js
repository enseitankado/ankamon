/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Masaüstü modunun görev çubuğu: Başlat | Masaüstü | sabitlenenler | pencere düğmeleri | Pencereler (n) | eklentilerin iş göstergeleri |
 * Sağlık | Sunucu | saat. Hiçbir pencere çubuğu örtmez (ui.desktop.Desktop kökün alt dolgusunu çubuk kadar yapar).
 *
 * Yer daralınca sırayla: Masaüstü, Pencereler ve Sunucu yazıları simgeye iner; düğmeler daralır; türe göre toplanır («Terminal (12)»);
 * yine sığmayan tür «Pencereler (n)»de kalır. Etkin pencerenin düğmesi en son gider. Adlar ortadan kısalır («B Bl…Arge 1»): sonu farklı
 * iki tahta karışmasın.
 */
qx.Class.define("ankamon.ui.desktop.TaskBar", {
  extend: qx.ui.container.Composite,

  /**
   * @param desktop {ankamon.ui.desktop.Desktop}
   * @param statusBar {ankamon.ui.StatusBar} sunucu panelleri, eklenti göstergeleri ve saat ondan gelir
   */
  construct(desktop, statusBar) {
    super(new qx.ui.layout.HBox(0));
    this.__desktop = desktop;
    this.__statusBar = statusBar;
    const colors = ankamon.ui.desktop.Look.colors();
    this.set({
      height: ankamon.ui.desktop.Mode.barHeight(), backgroundColor: colors.bar,
      decorator: new qx.ui.decoration.Decorator().set({ widthTop: 1, color: colors.line })
    });
    this.getContentElement().addClass("ankamon-statusbar"); // ekran yayılınca gizlenir (bkz. ui.devices.ScreenFrame.spread)
    this.__left = this.__strip("ankd ankd-bar", { flex: 1 }, "Pencereler");
    const middle = new qx.ui.container.Composite(new qx.ui.layout.HBox(2).set({ alignY: "middle" })).set({ paddingLeft: 6, backgroundColor: "transparent" });
    statusBar.indicatorLabels().forEach(label => middle.add(label.set({ textColor: colors.fg })));
    this.add(middle);
    this.__right = this.__strip("ankd ankd-right", {}, "Göstergeler");
    this.__clock = statusBar.clockLabel();
    this.add(new qx.ui.container.Composite(new qx.ui.layout.HBox().set({ alignY: "middle" })).set({ paddingRight: 10, paddingLeft: 4, backgroundColor: "transparent" }));
    this.getChildren()[3].add(this.__clock.set({ textColor: colors.fg, font: "default", marginLeft: 0 }));

    this.__popup = new qx.ui.popup.Popup(new qx.ui.layout.VBox()).set({
      autoHide: true, position: "top-right", offset: [0, 0, 6, 0], backgroundColor: "surface", padding: 4,
      decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: colors.line, radius: 8 })
    });
    this.__popup.add(statusBar.set({ decorator: null, backgroundColor: "surface" }));
    this.__popup.addListener("changeVisibility", () => {
      statusBar.setQuiet(!this.__popup.isVisible());
      this.renderRight();
    });
    statusBar.setQuiet(true);
    statusBar.addListener("changeServerState", e => {
      const text = JSON.stringify(e.getData());
      if (text !== JSON.stringify(this.__server)) {
        this.__server = e.getData();
        this.renderRight();
      }
    });

    // Klavye: çubuk tek Tab durağıdır (Alt+Shift+G ile de gelinir), düğmeler arasında oklarla gezilir.
    this.setFocusable(true);
    this.addListener("keypress", this.__onKey, this);
    this.addListener("focusin", () => this.__mark());
    this.addListener("focusout", () => {
      this.__keys = false;
      this.__mark();
    });

    this.__later = new qx.util.DeferredCall(() => this.render(), this);
    this.addListener("resize", () => this.schedule());
    const redraw = () => this.schedule();
    this.__subs = [ankamon.ui.winfleet.WinFleetTracker.CHANGED, ankamon.ui.desktop.TaskBar.PROGRESS].map(name => {
      qx.event.message.Bus.subscribe(name, redraw);
      return () => qx.event.message.Bus.unsubscribe(name, redraw);
    });
    const root = qx.core.Init.getApplication().getRoot();
    const id = root.addListener("changeActiveWindow", redraw);
    this.__subs.push(() => root.removeListenerById(id));
    this.addListenerOnce("appear", () => {
      this.render();
      this.renderRight();
    });
  },

  destruct() {
    this.__subs.forEach(off => off());
    this.__popup.dispose();
    window.removeEventListener("pointerup", this.__onRelease, true);
  },

  statics: {
    /** Bir pencerenin iş ilerlemesi değişti (userData "ankamon.progress" = {done, total, failed, over, seen}). */
    PROGRESS: "ankamon.desktop.progress",
    MIN_TASK: 112,
    MAX_PINS: 6,

    /** Pencereye iş ilerlemesi yazar (ui.Jobs); masaüstünde görev düğmesinde görünür. */
    progress(win, state) {
      win.setUserData("ankamon.progress", state);
      qx.event.message.Bus.dispatchByName(this.PROGRESS, win);
    },

    /** Pencerenin düğmedeki adı: ayırt edici kısım önde («tahta-07 · Web terminal», «Sensörler · Akıllı Tahtalar»). */
    labelOf(win) {
      const caption = String(win.getCaption() || "Pencere").replace(/<[^>]+>/g, "");
      if (win.getUserData("ankamon.page")) {
        return caption;
      }
      const m = /^(.{3,40}?)\s+[—–]\s+(.+)$/.exec(caption);
      return m ? `${m[2]} · ${m[1]}` : caption;
    },

    iconOf(win) {
      const own = win.getUserData("ankamon.icon");
      if (own) {
        return own;
      }
      const live = win.getUserData("ankamon.live");
      const text = String(win.getCaption() || "").toLocaleLowerCase("tr");
      return live === "terminal" ? "terminal2" : live === "screen" ? "deviceDesktop" : win.getUserData("ankamon.progress") ? "task"
        : /dosya/.test(text) ? "folder" : /sil|kaldır|emin/.test(text) ? "warning" : /ekle|düzenle|ayrıntı/.test(text) ? "edit" : "window";
    }
  },

  events: {},

  members: {
    __desktop: null,
    __statusBar: null,
    __left: null,
    __right: null,
    __clock: null,
    __popup: null,
    __later: null,
    __subs: null,
    __server: null,
    __pressed: false,
    __again: false,
    __active: null,
    __popupAtPress: false,
    __groups: null,
    __keys: false,
    __at: 0,

    /** DOM ile çizilen şerit; qx yerleşiminde tek bileşen. */
    __strip(className, options, name) {
      const w = new qx.ui.core.Widget().set({ minWidth: 0, backgroundColor: "transparent" }); // kimi tema her bileşene sayfa zeminini verir
      const el = document.createElement("div");
      el.className = className;
      el.setAttribute("role", "toolbar");
      el.setAttribute("aria-label", name);
      w.addListenerOnce("appear", () => w.getContentElement().getDomElement().appendChild(el));
      // Çubuğa basmak pencerenin odağını (dolayısıyla etkinliğini) almaz; basılıyken çizim tıkı kaybettirirdi.
      el.addEventListener("mousedown", e => e.preventDefault());
      el.addEventListener("pointerdown", () => {
        this.__pressed = true;
        this.__active = this.__activeWindow();
        this.__popupAtPress = this.__popup.isVisible();
      });
      if (!this.__onRelease) {
        this.__onRelease = () => setTimeout(() => {
          if (this.__pressed && !this.isDisposed()) {
            this.__pressed = false;
            if (this.__again) {
              this.__again = false;
              this.schedule();
            }
          }
        }, 0);
        window.addEventListener("pointerup", this.__onRelease, true);
      }
      el.addEventListener("click", e => {
        const b = e.target.closest("button");
        if (b && b.ankRun && !this.__desktop.blockedByModal()) {
          ankamon.ui.desktop.Shield.arm();
          b.ankRun(e);
        }
      });
      el.addEventListener("contextmenu", e => {
        e.preventDefault();
        const b = e.target.closest("button");
        if (b && b.ankMenu) {
          b.ankMenu(e);
        } else {
          this.__desktop.openWindowsMenu(e);
        }
      });
      this.add(w, options);
      w.ankRoot = el;
      return w;
    },
    __onRelease: null,

    __activeWindow() {
      const win = qx.core.Init.getApplication().getRoot().getActiveWindow();
      return win && !win.isDisposed() && win.isVisible() ? win : null;
    },

    schedule() {
      if (this.__pressed) {
        this.__again = true;
        return;
      }
      this.__later.schedule();
    },

    __button(parent, className, html, tip, run, menu) {
      const b = document.createElement("button");
      b.type = "button";
      b.tabIndex = -1;
      b.className = className;
      b.innerHTML = html;
      b.title = tip;
      b.setAttribute("aria-label", tip.split("\n")[0]);
      b.ankRun = run;
      b.ankMenu = menu;
      parent.appendChild(b);
      return b;
    },

    // ---- klavye ----

    __buttons() {
      return [...this.__left.ankRoot.querySelectorAll("button"), ...this.__right.ankRoot.querySelectorAll("button")];
    },

    /** Klavye çubuğa geçer; imleç öndeki pencerenin düğmesinde başlar. */
    focusKeys() {
      const at = this.__buttons().findIndex(b => b.matches(".ankd-task.on, .ankd-pin.on"));
      this.__at = Math.max(0, at);
      this.focus();
      this.__keys = true;
      this.__mark();
    },

    /** İmleci gösterir; çubuk yeniden çizilince de aynı sırada kalır. */
    __mark() {
      const list = this.__buttons();
      this.__at = Math.max(0, Math.min(list.length - 1, this.__at));
      const dom = this.getContentElement().getDomElement();
      list.forEach((b, i) => {
        b.id = `ankd-bar-${i}`;
        b.classList.toggle("cur", this.__keys && i === this.__at);
      });
      if (dom) {
        dom.setAttribute("role", "group");
        dom.setAttribute("aria-label", "Görev çubuğu");
        dom.setAttribute("aria-activedescendant", `ankd-bar-${this.__at}`);
      }
      [this.__left, this.__right].forEach(w => w.ankRoot.classList.toggle("keys", this.__keys));
    },

    __onKey(e) {
      if (e.getTarget() !== this) {
        return;
      }
      const list = this.__buttons();
      const key = e.getKeyIdentifier();
      const step = { Left: -1, Right: 1, Up: -1, Down: 1, Home: -this.__at, End: list.length - 1 - this.__at }[key];
      const b = list[this.__at];
      if (step !== undefined) {
        this.__at += this.__keys ? step : 0; // ilk ok yalnız imleci gösterir
        this.__keys = true;
        this.__mark();
      } else if (key === "Escape") {
        this.__desktop.focusBack();
      } else if (b && (key === "Enter" || key === "Space" || key === "Apps" || (key === "F10" && e.isShiftPressed()))) {
        const r = b.getBoundingClientRect();
        const at = { clientX: Math.round(r.left + 12), clientY: Math.round(r.top + 4) };
        const menu = key === "Apps" || key === "F10";
        this.__active = null; // klavyeyle seçilen pencere hep öne gelir, küçülmez
        this.__popupAtPress = this.__popup.isVisible();
        menu ? b.ankMenu && b.ankMenu(at) : b.ankRun && !this.__desktop.blockedByModal() && b.ankRun(at);
      } else {
        return;
      }
      e.stop();
    },

    /** Pencere düğmesine tık: arkadaysa öne, öndeyse küçült, küçükse aç. */
    press(win) {
      if (win.isVisible() && this.__active === win) {
        win.minimize();
      } else {
        this.__desktop.show(win);
      }
    },

    __name(text) {
      const esc = qx.bom.String.escape;
      // Sondaki ayırt edici parça («… Arge 1») kırpılmaz: ilk parça kısalır, ikincisi durur.
      const head = text.split(" · ")[0];
      const rest = text.slice(head.length);
      let cut = head.length > 9 ? head.length - Math.min(7, Math.floor(head.length / 2)) : head.length;
      cut += head[cut] === " " ? 1 : 0; // boşluk kısalan parçada kalsın: «Bilgi İ…Sınıfı» arası açılmasın
      return `<span class="n"><i>${esc(head.slice(0, cut))}</i>${cut < head.length ? `<i>${esc(head.slice(cut))}</i>` : ""}</span>` +
        (rest ? `<span class="r" hidden>${esc(rest)}</span>` : "");
    },

    /** İş durumu: «28/41», bitince ✓ ya da !. @return {Map|null} {html, percent, tip} */
    __jobOf(wins) {
      const states = wins.map(w => w.getUserData("ankamon.progress")).filter(p => p && !(p.over && p.seen));
      if (!states.length) {
        return null;
      }
      const running = states.filter(p => !p.over);
      const failed = states.reduce((n, p) => n + (p.failed || 0), 0);
      if (!running.length) {
        return failed ? { html: '<span class="j bad">!</span>', tip: `Bitti, ${failed} cihazda yapılamadı` }
          : { html: '<span class="j ok">✓</span>', tip: "Bitti" };
      }
      const total = running.reduce((n, p) => n + p.total, 0);
      const done = running.reduce((n, p) => n + p.done, 0);
      return { html: `<span class="j${failed ? " bad" : ""}">${failed ? "! " : ""}${done}/${total}</span>`, percent: total ? 100 * done / total : 0,
        tip: `${total} cihazdan ${done} tanesi bitti` + (failed ? `, ${failed} cihazda yapılamadı` : "") };
    },

    render() {
      if (this.isDisposed() || !this.__left.getBounds()) {
        return;
      }
      if (this.__pressed) {
        this.__again = true;
        return;
      }
      const T = ankamon.ui.desktop.TaskBar;
      const D = this.__desktop;
      const svg = (name, size = 18) => ankamon.ui.IconSet.svg(name, size);
      const el = this.__left.ankRoot;
      const active = this.__activeWindow();
      const wins = D.windowsInOrder();
      if (active && active.getUserData("ankamon.progress")) {
        const p = active.getUserData("ankamon.progress");
        p.seen = p.over || p.seen; // sonuca bakıldı
      }
      const width = this.__left.getBounds().width;
      const pins = D.pins();
      const pinKeys = new Set(pins.map(p => p.key));
      const pinned = w => w.getUserData("ankamon.page") && w.getCopy && w.getCopy() === 1 && pinKeys.has(w.getKey());
      const tasks = wins.filter(w => !pinned(w));
      // Yazılı düğmelerle sığıyor mu (Başlat ~92, Masaüstü 112/38, Pencereler 130/64).
      const pinRoom = pins.length * 38 + (pins.length ? 8 : 0);
      const more = wins.length > 1 || D.layouts().length > 0;
      const roomFor = compact => width - 98 - (compact ? 40 : 116) - pinRoom - (more ? (compact ? 66 : 134) : 0) - 14;
      const compact = roomFor(false) < tasks.length * 150;
      const room = roomFor(compact);
      el.innerHTML = "";
      this.__button(el, "ankd-start" + (D.isStartOpen() ? " on" : ""), `${ankamon.ui.Logo.icon(20, "currentColor", true)}<span>Başlat</span>`,
        "Başlat: bütün sayfalar, arama, çıkış (Alt+Shift+M)", () => D.toggleStart());
      this.__button(el, "ankd-desktop" + (D.isDesktopShown() ? " on" : ""), svg("deviceDesktop") + (compact ? "" : "<span>Masaüstü</span>"),
        "Masaüstünü göster: pencereler gizlenir, yeniden basınca geri gelir (Alt+Shift+D)", () => D.toggleDesktop());
      const sep = () => el.appendChild(Object.assign(document.createElement("span"), { className: "ankd-sep" }));
      if (pins.length) {
        sep();
        pins.forEach(entry => {
          const win = wins.find(w => pinned(w) && w.getKey() === entry.key);
          this.__button(el, "ankd-pin" + (win ? " open" : "") + (win && win === active ? " on" : ""), svg(entry.svg),
            entry.text + (win ? "" : " — açmak için tıklayın"), () => (win ? this.press(win) : D.openEntry(entry.key)),
            e => (win ? ankamon.ui.desktop.WindowMenu.open(win, e) : D.openPinMenu(entry.key, e)));
        });
      }
      sep();
      const box = el.appendChild(document.createElement("div"));
      box.className = "ankd-tasks";
      const fits = Math.max(1, Math.floor(room / T.MIN_TASK));
      const groups = this.__fold(tasks, fits, active);
      let shown = groups;
      if (groups.length > fits) {
        const own = groups.find(g => g.wins.includes(active));
        shown = groups.slice(0, fits);
        if (own && !shown.includes(own)) {
          shown[fits - 1] = own;
        }
      }
      shown.forEach(g => this.__task(box, g, active));
      if (more) {
        const job = shown.length < groups.length ? this.__jobOf(groups.filter(g => !shown.includes(g)).flatMap(g => g.wins)) : null;
        this.__button(el, "ankd-more", svg("windows", 17) + `<span>${compact ? wins.length : `Pencereler (${wins.length})`}</span>` + (job ? job.html : ""),
          `${wins.length} pencere açık — listele, döşe, yan yana koy, düzen aç`, e => D.openWindowsMenu(e, true), e => D.openWindowsMenu(e));
      }
      this.__compact = compact;
      this.renderRight();
    },
    __compact: false,

    /**
     * Yalnız sığmayan kadarı toplanır: önce terminal, iş çıktısı gibi türler (kalabalık olan önce), sonra en uzun süredir kullanılmayan
     * sayfalar «Sayfa (n)» düğmesine iner; öndeki pencerenin adı hep görünür. @return {Map[]} {wins, kind?}, açılış sırasıyla
     */
    __fold(tasks, fits, active) {
      const units = tasks.map(w => ({ wins: [w] }));
      const kindOf = w => ankamon.ui.winfleet.WinFleetTracker.kindOf(w);
      const merge = (kind, list) => {
        const at = units.findIndex(u => u.wins.length === 1 && u.wins[0] === list[0]);
        units.splice(at, 1, { kind, wins: list });
        list.slice(1).forEach(w => units.splice(units.findIndex(u => u.wins.length === 1 && u.wins[0] === w), 1));
      };
      const kinds = new Map();
      tasks.forEach(w => kinds.set(kindOf(w), (kinds.get(kindOf(w)) || []).concat([w])));
      const pages = kinds.get("Sayfa") || [];
      kinds.delete("Sayfa");
      [...kinds.entries()].filter(pair => pair[1].length > 1).sort((a, b) => b[1].length - a[1].length).forEach(([kind, list]) => {
        if (units.length > fits) {
          merge(kind, list);
        }
      });
      if (units.length > fits && pages.length > 1) {
        const alone = Math.max(0, fits - (units.length - pages.length) - 1);
        const used = this.__desktop.windowsByUse().filter(w => pages.includes(w)).sort((a, b) => (b === active) - (a === active));
        const own = new Set(used.slice(0, alone));
        merge("Sayfa", pages.filter(w => !own.has(w)));
      }
      return units;
    },

    __task(box, { kind, wins }, active) {
      const T = ankamon.ui.desktop.TaskBar;
      const svg = name => ankamon.ui.IconSet.svg(name, 17);
      const job = this.__jobOf(wins);
      const on = wins.includes(active);
      let b;
      if (wins.length === 1) {
        const win = wins[0];
        const label = T.labelOf(win);
        const hidden = !win.isVisible();
        b = this.__button(box, "ankd-task" + (on ? " on" : "") + (hidden ? " min" : ""), svg(T.iconOf(win)) + this.__name(label) + (job ? job.html : ""),
          label + (hidden ? " — küçültülmüş" : "") + (job ? `\n${job.tip}` : ""), () => this.press(win),
          e => ankamon.ui.desktop.WindowMenu.open(win, e));
        b.setAttribute("aria-pressed", String(on));
      } else {
        const open = e => this.__openGroup(kind, wins, e);
        b = this.__button(box, "ankd-task" + (on ? " on" : ""), svg(T.iconOf(wins[0])) +
          `<span class="n"><i>${qx.bom.String.escape(kind)}</i><i> (${wins.length})</i></span>` + (job ? job.html : ankamon.ui.IconSet.svg("angleUp", 11)),
          `${kind}: ${wins.length} pencere — listelemek için tıklayın` + (job ? `\n${job.tip}` : ""), open, open);
        b.setAttribute("aria-haspopup", "menu");
      }
      if (job && job.percent !== undefined) {
        const p = b.appendChild(document.createElement("span"));
        p.className = "p";
        p.style.width = `${Math.round(job.percent)}%`;
      }
    },

    /** Toplanmış düğmenin menüsü: her pencere kendi iş durumuyla. */
    __openGroup(kind, wins, e) {
      const M = ankamon.ui.desktop.WindowMenu;
      const menu = M.begin();
      wins.filter(w => !w.isDisposed()).slice(0, 25).forEach(win => M.item(menu, this.menuLabel(win), () => this.__desktop.show(win)));
      menu.addSeparator();
      M.item(menu, `${kind} pencerelerini kapat (${wins.length})`, () => ankamon.ui.winfleet.WinFleetOps.close(wins));
      M.openAt(menu, e);
    },

    menuLabel(win) {
      const text = ankamon.ui.desktop.TaskBar.labelOf(win);
      const p = win.getUserData("ankamon.progress");
      const state = !p ? "" : !p.over ? ` — ${p.done}/${p.total}` : p.failed ? " — ! bitti, yapılamayan var" : " — ✓ bitti";
      return (text.length > 60 ? `${text.slice(0, 34)}…${text.slice(-24)}` : text) + state + (win.isVisible() ? "" : " (küçültülmüş)");
    },

    /** Sağ uç: Sağlık (yalnız bulgu varsa) ve Sunucu. */
    renderRight() {
      if (this.isDisposed()) {
        return;
      }
      const D = this.__desktop;
      const svg = name => ankamon.ui.IconSet.svg(name, 17);
      const el = this.__right.ankRoot;
      el.innerHTML = "";
      const health = D.health();
      if (health && health.total) {
        this.__button(el, health.bad ? "bad" : "warn", `${svg("health")}<span>${this.__compact ? health.total : `Sağlık ${health.total}`}</span>`,
          `Sağlık: ${health.tip} — görmek için tıklayın`, () => D.openEntry("anomalies"));
      }
      const s = this.__server;
      const level = !s ? "" : s.bad.length ? "bad" : s.warn.length ? "warn" : "";
      const word = level === "bad" ? "sorun" : level === "warn" ? "dikkat" : "iyi";
      this.__button(el, level, `<span class="ankd-dot"></span>${this.__compact && !level ? "" : `<span>Sunucu: ${word}</span>`}`,
        `Ankamon sunucusu: ${word}` + (level ? `\n${s.bad.concat(s.warn).join("\n")}` : "") + "\nİşlemci, bellek, disk ve ağ için tıklayın", () => this.__togglePopup());
      const width = el.scrollWidth && el.isConnected ? [...el.children].reduce((n, b) => n + b.getBoundingClientRect().width + 2, 4) : 0;
      if (width && Math.abs(width - (this.__right.getWidth() || 0)) > 1) {
        this.__right.setWidth(Math.ceil(width));
      }
      this.__mark();
    },

    __togglePopup() {
      if (this.__popupAtPress) {
        this.__popup.hide();
        return;
      }
      this.__popup.placeToWidget(this.__right, false);
      this.__popup.show();
    }
  }
});
