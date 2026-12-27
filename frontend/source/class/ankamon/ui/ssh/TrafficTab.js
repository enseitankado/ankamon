/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
 * Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com>
 * https://github.com/enseitankado/ankamon
 *
 * Bu program özgür yazılımdır: Free Software Foundation tarafından yayımlanan
 * GNU Affero Genel Kamu Lisansı'nın 3. sürümü ya da (tercihinize bağlı olarak)
 * daha sonraki herhangi bir sürümü koşulları altında yeniden dağıtabilir ve/veya
 * değiştirebilirsiniz.
 *
 * Bu program yararlı olması umuduyla dağıtılmaktadır, ancak HİÇBİR GARANTİSİ
 * YOKTUR; satılabilirlik veya belirli bir amaca uygunluk garantisi dahi
 * verilmez. Ayrıntılar için GNU Affero Genel Kamu Lisansı'na bakınız.
 *
 * Bu programla birlikte GNU Affero Genel Kamu Lisansı'nın bir kopyasını (LICENSE
 * dosyası) almış olmalısınız. Almadıysanız <https://www.gnu.org/licenses/>
 * adresine bakınız.
 *
 * Bu dosyadan (sınıf, işlev ya da işlev içi kod bloğu dahil) alınan her türlü
 * parça da AGPL-3.0-or-later ile lisanslıdır: parçayı kullanan türev eser aynı
 * lisansla yayımlanmalı, bu telif/atıf bildirimi ve değişiklik notu
 * korunmalıdır; değiştirilmiş sürüm ağ üzerinden hizmet olarak sunulursa
 * kullanıcılarına kaynak kodu sunulmalıdır (AGPLv3 madde 4, 5, 7(b) ve 13).
 */

/**
 * Uzaktan yönetim etkinliği ▸ Trafik (kullanıcı isteği 2026-12-26): Ankamon'un bütün ağ arabirimlerinden (süreçler arası iç
 * bağlantılar dahil) geçen verinin canlı akışı. İnsanın okuyabileceği içerik — komutlar ve çıktıları, loglar, sorgular, istekler —
 * olduğu gibi; okunamayan (şifreli, ikili) veri yalnız boyutuyla. Her satırda verinin yönü, türü ve ona yol açan süreç yazar.
 *
 * Yalnız sekme görünürken yoklar; sunucudaki yakalama (worker/ankamon/trafficwatch.py) istek kesilince durur ve kaydını siler.
 * Yazının rengi yönü gösterir (↓ gelen, ↑ giden, ⇄ iç), renkli etiket veri türünü. Süzme istemcide, bellekteki son MAX_EVENTS
 * olay üzerinde. Kullanıcı yukarı kaydırınca akış yerinde durur (yenileri sayılır), en alta inince yeniden izler.
 *
 * Süzgeç satırının başındaki «Kaynak» ve «Hedef» (kullanıcı isteği 2026-12-27) akışı ağ cihazına göre süzer: listede bellekteki
 * kayıtlarda geçen cihazlar (adı bilinmiyorsa adresi) ve Ankamon'un kendisi vardır, birden çoğu seçilebilir. İkisi birlikte seçilirse
 * yalnız o cihazlardan o cihazlara giden veri görünür.
 *
 * Süzgeç satırının sağ ucunda «Duraklat» ve «Temizle» (kullanıcı isteği 2026-12-27). Duraklatma yalnız ekranı dondurur: yoklama
 * sürer (kesilse sunucudaki yakalama 15 sn'de kapanır ve kaydını siler), yeni veri arkada toplanır, sürdürünce görünür. Pencerenin
 * üst çubuğundaki «Duraklat» ile aynı durumdur (ActivityWindow paused'a bağlanır; o düğmeler bu sekmede görünmez).
 */
