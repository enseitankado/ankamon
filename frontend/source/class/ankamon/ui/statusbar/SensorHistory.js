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
 * Kaynak kullanımı penceresi ▸ Sıcaklık sekmesi (kullanıcı isteği 2026-12-20): Ankamon sunucusunun işlemci, disk ve anakart
 * sıcaklıkları. Üstte anlık kartlar (tıklayınca grafikte o dizi gizlenir/gösterilir), altta zaman grafiği (canvas): çizgi kova
 * ortalaması, açık bant kovadaki en düşük–en yüksek. Varsayılan üç özet değer çizilir; «Bütün sensörler» tek tek sensörleri
 * (çekirdekler, diskler, yonga girişleri) açar. Grafikte sürüklemek yakınlaştırır, çift tıklamak geri alır; fareyi gezdirince
 * o andaki değerler okunur. Veri: GET /api/system/usage/sensors (worker serversensors.py + tasks/server_sensors.py).
 */
qx.Class.define("ankamon.ui.statusbar.SensorHistory", {
  extend: qx.ui.container.Composite,

  statics: {
    /**
     * Süre seçici: yan yana düğmeler, biri basılı (hız testi geçmişi de kullanır). ToggleButton'ın "model" özelliği yoktur
     * (RadioButton'ın var), süre userData'dadır; seçili olmayanlar soluk yazılır — basılı hâl her temada belli olmuyor.
     * Düğmeler satırla birlikte uzamaz: dar pencerede yanlarındaki bilgi yazısı alt satırlara bölününce onun boyunu alıyorlardı.
     * @param ranges {Array} [[etiket, saniye], …] @param selected {Integer} saniye @param onPick {Function} (saniye)
     */
    rangeButtons(bar, ranges, selected, onPick) {
      bar.add(new qx.ui.basic.Label("Süre:").set({ textColor: "app-muted" }));
      const group = new qx.ui.form.RadioGroup().set({ allowEmptySelection: false });
      const buttons = ranges.map(([text, secs]) => {
        const b = new qx.ui.form.ToggleButton(text).set({ padding: [2, 8], allowGrowY: false, alignY: "middle" });
        b.setUserData("secs", secs);
        group.add(b);
        bar.add(b);
        return b;
      });
      const mark = () => buttons.forEach(b => b.setOpacity(b.getValue() ? 1 : 0.55));
      group.setSelection(buttons.filter(b => b.getUserData("secs") === selected));
      mark();
      group.addListener("changeSelection", e => {
        mark();
        onPick(e.getData()[0].getUserData("secs"));
      });
    },

    RANGES: [["1 saat", 3600], ["6 saat", 6 * 3600], ["24 saat", 86400], ["7 gün", 7 * 86400], ["30 gün", 30 * 86400], ["90 gün", 90 * 86400]],
    KINDS: { cpu: ["İşlemci", "#2f80ed"], disk: ["Disk", "#e8710a"], board: ["Anakart", "#188038"] },
    PALETTE: ["#8b5cf6", "#12b5cb", "#d946ef", "#5f6368", "#0d9488", "#b45309", "#4f46e5", "#be185d"],
    /** Sıcak sayılan sınır (°C) — alt çubuktaki uyarıyla aynı. */
    HOT: { cpu: 85, disk: 60, board: 75 },
    MISSING: {
      cpu: "Sunucunun işlemci sıcaklık sensörü okunamıyor (sanal makinede sensör bulunmaz).",
      disk: "Bu sunucunun diski sıcaklık bildirmiyor (SD kart, USB bellek ve sanal disklerde sensör bulunmaz).",
      board: "Anakartın sıcaklık sensörü okunamıyor. Kurulum betiği yeniden çalıştırılınca sensör sürücüleri yeniden aranır."
    },
    LEFT: 44, RIGHT: 12, TOP: 14, BOTTOM: 24,

    /** 54,5 °C */
    degrees(v) {
      return v === null || v === undefined ? "—" : `${String(Math.round(v * 10) / 10).replace(".", ",")} °C`;
    },

    color(kind, v) {
      const hot = ankamon.ui.statusbar.SensorHistory.HOT[kind] || 85;
      return v === null || v === undefined ? "" : v >= hot ? "#dc2626" : v >= hot - 12 ? "#e8710a" : "";
    }
  },

  construct() {
    super(new qx.ui.layout.VBox(6));
    this.__range = 86400;
    this.__hidden = new Set();
    const K = this.constructor;

    // Sanal makine notu (kullanıcı isteği 2026-12-22): sunucu sanal makinedeyse sıcaklıkların neden okunamayabileceği.
    this.__vmNote = new qx.ui.basic.Label("").set({ rich: true, wrap: true, visibility: "excluded", allowGrowX: true, padding: [6, 10],
      backgroundColor: "#fff4e5", textColor: "#7a4100", decorator: new qx.ui.decoration.Decorator().set({ radius: 6, width: 1, color: "#f0b35b" }) });
    this.add(this.__vmNote);
    this.__cards = new qx.ui.embed.Html("").set({ height: 66, minHeight: 66, allowGrowY: false, textColor: "text", overflowX: "auto", overflowY: "hidden" });
    this.__cards.addListener("tap", e => {
      const el = e.getNativeEvent().target;
      const card = el && el.closest && el.closest("[data-kind]");
      if (card) {
        this.__toggle(card.getAttribute("data-kind"));
      }
    });
    this.add(this.__cards);

    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(4).set({ alignY: "middle" }));
    K.rangeButtons(bar, K.RANGES, this.__range, secs => {
      this.__range = secs;
      this.__zoom = null;
      this.reload();
    });
    this.__all = new qx.ui.form.CheckBox("Bütün sensörler").set({ marginLeft: 8,
      toolTipText: "Özet değerlerin yanında tek tek sensörleri de çizer (işlemci çekirdekleri, her disk, anakart yongasının girişleri)" });
    this.__all.addListener("changeValue", () => this.__canvas.update());
    bar.add(this.__all);
    this.__info = new qx.ui.basic.Label("").set({ textColor: "app-muted", rich: true, allowShrinkX: true, marginLeft: 8 });
    bar.add(this.__info, { flex: 1 });
    this.add(bar);

    const canvas = this.__canvas = new qx.ui.embed.Canvas().set({ syncDimension: true, cursor: "crosshair", minHeight: 140 });
    canvas.addListener("redraw", e => this.__draw(e.getData()));
    canvas.addListener("pointerdown", e => {
      const x = this.__x(e);
      this.__sel = { x0: x, x1: x };
    });
    canvas.addListener("pointermove", e => {
      this.__hover = this.__x(e);
      if (this.__sel) {
        this.__sel.x1 = this.__hover;
      }
      canvas.update();
    });
    canvas.addListener("pointerup", () => this.__endSelection());
    canvas.addListener("pointerout", () => {
      this.__hover = this.__sel = null;
      canvas.update();
    });
    canvas.addListener("dblclick", () => {
      if (this.__zoom) {
        this.__zoom = null;
        this.reload();
      }
    });
    this.add(canvas, { flex: 1 });
    this.add(new qx.ui.basic.Label("Çizgi ortalamayı, açık bant en düşük ve en yüksek değeri gösterir. Yakınlaştırmak için grafikte " +
      "sürükleyin, geri dönmek için çift tıklayın. Sıcaklıklar dakikada bir kaydedilir ve 90 gün saklanır.")
      .set({ textColor: "app-muted", rich: true, wrap: true }));
  },

  members: {
    __range: 0, __zoom: null, __hidden: null, __vmNote: null, __cards: null, __all: null, __info: null, __canvas: null, __data: null,
    __current: null, __geo: null, __hover: null, __sel: null, __seq: 0, __loadedAt: 0,

    /** Pencerenin yoklamasından çağrılır: anlık değerler ve grafik 5 sn'de bir yenilenir. */
    async poll() {
      const age = Date.now() - this.__loadedAt;
      if (age > 5000) {
        await this.reload();
      }
    },

    async reload() {
      const seq = ++this.__seq;
      this.__loadedAt = Date.now();
      const b = this.__canvas.getBounds();
      const now = Math.floor(Date.now() / 1000);
      const res = await ankamon.io.Api.get("/system/usage/sensors", {
        from: this.__zoom ? this.__zoom.from : now - this.__range, to: this.__zoom ? this.__zoom.to : now,
        buckets: Math.max(40, Math.min(800, Math.floor(((b ? b.width : 800) - 60) / 4)))
      });
      if (seq !== this.__seq || this.isDisposed()) {
        return;
      }
      this.__data = res;
      this.__current = res.current || {};
      this.__showVm(this.__current.vm);
      this.__showCards();
      const span = res.bucket >= 3600 ? `${Math.round(res.bucket / 3600)} saatlik` : `${Math.round(res.bucket / 60)} dakikalık`;
      this.__info.setValue(res.series.length ? `Her nokta ${span} ortalama` + (res.first ? ` · kayıt başlangıcı ` +
        new Date(res.first * 1000).toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" }) : "") : "");
      this.__canvas.update();
    },

    /** @param vm {Map|null} worker serversensors.vm_info: {kind} — sunucu sanal makinede çalışıyor. */
    __showVm(vm) {
      if (!vm) {
        this.__vmNote.setVisibility("excluded");
        return;
      }
      const kind = vm.kind && vm.kind !== "sanal makine" ? ` (${qx.bom.String.escape(vm.kind)})` : "";
      const none = !(this.__current.sensors || []).length;
      this.__vmNote.setValue(`<b>Ankamon sunucusu bir sanal makinede çalışıyor${kind}.</b> ` +
        "Sanal makine, gerçek bir bilgisayarın içinde yazılımla kurulmuş «bilgisayar içinde bilgisayar»dır. Sıcaklık sensörleri " +
        "gerçek bilgisayarın işlemcisinde, diskinde ve anakartındadır; sanal makine bunlara doğrudan erişemez ve çoğu zaman " +
        "sıcaklıkları içeri aktarmaz. Bu yüzden " + (none ? "burada sıcaklık gösterilemiyor" : "bazı sıcaklıklar gösterilemeyebilir") +
        ". Gerçek değerleri sanal makineyi çalıştıran ana bilgisayarın (sanallaştırma sunucusunun) kendi yönetim ekranından izleyin.");
      this.__vmNote.setVisibility("visible");
    },

    /** Çizilen diziler: gizlenmemiş özetler; «Bütün sensörler»de tekil sensörler de. */
    __series() {
      const K = this.constructor;
      let i = 0;
      return ((this.__data || {}).series || []).filter(s => s.points.length).map(s => {
        const single = s.id.startsWith("s:");
        return { s, single, color: single ? K.PALETTE[i++ % K.PALETTE.length] : (K.KINDS[s.id] || ["", "#888"])[1],
          name: single ? s.label : (K.KINDS[s.id] || [s.label])[0] };
      }).filter(x => (x.single ? this.__all.getValue() : !this.__hidden.has(x.s.id)));
    },

    __toggle(kind) {
      this.__hidden[this.__hidden.has(kind) ? "delete" : "add"](kind);
      this.__showCards();
      this.__canvas.update();
    },

    __showCards() {
      const K = this.constructor;
      const esc = qx.bom.String.escape;
      const cur = this.__current || {};
      const muted = qx.theme.manager.Color.getInstance().resolve("app-muted");
      const sensors = cur.sensors || [];
      const cards = Object.keys(K.KINDS).map(kind => {
        const [title, color] = K.KINDS[kind];
        const value = cur[kind];
        const has = value !== null && value !== undefined;
        const mine = sensors.filter(x => x.kind === kind);
        const tip = has ? mine.map(x => `${x.label}: ${K.degrees(x.value)}`).join("\n") + "\n\nTıklayınca grafikte gizlenir / gösterilir" : K.MISSING[kind];
        const series = ((this.__data || {}).series || []).find(x => x.id === kind);
        const range = series && series.points.length ? `en düşük ${K.degrees(Math.min(...series.points.map(p => p[2])))} · en yüksek ` +
          K.degrees(Math.max(...series.points.map(p => p[3]))) : (has ? "geçmiş henüz yok" : "sensör yok");
        return `<div data-kind="${kind}" title="${esc(tip)}" style="cursor:pointer;min-width:190px;padding:6px 12px;border-radius:8px;` +
          `border:1px solid rgba(127,127,127,.3);border-left:4px solid ${color};background:rgba(127,127,127,.06);` +
          `opacity:${this.__hidden.has(kind) ? 0.45 : 1}">` +
          `<div style="color:${muted};font-size:11px">${title}</div>` +
          `<div style="font-size:19px;font-weight:600;line-height:23px;color:${K.color(kind, value) || "inherit"}">${K.degrees(value)}</div>` +
          `<div style="color:${muted};font-size:11px;white-space:nowrap">${esc(range)}</div></div>`;
      }).join("");
      this.__cards.setHtml(`<div style="display:flex;gap:8px">${cards}</div>`);
    },

    __x(e) {
      const loc = this.__canvas.getContentLocation();
      return e.getDocumentLeft() - (loc ? loc.left : 0);
    },

    __endSelection() {
      const sel = this.__sel, g = this.__geo;
      this.__sel = null;
      if (sel && g && Math.abs(sel.x1 - sel.x0) > 8) {
        const t = px => Math.round(g.t0 + (Math.min(Math.max(px, g.l), g.r) - g.l) / (g.r - g.l) * (g.t1 - g.t0));
        const from = t(Math.min(sel.x0, sel.x1)), to = t(Math.max(sel.x0, sel.x1));
        if (to - from >= 300) {
          this.__zoom = { from, to };
          this.reload();
          return;
        }
      }
      this.__canvas.update();
    },

    __draw({ context: ctx, width: W, height: H }) {
      const K = this.constructor;
      ctx.clearRect(0, 0, W, H);
      const resolved = qx.theme.manager.Color.getInstance().resolve("text");
      const fg = /^(#|rgb)/.test(resolved || "") ? resolved : "#888";
      const list = this.__series();
      this.__geo = null;
      ctx.textBaseline = "alphabetic";
      if (!list.length) {
        ctx.fillStyle = fg;
        ctx.globalAlpha = .7;
        ctx.font = "12px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(this.__data ? (this.__hidden.size ? "Bütün diziler gizli: yukarıdaki kartlara tıklayın." :
          "Bu aralıkta kayıtlı sıcaklık yok. Ölçümler dakikada bir eklenir.") : "Yükleniyor …", W / 2, H / 2);
        ctx.globalAlpha = 1;
        return;
      }
      const { from: t0, to: t1, bucket } = this.__data;
      const l = K.LEFT, r = W - K.RIGHT, top = K.TOP, bottom = H - K.BOTTOM;
      let lo = Infinity, hi = -Infinity;
      list.forEach(x => x.s.points.forEach(p => {
        lo = Math.min(lo, p[2]);
        hi = Math.max(hi, p[3]);
      }));
      lo = Math.max(0, Math.floor((lo - 3) / 5) * 5);
      hi = Math.max(lo + 10, Math.ceil((hi + 3) / 5) * 5);
      const X = t => l + (Math.min(t1, t + bucket / 2) - t0) / Math.max(1, t1 - t0) * (r - l);
      const Y = v => bottom - (v - lo) / (hi - lo) * (bottom - top);
      this.__geo = { l, r, t0, t1 };
      // Izgara ve eksenler
      ctx.font = "11px sans-serif";
      const step = [5, 10, 20, 25, 50].find(n => (hi - lo) / n <= Math.max(2, (bottom - top) / 32)) || 50;
      for (let v = lo; v <= hi; v += step) {
        ctx.strokeStyle = ctx.fillStyle = fg;
        ctx.globalAlpha = v === lo ? .35 : .12;
        ctx.beginPath();
        ctx.moveTo(l, Y(v));
        ctx.lineTo(r, Y(v));
        ctx.stroke();
        ctx.globalAlpha = .65;
        ctx.textAlign = "right";
        ctx.fillText(`${v}°`, l - 6, Y(v) + 4);
      }
      const span = t1 - t0, ticks = Math.max(2, Math.floor((r - l) / 100));
      ctx.textAlign = "center";
      for (let i = 0; i <= ticks; i++) {
        const t = t0 + span * i / ticks, d = new Date(t * 1000);
        const text = span <= 2 * 86400 ? d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })
          : d.toLocaleDateString("tr-TR", { day: "2-digit", month: "2-digit" });
        ctx.fillText(text, Math.min(Math.max(l + (r - l) * i / ticks, l + 14), r - 14), H - 7);
      }
      ctx.globalAlpha = 1;
      // Diziler: uzun boşlukta (sunucu kapalıydı) çizgi kopar.
      const gap = Math.max(bucket * 3, 300);
      list.forEach(x => {
        const runs = [];
        x.s.points.forEach((p, i, all) => {
          if (!i || p[0] - all[i - 1][0] > gap) {
            runs.push([]);
          }
          runs[runs.length - 1].push(p);
        });
        ctx.strokeStyle = ctx.fillStyle = x.color;
        ctx.lineWidth = x.single ? 1 : 1.8;
        runs.forEach(run => {
          if (!x.single) {
            ctx.globalAlpha = .16;
            ctx.beginPath();
            run.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](X(p[0]), Y(p[3])));
            run.slice().reverse().forEach(p => ctx.lineTo(X(p[0]), Y(p[2])));
            ctx.closePath();
            ctx.fill();
          }
          ctx.globalAlpha = x.single ? .75 : 1;
          if (run.length === 1) {
            ctx.beginPath();
            ctx.arc(X(run[0][0]), Y(run[0][1]), 2.4, 0, Math.PI * 2);
            ctx.fill();
            return;
          }
          ctx.beginPath();
          run.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](X(p[0]), Y(p[1])));
          ctx.stroke();
        });
        ctx.globalAlpha = 1;
      });
      if (this.__sel && Math.abs(this.__sel.x1 - this.__sel.x0) > 2) {
        ctx.fillStyle = "#2f80ed";
        ctx.globalAlpha = .18;
        ctx.fillRect(Math.min(this.__sel.x0, this.__sel.x1), top, Math.abs(this.__sel.x1 - this.__sel.x0), bottom - top);
        ctx.globalAlpha = 1;
      } else if (this.__hover !== null && this.__hover >= l && this.__hover <= r) {
        this.__drawHover(ctx, list, { W, l, r, top, bottom, t0, t1, bucket, fg });
      }
    },

    /** Fareye en yakın kovadaki değerler: dikey çizgi + renkli okuma kutusu. */
    __drawHover(ctx, list, g) {
      const K = this.constructor;
      const t = g.t0 + (this.__hover - g.l) / (g.r - g.l) * (g.t1 - g.t0);
      const rows = list.map(x => {
        const near = x.s.points.reduce((a, p) => (Math.abs(p[0] + g.bucket / 2 - t) < Math.abs(a[0] + g.bucket / 2 - t) ? p : a));
        return Math.abs(near[0] + g.bucket / 2 - t) <= g.bucket * 2 ? { x, v: near[1] } : null;
      }).filter(Boolean).sort((a, b) => b.v - a.v).slice(0, 14);
      ctx.strokeStyle = g.fg;
      ctx.globalAlpha = .35;
      ctx.beginPath();
      ctx.moveTo(this.__hover, g.top);
      ctx.lineTo(this.__hover, g.bottom);
      ctx.stroke();
      ctx.globalAlpha = 1;
      const title = new Date(t * 1000).toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" });
      const lines = rows.map(x => `${x.x.name}: ${K.degrees(x.v)}`);
      ctx.font = "11.5px sans-serif";
      const w = Math.max(ctx.measureText(title).width, ...lines.map(s => ctx.measureText(s).width + 14)) + 16;
      const bx = this.__hover + 12 + w > g.W ? this.__hover - 12 - w : this.__hover + 12;
      ctx.fillStyle = "rgba(30,30,30,.9)";
      ctx.fillRect(bx, g.top + 4, w, (lines.length + 1) * 16 + 8);
      ctx.textAlign = "left";
      ctx.fillStyle = "#fff";
      ctx.fillText(title, bx + 8, g.top + 19);
      rows.forEach((x, i) => {
        const y = g.top + 19 + (i + 1) * 16;
        ctx.fillStyle = x.x.color;
        ctx.fillRect(bx + 8, y - 8, 8, 8);
        ctx.fillStyle = "#fff";
        ctx.fillText(lines[i], bx + 22, y);
      });
    }
  }
});
