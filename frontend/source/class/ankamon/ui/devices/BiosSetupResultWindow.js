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
 * BIOS işleminin sade sonuç penceresi (kullanıcı isteği 2027-01-02): ham komut çıktısı yerine hangi adımda olunduğu ve geçen süre, bitince
 * yalnız istenen bilgi (parola, açılış sırası, açık/kapalı…) görünür; kopyalanacak değerin yanında «Kopyala» durur. Asıl çıktı «Komut
 * çıktısı» düğmesindedir (ui.Jobs).
 *
 * Betik ya da eklenti yürütücüsü bilgiyi makine satırıyla verir (worker runner "data" türü; ham çıktıda görünmez):
 *   ##BIOSEKRAN {"steps": [["Anakart denetleniyor", "ipucu ya da boş"], …]}   adımların tamamı, baştan
 *   ##BIOSEKRAN {"step": 1}                                                  şu an yapılan adım (0'dan)
 *   ##BIOSEKRAN {"result": {"title", "tone": "ok|info|warn", "rows": [{"label", "value", "copy": true}], "list": ["Disk", …],
 *                "notes": ["…"]}}                                            gösterilecek sonuç; list numaralı yazılır
 *   ##BIOSEKRAN {"error": "…"}                                               neden yapılamadı
 * Satır gelmezse (eski eklenti) yalnız «sürüyor / tamamlandı» ve hata metni yazar.
 */
