/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * «Ankamon 1 … 18» temaları (kullanıcı isteği 2026-12-20): her biri kullanıcının verdiği bir örnek görselin renklerini, köşe
 * yuvarlaklığını, gölgesini ve sol menü düzenini taşır. Fluent görünümünün üstüne beş katman:
 *   1. renk teması — vurgu rampası (Derive.colors) + grilerin temanın koyu/açık uçları arasına taşınması (tint) + tek tek renkler (colors),
 *   2. skin — qx süslerinin (qx-button-box, qx-window…) ve kabuğun CSS'i; yalnız gövdede ank-N sınıfı varken geçerli,
 *   3. nav — sol menünün (ui.TazeNav) düzeni ve renk değişkenleri,
 *   4. panel — araç çubuklarının yazı ve düğme renkleri (text, hover, pressed; ui.devices.ActionBar.panelLook), zemini skin'de .ank-panel,
 *   5. stage — sağdaki içerik kartı (Registry.card): bd çerçeve rengi, bg zemin (verilmezse temanın yüzey rengi), page bütün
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
       hues (kök simgeler diskte: disc zemin, ink simge rengi; tek renk ya da sayfa id → renk, eşlenmeyen def), vars (CSS değişkenleri; adlar ui.TazeNav CSS'inde). */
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
      // ---- Ankamon 12 … 18: kullanıcının ornektema klasöründeki yedi görselin her biri bir tema (kullanıcı isteği 2026-12-26) ----
      // Cam denetimler (1.jpg): sıcak gri zeminde ışık kenarlı cam levhalar, koyu gömme kutular, beyaz yazı; menüde renkli yuvarlak simgeler,
      // aydınlanan cam satır; araç çubuğu kapsül biçimli.
      12: {
        dark: true, accent: "#0070E0", tint: ["#33312D", "#FBFAF8"], font: ["Open Sans", "Noto Sans", "Segoe UI", "Helvetica Neue", "Arial", "sans-serif"],
        app: { bg: "#65635D", nav: "#66645E", border: "#918F88", text: "#FFFFFF", muted: "#E6E4DF", header: "#6C6A64", ok: "#A2FAB9", warn: "#FFDC9E", error: "#FFCFC9" },
        colors: { NeutralForegroundDisabled: "#B1AFA9", "text-disabled": "#B1AFA9", NeutralStrokeDisabled: "#75736D", "table-row-line": "#74726B",
          "table-row-background-selected": "#47453F", "table-row-background-focused": "#47453F", "table-row-background-focused-selected": "#3B3934" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border:1px solid rgba(255,255,255,.3)!important;border-radius:999px!important;background:rgba(255,255,255,.1)!important;" +
          "box-shadow:inset 0 1px 0 rgba(255,255,255,.28),0 1px 3px rgba(20,18,14,.25)!important}" +
          ".qx-button-box-hovered{background:rgba(255,255,255,.2)!important;border-color:rgba(255,255,255,.55)!important}.qx-button-box-pressed{background:rgba(20,18,14,.34)!important}" +
          ".qx-primary-button-box,.qx-primary-button-box-hovered,.qx-primary-button-box-pressed{border-radius:999px!important;border-color:transparent!important;" +
          "background:linear-gradient(180deg,#0A74E2,#0064CC)!important;box-shadow:inset 0 1px 0 rgba(255,255,255,.4),0 3px 8px rgba(0,40,100,.4)!important}" +
          ".qx-primary-button-box-hovered{background:linear-gradient(180deg,#0866C8,#0057B2)!important}" +
          ".qx-textfield,.qx-textfield-hovered,.qx-textfield-common,.qx-textfield-focused,.qx-textfield-disabled,.qx-textfield-invalid,.qx-comboboxfield{border-radius:14px!important;" +
          "background:rgba(28,26,22,.34)!important}.qx-textfield,.qx-textfield-hovered,.qx-textfield-common,.qx-comboboxfield{box-shadow:inset 0 2px 5px rgba(20,18,14,.4)!important}" +
          ".qx-window{border-radius:26px!important;border:1px solid rgba(255,255,255,.42)!important;box-shadow:0 24px 60px rgba(20,18,14,.5)!important}" +
          ".qx-popup{border-radius:16px!important;box-shadow:0 0 0 1px rgba(255,255,255,.32),0 16px 40px rgba(20,18,14,.5)!important}" +
          ".ank-panel{border-radius:28px!important;border-color:rgba(255,255,255,.38)!important;background:linear-gradient(170deg,rgba(255,255,255,.14),rgba(255,255,255,.05))!important;" +
          "box-shadow:inset 0 1px 0 rgba(255,255,255,.3),0 4px 12px rgba(20,18,14,.3)!important}" +
          ".ank-stage iframe[src*='/mimari/']{background:transparent!important}.ank-stage .qx-table-header-column-button{background:transparent!important}",
        panel: { text: "#FFFFFF", hover: "#55534D", pressed: "#45433E" },
        stage: { bd: "rgba(255,255,255,.42)", bg: "linear-gradient(160deg,rgba(94,92,86,.9) 0%,rgba(82,80,75,.92) 100%)",
          page: "radial-gradient(60% 70% at 78% 18%,rgba(170,172,164,.5) 0%,rgba(170,172,164,0) 100%),linear-gradient(150deg,#8E8B84 0%,#66645E 42%,#575550 100%)" },
        nav: { logo: "title", user: "top", search: "top", kidIcons: true, badges: true,
          hues: { ink: "#FFFFFF", disc: { dashboard: "#0A7FF0", devices: "#0A7FF0", network: "#0A7FF0", demirbas: "#CF6F00", mimari: "#5E5CE6", termal: "#E5483D", anomalies: "#1D9A45",
            arizaservis: "#CF6F00", system: "#85858C", def: "#0A7FF0" } },
          vars: { font: "'Ankamon Simge','Open Sans','Noto Sans'", "kid-on": "currentColor", card: "linear-gradient(165deg,#64625B,#575550)", fly: "linear-gradient(165deg,#66645D,#5A5852)",
            "card-sh": "inset 0 1px 0 rgba(255,255,255,.4),0 10px 26px rgba(20,18,14,.36)", bd: "rgba(255,255,255,.42)", rad: "26px", fg: "#FFFFFF", mut: "#E3E1DC", hov: "rgba(255,255,255,.08)",
            "on-bg": "rgba(255,255,255,.1)", "on-fg": "#FFFFFF", "on-sh": "inset 0 0 0 1px rgba(255,255,255,.34),inset 0 1px 0 rgba(255,255,255,.3)", line: "rgba(255,255,255,.26)", sep: "rgba(255,255,255,.2)",
            "inp-bg": "rgba(24,22,18,.42)", "inp-fg": "#FFFFFF", "inp-bd": "transparent", "inp-sh": "inset 0 2px 4px rgba(20,18,14,.5),0 1px 0 rgba(255,255,255,.2)",
            gloss: "linear-gradient(180deg,rgba(255,255,255,.2),rgba(255,255,255,0))", "disc-sh": "0 1px 3px rgba(20,18,14,.4)", face: "linear-gradient(180deg,#AE6016,#8A470B)", "face-fg": "#FFFFFF",
            badge: "rgba(24,22,18,.42)", "badge-fg": "#FFFFFF", rr: "15px", rh: "35px" } }
      },
      // Pastel kil (2.jpg): açık gri sayfada arduvaz çerçeveli pencere; menü allık rengi kil şerit, beyaz yuvarlak simgeler, sağında nane karesi
      // olan pembe etkin öğe; pembe araç çubuğu, mercan birincil düğme.
      13: {
        accent: "#D13A4D", tint: ["#2A3048", "#FFFDFD"], font: ["Open Sans", "Noto Sans", "Segoe UI", "Helvetica Neue", "Arial", "sans-serif"],
        app: { bg: "#E6E4E3", nav: "#E5E3E2", border: "#D9CFD8", text: "#2C334E", muted: "#50566E", header: "#F4E6EA", ok: "#0B6A4D", warn: "#874500", error: "#B0203A" },
        colors: { "light-background": "#EFD3E3", "table-row-background-selected": "#FBE0F1", "table-row-background-focused": "#FBE0F1", "table-row-background-focused-selected": "#F7D0E9" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border-radius:12px!important;border-color:#DDD3DC!important;background:linear-gradient(180deg,#FFFFFF,#F1ECEF)!important;" +
          "box-shadow:0 2px 3px rgba(73,81,110,.24),inset 0 -3px 4px rgba(73,81,110,.14),inset 0 2px 1px #FFFFFF!important}" +
          ".qx-button-box-hovered{border-color:#63CDB0!important;background:linear-gradient(180deg,#B5F3E1,#83E6CC)!important}.qx-button-box-pressed{border-color:#63CDB0!important;background:#7ADFC4!important;box-shadow:inset 0 3px 5px rgba(20,90,72,.35)!important}" +
          ".qx-primary-button-box,.qx-primary-button-box-hovered,.qx-primary-button-box-pressed{border-radius:12px!important;border-color:transparent!important;" +
          "background:linear-gradient(180deg,#D5404F,#C7344A)!important;box-shadow:0 3px 5px rgba(150,40,60,.36),inset 0 -3px 4px rgba(110,10,40,.28),inset 0 2px 2px rgba(255,255,255,.36)!important}" +
          ".qx-primary-button-box-hovered{background:linear-gradient(180deg,#C23545,#B02A40)!important}" +
          ".qx-textfield,.qx-textfield-hovered,.qx-textfield-common,.qx-textfield-focused,.qx-textfield-disabled,.qx-textfield-invalid,.qx-comboboxfield{border-radius:9px!important}" +
          ".qx-window{border-radius:18px!important;border:1px solid #49516E!important;box-shadow:0 0 0 4px #49516E,0 22px 44px rgba(50,56,82,.42)!important}" +
          ".qx-window-caption{background:#49516E!important}.qx-window-caption>div{color:#FFFFFF!important}.qx-window-caption>div>div{background-color:#FFFFFF!important}" +
          ".qx-popup{border-radius:14px!important;box-shadow:0 0 0 2px #49516E,0 14px 28px rgba(50,56,82,.34)!important}" +
          ".ank-panel{border-radius:16px!important;border-color:#F6C8E6!important;background:linear-gradient(175deg,#F4B9E2,#E89BD1)!important;" +
          "box-shadow:0 5px 8px -2px rgba(73,81,110,.36),inset 0 -4px 6px rgba(150,60,120,.24),inset 0 3px 3px rgba(255,255,255,.55)!important}" +
          ".ank-stage::after{border-width:4px!important}.atz-row.on::after{content:'';position:absolute;right:9px;top:50%;width:15px;height:15px;margin-top:-7.5px;border-radius:4px;z-index:-1;" +
          "background:linear-gradient(180deg,#74E8CA,#4FD3B0);box-shadow:inset 0 -2px 2px rgba(10,90,70,.25)}.atz-row.on{z-index:0}.atz.rail .atz-row.on::after{display:none}" +
          ".ank-stage .qx-table-header-column-button{background:transparent!important}" +
          ".qx-table-scroller-focus-indicator{border-color:#D13A4D!important}",
        panel: { text: "#2C334E", hover: "#F9D5EE", pressed: "#FCE8F6" },
        stage: { bd: "#49516E", bg: "linear-gradient(170deg,#FFFFFF 0%,#FBF7F9 100%)", page: "linear-gradient(160deg,#EFEDEC 0%,#DEDCDB 100%)" },
        nav: { logo: "dots", user: "bottom", search: "top", kidIcons: true, badges: true,
          hues: { disc: "linear-gradient(180deg,#FFFFFF,#ECE9EC)", ink: { dashboard: "#C93A4D", devices: "#0B7F60", network: "#0B7F60", demirbas: "#9A6A00", mimari: "#7A4CC2", termal: "#C93A4D", anomalies: "#B5338F",
            arizaservis: "#A85A00", system: "#49516E", def: "#49516E" } },
          vars: { font: "'Ankamon Simge','Open Sans','Noto Sans'", "kid-on": "currentColor", card: "linear-gradient(175deg,#F9DDDC,#F0C8CC)", "card-sh": "0 8px 14px -4px rgba(73,81,110,.36),inset 0 -5px 9px rgba(190,110,130,.26),inset 0 4px 5px rgba(255,255,255,.8)",
            bd: "#F3D2D3", rad: "24px", fg: "#2C334E", mut: "#66495F", hov: "rgba(255,255,255,.42)", "on-bg": "linear-gradient(180deg,#F2AEDD,#E48DCB)", "on-fg": "#2A2F48",
            "on-sh": "0 3px 5px rgba(120,60,100,.32),inset 0 -3px 4px rgba(150,60,120,.24),inset 0 2px 2px rgba(255,255,255,.6)", line: "#D9A5AE", sep: "#E3B5BB",
            "inp-bg": "rgba(255,255,255,.62)", "inp-fg": "#2A2F48", "inp-bd": "transparent", "inp-sh": "inset 0 2px 4px rgba(150,90,110,.32)", "kid-ic": "#8A3F74",
            "disc-sh": "0 2px 4px rgba(120,70,90,.36),inset 0 -2px 2px rgba(120,70,90,.14)", face: "linear-gradient(180deg,#FBE477,#F3CC36)", "face-fg": "#2A2F48", badge: "#FBE06A", "badge-fg": "#2A2F48", rr: "13px", rh: "34px" } }
      },
      // Mavi cam (3.avif): gümüş zeminde kobalt mavisi levha; menü kenarı ışıklı mavi cam, gümüş metal arama kutusu ve etkin öğe, nane yeşili ile
      // gök mavisi imler; pencere başlığı mavi, düğmeler gümüş.
      14: {
        accent: "#2F5BE0", tint: ["#0E1B45", "#FBFDFC"], font: ["Open Sans", "Noto Sans", "Segoe UI", "Helvetica Neue", "Arial", "sans-serif"],
        app: { bg: "#E2E8E7", nav: "#E1E7E6", border: "#C2CFD3", text: "#14235A", muted: "#465575", header: "#EFF4F3", ok: "#0A6B40", warn: "#874500", error: "#B3202E" },
        colors: { "light-background": "#C6D8F3", "table-row-background-selected": "#D5E7FA", "table-row-background-focused": "#D5E7FA", "table-row-background-focused-selected": "#BFDBF7" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border-radius:7px!important;border-color:#B4C2C6!important;background:linear-gradient(170deg,#FFFFFF,#D7E0DF)!important;" +
          "box-shadow:0 1px 3px rgba(20,40,110,.22),inset 0 1px 0 #FFFFFF!important}" +
          ".qx-button-box-hovered{border-color:#3F72EA!important;background:linear-gradient(170deg,#FFFFFF,#CBE2F8)!important}.qx-button-box-pressed{border-color:#2F5BE0!important;background:#BFDBF7!important;box-shadow:inset 0 2px 4px rgba(20,40,110,.3)!important}" +
          ".qx-primary-button-box,.qx-primary-button-box-hovered,.qx-primary-button-box-pressed{border-radius:7px!important;border-color:#9CC6F7!important;" +
          "background:linear-gradient(165deg,#3B6EE4,#2A4FD6)!important;box-shadow:0 3px 8px rgba(30,60,190,.4),inset 0 1px 0 rgba(255,255,255,.5)!important}" +
          ".qx-primary-button-box-hovered{background:linear-gradient(165deg,#3160D4,#2142BC)!important}" +
          ".qx-textfield,.qx-textfield-hovered,.qx-textfield-common,.qx-textfield-focused,.qx-textfield-disabled,.qx-textfield-invalid,.qx-comboboxfield{border-radius:7px!important}" +
          ".qx-window{border-radius:12px!important;border:1px solid #A9CDF7!important;box-shadow:0 0 0 4px rgba(66,112,236,.9),0 24px 50px rgba(20,40,120,.42)!important}" +
          ".qx-window-caption{background:linear-gradient(170deg,#3D6FE6,#2C54DA)!important}.qx-window-caption>div{color:#FFFFFF!important}.qx-window-caption>div>div{background-color:#FFFFFF!important}" +
          ".qx-popup{border-radius:9px!important;box-shadow:0 0 0 1px #8FB6F3,0 14px 32px rgba(20,40,120,.3)!important}" +
          ".ank-panel{border-radius:11px!important;border-color:#F2FAFF!important;background:linear-gradient(165deg,#E4F1FC,#B3D5F4)!important;box-shadow:0 0 0 1px rgba(80,130,220,.35),3px 5px 10px rgba(20,40,120,.24)!important}" +
          ".ank-status{background:linear-gradient(180deg,#F1F5F4,#DAE2E1)!important}.ank-stage .qx-table-header-column-button{background:transparent!important}" +
          ".qx-table-scroller-focus-indicator{border-color:#2F5BE0!important}",
        panel: { text: "#14235A", hover: "#F0F8FF", pressed: "#8FC0EE" },
        stage: { bd: "#B9D3FA", bg: "linear-gradient(165deg,#FFFFFF 0%,#F4F8F7 55%,#E1E9E8 100%)",
          page: "linear-gradient(165deg,rgba(255,255,255,.2) 0%,rgba(255,255,255,0) 45%),linear-gradient(180deg,#4A7BF0 0%,#3459DD 100%)" },
        nav: { logo: "title", user: "bottom", search: "top", kidIcons: true, badges: true, expander: "solid", split: true,
          hues: { ink: "#17308A", disc: { dashboard: "#A9DAF5", devices: "#B9F0C0", network: "#B9F0C0", demirbas: "#A9DAF5", mimari: "#B9F0C0", termal: "#A9DAF5", anomalies: "#B9F0C0", arizaservis: "#A9DAF5", system: "#DCE4E4", def: "#B9F0C0" } },
          vars: { font: "'Ankamon Simge','Open Sans','Noto Sans'", "kid-on": "currentColor", card: "linear-gradient(160deg,#3364DE 0%,#2B51D2 60%,#2645BE 100%)", fly: "linear-gradient(160deg,#3364DE,#2849C6)",
            "card-sh": "inset 0 0 0 1px rgba(170,215,255,.35),inset 16px 0 22px -14px rgba(150,215,255,.75),4px 6px 16px rgba(12,28,110,.45)", bd: "#A6D2FB", rad: "14px", fg: "#FFFFFF", mut: "#EDF4FF", hov: "rgba(170,215,255,.2)",
            "on-bg": "linear-gradient(170deg,#FAFCFB,#CBD6D5)", "on-fg": "#1A379F", "on-sh": "0 3px 7px rgba(10,24,100,.42),inset 0 1px 0 #FFFFFF", line: "rgba(180,218,255,.42)", sep: "rgba(180,218,255,.42)",
            "inp-bg": "linear-gradient(170deg,#F8FBFA,#CDD8D7)", "inp-fg": "#14235A", "inp-bd": "transparent", "inp-sh": "0 2px 5px rgba(10,24,100,.34)", "inp-mut": "#3E4F7D",
            "kid-ic": "#C6F6CC", gloss: "linear-gradient(145deg,rgba(255,255,255,.6),rgba(255,255,255,0) 60%)", "disc-sh": "0 2px 4px rgba(10,24,100,.35)", "disc-rad": "7px",
            face: "linear-gradient(170deg,#F8FBFA,#C6D1D1)", "face-fg": "#1A379F", badge: "#B9F0C0", "badge-fg": "#17308A", rr: "7px", rh: "33px" } }
      },
      // Arduvaz levha (4.avif): koyu mavi gri levha, arkasında sarı daire; içi beyaz mercan halkalı hap birincil düğme ve etkin öğe, gök mavisi
      // halkalı düğmeler, leylak kullanıcı simgesi, pencere düğmeleri sarı/mercan.
      15: {
        dark: true, accent: "#CF4735", tint: ["#282D3D", "#F9FAFC"], font: ["Open Sans", "Noto Sans", "Segoe UI", "Helvetica Neue", "Arial", "sans-serif"],
        app: { bg: "#444A5C", nav: "#454B5D", border: "#69718A", text: "#F8F9FC", muted: "#D5DAE6", header: "#4F566A", ok: "#7FEBD8", warn: "#FFDE6B", error: "#FFB1A6" },
        colors: { NeutralForegroundDisabled: "#98A0B4", "text-disabled": "#98A0B4", NeutralStrokeDisabled: "#5D657B", "table-row-line": "#525A70",
          "table-row-background-selected": "#46566F", "table-row-background-focused": "#46566F", "table-row-background-focused-selected": "#495D7E" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border-color:#79BDEB!important;border-radius:999px!important;background:rgba(121,189,235,.1)!important;box-shadow:inset 0 0 0 1px #79BDEB!important}" +
          ".qx-button-box-hovered{background:rgba(121,189,235,.26)!important}.qx-button-box-pressed{background:rgba(121,189,235,.42)!important}" +
          // Yazısız düğmeler (kaydırma çubuğunun parçaları) halkasız.
          "[class*=qx-button-box]:not(:has(>div:not(:empty))){border-color:#7A839C!important;background:#5B647C!important;box-shadow:none!important}" +
          ".qx-primary-button-box,.qx-primary-button-box-hovered,.qx-primary-button-box-pressed{border-color:#F07160!important;border-radius:999px!important;color:#2F3548!important;background:#FFFFFF!important;box-shadow:inset 0 0 0 2px #F07160,0 3px 7px rgba(20,24,38,.4)!important}" +
          ".qx-primary-button-box>div,.qx-primary-button-box-hovered>div,.qx-primary-button-box-pressed>div{color:#2F3548!important}" +
          ".qx-primary-button-box-hovered{background:#FFE9E5!important}.qx-primary-button-box-pressed{background:#FFD3CC!important}" +
          ".qx-textfield,.qx-textfield-hovered,.qx-textfield-common,.qx-textfield-focused,.qx-textfield-disabled,.qx-textfield-invalid,.qx-comboboxfield{border-radius:10px!important}" +
          ".qx-window{border-radius:16px!important;border:1px solid #7A839C!important;box-shadow:0 5px 0 -1px #30354A,0 26px 54px rgba(16,20,34,.6)!important}" +
          ".qx-window-caption>div>div{background-color:#FFD95A!important}.qx-window-caption>div:last-child>div{background-color:#FF8E7D!important}" +
          ".qx-popup{border-radius:12px!important;box-shadow:0 0 0 1px #7A839C,0 16px 36px rgba(16,20,34,.5)!important}" +
          ".ank-panel{border-radius:16px!important;border-color:#2F3447!important;background:linear-gradient(180deg,#363C4F,#3F4559)!important;box-shadow:inset 0 2px 5px rgba(16,20,34,.5),0 1px 0 rgba(255,255,255,.16)!important}" +
          ".ank-stage iframe[src*='/mimari/']{background:transparent!important}.ank-stage .qx-table-header-column-button{background:transparent!important}",
        panel: { text: "#F8F9FC", hover: "#56607A", pressed: "#65718F" },
        stage: { bd: "#737C95", bg: "radial-gradient(circle at 84% 80%,rgba(250,222,90,.2) 0 17%,rgba(250,222,90,0) 17.2%),linear-gradient(160deg,#4A5064 0%,#3B4053 100%)",
          page: "radial-gradient(circle at 56% 48%,#F4DC62 0 28%,rgba(244,220,98,0) 28.3%),linear-gradient(155deg,#5B6279 0%,#4B5165 60%,#444A5C 100%)" },
        nav: { logo: "dots", user: "bottom", search: "top", badges: true, kidIcons: true, captions: true,
          vars: { font: "'Ankamon Simge','Open Sans','Noto Sans'", "kid-on": "currentColor", card: "linear-gradient(165deg,#525970,#434960)", fly: "linear-gradient(165deg,#525970,#464C62)",
            "card-sh": "0 4px 0 -1px #30354A,0 10px 24px rgba(16,20,34,.4)", bd: "#737C95", rad: "16px", fg: "#F8F9FC", mut: "#D6DBE7", hov: "rgba(121,189,235,.2)",
            "on-bg": "#FFFFFF", "on-fg": "#2F3548", "on-sh": "inset 0 0 0 3px #F07160,0 3px 7px rgba(16,20,34,.4)", line: "#7C859E", sep: "#666E87",
            "inp-bg": "#373C50", "inp-fg": "#FFFFFF", "inp-bd": "transparent", "inp-sh": "inset 0 2px 4px rgba(16,20,34,.45)", "inp-on": "#79BDEB",
            ic: "#A9DBFA", "kid-ic": "#FBE27A", face: "#C6ACEB", "face-fg": "#2F3548", badge: "#79BDEB", "badge-fg": "#1E2434", rr: "999px", rh: "34px" } }
      },
      // Beyaz kabartma (5.avif): açık mavi gri sayfada iki yönlü yumuşak gölgeli, geniş köşeli beyaz kartlar; mavi degrade hap etkin öğe ve birincil
      // düğme, kabartma simge kutucukları, altı çizgili giriş kutuları.
      16: {
        accent: "#2F45EE", tint: ["#1B2030", "#FFFFFF"], font: ["Open Sans", "Noto Sans", "Segoe UI", "Helvetica Neue", "Arial", "sans-serif"],
        app: { bg: "#DBE5EA", nav: "#DAE4E9", border: "#D5DEE5", text: "#23283A", muted: "#4B5265", header: "#E9EFF3", ok: "#0A6B40", warn: "#874500", error: "#B3202E" },
        colors: { "light-background": "#D3DEE6", "table-row-background-selected": "#E3E9FF", "table-row-background-focused": "#E3E9FF", "table-row-background-focused-selected": "#D3DCFF" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border-radius:16px!important;border-color:#E3E8EE!important;background:linear-gradient(145deg,#FFFFFF,#F0F2F6)!important;" +
          "box-shadow:1px 2px 5px rgba(110,135,155,.4),inset 0 -1px 2px rgba(110,135,155,.16)!important}" +
          ".qx-button-box-hovered{border-color:#A9B8FA!important;box-shadow:1px 3px 8px rgba(60,80,220,.3)!important}.qx-button-box-pressed{border-color:#BFE0D8!important;background:#EEF3F5!important;box-shadow:inset 2px 2px 5px rgba(90,130,140,.42),inset -2px -2px 4px #FFFFFF!important}" +
          ".qx-primary-button-box,.qx-primary-button-box-hovered,.qx-primary-button-box-pressed{border-radius:999px!important;border-color:transparent!important;background:linear-gradient(90deg,#1B74D8,#3530F6)!important;" +
          "box-shadow:0 3px 8px rgba(50,60,240,.4)!important}.qx-primary-button-box-hovered{background:linear-gradient(90deg,#1563BC,#2620DC)!important}" +
          ".qx-textfield,.qx-textfield-hovered,.qx-textfield-common,.qx-textfield-disabled{border-color:transparent transparent #7D8496!important;border-radius:0!important;background:transparent!important}" +
          ".qx-textfield-focused{border-color:transparent transparent #2F45EE!important;border-radius:0!important;background:transparent!important}.qx-textfield-invalid{border-radius:0!important}.qx-textfield-disabled{border-bottom-style:dashed!important}" +
          ".qx-comboboxfield{border-radius:14px!important;border-color:#D5DEE5!important;background:linear-gradient(145deg,#FFFFFF,#F0F2F6)!important;box-shadow:1px 2px 5px rgba(110,135,155,.36)!important}" +
          ".qx-window{border-radius:28px!important;border:1px solid #FFFFFF!important;box-shadow:0 26px 60px rgba(80,105,130,.45),0 2px 6px rgba(80,105,130,.2)!important}" +
          ".qx-popup{border-radius:18px!important;box-shadow:0 14px 36px rgba(80,105,130,.4),0 0 0 1px rgba(150,170,190,.25)!important}" +
          ".ank-panel{border-radius:20px!important;border-color:#FFFFFF!important;background:linear-gradient(145deg,#FFFFFF,#EFF2F6)!important;box-shadow:3px 4px 11px rgba(110,135,155,.4),-3px -3px 8px #FFFFFF!important}" +
          ".atz .atz-search{border-radius:0!important}.atz:not(.rail) .atz-row.top:not(.on):not(.in):hover{box-shadow:inset 0 0 0 1px #A9B3C2}.ank-stage .qx-table-header-column-button{background:transparent!important}" +
          ".qx-table-scroller-focus-indicator{border-color:#2F45EE!important}",
        panel: { text: "#23283A", hover: "#E1E8FB", pressed: "#CDD8FA" },
        stage: { bd: "#FFFFFF", bg: "linear-gradient(145deg,#FFFFFF 0%,#FBFBFD 50%,#F1F3F7 100%)", page: "linear-gradient(140deg,#DCE6EB 0%,#CCDADE 45%,#E8EDF5 100%)" },
        nav: { logo: "title", appIcon: true, user: "top", userBox: true, search: "top", tiles: true, kidIcons: true, badges: true, railText: true,
          vars: { font: "'Ankamon Simge',Montserrat,'Open Sans','Noto Sans'", "kid-on": "currentColor", card: "linear-gradient(145deg,#FFFFFF,#F0F2F6)", "card-sh": "5px 6px 15px rgba(110,135,155,.42),-3px -3px 9px rgba(255,255,255,.95)", bd: "#FFFFFF", rad: "28px",
            fg: "#262B3D", mut: "#5F6679", hov: "rgba(255,255,255,.7)", "on-bg": "linear-gradient(90deg,#1B74D8,#3530F6)", "on-fg": "#FFFFFF", "on-sh": "0 4px 10px rgba(50,60,240,.36)", line: "#CBD4DD", sep: "#DCE3EA",
            "inp-bg": "none", "inp-fg": "#23283A", "inp-bd": "transparent", "inp-sh": "inset 0 -1px 0 #7D8496", "inp-on": "#2F45EE", tile: "linear-gradient(145deg,#FFFFFF,#E9EDF2)", "tile-sh": "2px 2px 5px rgba(110,135,155,.45),-1px -1px 3px #FFFFFF",
            ic: "#5B6275", "kid-ic": "#2F6BE8", badge: "#E1E7F0", "badge-fg": "#3A4156", rr: "14px", rh: "36px" } }
      },
      // Kömür ve ateş (6.avif): açık gri sayfada kömür karası menü ve araç çubuğu; kırmızıdan turuncuya akan hap etkin öğe ve birincil düğme,
      // halka içinde simgeler, lacivert açılır menü.
      17: {
        accent: "#D92F3B", tint: ["#1A1C21", "#FFFFFF"], font: ["Open Sans", "Noto Sans", "Segoe UI", "Helvetica Neue", "Arial", "sans-serif"],
        app: { bg: "#E6E6E9", nav: "#E5E5E8", border: "#D3D3D9", text: "#1F2127", muted: "#54565F", header: "#EFEFF1", ok: "#0A6B40", warn: "#8A4200", error: "#B3202E" },
        colors: { "light-background": "#D3D3D9", "table-row-background-selected": "#FFE3DC", "table-row-background-focused": "#FFE3DC", "table-row-background-focused-selected": "#FFD2C7" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border-radius:10px!important;border-color:#D9D9DE!important;background:linear-gradient(160deg,#FFFFFF,#ECECEF)!important;" +
          "box-shadow:0 2px 4px rgba(40,42,52,.22),inset 0 1px 0 #FFFFFF!important}.qx-button-box-hovered{border-color:#FA6A3C!important;box-shadow:0 0 0 1px #FA6A3C,0 2px 5px rgba(40,42,52,.24)!important}" +
          ".qx-button-box-pressed{border-color:#E23A3A!important;background:#E6E6EA!important;box-shadow:inset 0 2px 5px rgba(40,42,52,.34)!important}" +
          ".qx-primary-button-box,.qx-primary-button-box-hovered,.qx-primary-button-box-pressed{border-radius:999px!important;border-color:transparent!important;background:linear-gradient(90deg,#DB2F3C,#CC4614)!important;" +
          "box-shadow:0 3px 8px rgba(219,47,60,.4)!important}.qx-primary-button-box-hovered{background:linear-gradient(90deg,#C22330,#B53B0E)!important}" +
          ".qx-textfield,.qx-textfield-hovered,.qx-textfield-common,.qx-textfield-focused,.qx-textfield-disabled,.qx-textfield-invalid,.qx-comboboxfield{border-radius:10px!important}" +
          ".qx-window{border-radius:16px!important;border:1px solid #2A2D34!important;box-shadow:0 22px 50px rgba(24,26,34,.45)!important}" +
          ".qx-window-caption{background:linear-gradient(180deg,#30343C,#26292F)!important}.qx-window-caption>div{color:#FFFFFF!important}.qx-window-caption>div>div{background-color:#FFFFFF!important}" +
          ".qx-popup{border-radius:12px!important;box-shadow:0 14px 34px rgba(24,26,34,.34),0 0 0 1px rgba(40,42,52,.16)!important}" +
          ".ank-panel{border-radius:16px!important;border-color:#1D1F24!important;background:linear-gradient(180deg,#31353D,#24272D)!important;box-shadow:0 5px 12px rgba(24,26,34,.36),inset 0 1px 0 rgba(255,255,255,.16)!important}" +
          ".atz.hues .atz-row.in>.atz-ic,.atz.hues .atz-row.top:not(.on):hover>.atz-ic{color:#FF9A4A!important;box-shadow:inset 0 0 0 1.6px #FF6A3C!important}.ank-stage .qx-table-header-column-button{background:transparent!important}" +
          ".qx-table-scroller-focus-indicator{border-color:#D92F3B!important}",
        panel: { text: "#F4F4F6", hover: "#454A54", pressed: "#565C68" },
        stage: { bd: "#FFFFFF", bg: "linear-gradient(160deg,#FFFFFF 0%,#F4F4F6 100%)", page: "linear-gradient(150deg,#F1F1F2 0%,#DDDDE2 100%)" },
        nav: { logo: "title", user: "bottom", search: "top", kidIcons: true, badges: true, expander: "plus",
          hues: { ink: "#F4F4F6", disc: "transparent" },
          vars: { font: "'Ankamon Simge','Open Sans','Noto Sans'", "kid-on": "currentColor", card: "linear-gradient(165deg,#2F333B,#22252A)", fly: "linear-gradient(165deg,#25233F,#1A1930)", "card-sh": "0 8px 18px rgba(24,26,34,.38),inset 0 1px 0 rgba(255,255,255,.16)",
            bd: "#1D1F24", rad: "18px", fg: "#F4F4F6", mut: "#B9BCC6", hov: "rgba(255,255,255,.07)", "on-bg": "linear-gradient(90deg,#DB2F3C,#CC4614)", "on-fg": "#FFFFFF", "on-sh": "0 3px 9px rgba(219,47,60,.45)",
            line: "#4A4E58", sep: "#3C4048", "inp-bg": "#1B1A30", "inp-fg": "#FFFFFF", "inp-bd": "#34324F", "disc-sh": "inset 0 0 0 1.6px rgba(255,255,255,.72)", "kid-ic": "#FF9A4A",
            face: "transparent", "face-fg": "#FFB27A", badge: "#1B1A30", "badge-fg": "#FFB27A", rr: "999px", rh: "34px" } }
      },
      // Buzlu cam (7.jpg): tek renk gri mavi; sol üstten ışık alan, sağ altta parlayan saydam levhalar, beyaz ışık kenarı; etkin öğe basılı koyu cam.
      18: {
        accent: "#466472", tint: ["#1B2A32", "#E9F0F3"], font: ["Open Sans", "Noto Sans", "Segoe UI", "Helvetica Neue", "Arial", "sans-serif"],
        app: { bg: "#A9BBC4", nav: "#A3B6BF", border: "#93A8B2", text: "#16252D", muted: "#263841", header: "#B9C8CF", ok: "#0A5333", warn: "#643400", error: "#871820" },
        colors: { "light-background": "#93A8B2", "table-row-line": "#AEBFC8", "table-row-background-selected": "#BACBD3", "table-row-background-focused": "#BACBD3", "table-row-background-focused-selected": "#ADC1CB" },
        skin: ".qx-button-box,.qx-button-box-hovered,.qx-button-box-pressed{border-radius:8px!important;border-color:#F4F8FA!important;background:linear-gradient(150deg,#EAF1F4 0%,#C3D1D8 60%,#D9E4E9 100%)!important;" +
          "box-shadow:0 0 0 1px rgba(80,108,122,.3),1px 2px 5px rgba(60,86,100,.4)!important}.qx-button-box-hovered{background:linear-gradient(150deg,#FFFFFF 0%,#D2DEE4 60%,#EAF1F4 100%)!important}" +
          ".qx-button-box-pressed{background:linear-gradient(150deg,#93AAB5,#AEC1CA)!important;box-shadow:inset 1px 2px 5px rgba(40,64,78,.5)!important}" +
          ".qx-primary-button-box,.qx-primary-button-box-hovered,.qx-primary-button-box-pressed{border-radius:8px!important;border-color:#C9D7DE!important;background:linear-gradient(150deg,#547382,#3F5C6A)!important;" +
          "box-shadow:1px 2px 6px rgba(40,64,78,.45),inset -8px -8px 12px -8px rgba(255,255,255,.4)!important}.qx-primary-button-box-hovered{background:linear-gradient(150deg,#466472,#334D59)!important}" +
          ".qx-textfield,.qx-textfield-hovered,.qx-textfield-common,.qx-textfield-focused,.qx-textfield-disabled,.qx-textfield-invalid,.qx-comboboxfield{border-radius:8px!important}" +
          ".qx-textfield,.qx-textfield-hovered,.qx-textfield-common,.qx-comboboxfield{box-shadow:inset 1px 2px 4px rgba(60,86,100,.34)!important}" +
          ".qx-window{border-radius:16px!important;border:1px solid #FFFFFF!important;box-shadow:0 22px 50px rgba(40,64,78,.5),inset 0 1px 0 #FFFFFF!important}" +
          ".qx-popup{border-radius:12px!important;box-shadow:0 0 0 1px #FFFFFF,0 14px 32px rgba(40,64,78,.46)!important}" +
          ".ank-panel{border-radius:28px!important;border-color:rgba(255,255,255,.95)!important;background:linear-gradient(175deg,rgba(255,255,255,.72) 0%,rgba(255,255,255,.18) 45%,rgba(255,255,255,.5) 100%)!important;" +
          "box-shadow:3px 5px 11px rgba(60,86,100,.42),inset 0 1px 0 #FFFFFF!important}input.qx-abstract-field.qx-placeholder-color::placeholder,textarea.qx-placeholder-color::placeholder{color:#33454E!important}.ank-stage .qx-table-header-column-button{background:transparent!important}" +
          ".qx-table-scroller-focus-indicator{border-color:#466472!important}",
        panel: { text: "#1B2D36", hover: "#DCE7EC", pressed: "#9DB3BD" },
        stage: { bd: "rgba(255,255,255,.95)", bg: "radial-gradient(45% 40% at 100% 100%,rgba(255,255,255,.6) 0%,rgba(255,255,255,0) 100%),linear-gradient(150deg,rgba(255,255,255,.62) 0%,rgba(255,255,255,.36) 35%,rgba(255,255,255,.4) 100%)",
          page: "linear-gradient(160deg,#A9BCC5 0%,#9EB2BB 50%,#98ADB7 100%)" },
        nav: { logo: "title", user: "bottom", search: "top", kidIcons: true, badges: true, caps: true,
          vars: { font: "'Ankamon Simge','Open Sans','Noto Sans'", "kid-on": "currentColor", card: "radial-gradient(60% 26% at 100% 100%,rgba(255,255,255,.65) 0%,rgba(255,255,255,0) 100%),linear-gradient(150deg,#D6E1E6 0%,#B4C5CD 40%,#BCCBD3 100%)",
            fly: "linear-gradient(150deg,#DCE6EA,#BCCBD3)", "card-sh": "4px 6px 14px rgba(60,86,100,.44),inset 0 1px 0 #FFFFFF", bd: "rgba(255,255,255,.95)", rad: "18px", fg: "#1B2D36", mut: "#334A55", hov: "rgba(255,255,255,.38)",
            "on-bg": "linear-gradient(150deg,#567584,#466472)", "on-fg": "#FFFFFF", "on-sh": "inset 1px 2px 5px rgba(24,42,52,.5),0 0 0 1px rgba(255,255,255,.75)", line: "rgba(60,86,100,.5)", sep: "rgba(60,86,100,.35)",
            "inp-bg": "linear-gradient(175deg,rgba(255,255,255,.75),rgba(255,255,255,.2) 55%,rgba(255,255,255,.5))", "inp-fg": "#16252D", "inp-bd": "#FFFFFF", "inp-sh": "2px 3px 6px rgba(60,86,100,.36)", "inp-on": "#466472",
            ic: "#3F5C6A", "kid-ic": "#4A6877", badge: "rgba(255,255,255,.6)", "badge-fg": "#1B2D36", rr: "10px", rh: "33px" } }
      }
    },

    __built: {},

    /** @return {Object} qx Meta teması (n: 1…18) */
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
