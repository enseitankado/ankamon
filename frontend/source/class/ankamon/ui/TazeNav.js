/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * «Ankamon Taze» temasının sol menüsü (kullanıcı isteği 2026-12-19): yuvarlak köşeli beyaz kart; üstte logo ve katlama
 * düğmesi, arama kutusu, «Ana menü» ve «Gruplar» bölümleri, alt seçeneklerde ağaç çizgileri, en altta kullanıcı kartı.
 * Katlanınca simge şeridi olur; alt seçenekler sağda açılan kutuda durur.
 *
 * Kendi gezinme mantığı YOK: ui.Shell'in ağacını (gizli) okur ve sürer — yetkiler, seçim, yeniden tıklayınca yenileme,
 * grup sağ menüleri, açık/kapalı hafızası ve arama süzmesi aynı yoldan gider.
 */
qx.Class.define("ankamon.ui.TazeNav", {
  extend: qx.ui.core.Widget,

  construct(shell, user) {
    super();
    this.__shell = shell;
    this.__user = user;
    this.setSelectable(true);
    this.setBackgroundColor("#EBEBED");
    this.__userMenu = new ankamon.ui.profile.UserMenu(user);
    this.__build();
    this.addListenerOnce("appear", () => {
      this.getContentElement().getDomElement().appendChild(this.__root);
      this.scheduleRender();
    });
    shell.navTree().addListener("changeSelection", () => {
      this.__closeFlyout();
      this.scheduleRender();
    });
    this.__onKey = e => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        this.__focusSearch();
      }
    };
    document.addEventListener("keydown", this.__onKey, true);
    this.__onOutside = e => {
      if (this.__flyout && !this.__flyout.contains(e.target) && !this.__root.contains(e.target)) {
        this.__closeFlyout();
      }
    };
    document.addEventListener("pointerdown", this.__onOutside, true);
  },

  destruct() {
    document.removeEventListener("keydown", this.__onKey, true);
    document.removeEventListener("pointerdown", this.__onOutside, true);
    this.__closeFlyout();
    this.__userMenu.getMenu().dispose();
    this.__userMenu.dispose();
  },

  statics: {
    /** Katlı menünün bölme genişliği. */
    RAIL_WIDTH: 96,

    /** Sayfa kimliği → 24×24 çizgi simge yolu. */
    ICONS: {
      dashboard: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
      devices: "M3 5h18v11H3zM8 20h8M12 16v4",
      network: "M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4",
      anomalies: "M3 12h4l3 -8l4 16l3 -8h4",
      system: "M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4",
      sessions: "M12 4a4 4 0 1 0 0 8a4 4 0 0 0 0 -8M5 20c1 -4 4 -5 7 -5s6 1 7 5",
      diagnose: "M10 4a2 2 0 0 1 4 0v9a4 4 0 1 1 -4 0z",
      logs: "M6 3h9l4 4v14H6zM9 9h4M9 13h7M9 17h7",
      users: "M9 4a4 4 0 1 0 0 8a4 4 0 0 0 0 -8M2 20c1 -4 4 -5 7 -5s6 1 7 5M16 4a4 4 0 0 1 0 8M18 15c2 1 3 2 4 5",
      settings: "M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0 -6M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2",
      diskusage: "M12 3a9 9 0 1 0 9 9h-9z",
      backups: "M4 4h16v5H4zM5 9v11h14V9M10 13h4",
      infra: "M4 4h16v7H4zM4 13h16v7H4zM8 7.5h.01M8 16.5h.01",
      arizaservis: "M14 6a4 4 0 0 0 5 5l-9 9a2.8 2.8 0 0 1 -4 -4l9 -9a4 4 0 0 0 -1 -1",
      demirbas: "M12 3l8 4v10l-8 4l-8 -4V7zM4 7l8 4l8 -4M12 11v10",
      mimari: "M4 21V5l8 -2v18M12 8l8 3v10M2 21h20M8 9h.01M8 13h.01M8 17h.01",
      wifi: "M2 9c6 -5 14 -5 20 0M5 13c4 -3.5 10 -3.5 14 0M9 16.5c2 -1.5 4 -1.5 6 0M12 20h.01",
      other: "M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0 -16M12 11h.01M12 14v2"
    },

    AVATAR_COLORS: ["#f5b82e", "#4f8ef7", "#33b679", "#e8684a", "#8e6cef", "#19a7b8", "#d8609b", "#6b7a90"],

    CSS: [
      ".atz{position:absolute;inset:6px 12px 6px 6px;display:flex;flex-direction:column;background:#fff;border-radius:26px;",
      "box-shadow:0 1px 3px rgba(0,0,0,.05),0 8px 28px rgba(0,0,0,.05);padding:18px 14px 14px;box-sizing:border-box;",
      "font-family:'Inter','Segoe UI Variable Text','Segoe UI',system-ui,-apple-system,'Noto Sans',Arial,sans-serif;color:#6e6e73}",
      ".atz *,.atz-fly *{box-sizing:border-box}",
      ".atz .ic,.atz-fly .ic{fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;flex:none;pointer-events:none}",
      ".atz-logo{height:38px;display:flex;align-items:center;padding:0 8px;margin-bottom:16px;cursor:pointer;color:#1d1d1f}",
      ".atz-fold{position:absolute;right:-12px;top:26px;width:26px;height:26px;border-radius:50%;border:0;background:#fff;",
      "box-shadow:0 1px 6px rgba(0,0,0,.14);color:#86868b;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0}",
      ".atz-fold:hover{color:#1d1d1f}",
      ".atz-search{display:flex;align-items:center;gap:10px;height:44px;border:1px solid #ececee;border-radius:13px;padding:0 8px 0 15px;",
      "color:#86868b;flex:none;cursor:text;background:#fff}",
      ".atz-search:focus-within{border-color:#b9b9bf}",
      ".atz-search input{flex:1;min-width:0;border:0;outline:0;background:none;font:inherit;color:#1d1d1f;padding:0;user-select:text}",
      ".atz-search input::placeholder{color:#a5a5aa}",
      ".atz-key{font-size:11px;line-height:1;padding:6px 7px;min-width:25px;text-align:center;border:1px solid #e7e7ea;",
      "border-bottom-width:2px;border-radius:7px;background:#fafafa;color:#77777c;flex:none}",
      ".atz-scroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;margin:6px -6px 8px;padding:0 6px;scrollbar-width:thin;",
      "scrollbar-color:#dcdce0 transparent}",
      ".atz-scroll:not(:hover){scrollbar-width:none}",
      ".atz-title{display:flex;align-items:center;justify-content:space-between;font-size:11px;letter-spacing:.06em;color:#a0a0a5;",
      "padding:12px 14px 8px;white-space:nowrap}",
      ".atz-title button{border:0;background:none;color:#a0a0a5;cursor:pointer;padding:0;display:flex}",
      ".atz-title button:hover{color:#1d1d1f}",
      ".atz-sep{height:1px;margin:10px 20px 2px;background:linear-gradient(90deg,transparent,#e9e9ec 25%,#e9e9ec 75%,transparent)}",
      ".atz-row{display:flex;align-items:center;gap:14px;width:100%;min-height:42px;padding:6px 14px;border-radius:13px;cursor:pointer;",
      "user-select:none;position:relative;line-height:1.25}",
      ".atz-row:hover{background:#fafafa;color:#1d1d1f}",
      ".atz-row.on{background:#f6f6f7;color:#111;font-weight:500}",
      ".atz-row .atz-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".atz-chev{display:flex;margin:-6px -6px -6px 0;padding:6px;transition:transform .15s;color:#8a8a8f}",
      ".atz-row.open .atz-chev{transform:rotate(180deg)}",
      ".atz-kids{position:relative;margin:0 0 0 24px;padding:0 0 0 20px;list-style:none}",
      ".atz-kids>li{position:relative;padding:1px 0}",
      /* Ağaç çizgisi: her satıra yuvarlak dirsek, son satıra kadar inen dikey çizgi. */
      ".atz-kids>li::before{content:'';position:absolute;left:-11px;top:0;width:10px;height:19px;border-left:1.5px solid #e2e2e6;",
      "border-bottom:1.5px solid #e2e2e6;border-bottom-left-radius:8px}",
      ".atz-kids>li:not(:last-child)::after{content:'';position:absolute;left:-11px;top:8px;bottom:0;border-left:1.5px solid #e2e2e6}",
      ".atz-kids .atz-row{min-height:36px;padding:4px 12px;gap:8px;font-size:.93em}",
      ".atz-av{position:relative;width:26px;height:26px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;",
      "color:#fff;font-size:10px;font-weight:600}",
      ".atz-av::after{content:'';position:absolute;right:-2px;bottom:-2px;width:8px;height:8px;border-radius:50%;border:1.5px solid #fff;",
      "background:#ea4d4d}",
      ".atz-av.up::after{background:#4cbb6c}",
      ".atz-row.grp{gap:11px;padding-left:10px;padding-right:10px;min-height:46px}",
      ".atz-count{display:block;font-size:11px;line-height:1.3;color:#a0a0a5;font-weight:400}",
      ".atz-user{display:flex;align-items:center;gap:12px;flex:none;border:1px solid #ececee;border-radius:18px;padding:8px 12px 8px 8px;",
      "cursor:pointer;background:#fff;user-select:none}",
      ".atz-user:hover{background:#fafafa}",
      ".atz-face{width:46px;height:46px;border-radius:13px;background:#e9e9ec;color:#3a3a3c;display:flex;align-items:center;",
      "justify-content:center;font-weight:600;font-size:15px;flex:none}",
      ".atz-who{flex:1;min-width:0;line-height:1.35}",
      ".atz-who b,.atz-who small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".atz-who b{color:#1d1d1f;font-weight:500}",
      ".atz-who small{font-size:10.5px;letter-spacing:.05em;color:#b0b0b5}",
      /* Katlı: simge şeridi. */
      ".atz.rail{padding:18px 8px 10px}",
      ".atz.rail .atz-logo{justify-content:center;padding:0}",
      ".atz.rail .atz-search{justify-content:center;padding:0;width:52px;align-self:center;cursor:pointer}",
      ".atz.rail .atz-search input,.atz.rail .atz-key,.atz.rail .atz-text,.atz.rail .atz-chev,",
      ".atz.rail .atz-who,.atz.rail .atz-user>.ic,.atz.rail .atz-title button,.atz.rail .atz-scroll .atz-kids{display:none}",
      ".atz.rail .atz-scroll{scrollbar-width:none}",
      ".atz.rail .atz-title{justify-content:center;padding:12px 0 8px}",
      ".atz.rail .atz-row{justify-content:center;width:52px;min-height:46px;margin:1px auto;padding:0}",
      ".atz.rail .atz-user{justify-content:center;padding:5px;align-self:center}",
      ".atz.rail .atz-face{width:42px;height:42px}",
      ".atz-fly{position:fixed;z-index:50000;min-width:190px;max-width:300px;max-height:calc(100vh - 16px);overflow-y:auto;background:#fff;",
      "border-radius:15px;scrollbar-width:thin;scrollbar-color:#dcdce0 transparent;box-shadow:0 10px 34px rgba(0,0,0,.16),0 1px 4px rgba(0,0,0,.06);padding:6px;color:#6e6e73;",
      "font-family:'Inter','Segoe UI Variable Text','Segoe UI',system-ui,-apple-system,'Noto Sans',Arial,sans-serif}",
      ".atz-fly .atz-row{min-height:38px}",
      ".atz-fly .atz-kids{margin-left:12px}",
      ".atz-fly .atz-head{color:#111;font-weight:600}"
    ].join("")
  },

  members: {
    __shell: null,
    __user: null,
    __userMenu: null,
    __root: null,
    __scroll: null,
    __search: null,
    __fold: null,
    __face: null,
    __collapsed: false,
    __pending: false,
    __flyout: null,
    __flyItem: null,
    __flyTimer: null,
    __onKey: null,
    __onOutside: null,

    setCollapsed(collapsed) {
      this.__collapsed = collapsed;
      this.__root.classList.toggle("rail", collapsed);
      this.__fold.innerHTML = this.__svg(collapsed ? "M9 6l6 6l-6 6" : "M15 6l-6 6l6 6", 15);
      this.__fold.title = collapsed ? "Menüyü aç" : "Menüyü daralt";
      if (collapsed && this.__search.value) {
        this.__search.value = "";
        this.__shell.navSearch("");
      }
      this.__closeFlyout();
      this.scheduleRender();
    },

    /** Model değişti (seçim, açık/kapalı, etiket, gruplar, arama): bir sonraki turda yeniden çiz. */
    scheduleRender() {
      if (this.__pending) {
        return;
      }
      this.__pending = true;
      qx.event.Timer.once(() => {
        this.__pending = false;
        if (!this.isDisposed()) {
          this.__render();
        }
      }, this, 0);
    },

    __el(tag, className, parent, text) {
      const el = document.createElement(tag);
      if (className) {
        el.className = className;
      }
      if (text !== undefined) {
        el.textContent = text;
      }
      // qx, seçilemez sayılan öğelerde tıklamayı engelleyebiliyor: arama kutusu yazılabilsin.
      if (tag === "input") {
        el.setAttribute("qxSelectable", "on");
      }
      if (parent) {
        parent.appendChild(el);
      }
      return el;
    },

    __svg(path, size = 20) {
      return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24"><path d="${path}"/></svg>`;
    },

    __build() {
      const C = ankamon.ui.TazeNav;
      if (!document.getElementById("ankamon-taze-css")) {
        const style = this.__el("style", null, document.head, C.CSS);
        style.id = "ankamon-taze-css";
      }
      const root = this.__root = this.__el("div", "atz");

      const logo = this.__el("div", "atz-logo", root);
      logo.innerHTML = ankamon.ui.Logo.icon(34, "currentColor", true);
      logo.title = "Geliştiriciye yazın: eleştiri, öneri, teşekkür…";
      logo.addEventListener("click", () => ankamon.ui.DeveloperContactWindow.open());

      this.__fold = this.__el("button", "atz-fold", root);
      this.__fold.type = "button";
      this.__fold.innerHTML = this.__svg("M15 6l-6 6l6 6", 15);
      this.__fold.title = "Menüyü daralt";
      this.__fold.addEventListener("click", () => this.__shell.setNavCollapsed(!this.__collapsed));

      const box = this.__el("div", "atz-search", root);
      box.title = "Menüde ara (Ctrl+K). Enter ilk eşleşeni açar, Esc temizler.";
      box.insertAdjacentHTML("beforeend", this.__svg("M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0 -14M20 20l-4 -4"));
      const input = this.__search = this.__el("input", null, box);
      input.placeholder = "Ara";
      input.autocomplete = "off";
      input.spellcheck = false;
      this.__el("span", "atz-key", box, /Mac/.test(navigator.platform) ? "⌘" : "Ctrl");
      this.__el("span", "atz-key", box, "K");
      box.addEventListener("click", () => this.__focusSearch());
      input.addEventListener("input", () => this.__shell.navSearch(input.value));
      input.addEventListener("keydown", e => {
        e.stopPropagation();
        if (e.key === "Escape") {
          input.value = "";
          this.__shell.navSearch("");
        } else if (e.key === "Enter") {
          this.__shell.navSearchOpenFirst();
        }
      });

      this.__scroll = this.__el("div", "atz-scroll", root);
      this.__scroll.addEventListener("scroll", () => this.__closeFlyout());
      // qx kök öğesi tekerlek olayını kendi kaydırmasına alır; yerel kaydırma çalışsın.
      this.__scroll.addEventListener("wheel", e => e.stopPropagation(), { passive: true });

      const name = this.__user.full_name || this.__user.username;
      const card = this.__el("div", "atz-user", root);
      card.title = `${name} — profil, kilit, çıkış`;
      this.__face = this.__el("div", "atz-face", card, this.__initials(name));
      const who = this.__el("div", "atz-who", card);
      this.__el("b", null, who, name);
      this.__el("small", null, who, this.__user.username === "ankamon" ? "SİSTEM SAHİBİ" : this.__user.is_admin ? "YÖNETİCİ" : "KULLANICI");
      card.insertAdjacentHTML("beforeend", this.__svg("M6 9l6 6l6 -6", 16));
      card.addEventListener("click", () => {
        const menu = this.__userMenu.getMenu();
        const r = card.getBoundingClientRect();
        qx.event.Timer.once(() => menu.openAtPoint({ left: Math.round(r.left), top: Math.round(r.top) }), this, 0);
      });
    },

    __focusSearch() {
      if (this.__collapsed) {
        this.__shell.setNavCollapsed(false);
      }
      qx.event.Timer.once(() => this.__search.focus(), this, 60);
    },

    __initials(name) {
      const words = String(name).trim().split(/\s+/).filter(Boolean);
      const two = words.length > 1 ? words[0][0] + words[words.length - 1][0] : String(name).trim().slice(0, 2);
      return two.toLocaleUpperCase("tr");
    },

    /** Menüde gösterilen alt düğümler (yalnız yol gösteriminde duran sekmeler ve aramada elenenler hariç). */
    __kids(item) {
      if (!(item instanceof qx.ui.tree.TreeFolder) || item.getUserData("pathOnlyHost")) {
        return [];
      }
      return item.getChildren().filter(n => !n.getUserData("pathOnly") && n.getVisibility() !== "excluded");
    },

    /** Varlık grubunun kök düğümü mü (alt görünümleri değil). */
    __isGroupNode(item) {
      return !!item.getUserData("assetGroup") && !item.getUserData("tab") && !!item.getUserData("groupSig");
    },

    __watch(item) {
      if (item.getUserData("tazeWatched")) {
        return;
      }
      item.setUserData("tazeWatched", true);
      item.addListener("changeLabel", () => this.scheduleRender());
      if (item instanceof qx.ui.tree.TreeFolder) {
        item.addListener("changeOpen", () => this.scheduleRender());
      }
    },

    __selection() {
      return this.__shell.navTree().getSelection()[0] || null;
    },

    /** Seçim bu düğümde ya da (yalnız yol gösterimindeki) sekmesinde mi. */
    __isSelected(item) {
      const sel = this.__selection();
      return !!sel && (sel === item || (!!sel.getUserData("pathOnly") && sel.getParent() === item));
    },

    /** Seçim bir varlık grubunun içinde mi (vurgu «Gruplar» bölümünde kalır, Ağ'da değil). */
    __inGroup() {
      const sel = this.__selection();
      return !!sel && !!sel.getUserData("assetGroup");
    },

    __contains(item) {
      for (let n = this.__selection(); n; n = n.getParent()) {
        if (n === item) {
          return true;
        }
      }
      return false;
    },

    __render() {
      const root = this.__shell.navTree().getRoot();
      this.__root.style.fontSize = `${this.__shell.navFontSize() + 1}px`;
      const top = this.__scroll.scrollTop;
      this.__scroll.textContent = "";

      // Grup düğümleri Ağ'ın altından alınıp kendi bölümünde gösterilir.
      const groups = [];
      root.getItems(true, true).forEach(n => {
        this.__watch(n);
        if (this.__isGroupNode(n) && !(n.getParent().getUserData("assetGroup")) && n.getVisibility() !== "excluded") {
          groups.push(n);
        }
      });

      this.__el("div", "atz-title", this.__scroll, this.__collapsed ? "ANA" : "ANA MENÜ");
      root.getChildren().filter(n => n.getVisibility() !== "excluded")
        .forEach(n => this.__renderItem(n, this.__scroll, 1));

      if (groups.length) {
        this.__el("div", "atz-sep", this.__scroll);
        const title = this.__el("div", "atz-title", this.__scroll);
        this.__el("span", null, title, "GRUPLAR");
        const add = this.__el("button", null, title);
        add.type = "button";
        add.title = "Grup, Varlıklar'da seçilen varlıklardan kurulur: Varlıklar'ı aç";
        add.innerHTML = this.__svg("M12 5v14M5 12h14", 17);
        add.addEventListener("click", () => this.__shell.navOpenAssets());
        groups.forEach(n => this.__renderItem(n, this.__scroll, 1));
      }
      this.__scroll.scrollTop = top;

      // Açık uçan kutu modelle birlikte tazelenir (yeniden kurulmuş düğümde kapanır).
      if (this.__flyout) {
        const item = this.__flyItem;
        const anchor = [...this.__scroll.querySelectorAll(".atz-row")].find(el => el.atzItem === item);
        if (anchor) {
          this.__openFlyout(item, anchor);
        } else {
          this.__closeFlyout();
        }
      }
    },

    /** Bir düğümün satırı ve (açıksa) alt ağacı. inFly: uçan kutudaki satır — alt ağaç hep çizilir. */
    __renderItem(item, parent, depth, inFly) {
      // Ağ'ın altındaki kök grup düğümleri «Gruplar» bölümünde.
      const kids = this.__kids(item).filter(n => !(this.__isGroupNode(n) && !item.getUserData("assetGroup")));
      const open = kids.length > 0 && (inFly || item.getOpen());
      const rail = this.__collapsed && !inFly;
      const row = this.__el("div", "atz-row", parent);
      row.atzItem = item;
      // Katlı şeritte vurgu seçimi içeren üst düğümde; açıkta seçili satırda ve kök atasında.
      if (this.__isSelected(item) || (depth === 1 && !inFly && !group && this.__contains(item) && !this.__inGroup())
        || (depth === 1 && !inFly && group && this.__contains(item))) {
        row.classList.add("on");
      }
      if (open) {
        row.classList.add("open");
      }
      const text = ankamon.ui.ShellNavPath.text(item);
      const tip = item.getToolTipText();
      if (tip) {
        row.title = tip;
      }

      const group = this.__isGroupNode(item) ? this.__shell.navGroup(item.getUserData("assetGroup")) : null;
      if (depth === 1 && !inFly) {
        if (group) {
          const colors = ankamon.ui.TazeNav.AVATAR_COLORS;
          const av = this.__el("span", group.online > 0 ? "atz-av up" : "atz-av", row, this.__initials(group.name));
          av.style.background = colors[group.id % colors.length];
        } else {
          const page = item.getUserData("page");
          const icons = ankamon.ui.TazeNav.ICONS;
          row.insertAdjacentHTML("beforeend", this.__svg((page && icons[page.id]) || icons.other));
        }
      }
      const label = this.__el("span", "atz-text", row, group ? group.name : text);
      if (group) {
        row.classList.add("grp");
        const total = group.members.length;
        this.__el("span", "atz-count", label,
          typeof group.online === "number" ? `${group.online}/${total} çevrim içi` : `${total} varlık`);
      }
      if (kids.length && !inFly) {
        const chev = this.__el("span", "atz-chev", row);
        chev.innerHTML = this.__svg("M6 9l6 6l6 -6", 16);
        chev.addEventListener("click", e => {
          e.stopPropagation();
          item.setOpen(!item.getOpen());
        });
      }

      row.addEventListener("click", () => {
        if (rail) {
          if (kids.length) {
            this.__openFlyout(item, row);
          } else {
            this.__shell.navActivate(item);
          }
          return;
        }
        if (inFly) {
          this.__closeFlyout();
          this.__shell.navActivate(item);
          return;
        }
        if (kids.length && item.getOpen() && this.__contains(item)) {
          item.setOpen(false);
          return;
        }
        this.__shell.navActivate(item);
        if (kids.length) {
          item.setOpen(true);
        }
      });
      row.addEventListener("contextmenu", e => {
        const menu = item.getContextMenu();
        if (!menu) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const at = { left: e.clientX, top: e.clientY };
        this.__closeFlyout();
        qx.event.Timer.once(() => menu.openAtPoint(at), this, 0);
      });
      if (rail) {
        row.addEventListener("pointerenter", () => this.__openFlyout(item, row));
        row.addEventListener("pointerleave", () => this.__closeFlyoutSoon());
      }

      // Katlı şeritte alt ağaç uçan kutuda.
      if (open && !rail) {
        const ul = this.__el("ul", "atz-kids", parent);
        kids.forEach(child => this.__renderItem(child, this.__el("li", null, ul), depth + 1, inFly));
      }
    },

    __openFlyout(item, anchor) {
      this.__closeFlyout();
      this.__flyItem = item;
      const fly = this.__flyout = this.__el("div", "atz-fly", document.body);
      fly.style.fontSize = this.__root.style.fontSize;
      const kids = this.__kids(item).filter(n => !(this.__isGroupNode(n) && !item.getUserData("assetGroup")));
      const head = this.__el("div", "atz-row atz-head", fly, ankamon.ui.ShellNavPath.text(item));
      head.addEventListener("click", () => {
        this.__closeFlyout();
        this.__shell.navActivate(item);
      });
      if (kids.length) {
        const ul = this.__el("ul", "atz-kids", fly);
        kids.forEach(child => this.__renderItem(child, this.__el("li", null, ul), 2, true));
      }
      fly.addEventListener("wheel", e => e.stopPropagation(), { passive: true });
      fly.addEventListener("pointerenter", () => clearTimeout(this.__flyTimer));
      fly.addEventListener("pointerleave", () => this.__closeFlyoutSoon());
      const card = this.__root.getBoundingClientRect();
      const r = anchor.getBoundingClientRect();
      fly.style.left = `${Math.round(card.right + 6)}px`;
      fly.style.top = `${Math.round(Math.max(8, Math.min(r.top, window.innerHeight - fly.offsetHeight - 8)))}px`;
    },

    __closeFlyoutSoon() {
      clearTimeout(this.__flyTimer);
      this.__flyTimer = setTimeout(() => this.__closeFlyout(), 250);
    },

    __closeFlyout() {
      clearTimeout(this.__flyTimer);
      if (this.__flyout) {
        this.__flyout.remove();
        this.__flyout = null;
        this.__flyItem = null;
      }
    }
  }
});
