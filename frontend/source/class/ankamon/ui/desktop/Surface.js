/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Masaüstü: duvar kâğıdı ve simgeler. Simgeler menü ağacından türer (Genel bakış, Varlıklar, kök varlık grupları, eklenti sayfaları, Sağlık,
 * Ayarlar); kullanıcı sıralar, gizler, Başlat'tan ekler (ui_prefs["desktop.icons"] = {order, hidden, added}). Simgeye tek tık açar.
 *
 * Grup simgesindeki rozet «çevrim içi/toplam», Sağlık'taki acil ve dikkat isteyen bulgu sayısıdır.
 */
qx.Class.define("ankamon.ui.desktop.Surface", {
  extend: qx.ui.core.Widget,

  /** @param desktop {ankamon.ui.desktop.Desktop} */
  construct(desktop) {
    super();
    this.__desktop = desktop;
    this.setFocusable(true);
    this.setSelectable(true);
    const el = this.__root = document.createElement("div");
    el.className = "ankd ankd-desk";
    el.innerHTML = '<div class="ankd-icons" role="presentation"></div>';
    this.__box = el.firstChild;
    this.addListenerOnce("appear", () => {
      const dom = this.getContentElement().getDomElement();
      dom.setAttribute("role", "listbox");
      dom.setAttribute("aria-label", "Masaüstü simgeleri");
      dom.appendChild(el);
      this.__layout();
    });
    this.addListener("resize", () => this.__layout());
    this.addListener("keypress", this.__onKey, this);
    this.addListener("focusout", () => el.classList.remove("keys"));
    el.addEventListener("contextmenu", e => {
      e.preventDefault();
      const icon = e.target.closest(".ankd-icon");
      if (icon) {
        this.__iconMenu(icon.ankKey, e);
      } else {
        desktop.openDesktopMenu(e);
      }
    });
    this.__initDrag();
  },

  statics: {
    KEY: "desktop.icons",
    /** Hep masaüstünde duran çekirdek sayfalar (eklentilerin kök sayfaları da eklenir). */
    CORE: ["dashboard", "network", "anomalies", "settings"]
  },

  members: {
    __desktop: null,
    __root: null,
    __box: null,
    __items: null,
    __cursor: null,
    __rows: 6,

    setWall({ css, dark }) {
      this.__root.style.background = css;
      this.__root.classList.toggle("dark", dark);
      this.__root.classList.toggle("light", !dark);
    },

    __prefs() {
      const saved = this.__desktop.pref(ankamon.ui.desktop.Surface.KEY) || {};
      const list = v => (Array.isArray(v) ? v : []);
      return { order: list(saved.order), hidden: list(saved.hidden), added: list(saved.added) };
    },

    __save(change) {
      const next = Object.assign(this.__prefs(), change);
      const empty = !next.order.length && !next.hidden.length && !next.added.length;
      this.__desktop.setPref(ankamon.ui.desktop.Surface.KEY, empty ? null : next);
      this.render();
    },

    /** Masaüstündeki simgeler sırayla. */
    items() {
      const p = this.__prefs();
      const list = this.__desktop.entries().filter(e => (e.icon && !p.hidden.includes(e.key)) || p.added.includes(e.key));
      return ankamon.ui.Shell.mergeOrder(list, e => e.key, p.order);
    },

    render() {
      const esc = qx.bom.String.escape;
      const size = ankamon.theme.Registry.isTouch() ? 30 : 26;
      this.__items = this.items();
      this.__box.innerHTML = "";
      this.__items.forEach((entry, i) => {
        const b = document.createElement("button");
        b.id = `ankd-icon-${i}`;
        b.setAttribute("role", "option");
        b.type = "button";
        b.className = "ankd-icon";
        b.tabIndex = -1;
        b.ankKey = entry.key;
        const badge = this.__desktop.badge(entry);
        b.title = badge && badge.tip ? `${entry.text}: ${badge.tip}` : entry.text;
        b.setAttribute("aria-label", b.title);
        b.innerHTML = `<span class="t">${ankamon.ui.IconSet.svg(entry.svg, size)}</span><b>${esc(entry.short || entry.text)}</b>` +
          (badge ? `<em class="${badge.level || ""}">${esc(badge.text)}</em>` : "");
        this.__box.appendChild(b);
      });
      this.__mark();
      this.__layout();
    },

    /** Yalnız rozetler (sayı değişti): simgeler yerinde kalır. */
    updateBadges() {
      const shown = this.items().map(e => e.key).join();
      if (!this.__items || shown !== this.__items.map(e => e.key).join()) {
        this.render();
        return;
      }
      this.__items = this.items();
      [...this.__box.children].forEach((b, i) => {
        const entry = this.__items[i];
        const badge = this.__desktop.badge(entry);
        b.title = badge && badge.tip ? `${entry.text}: ${badge.tip}` : entry.text;
        b.setAttribute("aria-label", b.title);
        let em = b.querySelector("em");
        if (!badge) {
          em && em.remove();
          return;
        }
        em = em || b.appendChild(document.createElement("em"));
        em.className = badge.level || "";
        em.textContent = badge.text;
      });
    },

    __cell() {
      return ankamon.theme.Registry.isTouch() ? { w: 104, h: 100 } : { w: 92, h: 88 };
    },

    __layout() {
      const b = this.getBounds();
      if (!b) {
        return;
      }
      const c = this.__cell();
      this.__rows = Math.max(1, Math.floor((b.height - 12) / (c.h + 2)));
      this.__box.style.setProperty("--rows", this.__rows);
      this.__box.style.setProperty("--ch", c.h + "px");
      this.__box.style.setProperty("--cw", c.w + "px");
    },

    /** Simgelerin kapladığı en: yeni pencere en çok ilk iki sütunu açıkta bırakır. */
    iconsWidth() {
      const n = this.__items ? this.__items.length : 0;
      const columns = Math.min(2, Math.max(1, Math.ceil(n / this.__rows)));
      return n ? columns * (this.__cell().w + 2) + 12 : 8;
    },

    __open(key) {
      ankamon.ui.desktop.Shield.arm();
      this.__cursor = key;
      this.__desktop.openEntry(key);
    },

    hide(key) {
      const p = this.__prefs();
      const before = { order: p.order.slice(), hidden: p.hidden.slice(), added: p.added.slice() };
      this.__save({ hidden: p.hidden.concat(key), added: p.added.filter(k => k !== key) });
      ankamon.ui.Toast.show("Simge gizlendi, cihazlar silinmedi. Başlat menüsünden yine açılır.", {
        kind: "info", ms: 15000, action: { label: "Geri al", run: () => this.__save(before) }
      });
    },

    add(key) {
      const p = this.__prefs();
      this.__save({ hidden: p.hidden.filter(k => k !== key), added: p.added.concat(p.added.includes(key) ? [] : [key]) });
    },

    has(key) {
      return this.items().some(e => e.key === key);
    },

    reset() {
      this.__save({ order: [], hidden: [], added: [] });
    },

    __move(key, to) {
      const keys = this.items().map(e => e.key);
      const from = keys.indexOf(key);
      keys.splice(from, 1);
      keys.splice(Math.max(0, Math.min(keys.length, to > from ? to - 1 : to)), 0, key);
      this.__save({ order: keys });
    },

    __iconMenu(key, e) {
      const M = ankamon.ui.desktop.WindowMenu;
      const keys = this.items().map(x => x.key);
      const at = keys.indexOf(key);
      this.__cursor = key;
      this.__mark();
      const menu = M.begin();
      M.item(menu, "Aç", () => this.__desktop.openEntry(key));
      M.item(menu, "Simgeyi gizle", () => this.hide(key));
      const more = M.sub(menu, "Diğer");
      if (this.__desktop.canDuplicate(key)) {
        M.item(more, "Yeni pencerede aç", () => this.__desktop.openEntry(key, true));
      }
      const pinned = this.__desktop.isPinned(key);
      M.item(more, pinned ? "Görev çubuğundan kaldır" : "Görev çubuğuna sabitle", () => this.__desktop.setPinned(key, !pinned));
      M.item(more, "Öne al", () => this.__move(key, at - 1), at > 0);
      M.item(more, "Geriye al", () => this.__move(key, at + 2), at < keys.length - 1);
      M.openAt(menu, e);
    },

    // ---- klavye ----

    __mark() {
      const dom = this.getContentElement().getDomElement();
      [...this.__box.children].forEach(b => {
        const on = b.ankKey === this.__cursor;
        b.classList.toggle("cur", on);
        b.setAttribute("aria-selected", String(on));
        on && dom && dom.setAttribute("aria-activedescendant", b.id); // ekran okuyucu simgeyi rozetiyle okur
      });
    },

    __onKey(e) {
      const n = this.__items ? this.__items.length : 0;
      if (!n) {
        return;
      }
      const at = Math.max(0, this.__items.findIndex(x => x.key === this.__cursor));
      const known = this.__items.some(x => x.key === this.__cursor);
      const step = { Up: -1, Down: 1, Left: -this.__rows, Right: this.__rows, Home: -at, End: n - 1 - at }[e.getKeyIdentifier()];
      if (step !== undefined) {
        this.__cursor = this.__items[known ? Math.max(0, Math.min(n - 1, at + step)) : 0].key;
        this.__root.classList.add("keys");
        this.__mark();
        e.stop();
      } else if (["Enter", "Space"].includes(e.getKeyIdentifier()) && known) {
        this.__desktop.openEntry(this.__cursor);
        e.stop();
      } else if ((e.getKeyIdentifier() === "Apps" || (e.getKeyIdentifier() === "F10" && e.isShiftPressed())) && known) {
        const r = this.__box.children[at].getBoundingClientRect();
        this.__iconMenu(this.__cursor, { clientX: Math.round(r.left + 20), clientY: Math.round(r.top + 30) });
        e.stop();
      }
    },

    // ---- fare: tık açar, sürüklemek sıralar ----

    __initDrag() {
      let press = null;
      const clear = () => {
        [...this.__box.children].forEach(b => b.classList.remove("drag", "drop"));
      };
      this.__box.addEventListener("pointerdown", e => {
        const icon = e.target.closest(".ankd-icon");
        press = icon && e.button === 0 ? { icon, x: e.clientX, y: e.clientY, moved: false, over: null, id: e.pointerId } : null;
      });
      this.__box.addEventListener("pointermove", e => {
        if (!press) {
          return;
        }
        if (!press.moved && Math.abs(e.clientX - press.x) + Math.abs(e.clientY - press.y) > 8) {
          press.moved = true;
          press.icon.setPointerCapture(press.id);
          press.icon.classList.add("drag");
        }
        if (press.moved) {
          const c = this.__cell();
          const r = this.__box.getBoundingClientRect();
          const col = Math.max(0, Math.floor((e.clientX - r.left) / (c.w + 2)));
          const row = Math.max(0, Math.min(this.__rows - 1, Math.floor((e.clientY - r.top + c.h / 2) / (c.h + 2))));
          press.over = Math.min(this.__box.children.length, col * this.__rows + row);
          [...this.__box.children].forEach((b, i) => b.classList.toggle("drop", i === press.over));
        }
      });
      const finish = cancelled => {
        const p = press;
        press = null;
        clear();
        if (p && p.moved && !cancelled && p.over !== null) {
          this.__dragged = Date.now();
          this.__move(p.icon.ankKey, p.over);
        }
      };
      this.__box.addEventListener("pointerup", () => finish(false));
      this.__box.addEventListener("pointercancel", () => finish(true));
      this.__box.addEventListener("click", e => {
        const icon = e.target.closest(".ankd-icon");
        if (icon && Date.now() - (this.__dragged || 0) > 300) {
          this.__open(icon.ankKey);
        }
      });
    },
    __dragged: 0
  }
});
