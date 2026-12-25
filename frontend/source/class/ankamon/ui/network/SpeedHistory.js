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

/**
 * Hız testi ▸ Geçmiş sekmesi (kullanıcı isteği 2026-12-15): binlerce ölçümü gösteren zaman grafiği. Aynı zaman ekseninde alt alta
 * üç panel: indirme, yükleme (Mb/s) ve gecikme (ms); her arabirim bir çizgi (tek arabirimde panel rengi). Çok ölçüm sunucuda zaman
 * kovalarına toplanır (Api\SpeedTestApi::history): çizgi kova ortalaması, açık bant kovadaki en düşük–en yüksek değerdir; ölçüm
 * azsa ham noktalar çizilir. Canvas kullanılır (binlerce SVG öğesi yerine); kova sayısı grafik genişliğine göre istenir.
 * Etkileşim: üstte süre düğmeleri ve arabirim süzgeci; grafikte sürükleyerek yakınlaştırma; fareyi gezdirince o andaki değerler.
 * «Zamanlanmış görev ekle»: periyodik ölçüm görevi (speedtest_run) için Zamanlanmış görevler penceresini açar.
 */
qx.Class.define("ankamon.ui.network.SpeedHistory", {
  extend: qx.ui.container.Composite,

  events: {
    /** Geçmiş yüklendi: {total, latest} */
    loaded: "qx.event.type.Data"
  },

  statics: {
    /** [etiket, saniye] — 0: bütün kayıt. */
    RANGES: [["24 saat", 86400], ["7 gün", 7 * 86400], ["30 gün", 30 * 86400], ["90 gün", 90 * 86400], ["1 yıl", 365 * 86400], ["Tümü", 0]],
    /** Çok arabirimde çizgi renkleri (kırmızı/sarı yok — ağ renk paleti kuralı). */
    PALETTE: ["#2f80ed", "#8b5cf6", "#12b5cb", "#188038", "#e8710a", "#d946ef", "#5f6368", "#0d9488"],
    LEFT: 48, RIGHT: 10, TOP: 22, BOTTOM: 22, GAP: 16
  },

  /** @param label {Function?} arabirim → görünen ad */
  construct(label) {
    this.base(arguments, new qx.ui.layout.VBox(6));
    this.__label = label || (n => n);
    this.__range = 30 * 86400;
    this.__zoom = null;       // {from, to} — sürükleyerek yakınlaştırma
    this.__iface = "";
    this.__sel = null;        // sürükleme: {x0, x1}
    this.__hover = null;      // {x}

    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(4).set({ alignY: "middle" }));
    ankamon.ui.statusbar.SensorHistory.rangeButtons(bar, this.constructor.RANGES, this.__range, secs => {
      this.__range = secs;
      this.__zoom = null;
      this.reload();
    });
    this.__ifaceBox = new qx.ui.form.SelectBox().set({ minWidth: 140, allowGrowY: false, alignY: "middle", marginLeft: 8, toolTipText: "Yalnız bir arabirimin geçmişini göster" });
    this.__ifaceBox.addListener("changeSelection", e => {
      const sel = e.getData()[0];
      if (sel && !this.__fill) {
        this.__iface = sel.getModel();
        this.reload();
      }
    });
    bar.add(this.__ifaceBox, { flex: 0 });
    bar.add(new qx.ui.core.Spacer(), { flex: 1 });
    const schedule = new qx.ui.form.Button("⏱ Zamanlanmış görev ekle").set({
      allowGrowY: false, alignY: "middle",
      toolTipText: "Hız testini düzenli aralıklarla kendiliğinden çalıştıran bir zamanlanmış görev oluşturur: geçmiş kendiliğinden dolar."
    });
    schedule.addListener("execute", () => this.__addSchedule(schedule));
    bar.add(schedule);
    this.add(bar);
    // Ölçüm sayısı kendi satırında (kullanıcı isteği 2026-12-26): düğmelerin arasındayken dar pencerede satır satır bölünüyor, üst
    // çubuk ve bütün düğmeleri onunla birlikte uzuyordu.
    this.__info = new qx.ui.basic.Label("").set({ textColor: "app-muted", font: "small", allowShrinkX: true });
    this.add(this.__info);

    this.__canvas = new qx.ui.embed.Canvas().set({ syncDimension: true, cursor: "crosshair", minHeight: 240 });
    this.__canvas.addListener("redraw", e => this.__draw(e.getData()));
    this.__canvas.addListener("pointermove", e => this.__pointer("move", e));
    this.__canvas.addListener("pointerdown", e => this.__pointer("down", e));
    this.__canvas.addListener("pointerup", e => this.__pointer("up", e));
    this.__canvas.addListener("pointerout", () => {
      this.__hover = null;
      this.__sel = null;
      this.__canvas.update();
    });
    this.__canvas.addListener("dblclick", () => {
      if (this.__zoom) {
        this.__zoom = null;
        this.reload();
      }
    });
    this.add(this.__canvas, { flex: 1 });
    this.add(new qx.ui.basic.Label("Çizgi: kovadaki ortalama; açık bant: en düşük–en yüksek. Yakınlaştırmak için grafikte sürükleyin, " +
      "geri dönmek için çift tıklayın.").set({ textColor: "app-muted", font: "small", rich: true, wrap: true }));
    this.__canvas.addListener("resize", () => {
      // Kova sayısı genişliğe göre istenir: belirgin değişince yeniden yükle.
      const want = this.__wantBuckets();
      if (this.__data && Math.abs(want - this.__loadedBuckets) > this.__loadedBuckets * 0.3) {
        this.__timer && window.clearTimeout(this.__timer);
        this.__timer = window.setTimeout(() => !this.isDisposed() && this.reload(), 250);
      }
    });
  },

  members: {
    __label: null, __range: 0, __zoom: null, __iface: "", __sel: null, __hover: null, __ifaceBox: null, __info: null,
    __canvas: null, __data: null, __series: null, __times: null, __loadedBuckets: 0, __timer: null, __fill: false, __seq: 0, __error: null,

    __wantBuckets() {
      const b = this.__canvas.getBounds();
      return Math.max(40, Math.min(800, Math.floor(((b ? b.width : 700) - 60) / 5)));
    },

    /** Sunucudan (süre/yakınlaştırma/arabirim süzgecine göre) yeniden okur ve çizer. */
    async reload() {
      const seq = ++this.__seq;
      const q = { buckets: this.__wantBuckets() };
      if (this.__zoom) {
        q.from = this.__zoom.from;
        q.to = this.__zoom.to;
      } else if (this.__range) {
        q.from = Math.floor(Date.now() / 1000) - this.__range;
      }
      if (this.__iface) {
        q.iface = this.__iface;
      }
      let res;
      try {
        res = await ankamon.io.Api.get("/network/speedtest/history", q);
      } catch (e) {
        // Geçmiş okunamadı (2026-12-21): önceden hata yutuluyor, grafik sonsuza dek «Yükleniyor…» diyordu — neden yazılır.
        if (seq === this.__seq && !this.isDisposed()) {
          this.__error = (e && e.message) || String(e);
          this.__info.setValue("");
          this.redraw();
        }
        return;
      }
      if (seq !== this.__seq || this.isDisposed()) {
        return;
      }
      this.__error = null;
      this.__loadedBuckets = q.buckets;
      this.__data = res;
      const series = new Map();
      const times = new Set();
      (res.points || []).forEach(p => {
        if (!series.has(p.name)) {
          series.set(p.name, []);
        }
        series.get(p.name).push(p);
        times.add(p.t);
      });
      this.__series = series;
      this.__times = [...times].sort((a, b) => a - b);
      this.__fillIfaces(res.ifaces || []);
      const n = (res.points || []).length;
      this.__info.setValue(`${res.total} ölçüm · ` + (res.bucket ? `${n} nokta, her biri ${this.__span(res.bucket)} ortalaması` : `${n} nokta`));
      this.fireDataEvent("loaded", { total: res.total, latest: res.latest });
      this.redraw();
    },

    __span(sec) {
      return sec >= 86400 ? `${Math.round(sec / 86400)} günlük` : sec >= 3600 ? `${Math.round(sec / 3600)} saatlik` : `${Math.round(sec / 60)} dakikalık`;
    },

    __fillIfaces(names) {
      const keep = this.__iface;
      this.__fill = true;
      try {
        this.__ifaceBox.removeAll();
        this.__ifaceBox.add(new qx.ui.form.ListItem("Tüm arabirimler", null, ""));
        const list = names.slice();
        if (keep && !list.includes(keep)) {
          list.push(keep);
        }
        list.forEach(n => this.__ifaceBox.add(new qx.ui.form.ListItem(this.__label(n), null, n)));
        const item = this.__ifaceBox.getSelectables().find(i => i.getModel() === keep);
        item && this.__ifaceBox.setSelection([item]);
      } finally {
        this.__fill = false;
      }
    },

    /** Ad eşlemesi (ağ adı) değişince yeniden çizer. */
    redraw() {
      this.__canvas.update();
    },

    // ---- fare -------------------------------------------------------------------------------------------------
    __plotX(e) {
      const loc = this.__canvas.getContentLocation();
      return e.getDocumentLeft() - (loc ? loc.left : 0);
    },

    __pointer(kind, e) {
      const x = this.__plotX(e);
      if (kind === "down") {
        this.__sel = { x0: x, x1: x };
      } else if (kind === "move") {
        this.__hover = { x };
        if (this.__sel) {
          this.__sel.x1 = x;
        }
        this.__canvas.update();
      } else if (kind === "up" && this.__sel) {
        const sel = this.__sel;
        this.__sel = null;
        if (Math.abs(sel.x1 - sel.x0) > 8 && this.__geo) {
          const g = this.__geo, t = px => Math.round(g.t0 + (Math.min(Math.max(px, g.l), g.r) - g.l) / (g.r - g.l) * (g.t1 - g.t0));
          const a = t(Math.min(sel.x0, sel.x1)), b = t(Math.max(sel.x0, sel.x1));
          if (b - a >= 30) {
            this.__zoom = { from: a, to: b };
            this.reload();
            return;
          }
        }
        this.__canvas.update();
      }
    },

    // ---- çizim ------------------------------------------------------------------------------------------------
    __draw({ context: ctx, width: W, height: H }) {
      const S = ankamon.ui.network.SpeedDash, C = S.COLORS, K = this.constructor;
      ctx.clearRect(0, 0, W, H);
      const resolved = qx.theme.manager.Color.getInstance().resolve("text-primary-on-surface");
      const fg = /^(#|rgb)/.test(resolved || "") ? resolved : "#888";
      const data = this.__data;
      ctx.font = "12px sans-serif";
      ctx.textBaseline = "alphabetic";
      if (this.__error || !data || !(data.points || []).length) {
        ctx.fillStyle = fg;
        ctx.globalAlpha = .7;
        ctx.textAlign = "center";
        ctx.fillText(this.__error ? `Geçmiş okunamadı: ${this.__error}` : data ? "Bu aralıkta kayıtlı ölçüm yok. Biten her hız testi buraya eklenir."
          : "Yükleniyor…", W / 2, H / 2);
        ctx.globalAlpha = 1;
        this.__geo = null;
        return;
      }
      const names = [...this.__series.keys()];
      const multi = names.length > 1;
      const colorOf = (name, panel) => multi ? K.PALETTE[names.indexOf(name) % K.PALETTE.length] : panel.color;
      const l = K.LEFT, r = W - K.RIGHT, top = K.TOP, bottom = H - K.BOTTOM;
      const ph = (bottom - top - 2 * K.GAP) / 3;
      let t0 = this.__zoom ? this.__zoom.from : data.from, t1 = this.__zoom ? this.__zoom.to : data.to;
      const pad = data.bucket ? data.bucket : 0;
      if (t1 - t0 < 60) {
        t0 -= 1800;
        t1 += 1800;
      }
      t1 += pad / 2;
      const X = t => l + (t - t0) / (t1 - t0) * (r - l);
      this.__geo = { l, r, t0, t1 };
      const nice = maxV => {
        const mag = Math.pow(10, Math.floor(Math.log10(Math.max(maxV, 1))));
        return [1, 2, 5, 10].map(m => m * mag).find(v => v >= maxV) || 10 * mag;
      };
      const tick = v => v >= 1000 ? `${Math.round(v / 100) / 10}G` : (v >= 10 || v === 0 ? String(Math.round(v)) : String(Math.round(v * 10) / 10).replace(".", ","));
      const panels = [
        { title: "İndirme · Mb/s", key: "down", color: C.down, fmt: v => `${S.speedParts(v).text} ${S.speedParts(v).unit}` },
        { title: "Yükleme · Mb/s", key: "up", color: C.up, fmt: v => `${S.speedParts(v).text} ${S.speedParts(v).unit}` },
        { title: "Gecikme · ms", key: "ping", color: C.ping, fmt: v => `${Math.round(v)} ms` }
      ];
      // Zaman ekseni etiketleri (en altta): aralığa göre saat ya da gün.
      const span = t1 - t0;
      const fmtTick = t => {
        const d = new Date(t * 1000);
        return span <= 2 * 86400 ? d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })
          : span <= 40 * 86400 ? d.toLocaleDateString("tr-TR", { day: "2-digit", month: "2-digit" })
          : d.toLocaleDateString("tr-TR", { month: "short", year: "2-digit" });
      };
      const nTicks = Math.max(2, Math.floor((r - l) / 90));
      ctx.textAlign = "center";
      ctx.fillStyle = fg;
      ctx.globalAlpha = .65;
      for (let i = 0; i <= nTicks; i++) {
        const t = t0 + span * i / nTicks;
        ctx.fillText(fmtTick(t), Math.min(Math.max(X(t), l + 14), r - 14), H - 6);
      }
      ctx.globalAlpha = 1;
      // Paneller
      panels.forEach((p, k) => {
        const y0 = top + k * (ph + K.GAP), y1 = y0 + ph;
        let max = 1;
        this.__series.forEach(list => list.forEach(pt => pt[p.key] && (max = Math.max(max, pt[p.key][2]))));
        const yTop = nice(max);
        const Y = v => y1 - (y1 - y0) * Math.min(v, yTop) / yTop;
        ctx.textAlign = "left";
        ctx.fillStyle = multi ? fg : p.color;
        ctx.font = "bold 11px sans-serif";
        ctx.fillText(p.title, l, y0 - 5);
        ctx.font = "10.5px sans-serif";
        [0, yTop / 2, yTop].forEach((v, i) => {
          ctx.strokeStyle = fg;
          ctx.globalAlpha = i ? .12 : .35;
          ctx.beginPath();
          ctx.moveTo(l, Y(v));
          ctx.lineTo(r, Y(v));
          ctx.stroke();
          ctx.globalAlpha = .6;
          ctx.fillStyle = fg;
          ctx.textAlign = "right";
          ctx.fillText(tick(v), l - 6, Y(v) + 4);
        });
        ctx.globalAlpha = 1;
        this.__series.forEach((list, name) => {
          const pts = list.filter(pt => pt[p.key]);
          if (!pts.length) {
            return;
          }
          const color = colorOf(name, p);
          if (data.bucket) {   // en düşük–en yüksek bandı
            ctx.fillStyle = color;
            ctx.globalAlpha = .18;
            ctx.beginPath();
            pts.forEach((pt, i) => ctx[i ? "lineTo" : "moveTo"](X(pt.t + data.bucket / 2), Y(pt[p.key][2])));
            for (let i = pts.length - 1; i >= 0; i--) {
              ctx.lineTo(X(pts[i].t + data.bucket / 2), Y(pts[i][p.key][1]));
            }
            ctx.closePath();
            ctx.fill();
            ctx.globalAlpha = 1;
          }
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          pts.forEach((pt, i) => ctx[i ? "lineTo" : "moveTo"](X(data.bucket ? pt.t + data.bucket / 2 : pt.t), Y(pt[p.key][0])));
          ctx.stroke();
          if ((r - l) / pts.length > 9) {   // seyrek: noktaları da göster
            ctx.fillStyle = color;
            pts.forEach(pt => {
              ctx.beginPath();
              ctx.arc(X(data.bucket ? pt.t + data.bucket / 2 : pt.t), Y(pt[p.key][0]), 2.4, 0, Math.PI * 2);
              ctx.fill();
            });
          }
        });
      });
      // Gösterge (çok arabirimde)
      if (multi) {
        let x = l;
        ctx.textAlign = "left";
        ctx.font = "11px sans-serif";
        names.forEach((n, i) => {
          ctx.fillStyle = K.PALETTE[i % K.PALETTE.length];
          ctx.fillRect(x, 3, 10, 10);
          ctx.fillStyle = fg;
          const text = this.__label(n);
          ctx.fillText(text, x + 14, 12);
          x += 14 + ctx.measureText(text).width + 14;
        });
      }
      // Yakınlaştırma seçimi
      if (this.__sel && Math.abs(this.__sel.x1 - this.__sel.x0) > 2) {
        ctx.fillStyle = "#2f80ed";
        ctx.globalAlpha = .18;
        ctx.fillRect(Math.min(this.__sel.x0, this.__sel.x1), top, Math.abs(this.__sel.x1 - this.__sel.x0), bottom - top);
        ctx.globalAlpha = 1;
      } else if (this.__hover && this.__hover.x >= l && this.__hover.x <= r) {
        this.__drawHover(ctx, { W, l, r, top, bottom, X, panels, fg, colorOf, names, bucket: data.bucket });
      }
    },

    /** En yakın ölçüm anındaki değerler: dikey çizgi + sağ üstte okuma kutusu. */
    __drawHover(ctx, g) {
      const times = this.__times;
      const tHover = this.__geo.t0 + (this.__hover.x - g.l) / (g.r - g.l) * (this.__geo.t1 - this.__geo.t0) - (g.bucket || 0) / 2;
      let best = times[0], bestD = Infinity;
      times.forEach(t => {
        const d = Math.abs(t - tHover);
        if (d < bestD) {
          best = t;
          bestD = d;
        }
      });
      const x = g.X(best + (g.bucket || 0) / 2);
      if (Math.abs(x - this.__hover.x) > 40) {
        return;
      }
      ctx.strokeStyle = g.fg;
      ctx.globalAlpha = .4;
      ctx.beginPath();
      ctx.moveTo(x, g.top);
      ctx.lineTo(x, g.bottom);
      ctx.stroke();
      ctx.globalAlpha = 1;
      const when = new Date(best * 1000).toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" });
      const lines = [g.bucket ? `${when} (${this.__span(g.bucket)} kova)` : when];
      this.__series.forEach((list, name) => {
        const pt = list.find(q => q.t === best);
        if (!pt) {
          return;
        }
        const v = key => (pt[key] ? g.panels.find(p => p.key === key).fmt(pt[key][0]) : "—");
        lines.push(`${this.__label(name)}: ↓ ${v("down")}  ↑ ${v("up")}  ${v("ping")}${pt.n > 1 ? `  (${pt.n} ölçüm)` : ""}`);
      });
      ctx.font = "11.5px sans-serif";
      const w = Math.max(...lines.map(t => ctx.measureText(t).width)) + 16, h = lines.length * 16 + 8;
      const bx = x + 12 + w > g.W ? x - 12 - w : x + 12, by = g.top + 6;
      ctx.fillStyle = "rgba(30,30,30,.88)";
      ctx.fillRect(bx, by, w, h);
      ctx.fillStyle = "#fff";
      ctx.textAlign = "left";
      lines.forEach((t, i) => ctx.fillText(t, bx + 8, by + 17 + i * 16));
    },

    // ---- zamanlanmış görev --------------------------------------------------------------------------------------
    /** Periyodik hız testi için Zamanlanmış görevler penceresini hazır taslakla açar (tür: speedtest_run). */
    async __addSchedule(button) {
      button.setEnabled(false);
      try {
        const res = await ankamon.io.Api.get("/schedules");
        if (!(res.types || {}).speedtest_run) {
          ankamon.ui.Dialog.alert("Bu Ankamon sürümünde zamanlanmış hız testi yok.");
          return;
        }
        const draft = { name: "Periyodik hız testi", job_type: "speedtest_run", job_request: { type: "speedtest_run" }, repeat: "interval",
          interval_minutes: 60, enabled: true, draft: true };
        ankamon.ui.system.ScheduleEditor.open(draft, res.types, () => ankamon.ui.Toast.saved(
          "Zamanlanmış görev eklendi. Ölçümler çalıştıkça bu sekmede görünür."), res.server_types, res.ext_types || {}, res.ext_hints || {},
        false, { systemTasks: [], ntfyReady: res.ntfy_ready });
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      } finally {
        button.setEnabled(true);
      }
    }
  }
});
