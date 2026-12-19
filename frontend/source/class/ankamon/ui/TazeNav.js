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
    const menu = this.__userMenu.getMenu();
    // Açan düğme (UserMenu) ekranda çizilmiyor: Fluent'in menü açılış animasyonu onun konumunu okuyamayıp hata veriyordu.
    menu.resetOpener();
    let at = 0;
    [["Menü yazısını büyüt", 1], ["Menü yazısını küçült", -1]].forEach(([label, delta]) => {
      const b = new qx.ui.menu.Button(label).set({ font: "small", paddingTop: 2, paddingBottom: 2 });
      b.addListener("execute", () => shell.navFontStep(delta));
      menu.addAt(b, at++);
    });
    menu.addAt(new qx.ui.menu.Separator(), at);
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
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") {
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
    /** Açık menünün varsayılan bölme genişliği (kart 278 px + kenar boşlukları). */
    PANE_WIDTH: 296,

    /** Katlı menünün bölme genişliği (kart 102 px + kenar boşlukları). */
    RAIL_WIDTH: 120,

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
      /* Ölçüler referans tasarımdan (kart 278 px, iç boşluk 23, ana satır 56, alt satır 44, şerit 102). */
      ".atz{position:absolute;inset:6px 12px 6px 6px;display:flex;flex-direction:column;background:#fff;border-radius:30px;",
      "box-shadow:0 1px 3px rgba(0,0,0,.04),0 8px 28px rgba(0,0,0,.05);padding:22px 23px 23px;",
      "font-family:'Inter','Segoe UI Variable Text','Segoe UI',system-ui,-apple-system,'Noto Sans',Arial,sans-serif;color:#6b6b70}",
      ".atz,.atz *,.atz-fly,.atz-fly *{box-sizing:border-box}",
      ".atz .ic,.atz-fly .ic{fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;flex:none;pointer-events:none}",
      ".atz-logo{height:48px;display:flex;align-items:center;margin-bottom:24px;cursor:pointer;color:#111;flex:none}",
      ".atz-logo>*{filter:brightness(0) opacity(.9)}",
      ".atz-fold{position:absolute;right:-12px;top:34px;width:24px;height:24px;border-radius:50%;border:0;background:#fafafa;",
      "box-shadow:0 0 0 1px rgba(0,0,0,.04),0 1px 5px rgba(0,0,0,.08);color:#86868b;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0}",
      ".atz-fold:hover{color:#111}",
      ".atz-search{display:flex;align-items:center;gap:18px;height:44px;border:1px solid #ebebed;border-radius:12px;padding:0 5px 0 20px;",
      "color:#77777c;flex:none;cursor:text;background:#fff}",
      ".atz-search:focus-within{border-color:#b9b9bf}",
      ".atz-search input{flex:1;min-width:0;border:0;outline:0;background:none;font:inherit;color:#111;padding:0;user-select:text}",
      ".atz-search input::placeholder{color:#a5a5aa}",
      ".atz-keys{display:flex;gap:4px;flex:none}",
      ".atz-key{width:32px;height:32px;display:flex;align-items:center;justify-content:center;font-size:13px;border:1px solid #e9e9eb;",
      "border-bottom-width:2px;border-radius:8px;background:#fafafa;color:#66666b}",
      ".atz-scroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;margin:6px 0 8px;scrollbar-width:none}",
      ".atz-title{display:flex;align-items:center;justify-content:space-between;font-size:11px;letter-spacing:.04em;color:#9b9ba0;",
      "height:40px;padding:0 9px 0 20px;white-space:nowrap}",
      ".atz-title button{border:0;background:none;color:#9b9ba0;cursor:pointer;padding:0;display:flex}",
      ".atz-title button:hover{color:#111}",
      ".atz-sep{height:1px;margin:4px 36px 7px;background:linear-gradient(90deg,transparent,#e6e6e9 25%,#e6e6e9 75%,transparent)}",
      ".atz-row{display:flex;align-items:center;gap:18px;width:100%;height:56px;padding:0 22px;border-radius:12px;cursor:pointer;",
      "user-select:none;position:relative}",
      ".atz-row:hover{color:#111}",
      ".atz-row.on{background:#f8f8f9;color:#111;font-weight:500}",
      ".atz-row .atz-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".atz-chev{display:flex;margin:-8px -8px -8px -10px;padding:8px;transition:transform .15s;color:#77777c}",
      ".atz-row.open .atz-chev{transform:rotate(180deg)}",
      /* Alt liste: dikey çizgi ana simgenin ortasında (32 px), alt yazılar ana yazıyla aynı sütunda (60 px). */
      ".atz-kids{position:relative;margin:0 0 0 32px;padding:0 0 0 14px;list-style:none}",
      ".atz-kids>li{position:relative}",
      ".atz-kids>li::before{content:'';position:absolute;left:-14px;top:0;width:12px;height:22px;border-left:1.5px solid #e4e4e7;",
      "border-bottom:1.5px solid #e4e4e7;border-bottom-left-radius:8px}",
      ".atz-kids>li:not(:last-child)::after{content:'';position:absolute;left:-14px;top:12px;bottom:0;border-left:1.5px solid #e4e4e7}",
      ".atz-kids .atz-row{height:44px;padding:0 12px 0 14px;gap:8px;font-size:.93em}",
      ".atz-kids .atz-row.on{background:linear-gradient(#f8f8f9,#f8f8f9) 0 4px/100% 36px no-repeat}",
      ".atz-kids .atz-kids{margin-left:14px}",
      /* Gruplar: referanstaki kişi satırları (yuvarlak resim + durum noktası + tek satır ad). */
      ".atz-row.grp{gap:17px;padding:0 20px}",
      ".atz-row.grp .atz-chev{visibility:hidden}",
      ".atz-row.grp:hover .atz-chev,.atz-row.grp.open .atz-chev{visibility:visible}",
      ".atz-av{position:relative;width:24px;height:24px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;",
      "color:#fff;font-size:9.5px;font-weight:600}",
      ".atz-av::after{content:'';position:absolute;right:-2px;bottom:-2px;width:8px;height:8px;border-radius:50%;border:1.5px solid #fff;",
      "background:#ea4d4d}",
      ".atz-av.up::after{background:#4cbb6c}",
      ".atz-drop-before{box-shadow:0 -2px 0 #007aff}",
      ".atz-drop-after{box-shadow:0 2px 0 #007aff}",
      ".atz-user{display:flex;align-items:center;gap:16px;flex:none;height:68px;border:1px solid #ebebed;border-radius:18px;padding:0 18px 0 9px;",
      "cursor:pointer;background:#fff;user-select:none;color:#9b9ba0}",
      ".atz-user:hover{background:#fafafa}",
      ".atz-face{width:48px;height:48px;border-radius:12px;background:#e9e9ec;color:#3a3a3c;display:flex;align-items:center;",
      "justify-content:center;font-weight:600;font-size:15px;flex:none}",
      ".atz-who{flex:1;min-width:0;line-height:1.45}",
      ".atz-who b,.atz-who small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".atz-who b{color:#111;font-weight:500}",
      ".atz-who small{font-size:11px;letter-spacing:.02em;color:#c2c2c7}",
      /* Katlı: simge şeridi. */
      ".atz.rail{padding:22px 0 23px;align-items:stretch}",
      ".atz.rail .atz-logo{justify-content:center}",
      ".atz.rail .atz-search{justify-content:center;padding:0;width:56px;align-self:center;cursor:pointer}",
      ".atz.rail .atz-search input,.atz.rail .atz-keys,.atz.rail .atz-text,.atz.rail .atz-chev,",
      ".atz.rail .atz-who,.atz.rail .atz-user>.ic,.atz.rail .atz-title button{display:none}",
      ".atz.rail .atz-title{justify-content:center;padding:0}",
      ".atz.rail .atz-sep{margin:4px 22px 7px}",
      ".atz.rail .atz-row{justify-content:center;width:56px;margin:0 auto;padding:0}",
      ".atz.rail .atz-user{justify-content:center;width:64px;height:64px;padding:0;align-self:center}",
      /* Seçimi içeren üst öğenin altında, uçan kutunun satırlarına denk gelen boş satırlar ve ağaç çizgisi. */
      ".atz-stubs{margin:0 0 0 50px}",
      ".atz-stubs>li{height:44px}",
      /* Uçan alt menü: başlıksız, kart kenarına biner; satırları şeritteki ağaç çizgisinin dirsekleriyle aynı hizada. */
      ".atz-fly{position:fixed;z-index:50000;width:164px;overflow-y:auto;background:#fff;border-radius:14px;scrollbar-width:none;",
      "box-shadow:0 14px 36px rgba(0,0,0,.14),0 1px 4px rgba(0,0,0,.06);padding:0 2px;color:#6b6b70;",
      "font-family:'Inter','Segoe UI Variable Text','Segoe UI',system-ui,-apple-system,'Noto Sans',Arial,sans-serif}",
      ".atz-fly ul{list-style:none;margin:0;padding:0}",
      ".atz-fly .atz-row{height:44px;padding:0 14px;gap:6px;font-size:.93em}",
      ".atz-fly ul ul{margin-left:16px;padding-left:14px}"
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
    __dragged: false,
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
      logo.innerHTML = ankamon.ui.Logo.icon(36, "currentColor", true);
      logo.title = "Geliştiriciye yazın: eleştiri, öneri, teşekkür…";
      logo.addEventListener("click", () => ankamon.ui.DeveloperContactWindow.open());

      this.__fold = this.__el("button", "atz-fold", root);
      this.__fold.type = "button";
      this.__fold.innerHTML = this.__svg("M15 6l-6 6l6 6", 15);
      this.__fold.title = "Menüyü daralt";
      this.__fold.addEventListener("click", () => this.__shell.setNavCollapsed(!this.__collapsed));

      const box = this.__el("div", "atz-search", root);
      box.title = "Menüde ara (⌘S / Ctrl+S). Enter ilk eşleşeni açar, Esc temizler.";
      box.insertAdjacentHTML("beforeend", this.__svg("M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0 -14M20 20l-4 -4"));
      const input = this.__search = this.__el("input", null, box);
      input.placeholder = "Ara";
      input.autocomplete = "off";
      input.spellcheck = false;
      const keys = this.__el("span", "atz-keys", box);
      this.__el("span", "atz-key", keys, "⌘");
      this.__el("span", "atz-key", keys, "S");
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

      this.__el("div", "atz-title", this.__scroll, "ANA MENÜ");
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
        this.__openFlyout(this.__flyItem);
      }
    },

    __rowOf(item) {
      return [...this.__scroll.querySelectorAll(".atz-row")].find(el => el.atzItem === item) || null;
    },

    /** Grup satırını işaretçiyle sürükleyip başka bir grubun önüne/arkasına bırakma (sıra hesapta saklanır). */
    __makeDraggable(item, row) {
      row.addEventListener("pointerdown", down => {
        this.__dragged = false;
        if (down.button !== 0 || this.__collapsed) {
          return;
        }
        let target = null;
        let after = false;
        const clear = () => this.__scroll.querySelectorAll(".atz-drop-before,.atz-drop-after")
          .forEach(el => el.classList.remove("atz-drop-before", "atz-drop-after"));
        const move = e => {
          if (!this.__dragged && Math.abs(e.clientY - down.clientY) < 6) {
            return;
          }
          this.__dragged = true;
          clear();
          const over = [...this.__scroll.querySelectorAll(".atz-row.grp")].find(el => {
            const r = el.getBoundingClientRect();
            return e.clientY >= r.top && e.clientY <= r.bottom;
          });
          target = over && over.atzItem !== item && over.atzItem.getParent() === item.getParent() ? over.atzItem : null;
          if (target) {
            const r = over.getBoundingClientRect();
            after = e.clientY > r.top + r.height / 2;
            over.classList.add(after ? "atz-drop-after" : "atz-drop-before");
          }
        };
        const up = () => {
          document.removeEventListener("pointermove", move, true);
          document.removeEventListener("pointerup", up, true);
          clear();
          if (target) {
            this.__shell.navMove(item, target, after);
          }
        };
        document.addEventListener("pointermove", move, true);
        document.addEventListener("pointerup", up, true);
      });
    },

    /** Bir düğümün satırı ve (açıksa) alt ağacı. inFly: uçan kutudaki satır — alt ağaç hep çizilir. */
    __renderItem(item, parent, depth, inFly) {
      // Ağ'ın altındaki kök grup düğümleri «Gruplar» bölümünde.
      const kids = this.__kids(item).filter(n => !(this.__isGroupNode(n) && !item.getUserData("assetGroup")));
      const open = kids.length > 0 && item.getOpen();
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
      this.__el("span", "atz-text", row, group ? group.name : text);
      if (group) {
        row.classList.add("grp");
        this.__makeDraggable(item, row);
      }
      if (kids.length) {
        const chev = this.__el("span", "atz-chev", row);
        chev.innerHTML = this.__svg("M6 9l6 6l6 -6", 16);
        chev.addEventListener("click", e => {
          e.stopPropagation();
          item.setOpen(!item.getOpen());
        });
      }

      row.addEventListener("click", () => {
        if (this.__dragged) {
          this.__dragged = false;
          return;
        }
        if (rail) {
          this.__shell.navActivate(item);
          if (kids.length) {
            qx.event.Timer.once(() => this.__openFlyout(item), this, 30);
          }
          return;
        }
        if (kids.length && item.getOpen() && this.__contains(item)) {
          item.setOpen(false);
          return;
        }
        if (inFly && !kids.length) {
          this.__closeFlyout();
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
        // Alt menüsü olanda ipucu uçan kutunun üstüne biniyordu; olmayanda adı ipucu söyler.
        if (kids.length) {
          row.removeAttribute("title");
        } else if (!tip) {
          row.title = group ? group.name : text;
        }
        row.addEventListener("pointerenter", () => this.__openFlyout(item));
        row.addEventListener("pointerleave", () => this.__closeFlyoutSoon());
      }

      // Katlı şeritte alt ağaç uçan kutuda; seçimi içeren üst öğe altında ona yer ve ağaç çizgisi ayırır.
      if (rail && kids.length && this.__contains(item)) {
        const stubs = this.__el("ul", "atz-kids atz-stubs", parent);
        kids.forEach(() => this.__el("li", null, stubs));
      }
      if (open && !rail) {
        const ul = this.__el("ul", "atz-kids", parent);
        kids.forEach(child => this.__renderItem(child, this.__el("li", null, ul), depth + 1, inFly));
      }
    },

    __openFlyout(item) {
      this.__closeFlyout();
      const anchor = this.__rowOf(item);
      const kids = this.__kids(item).filter(n => !(this.__isGroupNode(n) && !item.getUserData("assetGroup")));
      if (!anchor || !kids.length || !this.__collapsed) {
        return;
      }
      this.__flyItem = item;
      const fly = this.__flyout = this.__el("div", "atz-fly", document.body);
      fly.style.fontSize = this.__root.style.fontSize;
      const ul = this.__el("ul", null, fly);
      kids.forEach(child => this.__renderItem(child, this.__el("li", null, ul), 2, true));
      fly.addEventListener("wheel", e => e.stopPropagation(), { passive: true });
      fly.addEventListener("pointerenter", () => clearTimeout(this.__flyTimer));
      fly.addEventListener("pointerleave", () => this.__closeFlyoutSoon());
      const card = this.__root.getBoundingClientRect();
      const r = anchor.getBoundingClientRect();
      const height = Math.min(ul.offsetHeight, window.innerHeight - 16);
      const top = Math.round(Math.max(8, Math.min(r.bottom - 2, window.innerHeight - height - 8)));
      const left = Math.round(card.right - 26);
      Object.assign(fly.style, { left: `${left}px`, top: `${top}px`, maxHeight: `${height}px` });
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