qx.Class.define("ankamon.ui.ssh.TrafficTab", {
  extend: qx.ui.tabview.Page,

  properties: {
    /** Akış duraklatıldı mı: ekran donar, yeni veri arkada toplanır (düğme ve pencerenin üst çubuğu buna bağlıdır). */
    paused: { check: "Boolean", init: false, event: "changePaused", apply: "_applyPaused" }
  },

  statics: {
    __styled: false,
    POLL_MS: 1000,
    MAX_EVENTS: 3000,
    /** Ekranda tutulan en çok satır (en eskiler düşer). */
    MAX_ROWS: 1200,
    /** Kaynak/Hedef süzgecinde Ankamon'un kendi süreçlerinin tek adı. */
    SELF: "Ankamon (bu sunucu)",
    /** Kaynak/Hedef süzgeçleri: olayın hangi ucu, düğme adı, ipucu. */
    ENDS: {
      from: { label: "Kaynak", tip: "Yalnız seçilen cihazların gönderdiği veri" },
      to: { label: "Hedef", tip: "Yalnız seçilen cihazlara giden veri" }
    },

    /** Yönler: okuyucuya renk + ok + ad. */
    DIRS: {
      in: { arrow: "↓", label: "Gelen", color: "#1a7f37", tip: "Cihazlardan ve ağdan Ankamon'a gelen" },
      out: { arrow: "↑", label: "Giden", color: "#1f6feb", tip: "Ankamon'un cihazlara ve ağa gönderdiği" },
      local: { arrow: "⇄", label: "İç", color: "#8250df", tip: "Ankamon'un kendi süreçleri arasındaki veri (ör. API → veritabanı)" }
    },

    /** Tür kümeleri (süzgeç kutuları); protos: sunucunun yazdığı «proto» değerleri, vermeyen küme ötekileri toplar. */
    KINDS: [
      { key: "ssh", label: "Uzaktan yönetim", protos: ["SSH", "SSH komutu", "SSH çıktısı"], color: "#b35900", tip: "Cihazlara gönderilen komutlar ve çıktıları" },
      { key: "log", label: "Log", protos: ["Log"], color: "#1a7f37", tip: "Cihazlardan gelen log satırları" },
      { key: "sql", label: "Sorgu", protos: ["SQL"], color: "#8250df", tip: "Veritabanı sorguları ve sonuçları" },
      { key: "web", label: "Web ve API", protos: ["HTTP", "API", "WebSocket", "TLS"], color: "#1f6feb", tip: "Tarayıcı istekleri, API yanıtları, sensör okumaları" },
      { key: "dns", label: "Ad çözümleme", protos: ["DNS"], color: "#0b7a75", tip: "Bilgisayar ve sunucu adı sorguları" },
      { key: "other", label: "Diğer", color: "#6e7781", tip: "Ping, ağ taraması ve ötekiler" }
    ],

    kindOf(event) {
      const K = ankamon.ui.ssh.TrafficTab.KINDS;
      return K.find(k => k.protos && k.protos.includes(event.proto)) || K[K.length - 1];
    },

    /** Sabit rengi zeminde okunur yapar (koyu temada açar, açık temada koyulaştırır; WCAG AA). */
    tone(color, bg) {
      const S = ankamon.theme.SemanticColor;
      const C = qx.util.ColorUtil;
      const target = C.stringToRgb(S.contrast(bg, "#000000") < S.contrast(bg, "#ffffff") ? "#ffffff" : "#000000");
      for (let k = 0; k < 10 && S.contrast(color, bg) < 4.8; k++) {
        const rgb = C.stringToRgb(color);
        color = C.rgbToHexString(rgb.map((v, i) => Math.round(v + (target[i] - v) * 0.13)));
      }
      return color;
    },

    CSS: `
      .ank-trf { position: absolute; inset: 0; overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; user-select: text;
        -webkit-user-select: text; line-height: 1.4; padding: 2px 6px 6px; box-sizing: border-box; }
      .ank-trf-row { padding: 3px 0 4px 8px; border-left: 3px solid var(--c); margin: 3px 0; }
      .ank-trf-row.size { opacity: .72; padding-top: 1px; padding-bottom: 1px; }
      .ank-trf-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 7px; }
      .ank-trf-time { opacity: .65; font-variant-numeric: tabular-nums; }
      .ank-trf-dir { color: var(--c); font-weight: bold; }
      .ank-trf-kind { color: var(--k); border: 1px solid var(--k); border-radius: 8px; padding: 0 6px; font-size: .88em; white-space: nowrap; }
      .ank-trf-end { cursor: default; } .ank-trf-end small { opacity: .7; font-size: .9em; }
      .ank-trf-size { opacity: .7; min-width: 5.5em; text-align: right; white-space: nowrap; }
      .ank-trf-fill { flex: 1; }
      .ank-trf-copy { border: 0; background: none; color: inherit; opacity: 0; cursor: pointer; padding: 0 3px; font: inherit; }
      .ank-trf-row:hover .ank-trf-copy, .ank-trf-copy:focus-visible { opacity: .75; }
      .ank-trf pre { margin: 2px 0 0; color: var(--c); font-family: "JetBrains Mono", Consolas, "DejaVu Sans Mono", monospace; font-size: .95em;
        white-space: pre-wrap; overflow-wrap: anywhere; max-height: 22em; overflow-y: auto; }
      .ank-trf-row.err { --c: var(--err) !important; }
      .ank-trf-more { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); border: 0; border-radius: 14px; padding: 5px 14px;
        cursor: pointer; font: inherit; box-shadow: 0 2px 8px rgba(0,0,0,.3); }
      .ank-trf-empty { opacity: .7; padding: 18px; text-align: center; }
    `
  },

  construct() {
    super("Trafik");
    const T = ankamon.ui.ssh.TrafficTab;
    this.setUserData("key", "traffic");
    this.setLayout(new qx.ui.layout.VBox(4));
    this.__events = [];
    this.__names = {};
    this.__off = new Set();
    this.__ends = { from: new Set(), to: new Set() };
    this.__copies = new WeakMap();

    const bar = new qx.ui.container.Composite(new qx.ui.layout.Flow(10, 4).set({ alignY: "middle" }));
    const caption = text => new qx.ui.basic.Label(text).set({ textColor: "app-muted", alignY: "middle" });
    const check = (key, label, tip) => {
      const box = new qx.ui.form.CheckBox(label).set({ value: true, gap: 5, marginRight: 6, alignY: "middle", toolTipText: tip });
      box.addListener("changeValue", e => {
        this.__off[e.getData() ? "delete" : "add"](key);
        this.__redraw();
      });
      bar.add(box);
      return box;
    };
    Object.keys(T.ENDS).forEach(side => bar.add(this.__endButton(side)));
    this.__dirBoxes = {};
    bar.add(caption("Yön:").set({ marginLeft: 6 }));
    Object.entries(T.DIRS).forEach(([key, d]) => {
      this.__dirBoxes[key] = check(key, `${d.arrow} ${d.label}`, d.tip);
    });
    bar.add(caption("Tür:").set({ marginLeft: 6 }));
    T.KINDS.forEach(k => check(k.key, k.label, k.tip));
    check("size", "Okunamayan veri (yalnız boyutu)", "Şifreli ya da ikili veri: içeriği yerine ne kadar aktığı yazılır").set({ marginLeft: 6 });
    // Süzgeçler satıra sığmazsa kendi içinde sarılır; düğmeler hep sağ uçta kalır.
    const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(10));
    row.add(bar, { flex: 1 });
    row.add(this.__buttons());
    this.add(row);

    this.__view = new qx.ui.core.Widget().set({ minHeight: 100, decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border" }) });
    this.__view.addListenerOnce("appear", () => this.__build());
    this.add(this.__view, { flex: 1 });
    this.__status = new qx.ui.basic.Label("").set({ textColor: "app-muted", rich: true, wrap: true });
    this.add(this.__status);

    this.__timer = new qx.event.Timer(T.POLL_MS);
    this.__timer.addListener("interval", () => this.__poll());
    this.addListener("appear", () => {
      this.__timer.start();
      this.__poll();
    });
    this.addListener("disappear", () => this.__timer.stop());
    ankamon.theme.SemanticColor.onThemeChange(this, () => this.__paint());
  },

  members: {
    __events: null,
    __names: null,
    __off: null,
    /** Kaynak/Hedef süzgecinde seçili cihazlar ({from, to}: Set; boş: hepsi). */
    __ends: null,
    __copies: null,
    __dirBoxes: null,
    __view: null,
    __box: null,
    __more: null,
    __status: null,
    __timer: null,
    __busy: false,
    __ready: false,
    __ino: 0,
    __offset: 0,
    __filter: "",
    /** Duraklatma anındaki olaylar (null: akış sürüyor) ve o andan beri arkada toplanan kayıt sayısı. */
    __frozen: null,
    __held: 0,
    __pauseButton: null,
    __clearButton: null,
    __unseen: 0,
    __last: null,
    __failed: false,
    __colors: null,

    /** Pencerenin ortak süzgeç kutusu. */
    setFilterText(text) {
      const value = (text || "").trim().toLocaleLowerCase("tr");
      if (value !== this.__filter) {
        this.__filter = value;
        this.__redraw();
      }
    },

    /** «Kaynak: hepsi ▾» / «Hedef: hepsi ▾»: basınca aramalı, çoklu seçimli cihaz listesi (page.Base.openChoicePopup). */
    __endButton(side) {
      const E = ankamon.ui.ssh.TrafficTab.ENDS[side];
      const button = new qx.ui.form.Button().set({ alignY: "middle", padding: [3, 8], maxWidth: 260 });
      const show = () => {
        const chosen = [...this.__ends[side]];
        button.set({ label: `${E.label}: ${!chosen.length ? "hepsi" : chosen.length === 1 ? chosen[0] : chosen.length + " cihaz"} ▾`,
          toolTipText: E.tip + (chosen.length ? ". Seçili: " + chosen.join(", ") : ". Seçim yoksa hepsi görünür") });
        if (chosen.length) {
          button.setFont("bold");
        } else {
          button.resetFont();
        }
      };
      button.addListener("execute", () => ankamon.page.Base.openChoicePopup(button, this.__endChoices(side), this.__ends[side], keys => {
        this.__ends[side] = new Set(keys);
        show();
        this.__redraw();
      }));
      show();
      return button;
    },

    /** Bellekteki kayıtların o ucundaki cihazlar ve kayıt sayıları; seçili olup artık kaydı kalmayan cihaz da listede durur. */
    __endChoices(side) {
      const SELF = ankamon.ui.ssh.TrafficTab.SELF;
      const counts = new Map([...this.__ends[side]].map(name => [name, 0]));
      (this.__frozen || this.__events).forEach(e => {
        const name = this.__deviceOf(e[side]);
        if (name) {
          counts.set(name, (counts.get(name) || 0) + 1);
        }
      });
      return [...counts].map(([name, n]) => ({ key: name, label: name, n }))
        .sort((a, b) => (b.key === SELF) - (a.key === SELF) || a.key.localeCompare(b.key, "tr", { numeric: true }));
    },

    /** Ucun ağ cihazı: Ankamon'un süreciyse Ankamon, değilse cihazın adı ya da adresi; ucu yazılmayan kayıtta (ağ taraması) "". */
    __deviceOf(end) {
      return !end ? "" : end.service || end.proc ? ankamon.ui.ssh.TrafficTab.SELF : this.__names[end.ip] || end.ip || "";
    },

    /** Süzgeç satırının sağı: akışı duraklat/sürdür ve ekrandaki içeriği temizle (kullanıcı isteği 2026-12-27). */
    __buttons() {
      const icon = name => ankamon.ui.IconSet.svg(name, 14, "display:inline-block;vertical-align:-2px;margin-right:5px");
      // alignY bottom: süzgeçler iki satıra sarılınca düğmeler son satırla («Okunamayan veri») aynı hizada durur.
      const box = new qx.ui.container.Composite(new qx.ui.layout.HBox(6)).set({ alignY: "bottom", allowGrowY: false, allowShrinkX: false });
      const pause = this.__pauseButton = new qx.ui.form.ToggleButton().set({ rich: true, alignY: "middle", minWidth: 104 });
      const label = on => {
        pause.setLabel(icon(on ? "play" : "pause") + (on ? "Sürdür" : "Duraklat"));
        pause.setToolTipText(on ? "Akışı sürdür: arkada toplanan veri de görünür" :
          "Akışı duraklat: ekran donar, yeni veri arkada toplanır ve sürdürünce görünür");
      };
      label(false);
      pause.addListener("changeValue", e => {
        label(e.getData());
        this.setPaused(e.getData());
      });
      this.addListener("changePaused", e => pause.setValue(e.getData()));
      const clear = this.__clearButton = new qx.ui.form.Button(icon("broom") + "Temizle").set({ rich: true, alignY: "middle",
        toolTipText: "Akan içeriği siler; akış sürer, yeni veri gelmeye devam eder" });
      clear.addListener("execute", () => this.clear());
      box.add(pause);
      box.add(clear);
      return box;
    },

    _applyPaused(on) {
      // Duraklayınca ekrandaki akış anlık bir kopyada durur: süzgeç ve «Temizle» yalnız ona uygulanır, sonradan gelen görünmez.
      this.__frozen = on ? this.__events.slice() : null;
      this.__held = 0;
      if (!on) {
        this.__redraw();
      }
      this.__renderStatus();
    },

    clear() {
      this.__events = [];
      this.__held = 0;
      if (this.__frozen) {
        this.__frozen = [];
      }
      this.__redraw();
      this.__renderStatus();
    },

    __build() {
      if (!ankamon.ui.ssh.TrafficTab.__styled) {
        ankamon.ui.ssh.TrafficTab.__styled = true;
        qx.bom.Stylesheet.createElement(ankamon.ui.ssh.TrafficTab.CSS);
      }
      const root = this.__view.getContentElement().getDomElement();
      this.__box = document.createElement("div");
      this.__box.className = "ank-trf";
      this.__box.tabIndex = 0;
      this.__box.setAttribute("role", "log");
      this.__box.setAttribute("aria-live", "off"); // saniyede onlarca satır: okuyucu kendiliğinden seslendirmesin
      this.__box.setAttribute("aria-label", "Canlı trafik");
      this.__box.setAttribute("qxSelectable", "on"); // qx seçimi ve kopyalamayı engellemesin
      this.__box.addEventListener("wheel", e => e.stopPropagation(), { passive: true });
      this.__box.addEventListener("scroll", () => this.__atEnd() && this.__setUnseen(0));
      this.__box.addEventListener("click", e => {
        const button = e.target.closest(".ank-trf-copy");
        if (button) {
          ankamon.util.Clipboard.copy(this.__copies.get(button) || "");
        }
      });
      this.__more = document.createElement("button");
      this.__more.className = "ank-trf-more";
      this.__more.hidden = true;
      this.__more.addEventListener("click", () => {
        this.__box.scrollTop = this.__box.scrollHeight;
        this.__setUnseen(0);
      });
      root.append(this.__box, this.__more);
      this.__paint();
    },

    /** Renkler geçerli temadan; satırlar CSS değişkenlerini kullandığından tema değişince yeniden çizilir. */
    __paint() {
      const T = ankamon.ui.ssh.TrafficTab;
      const S = ankamon.theme.SemanticColor;
      const bg = S.resolve("surface", "#ffffff");
      const tone = color => T.tone(color, bg);
      this.__colors = { err: tone("#cf222e") };
      Object.entries(T.DIRS).forEach(([key, d]) => {
        this.__colors[key] = tone(d.color);
        this.__dirBoxes[key].setTextColor(this.__colors[key]);
      });
      T.KINDS.forEach(k => {
        this.__colors["k-" + k.key] = tone(k.color);
      });
      if (this.__box) {
        const primary = S.resolve("primary", "#1a73e8");
        this.__box.style.setProperty("--err", this.__colors.err);
        this.__box.style.background = bg;
        this.__box.style.color = S.resolve("text-primary-on-surface", "#1f1f23");
        Object.assign(this.__more.style, { background: primary, color: S.readableOn(primary) });
        this.__redraw();
      }
    },

    async __poll() {
      if (this.__busy || this.isDisposed()) {
        return;
      }
      this.__busy = true;
      let more = false;
      try {
        const res = await ankamon.io.Api.get("/ssh-activity/traffic", this.__ino ? { ino: this.__ino, off: this.__offset } : {});
        if (this.isDisposed()) {
          return;
        }
        this.__failed = false;
        this.__ready = res.ready;
        this.__ino = res.ino;
        this.__offset = res.off;
        this.__last = res;
        more = res.more;
        Object.assign(this.__names, res.names || {});
        this.__append(res.events || []);
      } catch (e) {
        this.__failed = true;
      } finally {
        this.__busy = false;
      }
      if (!this.isDisposed()) {
        this.__renderStatus();
        if (more && this.isSeeable()) {
          this.__poll();
        }
      }
    },

    __shown(e) {
      const off = this.__off;
      if (off.has(e.dir) || off.has(ankamon.ui.ssh.TrafficTab.kindOf(e).key) || (e.kind === "size" && off.has("size"))) {
        return false;
      }
      if (["from", "to"].some(side => this.__ends[side].size && !this.__ends[side].has(this.__deviceOf(e[side])))) {
        return false;
      }
      return !this.__filter || this.__haystack(e).includes(this.__filter);
    },

    __haystack(e) {
      if (!e.search) {
        const end = x => [x.service, x.proc, x.pid, x.ip, x.port, x.user, this.__names[x.ip], x.cmd].filter(Boolean).join(" ");
        e.search = [e.proto, end(e.from), end(e.to), e.note, e.text].filter(Boolean).join(" ").toLocaleLowerCase("tr");
      }
      return e.search;
    },

    __append(events) {
      if (!events.length) {
        return;
      }
      const T = ankamon.ui.ssh.TrafficTab;
      this.__events.push(...events);
      if (this.__events.length > T.MAX_EVENTS) {
        this.__events.splice(0, this.__events.length - T.MAX_EVENTS);
      }
      if (this.isPaused()) {
        this.__held += events.length;
      } else if (this.__box) {
        this.__draw(events);
      }
    },

    __redraw() {
      if (this.__box) {
        this.__box.textContent = "";
        this.__setUnseen(0);
        this.__draw(this.__frozen || this.__events, true);
      }
    },

    __atEnd() {
      return this.__box.scrollHeight - this.__box.scrollTop - this.__box.clientHeight < 30;
    },

    __setUnseen(n) {
      this.__unseen = n;
      this.__more.hidden = !n;
      this.__more.textContent = `↓ ${n} yeni satır`;
    },

    __draw(events, all) {
      const T = ankamon.ui.ssh.TrafficTab;
      const box = this.__box;
      const follow = all || this.__atEnd();
      const rows = events.filter(e => this.__shown(e)).slice(-T.MAX_ROWS);
      if (rows.length) {
        const empty = box.querySelector(".ank-trf-empty");
        if (empty) {
          empty.remove();
        }
        const part = document.createDocumentFragment();
        rows.forEach(e => part.appendChild(this.__row(e)));
        box.appendChild(part);
        // Eskiler düşer; kullanıcı yukarıyı okuyorsa düşen satırların yüksekliği kadar geri kaydırılır (yazı kaymasın).
        const extra = box.childElementCount - T.MAX_ROWS;
        if (extra > 0) {
          const before = box.scrollHeight;
          for (let i = 0; i < extra; i++) {
            box.firstElementChild.remove();
          }
          if (!follow) {
            box.scrollTop -= before - box.scrollHeight;
          }
        }
      } else if (!box.childElementCount) {
        const empty = document.createElement("div");
        empty.className = "ank-trf-empty";
        empty.textContent = (this.__frozen || this.__events).length ? "Süzgece uyan veri yok" :
          this.__frozen ? "Akış duraklatıldı; yeni veri «Sürdür»e basınca görünür" : "Veri bekleniyor…";
        box.appendChild(empty);
      }
      if (follow) {
        box.scrollTop = box.scrollHeight;
      } else if (rows.length) {
        this.__setUnseen(this.__unseen + rows.length);
      }
    },

    /** Bir uç: süreç («Görev çalıştırıcı (python3 · 109)») ya da cihaz («tahta-3 · 10.0.0.5:22»); ipucunda ötekiler. */
    __end(end) {
      const el = document.createElement("span");
      el.className = "ank-trf-end";
      const name = this.__names[end.ip];
      const address = end.ip ? `${end.ip.includes(":") ? `[${end.ip}]` : end.ip}${end.port ? ":" + end.port : ""}` : "";
      const main = document.createElement("b");
      const sub = document.createElement("small");
      if (end.service || end.proc) {
        main.textContent = end.service || end.proc;
        sub.textContent = ` (${[end.proc, end.pid || ""].filter(Boolean).join(" · ")})`;
      } else {
        main.textContent = (end.user ? end.user + "@" : "") + (name || address || "?");
        sub.textContent = name ? " " + address : "";
      }
      el.append(main, sub);
      el.title = [end.cmd ? `Komut: ${end.cmd}` : "", end.pid ? `Süreç no: ${end.pid}` : "", address ? `Adres: ${address}` : ""].filter(Boolean).join("\n");
      return el;
    },

    __row(e) {
      const T = ankamon.ui.ssh.TrafficTab;
      const d = T.DIRS[e.dir] || T.DIRS.local;
      const kind = T.kindOf(e);
      const F = ankamon.util.Format;
      const row = document.createElement("div");
      row.className = "ank-trf-row" + (e.kind === "size" ? " size" : "") + (/^(Hata|PHP hata)/.test(e.text || "") ? " err" : "");
      row.style.setProperty("--c", this.__colors[e.dir] || this.__colors.local);
      row.style.setProperty("--k", this.__colors["k-" + kind.key]);
      const head = document.createElement("div");
      head.className = "ank-trf-head";
      const span = (cls, text, title) => {
        const s = document.createElement("span");
        s.className = cls;
        s.textContent = text;
        if (title) {
          s.title = title;
        }
        head.appendChild(s);
      };
      const at = new Date(e.ts * 1000);
      span("ank-trf-time", at.toLocaleTimeString("tr-TR") + "," + String(at.getMilliseconds()).padStart(3, "0"), at.toLocaleString("tr-TR"));
      span("ank-trf-dir", d.arrow, d.label + (e.if ? ` · arabirim: ${e.if}` : ""));
      span("ank-trf-kind", e.proto);
      if (e.from && (e.from.ip || e.from.proc)) {
        head.append(this.__end(e.from), "→", this.__end(e.to || {}));
      }
      if (e.kind === "size") {
        span("", `${e.note || "ikili veri"}`);
      }
      span("ank-trf-fill", "");
      if (e.text) {
        const copy = document.createElement("button");
        copy.className = "ank-trf-copy";
        copy.textContent = "⧉";
        copy.title = "İçeriği kopyala";
        this.__copies.set(copy, e.text);
        head.appendChild(copy);
      }
      span("ank-trf-size", F.bytes(e.bytes) + (e.packets > 1 ? ` · ${e.packets} paket` : ""));
      row.appendChild(head);
      if (e.text) {
        const pre = document.createElement("pre");
        pre.textContent = e.text;
        row.appendChild(pre);
      }
      return row;
    },

    __renderStatus() {
      const F = ankamon.util.Format;
      const last = this.__last || {};
      const parts = [];
      if (this.__failed) {
        parts.push(`<span style="color:${ankamon.theme.SemanticColor.status("bad")}">Sunucuya ulaşılamadı, yeniden deneniyor</span>`);
      } else if (!this.__ready) {
        parts.push("Yakalama başlatılıyor (birkaç saniye)…");
      } else {
        parts.push(this.isPaused() ? `<b>Duraklatıldı</b> · ${this.__held} yeni kayıt arkada bekliyor` : `${this.__events.length} kayıt bellekte`);
        if (last.other) {
          parts.push(`sunucunun Ankamon'a ait olmayan ${F.bytes(last.other)} trafiği gösterilmez`);
        }
        if (last.dropped) {
          parts.push(`yoğunluktan ${last.dropped} paket kaçırıldı`);
        }
      }
      parts.push("parola, çerez ve anahtarlar ‹gizli› yazılır", "yalnız bu sekme açıkken yakalanır, diske yazılmaz");
      this.__status.setValue(parts.join(" · "));
    }
  },

  destruct() {
    this.__timer.stop();
    this.__timer.dispose();
    this.__events = this.__frozen = this.__names = this.__off = this.__ends = this.__copies = this.__box = this.__more = null;
    this.__pauseButton = this.__clearButton = null;
  }
});
