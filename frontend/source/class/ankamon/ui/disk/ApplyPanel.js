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
 * Disk editöründe uygulanan işlemlerin ilerlemesi, editör penceresinin içinde (kullanıcı isteği 2026-12-28: ayrı çıktı penceresi
 * açılmasın, aynı pencerede ayrıntılı ilerleme gösterilsin). Bekleyen işlemler listesinin yerini alır: üstte toplam ilerleme ve süre,
 * altında o anki adım (araç bildiriyorsa yüzdesiyle), sonra işlemlerin tek tek durumu; ham çıktı «Ayrıntılar»dadır.
 *
 * Veri /api/jobs/{id}/events'ten okunur: cihaz betiği (actions/disk-editor-apply) her işlemi ve adımı "##DISK {json}" satırıyla
 * bildirir (runner "data" olayı). Olaylar saklandığından sonradan açılan editör süren işi baştan okuyup aynı yerden gösterir.
 */
qx.Class.define("ankamon.ui.disk.ApplyPanel", {
  extend: qx.ui.container.Composite,

  construct() {
    super(new qx.ui.layout.VBox(4));
    const head = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    this.__title = new qx.ui.basic.Label("").set({ rich: true, font: "bold" });
    head.add(this.__title, { flex: 1 });
    this.__time = new qx.ui.basic.Label("").set({ textColor: "app-muted" });
    head.add(this.__time);
    this.__toggle = new qx.ui.form.ToggleButton("Ayrıntılar").set({ padding: [1, 8], toolTipText: "Cihazda çalışan komutlar ve çıktıları" });
    this.__toggle.addListener("changeValue", e => {
      this.__log.setVisibility(e.getData() ? "visible" : "excluded");
      this.__scrollLog();
      this.fireEvent("resized");
    });
    head.add(this.__toggle);
    this.__closeBtn = new qx.ui.form.Button("Kapat").set({ padding: [1, 8], toolTipText: "Sonucu gizler, bekleyen işlemler listesine döner", visibility: "excluded" });
    this.__closeBtn.addListener("execute", () => this.fireEvent("dismiss"));
    head.add(this.__closeBtn);
    this.add(head);

    this.__total = new ankamon.ui.StepProgressBar().set({ height: 14 });
    this.add(this.__total);
    const step = this.__stepRow = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    this.__stepBar = new qx.ui.indicator.ProgressBar(0, 100).set({ height: 10, width: 160, allowGrowX: false });
    step.add(this.__stepBar);
    this.__stepLabel = new qx.ui.basic.Label("").set({ rich: true });
    step.add(this.__stepLabel, { flex: 1 });
    this.add(step);

    this.__list = new qx.ui.embed.Html("").set({ height: 3 * 22 + 4, overflowY: "auto", overflowX: "hidden", decorator: "main" });
    this.add(this.__list);
    this.__log = new qx.ui.form.TextArea("").set({ readOnly: true, font: "app-mono", wrap: false, height: 150, visibility: "excluded" });
    this.add(this.__log);
    this.__timer = new qx.event.Timer(1000);
    this.__timer.addListener("interval", () => this.__renderTime());
    ankamon.theme.SemanticColor.onThemeChange(this, () => this.__render());
  },

  events: {
    /** Biten işin sonucunu kapat (editör bekleyen işlemler listesine döner). */
    dismiss: "qx.event.type.Event",
    /** Panelin boyu değişti (Ayrıntılar açıldı/kapandı). */
    resized: "qx.event.type.Event"
  },

  statics: {
    POLL_MS: 700,
    PREFIX: "##DISK ",
    MARK: { wait: "○", ok: "✓", fail: "✕", skip: "–" },
    ROLE: { wait: "muted", run: "info", ok: "ok", fail: "bad", skip: "muted" },

    /** Boş durum: işlemlerin adları (uygulanma sırasıyla). */
    initial(titles) {
      return { ops: titles.map(title => ({ title, state: "wait", from: null, to: null })), step: "", pct: null, note: "", error: "", lines: [] };
    },

    /**
     * Görevin bir olayını duruma işler (saf: sınanabilir). "data" olayı işlem/adım bildirimidir; ötekiler ham çıktı satırıdır.
     * @param state {Map} initial() yapısı (yerinde değişir)
     * @param ev {Map} {kind, text, t}
     */
    reduce(state, ev) {
      if (ev.kind !== "data") {
        if (ev.kind !== "progress" && ev.kind !== "file") {
          state.lines.push((ev.kind === "err" ? "! " : ev.kind === "info" ? "» " : "") + ev.text);
        }
        return;
      }
      if (!ev.text.startsWith(this.PREFIX)) {
        return;
      }
      let d;
      try {
        d = JSON.parse(ev.text.slice(this.PREFIX.length));
      } catch (e) {
        return;
      }
      const op = state.ops[d.i - 1];
      if (d.s === "step") {
        state.step = d.t || "";
        state.pct = typeof d.p === "number" ? d.p : null;
        state.note = d.c || "";
      } else if (d.s === "fail") {
        state.error = d.t || "";
        if (op) {
          Object.assign(op, { state: "fail", to: ev.t });
        }
      } else if (op && d.s === "start") {
        Object.assign(op, { state: "run", from: ev.t });
        Object.assign(state, { step: "", pct: null, note: "" });
      } else if (op && d.s === "ok") {
        Object.assign(op, { state: "ok", to: ev.t });
        Object.assign(state, { step: "", pct: null, note: "" });
      }
    },

    /** Süre: 42 sn · 3:07 · 1:02:45 */
    duration(ms) {
      const s = Math.max(0, Math.round(ms / 1000));
      const two = n => String(n).padStart(2, "0");
      return s < 60 ? `${s} sn` : s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
    }
  },

  members: {
    __title: null,
    __time: null,
    __toggle: null,
    __closeBtn: null,
    __total: null,
    __stepRow: null,
    __stepBar: null,
    __stepLabel: null,
    __list: null,
    __log: null,
    __timer: null,
    __state: null,
    __phase: null,
    __from: 0,
    __to: 0,
    __shownLines: 0,

    /** Yeni iş: işlemler listelenir, sayaç başlar. */
    start(titles, from) {
      this.__state = ankamon.ui.disk.ApplyPanel.initial(titles);
      this.__phase = "run";
      this.__from = from || Date.now();
      this.__to = 0;
      this.__shownLines = 0;
      this.__log.setValue("");
      this.__closeBtn.exclude();
      this.__stepRow.show();
      this.__timer.start();
      this.__render();
    },

    /**
     * Görevi bitene dek izler. Panel kapansa da (pencere kapatıldı) izleme sürer: sonucu çağıran bildirir.
     * @param jobId {Integer}
     * @return {Promise<Map>} {ok, applied, total, error}
     */
    async follow(jobId) {
      const S = ankamon.ui.disk.ApplyPanel;
      const state = this.__state;
      let after = 0;
      let res = null;
      for (let failures = 0; ;) {
        try {
          res = await ankamon.io.Api.get(`/jobs/${jobId}/events`, { after });
          failures = 0;
        } catch (e) {
          // Sunucuya kısa süre ulaşılamadı: iş cihazda sürüyor, izleme bırakılmaz.
          if (++failures > 40) {
            state.error = "İlerleme okunamıyor: " + (e.message || String(e));
            break;
          }
          await new Promise(r => setTimeout(r, 3000));
          continue;
        }
        res.events.forEach(ev => {
          after = Math.max(after, ev.id);
          S.reduce(state, ev);
        });
        const running = ["queued", "running"].includes(res.job.status);
        if (!running && !res.events.length) {
          break;   // bittikten sonra son olaylar da okundu
        }
        if (!this.isDisposed()) {
          this.__render();
        }
        await new Promise(r => setTimeout(r, S.POLL_MS));
      }
      const target = res && res.targets && res.targets[0];
      const ok = !!target && target.status === "ok";
      if (!ok) {
        state.ops.forEach(op => {
          op.state = op.state === "run" ? "fail" : op.state === "wait" ? "skip" : op.state;
        });
        state.error = state.error || state.lines.filter(Boolean).slice(-1)[0] || (res && res.job.summary) || "İşlem cihazda başlatılamadı.";
      }
      return { ok, applied: state.ops.filter(op => op.state === "ok").length, total: state.ops.length, error: ok ? "" : state.error };
    },

    /** İşlemler bitti; disk cihazdan yeniden okunuyor. */
    refreshing(result) {
      this.__phase = "read";
      this.__result = result;
      this.__render();
    },

    /** @param read {Boolean} disk yeniden okunabildi mi */
    finish(result, read) {
      this.__phase = "done";
      this.__result = result;
      this.__read = read;
      this.__to = Date.now();
      this.__timer.stop();
      this.__closeBtn.show();
      this.__render();
    },

    __result: null,
    __read: false,

    __renderTime() {
      this.__time.setValue(ankamon.ui.disk.ApplyPanel.duration((this.__to || Date.now()) - this.__from));
      if (this.__phase === "run") {
        this.__renderList();   // süren işlemin süresi
      }
    },

    __render() {
      const state = this.__state;
      if (!state || this.isDisposed()) {
        return;
      }
      const esc = qx.bom.String.escape;
      const C = ankamon.theme.SemanticColor;
      const n = state.ops.length;
      const done = state.ops.filter(op => op.state === "ok").length;
      const at = state.ops.findIndex(op => op.state === "run");
      const r = this.__result;
      if (this.__phase === "run") {
        this.__title.setValue(ankamon.ui.JobSpinner.label(at < 0 ? (done ? "İşlemler tamamlanıyor…" : "Cihaza bağlanılıyor…") : `İşlem ${at + 1}/${n} uygulanıyor`));
      } else if (this.__phase === "read") {
        this.__title.setValue(ankamon.ui.JobSpinner.label(`${r.ok ? "İşlemler bitti" : "İşlem durdu"}, disk yeniden okunuyor…`));
      } else {
        const tail = this.__read ? " Disk yeniden okundu; yukarıda güncel hâli görünüyor." : " Disk yeniden okunamadı: Aygıt ▸ Diskleri yeniden oku.";
        this.__title.setValue(r.ok ? `<span style="color:${C.status("ok")}">✓ ${n} işlem uygulandı.</span>${tail}`
          : `<span style="color:${C.status("bad")}">✕ ${r.applied}/${n} işlem uygulandı, sonra durdu.</span>${tail}`);
      }
      // Toplam: biten işlemler + süren işlemin yüzdesi; yüzde bilinmiyorsa çubuk o işlemin payı içinde süzülür.
      const part = at >= 0 && state.pct !== null ? state.pct / 100 * 0.9 : 0;
      this.__total.track(this.__phase === "run" ? (done + part) / n : this.__result && this.__result.ok ? 1 : done / n,
        this.__phase === "run" ? (done + (at < 0 ? 0 : 0.9)) / n : 0, this.__from);
      if (this.__phase === "run") {
        this.__stepBar.setVisibility(state.pct === null ? "excluded" : "visible");
        this.__stepBar.setValue(state.pct || 0);
        this.__stepLabel.setValue(esc((state.step || (at < 0 ? "" : "Hazırlanıyor")) + (state.pct === null ? "" : `: %${state.pct}`) + (state.note ? ` · ${state.note}` : "")));
      } else {
        this.__stepBar.exclude();
        this.__stepLabel.setValue(r.ok ? "" : `<span style="color:${C.status("bad")}">${esc(r.error)}</span>`);
        this.__stepRow.setVisibility(r.ok ? "excluded" : "visible");
      }
      this.__renderTime();
      this.__renderList();
      if (state.lines.length !== this.__shownLines) {
        this.__shownLines = state.lines.length;
        this.__log.setValue(state.lines.join("\n"));
        this.__scrollLog();
      }
    },

    __renderList() {
      const S = ankamon.ui.disk.ApplyPanel;
      const C = ankamon.theme.SemanticColor;
      const now = Date.now();
      this.__list.setHtml(this.__state.ops.map((op, i) => {
        const color = C.status(S.ROLE[op.state]);
        const mark = op.state === "run" ? ankamon.ui.JobSpinner.html() : S.MARK[op.state];
        const time = op.from ? S.duration((op.to || now) - op.from) : op.state === "skip" ? "uygulanmadı" : "";
        return `<div data-state="${op.state}" style="display:flex;gap:8px;padding:2px 6px;line-height:18px;color:${color}${op.state === "run" ? ";font-weight:600" : ""}">` +
          `<span style="flex:none;width:16px;text-align:center">${mark}</span><span style="flex:1;min-width:0">${i + 1}. ${qx.bom.String.escape(op.title)}</span>` +
          `<span style="flex:none">${time}</span></div>`;
      }).join(""));
    },

    __scrollLog() {
      qx.event.Timer.once(() => {
        const el = !this.isDisposed() && this.__log.getContentElement().getDomElement();
        if (el) {
          el.scrollTop = el.scrollHeight;
        }
      }, this, 30);
    }
  },

  destruct() {
    this.__timer.stop();
    this._disposeObjects("__timer");
  }
});
