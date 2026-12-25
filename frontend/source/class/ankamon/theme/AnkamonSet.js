/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * «Ankamon 1 … 12» temaları (kullanıcı isteği 2026-12-20): her biri kullanıcının verdiği bir örnek görselin renklerini, köşe
 * yuvarlaklığını, gölgesini ve sol menü düzenini taşır. Fluent görünümünün üstüne üç katman:
 *   1. renk teması — vurgu rampası (Derive.colors) + grilerin temanın koyu/açık uçları arasına taşınması (tint) + tek tek renkler (colors),
 *   2. skin — qx süslerinin (qx-button-box, qx-window…) ve kabuğun CSS'i; yalnız gövdede ank-N sınıfı varken geçerli,
 *   3. nav — sol menünün (ui.TazeNav) düzeni ve renk değişkenleri,
 *   4. stage — sağdaki içerik kartı (Registry.card): bd çerçeve rengi, bg zemin (verilmezse temanın yüzey rengi), page bütün
 *      sayfanın, kilit ve giriş ekranının arkasındaki degrade (ank-page; kartlar saydamsa içlerinden görünür; alt katmanı opak
 *      olmalı, app.nav da app.bg'den farklı bir renk — bkz. ui.TazeNav.dressStage).
 * Temalar ilk seçildiğinde kurulur.
 */
qx.Class.define("ankamon.theme.AnkamonSet", {
  type: "static",

  statics: {
    /* nav: logo (dots: önünde pencere noktaları | title), user (top|bottom|bar), duo (solda ayrı simge şeridi), box (son kök açık kutuda), search (top|low),
       kidIcons, expander (chevron|plus|solid: dolu üçgen, ağaçta solda), badges (grup sayısı rozet), bars (kök satırlar başlık şeridi), appIcon (logo mavi karede, yazı iki tonlu), userBox (kullanıcı çerçeveli kutuda),
       captions (ağaçta «Gruplar» başlığı), split (son kökten önce çizgi), railText (katlıyken simgenin altında adı),
       hues (kök simgeler öğeye özgü renkte yuvarlak diskte), vars (CSS değişkenleri; adlar ui.TazeNav CSS'inde). */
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
      },
      // Laciverttan mora ve petrol yeşiline akan sayfa, cam kartlar, altı mavi→yeşil çizgili etkin öğe, çerçeveli düğmeler.
      8: {
        dark: true, accent: "#0D8196", tint: ["#00254F", "#E6F3FF"], font: ["Open Sans", "Noto Sans", "Segoe UI", "Helvetica Neue", "Arial", "sans-serif"],
        app: { bg: "#0A2C5E", nav: "#0A2C5F", border: "#2E6E9C", text: "#F1F8FF", muted: "#BBD7EC", header: "#0D3A73", ok: "#5CF2C4", warn: "#FFCB5C", error: "#FFABB0" },
        colors: { NeutralForegroundDisabled: "#8DB0CC", "text-disabled": "#8DB0CC", NeutralStrokeDisabled: "#3F6A92", "table-row-line": "#2D6390",
          "table-row-background-selected": "#17669B", "table-row-background-focused": "#17669B", "table-row-background-focused-selected": "#1A70A8" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border:1px solid rgba(214,234,250,.62)!important;border-radius:4px!important;background:rgba(10,44,94,.35)!important}" +
          ".qx-button-box-hovered{border-color:#FFFFFF!important;background:rgba(64,160,215,.32)!important}" +
          ".qx-button-box-pressed{border-color:#2BD9B0!important;background:rgba(21,151,174,.5)!important}" +
          ".qx-primary-button-box,.qx-primary-button-box-hovered,.qx-primary-button-box-pressed{background:#0A7C91!important;border-color:#0A7C91!important;border-radius:4px!important}" +
          ".qx-primary-button-box-hovered{background:#0C6A7D!important}" +
          ".qx-textfield,.qx-textfield-hovered,.qx-textfield-common{border-radius:3px!important}" +
          ".qx-window{border-radius:8px!important;border:1px solid #2F86A8!important;box-shadow:0 20px 50px rgba(0,10,40,.6)!important}" +
          // Mimari'nin belgesi koyu renk düzeninde: çerçevesi de öyle olmazsa tarayıcı saydam zemini siyah boyar.
          ".ank-stage iframe[src*='/mimari/']{color-scheme:dark;background:transparent!important}.ank-stage .qx-table-header-column-button{background:transparent!important}",
        stage: { bd: "rgba(86,190,220,.42)", bg: "linear-gradient(135deg,rgba(9,52,92,.5) 0%,rgba(18,100,165,.3) 55%,rgba(10,120,140,.3) 100%)",
          page: "radial-gradient(60% 75% at 92% 4%,rgba(74,54,146,.95) 0%,rgba(60,56,146,.55) 42%,rgba(60,60,160,0) 100%)," +
            "radial-gradient(75% 85% at 100% 100%,#005F6D 0%,rgba(0,96,122,.6) 45%,rgba(0,100,140,0) 100%),linear-gradient(155deg,#0A2148 0%,#0B4387 48%,#05557F 100%)" },
        nav: { logo: "title", user: "bottom", search: "top", caps: true, badges: true, kidIcons: true,
          vars: { font: "'Ankamon Simge','Open Sans','Noto Sans'", card: "linear-gradient(170deg,rgba(9,52,92,.5),rgba(20,110,170,.26))", fly: "linear-gradient(160deg,#0D3C75,#0B5A86)",
            "card-sh": "0 6px 20px rgba(0,14,50,.35)", bd: "rgba(86,190,220,.42)", rad: "8px", fg: "#F1F8FF", mut: "#BBD7EC", hov: "rgba(90,180,230,.16)",
            "on-bg": "linear-gradient(90deg,#27A4EA,#14CB8C) 0 100%/100% 2px no-repeat,rgba(70,165,220,.26)", "on-fg": "#FFFFFF",
            line: "rgba(130,200,235,.38)", "inp-bg": "rgba(60,150,205,.24)", "inp-fg": "#FFFFFF", "inp-bd": "transparent", "inp-sh": "inset 0 -1px 0 #35C2C9",
            ic: "#FFFFFF", "kid-ic": "#5FD9D2", badge: "rgba(43,217,176,.2)", "badge-fg": "#8DF3DA", rr: "3px", rh: "31px" } }
      },
      // SCADA tasarım aracı: antrasit kitaplık paneli + açık çalışma alanı, üstte turuncu çizgi, mavi çerçeveli seçim, gösterge rozetleri.
      9: {
        accent: "#3C62DB", tint: ["#15171B", "#FFFFFF"], font: ["Segoe UI", "Noto Sans", "Open Sans", "Helvetica Neue", "Arial", "sans-serif"],
        app: { bg: "#DDE3EB", nav: "#DDE3EB", border: "#C6CFDB", text: "#1D2128", muted: "#545E6C", header: "#D2DAE5", ok: "#0D6B34", warn: "#8A4A00", error: "#A92C12" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border-radius:4px!important;border-color:#C6CFDB!important}" +
          ".qx-button-box-hovered{border-color:#F26A21!important;background:#FDF0E8!important}.qx-button-box-pressed{border-color:#D9541A!important;background:#FADFD0!important}" +
          ".qx-primary-button-box,.qx-primary-button-box-hovered,.qx-primary-button-box-pressed{border-radius:4px!important}" +
          ".qx-window{border-radius:8px!important;box-shadow:0 -2px 0 #F26A21,0 18px 44px rgba(20,26,40,.38)!important}",
        stage: { bd: "#BAC5D3" },
        nav: { logo: "title", user: "bottom", search: "top", bars: true, badges: true, kidIcons: true,
          vars: { font: "'Ankamon Simge','Segoe UI','Noto Sans'", card: "#24262B", "card-sh": "inset 0 3px 0 #F26A21,0 6px 18px rgba(20,26,40,.22)", bd: "#34373E", rad: "10px", fg: "#E9ECF1", mut: "#99A1AE",
            hov: "#33363E", "on-bg": "#2F3B66", "on-fg": "#FFFFFF", "on-sh": "inset 0 0 0 1px #5E82F5", line: "#474B55", "inp-bg": "none", "inp-fg": "#FFFFFF", "inp-bd": "transparent",
            "inp-sh": "inset 0 -1px 0 #5E82F5", ic: "#C9D0DB", "kid-ic": "#86A0FA", "bar-row": "#383C46", badge: "#0C1014", "badge-fg": "#3BE283", rr: "4px", rh: "31px" } }
      },
      // Beyaz kart: uygulama simgesi gibi mavi logo, iki tonlu yazı, çerçeveli kullanıcı kutusu, dolu klasörlü ağaç; katlıyken simge + altında adı.
      // (Kullanıcının ornek3 görseli 2026-12-22; aynı görselin mavi şeritli menüsü Ankamon 5'tir.)
      10: {
        accent: "#2F45E6", tint: ["#0F1220", "#FFFFFF"], font: ["Inter", "Open Sans", "Noto Sans", "Segoe UI", "Helvetica Neue", "Arial", "sans-serif"],
        app: { bg: "#E8EFF7", nav: "#E8EFF7", border: "#DCE3ED", text: "#14161F", muted: "#626B7D", header: "#F3F6FB", ok: "#0B7A3B", warn: "#A85400", error: "#C4231C" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border-radius:8px!important;border-color:#DCE1EA!important;box-shadow:0 1px 2px rgba(16,24,40,.05)!important}" +
          ".qx-button-box-hovered{border-color:#AEBBFA!important;background:#F1F5FF!important}.qx-button-box-pressed{border-color:#2F45E6!important;background:#E6EEFF!important}" +
          ".qx-primary-button-box,.qx-primary-button-box-hovered,.qx-primary-button-box-pressed{border-radius:8px!important;border-color:transparent!important;background:linear-gradient(135deg,#1570EF,#2F45E6)!important}" +
          ".qx-primary-button-box-hovered{background:linear-gradient(135deg,#0F5FD0,#2437C9)!important}" +
          ".qx-window{border-radius:12px!important;border:1px solid #DCE3ED!important;box-shadow:0 18px 44px rgba(30,45,90,.2)!important}.qx-menu{border-radius:10px!important}",
        stage: { bd: "#D5DEEA" },
        nav: { logo: "title", appIcon: true, user: "top", userBox: true, search: "top", kidIcons: true, expander: "solid", captions: true, split: true, railText: true,
          vars: { font: "'Ankamon Simge',Inter,'Open Sans','Noto Sans'", card: "#FFFFFF", "card-sh": "0 1px 3px rgba(30,45,90,.12)", bd: "#D5DEEA", rad: "12px", fg: "#14161F", mut: "#6B7385", hov: "#F3F4F7",
            "on-bg": "#E8F0FF", "on-fg": "#2F45E6", "in-fg": "#2F45E6", line: "#E3E7EE", "inp-bg": "#F5F7FA", "inp-fg": "#14161F", "inp-bd": "transparent", ic: "#3C4353", "kid-ic": "#5B67FA", rr: "7px", rh: "33px" } }
      },
      // Koyu petrol cam kartlar, köşelerden turuncu/kehribar ışıma, turuncu birincil düğme, camgöbeği simgeler; ExtJS gibi yoğun ağaç:
      // başlık şeritli kökler, +/− açıcılar, turuncu alt simgeler, solunda turuncu çizgili etkin öğe.
      // (Kullanıcının ornektema klasörü 2026-12-24: koyu petrol/turuncu panolar, camgöbeği HUD, ExtJS/qooxdoo klasik düzeni.)
      11: {
        dark: true, accent: "#E0601A", tint: ["#0B1C20", "#E9F4F3"], font: ["Open Sans", "Noto Sans", "Segoe UI", "Helvetica Neue", "Arial", "sans-serif"],
        app: { bg: "#10262B", nav: "#10262C", border: "#2C5359", text: "#E9F3F1", muted: "#93B2B2", header: "#163339", ok: "#4FD8B8", warn: "#FFB45C", error: "#FF8E7A" },
        colors: { NeutralForegroundDisabled: "#6F9393", "text-disabled": "#6F9393", NeutralStrokeDisabled: "#2F5258", "table-row-line": "#22454B",
          "table-row-background-selected": "#1D555B", "table-row-background-focused": "#1D555B", "table-row-background-focused-selected": "#236169" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border:1px solid rgba(120,205,200,.34)!important;border-radius:7px!important;background:rgba(14,38,44,.55)!important}" +
          ".qx-button-box-hovered{border-color:#F28A3C!important;background:rgba(242,138,60,.14)!important}" +
          ".qx-button-box-pressed{border-color:#FF9E4F!important;background:rgba(242,118,30,.28)!important}" +
          ".qx-primary-button-box,.qx-primary-button-box-hovered,.qx-primary-button-box-pressed{border-radius:7px!important;border-color:transparent!important;" +
          "background:linear-gradient(135deg,#F2923A,#D95A16)!important;box-shadow:0 0 12px rgba(242,118,30,.35)!important}" +
          ".qx-primary-button-box-hovered{background:linear-gradient(135deg,#FFA04A,#E5641E)!important}" +
          ".qx-textfield,.qx-textfield-hovered,.qx-textfield-common{border-radius:6px!important}" +
          ".qx-window{border-radius:12px!important;border:1px solid rgba(95,190,190,.38)!important;box-shadow:0 -2px 0 #E0601A,0 20px 50px rgba(0,12,16,.6)!important}.qx-menu{border-radius:9px!important}" +
          // Mimari'nin belgesi koyu renk düzeninde: çerçevesi de öyle olmazsa tarayıcı saydam zemini siyah boyar (bkz. Ankamon 8).
          ".ank-stage iframe[src*='/mimari/']{color-scheme:dark;background:transparent!important}.ank-stage .qx-table-header-column-button{background:transparent!important}",
        stage: { bd: "rgba(95,190,190,.32)", bg: "linear-gradient(160deg,rgba(22,52,58,.84) 0%,rgba(14,36,41,.8) 100%)",
          page: "radial-gradient(50% 60% at 100% 0%,rgba(240,112,36,.55) 0%,rgba(240,112,36,0) 100%)," +
            "radial-gradient(55% 65% at 0% 100%,rgba(255,150,60,.34) 0%,rgba(255,150,60,0) 100%)," +
            "radial-gradient(70% 80% at 35% 35%,rgba(40,130,140,.35) 0%,rgba(40,130,140,0) 100%),linear-gradient(155deg,#0B1D22 0%,#123138 50%,#0A1B20 100%)" },
        nav: { logo: "title", user: "bottom", search: "top", bars: true, badges: true, kidIcons: true, expander: "plus",
          vars: { font: "'Ankamon Simge','Open Sans','Noto Sans'", card: "linear-gradient(170deg,rgba(20,48,54,.86),rgba(12,32,37,.82))", fly: "linear-gradient(160deg,#173A40,#0F282D)",
            "card-sh": "inset 0 2px 0 #E0601A,0 8px 24px rgba(0,10,14,.45)", bd: "rgba(95,190,190,.32)", rad: "12px", fg: "#E6F2F0", mut: "#8FB0B0", hov: "rgba(95,210,205,.1)",
            "on-bg": "linear-gradient(90deg,#F2761E 0 3px,transparent 3px),linear-gradient(90deg,rgba(242,118,30,.32),rgba(242,118,30,.08))", "on-fg": "#FFFFFF",
            line: "rgba(110,200,195,.3)", sep: "rgba(110,200,195,.22)", "inp-bg": "rgba(6,20,24,.55)", "inp-fg": "#E9F4F3", "inp-bd": "rgba(95,190,190,.35)",
            ic: "#7FE0D8", "kid-ic": "#F5A05A", "bar-row": "rgba(95,190,190,.09)", badge: "rgba(242,118,30,.18)", "badge-fg": "#FFB277", rr: "6px", rh: "30px" } }
      },
      // Kil ve cam: soğuk gri degrade sayfada kabartma beyaz yüzeyler (ışık sol üstten), içe gömük giriş kutuları, kobalt degrade birincil düğme;
      // menü arduvaz mavisi kil panel: pencere noktaları, renkli yuvarlak kök simgeler, mercan halkalı beyaz hap etkin öğe.
      // (Kullanıcının ornektema klasörü 2026-12-25: cam denetimler, kil biçimli 3B pencereler, kabartma arayüz takımları.)
      12: {
        accent: "#2B4BEE", tint: ["#1B2036", "#FCFDFE"], font: ["Open Sans", "Noto Sans", "Segoe UI", "Helvetica Neue", "Arial", "sans-serif"],
        app: { bg: "#DCE4EA", nav: "#D9E2E8", border: "#C7D1DB", text: "#1F2439", muted: "#4B546A", header: "#E6ECF1", ok: "#086339", warn: "#8A4200", error: "#B21F2B" },
        colors: { "light-background": "#C7D1DB", "table-row-background-selected": "#E0E7FF", "table-row-background-focused": "#E0E7FF",
          "table-row-background-focused-selected": "#D3DDFF" },
        // Düğmenin derinliği içeride: kapsayıcısı çoğu yerde tam düğme kadar yüksek, büyük dış gölge altta düz kesiliyor.
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border-radius:12px!important;border-color:#C6D1DC!important;background:linear-gradient(165deg,#FFFFFF,#E9EEF3)!important;" +
          "box-shadow:0 1px 3px rgba(84,104,128,.22),inset 0 -2px 3px rgba(84,104,128,.16),inset 0 1px 0 #FFFFFF!important}" +
          ".qx-button-box-hovered{border-color:#7F95F6!important;box-shadow:0 2px 6px rgba(43,75,238,.22),inset 0 -2px 3px rgba(43,75,238,.12),inset 0 1px 0 #FFFFFF!important}" +
          ".qx-button-box-pressed{border-color:#7F95F6!important;background:#E4EAF0!important;box-shadow:inset 2px 2px 5px rgba(84,104,128,.42),inset -2px -2px 4px #FFFFFF!important}" +
          ".qx-primary-button-box,.qx-primary-button-box-hovered,.qx-primary-button-box-pressed{border-radius:12px!important;border-color:transparent!important;" +
          "background:linear-gradient(100deg,#1C72DE,#3036F0)!important;box-shadow:0 4px 10px rgba(43,75,238,.38),inset 0 1px 0 rgba(255,255,255,.4)!important}" +
          ".qx-primary-button-box-hovered{background:linear-gradient(100deg,#1763C6,#2429D6)!important}" +
          ".qx-primary-button-box-pressed{background:linear-gradient(100deg,#1455AC,#1F24BE)!important;box-shadow:inset 0 2px 6px rgba(10,16,80,.5)!important}" +
          ".qx-textfield,.qx-textfield-hovered,.qx-textfield-common,.qx-textfield-focused,.qx-textfield-disabled,.qx-textfield-invalid,.qx-comboboxfield{border-radius:10px!important}" +
          ".qx-textfield,.qx-textfield-hovered,.qx-textfield-common,.qx-comboboxfield{box-shadow:inset 2px 2px 4px rgba(84,104,128,.24),inset -1px -1px 2px #FFFFFF!important}" +
          ".qx-window{border-radius:20px!important;border:1px solid #FFFFFF!important;box-shadow:0 24px 56px rgba(48,60,92,.36),0 2px 6px rgba(48,60,92,.16)!important}" +
          ".qx-popup{border-radius:12px!important;box-shadow:0 12px 30px rgba(48,60,92,.28),0 0 0 1px rgba(120,140,164,.24)!important}" + // menüler
          // Araç çubukları cam şerit (ui.devices.ActionBar.panelLook).
          ".ank-panel{border-radius:16px!important;border-color:#FFFFFF!important;background:linear-gradient(180deg,#FFFFFF 0%,#EFF3F7 45%,#E0E7ED 100%)!important;" +
          "box-shadow:0 0 0 1px rgba(120,140,164,.28),2px 4px 10px rgba(84,104,128,.26),inset 0 -2px 4px rgba(84,104,128,.12)!important}" +
          ".ank-stage .qx-table-header-column-button{background:transparent!important}",
        stage: { bd: "#FFFFFF", bg: "linear-gradient(150deg,#FFFFFF 0%,#F6F8FA 50%,#EBF0F4 100%)",
          page: "radial-gradient(70% 80% at 0% 0%,rgba(255,255,255,.85) 0%,rgba(255,255,255,0) 100%),linear-gradient(155deg,#E3EAEF 0%,#CBD5DC 60%,#C2CED6 100%)" },
        nav: { logo: "dots", user: "bottom", search: "top", hues: true, badges: true, kidIcons: true,
          vars: { font: "'Ankamon Simge','Open Sans','Noto Sans'", card: "linear-gradient(160deg,#525B7A 0%,#454D69 48%,#3A415A 100%)", fly: "linear-gradient(160deg,#4C5472,#3C435D)",
            "card-sh": "3px 5px 12px rgba(58,74,98,.34),-2px -2px 6px rgba(255,255,255,.7),inset 0 1px 0 rgba(255,255,255,.3)", bd: "#6C7596", rad: "20px", fg: "#F5F7FC", mut: "#CFD5E6",
            hov: "rgba(255,255,255,.12)", "on-bg": "linear-gradient(150deg,#FFFFFF,#EDF0F5)", "on-fg": "#252B45", "on-sh": "inset 0 0 0 2px #FF6B5E,0 4px 10px rgba(20,24,44,.38)",
            line: "rgba(255,255,255,.3)", sep: "rgba(255,255,255,.2)", "inp-bg": "rgba(26,30,50,.36)", "inp-fg": "#FFFFFF", "inp-bd": "transparent",
            "inp-sh": "inset 2px 2px 5px rgba(16,19,36,.45),inset -1px -1px 1px rgba(255,255,255,.18)", "kid-ic": "#8FEBD4", badge: "#CDBBF7", "badge-fg": "#252B45", rr: "999px", rh: "33px" } }
      }
    },

    __built: {},

    /** @return {Object} qx Meta teması (n: 1…12) */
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
      }, spec.dark ? { "light-background": a.border } : null, spec.colors); // bölme çizgisi: Fluent koyu paletinde de açık mavi (2026-12-24)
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
      const spec = n ? this.SPECS[n] : null;
      style.textContent = spec ? spec.skin + (spec.stage.page ? `.ank-page{background:${spec.stage.page}!important}` : "") : "";
      document.body.classList.toggle("ank", !!n);
    }
  }
});
