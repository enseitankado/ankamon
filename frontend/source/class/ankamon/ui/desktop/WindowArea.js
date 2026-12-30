/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Masaüstü modunda pencerelerin yerleşimi: kenara yapıştırma, ekrana sığdırma, yapışık/kaplı pencereyi başlığından çekip ayırma.
 *
 * Yapışık pencerenin yeri piksel olarak değil ORANLA saklanır (userData "ankamon.snap" = [x, y, genişlik, yükseklik], 0…1): tarayıcı boyu
 * değişince (dizüstü projeksiyona bağlandı) yarım pencere yarım kalır. Serbest pencere yeni alana sığdırılır. Yapıştırılmadan ya da
 * kaplanmadan önceki yer "ankamon.normal"dadır. Kaplı pencerenin görev çubuğunu örtmemesi ek kod istemez: kök bileşenin alt dolgusu
 * çubuğun yüksekliğidir (ui.desktop.Desktop), qx "edge: 0"ı ondan sayar.
 *
 * qx sınıfına yapılan ekler yalnız masaüstü modunda çalışır; Standart modda pencereler eskisi gibidir.
 */
qx.Class.define("ankamon.ui.desktop.WindowArea", {
  type: "static",

  statics: {
    SNAPS: {
      left: [0, 0, 0.5, 1], right: [0.5, 0, 0.5, 1],
      tl: [0, 0, 0.5, 0.5], tr: [0.5, 0, 0.5, 0.5], bl: [0, 0.5, 0.5, 0.5], br: [0.5, 0.5, 0.5, 0.5]
    },
    /** Sürüklenen pencerenin yapışması için imlecin kenara uzaklığı (px). */
    EDGE: 12,
    /** Yapışık/kaplı pencere başlığından bu kadar çekilince ayrılır. */
    PULL: 10,
    /** Pencerenin sürüklenince ekranda kalması gereken eni (başlığından yeniden tutulabilsin). */
    KEEP: 120,
    /** Bu genişlikten dar ekranda sayfa pencereleri kaplı açılır; ikincisinden dar ekranda simgelerin sağını doldurur. */
    NARROW: 1000,
    MEDIUM: 1440,

    __installed: false,
    __preview: null,
    __drag: null,

    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const self = this;
      const on = () => ankamon.ui.desktop.Mode.isDesktop();
      const proto = qx.ui.window.Window.prototype;
      const { _onMovePointerDown: down, _onMovePointerMove: move, _onMovePointerUp: up } = proto;
      proto._onMovePointerDown = function(e) {
        if (!on() || !this.getMovable()) {
          down.call(this, e);
          return;
        }
        const at = { x: e.getDocumentLeft(), y: e.getDocumentTop() };
        if (this.isMaximized() || this.getUserData("ankamon.snap")) {
          self.__waitPull(this, at, down);
          return;
        }
        self.__drag = { win: this, from: at, zone: null };
        down.call(this, e);
      };
      proto._onMovePointerMove = function(e) {
        move.call(this, e);
        if (on() && this.hasState("move")) {
          self.__dragMove(this, e.getDocumentLeft(), e.getDocumentTop());
        }
      };
      proto._onMovePointerUp = function(e) {
        const moving = on() && this.hasState("move");
        up.call(this, e);
        if (moving) {
          self.__dragEnd(this, e.getDocumentLeft(), e.getDocumentTop());
        }
      };
      // Pencere düğmelerine çift tık: ikinci tık altta kalan pencereye geçmesin (ui.desktop.Shield).
      ["_onMinimizeButtonTap", "_onRestoreButtonTap", "_onMaximizeButtonTap", "_onCloseButtonTap"].forEach(name => {
        const run = proto[name];
        proto[name] = function(e) {
          if (on()) {
            ankamon.ui.desktop.Shield.arm();
          }
          run.call(this, e);
        };
      });
      const root = qx.core.Init.getApplication().getRoot();
      root.addListener("windowAdded", e => this.__watch(e.getData()));
      root.addListener("resize", () => on() && this.relayout());
    },

    area() {
      return ankamon.ui.winfleet.WinFleetTracker.workArea();
    },

    __watch(win) {
      if (win.getUserData("ankamon.area")) {
        return;
      }
      win.setUserData("ankamon.area", true);
      const on = () => ankamon.ui.desktop.Mode.isDesktop() && !win.isDisposed();
      const touched = () => on() && ankamon.ui.desktop.Cover.schedule();
      win.addListener("move", touched);
      win.addListener("changeVisibility", touched);
      win.addListener("changeActive", e => {
        touched();
        if (on()) {
          win.getContentElement()[e.getData() ? "addClass" : "removeClass"]("ank-win-on");
        }
      });
      win.addListener("resize", () => {
        touched();
        // Kullanıcı yapışık pencereyi boyutlandırdı: artık serbesttir.
        const snap = win.getUserData("ankamon.snap");
        if (on() && snap && !win.isMaximized()) {
          const want = this.__rect(snap);
          const b = win.getBounds();
          if (b && (Math.abs(b.width - want.width) > 3 || Math.abs(b.height - want.height) > 3)) {
            win.setUserData("ankamon.snap", null);
          }
        }
      });
      win.addListener("beforeMaximize", () => on() && this.__rememberNormal(win));
      win.addListener("beforeRestore", () => win.setUserData("ankamon.wasMax", win.isVisible() && win.isMaximized()));
      win.addListener("restore", () => {
        if (!on() || !win.getUserData("ankamon.wasMax")) {
          return;
        }
        // Kaplanmadan önce yapışıksa yine oraya, değilse kendi yerine.
        const snap = win.getUserData("ankamon.snap");
        if (snap) {
          this.pin(win, snap);
        } else {
          this.__applyNormal(win);
        }
      });
      win.addListener("appear", () => qx.event.Timer.once(() => on() && win.isVisible() && this.fit(win), this, 0));
      const bar = win.getChildControl("captionbar");
      bar.addListener("contextmenu", e => {
        if (on()) {
          ankamon.ui.desktop.WindowMenu.open(win, e);
          e.stop();
        }
      });
    },

    /** Oranlı yerin piksel karşılığı. */
    __rect([x, y, w, h]) {
      const a = this.area();
      const left = Math.round(a.left + x * a.width);
      const top = Math.round(a.top + y * a.height);
      return { left, top, width: Math.round(a.left + (x + w) * a.width) - left, height: Math.round(a.top + (y + h) * a.height) - top };
    },

    __rememberNormal(win) {
      const b = win.getBounds();
      if (b && !win.isMaximized() && !win.getUserData("ankamon.snap") && !win.getUserData("ankamon.holdNormal")) {
        win.setUserData("ankamon.normal", { left: b.left, top: b.top, width: b.width, height: b.height });
      }
    },

    __applyNormal(win) {
      const n = win.getUserData("ankamon.normal");
      if (n) {
        ankamon.ui.winfleet.WinFleetOps.place(win, n.left, n.top, n.width, n.height);
        this.fit(win);
      }
    },

    /** Pencereyi oranlı yere koyar ve orada tutar. @param rel {Number[]} [x, y, genişlik, yükseklik] 0…1 */
    pin(win, rel) {
      this.__rememberNormal(win);
      win.setUserData("ankamon.snap", null);
      const r = this.__rect(rel);
      ankamon.ui.winfleet.WinFleetOps.place(win, r.left, r.top, r.width, r.height);
      win.setUserData("ankamon.snap", rel);
      ankamon.ui.desktop.Cover.schedule();
    },

    /** @param where {String} SNAPS anahtarı ya da "max" */
    snap(win, where) {
      if (!win.isVisible()) {
        this.restore(win);
      }
      if (where === "max") {
        win.maximize();
        return;
      }
      if (win.isMaximized()) {
        win.setUserData("ankamon.snap", null);
        win.restore();
        qx.ui.core.queue.Manager.flush();
      }
      this.pin(win, this.SNAPS[where]);
    },

    /** Kaplı ya da yapışık pencere önceki boyutuna döner. */
    unsnap(win) {
      if (win.isMaximized()) {
        win.restore();
      } else if (win.getUserData("ankamon.snap")) {
        win.setUserData("ankamon.snap", null);
        this.__applyNormal(win);
      }
    },

    isPinned(win) {
      return win.isMaximized() || !!win.getUserData("ankamon.snap");
    },

    /** Küçültülmüş pencereyi küçültülmeden önceki hâline getirir (kaplıysa kaplı; önceki boyutu unutulmaz). */
    restore(win) {
      if (win.isVisible()) {
        return;
      }
      win.setUserData("ankamon.holdNormal", true);
      win.restore();
      if (win.getUserData("ankamon.dock.maximized")) {
        win.maximize();
      }
      win.setUserData("ankamon.holdNormal", null);
    },

    /** Serbest pencere alana sığdırılır: büyükse küçülür, dışarıdaysa içeri alınır. */
    fit(win) {
      const b = win.getBounds();
      if (!b || win.isMaximized() || win.getUserData("ankamon.snap")) {
        return;
      }
      const a = this.area();
      const width = Math.min(b.width, a.width);
      const height = Math.min(b.height, a.height);
      const left = Math.max(a.left, Math.min(b.left, a.left + a.width - width));
      const top = Math.max(a.top, Math.min(b.top, a.top + a.height - height));
      const smaller = (width < b.width && win.getResizableRight()) || (height < b.height && win.getResizableRight());
      if (smaller) {
        ankamon.ui.winfleet.WinFleetOps.place(win, left, top, width, height);
      } else if (left !== b.left || top !== b.top) {
        win.moveTo(left, top);
      }
    },

    /** Tarayıcı penceresi ya da çubuk değişti: yapışıklar oranıyla, serbestler sığdırılarak yeniden yerleşir. */
    relayout() {
      ankamon.ui.winfleet.WinFleetTracker.list().filter(w => w.isVisible()).forEach(win => {
        const snap = win.getUserData("ankamon.snap");
        if (snap && !win.isMaximized()) {
          this.pin(win, snap);
        } else {
          this.fit(win);
        }
      });
      ankamon.ui.desktop.Cover.schedule();
    },

    /**
     * Yeni sayfa penceresinin yeri. Dar ekranda kaplı; dizüstünde simgelerin (en çok ilk iki sütun) sağındaki bütün alan; geniş ekranda
     * alanın %80'i, açık pencere sayısınca basamaklı.
     * @param icons {Integer} simge sütunlarının kapladığı en
     * @param nth {Integer} kaçıncı sayfa penceresi
     */
    placeNew(win, icons, nth) {
      const a = this.area();
      if (a.width < this.NARROW) {
        const width = Math.round(a.width * 0.9);
        win.set({ width, height: Math.round(a.height * 0.9) });
        win.moveTo(Math.round((a.width - width) / 2), Math.round(a.height * 0.05));
        win.setUserData("ankamon.openMax", true);
        return;
      }
      if (a.width < this.MEDIUM) {
        win.set({ width: a.width - icons - 8, height: a.height - 16 });
        win.moveTo(icons, 8);
        return;
      }
      const width = Math.min(1400, Math.round(a.width * 0.8), a.width - icons - 8);
      const height = Math.min(900, Math.round(a.height * 0.86));
      const step = 32 * (nth % 6);
      win.set({ width, height });
      win.moveTo(Math.min(icons + 16 + step, a.width - width), Math.min(18 + step, Math.max(0, a.height - height)));
    },

    // ---- sürükleme ----

    /** Yapışık/kaplı pencerenin başlığına basıldı: PULL kadar çekilince eski boyutuyla imlecin altına gelir ve sürüklenir. */
    __waitPull(win, at, down) {
      const stop = () => ["pointermove", "pointerup", "pointercancel"].forEach(t => window.removeEventListener(t, onEvent, true));
      const onEvent = e => {
        if (e.type !== "pointermove") {
          stop();
          return;
        }
        if (win.isDisposed() || Math.abs(e.clientX - at.x) + Math.abs(e.clientY - at.y) < this.PULL) {
          return;
        }
        stop();
        const old = win.getBounds();
        const back = { max: win.isMaximized(), snap: win.getUserData("ankamon.snap") };
        const ratio = old && old.width ? (at.x - old.left) / old.width : 0.5;
        const n = win.getUserData("ankamon.normal") || { width: Math.round(this.area().width * 0.7), height: Math.round(this.area().height * 0.7) };
        win.setUserData("ankamon.snap", null);
        if (win.isMaximized()) {
          win.setUserData("ankamon.normal", null); // yer imlece göre verilecek
          win.restore();
        }
        const left = Math.round(e.clientX - ratio * n.width);
        const top = Math.max(0, Math.round(e.clientY - 14));
        ankamon.ui.winfleet.WinFleetOps.place(win, left, top, n.width, n.height);
        qx.ui.core.queue.Manager.flush();
        this.__drag = { win, from: at, zone: null, back, normal: n };
        down.call(win, { getDocumentLeft: () => e.clientX, getDocumentTop: () => e.clientY, isLeftPressed: () => true, stop() {}, stopPropagation() {} });
      };
      ["pointermove", "pointerup", "pointercancel"].forEach(t => window.addEventListener(t, onEvent, true));
    },

    __zoneAt(win, x, y) {
      if (!win.getResizableRight() || !win.getAllowMaximize()) {
        return null;
      }
      const a = this.area();
      const E = this.EDGE;
      const side = x <= a.left + E ? "l" : x >= a.left + a.width - E - 1 ? "r" : "";
      if (side) {
        return y < a.top + a.height * 0.22 ? "t" + side : y > a.top + a.height * 0.78 ? "b" + side : side === "l" ? "left" : "right";
      }
      return y <= a.top + 4 ? "max" : null;
    },

    __dragMove(win, x, y) {
      const drag = this.__drag;
      if (!drag || drag.win !== win) {
        return;
      }
      const far = Math.abs(x - drag.from.x) + Math.abs(y - drag.from.y) > 24;
      drag.zone = far ? this.__zoneAt(win, x, y) : null;
      this.__showPreview(drag.zone, win);
    },

    __dragEnd(win, x, y) {
      const drag = this.__drag;
      this.__drag = null;
      this.__showPreview(null);
      if (!drag || drag.win !== win || win.isDisposed()) {
        return;
      }
      if (Math.abs(x - drag.from.x) + Math.abs(y - drag.from.y) < 3) {
        // Esc ile vazgeçildi (ui.WindowFocus pencereyi basıldığı yere döndürür): yapışıksa yine yapışır.
        if (drag.back) {
          win.setUserData("ankamon.normal", drag.normal);
          win.setUserData("ankamon.holdNormal", true);
          if (drag.back.max) {
            win.maximize();
          } else {
            this.pin(win, drag.back.snap);
          }
          win.setUserData("ankamon.holdNormal", null);
        }
        return;
      }
      qx.ui.core.queue.Manager.flush();
      if (drag.zone) {
        // Sürüklenmeden önceki yer «önceki boyut» olsun (kenara yapıştığı an değil).
        const b = win.getBounds();
        win.setUserData("ankamon.normal", drag.normal
          ? { left: Math.max(0, b.left), top: Math.max(0, b.top), width: drag.normal.width, height: drag.normal.height }
          : { left: Math.max(0, b.left), top: Math.max(0, b.top), width: b.width, height: b.height });
        win.setUserData("ankamon.holdNormal", true);
        this.snap(win, drag.zone);
        win.setUserData("ankamon.holdNormal", null);
        return;
      }
      // Başlığı her zaman yeniden tutulabilsin.
      const a = this.area();
      const b = win.getBounds();
      const left = Math.max(a.left - b.width + this.KEEP, Math.min(b.left, a.left + a.width - this.KEEP));
      const top = Math.max(a.top, Math.min(b.top, a.top + a.height - 32));
      if (left !== b.left || top !== b.top) {
        win.moveTo(left, top);
      }
    },

    /** Bırakılınca pencerenin geleceği yer, yarı saydam. */
    __showPreview(zone, win) {
      if (!zone) {
        if (this.__preview) {
          this.__preview.remove();
          this.__preview = null;
        }
        return;
      }
      const el = this.__preview || (this.__preview = document.body.appendChild(Object.assign(document.createElement("div"), { className: "ankd-snap" })));
      const r = this.__rect(zone === "max" ? [0, 0, 1, 1] : this.SNAPS[zone]);
      el.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;z-index:${(win.getZIndex() || 1e5) - 1}`;
    }
  }
});
