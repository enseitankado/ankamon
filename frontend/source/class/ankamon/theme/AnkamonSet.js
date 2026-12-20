/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * «Ankamon 1 … 7» temaları (kullanıcı isteği 2026-12-20): her biri kullanıcının verdiği bir örnek görselin renklerini, köşe
 * yuvarlaklığını, gölgesini ve sol menü düzenini taşır. Fluent görünümünün üstüne üç katman:
 *   1. renk teması — vurgu rampası (Derive.colors) + grilerin temanın koyu/açık uçları arasına taşınması (tint),
 *   2. skin — qx süslerinin (qx-button-box, qx-window…) ve kabuğun CSS'i; yalnız gövdede ank-N sınıfı varken geçerli,
 *   3. nav — sol menünün (ui.TazeNav) düzeni ve renk değişkenleri,
 *   4. stage — sağdaki içerik kartı (Registry.card): bd çerçeve rengi, bg zemin (verilmezse temanın yüzey rengi).
 * Temalar ilk seçildiğinde kurulur.
 */
qx.Class.define("ankamon.theme.AnkamonSet", {
  type: "static",

  statics: {
    /* nav: logo (dots: önünde pencere noktaları | title), user (top|bottom|bar), duo (solda ayrı simge şeridi), box (son kök açık kutuda), search (top|low),
       kidIcons, expander (chevron|plus), badges (grup sayısı rozet), vars (CSS değişkenleri; adlar ui.TazeNav CSS'inde). */
    SPECS: {
      // Koyu lacivert kart, açık arama/seçim kutuları, pencere noktaları, altta açık kutu.
      1: {
        accent: "#25404F", tint: ["#12232D", "#FFFFFF"],
        app: { bg: "#EBF2FD", nav: "#EBF2FD", border: "#CBD8E6", text: "#1C3340", muted: "#5F7684", header: "#DCE8F7" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border-radius:8px!important}" +
          ".qx-window{border-radius:14px!important}.qx-primary-button-box{border-radius:8px!important}",
        stage: { bd: "#B9CADB" },
        nav: { logo: "dots", user: "bottom", box: true, search: "top",
          vars: { card: "#25404F", bd: "#5D7686", rad: "16px", fg: "#FFFFFF", mut: "#9FB4C1", hov: "rgba(255,255,255,.09)", "on-bg": "#EBF2FD", "on-fg": "#25404F",
            line: "#5D7686", "inp-bg": "#EBF2FD", "inp-fg": "#25404F", "inp-bd": "#EBF2FD", "box-bg": "#EBF2FD", "box-fg": "#25404F", rr: "8px" } }
      },
      // Mavi ozalit: koyu petrol zemin, ızgara çizgisi, camgöbeği parıltı, pirinç çerçeve, dar yazı.
      2: {
        dark: true, accent: "#3FB8B4", tint: ["#0F2530", "#EAF6F4"], font: ["Rajdhani", "Roboto Condensed", "Barlow Condensed", "Arial Narrow", "Segoe UI", "sans-serif"],
        app: { bg: "#17333F", nav: "#17333F", border: "#3E6B76", text: "#E6F3F0", muted: "#8FB3B6", header: "#1D3F4C", ok: "#5FE3DC", warn: "#F0A35E", error: "#F08A76" },
        skin: "body.ank{background-image:linear-gradient(rgba(127,222,214,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(127,222,214,.07) 1px,transparent 1px);background-size:24px 24px}" +
          ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border-color:#5AA9AA!important;border-radius:8px!important;background:linear-gradient(#24505C,#1B3F4B)!important}" +
          ".qx-button-box-hovered{border-color:#7FF0E8!important;box-shadow:0 0 10px rgba(95,227,220,.45)!important}" +
          ".qx-button-box-pressed{box-shadow:inset 0 0 12px rgba(95,227,220,.55)!important}" +
          ".qx-primary-button-box{border:1px solid #C9A86A!important;box-shadow:0 0 12px rgba(95,227,220,.5)!important;border-radius:8px!important}" +
          ".qx-window{border:1px solid #5AA9AA!important;border-radius:8px!important;box-shadow:0 0 0 3px #17333F,0 0 0 4px #C9A86A,0 16px 40px rgba(0,0,0,.5)!important}",
        stage: { bd: "#5C8F95" },
        nav: { logo: "title", user: "bottom", search: "top", caps: true,
          vars: { font: "'Ankamon Simge','Rajdhani','Roboto Condensed','Barlow Condensed','Arial Narrow'", card: "#1C3E4A", "card-img": "linear-gradient(rgba(127,222,214,.06) 1px,transparent 1px),linear-gradient(90deg,rgba(127,222,214,.06) 1px,transparent 1px)",
            "card-sh": "0 0 0 3px #17333F,0 0 0 4px #8C7A52", bd: "#5C8F95", rad: "14px", fg: "#DCEFEC", mut: "#86B5B5", hov: "rgba(95,227,220,.1)",
            "on-bg": "linear-gradient(#1F6A6E,#1A5158)", "on-fg": "#F2FFFD", "on-sh": "inset 0 0 0 1.5px #6FF0E6,0 0 10px rgba(95,227,220,.5)",
            line: "#4B8288", "inp-bg": "#16323D", "inp-fg": "#E6F3F0", "inp-bd": "#5AA9AA", ic: "#6FE3DB", rr: "7px" } }
      },
      // Kabartma gümüş gri yüzeyler, mavi degrade etkin öğe, kutucuk simgeler.
      3: {
        accent: "#0A6BF0", tint: ["#14161C", "#EDEFF3"],
        app: { bg: "#D9DCE3", nav: "#D9DCE3", border: "#BFC4CE", text: "#16181E", muted: "#666C78", header: "#D2D6DE" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border-color:#C5CAD3!important;border-radius:9px!important;background:linear-gradient(#F4F5F8,#D6DAE1)!important;" +
          "box-shadow:0 2px 5px rgba(60,70,90,.22),inset 0 1px 0 #fff!important}" +
          ".qx-button-box-hovered{box-shadow:0 4px 9px rgba(60,70,90,.28),inset 0 1px 0 #fff!important}" +
          ".qx-button-box-pressed{box-shadow:inset 0 2px 5px rgba(60,70,90,.32)!important}" +
          ".qx-primary-button-box,.qx-primary-button-box-hovered{background:linear-gradient(#2F8DFF,#0757D6)!important;border-color:#0757D6!important;border-radius:9px!important;box-shadow:0 3px 9px rgba(10,107,240,.45),inset 0 1px 0 rgba(255,255,255,.5)!important}" +
          ".qx-textfield,.qx-textfield-hovered,.qx-textfield-common{border-radius:9px!important;box-shadow:inset 0 1px 3px rgba(60,70,90,.25)!important}" +
          ".qx-window{border-radius:14px!important;box-shadow:0 18px 44px rgba(50,60,80,.4),inset 0 1px 0 #fff!important}",
        stage: { bd: "#B4BAC6" },
        nav: { logo: "title", user: "bottom", search: "top", tiles: true,
          vars: { bd: "#B4BAC6", card: "linear-gradient(#E6E8ED,#D3D7DF)", "card-sh": "0 8px 20px rgba(60,70,90,.28),0 1px 2px rgba(60,70,90,.3),inset 0 1px 0 #fff", rad: "14px",
            fg: "#23262E", mut: "#6A707C", hov: "rgba(255,255,255,.5)", "on-bg": "linear-gradient(#2F8DFF,#0757D6)", "on-fg": "#FFFFFF",
            "on-sh": "0 3px 8px rgba(10,107,240,.45),inset 0 1px 0 rgba(255,255,255,.5)", line: "#B4BAC6", "inp-bg": "#EEF0F4", "inp-fg": "#16181E", "inp-bd": "#C2C7D1",
            "inp-sh": "inset 0 1px 3px rgba(60,70,90,.28)", tile: "linear-gradient(#F8F9FB,#DADEE5)", "tile-sh": "0 1px 3px rgba(60,70,90,.35),inset 0 1px 0 #fff", rr: "9px", rh: "32px" } }
      },
      // Tek renk gri kart, solda antrasit simge şeridi, cam etkin satır, çerçeveli ağaç, sayı rozetleri.
      4: {
        accent: "#2B2B30", tint: ["#0F0F11", "#D6D6D6"],
        app: { bg: "#A9A9A9", nav: "#9D9D9D", border: "#8C8C8C", text: "#111113", muted: "#4C4C50", header: "#A3A3A3", ok: "#146B33", warn: "#7A4300", error: "#A3140C" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border-color:#9A9A9A!important;border-radius:9px!important}" +
          ".qx-button-box-hovered{background:linear-gradient(100deg,#CDD3D1,#E4EDEA)!important;box-shadow:0 3px 8px rgba(0,0,0,.18)!important}" +
          ".qx-window{border-radius:16px!important;border-color:#C2C2C2!important;box-shadow:0 22px 50px rgba(0,0,0,.4)!important}",
        stage: { bd: "#868688" },
        nav: { logo: "dots", user: "top", duo: true, search: "top", badges: true, frame: true,
          vars: { bd: "#868688", card: "#AFAFAF", "card-sh": "0 10px 24px rgba(0,0,0,.2),inset 0 0 0 1px rgba(255,255,255,.35)", rad: "16px", fg: "#121214", mut: "#5C5C60",
            hov: "rgba(255,255,255,.22)", "on-bg": "linear-gradient(100deg,#B9BFBD,#DCE6E3)", "on-fg": "#0B0B0C", "on-sh": "0 4px 10px rgba(0,0,0,.16),inset 0 0 0 1px rgba(255,255,255,.65)",
            line: "#8E8E90", "inp-bg": "#A4A4A4", "inp-fg": "#111", "inp-bd": "#8F8F91", "bar-bg": "#26262B", "bar-fg": "#EDEDEF", "bar-on": "#55555B", "bar-rad": "12px",
            badge: "rgba(255,255,255,.28)", rr: "10px" } }
      },
      // Elektrik mavisi simge şeridi + açık panel, mavi yazılı açık mavi seçim, dolu mavi klasörler.
      5: {
        accent: "#1F30E0", tint: ["#0B0D18", "#FFFFFF"],
        app: { bg: "#E9EFF8", nav: "#E9EFF8", border: "#D5DDEA", text: "#12141F", muted: "#7B8496", header: "#F4F6FA" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border-radius:7px!important;border-color:#D8DDE8!important}" +
          ".qx-button-box-hovered{border-color:#8D97F5!important;background:#F2F4FF!important}.qx-window{border-radius:10px!important}",
        stage: { bd: "#C3CEE4" },
        nav: { logo: "title", user: "bar", duo: true, search: "top", kidIcons: true,
          vars: { bd: "#C3CEE4", card: "#F7F8FA", "card-sh": "0 1px 4px rgba(20,30,80,.14)", rad: "16px", fg: "#12141F", mut: "#8A93A5", hov: "#EEF1F6", "on-bg": "#E6EDFD", "on-fg": "#1F30E0",
            line: "#DDE2EB", "inp-bg": "#FFFFFF", "inp-fg": "#12141F", "inp-bd": "#DDE2EB", "bar-bg": "#1F30E0", "bar-fg": "#FFFFFF", "bar-on": "#1522A8", "bar-tile": "rgba(255,255,255,.14)",
            "bar-rad": "15px 0 0 15px", "kid-ic": "#5A68FF", rr: "6px" } }
      },
      // Sade beyaz kart, siyah logo, sık satırlar, gri kutucuklu iki tonlu simgeler, mor vurgu.
      6: {
        accent: "#6D3BE0", tint: ["#0E0F12", "#FFFFFF"],
        app: { bg: "#F1F1F1", nav: "#F1F1F1", border: "#E4E4E7", text: "#0F1013", muted: "#667085", header: "#FAFAFA" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border-radius:8px!important;border-color:#E4E4E7!important;box-shadow:0 1px 2px rgba(16,24,40,.06)!important}" +
          ".qx-window{border-radius:12px!important;border:1px solid #E4E4E7!important;box-shadow:0 12px 32px rgba(16,24,40,.16)!important}.qx-menu{border-radius:10px!important}",
        stage: { bd: "#D5D5DB" },
        nav: { logo: "title", logoBox: true, user: "bottom", search: "top", badges: true, duotone: true,
          vars: { bd: "#D5D5DB", card: "#FFFFFF", "card-sh": "0 1px 3px rgba(16,24,40,.06)", rad: "16px", fg: "#0F1013", mut: "#667085", hov: "#F7F7F8", "on-bg": "#F0F0F1", "on-fg": "#0F1013",
            line: "#E7E7EA", "inp-bg": "#F5F5F6", "inp-fg": "#0F1013", "inp-bd": "#EDEDEF", tile: "#DFE1E5", ic: "#3B3F47", badge: "#E9E9EC", rr: "7px", rh: "28px" } }
      },
      // Açık gri degrade, hap biçimli satırlar: siyah kök + beyaz alt seçim, +/− açıcılar, noktalı dikey çizgi.
      7: {
        accent: "#17171A", tint: ["#111113", "#F4F5F7"],
        app: { bg: "#CFD0D5", nav: "#CFD0D5", border: "#BDBEC5", text: "#151517", muted: "#66676E", header: "#D9DADF" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border-radius:999px!important;border-color:#C6C7CD!important}" +
          ".qx-primary-button-box,.qx-primary-button-box-hovered,.qx-primary-button-box-pressed{border-radius:999px!important}" +
          ".qx-window{border-radius:24px!important;border:1px solid #fff!important;box-shadow:0 20px 50px rgba(30,30,40,.3)!important}",
        stage: { bd: "#FFFFFF", bg: "linear-gradient(160deg,#FBFBFD 0%,#EDEEF2 45%,#D3D5DD 100%)" },
        nav: { logo: "title", user: "bottom", search: "top", badges: true, kidIcons: true, expander: "plus", root: "in",
          vars: { card: "linear-gradient(160deg,#FBFBFD 0%,#E6E7EC 45%,#C9CBD4 100%)", bd: "#FFFFFF", "card-sh": "0 8px 24px rgba(40,40,50,.16)", rad: "26px", fg: "#1A1A1D", mut: "#74757C", hov: "rgba(255,255,255,.5)",
            "on-bg": "#FCFCFD", "on-fg": "#151517", "in-bg": "#161618", "in-fg": "#FFFFFF", line: "#2A2A2E", sep: "#C9CAD0", "inp-bg": "rgba(255,255,255,.55)", "inp-fg": "#151517", "inp-bd": "#fff",
            badge: "#161618", "badge-fg": "#fff", rr: "999px", rh: "33px" } }
      }
    },

    __built: {},

    /** @return {Object} qx Meta teması (n: 1…7) */
    theme(n) {
      if (this.__built[n]) {
        return this.__built[n];
      }
      // Derleyici dosya başına tek tanım beklediğinden temalar burada çalışma anında kurulur.
      const T = qx.Theme;
      const spec = this.SPECS[n];
      const name = part => `ankamon.theme.Ankamon${n}${part}`;
      const a = spec.app;
      const base = spec.dark ? ville.theme.fluent.Brand1Dark : ville.theme.fluent.Brand1;
      const colors = this.__tint(ankamon.theme.Derive.colors(base, spec.accent, {}), spec.tint);
      Object.assign(colors, {
        "primary": spec.accent, "secondary": a.muted, "surface": colors.NeutralBackground1, "error": a.error || "#D92D20",
        "text": a.text, "text-primary-on-surface": a.text,
        "app-background": a.bg, "app-header": a.header, "app-header-text": a.text, "app-nav": a.nav, "app-border": a.border, "app-muted": a.muted,
        "app-ok": a.ok || "#1E9E4A", "app-warn": a.warn || "#B86E00", "app-error": a.error || "#D92D20"
      });
      T.define(name("Color"), { extend: base, colors });
      const meta = {
        color: T.getByName(name("Color")), decoration: ville.theme.fluent.Decoration, font: ankamon.theme.FontMac,
        icon: qx.theme.icon.Tango, appearance: ville.theme.fluent.Appearance
      };
      if (spec.font) {
        T.define(name("Font"), { extend: ankamon.theme.FontFluent,
          fonts: ankamon.theme.Derive.fonts(ankamon.theme.FontFluent, spec.font, ["SF Mono", "Consolas", "DejaVu Sans Mono", "monospace"]) });
        meta.font = T.getByName(name("Font"));
      }
      T.define(name("Theme"), { meta });
      return this.__built[n] = T.getByName(name("Theme"));
    },

    /** Nötr grileri (r=g=b) temanın koyu ve açık ucu arasına taşır; alfa kanalı korunur. */
    __tint(colors, [dark, light]) {
      const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
      const [d, l] = [rgb(dark), rgb(light)];
      const out = {};
      for (const key in colors) {
        const v = colors[key];
        const m = typeof v === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/i.exec(v);
        const hex = m && (m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1]).toLowerCase();
        out[key] = v;
        if (hex && hex.slice(0, 2) === hex.slice(2, 4) && hex.slice(2, 4) === hex.slice(4) && !m[2]) {
          const t = parseInt(hex.slice(0, 2), 16) / 255;
          out[key] = "#" + d.map((x, i) => Math.round(x + (l[i] - x) * t).toString(16).padStart(2, "0")).join("");
        }
      }
      return out;
    },

    /** Gövde sınıfı ve skin CSS'i; n yoksa kaldırılır. */
    applySkin(n) {
      let style = document.getElementById("ankamon-skin-css");
      if (!style) {
        style = document.createElement("style");
        style.id = "ankamon-skin-css";
        document.head.appendChild(style);
      }
      style.textContent = n ? this.SPECS[n].skin : "";
      document.body.classList.toggle("ank", !!n);
    }
  }
});
