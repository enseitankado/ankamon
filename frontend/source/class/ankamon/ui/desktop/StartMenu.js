/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Başlat menüsü: üstte arama, solda menü ağacının kendisi (alt seçenekler yerinde açılır), sağda kullanıcı ve kullanıcı menüsünün
 * maddeleri (ui.profile.UserMenu — eklentilerinkiler dahil); Çıkış en altta tek başına. Klavye: yazınca arar, ↑/↓ gezer, → açar, ← kapatır,
 * Enter çalıştırır, Esc kapatıp odağı önceki yerine verir.
 */
qx.Class.define("ankamon.ui.desktop.StartMenu", {
  extend: qx.ui.core.Widget,

  /** @param desktop {ankamon.ui.desktop.Desktop} @param user {Map} oturum sahibi */
  construct(desktop, user) {
    super();
    this.__desktop = desktop;
    this.__user = user;
    this.__open = new Set(["devices"]); // «Ağ» açık gelir: gruplar onun altında
    this.__userMenu = new ankamon.ui.profile.UserMenu(user);
    this.set({ zIndex: 480000, backgroundColor: "transparent" });
    this.exclude();
    const el = this.__root = document.createElement("div");
    el.className = "ankd ankd-menu";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "Başlat menüsü");
    el.innerHTML = `<label class="ankd-find">${ankamon.ui.IconSet.svg("search", 17)}<input type="text" autocomplete="off" spellcheck="false" ` +
      'role="combobox" aria-expanded="true" aria-haspopup="listbox" aria-autocomplete="list" aria-controls="ankd-start-list" ' +
      'placeholder="Sayfa, cihaz ya da iş arayın…" aria-label="Başlat menüsünde ara"></label><div class="ankd-cols" id="ankd-start-list" role="listbox" aria-label="Sayfalar ve işler"></div>';
    this.__input = el.querySelector("input");
    // qx, seçilemez sayılan öğelerde tıklamayı engelliyor: arama kutusu yazılabilsin (bkz. ui.TazeNav).
    this.__input.setAttribute("qxSelectable", "on");
    this.__cols = el.lastChild;
    this.setSelectable(true);
    this.getContentElement().setStyle("overflow", "visible"); // gölge bileşen sınırında kesilip köşede kare leke bırakmasın
    this.addListenerOnce("appear", () => this.getContentElement().getDomElement().appendChild(el));
    // qx kök öğesi tekerlek olayını kendi kaydırmasına alır; yerel kaydırma çalışsın.
    el.addEventListener("wheel", e => e.stopPropagation(), { passive: true });
    this.__input.addEventListener("input", () => {
      this.__loadDevices();
      this.__render();
    });
    el.addEventListener("keydown", e => this.__onKey(e));
    el.addEventListener("click", e => this.__onClick(e));
    el.addEventListener("contextmenu", e => {
      const row = e.target.closest(".ankd-row");
      e.preventDefault();
      if (row && row.ankEntry && row.ankEntry.key) {
        this.__rowMenu(row.ankEntry, e);
      }
    });
    el.addEventListener("pointermove", e => {
      const row = e.target.closest(".ankd-row");
      if (row && !row.classList.contains("cur") && (e.movementX || e.movementY)) {
        this.__setCursor(row, false);
      }
    });
    this.__onOutside = e => {
      if (this.isVisible() && !el.contains(e.target) && !e.target.closest(".ankd-start") && !this.__menuContains(e.target)) {
        this.close(false);
      }
    };
    window.addEventListener("pointerdown", this.__onOutside, true);
  },

  destruct() {
    window.removeEventListener("pointerdown", this.__onOutside, true);
    this.__userMenu.getMenu().dispose();
    this.__userMenu.dispose();
  },

  events: {
    toggled: "qx.event.type.Data"
  },

  statics: {
    WIDTH: 440,
    HEIGHT: 540,
    /** Cihaz listesi bu süreden eskiyse aramada yeniden okunur. */
    DEVICES_MS: 60000
  },

  members: {
    __desktop: null,
    __user: null,
    __userMenu: null,
    __root: null,
    __input: null,
    __cols: null,
    __open: null,
    __before: null,
    __devices: null,
    __devicesAt: 0,
    __rowId: 0,
    __onOutside: null,

    /** Satırın sağ menüsü (qx) açıkken ona basmak Başlat'ı kapatmaz. */
    __menuContains(target) {
      const w = qx.ui.core.Widget.getWidgetByElement(target);
      return w instanceof qx.ui.menu.Menu || w instanceof qx.ui.menu.AbstractButton;
    },

    show() {
      const a = ankamon.ui.winfleet.WinFleetTracker.workArea();
      const T = ankamon.ui.desktop.StartMenu;
      const height = Math.min(ankamon.theme.Registry.isTouch() ? T.HEIGHT + 140 : T.HEIGHT, a.height - 12);
      this.setUserBounds(4, a.top + a.height - height - 5, Math.min(T.WIDTH, a.width - 8), height);
      this.__before = document.activeElement;
      this.__input.value = "";
      this.setVisibility("visible");
      qx.ui.core.queue.Manager.flush();
      this.__render();
      // Sağ bölme (kayıtlı düzenler, eklenti maddeleri) sığmıyorsa menü ekranın elverdiği kadar uzar.
      const side = this.__cols.querySelector(".ankd-side");
      const more = side ? Math.min(side.scrollHeight - side.clientHeight, a.height - 12 - height) : 0;
      if (more > 0) {
        this.setUserBounds(4, a.top + a.height - height - more - 5, Math.min(T.WIDTH, a.width - 8), height + more);
        qx.ui.core.queue.Manager.flush();
      }
      this.fireDataEvent("toggled", true);
      this.__input.focus();
      setTimeout(() => this.isVisible() && this.__input.focus(), 30); // tıklamanın qx odağı bundan sonra gelir
    },

    /** @param back {Boolean} odak önceki yerine dönsün mü (Esc); yeni pencere açılıyorsa odak onundur */
    close(back) {
      if (!this.isVisible()) {
        return;
      }
      this.exclude();
      qx.html.Element.flush();
      this.fireDataEvent("toggled", false);
      if (back) {
        // Terminalden açıldıysa eski odak belgenin gövdesidir: pencereye dönülür.
        if (this.__before && this.__before.isConnected && this.__before !== document.body && this.__before.tagName !== "IFRAME") {
          this.__before.focus();
        } else {
          this.__desktop.focusBack();
        }
      }
      this.__before = null;
    },

    /** Sağ bölmenin maddeleri: {text, svg, run, end?} ve ayırıcılar (null). */
    __actions() {
      const ICONS = { "Profil…": "user", "Oturumu kilitle": "lock", "Bekleyen görevlerim": "task", "Ankamon sunucusunu kapat": "power",
        "Ankamon'u güncelle": "refresh", "Komut istemi": "terminal2", "Çıkış": "logout" };
      const out = [];
      this.__userMenu.getMenu().getChildren().forEach(b => {
        if (b instanceof qx.ui.menu.Separator) {
          out.push(null);
          return;
        }
        const text = String(b.getLabel()).replace(/<[^>]+>/g, "");
        out.push({ kind: "action", text, svg: ICONS[text] || (/görünüm/.test(text) ? "window" : "extension"), run: () => b.fireEvent("execute"), end: text === "Çıkış" });
      });
      const settings = this.__desktop.entry("settings");
      if (settings) {
        out.splice(1, 0, settings);
      }
      const layouts = this.__desktop.layouts().map(l => ({ kind: "action", text: `Düzen: ${l.name}`, svg: "windows", tip: `«${l.name}» pencere düzenini aç`,
        run: () => this.__desktop.openLayout(l) }));
      if (layouts.length) {
        const end = out.findIndex(a => a && a.end);
        out.splice(end < 0 ? out.length : end, 0, null, ...layouts);
      }
      return out;
    },

    __render() {
      const query = this.__input.value.trim();
      this.__cols.innerHTML = "";
      this.__input.removeAttribute("aria-activedescendant");
      if (query) {
        this.__renderHits(query);
        return;
      }
      const tree = this.__div("ankd-tree", this.__cols);
      const walk = (list, depth) => list.forEach(entry => {
        const kids = entry.children.filter(k => !k.hidden);
        const open = this.__open.has(entry.key);
        this.__row(tree, entry, `d${Math.min(3, depth)}`, kids.length ? open : null);
        if (open) {
          walk(kids, depth + 1);
        }
      });
      walk(this.__desktop.tree(), 0);
      const side = this.__div("ankd-side", this.__cols);
      const who = this.__div("ankd-who", side);
      who.innerHTML = `<b>${qx.bom.String.escape(this.__user.full_name || this.__user.username)}</b><small>${
        this.__user.username === "ankamon" ? "Sistem sahibi" : this.__user.is_admin ? "Yönetici" : "Kullanıcı"}</small>`;
      let line = false;
      this.__actions().forEach(action => {
        if (!action) {
          line = true;
        } else if (action.end) {
          this.__row(this.__div("end", side), action, "", null);
        } else {
          if (line) {
            side.appendChild(document.createElement("hr"));
          }
          line = false;
          this.__row(side, action, "", null);
        }
      });
    },

    __div(className, parent) {
      return parent.appendChild(Object.assign(document.createElement("div"), { className }));
    },

    /** @param open {Boolean|null} alt seçenekleri açık mı (null: alt seçeneği yok) */
    __row(parent, entry, className, open) {
      const esc = qx.bom.String.escape;
      const row = document.createElement("button");
      row.type = "button";
      row.tabIndex = -1;
      row.className = `ankd-row ${className}`;
      row.ankEntry = entry;
      const text = entry.path && this.__input.value.trim() ? entry.path : entry.text;
      row.innerHTML = ankamon.ui.IconSet.svg(entry.svg || "dot", 17) + `<span class="x">${esc(text)}${entry.why ? ` <small>— ${esc(entry.why)}</small>` : ""}</span>` +
        (entry.count ? `<span class="c">${esc(entry.count)}</span>` : "") +
        (open === null ? "" : `<span class="e" title="${open ? "Alt seçenekleri kapat" : "Alt seçenekleri aç"}">${ankamon.ui.IconSet.svg(open ? "angleDown" : "angleRight", 13)}</span>`);
      if (entry.tip) {
        row.title = entry.tip;
      }
      row.id = `ankd-row-${++this.__rowId}`;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", "false");
      row.setAttribute("aria-label", [text, entry.why, entry.tip || entry.count, open === null ? "" : open ? "alt seçenekleri açık, sol okla kapanır"
        : "alt seçenekleri kapalı, sağ okla açılır"].filter(Boolean).join(", "));
      parent.appendChild(row);
      return row;
    },

    __renderHits(query) {
      const list = this.__div("ankd-hits", this.__cols);
      const D = this.__desktop;
      const menu = D.entries(true);
      const actions = this.__actions().filter(Boolean).filter(a => !a.key);
      const windows = D.windowsInOrder().map(win => ({ kind: "window", text: ankamon.ui.desktop.TaskBar.labelOf(win), svg: ankamon.ui.desktop.TaskBar.iconOf(win),
        why: "açık pencere", weight: -2, run: () => D.show(win) }));
      const target = where => {
        if (where === "group") {
          return menu.filter(e => e.managed && !(e.parent && e.parent.group));
        }
        if (where === "layouts") {
          return actions.filter(a => a.text.startsWith("Düzen: "));
        }
        return where.startsWith("action:") ? actions.filter(a => a.text === where.slice(7)) : menu.filter(e => e.key === where);
      };
      const hits = ankamon.ui.desktop.Search.find(query, menu.concat(actions, windows, this.__deviceEntries()), f => D.can(f), target).slice(0, 14);
      if (!hits.length) {
        this.__div("ankd-empty", list).textContent = "Bulunamadı. Başka bir sözcük deneyin; ör. «ekran», «sensör» ya da cihazın adı.";
        return;
      }
      hits.forEach(hit => this.__row(list, hit, "", null));
      this.__setCursor(list.firstChild, false);
    },

    /** Cihazlar adı ve IP adresiyle bulunur: ayrıntıları, ekranı. */
    __deviceEntries() {
      const D = this.__desktop;
      const out = [];
      (this.__devices || []).forEach(d => {
        const name = d.label || d.hostname || d.ip;
        if (!name) {
          return;
        }
        const path = [name, d.hostname !== name && d.hostname, d.ip].filter(Boolean).join(" ");
        out.push({ kind: "device", text: name, path, weight: 6, why: "ayrıntıları", svg: "infoCircle", run: () => D.openDevice(d) });
        if (D.can("screen") && d.online) {
          out.push({ kind: "device", text: `${name} ekran`, path: `${name} ▸ Ekranına bak`, weight: 0.5, svg: "deviceDesktop",
            run: () => ankamon.ui.DeviceOps.screen([d], this.__user) });
        }
      });
      return out;
    },

    async __loadDevices() {
      const T = ankamon.ui.desktop.StartMenu;
      if (!this.__desktop.can("devices") || this.__input.value.trim().length < 2 || Date.now() - this.__devicesAt < T.DEVICES_MS) {
        return;
      }
      this.__devicesAt = Date.now();
      try {
        this.__devices = (await ankamon.io.Api.get("/devices")).devices || [];
      } catch (e) {
        this.__devicesAt = 0;
        return;
      }
      if (!this.isDisposed() && this.isVisible() && this.__input.value.trim()) {
        this.__render();
      }
    },

    __run(entry, fresh) {
      ankamon.ui.desktop.Shield.arm();
      this.close(false);
      if (entry.run) {
        entry.run();
      } else {
        this.__desktop.openEntry(entry.key, fresh);
      }
    },

    __toggle(entry, open) {
      const was = this.__open.has(entry.key);
      if (open === undefined ? !was : open !== was) {
        this.__open[was ? "delete" : "add"](entry.key);
        this.__render();
        const row = [...this.__root.querySelectorAll(".ankd-row")].find(r => r.ankEntry === entry);
        if (row) {
          this.__setCursor(row, true);
        }
      }
    },

    __onClick(e) {
      const row = e.target.closest(".ankd-row");
      if (!row) {
        return;
      }
      // Yalnız alt seçenekleri olan düğüm («Ağ») de sayfa açar; ok yalnız açıp kapatır.
      if (e.target.closest(".e")) {
        this.__toggle(row.ankEntry);
      } else {
        this.__run(row.ankEntry);
      }
      this.isVisible() && this.__input.focus();
    },

    __rowMenu(entry, e) {
      const D = this.__desktop;
      const M = ankamon.ui.desktop.WindowMenu;
      const menu = M.begin();
      M.item(menu, "Aç", () => this.__run(entry));
      if (D.canDuplicate(entry.key)) {
        M.item(menu, "Yeni pencerede aç", () => this.__run(entry, true));
      }
      const onDesk = D.getSurface().has(entry.key);
      M.item(menu, onDesk ? "Masaüstünde zaten var" : "Masaüstüne ekle", () => D.getSurface().add(entry.key), !onDesk);
      const pinned = D.isPinned(entry.key);
      M.item(menu, pinned ? "Görev çubuğundan kaldır" : "Görev çubuğuna sabitle", () => D.setPinned(entry.key, !pinned));
      M.openAt(menu, e);
    },

    // ---- klavye ----

    __rows() {
      return [...this.__root.querySelectorAll(".ankd-row")];
    },

    __setCursor(row, scroll) {
      this.__rows().forEach(r => {
        r.classList.toggle("cur", r === row);
        r.setAttribute("aria-selected", String(r === row));
      });
      this.__input.setAttribute("aria-activedescendant", row.id); // odak kutuda kalır, ekran okuyucu satırı okur
      if (scroll) {
        row.scrollIntoView({ block: "nearest" });
      }
    },

    __onKey(e) {
      e.stopPropagation(); // qx'in tuş işleyicileri arkadaki pencereye gitmesin
      const rows = this.__rows();
      const at = rows.findIndex(r => r.classList.contains("cur"));
      const row = rows[at];
      if (e.key === "Escape") {
        e.preventDefault();
        if (this.__input.value) {
          this.__input.value = "";
          this.__render();
        } else {
          this.close(true);
        }
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const next = rows[e.key === "ArrowDown" ? Math.min(rows.length - 1, at + 1) : Math.max(0, at - 1)];
        next && this.__setCursor(next, true);
      } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && row && !this.__input.value && row.querySelector(".e")) {
        e.preventDefault();
        this.__toggle(row.ankEntry, e.key === "ArrowRight");
      } else if (e.key === "Enter" && row) {
        e.preventDefault();
        this.__run(row.ankEntry);
      } else if (e.key === "Tab") {
        e.preventDefault(); // odak menüde kalır
      } else if ((e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) && row && row.ankEntry.key) {
        e.preventDefault();
        const r = row.getBoundingClientRect();
        this.__rowMenu(row.ankEntry, { clientX: Math.round(r.left + 30), clientY: Math.round(r.top + 14) });
      }
    }
  }
});
