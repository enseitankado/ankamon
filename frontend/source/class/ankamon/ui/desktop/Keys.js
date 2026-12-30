/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Masaüstü kısayolları. Terminal, uzak ekran ve dosya yöneticisi kendi çerçevelerinde (iframe) çalışır ve bütün tuşları yutar; bu yüzden
 * odak bir çerçeveye geçince o çerçevenin de tuşları izlenir (iç içe olanlar dahil) ve masaüstünün kısayolu oraya iletilmez.
 */
qx.Class.define("ankamon.ui.desktop.Keys", {
  type: "static",

  statics: {
    HELP: [
      ["Alt + Shift + M", "Başlat menüsü (terminal dışında Ctrl + S de açar)"],
      ["Alt + Shift + Z", "Pencereler arasında geç: basılı tutun, Z'ye bastıkça ilerler, bırakınca açılır"],
      ["Alt + Shift + D", "Masaüstünü göster, yeniden basınca pencereleri geri getir"],
      ["Alt + Shift + ← →", "Pencereyi ekranın sol ya da sağ yarısına yasla"],
      ["Alt + Shift + ↑ ↓", "Pencereyi ekrana kapla · eski boyutuna döndür, bir daha basınca küçült"],
      ["Alt + Shift + W", "Pencere listesi"],
      ["Alt + Shift + G", "Görev çubuğuna geç: ← → gezer, Enter açar, Shift + F10 menüyü açar, Esc döner"],
      ["Ok tuşları, Enter", "Masaüstü simgelerinde gezin, aç"],
      ["Esc", "Ayrıntı penceresini ya da menüyü kapat (sayfa, terminal ve uzak ekran pencerelerini kapatmaz)"]
    ],

    __desktop: null,
    __cycle: null,
    __swallow: null,

    start(desktop) {
      this.__desktop = desktop;
      this.__down = this.__down || (e => this.__onDown(e));
      this.__up = this.__up || (e => this.__onUp(e));
      this.__blur = this.__blur || (() => setTimeout(() => this.__follow(document), 0));
      window.addEventListener("keydown", this.__down, true);
      window.addEventListener("keyup", this.__up, true);
      window.addEventListener("blur", this.__blur);
      this.__focusin = this.__focusin || (e => this.__note(e.target));
      document.addEventListener("focusin", this.__focusin, true);
    },

    /** Pencerede en son odaklanan öğe: pencere yeniden öne gelince klavye oraya döner (bkz. Desktop.__focusInto). */
    __note(el) {
      const widget = el instanceof HTMLElement && el.tagName !== "IFRAME" ? qx.ui.core.Widget.getWidgetByElement(el) : null;
      const win = widget && ankamon.ui.desktop.Cover.windowOf(widget);
      win && win.setUserData("ankamon.lastFocus", el);
    },

    stop() {
      this.__endCycle(false);
      this.__desktop = null;
      window.removeEventListener("keydown", this.__down, true);
      window.removeEventListener("keyup", this.__up, true);
      window.removeEventListener("blur", this.__blur);
      document.removeEventListener("focusin", this.__focusin, true);
    },

    __focusin: null,
    __down: null,
    __up: null,
    __blur: null,

    /** Odak bir çerçeveye geçti: aynı kaynaktansa onun tuşları da izlenir. */
    __follow(doc) {
      const frame = doc.activeElement;
      if (!this.__desktop || !frame || frame.tagName !== "IFRAME") {
        // Odak tarayıcının dışına gitti: açık geçiş listesi kalmasın.
        document.hasFocus() || this.__endCycle(false);
        return;
      }
      if (doc === document) {
        const win = ankamon.ui.winfleet.WinFleetTracker.list().find(w => w.getContentElement().getDomElement() && w.getContentElement().getDomElement().contains(frame));
        win && win.setUserData("ankamon.lastFrame", frame);
      }
      this.__attach(frame);
    },

    __attach(frame) {
      let win = null;
      try {
        win = frame.contentWindow;
        if (!win || !win.document || win.ankamonKeys) {
          return;
        }
        win.ankamonKeys = true;
      } catch (e) {
        return; // başka kaynaktan çerçeve
      }
      win.addEventListener("keydown", e => this.__onDown(e, win), true);
      win.addEventListener("keyup", e => this.__onUp(e), true);
      win.addEventListener("blur", () => setTimeout(() => {
        try {
          this.__follow(win.document);
        } catch (e) {
          // çerçeve bu arada kapandı
        }
      }, 0));
      if (!frame.ankamonKeys) {
        frame.ankamonKeys = true;
        frame.addEventListener("load", () => this.__attach(frame)); // içerik yenilenince pencere nesnesi sıfırlanır
      }
      this.__follow(win.document);
    },

    __take(e) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.__swallow = e.code;
    },

    __onDown(e, frame) {
      const D = this.__desktop;
      if (!D || D.isDisposed() || ankamon.ui.desktop.Keys.locked()) {
        return;
      }
      if (this.__cycle && e.key === "Escape") {
        this.__take(e);
        this.__endCycle(false);
        this.__refocus();
        return;
      }
      if (!frame && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (/^[a-z]$/i.test(e.key) ? /^s$/i.test(e.key) : e.code === "KeyS")) {
        this.__take(e);
        D.toggleStart();
        return;
      }
      if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) {
        return;
      }
      const A = ankamon.ui.desktop.WindowArea;
      const active = qx.core.Init.getApplication().getRoot().getActiveWindow();
      const win = active && !active.isDisposed() && active.isVisible() && !active.isModal() ? active : null;
      const snap = where => win && win.getAllowMaximize() && win.getResizableRight() && A.snap(win, where);
      // Harf tuşun yerinden değil kendisinden bilinir: F klavyede M, Q klavyedeki K'nin yerindedir. (Mac'te Alt harfi değiştirir: yerine bakılır.)
      const key = /^[a-z]$/i.test(e.key) ? `Key${e.key.toUpperCase()}` : e.code;
      const run = {
        KeyM: () => D.toggleStart(),
        KeyD: () => D.toggleDesktop(),
        KeyZ: () => this.__step(),
        KeyG: () => D.focusBar(),
        KeyW: frame || e.code !== "KeyW" ? () => ankamon.ui.winfleet.WinFleetManager.toggle() : null, // asıl belgede WinFleetTracker dinler
        ArrowLeft: () => snap("left"),
        ArrowRight: () => snap("right"),
        ArrowUp: () => snap("max"),
        ArrowDown: () => {
          if (win && A.isPinned(win)) {
            A.unsnap(win);
          } else if (win && win.getAllowMinimize()) {
            win.minimize();
          }
        }
      }[key];
      if (run) {
        this.__take(e);
        if (frame) {
          window.focus(); // menü ve liste tuşları bundan sonra asıl belgeye gelsin
        }
        run();
        if (frame && key.startsWith("Arrow")) {
          this.__refocus(); // odak yukarıda çerçeveden alındı; Başlat, liste ve görev çubuğu kendisi alır, yaslanan terminale geri verilir
        }
      }
    },

    __refocus() {
      const win = qx.core.Init.getApplication().getRoot().getActiveWindow();
      win && this.__desktop.focusSoon(win, true);
    },

    __onUp(e) {
      if (this.__swallow === e.code) {
        this.__swallow = null;
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      if (this.__cycle && (e.key === "Alt" || e.key === "Shift")) {
        this.__endCycle(true);
      }
    },

    /** Kilit ekranı açıkken kısayol yok. */
    locked() {
      return ankamon.ui.profile.IdleLock.isLocked();
    },

    // ---- pencere geçişi ----

    __step() {
      if (!this.__cycle) {
        const wins = this.__desktop.windowsByUse().slice(0, 20);
        if (wins.length < 1 || this.__desktop.blockedByModal()) {
          return;
        }
        const el = document.createElement("div");
        el.className = "ankd ankd-cycle";
        el.setAttribute("role", "listbox");
        el.setAttribute("aria-label", "Pencereler");
        const T = ankamon.ui.desktop.TaskBar;
        el.innerHTML = wins.map(win => `<div class="ankd-row" role="option">${ankamon.ui.IconSet.svg(T.iconOf(win), 18)}<span class="x">${
          qx.bom.String.escape(T.labelOf(win))}</span>${win.isVisible() ? "" : '<span class="c">küçültülmüş</span>'}</div>`).join("");
        this.__desktop.addLayer(el);
        const active = qx.core.Init.getApplication().getRoot().getActiveWindow();
        this.__cycle = { wins, el, at: wins[0] === active && wins[0].isVisible() ? 0 : -1 };
        [...el.children].forEach((row, i) => row.addEventListener("click", () => {
          this.__cycle && (this.__cycle.at = i);
          this.__endCycle(true);
        }));
      }
      const c = this.__cycle;
      c.at = (c.at + 1) % c.wins.length;
      [...c.el.children].forEach((row, i) => {
        row.classList.toggle("cur", i === c.at);
        row.setAttribute("aria-selected", String(i === c.at));
      });
      c.el.children[c.at].scrollIntoView({ block: "nearest" });
    },

    __endCycle(open) {
      const c = this.__cycle;
      this.__cycle = null;
      if (!c) {
        return;
      }
      c.el.remove();
      const win = c.wins[c.at];
      if (open && win && !win.isDisposed()) {
        this.__desktop.show(win);
      }
    },

    showHelp() {
      const esc = qx.bom.String.escape;
      ankamon.ui.Dialog.alert(`<table style="border-spacing:0 7px">${this.HELP.map(([key, text]) =>
        `<tr><td style="white-space:nowrap;padding-right:18px"><b>${esc(key)}</b></td><td>${esc(text)}</td></tr>`).join("")}</table>`, "Klavye kısayolları", { html: true });
    }
  }
});
