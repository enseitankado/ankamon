/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Masaüstü modunun renkleri ve biçimi: duvar kâğıdı, simgeler, görev çubuğu, Başlat. Hiçbir temaya ayrı renk yazılmaz; hepsi uygulanmış
 * temanın renklerinden hesaplanır ve yazılar zeminlerine karşı en az 4,5:1 karşıtlığa getirilir. Kart temalarında (Ankamon …) çubuk ve
 * Başlat, o temanın menü kartının renklerini alır: masaüstünde de aynı tema olduğu görülsün.
 */
qx.Class.define("ankamon.ui.desktop.Look", {
  type: "static",

  statics: {
    /** Duvar kâğıdı desenleri: [anahtar, ad]. */
    WALLS: [
      ["dalga", "Dalga"], ["isik", "Işık"], ["petek", "Petek"], ["cizgi", "Çizgi"], ["acik", "Açık"], ["duz", "Düz"]
    ],
    WALL_KEY: "desktop.wall",
    MIN: 4.7,

    /** Rengi, zemine karşı oran sağlanana dek siyaha ya da beyaza yaklaştırır. */
    ensure(color, bg, ratio) {
      const S = ankamon.theme.SemanticColor;
      const target = S.contrast("#ffffff", bg) >= S.contrast("#000000", bg) ? "#ffffff" : "#000000";
      let c = color;
      for (let i = 0; i < 20 && S.contrast(c, bg) < ratio; i++) {
        c = this.mix(c, target, 0.12);
      }
      return c;
    },

    mix(a, b, t) {
      const C = qx.util.ColorUtil;
      const x = C.stringToRgb(a);
      const y = C.stringToRgb(b);
      return C.rgbToHexString([0, 1, 2].map(i => Math.round(x[i] + (y[i] - x[i]) * t)));
    },

    /** @return {String|null} #rrggbb; renk değilse (degrade, hesaplanan renk) null */
    __hex(value) {
      try {
        return typeof value === "string" && /^(#[0-9a-f]{3,6}$|rgb\(|white$|black$)/i.test(value)
          ? qx.util.ColorUtil.rgbToHexString(qx.util.ColorUtil.stringToRgb(value).slice(0, 3)) : null;
      } catch (e) {
        return null;
      }
    },

    /** Uygulanmış temanın masaüstü renkleri. */
    colors() {
      const R = ankamon.theme.Registry;
      const own = {};
      ["surface", "primary", "app-header", "app-nav", "text", "app-warn", "error", "app-ok"].forEach(role => {
        own[role] = ankamon.theme.SemanticColor.resolve(role, null);
      });
      return this.palette(own, R.isDark(), R.isTaze() ? Object.assign({}, ankamon.ui.TazeNav.VARS, (R.navSpec() || {}).vars) : null);
    },

    /**
     * @param own {Map} temanın renkleri (surface, primary, app-header, app-nav, text, app-warn, error, app-ok)
     * @param dark {Boolean} koyu tema mı  @param nav {Map|null} kart temasının menü değişkenleri (ui.TazeNav.VARS)
     */
    palette(own, dark, nav) {
      const S = ankamon.theme.SemanticColor;
      const C = qx.util.ColorUtil;
      const hex = (role, fallback) => this.__hex(own[role]) || fallback;
      const sat = c => C.rgbToHsb(C.stringToRgb(c))[1];
      const surface = hex("surface", dark ? "#202020" : "#ffffff");
      const primary = hex("primary", "#0067c0");
      // Duvar kâğıdının ana rengi: temanın vurgu rengi; vurgu gri/siyahsa başlık ya da menü rengi, o da griyse kurşuni.
      const tint = [primary, hex("app-header", primary), hex("app-nav", primary)].find(c => sat(c) >= 18) || "#47566b";
      let deep = tint;
      for (let i = 0; i < 24 && S.contrast(deep, "#ffffff") < (dark ? 8 : 5.6); i++) {
        deep = this.mix(deep, "#000000", 0.09);
      }
      const bar = (nav && this.__hex(nav.card)) || hex("app-nav", surface);
      const fg = this.ensure((nav && this.__hex(nav.fg)) || hex("text", S.readableOn(bar)), bar, 7);
      const accent = S.contrast(primary, bar) >= 3 ? primary : this.ensure(primary, bar, 3);
      const on = this.mix(bar, accent, 0.18);
      return {
        dark, surface, primary, deep, bar, accent, on,
        deeper: this.mix(deep, "#000000", 0.38),
        glow: this.ensure(this.mix(deep, "#ffffff", 0.14), "#ffffff", 5),
        pale: this.mix(tint, dark ? "#1c2026" : "#ffffff", dark ? 0.72 : 0.8),
        paler: this.mix(tint, dark ? "#101317" : "#ffffff", dark ? 0.88 : 0.93),
        fg, mut: this.ensure(this.mix(fg, bar, 0.3), bar, this.MIN), hover: this.mix(bar, fg, 0.09), "on-fg": this.ensure(fg, on, 7),
        line: this.mix(bar, fg, 0.18), "bar-img": nav && nav["card-img"] !== "none" ? nav["card-img"] : "none",
        warn: this.ensure(hex("app-warn", "#b86e00"), bar, this.MIN), bad: this.ensure(hex("error", "#c5221f"), bar, this.MIN),
        ok: this.ensure(hex("app-ok", "#1e8e4a"), bar, this.MIN), btn: this.ensure(accent, "#ffffff", this.MIN), edge: this.ensure(primary, surface, 3.2)
      };
    },

    /** Duvar kâğıdının CSS zemini; dark: üstündeki yazı beyaz mı. @param c {Map} colors() */
    wall(name, c) {
      const svg = (w, h, body) => `url("data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'>${body}</svg>`)}")`;
      const base = `linear-gradient(150deg,${c.glow} 0%,${c.deep} 48%,${c.deeper} 100%)`;
      switch (name) {
        case "isik":
          return { dark: true, css: `radial-gradient(ellipse at 74% 16%,${c.glow} 0%,transparent 58%),linear-gradient(180deg,${c.deep},${c.deeper})` };
        case "petek":
          return { dark: true, css: `${svg(56, 97, `<path d='M28 1L55 16.5V48L28 63.5L1 48V16.5ZM28 63.5V96' fill='none' stroke='#ffffff' stroke-opacity='.07' stroke-width='1.5'/>`)},${base}` };
        case "cizgi":
          return { dark: true, css: `repeating-linear-gradient(118deg,rgba(255,255,255,.035) 0 2px,transparent 2px 26px),${base}` };
        case "acik":
          return { dark: c.dark, css: `linear-gradient(155deg,${c.paler},${c.pale})` };
        case "duz":
          return { dark: true, css: c.deep };
        default:
          return { dark: true, css: `${svg(1600, 900,
            `<path d='M0 610C260 500 470 690 760 610S1260 430 1600 560V900H0Z' fill='#000' fill-opacity='.10'/>` +
            `<path d='M0 720C330 600 560 800 900 700S1380 590 1600 680V900H0Z' fill='#000' fill-opacity='.12'/>` +
            `<path d='M0 420C300 330 560 520 880 400S1400 270 1600 350' fill='none' stroke='#fff' stroke-opacity='.10' stroke-width='2'/>`)} center bottom/cover no-repeat,${base}` };
      }
    },

    /** Renk değişkenlerini ve biçimi belgeye yazar (arayüz kurulurken bir kez; tema değişince sayfa yeniden yüklenir). */
    install() {
      const c = this.colors();
      c.edge = this.ensure(c.primary, this.__caption() || c.surface, 3.2); // etkin pencerenin çizgisi başlık çubuğunun üstünde durur
      // Yazı tipi temanınki: çubuk ve Başlat, pencerelerin içiyle aynı yazıyla.
      const font = qx.theme.manager.Font.getInstance().resolve("default");
      const family = font && font.getFamily && font.getFamily();
      const root = Object.keys(c).filter(k => typeof c[k] === "string").map(k => `--d-${k}:${c[k]}`).join(";");
      this.__style().textContent = `:root{${root};--d-h:${ankamon.ui.desktop.Mode.barHeight()}px${
        family && family.length ? `;--d-font:${family.map(f => (/^[a-z-]+$/i.test(f) ? f : `"${f.replace(/"/g, "")}"`)).join(",")}` : ""}}${this.CSS}`;
      document.documentElement.classList.toggle("ankd-touch", ankamon.theme.Registry.isTouch());
    },

    /** Temanın etkin pencere başlığının zemini (düz renk ya da geçişin başı); bilinmiyorsa null. */
    __caption() {
      try {
        const style = qx.theme.manager.Appearance.getInstance().styleFrom("window/captionbar", { active: true }) || {};
        const deco = style.decorator && qx.theme.manager.Decoration.getInstance().resolve(style.decorator);
        const color = style.backgroundColor || (deco && deco.getStartColor && deco.getStartColor()) || null;
        return color && this.__hex(qx.theme.manager.Color.getInstance().resolve(color));
      } catch (e) {
        return null;
      }
    },

    remove() {
      this.__style().remove();
    },

    __style() {
      return document.getElementById("ankamon-desktop-css") ||
        document.head.appendChild(Object.assign(document.createElement("style"), { id: "ankamon-desktop-css" }));
    },

    CSS: [
      ".ankd,.ankd *{box-sizing:border-box}",
      ".ankd{font-family:var(--d-font,'Segoe UI',system-ui,'Helvetica Neue','Noto Sans',Arial,sans-serif);font-size:13px;line-height:1.3;user-select:none;-webkit-user-select:none}",
      ".ankd button{font:inherit;color:inherit;border:0;background:none;padding:0;margin:0;cursor:pointer;text-align:inherit}",
      ".ankd svg{flex:none;display:block;margin:0!important}",
      /* Masaüstü */
      ".ankd-desk{position:absolute;inset:0;overflow:hidden;outline:0}",
      ".ankd-icons{position:absolute;left:8px;top:8px;bottom:4px;display:grid;grid-auto-flow:column;grid-template-rows:repeat(var(--rows,6),var(--ch,88px));grid-auto-columns:var(--cw,92px);gap:2px}",
      ".ankd-icon{position:relative;display:flex!important;flex-direction:column;align-items:center;gap:5px;padding:7px 3px 3px!important;border-radius:8px;text-align:center!important;touch-action:none}",
      ".ankd-icon .t{width:44px;height:44px;border-radius:11px;display:flex;align-items:center;justify-content:center;background:#fff;color:var(--d-deep);box-shadow:0 1px 3px rgba(0,0,0,.35)}",
      ".ankd-icon b{font-weight:500;font-size:12px;line-height:1.2;max-width:100%;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}",
      ".ankd-desk.dark .ankd-icon b{color:#fff;text-shadow:0 1px 2px rgba(0,0,0,.55)}.ankd-desk.light .ankd-icon b{color:#15181c}",
      ".ankd-icon em{position:absolute;top:2px;left:calc(50% + 8px);font-style:normal;font-size:11px;font-weight:600;line-height:17px;padding:0 6px;border-radius:9px;background:#15181c;color:#fff;border:1px solid rgba(255,255,255,.75);white-space:nowrap}",
      ".ankd-icon em.bad{background:#b3261e}.ankd-icon em.warn{background:#8a5200}",
      ".ankd-icon:hover{background:rgba(127,127,127,.22)}.ankd-desk.dark .ankd-icon:hover{background:rgba(255,255,255,.14)}",
      ".ankd-icon:active{transform:scale(.97)}",
      ".ankd-desk:focus-visible .ankd-icon.cur,.ankd-desk.keys .ankd-icon.cur{outline:2px solid #fff;outline-offset:-2px;box-shadow:0 0 0 1px #15181c}",
      ".ankd-icon.drag{opacity:.55}.ankd-icon.drop::before{content:'';position:absolute;left:6px;right:6px;top:-3px;height:3px;border-radius:2px;background:#fff;box-shadow:0 0 0 1px #15181c}",
      ".ankd-touch .ankd-icon .t{width:52px;height:52px}",
      /* İlk not */
      ".ankd-note{position:fixed;right:18px;top:56px;z-index:400000;width:330px;max-width:calc(100vw - 36px);padding:14px 16px;border-radius:10px;background:var(--d-bar);color:var(--d-fg);border:1px solid var(--d-line);box-shadow:0 10px 34px rgba(0,0,0,.35)}",
      ".ankd-note b{display:block;margin-bottom:6px;font-size:14px}.ankd-note ul{margin:0 0 12px;padding:0 0 0 18px}.ankd-note li{margin:4px 0}",
      ".ankd-note button{padding:6px 14px;border-radius:6px;background:var(--d-btn);color:#fff}",
      /* Görev çubuğu */
      ".ankd-bar{position:absolute;inset:0;box-sizing:border-box;display:flex;align-items:stretch;gap:2px;padding:3px 4px;overflow:hidden;color:var(--d-fg);outline:0}",
      ".ankd-bar button,.ankd-right button{position:relative;display:flex;align-items:center;gap:7px;min-width:0;padding:0 9px;border-radius:6px;white-space:nowrap}",
      ".ankd-bar button:hover,.ankd-right button:hover{background:var(--d-hover)}.ankd-bar button:active,.ankd-right button:active{filter:brightness(.93)}",
      ".ankd-bar.keys button.cur,.ankd-right.keys button.cur{outline:2px solid var(--d-accent);outline-offset:-2px}",
      ".ankd-start{font-weight:600;flex:none}.ankd-start.on,.ankd-desktop.on{background:var(--d-on)!important;color:var(--d-on-fg)}",
      ".ankd-desktop,.ankd-pin,.ankd-more{flex:none}",
      ".ankd-sep{flex:none;width:1px;margin:6px 3px;background:var(--d-line)}",
      ".ankd-tasks{flex:1;min-width:0;display:flex;gap:2px;overflow:hidden}",
      ".ankd-task{flex:0 1 172px;overflow:hidden}.ankd-task .n{flex:1;min-width:0;display:flex;overflow:hidden}",
      ".ankd-task .n i{font-style:normal;overflow:hidden;text-overflow:ellipsis;white-space:pre;flex:0 1 auto;min-width:0}.ankd-task .n i+i{flex:none;text-overflow:clip}",
      ".ankd-task::after,.ankd-pin.open::after{content:'';position:absolute;left:9px;right:9px;bottom:1px;height:2px;border-radius:2px;background:var(--d-line)}",
      ".ankd-task.on,.ankd-pin.on{background:var(--d-on);color:var(--d-on-fg)}.ankd-task.on::after,.ankd-pin.on::after{background:var(--d-accent);height:3px}",
      ".ankd-task.min{color:var(--d-mut)}.ankd-task.min::after{right:auto;width:8px}",
      ".ankd-task .j{flex:none;font-size:11px;font-weight:600;padding:1px 6px;border-radius:8px;background:var(--d-hover)}",
      ".ankd-task .j.ok{color:var(--d-ok)}.ankd-task .j.bad{color:var(--d-bad)}",
      ".ankd-task .p{position:absolute;left:0;bottom:0;height:3px;background:var(--d-ok);border-radius:0 2px 2px 0}",
      ".ankd-right{position:absolute;inset:0;display:flex;align-items:stretch;gap:2px;padding:3px 4px 3px 0;color:var(--d-fg);outline:0}",
      ".ankd-right button{flex:none}.ankd-right .warn{color:var(--d-warn);font-weight:600}.ankd-right .bad{color:var(--d-bad);font-weight:600}",
      ".ankd-clock{font-variant-numeric:tabular-nums}",
      ".ankd-dot{width:9px;height:9px;border-radius:50%;background:var(--d-ok);flex:none}.bad .ankd-dot{background:var(--d-bad)}.warn .ankd-dot{background:var(--d-warn)}",
      /* Başlat */
      ".ankd-menu{position:absolute;inset:0;display:flex;flex-direction:column;background:var(--d-bar-img),var(--d-bar);background-size:20px 20px,20px 20px,auto;color:var(--d-fg);border:1px solid var(--d-line);border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.38);overflow:hidden}",
      ".ankd-find{flex:none;display:flex;align-items:center;gap:8px;margin:10px 10px 6px;height:34px;padding:0 10px;border:1px solid var(--d-line);border-radius:8px;background:var(--d-bar);color:var(--d-mut)}",
      ".ankd-find:focus-within{outline:2px solid var(--d-accent);outline-offset:-1px}",
      ".ankd-find input{flex:1;min-width:0;border:0;outline:0;background:none;font:inherit;font-size:14px;color:var(--d-fg);user-select:text;-webkit-user-select:text}.ankd-find input::placeholder{color:var(--d-mut);opacity:1}",
      ".ankd-cols{flex:1;min-height:0;display:flex}",
      ".ankd-tree,.ankd-side,.ankd-hits{overflow-y:auto;overflow-x:hidden;scrollbar-width:thin;padding:2px 6px 8px}",
      ".ankd-tree{flex:1;min-width:0}.ankd-side{flex:none;width:174px;border-left:1px solid var(--d-line);display:flex;flex-direction:column}",
      ".ankd-hits{flex:1}",
      ".ankd-row{display:flex!important;align-items:center;gap:9px;width:100%;min-height:31px;padding:4px 8px!important;border-radius:6px;position:relative}",
      ".ankd-row:hover{background:var(--d-hover)}.ankd-row.cur{background:var(--d-on);color:var(--d-on-fg)}",
      ".ankd-row .x{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ankd-row small{color:var(--d-mut);font-size:11.5px}.ankd-row.cur small{color:inherit}",
      ".ankd-row .c{flex:none;color:var(--d-mut);font-size:12px}.ankd-row .e{flex:none;display:flex;align-items:center;justify-content:center;width:26px;height:24px;margin:-3px -5px -3px 0;border-radius:5px}.ankd-row .e:hover{background:var(--d-line)}",
      ".ankd-row.d1{padding-left:30px!important}.ankd-row.d2{padding-left:50px!important}.ankd-row.d3{padding-left:68px!important}",
      ".ankd-hits .ankd-row .x{white-space:normal}",
      ".ankd-who{padding:6px 8px 8px;border-bottom:1px solid var(--d-line);margin-bottom:4px}.ankd-who b{display:block}.ankd-who small{color:var(--d-mut)}",
      ".ankd-side hr{border:0;border-top:1px solid var(--d-line);margin:5px 2px;width:auto}.ankd-side>*{flex:none}.ankd-side .end{margin-top:auto;padding:5px 0 8px;border-top:1px solid var(--d-line);position:sticky;bottom:-8px;background:var(--d-bar)}",
      ".ankd-side .ankd-row{white-space:normal}.ankd-side .ankd-row .x{white-space:normal}",
      ".ankd-empty{padding:18px 12px;color:var(--d-mut);text-align:center}",
      ".ankd-touch .ankd-row{min-height:44px}.ankd-touch .ankd-bar{padding:2px 4px}.ankd-touch .ankd-bar button,.ankd-touch .ankd-right button{min-height:44px}",
      ".ankd-covered{box-shadow:none!important}", // tümüyle örtülü pencerelerin gölgeleri üst üste binip kararmasın
      ".ankd-touch .ank-toasts:not(.over){bottom:58px}",
      "html.ankamon-screen-spread .ankd-note{display:none}",
      /* Pencere geçişi */
      ".ankd-cycle{position:fixed;left:50%;top:42%;transform:translate(-50%,-50%);z-index:900000;min-width:280px;max-width:min(520px,90vw);max-height:70vh;overflow:auto;padding:8px;border-radius:10px;background:var(--d-bar);color:var(--d-fg);border:1px solid var(--d-line);box-shadow:0 12px 40px rgba(0,0,0,.4)}",
      ".ankd-snap{position:fixed;pointer-events:none;border:2px solid var(--d-accent);border-radius:9px;background:color-mix(in srgb,var(--d-accent) 20%,transparent);transition:left .09s,top .09s,width .09s,height .09s}",
      /* Pencereler */
      ".ank-win-on::before{content:'';position:absolute;left:0;right:0;top:0;height:3px;background:var(--d-edge);z-index:30;pointer-events:none;border-radius:inherit;border-bottom-left-radius:0;border-bottom-right-radius:0}",
      ".ank-win-page .ank-stage{border-radius:0!important;box-shadow:none!important}.ank-win-page .ank-stage::after{display:none!important}",
      "@media (prefers-reduced-motion:reduce){.ankd-snap{transition:none}.ankd-icon:active{transform:none}}"
    ].join("")
  }
});
