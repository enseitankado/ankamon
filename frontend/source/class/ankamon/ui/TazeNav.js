/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * «Ankamon Taze» ve «Ankamon 1 … 18» temalarının sol menüsü (kullanıcı isteği 2026-12-19/20): yuvarlak köşeli kart — logo,
 * katlama düğmesi, arama, menü ağacı, kullanıcı kartı (üst çubuk bu temalarda yok). Katlanınca simge şeridi olur; alt
 * seçenekler sağda açılan kutuda durur. Düzen ve renkler temadan gelir (theme.AnkamonSet SPECS nav; Taze'de varsayılanlar).
 *
 * Kendi gezinme mantığı YOK: ui.Shell'in ağacını (gizli) okur ve sürer — ağaç sırası (gruplar Ağ'ın altında), yetkiler, seçim,
 * yeniden tıklayınca yenileme, çift tıklamayla aç/kapa, ok tuşları, sağ menüler, sürükleyip sıralama (ui.NavSorter), açık/kapalı hafızası ve
 * arama süzmesi yerleşik temalardakiyle aynıdır.
 */
qx.Class.define("ankamon.ui.TazeNav", {
  extend: qx.ui.core.Widget,

  construct(shell, user) {
    super();
    this.__shell = shell;
    this.__user = user;
    this.__spec = ankamon.theme.Registry.navSpec() || { logo: "title", user: "bottom", search: "top", vars: {} };
    this.setSelectable(true);
    this.setBackgroundColor("app-nav");
    this.__userMenu = new ankamon.ui.profile.UserMenu(user);
    const menu = this.__userMenu.getMenu();
    // Açan düğme (UserMenu) ekranda çizilmiyor: Fluent'in menü açılış animasyonu onun konumunu okuyamayıp hata veriyordu.
    menu.resetOpener();
    this.__sorter = new ankamon.ui.NavSorter({
      scroller: () => this.__scroll,
      itemAt: target => {
        const row = this.__collapsed ? null : target.closest(".atz-row");
        return row ? row.atzItem : null;
      },
      siblings: item => shell.navSiblings(item),
      // Kök seçenek: satırı ve açıksa altındaki liste; alt seçenek: kendi <li>'si.
      block: item => {
        const row = this.__rowOf(item);
        const kids = row && row.nextElementSibling;
        return !row ? [] : row.parentElement.tagName === "LI" ? [row.parentElement] : [row, kids && kids.matches(".atz-kids") ? kids : null];
      },
      commit: (item, target, after) => {
        shell.navMove(item, target, after);
        this.__render();
      },
      done: () => this.__setPressed(false)
    });
    this.__build();
    this.addListenerOnce("appear", () => {
      const el = this.getContentElement().getDomElement();
      el.appendChild(this.__root);
      el.addEventListener("keydown", e => {
        if (e.key === "Tab" && !e.shiftKey && e.target === el && !this.__collapsed) {
          e.preventDefault();
          e.stopPropagation();
          this.__search.focus(); // sonra kullanıcı düğmesi, ardından sayfa
        } else if (e.target !== this.__search) {
          this.__onTreeKey(e);
        }
      });
      this.scheduleRender();
    });
    // Menü de Tab durağıdır (kullanıcı isteği 2026-12-24): içinde ok tuşlarıyla gezilir (bkz. __onTreeKey), açık sayfanın satırı görünür kalır.
    this.setFocusable(true);
    this.addListener("focus", () => {
      const row = this.__scroll && this.__scroll.querySelector(".atz-row.on");
      if (row) {
        row.scrollIntoView({ block: "nearest" });
      }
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
    // click, pointerup'tan sonra gelir: çizim bir tur sonra.
    this.__onRelease = () => setTimeout(() => !this.isDisposed() && !this.__sorter.isActive() && this.__setPressed(false), 0);
    ["pointerup", "pointercancel"].forEach(type => document.addEventListener(type, this.__onRelease, true));
  },

  destruct() {
    document.removeEventListener("keydown", this.__onKey, true);
    document.removeEventListener("pointerdown", this.__onOutside, true);
    ["pointerup", "pointercancel"].forEach(type => document.removeEventListener(type, this.__onRelease, true));
    this.__closeFlyout();
    this.__sorter.dispose();
    this.__userMenu.getMenu().dispose();
    this.__userMenu.dispose();
  },

  statics: {
    /** Açık menünün varsayılan bölme genişliği (öteki temalardaki NAV_DEFAULT ile aynı) ve simge şeridi genişliği. */
    PANE_WIDTH: 250,
    RAIL_WIDTH: 62,
    /** Katlıyken simgelerin altında adı da yazan temada (spec.railText) şerit genişliği. */
    RAIL_TEXT_WIDTH: 96,
    /** Solda ayrı simge şeridi olan temalarda (spec.duo) bölmeye eklenen genişlik. */
    BAR_WIDTH: 46,

    /** Sayfa kimliği → ui.IconSet simgesi. */
    ICONS: {
      dashboard: "dashboard", devices: "wired", network: "network", anomalies: "health", system: "settings", sessions: "user",
      diagnose: "temperature", logs: "logs", users: "users", settings: "adjustments", diskusage: "diskUsage", backups: "archive", infra: "infra",
      arizaservis: "tool", demirbas: "clipboard", mimari: "architecture", wifi: "wifi", schedules: "clock", extensions: "extension",
      termal: "temperature"
    },

    /** Kök seçeneğin disk ve simge rengi (spec.hues): öğeye bağlıdır, sıralama ve aramada değişmez. @return {Object} {disc, ink} */
    hue(hues, id) {
      const own = v => (typeof v === "string" ? v : v[id] || v.def);
      return { disc: own(hues.disc), ink: own(hues.ink) };
    },

    /** Sekme yaprağı ("<sayfa id>:<sekme anahtarı>") → ui.IconSet simgesi. Üst düzey ve alt sayfa simgeleri ICONS'tan gelir;
     *  sekme yaprakları (ör. Sistem ▸ Eklentiler) normalde simgesizdir — burada eşlenenler simge alır (kullanıcı isteği 2026-12-22). */
    TAB_ICONS: {
      "system:Eklentiler": "extension", "system:Genel": "infoCircle", "system:Güncelle": "refresh",
      "system:Zamanlanmış görevler": "clock", "diagnose:metrics": "temperature", "diagnose:ahenk": "health",
      "diagnose:mimari": "architecture"
    },
    /** 1. ve 2. düzeydeki her satır simgelidir (kullanıcı isteği 2026-12-23; klasik ağaçta ui.Shell TAB_ICON): eşlenmemiş sekme
     *  yaprağı bu simgeyi alır. 3. düzey ve altı temanın kidIcons ayarına bağlı kalır. */
    TAB_ICON_DEFAULT: "dot",

    /** Renk/ölçü değişkenlerinin varsayılanları («Ankamon Taze»). */
    VARS: {
      card: "#fff", bd: "#D3D3D9", "card-img": "none", "card-sh": "0 1px 3px rgba(0,0,0,.05),0 4px 16px rgba(0,0,0,.05)", rad: "16px", fg: "#3A3A3C", mut: "#8E8E93",
      hov: "#F8F8F9", "on-bg": "#F0F0F2", "on-fg": "#111", "on-sh": "none", "in-bg": "none", "in-fg": "inherit", line: "#E0E0E4", sep: "var(--line)",
      "inp-bg": "#fff", "inp-fg": "#111", "inp-bd": "#E5E5E8", "inp-sh": "none", ic: "currentColor", "kid-ic": "currentColor", tile: "none", "tile-sh": "none",
      "box-bg": "none", "box-fg": "inherit", "bar-bg": "none", "bar-fg": "inherit", "bar-on": "none", "bar-tile": "none", "bar-rad": "0px",
      fly: "var(--card)", "bar-row": "none",
      // Arama kutusunun yazı ipucu ve odak çerçevesi, kullanıcı simgesi, simge diski (hues): menüden ayrı renk isteyen temalar için.
      "inp-mut": "var(--mut)", "inp-on": "var(--on-fg)", face: "var(--on-bg)", "face-fg": "var(--on-fg)", gloss: "none", "disc-sh": "none", "disc-rad": "50%",
      "kid-on": "var(--kid-ic)", // seçili alt satırın simgesi
      badge: "none", "badge-fg": "inherit", rr: "8px", rh: "30px"
    },

    CSS: [
      ".atz,.atz-fly{font-family:var(--font,'Ankamon Simge'),'Ankamon Simge','Segoe UI Variable Text','Segoe UI',system-ui,-apple-system,'Helvetica Neue','Noto Sans',Arial,sans-serif;color:var(--fg);user-select:none}",
      ".atz{position:absolute;inset:6px;display:flex;background:var(--card-img),var(--card);background-size:20px 20px,20px 20px,auto;border:1px solid var(--bd);border-radius:var(--rad);box-shadow:var(--card-sh)}",
      ".atz.plain{background:var(--card)}",
      ".atz,.atz *,.atz-fly,.atz-fly *{box-sizing:border-box}",
      ".atz-main{flex:1;min-width:0;display:flex;flex-direction:column;padding:9px 8px 8px}",
      ".atz svg,.atz-fly svg{flex:none;display:block}",
      /* Başlık: logo / pencere noktaları */
      ".atz-logo{height:30px;display:flex;align-items:center;gap:8px;margin:0 28px 7px 5px;flex:none;font-weight:600;font-size:14px;white-space:nowrap;overflow:hidden}",
      ".atz-mark{display:flex;cursor:pointer}",
      ".atz-mark.boxed{background:#111;color:#fff;border-radius:7px;padding:4px}",
      ".atz-dots{display:flex;gap:6px;margin-right:4px}.atz-dots i{width:10px;height:10px;border-radius:50%}",
      ".atz-fold{position:absolute;right:8px;top:12px;width:22px;height:22px;border-radius:6px;border:0;background:none;color:var(--mut);",
      "display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0}",
      ".atz-fold:hover{color:var(--fg);background:var(--hov)}",
      /* Arama */
      ".atz-search{display:flex;align-items:center;gap:8px;height:30px;border:1px solid var(--inp-bd);border-radius:min(var(--rr),15px);padding:0 4px 0 9px;margin:0 0 7px;",
      "--mut:var(--inp-mut);color:var(--mut);flex:none;cursor:text;background:var(--inp-bg);box-shadow:var(--inp-sh)}",
      ".atz-search:focus-within{outline:1.5px solid var(--inp-on);outline-offset:-1px}",
      ".atz-search input{flex:1;min-width:0;border:0;outline:0;background:none;font:inherit;color:var(--inp-fg);padding:0;user-select:text}",
      ".atz-search input::placeholder{color:var(--mut)}",
      ".atz-keys{font-size:11px;padding:2px 6px;border:1px solid var(--inp-bd);border-radius:6px;white-space:nowrap}",
      /* Ağaç */
      ".atz-scroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;margin:0 -4px;padding:2px 4px;scrollbar-width:thin;scrollbar-color:var(--line) transparent;outline:0}",
      ".atz-row{display:flex;align-items:center;gap:9px;width:100%;height:var(--rh);padding:0 6px 0 9px;margin:1px 0;border-radius:var(--rr);cursor:pointer;user-select:none;position:relative}",
      ".atz-row:hover{background:var(--hov)}",
      // Basılı satır: tıklamanın karşılığı, sayfa hazırlanırken de hemen görülsün (kullanıcı isteği 2026-12-23).
      ".atz-row:active{filter:brightness(.92);transform:scale(.985)}",
      ".atz-row.top{font-weight:600}",
      ".atz-row.in{background:var(--in-bg);color:var(--in-fg)}",
      ".atz-row.on{background:var(--on-bg);color:var(--on-fg);box-shadow:var(--on-sh);font-weight:600}",
      ".atz-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".atz.caps .atz-row.top .atz-text{text-transform:uppercase;letter-spacing:.05em}",
      ".atz-ic{display:flex;color:var(--ic)}.on>.atz-ic,.in>.atz-ic{color:inherit}",
      ".atz-kids .atz-ic{color:var(--kid-ic)}.atz-kids .atz-row.on>.atz-ic{color:var(--kid-on)}",
      ".atz.tiles .atz-row.top>.atz-ic,.atz.duotone .atz-row.top>.atz-ic{background:var(--tile);box-shadow:var(--tile-sh);border-radius:6px;padding:4px;margin-left:-4px}",
      ".atz.tiles .atz-row.on>.atz-ic{background:rgba(255,255,255,.2);box-shadow:none}",
      ".atz-cnt{font-weight:400;opacity:.75;white-space:nowrap}",
      ".atz.badges .atz-cnt,.atz-fly.badges .atz-cnt{opacity:1;font-size:.82em;background:var(--badge);color:var(--badge-fg);border-radius:9px;padding:1px 7px}",
      ".atz-chev{display:flex;margin:-6px -4px;padding:6px 5px;opacity:.65}.atz-chev:hover{opacity:1}",
      // Alt menüsü olmayan grup satırında görünmez yer tutucu: sayı, oklu satırlardakiyle aynı sütunda durur (kullanıcı isteği 2026-12-21).
      ".atz-chev.ghost{visibility:hidden;pointer-events:none}",
      ".atz-kids{position:relative;margin:0 0 2px 16px;padding:0 0 0 11px;list-style:none}",
      ".atz-kids>li{position:relative}",
      ".atz-kids>li::before{content:'';position:absolute;left:-11px;top:0;width:9px;height:calc((var(--rh) - 2px)/2);border-left:1px solid var(--line);border-bottom:1px solid var(--line);border-bottom-left-radius:6px}",
      ".atz-kids>li:not(:last-child)::after{content:'';position:absolute;left:-11px;top:8px;bottom:-1px;border-left:1px solid var(--line)}",
      ".atz-kids .atz-row{height:calc(var(--rh) - 3px);padding-left:8px;gap:7px}",
      ".atz-kids .atz-kids{margin-left:8px;font-size:.96em}",
      /* Ankamon 9: kök satırlar başlık şeridi gibi dolu */
      ".atz.bars .atz-row.top{margin:3px 0}.atz.bars .atz-row.top:not(.on):not(.in):not(:hover){background:var(--bar-row)}",
      /* Ankamon 4: ağaç çerçeveli kutuda */
      ".atz.frame .atz-scroll>.atz-kids{margin:2px 0 4px;padding:3px 4px 3px 18px;border:1px solid var(--line);border-radius:10px}",
      ".atz.frame .atz-sep{height:1px;background:var(--line);margin:6px 4px}",
      /* Ankamon 1: son kök (Sistem) açık zeminli kutuda */
      ".atz-sep{display:none}.atz.box .atz-sep{display:block;height:1px;background:var(--line);margin:9px 3px}",
      ".atz-box{background:var(--box-bg);color:var(--box-fg);border-radius:8px;padding:4px;--fg:var(--box-fg);--hov:rgba(37,64,79,.08);--on-bg:#25404F;--on-fg:#fff;--line:#B4C3D2}",
      /* Ankamon 7: kesintisiz dikey çizgi, ortasında nokta */
      ".atz.plusline .atz-kids>li::before{display:none}.atz.plusline .atz-kids>li::after{display:none}",
      ".atz.plusline .atz-kids::before{content:'';position:absolute;left:0;top:4px;bottom:4px;width:1px;background:var(--line)}",
      ".atz.plusline .atz-kids::after{content:'';position:absolute;left:-1.5px;top:50%;width:4px;height:4px;border-radius:50%;background:var(--line)}",
      /* Kullanıcı kartı */
      ".atz-user{display:flex;align-items:center;gap:9px;flex:none;height:42px;border-top:1px solid var(--sep);margin-top:6px;padding:6px 5px 0;cursor:pointer;user-select:none}",
      ".atz-user.up{border-top:0;border-bottom:1px solid var(--sep);margin:0 0 8px;padding:0 5px 7px}",
      ".atz-user:hover .atz-who b{text-decoration:underline}",
      ".atz-face{width:28px;height:28px;border-radius:50%;background:var(--face);color:var(--face-fg);display:flex;align-items:center;justify-content:center;font-weight:600;font-size:11px;flex:none}",
      ".atz-who{flex:1;min-width:0;line-height:1.25}",
      ".atz-who b,.atz-who small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".atz-who b{font-weight:600}.atz-who small{font-size:10.5px;color:var(--mut)}",
      /* Solda ayrı simge şeridi (Ankamon 4 ve 5) */
      ".atz-bar{width:40px;flex:none;display:none;flex-direction:column;align-items:center;gap:6px;padding:8px 0;background:var(--bar-bg);color:var(--bar-fg);border-radius:var(--bar-rad)}",
      ".atz.duo .atz-bar{display:flex;margin:5px 0 5px 5px}.atz.duo.ubar .atz-bar{margin:0;width:46px}",
      ".atz-bar>div{width:30px;height:30px;border-radius:7px;display:flex;align-items:center;justify-content:center;cursor:pointer;background:var(--bar-tile);flex:none}",
      ".atz-bar>div:hover,.atz-bar>div.on{background:var(--bar-on)}",
      ".atz-bar>.atz-gap{flex:1;background:none!important;cursor:default}",
      ".atz-bar .atz-face{border-radius:50%;background:var(--bar-tile);color:inherit}",
      /* Katlı: simge şeridi */
      ".atz.rail .atz-main{padding:9px 6px;align-items:center}",
      ".atz.rail .atz-logo{margin:26px 0 7px;justify-content:center}.atz.rail .atz-dots,.atz.rail .atz-brand{display:none}",
      ".atz.rail .atz-fold{right:14px;top:8px}",
      ".atz.rail .atz-search{width:34px;padding:0;justify-content:center;cursor:pointer}",
      ".atz.rail .atz-search input,.atz.rail .atz-keys,.atz.rail .atz-main .atz-text,.atz.rail .atz-main .atz-chev,.atz.rail .atz-who,.atz.rail .atz-user>svg{display:none}",
      ".atz.rail .atz-scroll{width:100%;scrollbar-width:none}",
      ".atz.rail .atz-row{width:34px;margin:2px auto;padding:0;justify-content:center}.atz.rail .atz-row>.atz-ic{margin:0!important}",
      ".atz.rail .atz-box{padding:2px 0}",
      ".atz.rail .atz-user{justify-content:center;padding:6px 0 0}.atz.rail .atz-user.up{padding:0 0 7px}",
      /* Ayrı şeritli temada katlanınca yalnız o şerit kalır */
      ".atz.duo.rail .atz-main{display:none}.atz.duo.rail .atz-bar{margin:0;width:100%;padding-top:36px;border-radius:var(--rad)}",
      ".atz.duo.rail .atz-fold{color:var(--bar-fg)}.atz.duo.rail .atz-fold:hover{background:var(--bar-on)}",
      /* Ankamon 10: uygulama simgesi logo, çerçeveli kullanıcı kutusu, çizgisiz ağaç (solda dolu üçgen), katlıyken simge + ad */
      ".atz-mark.app{background:linear-gradient(145deg,#1CA0FF,#2F45E6);color:#fff;border-radius:8px;padding:4px;box-shadow:0 1px 3px rgba(47,69,230,.35)}",
      ".atz-brand i{font-style:normal;color:var(--mut)}.atz.appicon .atz-logo{font-size:17px;gap:9px;margin-bottom:10px}",
      ".atz.userbox:not(.rail) .atz-user{height:44px;border:1px solid var(--line);border-radius:8px;padding:0 9px 0 7px}",
      ".atz.userbox:not(.rail) .atz-user:hover{background:var(--hov)}",
      ".atz.split .atz-sep{display:block;height:2px;background:var(--line);margin:9px 3px}",
      ".atz.solid .atz-kids>li::before,.atz.solid .atz-kids>li::after{display:none}",
      ".atz.solid .atz-kids,.atz-fly.solid .atz-kids .atz-kids{margin-left:5px;padding-left:9px}.atz-fly.solid .atz-kids>li::before,.atz-fly.solid .atz-kids>li::after{display:none}",
      ".solid .atz-kids .atz-row{gap:6px;padding-left:3px}.solid .atz-kids .atz-chev{order:-1;margin:-6px 0;padding:6px 3px}",
      ".atz-cap{font-size:.84em;letter-spacing:.04em;text-transform:uppercase;color:var(--mut);padding:8px 0 4px 4px}",
      ".atz-dot{width:15px;flex:none;display:flex;justify-content:center}.atz-dot::before{content:'';width:5px;height:5px;border-radius:50%;background:var(--kid-ic);opacity:.55}",
      ".atz.rail.railtext .atz-row{width:100%;height:auto;min-height:50px;flex-direction:column;justify-content:center;gap:4px;padding:7px 0 6px;margin:2px 0}",
      ".atz.rail.railtext .atz-main .atz-row .atz-text{display:block;flex:none;max-width:100%;font-size:11px;font-weight:500;line-height:1.2;text-align:center;white-space:normal;color:var(--mut)}",
      ".atz.rail.railtext .atz-main .atz-row.on .atz-text{color:inherit}",
      ".atz.rail.railtext .atz-user.up{order:9;margin:6px 0 0;padding:8px 0 0;border:0;border-top:1px solid var(--line);width:100%;height:46px}.atz.rail.railtext .atz-fold{right:30px}.atz.rail.railtext .atz-main{padding:9px 4px}.atz.rail .atz-user>svg{display:none!important}",
      /* Ankamon 12, 13, 14, 17: kök simgeler diskte (spec.hues) */
      ".atz.hues .atz-row.top>.atz-ic{width:25px;height:25px;margin-left:-4px;align-items:center;justify-content:center;border-radius:var(--disc-rad);color:var(--ink);",
      "background:var(--gloss),var(--hue);box-shadow:var(--disc-sh)}",
      /* Uçan alt menü */
      ".atz-fly{position:fixed;z-index:50000;min-width:170px;max-width:340px;overflow-y:auto;background:var(--fly);border-radius:min(var(--rad),14px);scrollbar-width:thin;",
      "box-shadow:0 14px 36px rgba(0,0,0,.25),0 0 0 1px var(--line);padding:5px}",
      ".atz-fly ul{list-style:none;margin:0;padding:0}.atz-fly ul ul{margin-left:8px;padding-left:11px}",
      ".atz-fly>ul>li::before,.atz-fly>ul>li::after{display:none}",
      ".atz-fly-title{font-weight:600;padding:4px 9px 6px;color:var(--mut);font-size:.9em}"
    ].join(""),

    /**
     * Sağdaki içerik alanını menüyle aynı oval çerçeveli karta çevirir (Registry.card). Çerçeve üstte ayrı katmandır: içerik
     * (tablo, iframe) onu örtmez. Degrade zeminli temada (Ankamon 7, 8) sayfaların düz yüzey rengi saydamlaşır, degrade görünür.
     * stage.page varsa (Ankamon 8) degrade bütün kabuğun arkasındadır: kartların çevresindeki app-nav zemini saydamlaşır (ank-page, AnkamonSet.applySkin).
     */
    dressStage(widget) {
      const c = ankamon.theme.Registry.card();
      let css = `.ank-stage{border-radius:${c.rad}!important;box-shadow:${c.sh};background:${c.bg}!important;overflow:hidden!important}` +
        `.ank-stage::after{content:'';position:absolute;inset:0;border:1px solid ${c.bd};border-radius:inherit;pointer-events:none;z-index:100000}`;
      // Fluent her kapsayıcıya yüzey rengini basar: durum çubuğunda ve degrade kartta bu katman saydamlaşır.
      const rgb = qx.util.ColorUtil.stringToRgb(c.surface).join(", ");
      const flat = root => [`rgb(${rgb})`, c.surface.toLowerCase(), c.surface.toUpperCase()]
        .map(v => `${root} [style*="${v}"]:not([class*=button]):not([class*=textfield])`).join(",") + "{background-color:transparent!important}";
      css += flat(".ank-status") + (c.gradient ? flat(".ank-stage") : "");
      if (c.page) {
        const nav = qx.theme.manager.Color.getInstance().resolve("app-nav");
        css += [`rgb(${qx.util.ColorUtil.stringToRgb(nav).join(", ")})`, nav]
          .map(v => `.ank-shell [style*="${v}"]`).join(",") + "{background-color:transparent!important}";
      }
      let style = document.getElementById("ankamon-stage-css");
      if (!style) {
        style = document.createElement("style");
        style.id = "ankamon-stage-css";
        document.head.appendChild(style);
      }
      style.textContent = css;
      widget.getContentElement().addClass("ank-stage");
    }
  },

  members: {
    __shell: null,
    __spec: null,
    __bar: null,
    __tapItem: null,
    __tapAt: 0,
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
    __sorter: null,
    __pressed: false,
    __renderAfterPress: false,
    __onRelease: null,
    __onKey: null,
    __onOutside: null,

    setCollapsed(collapsed) {
      this.__collapsed = collapsed;
      this.__root.classList.toggle("rail", collapsed);
      this.__fold.innerHTML = this.__svg(collapsed ? "angleRight" : "sidebar", 15);
      this.__fold.title = collapsed ? "Menüyü aç" : "Menüyü daralt";
      if (collapsed && this.__search.value) {
        this.__search.value = "";
        this.__shell.navSearch("");
      }
      this.__closeFlyout();
      this.scheduleRender();
    },

    /** @return {Integer} menünün görünür alandan taşan yüksekliği (px); o anki modelle, çizilerek ölçülür (bkz. ui.NavAutoFold). */
    overflow() {
      if (!this.__pressed) {
        this.__render();
      }
      return this.__scroll.scrollHeight - this.__scroll.clientHeight;
    },

    /** Düğümü ve açık alt satırlarını görünür alana getirir (sığmazsa düğümün kendisi görünür kalır). */
    showBranch(item) {
      const row = this.__rowOf(item);
      if (row) {
        const kids = item.getOpen && item.getOpen() ? row.parentNode.querySelector(":scope > .atz-kids") : null;
        [kids && kids.lastElementChild, row].filter(Boolean).forEach(el => el.scrollIntoView({ block: "nearest" }));
      }
    },

    /** Model değişti (seçim, açık/kapalı, etiket, gruplar, arama): bir sonraki turda yeniden çiz. */
    scheduleRender() {
      if (this.__pending) {
        return;
      }
      if (this.__pressed) {
        // Basılı tutulurken çizim satırı değiştirir ve tıklama (çift tıklamanın ikincisi dahil) kaybolurdu: bırakılınca.
        this.__renderAfterPress = true;
        return;
      }
      this.__pending = true;
      qx.event.Timer.once(() => {
        this.__pending = false;
        if (this.isDisposed()) {
          return;
        }
        if (this.__pressed) {
          this.__renderAfterPress = true;
        } else {
          this.__render();
        }
      }, this, 0);
    },

    __setPressed(pressed) {
      this.__pressed = pressed;
      if (!pressed && this.__renderAfterPress) {
        this.__renderAfterPress = false;
        this.scheduleRender();
      }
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

    __svg(name, size = 16) {
      return ankamon.ui.IconSet.svg(name, size, "display:block");
    },

    /** Dolu klasör: çizgi klasör simgesinin dış çevresi (yolun ilk parçası). */
    __solidFolder() {
      return `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style="pointer-events:none"><path d="${ankamon.ui.IconSet.PATHS.folder.split("Z")[0]}Z"/></svg>`;
    },

    __triangle(open) {
      return `<svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true" style="pointer-events:none"><path d="${open ? "M1 3H9L5 8Z" : "M3 1L8 5L3 9Z"}"/></svg>`;
    },

    /** Temanın değişkenleri ve biçim sınıfları (kart ve uçan kutu için ortak). */
    __dress(el) {
      const spec = this.__spec;
      const vars = Object.assign({}, ankamon.ui.TazeNav.VARS, spec.vars);
      Object.keys(vars).forEach(key => el.style.setProperty("--" + key, vars[key]));
      ["duo", "box", "tiles", "duotone", "badges", "frame", "caps", "bars", "appIcon", "userBox", "split", "railText", "hues"].forEach(key => el.classList.toggle(key.toLowerCase(), !!spec[key]));
      el.classList.toggle("solid", spec.expander === "solid");
      el.classList.toggle("plusline", spec.expander === "plus");
      el.classList.toggle("ubar", spec.user === "bar");
      el.classList.toggle("plain", !vars["card-img"] || vars["card-img"] === "none");
      return el;
    },

    __openUserMenu(anchor) {
      const menu = this.__userMenu.getMenu();
      const r = anchor.getBoundingClientRect();
      qx.event.Timer.once(() => menu.openAtPoint({ left: Math.round(r.left), top: Math.round(r.top) }), this, 0);
    },

    __build() {
      const C = ankamon.ui.TazeNav;
      const spec = this.__spec;
      if (!document.getElementById("ankamon-taze-css")) {
        const style = this.__el("style", null, document.head, C.CSS);
        style.id = "ankamon-taze-css";
      }
      const root = this.__root = this.__dress(this.__el("div", "atz"));
      const name = this.__user.full_name || this.__user.username;
      const userTip = `${name} — profil, kilit, çıkış`;
      if (spec.duo) {
        this.__bar = this.__el("div", "atz-bar", root);
      }
      const main = this.__el("div", "atz-main", root);

      const logo = this.__el("div", "atz-logo", main);
      if (spec.logo === "dots") {
        const dots = this.__el("span", "atz-dots", logo);
        ["#F0655A", "#F6BE4F", "#62C554"].forEach(color => { this.__el("i", null, dots).style.background = color; });
      }
      const mark = this.__el("span", spec.appIcon ? "atz-mark app" : spec.logoBox ? "atz-mark boxed" : "atz-mark", logo);
      mark.innerHTML = ankamon.ui.Logo.icon(spec.appIcon ? 22 : spec.logoBox ? 18 : 24, "currentColor", true);
      mark.title = "Geliştiriciye yazın: eleştiri, öneri, teşekkür…";
      mark.addEventListener("click", () => ankamon.ui.DeveloperContactWindow.open());
      const brand = this.__el("span", "atz-brand", logo, spec.appIcon ? "Anka" : "Ankamon"); // bütün kart temalarında (kullanıcı isteği 2026-12-20)
      if (spec.appIcon) {
        this.__el("i", null, brand, "mon");
      }

      this.__fold = this.__el("button", "atz-fold", root);
      this.__fold.type = "button";
      this.__fold.innerHTML = this.__svg("sidebar", 15);
      this.__fold.title = "Menüyü daralt";
      this.__fold.addEventListener("click", () => this.__shell.setNavCollapsed(!this.__collapsed));

      const card = this.__el("div", spec.user === "top" ? "atz-user up" : "atz-user");
      card.title = userTip;
      this.__face = this.__el("div", "atz-face", card, this.__initials(name));
      const who = this.__el("div", "atz-who", card);
      this.__el("b", null, who, name);
      this.__el("small", null, who, this.__user.username === "ankamon" ? "Sistem sahibi" : this.__user.is_admin ? "Yönetici" : "Kullanıcı");
      card.insertAdjacentHTML("beforeend", this.__svg(spec.user === "top" ? "angleDown" : "dots", 14));
      card.addEventListener("click", () => this.__openUserMenu(card));
      if (spec.user === "top") {
        main.appendChild(card);
      }

      const box = this.__el("div", "atz-search", main);
      box.title = "Yazdıkça menü süzülür (Ctrl+S). Enter ilk eşleşeni açar, ↓ sonuçlara geçer, Esc temizler.";
      box.insertAdjacentHTML("beforeend", this.__svg("search", 15));
      const input = this.__search = this.__el("input", null, box);
      input.placeholder = "Menüde ara…";
      input.autocomplete = "off";
      input.spellcheck = false;
      this.__el("span", "atz-keys", box, "Ctrl S");
      box.addEventListener("click", () => this.__focusSearch());
      input.addEventListener("input", () => {
        if (this.__shell.navSearch(input.value)) {
          input.value = ""; // eklenti üstlendi («nav.search», ör. god mode kelimesi)
        }
      });
      input.addEventListener("keydown", e => {
        e.stopPropagation();
        if (e.key === "Escape") {
          input.value = "";
          this.__shell.navSearch("");
        } else if (e.key === "Enter") {
          this.__shell.navSearchOpenFirst();
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          this.focus(); // aramadan sonuçlara
        }
      });

      this.__scroll = this.__el("div", "atz-scroll", main);
      this.__scroll.tabIndex = -1; // menü sığmayınca tarayıcı kaydırma alanını ayrı Tab durağı yapıyordu; durak menünün kendisidir
      this.__scroll.addEventListener("pointerdown", () => this.__setPressed(true));
      // Tıklama geldiyse basma bitmiştir: açılan düğümün menüsü (ve taşma ölçüsü, ui.NavAutoFold) ilk boyamaya yetişir. __onRelease
      // bir tur sonra bırakır, o zamana dek ölçüm eski çizimden yapılıyordu.
      this.__scroll.addEventListener("click", () => !this.__sorter.isActive() && this.__setPressed(false), true);
      this.__sorter.attach(this.__scroll);
      // Boş yere (ve kendi menüsü olmayan satıra) sağ tık: menü ayarları (kullanıcı isteği 2026-12-20).
      root.addEventListener("contextmenu", e => {
        if (e.target !== this.__search) {
          this.__openMenuAt(this.__shell.navMenu(), e);
        }
      });
      this.__scroll.addEventListener("scroll", () => this.__closeFlyout());
      // qx kök öğesi tekerlek olayını kendi kaydırmasına alır; yerel kaydırma çalışsın.
      this.__scroll.addEventListener("wheel", e => e.stopPropagation(), { passive: true });
      if (spec.user === "bottom") {
        main.appendChild(card);
      }
    },

    /** Yerleşik ağaçtaki gibi: ↑/↓ görünen satırlarda gezer, → açar, ← kapatır ya da üst düğüme çıkar. */
    __onTreeKey(e) {
      const item = this.__selection();
      if (!item || !/^Arrow/.test(e.key) || this.__collapsed) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const host = item.getUserData("pathOnly") ? item.getParent() : item;
      const folder = this.__kids(host).length > 0;
      if (e.key === "ArrowRight" && folder) {
        host.setOpen(true);
      } else if (e.key === "ArrowLeft" && folder && host.getOpen()) {
        host.setOpen(false);
      } else if (e.key === "ArrowLeft") {
        const up = host.getParent();
        if (up && up !== this.__shell.navTree().getRoot()) {
          this.__shell.navActivate(up);
        }
      } else if (e.key !== "ArrowRight") {
        const rows = [...this.__scroll.querySelectorAll(".atz-row")].map(el => el.atzItem);
        const next = rows[rows.indexOf(host) + (e.key === "ArrowDown" ? 1 : -1)];
        if (next) {
          this.__shell.navActivate(next);
        }
      }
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
      this.__root.style.fontSize = `${this.__shell.navFontSize()}px`;
      const top = this.__scroll.scrollTop;
      this.__scroll.textContent = "";
      root.getItems(true, true).forEach(n => this.__watch(n));
      const nodes = root.getChildren().filter(n => n.getVisibility() !== "excluded");
      nodes.forEach((n, i) => {
        let parent = this.__scroll;
        if (i > 0 && i === nodes.length - 1) {
          this.__el("div", "atz-sep", parent); // yalnız box/frame düzenlerinde görünür
          if (this.__spec.box) {
            parent = this.__el("div", "atz-box", parent);
          }
        }
        this.__renderItem(n, parent, 1);
      });
      this.__renderBar(nodes);
      this.__scroll.scrollTop = top;

      // Açık uçan kutu modelle birlikte tazelenir (yeniden kurulmuş düğümde kapanır).
      if (this.__flyout) {
        this.__openFlyout(this.__flyItem);
      }
    },

    /** Soldaki ayrı simge şeridi (spec.duo): kök seçenekler; kullanıcı simgesi (spec.user "bar" ya da katlıyken) en altta. */
    __renderBar(nodes) {
      if (!this.__bar) {
        return;
      }
      this.__bar.textContent = "";
      nodes.forEach(n => {
        const b = this.__el("div", this.__contains(n) ? "on" : null, this.__bar);
        b.atzItem = n;
        b.innerHTML = this.__svg(this.__iconOf(n), 17);
        b.title = this.__kids(n).length && this.__collapsed ? "" : ankamon.ui.ShellNavPath.text(n);
        b.addEventListener("click", () => this.__shell.navActivate(n));
        this.__prefetchOnPress(b, n);
        b.addEventListener("pointerenter", () => this.__openFlyout(n));
        b.addEventListener("pointerleave", () => this.__closeFlyoutSoon());
        b.addEventListener("contextmenu", e => this.__openContextMenu(n, e));
      });
      if (this.__spec.user === "bar" || this.__collapsed) {
        this.__el("div", "atz-gap", this.__bar);
        const name = this.__user.full_name || this.__user.username;
        const face = this.__el("div", "atz-face", this.__bar, this.__initials(name));
        face.title = `${name} — profil, kilit, çıkış`;
        face.addEventListener("click", () => this.__openUserMenu(face));
      }
    },

    __iconOf(item) {
      const page = item.getUserData("page");
      return (page && ankamon.ui.TazeNav.ICONS[page.id]) || "extension";
    },

    __rowOf(item) {
      const bar = this.__bar && this.__collapsed;
      return [...(bar ? this.__bar.children : this.__scroll.querySelectorAll(".atz-row"))].find(el => el.atzItem === item) || null;
    },

    /**
     * Satıra basılınca, tıklama bitmeden, sayfanın verisi istenir (bkz. ui.Shell.navPrefetch). Dokunmatikte basış çoğu kez
     * menüyü kaydırmanın başıdır; orada beklenir.
     */
    __prefetchOnPress(row, item) {
      row.addEventListener("pointerdown", e => {
        if (e.button === 0 && e.pointerType !== "touch" && !e.target.closest(".atz-chev:not(.ghost)")) {
          this.__shell.navPrefetch(item);
        }
      });
    },

    /** Bir düğümün satırı ve (açıksa) alt ağacı. inFly: uçan kutudaki satır. */
    __renderItem(item, parent, depth, inFly) {
      const spec = this.__spec;
      const kids = this.__kids(item);
      const open = kids.length > 0 && item.getOpen();
      const rail = this.__collapsed && !inFly;
      const row = this.__el("div", depth === 1 ? "atz-row top" : "atz-row", parent);
      row.atzItem = item;
      if (this.__isSelected(item) || (rail && this.__contains(item))) {
        row.classList.add("on");
      } else if (depth === 1 && this.__contains(item)) {
        row.classList.add("in");
      }
      const tip = item.getToolTipText();
      if (tip) {
        row.title = tip;
      }

      const group = this.__isGroupNode(item) ? this.__shell.navGroup(item.getUserData("assetGroup")) : null;
      const page = item.getUserData("page");
      const ownPage = page && !item.getUserData("tab") && item.getParent().getUserData("page") !== page;
      // Simgeli sekme yaprağı (ör. Sistem ▸ Eklentiler): normalde sekmeler simgesiz, eşlenenler TAB_ICONS'tan simge alır.
      const tabKey = item.getUserData("tab");
      const tabIcon = tabKey && page && !group ? ankamon.ui.TazeNav.TAB_ICONS[page.id + ":" + tabKey] : null;
      const icon = depth === 1 ? this.__iconOf(item) : depth > 2 && !spec.kidIcons ? null
        : group ? (open ? "folderOpen" : "folder") : ownPage ? this.__iconOf(item)
          : (tabIcon || (depth === 2 ? ankamon.ui.TazeNav.TAB_ICON_DEFAULT : null));
      if (spec.hues && depth === 1) {
        const hue = ankamon.ui.TazeNav.hue(spec.hues, page && page.id);
        row.style.setProperty("--hue", hue.disc);
        row.style.setProperty("--ink", hue.ink);
      }
      if (icon) {
        this.__el("span", "atz-ic", row).innerHTML = spec.expander === "solid" && group ? this.__solidFolder() : this.__svg(icon, depth === 1 ? (rail && spec.railText ? 19 : 16) : 15);
      } else if (spec.expander === "solid") {
        this.__el("span", "atz-dot", row);
      }
      const text = group ? group.name : ankamon.ui.ShellNavPath.text(item);
      this.__el("span", "atz-text", row, text);
      if (group) {
        // Yerleşik etiketteki sayı: (çevrim içi/toplam) — bkz. Shell.__labelGroupNode.
        // Etiketin başında simge karakteri olabilir (ui.Shell GROUP_ICON): sayı sondaki parantezden okunur.
        const count = (String(item.getLabel()).match(/\([^()]*\)\s*$/) || [""])[0].trim();
        this.__el("span", "atz-cnt", row, spec.badges ? count.replace(/[()]/g, "") : count);
      }
      const toggle = () => item.setOpen(!item.getOpen());
      if (kids.length) {
        const chev = this.__el("span", "atz-chev", row);
        chev.innerHTML = spec.expander === "solid" && depth > 1 ? this.__triangle(open) : this.__svg(spec.expander === "plus" ? (open ? "minus" : "plus") : open ? "angleDown" : "angleRight", 11);
        chev.addEventListener("click", e => {
          e.stopPropagation();
          toggle();
        });
      } else if (group || (spec.expander === "solid" && depth > 1)) {
        // Alt menüsü (Oturumlar, Ahenk…) olmayan grup: ok kadar boşluk — çevrim içi/toplam sayıları alt alta hizalı kalır.
        this.__el("span", "atz-chev ghost", row).innerHTML = this.__svg("angleRight", 11);
      }

      row.addEventListener("click", e => {
        // Satırlar her çizimde yenilendiğinden dblclick olayı güvenilmez: ikinci tıklama düğümden tanınır.
        const twice = this.__tapItem === item && e.timeStamp - this.__tapAt < 500; // girdinin zamanı: ilk tıklama sayfayı kurarken gecikebilir
        this.__tapItem = twice ? null : item;
        this.__tapAt = e.timeStamp;
        if (twice && kids.length && !rail) {
          toggle();
          return;
        }
        // Açık düğüme yeniden tıklamak onu katlar (kullanıcı isteği 2026-12-25), yalnız açık sayfa o düğümün içindeyken;
        // sayfa değişmez. Başka sayfadayken tıklamak olağan gezinmedir (yerleşik ağaçla aynı kural — Shell.__installFoldOnRetap).
        if (open && !rail && this.__shell.isNavActiveWithin(item)) {
          this.__tapItem = null;
          toggle();
          return;
        }
        if (inFly && !kids.length) {
          this.__closeFlyout();
        }
        this.__shell.navActivate(item);
      });
      this.__prefetchOnPress(row, item);
      row.addEventListener("contextmenu", e => this.__openContextMenu(item, e));
      if (rail) {
        // Alt menüsü olanda ipucu uçan kutunun üstüne biniyordu; olmayanda adı ipucu söyler.
        if (kids.length) {
          row.removeAttribute("title");
        } else if (!tip) {
          row.title = text;
        }
        row.addEventListener("pointerenter", () => this.__openFlyout(item));
        row.addEventListener("pointerleave", () => this.__closeFlyoutSoon());
      }
      if (open && !rail) {
        const ul = this.__el("ul", "atz-kids", parent);
        const first = this.__spec.captions && depth === 1 ? kids.find(child => this.__isGroupNode(child)) : null;
        kids.forEach(child => {
          if (child === first) {
            this.__el("li", "atz-cap", ul, "Gruplar");
          }
          this.__renderItem(child, this.__el("li", null, ul), depth + 1, inFly);
        });
      }
    },

    __openContextMenu(item, e) {
      const menu = item.getContextMenu();
      if (menu) {
        this.__openMenuAt(menu, e);
      }
    },

    __openMenuAt(menu, e) {
      e.preventDefault();
      e.stopPropagation();
      const at = { left: e.clientX, top: e.clientY };
      // Açıcı, gizli ağaçtaki öğedir; Fluent'in açılış animasyonu onun ekrandaki yerini sorar ve hata verirdi.
      menu.resetOpener();
      this.__closeFlyout();
      qx.event.Timer.once(() => menu.openAtPoint(at), this, 0);
    },

    __openFlyout(item) {
      const again = this.__flyItem === item; // açık kutu modelle tazeleniyor: yeniden açılış hareketi yok
      this.__closeFlyout();
      const anchor = this.__rowOf(item);
      const kids = this.__kids(item);
      if (!anchor || !kids.length || !this.__collapsed) {
        return;
      }
      this.__flyItem = item;
      const fly = this.__flyout = this.__dress(this.__el("div", "atz-fly", document.body));
      fly.style.fontSize = this.__root.style.fontSize;
      this.__el("div", "atz-fly-title", fly, ankamon.ui.ShellNavPath.text(item));
      const ul = this.__el("ul", "atz-kids", fly);
      kids.forEach(child => this.__renderItem(child, this.__el("li", null, ul), 2, true));
      fly.addEventListener("wheel", e => e.stopPropagation(), { passive: true });
      fly.addEventListener("pointerenter", () => clearTimeout(this.__flyTimer));
      fly.addEventListener("pointerleave", () => this.__closeFlyoutSoon());
      const r = anchor.getBoundingClientRect();
      const height = Math.min(fly.offsetHeight, window.innerHeight - 16);
      const top = Math.round(Math.max(8, Math.min(r.top - 4, window.innerHeight - height - 8)));
      Object.assign(fly.style, { left: `${Math.round(this.__root.getBoundingClientRect().right - 2)}px`, top: `${top}px`, maxHeight: `${height}px` });
      if (!again) {
        ankamon.ui.Motion.openElement(fly, "0 20%");
      }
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
