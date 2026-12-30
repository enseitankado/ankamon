/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Masaüstü modunda pencere menüsü: pencere başlığına ve görev düğmesine sağ tıklayınca aynı menü. Önde herkesin işi (küçült, ekranı kapla,
 * yarıya yasla, kapat), gerisi «Diğer» altında. Sürükleyerek yapılan her yerleşimin buradan tıklanan karşılığı vardır.
 */
qx.Class.define("ankamon.ui.desktop.WindowMenu", {
  type: "static",

  statics: {
    __menus: [],

    /** Bir önceki açılışın menüleri atılır (kapanan pencereye bağlı kalmasınlar). */
    begin() {
      this.__menus.forEach(m => !m.isDisposed() && m.destroy());
      this.__menus = [];
      return this.menu();
    },

    menu() {
      const m = new qx.ui.menu.Menu();
      this.__menus.push(m);
      return m;
    },

    item(menu, label, run, enabled = true) {
      const b = new qx.ui.menu.Button(label).set({ enabled });
      b.addListener("execute", run);
      menu.add(b);
      return b;
    },

    sub(menu, label) {
      const inner = this.menu();
      menu.add(new qx.ui.menu.Button(label, null, null, inner));
      return inner;
    },

    openAt(menu, e) {
      if (typeof e.getDocumentLeft === "function") {
        menu.openAtPointer(e);
      } else {
        menu.openAtPoint({ left: e.clientX, top: e.clientY });
      }
    },

    /** @param e {qx.event.type.Pointer|MouseEvent} sağ tık olayı */
    open(win, e) {
      const A = ankamon.ui.desktop.WindowArea;
      const Ops = ankamon.ui.winfleet.WinFleetOps;
      const menu = this.begin();
      const hidden = !win.isVisible();
      const can = win.getAllowMaximize() && win.getResizableRight();
      if (hidden) {
        this.item(menu, "Geri getir", () => Ops.bringToFront([win]));
      } else {
        this.item(menu, "Küçült", () => win.minimize(), win.getAllowMinimize());
      }
      if (!hidden && A.isPinned(win)) {
        this.item(menu, "Önceki boyut", () => A.unsnap(win));
      }
      if (hidden || !win.isMaximized()) {
        this.item(menu, "Ekranı kapla", () => {
          A.snap(win, "max");
          win.setActive(true);
        }, can);
      }
      const place = (into, label, where) => this.item(into, label, () => {
        A.snap(win, where);
        win.setActive(true);
      }, can);
      place(menu, "Sol yarı", "left");
      place(menu, "Sağ yarı", "right");
      const more = this.sub(menu, "Diğer");
      const corner = this.sub(more, "Köşeye yasla");
      [["Sol üst", "tl"], ["Sağ üst", "tr"], ["Sol alt", "bl"], ["Sağ alt", "br"]].forEach(([label, where]) => place(corner, label, where));
      const size = this.sub(more, "Boyut");
      [["Küçük (900 × 600)", 900, 600], ["Orta (1200 × 760)", 1200, 760], ["Büyük (1500 × 900)", 1500, 900]].forEach(([label, w, h]) =>
        this.item(size, label, () => {
          const a = A.area();
          A.restore(win);
          A.unsnap(win);
          const width = Math.min(w, a.width);
          const height = Math.min(h, a.height);
          win.setUserData("ankamon.snap", null);
          Ops.place(win, a.left + (a.width - width) / 2, a.top + (a.height - height) / 2, width, height);
          win.setActive(true);
        }, win.getResizableRight()));
      const top = new qx.ui.menu.CheckBox("Üstte tut").set({ value: win.getAlwaysOnTop() });
      top.addListener("changeValue", ev => win.setAlwaysOnTop(ev.getData()));
      more.add(top);
      qx.event.message.Bus.dispatchByName(this.EXTEND, { win, menu: more });
      const kind = ankamon.ui.winfleet.WinFleetTracker.kindOf(win);
      const same = ankamon.ui.winfleet.WinFleetTracker.list().filter(w => ankamon.ui.winfleet.WinFleetTracker.kindOf(w) === kind);
      if (same.length > 1) {
        more.addSeparator();
        this.item(more, `${kind} pencerelerini kapat (${same.length})`, () => Ops.close(same));
      }
      menu.addSeparator();
      this.item(menu, "Pencereyi kapat", () => Ops.close([win]), win.getAllowClose());
      this.openAt(menu, e);
    },

    /** Menünün «Diğer» bölümüne pencereye özgü maddeler (ui.desktop.Desktop sayfa pencerelerine ekler). */
    EXTEND: "ankamon.desktop.windowMenu"
  }
});
