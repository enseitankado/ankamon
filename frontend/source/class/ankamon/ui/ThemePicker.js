/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Tema seçimi, ön izlemeleriyle (kullanıcı isteği 2026-12-20: temaları teker teker denemek gerekmesin): her tema küçük bir
 * Ankamon ekranı olarak çizilir, üzerinde durunca büyür, tıklanınca seçilir. Görüntü dosyası yoktur — renk, yazı tipi, köşe, menü
 * ve düğme biçimi temanın kendi tanımından okunur (Registry.THEMES, AnkamonSet.SPECS), yeni tema kendiliğinden çizilir.
 */
qx.Class.define("ankamon.ui.ThemePicker", {
  extend: qx.ui.core.Widget,

  events: {
    /** Kullanıcı başka bir tema seçti (veri: tema anahtarı). */
    "pick": "qx.event.type.Data"
  },

  /** @param current {String} etkin temanın anahtarı */
  construct(current) {
    super();
    this.__current = this.__cursor = current;
    this.set({ focusable: true, keepFocus: false, height: 560, minWidth: 260 });
    this.__build();
    this.addListenerOnce("appear", () => {
      this.getContentElement().getDomElement().appendChild(this.__root);
      // Sütun sayısı genişliğe göre değişir: yükseklik içerikten.
      this.__observer = new ResizeObserver(() => {
        if (!this.isDisposed() && this.__root.offsetWidth) {
          this.__root.style.setProperty("--s", this.__root.querySelector(".ankt-shot").offsetWidth / ankamon.ui.ThemePicker.WIDTH);
          this.setHeight(Math.ceil(this.__root.offsetHeight));
        }
      });
      this.__observer.observe(this.__root);
    });
    this.addListener("disappear", () => this.__hideZoom());
    this.addListener("keypress", this.__onKeyPress, this);
    ["focusin", "focusout"].forEach(type => this.addListener(type, () => this.__root.classList.toggle("focus", type === "focusin")));
  },

  destruct() {
    this.__hideZoom();
    if (this.__observer) {
      this.__observer.disconnect();
    }
  },

  statics: {
    /** Oturum sahibinin tercihleri (masaüstü ön izlemesindeki duvar kâğıdı). */
    prefs: null,

    /** Ön izlemenin gerçek genişliği (px); küçük kartta (en az 158 px — kullanıcı isteği 2026-12-23) genişliğe göre ölçeklenir (CSS). */
    WIDTH: 340,

    GROUPS: [
      ["Ankamon", t => !!t.taze],
      ["Windows, macOS, Linux ve mobil", t => !!t.fluent],
      ["Klasik", () => true]
    ],

    /** Fluent dışındaki temaların düğme köşesi (px) — renk tanımında yok. */
    CORNERS: { "qx-classic": 0, graydient: 3, darktheme: 3, "qx-modern": 3, "qx-simple": 3, silverblue: 3, bernstein: 4 },

    CSS: [
      ".ankt{position:absolute;left:0;right:0;top:0;padding:2px;outline:0}",
      ".ankt h4{margin:0 0 5px;font-size:11.5px;font-weight:600;color:var(--mut)}.ankt h4:not(:first-child){margin-top:14px}",
      ".ankt-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(158px,1fr));gap:12px 14px}",
      ".ankt-card{cursor:pointer;min-width:0;color:var(--fg);font-size:12px;line-height:16px}",
      ".ankt-shot{position:relative;aspect-ratio:340/190;border-radius:7px;overflow:hidden;box-shadow:0 0 0 1px var(--bd)}",
      ".ankt-shot>.ankp{transform-origin:0 0;transform:scale(var(--s,.36))}",
      ".ankt-card:hover .ankt-shot{box-shadow:0 0 0 2px var(--mut)}",
      ".ankt-card.on .ankt-shot,.ankt-card.on:hover .ankt-shot{box-shadow:0 0 0 2.5px var(--pri)}",
      ".ankt.focus .ankt-card.cursor .ankt-shot{outline:2px dashed var(--pri);outline-offset:4px}",
      ".ankt-name{display:flex;align-items:center;gap:4px;margin-top:3px}",
      ".ankt-name span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ankt-card.on .ankt-name{font-weight:600}",
      ".ankt-name svg{flex:none;margin:0!important;color:var(--pri)}",
      ".ankt.busy{opacity:.55;pointer-events:none}",
      ".ankt-zoom{position:fixed;z-index:60000;border-radius:10px;overflow:hidden;pointer-events:none;box-shadow:0 14px 40px rgba(0,0,0,.4),0 0 0 1px rgba(127,127,127,.5)}",
      ".ankt-zoom p{margin:0;padding:5px 10px;font-size:12px;background:#26262b;color:#fff}",
      /* Ön izleme: gerçek ölçüde küçük bir Ankamon ekranı */
      ".ankp,.ankp *{box-sizing:border-box}",
      ".ankp{width:340px;height:190px;display:flex;flex-direction:column;font-size:11px;line-height:1.2;text-align:left;user-select:none;overflow:hidden;background:var(--page);color:var(--text)}",
      ".ankp-head{flex:none;height:21px;display:flex;align-items:center;gap:6px;padding:0 8px;background:var(--head);color:var(--head-fg);font-weight:600}",
      ".ankp-head i{margin-left:auto;font-style:normal;font-weight:400;opacity:.85}",
      ".ankp-body{flex:1;min-height:0;display:flex}",
      ".ankp-nav{flex:none;width:112px;padding:5px 4px;background:var(--nav);border-right:1px solid var(--bd);color:var(--text)}",
      ".ankp-row{height:21px;display:flex;align-items:center;gap:6px;padding:0 7px;white-space:nowrap;border-radius:var(--rr,0);margin:1px 0}",
      ".ankp-row i{flex:none;width:9px;height:9px;border-radius:2.5px;background:currentColor;opacity:.65}",
      ".ankp-row em{margin-left:auto;font-style:normal;font-size:9px;border-radius:7px;padding:1px 5px}",
      ".ankp-row.sel{background:var(--sel);color:var(--sel-fg);font-weight:600}",
      ".ankp-row.kid{margin-left:12px;height:19px}",
      ".ankp-main{flex:1;min-width:0;padding:8px 9px;display:flex;flex-direction:column;gap:7px}",
      ".ankp-tools{display:flex;gap:6px;align-items:center}",
      ".ankp-tools b{flex:1;font-size:12.5px}.ankp-tools span{white-space:nowrap}",
      ".ankp .pv-button-box,.ankp .pv-primary-button-box{display:block;padding:3px 9px;border:1px solid var(--bd);border-radius:var(--corner);background:var(--btn);font-weight:400}",
      ".ankp .pv-primary-button-box{background:var(--pri);border-color:var(--pri);color:var(--pri-fg)}",
      ".ankp-table{flex:1;min-height:0;border:1px solid var(--bd);border-radius:min(var(--corner),6px);overflow:hidden;background:var(--panel);font-size:10px}",
      ".ankp-table div{display:grid;grid-template-columns:1.3fr 1fr .8fr;align-items:center;height:19px;padding:0 7px;border-bottom:1px solid var(--bd)}",
      ".ankp-table div:first-child{color:var(--mut);font-weight:600}",
      ".ankp-table .mark{background:color-mix(in srgb,var(--pri) 24%,transparent)}",
      ".ankp-table s{text-decoration:none}.ankp-table s.ok{color:var(--ok)}.ankp-table s.warn{color:var(--warn)}",
      /* Kart menülü temalar: değişkenler ui.TazeNav'ınkiler (önek k-) */
      ".ankp.kart .ankp-body{padding:6px;gap:6px}",
      ".ankp.kart .ankp-nav{width:118px;padding:0;display:flex;overflow:hidden;background:var(--k-card);border:1px solid var(--k-bd);border-radius:min(var(--k-rad),14px);box-shadow:var(--k-card-sh);color:var(--k-fg);font-family:var(--k-font,'Ankamon Simge'),'Segoe UI',system-ui,'Helvetica Neue','Noto Sans',Arial,sans-serif}",
      ".ankp.kart.duo .ankp-nav{width:134px}",
      ".ankp-bar{flex:none;width:21px;display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px 0;background:var(--k-bar-bg);color:var(--k-bar-fg)}",
      ".ankp-bar i{width:11px;height:11px;border-radius:3px;background:currentColor;opacity:.8}",
      ".ankp.kart .ankp-list{flex:1;min-width:0;padding:6px 5px}",
      ".ankp-logo{display:flex;align-items:center;gap:4px;font-weight:700;padding:0 4px 5px}.ankp-logo i{width:6px;height:6px;border-radius:50%}",
      ".ankp-find{height:18px;border:1px solid var(--k-inp-bd);border-radius:min(var(--k-rr),9px);background:var(--k-inp-bg);box-shadow:var(--k-inp-sh);color:var(--k-inp-mut);font-size:9px;padding:3px 7px;margin-bottom:4px}",
      ".ankp.kart .ankp-row{border-radius:min(var(--k-rr),11px);padding:0 6px}",
      ".ankp.kart .ankp-row i{color:var(--k-ic)}.ankp.kart .ankp-row.sel i{color:inherit}",
      ".ankp.kart .ankp-row.sel{background:var(--k-on-bg);color:var(--k-on-fg);box-shadow:var(--k-on-sh)}",
      ".ankp.kart .ankp-row.in{background:var(--k-in-bg);color:var(--k-in-fg)}",
      ".ankp.kart .ankp-row em{background:var(--k-badge);color:var(--k-badge-fg)}",
      ".ankp.kart .ankp-kids{border-left:1px solid var(--k-line);margin-left:10px;padding-left:4px}.ankp.kart .ankp-row.kid{margin-left:0}",
      ".ankp.kart.caps .ankp-row.top{text-transform:uppercase;font-size:10px}",
      ".ankp.kart.bars .ankp-row.top:not(.sel){background:var(--k-bar-row)}",
      ".ankp.kart.box .ankp-row.end{background:var(--k-box-bg);color:var(--k-box-fg);margin-top:5px}",
      ".ankp.kart.tiles .ankp-row i,.ankp.kart.duotone .ankp-row i{outline:3px solid #F0F2F6}.ankp.kart.duotone .ankp-row i{outline-color:var(--k-tile)}.ankp.kart.tiles .ankp-row.sel i{outline:0}",
      ".ankp.kart.hues .ankp-row.top i{width:12px;height:12px;border-radius:var(--k-disc-rad);opacity:1;box-shadow:var(--k-disc-sh)}",
      /* Masaüstü modunda ön izleme (ui.desktop): duvar kâğıdı, simgeler, bir pencere, görev çubuğu */
      ".ankp.masa .ankp-body{position:relative;background:var(--wall)}",
      ".ankp-icons{flex:none;width:58px;padding:9px 0 0;display:flex;flex-direction:column;align-items:center;gap:8px;color:var(--wall-fg);font-size:9px}",
      ".ankp-icons i{display:block;width:21px;height:21px;margin:0 auto 3px;border-radius:6px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.35)}",
      ".ankp-icons i::after{content:'';display:block;width:9px;height:9px;margin:0 auto;position:relative;top:6px;border-radius:2.5px;background:var(--deep)}",
      ".ankp-win{flex:1;min-width:0;margin:9px 12px 10px 0;display:flex;flex-direction:column;border-radius:min(var(--corner),8px);overflow:hidden;background:var(--panel);border:1px solid var(--bd);border-top:2.5px solid var(--pri);box-shadow:0 5px 14px rgba(0,0,0,.35)}",
      ".ankp-cap{flex:none;display:flex;align-items:center;height:16px;padding:0 6px;font-size:9.5px;font-weight:600}.ankp-cap i{margin-left:auto;font-style:normal;letter-spacing:4px;opacity:.75}",
      ".ankp-win .ankp-main{padding:3px 7px 7px;gap:5px;background:none;border:0;box-shadow:none}",
      ".ankp-task{flex:none;height:21px;display:flex;align-items:center;gap:7px;padding:0 7px;background:var(--bar);color:var(--bar-fg);font-size:10px;border-top:1px solid var(--bar-line)}",
      ".ankp-task b{padding:2px 6px;border-radius:4px}.ankp-task span{padding:2px 8px;border-radius:4px;background:var(--bar-on);color:var(--bar-on-fg);border-bottom:2px solid var(--bar-acc)}.ankp-task em{margin-left:auto;font-style:normal}",
      ".ankp.kart .ankp-main{border:1px solid var(--stage-bd);border-radius:min(var(--k-rad),14px);background:var(--stage);box-shadow:var(--k-card-sh)}"
    ].join(""),

    /**
     * Temanın renk tanımından okunan renk: ad → ad zinciri çözülür; çözülemeyen (qooxdoo'nun çalışma anında hesapladığı) renkte
     * `fallback` döner.
     */
    __color(colors, name, fallback) {
      let value = colors[name];
      for (let i = 0; i < 6 && typeof value === "string" && typeof colors[value] === "string"; i++) {
        value = colors[value];
      }
      return typeof value === "string" && /^(#|rgb|white$|black$)/i.test(value) ? value : fallback;
    },

    __dark(color) {
      const [r, g, b] = qx.util.ColorUtil.stringToRgb(color);
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.5;
    },

    /** Temanın düğme biçimi (AnkamonSet skin) yalnız bu ön izlemenin içine: .qx-… → .ankp-N .pv-…; öteki kurallar atlanır. */
    __skin(n) {
      const rules = [];
      ankamon.theme.AnkamonSet.SPECS[n].skin.replace(/([^{}]+)\{([^}]*)\}/g, (all, selectors, body) => {
        const own = selectors.split(",").map(s => s.trim()).filter(s => /^\.qx-(primary-)?button-box$/.test(s));
        if (own.length) {
          rules.push(own.map(s => `.ankp-${n} ${s.replace(".qx-", ".pv-")}`).join(",") + `{${body}}`);
        }
      });
      return rules.join("");
    },

    /** @return {String} temanın ön izlemesi (HTML), o an geçerli görünüm modunda (ui.desktop.Mode) */
    preview(key) {
      const C = ankamon.ui.ThemePicker;
      const entry = ankamon.theme.Registry.THEMES[key];
      const spec = entry.ank ? ankamon.theme.AnkamonSet.SPECS[entry.ank] : null;
      const a = spec ? spec.app : {};
      const meta = spec ? null : entry.theme.meta;
      const colors = meta ? meta.color.colors : {};
      const color = (name, own, fallback) => own || C.__color(colors, name, fallback);
      const surface = color("surface", spec && (spec.dark ? spec.tint[0] : spec.tint[1]), "#ffffff");
      const ink = C.__dark(surface) ? "#f2f2f2" : "#1d1d1f";
      const text = color("text", a.text, ink);
      const primary = color("primary", spec && spec.accent, "#0067c0");
      const nav = color("app-nav", a.nav, surface);
      const navDark = C.__dark(nav);
      const vars = {
        page: color("app-background", a.bg, surface), head: color("app-header", a.header, primary), "head-fg": color("app-header-text", a.text, "#ffffff"),
        // Yazı rengi temada zeminle aynı koyulukta tanımlıysa (qooxdoo onu başka yerde ezer) okunur olanı.
        text: C.__dark(text) === C.__dark(surface) ? ink : text, nav, bd: color("app-border", a.border, "#cccccc"), mut: color("app-muted", a.muted, "#777777"),
        pri: primary, "pri-fg": C.__dark(primary) ? "#ffffff" : "#111111", panel: surface, btn: surface, ok: color("app-ok", a.ok, "#1e9e4a"),
        warn: color("app-warn", a.warn, "#b86e00"), sel: `color-mix(in srgb,${primary} ${navDark ? 45 : 26}%,${nav})`, "sel-fg": navDark ? "#ffffff" : "#111111",
        corner: `${key in C.CORNERS ? C.CORNERS[key] : 5}px`
      };
      let cls = "ankp";
      let family = spec ? (spec.font || []).join(",") : "";
      if (!spec && meta.font.fonts.default) {
        family = [].concat(meta.font.fonts.default.family || []).join(",");
      }
      const row = (label, c = "", badge = "", disc = "") => `<div class="ankp-row ${c}"><i${disc && ` style="background:${disc}"`}></i>${label}${badge && `<em>${badge}</em>`}</div>`;
      let navHtml;
      if (entry.taze) {
        const layout = spec ? spec.nav : {};
        const stage = spec ? spec.stage : {};
        const own = Object.assign({}, ankamon.ui.TazeNav.VARS, layout.vars);
        Object.keys(own).forEach(k => { vars["k-" + k] = String(own[k]).replace(/var\(--/g, "var(--k-"); });
        Object.assign(vars, { stage: stage.bg || surface, "stage-bd": stage.bd || own.bd, page: stage.page || vars.nav });
        if (stage.bg) {
          vars.panel = "transparent";
        }
        cls += " kart" + ["duo", "box", "tiles", "duotone", "caps", "bars", "hues"].filter(k => layout[k]).map(k => " " + k).join("") + (spec ? ` ankp-${entry.ank}` : "");
        const disc = id => (layout.hues ? ankamon.ui.TazeNav.hue(layout.hues, id).disc : "");
        navHtml = (layout.duo ? `<div class="ankp-bar">${"<i></i>".repeat(5)}</div>` : "") + '<div class="ankp-list"><div class="ankp-logo">' +
          (layout.logo === "dots" ? ["#F0655A", "#F6BE4F", "#62C554"].map(c => `<i style="background:${c}"></i>`).join("") : "") + "Ankamon</div>" +
          '<div class="ankp-find">Menüde ara…</div>' + row("Genel bakış", "top", "", disc("dashboard")) + row("Ağ", "top in", "", disc("devices")) +
          `<div class="ankp-kids">${row("Varlıklar", "kid sel")}${row("Salonlar", "kid", "12/30")}</div>` + row("Sistem", "top end", "", disc("system")) + "</div>";
      } else {
        navHtml = row("<b>Genel bakış</b>") + row("<b>Ağ</b>") + row("Varlıklar", "kid sel") + row("Salonlar", "kid") + row("<b>Sağlık</b>") + row("<b>Sistem</b>");
      }
      if (ankamon.ui.desktop.Mode.isDesktop()) {
        const L = ankamon.ui.desktop.Look;
        const dark = entry.ank ? !!spec.dark : C.__dark(surface);
        const nav = entry.taze ? Object.assign({}, ankamon.ui.TazeNav.VARS, spec ? spec.nav.vars : null) : null;
        const d = L.palette({ surface, primary, "app-header": vars.head, "app-nav": vars.nav, text: vars.text, "app-warn": vars.warn, "app-ok": vars.ok }, dark, nav);
        const wall = L.wall((ankamon.ui.ThemePicker.prefs || {})[L.WALL_KEY], d);
        Object.assign(vars, { wall: wall.css, "wall-fg": wall.dark ? "#ffffff" : "#15181c", deep: d.deep, bar: d.bar, "bar-fg": d.fg, "bar-line": d.line,
          "bar-on": d.on, "bar-on-fg": d["on-fg"], "bar-acc": d.accent });
        cls += " masa";
      }
      const style = Object.keys(vars).map(k => `--${k}:${vars[k]}`).join(";") + (family ? `;font-family:${family}` : "");
      const line = (name, ip, state, label, c = "") => `<div class="${c}"><s>${name}</s><s>${ip}</s><s class="${state}">${label}</s></div>`;
      const table = `<div class="ankp-table">${line("Ad", "IP", "", "Durum")}${line("Tahta-01", "10.0.0.11", "ok", "Açık")}` +
        `${line("Tahta-02", "10.0.0.12", "ok", "Açık", "mark")}${line("Lab-07", "10.0.0.27", "warn", "Uyarı")}${line("Yazıcı", "10.0.0.40", "ok", "Açık")}</div>`;
      const tools = '<div class="ankp-tools"><b>Varlıklar</b><span class="pv-button-box">Dışa aktar</span><span class="pv-primary-button-box">Tara</span></div>';
      if (ankamon.ui.desktop.Mode.isDesktop()) {
        return `<div class="${cls}" style="${qx.bom.String.escape(style)}"><div class="ankp-body"><div class="ankp-icons">` +
          ["Varlıklar", "Salonlar", "Sağlık", "Ayarlar"].map(name => `<div><i></i>${name}</div>`).join("") + "</div>" +
          `<div class="ankp-win"><div class="ankp-cap">Varlıklar<i>–▢✕</i></div><div class="ankp-main">${tools.replace("<b>Varlıklar</b>", "<b></b>")}${table}</div></div></div>` +
          '<div class="ankp-task"><b>Başlat</b><span>Varlıklar</span><em>10:30</em></div></div>';
      }
      return `<div class="${cls}" style="${qx.bom.String.escape(style)}">` +
        (entry.taze ? "" : '<div class="ankp-head">Ankamon<i>Çıkış</i></div>') +
        `<div class="ankp-body"><div class="ankp-nav">${navHtml}</div><div class="ankp-main">` +
        `${tools}${table}</div></div></div>`;
    }
  },

  members: {
    __current: null,
    __cursor: null,
    __root: null,
    __cards: null,
    __observer: null,
    __zoom: null,
    __zoomTimer: null,

    __build() {
      const C = ankamon.ui.ThemePicker;
      const { THEMES } = ankamon.theme.Registry;
      const esc = qx.bom.String.escape;
      if (!document.getElementById("ankamon-theme-picker-css")) {
        const style = document.createElement("style");
        style.id = "ankamon-theme-picker-css";
        style.textContent = C.CSS + Object.keys(ankamon.theme.AnkamonSet.SPECS).map(n => C.__skin(n)).join("");
        document.head.appendChild(style);
      }
      const own = name => {
        const M = qx.theme.manager.Color.getInstance();
        const value = M.isDynamic(name) ? M.resolve(name) : null;
        return typeof value === "string" ? value : null;
      };
      const root = this.__root = document.createElement("div");
      root.className = "ankt";
      const dark = C.__dark(own("surface") || "#ffffff");
      const look = { fg: dark ? "#f2f2f2" : "#1d1d1f", mut: own("app-muted") || "#777777", bd: own("app-border") || "#cccccc", pri: own("primary") || "#0067c0" };
      Object.keys(look).forEach(k => root.style.setProperty("--" + k, look[k]));
      const left = new Set(Object.keys(THEMES));
      C.GROUPS.forEach(([title, test]) => {
        const keys = [...left].filter(key => test(THEMES[key]));
        keys.forEach(key => left.delete(key));
        root.insertAdjacentHTML("beforeend", `<h4>${title}</h4><div class="ankt-grid">` + keys.map(key => {
          const label = THEMES[key].label;
          // «Açık (Mavi)» gibi adlarda parantez adın kendisidir; ötekilerde açıklama, yalnız büyük ön izlemede.
          const name = /^(Açık|Koyu) /.test(label) ? label : label.replace(/ \(.*\)$/, "");
          return `<div class="ankt-card" data-key="${key}"><div class="ankt-shot">${C.preview(key)}</div>` +
            `<div class="ankt-name"><span>${esc(name)}</span></div></div>`;
        }).join("") + "</div>");
      });
      this.__cards = [...root.querySelectorAll(".ankt-card")];
      this.__cards.forEach(card => {
        card.addEventListener("click", () => this.__choose(card.dataset.key));
        card.addEventListener("pointerenter", e => e.pointerType === "mouse" && this.__showZoomSoon(card));
        card.addEventListener("pointerleave", () => this.__hideZoom());
      });
      this.__mark();
    },

    /** Etkin tema ve klavye imleci. */
    __mark() {
      this.__cards.forEach(card => {
        const on = card.dataset.key === this.__current;
        card.classList.toggle("on", on);
        card.classList.toggle("cursor", card.dataset.key === this.__cursor);
        const name = card.querySelector(".ankt-name");
        const tick = name.querySelector("svg");
        if (on && !tick) {
          name.insertAdjacentHTML("afterbegin", ankamon.ui.IconSet.svg("check", 12));
        } else if (!on && tick) {
          tick.remove();
        }
      });
    },

    __choose(key) {
      this.__hideZoom();
      this.__cursor = key;
      if (key !== this.__current) {
        this.fireDataEvent("pick", key);
      }
      this.__mark();
    },

    /** Seçim işlenirken (true) kartlar kapanır; başarısız olursa (false) yeniden açılır. */
    setBusy(busy) {
      this.__root.classList.toggle("busy", busy);
    },

    /** Ok tuşları kartlar arasında gezer, Enter/Boşluk seçer. */
    __onKeyPress(e) {
      const at = this.__cards.findIndex(card => card.dataset.key === this.__cursor);
      const key = e.getKeyIdentifier();
      if (key === "Enter" || key === "Space") {
        this.__choose(this.__cursor);
        e.stop();
        return;
      }
      let next = { Left: this.__cards[at - 1], Right: this.__cards[at + 1] }[key];
      if (key === "Up" || key === "Down") {
        // Aynı sütunda en yakın üst/alt satır.
        const from = this.__cards[at].getBoundingClientRect();
        const rows = this.__cards.map(card => ({ card, r: card.getBoundingClientRect() })).filter(x => (key === "Down" ? x.r.top > from.top + 5 : x.r.top < from.top - 5));
        const top = key === "Down" ? Math.min(...rows.map(x => x.r.top)) : Math.max(...rows.map(x => x.r.top));
        const line = rows.filter(x => Math.abs(x.r.top - top) < 5).sort((p, q) => Math.abs(p.r.left - from.left) - Math.abs(q.r.left - from.left));
        next = line.length ? line[0].card : null;
      }
      if (next) {
        this.__cursor = next.dataset.key;
        this.__mark();
        next.scrollIntoView({ block: "nearest" });
        e.stop();
      }
    },

    /** Kartın üzerinde durunca tema gerçek ölçüsünde, kartın altında (sığmazsa üstünde) gösterilir. */
    __showZoomSoon(card) {
      this.__hideZoom();
      this.__zoomTimer = setTimeout(() => {
        const C = ankamon.ui.ThemePicker;
        const r = card.getBoundingClientRect();
        const zoom = this.__zoom = document.createElement("div");
        zoom.className = "ankt-zoom";
        zoom.innerHTML = C.preview(card.dataset.key) + `<p>${qx.bom.String.escape(ankamon.theme.Registry.THEMES[card.dataset.key].label)}</p>`;
        document.body.appendChild(zoom);
        const left = Math.max(8, Math.min((r.left + r.right - C.WIDTH) / 2, window.innerWidth - C.WIDTH - 8));
        const below = r.bottom + 6;
        zoom.style.left = `${Math.round(left)}px`;
        zoom.style.top = `${Math.round(below + zoom.offsetHeight + 8 <= window.innerHeight ? below : r.top - zoom.offsetHeight - 6)}px`;
      }, 350);
    },

    __hideZoom() {
      clearTimeout(this.__zoomTimer);
      if (this.__zoom) {
        this.__zoom.remove();
        this.__zoom = null;
      }
    }
  }
});