qx.Class.define("ankamon.ui.devices.BiosSetupResultWindow", {
  extend: qx.ui.window.Window,

  statics: {
    PREFIX: "##BIOSEKRAN ",
    POLL_MS: 700,
    /** Bu kadar saniyeden uzun süren adımda işin sürdüğü ayrıca yazar. */
    LONG_STEP: 25,

    /**
     * @param job {Integer|Promise<Integer>} görev kimliği ya da onu döndüren istek (pencere istek sürerken açılır)
     * @param title {String} işlemin adı
     */
    show(job, title) {
      const win = new ankamon.ui.devices.BiosSetupResultWindow(title);
      qx.core.Init.getApplication().getRoot().add(win);
      win.addListenerOnce("appear", () => win.center());
      win.open();
      win.follow(job);
      return win;
    },

    duration(seconds) {
      return seconds < 60 ? `${seconds} sn` : `${Math.floor(seconds / 60)} dk ${String(seconds % 60).padStart(2, "0")} sn`;
    }
  },

  construct(title) {
    super(title);
    this.__title = title;
    this.__devices = new Map();
    this.set({ layout: new qx.ui.layout.VBox(12), width: 540, contentPadding: 16, showMaximize: false, allowMaximize: false });
    this.__status = new qx.ui.basic.Label("").set({ rich: true, allowGrowX: true });
    this.add(this.__status);
    this.__list = new qx.ui.container.Composite(new qx.ui.layout.VBox(12));
    this.__scroll = new qx.ui.container.Scroll(this.__list).set({ minHeight: 60 });
    this.add(this.__scroll, { flex: 1 });

    const foot = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    this.__raw = new qx.ui.form.Button("Komut çıktısı").set({ enabled: false, toolTipText: "Komutun ayrıntılı, teknik çıktısını gösterir" });
    this.__raw.addListener("execute", () => ankamon.ui.Jobs.show(this.__job, `Komut çıktısı — ${title}`));
    this.__copyAll = new qx.ui.form.Button("Tümünü kopyala").set({ visibility: "excluded" });
    this.__copyAll.addListener("execute", () => this.__copy(this.__allText(), this.__copyAll));
    const close = new qx.ui.form.Button("Kapat");
    close.addListener("execute", () => this.close());
    foot.add(this.__raw);
    foot.add(new qx.ui.core.Spacer(), { flex: 1 });
    foot.add(this.__copyAll);
    foot.add(close);
    this.add(foot);

    this.__clock = new qx.event.Timer(1000);
    this.__clock.addListener("interval", () => this.__renderRunning());
    this.__clock.start();
    this.addListener("close", () => {
      this.__over = true;
      this.__clock.stop();
      qx.event.Timer.once(() => this.destroy(), null, 0);
    });
    ankamon.theme.SemanticColor.onThemeChange(this, () => this.__devices.forEach(d => this.__render(d)));
    this.__startedAt = Date.now();
    this.__status.setValue(`${ankamon.ui.JobSpinner.html()}&nbsp; İşlem başlatılıyor…`);
  },

  members: {
    __title: null,
    __job: null,
    __devices: null,      // cihaz no → {name, status, steps, at, stepSince, result, error, err, fail, box, text, parts}
    __after: 0,
    __over: false,
    __startedAt: 0,
    __status: null,
    __list: null,
    __scroll: null,
    __raw: null,
    __copyAll: null,
    __clock: null,
    __place: null,        // pencerenin en son ortalandığı yer

    async follow(job) {
      try {
        this.__job = await job;
      } catch (e) {
        this.__clock.stop();
        if (!this.isDisposed()) {
          this.__status.setValue(this.__mark("bad", "✕") + `<b>İşlem başlatılamadı.</b> ${qx.bom.String.escape(e.message || String(e))}`);
        }
        return;
      }
      if (!this.__over) {
        this.__raw.setEnabled(true);
        this.__tick();
      }
    },

    async __tick() {
      const again = ms => qx.event.Timer.once(() => this.__over || this.__tick(), this, ms);
      let res;
      try {
        res = await ankamon.io.Api.get(`/jobs/${this.__job}/events`, { after: this.__after });
      } catch (e) {
        if (!this.__over) {
          this.__status.setValue("Ankamon'dan yanıt alınamıyor, yeniden deneniyor… İşlem cihazda sürer.");
          again(3000);
        }
        return;
      }
      if (this.__over) {
        return;
      }
      const changed = new Set();
      res.targets.forEach(t => {
        let d = this.__devices.get(t.device_id);
        if (!d) {
          d = { name: t.device, status: "", steps: [], at: -1, stepSince: Date.now() };
          this.__devices.set(t.device_id, d);
        }
        if (d.status !== t.status) {
          if (d.status === "queued") {
            d.stepSince = Date.now();
          }
          d.status = t.status;
          changed.add(d);
        }
      });
      res.events.forEach(ev => {
        this.__after = Math.max(this.__after, ev.id);
        const d = this.__devices.get(ev.device_id);
        if (d && this.__read(d, ev)) {
          changed.add(d);
        }
      });
      changed.forEach(d => this.__render(d));
      const running = ["queued", "running"].includes(res.job.status);
      this.__summary(running);
      if (running || res.events.length) {
        again(ankamon.ui.devices.BiosSetupResultWindow.POLL_MS);
      } else {
        this.__clock.stop();
      }
    },

    /** Olayı cihazın durumuna işler. @return {Boolean} görünüm değişti */
    __read(d, ev) {
      const P = ankamon.ui.devices.BiosSetupResultWindow.PREFIX;
      if (ev.kind === "err") {
        d.err = ev.text;
        return !this.__running(d);
      }
      if (ev.kind === "fail") {
        d.fail = ev.text;
        return !this.__running(d);
      }
      if (ev.kind !== "data" || !ev.text.startsWith(P)) {
        return false;
      }
      let data;
      try {
        data = JSON.parse(ev.text.slice(P.length));
      } catch (e) {
        return false;
      }
      if (Array.isArray(data.steps)) {
        d.steps = data.steps.map(s => [].concat(s));
        d.at = 0;
        d.stepSince = Date.now();
      }
      if (Number.isInteger(data.step) && data.step !== d.at) {
        d.at = data.step;
        d.stepSince = Date.now();
      }
      if (data.result) {
        d.result = data.result;
      }
      if (data.error) {
        d.error = data.error;
      }
      return true;
    },

    __running(d) {
      return ["queued", "running"].includes(d.status);
    },

    __mark(role, sign) {
      return `<span style="color:${ankamon.theme.SemanticColor.status(role)};font-weight:700">${sign}</span>&nbsp; `;
    },

    /** Üst satır: tek cihazda cihazın adı, çok cihazda kaçının bittiği. */
    __summary(running) {
      const all = [...this.__devices.values()];
      const many = all.length > 1;
      if (many) {
        const done = all.filter(d => !this.__running(d));
        const bad = done.filter(d => d.status !== "ok").length;
        this.__status.setValue(running ? `${ankamon.ui.JobSpinner.html()}&nbsp; <b>${done.length} / ${all.length}</b> cihaz bitti. Pencereyi kapatsanız da işlem sürer.`
          : `<b>${all.length - bad} cihazda tamamlandı</b>` + (bad ? `, ${bad} cihazda yapılamadı.` : "."));
      } else {
        this.__status.setValue(`<span style="color:${ankamon.theme.SemanticColor.resolve("muted")}">Cihaz: ${qx.bom.String.escape(all.length ? all[0].name : "")}</span>`);
      }
      const copyable = all.filter(d => d.result && (d.result.rows || []).some(r => r.copy));
      this.__copyAll.setVisibility(copyable.length > 1 ? "visible" : "excluded");
    },

    __renderRunning() {
      this.__devices.forEach(d => this.__running(d) && d.text && d.text.setValue(this.__progressHtml(d)));
    },

    /** Süren cihazın adımları: bitenler ✓, yapılan halka ve süreyle, sıradakiler soluk. */
    __progressHtml(d) {
      const C = ankamon.theme.SemanticColor;
      const W = ankamon.ui.devices.BiosSetupResultWindow;
      const esc = qx.bom.String.escape;
      const muted = C.resolve("muted");
      const sec = Math.max(0, Math.round((Date.now() - d.stepSince) / 1000));
      const queued = d.status === "queued";
      const steps = [[queued ? "Sırada bekliyor" : "Cihaza bağlanılıyor"]].concat(d.steps.length ? d.steps : d.at < 0 ? [] : [["İşlem yapılıyor"]]);
      const at = d.at + 1;
      const line = (s, i) => {
        if (i < at) {
          return `<div style="padding:3px 0">${this.__mark("ok", "✓")}${i ? esc(s[0]) : "Cihaza bağlanıldı"}</div>`;
        }
        if (i > at) {
          return `<div style="padding:3px 0;color:${muted}"><span style="opacity:.6">○</span>&nbsp; ${esc(s[0])}</div>`;
        }
        const note = s[1] || (sec >= W.LONG_STEP && !queued ? "İşlem sürüyor; bu adım biraz zaman alabilir." : "");
        return `<div style="padding:3px 0">${ankamon.ui.JobSpinner.html(C.status("info"))}&nbsp; <b>${esc(s[0])}</b>` +
          (sec >= 2 ? ` <span style="color:${muted}">${W.duration(sec)}</span>` : "") +
          (note ? `<div style="padding:2px 0 2px 22px;color:${muted}">${esc(note)}</div>` : "") + "</div>";
      };
      if (this.__devices.size > 1) {       // çok cihazda yalnız şu anki adım
        return line(steps[Math.min(at, steps.length - 1)], at);
      }
      return steps.map(line).join("");
    },

    /** Yapılamadı: nedeni, teknik önekler atılarak. */
    __errorText(d) {
      if (d.error) {
        return d.error;
      }
      if (d.status === "unreachable") {
        return "Cihaza bağlanılamadı. Açık ve ağa bağlı olduğundan emin olup yeniden deneyin.";
      }
      const fail = /^Bitti/.test(d.fail || "") ? null : d.fail;       // «Bitti — çıkış kodu 1» kullanıcıya bir şey söylemez
      return String(d.err || fail || "Nedeni belirlenemedi; ayrıntısı «Komut çıktısı»nda.").replace(/^(HATA|DESTEKLENMİYOR)[^:]*:\s*/, "");
    },

    /** Cihazın bölümünü yeniden kurar. */
    __render(d) {
      if (!d.box) {
        d.box = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
        this.__list.add(d.box);
      }
      d.box.removeAll().forEach(w => w.destroy());
      d.text = null;
      const esc = qx.bom.String.escape;
      const html = value => {
        const label = new qx.ui.basic.Label(value).set({ rich: true, wrap: true, allowGrowX: true, selectable: true });
        d.box.add(label);
        return label;
      };
      const many = this.__devices.size > 1;
      if (this.__running(d)) {
        if (many) {
          html(`<b>${esc(d.name)}</b>`);
        }
        d.text = html(this.__progressHtml(d));
      } else if (d.status === "ok") {
        const r = d.result || { title: "İşlem tamamlandı" };
        const mark = r.tone === "warn" ? this.__mark("warn", "⚠") : r.tone === "info" ? this.__mark("info", "ℹ") : this.__mark("ok", "✓");
        if (many) {
          html(`<b>${esc(d.name)}</b>`);
        }
        html(`<div style="font-size:${many ? 13 : 15}px">${mark}<b>${esc(r.title || "İşlem tamamlandı")}</b></div>`);
        if ((r.rows || []).length) {
          d.box.add(this.__rows(r.rows));
        }
        if ((r.list || []).length) {
          html(`<ol style="margin:0;padding-left:30px;line-height:1.7">${r.list.map(x => `<li>${esc(x)}</li>`).join("")}</ol>`);
        }
        (r.notes || []).forEach(n => html(`<span style="color:${ankamon.theme.SemanticColor.resolve("muted")}">${esc(n)}</span>`));
      } else {
        if (many) {
          html(`<b>${esc(d.name)}</b>`);
        }
        const step = d.steps[d.at];
        html(`<div style="font-size:${many ? 13 : 15}px">${this.__mark("bad", "✕")}<b>Yapılamadı</b></div>`);
        html(esc(this.__errorText(d)));
        if (step && !d.error) {
          html(`<span style="color:${ankamon.theme.SemanticColor.resolve("muted")}">«${esc(step[0])}» adımında durdu.</span>`);
        }
      }
      qx.event.Timer.once(() => this.__fit(), this, 0);
    },

    /** Ad / değer satırları; kopyalanabilir değerin yanında düğmesi. */
    __rows(rows) {
      const grid = new qx.ui.layout.Grid(12, 6);
      grid.setColumnFlex(1, 1);
      [0, 1, 2].forEach(c => grid.setColumnAlign(c, "left", "middle"));
      const box = new qx.ui.container.Composite(grid).set({ padding: [4, 0, 4, 22] });
      rows.forEach((r, row) => {
        box.add(new qx.ui.basic.Label(r.label).set({ textColor: "app-muted" }), { row, column: 0 });
        const value = String(r.value ?? "");
        box.add(new qx.ui.basic.Label(r.copy ? `<span style="font-family:monospace;font-size:16px;letter-spacing:.06em"><b>${qx.bom.String.escape(value)}</b></span>`
          : `<span${value.length <= 32 ? ' style="white-space:nowrap"' : ""}>${qx.bom.String.escape(value)}</span>`).set({ rich: true, wrap: true, selectable: true, allowGrowX: true }), { row, column: 1 });
        if (r.copy) {
          const copy = new qx.ui.form.Button("Kopyala").set({ allowGrowY: false, toolTipText: `${r.label}: panoya kopyala` });
          copy.addListener("execute", () => this.__copy(value, copy));
          box.add(copy, { row, column: 2 });
        }
      });
      return box;
    },

    async __copy(text, button) {
      const ok = await ankamon.util.Clipboard.copy(text);
      if (button.isDisposed()) {
        return;
      }
      const label = button.getUserData("ankamon.label") || button.getLabel();
      button.setUserData("ankamon.label", label);
      button.setLabel(ok === false ? "Kopyalanamadı" : "Kopyalandı ✓");
      qx.event.Timer.once(() => button.isDisposed() || button.setLabel(label), this, 1500);
    },

    __allText() {
      return [...this.__devices.values()].filter(d => d.result && (d.result.rows || []).some(r => r.copy))
        .map(d => `${d.name}\t${d.result.rows.filter(r => r.copy).map(r => `${r.label}: ${r.value}`).join("\t")}`).join("\n");
    },

    /** Pencere içeriğe göre boylanır; çok cihazda ekranın %80'ine dek uzar, sonrası kayar. */
    __fit() {
      if (this.isDisposed() || !this.__scroll.getBounds() || !this.getBounds()) {
        return;
      }
      qx.ui.core.queue.Manager.flush();
      const last = this.__list.getChildren().slice(-1)[0];
      const need = last && last.getBounds() ? last.getBounds().top + last.getBounds().height : 0;
      const chrome = this.getBounds().height - this.__scroll.getBounds().height;
      const height = Math.min(Math.round(qx.bom.Viewport.getHeight() * 0.8), chrome + Math.max(60, need + 4));
      if (Math.abs(height - this.getBounds().height) <= 2) {
        return;
      }
      // Boy değişince pencere ortalı kalır; kullanıcı yerini değiştirdiyse dokunulmaz.
      const { left, top } = this.getBounds();
      const still = !this.__place || (this.__place.left === left && this.__place.top === top);
      this.setHeight(height);
      if (still) {
        qx.ui.core.queue.Manager.flush();
        this.center();
        qx.ui.core.queue.Manager.flush();
        this.__place = this.getBounds();
      }
    }
  },

  destruct() {
    this._disposeObjects("__clock");
  }
});
