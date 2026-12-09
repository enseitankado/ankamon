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
 * Sistem ▸ Kapat'ın ilerleme penceresi (kullanıcı isteği 2026-12-09): kapatmayı başlatan yöneticide açılır, adımları ve
 * ilerlemeyi gösterir. Durum nginx'in oturumsuz verdiği /shutdown-status'tan saniyede bir okunur (bkz. worker/ankamon/shutdown)
 * — PHP ve veritabanı durduktan sonra da işler. Bilgisayar kapanırken sunucu yanıt vermeyi kesince POWER_GRACE_MS bekleyip
 * «fişini çekebilirsiniz» der. Pencere kapatılırsa (Gizle/ESC) kapatma sürer; Kapat sekmesinden yeniden açılır.
 */
qx.Class.define("ankamon.ui.system.ShutdownProgress", {
  type: "static",

  statics: {
    /** Kapatmanın sürdüğü evreler (backend Core\Shutdown::ACTIVE_PHASES ile aynı). */
    ACTIVE: ["countdown", "running", "stopping", "poweroff", "done"],
    /** Sunucu yanıt vermeyi kestikten sonra işletim sisteminin kapanması için beklenen süre. */
    POWER_GRACE_MS: 30000,
    /** Bilgisayar kapanıyor dendiği hâlde sunucu bu kadar süre yanıt vermeyi sürdürürse yine de sonuç gösterilir. */
    POWER_STUCK_MS: 180000,

    __win: null,
    __timer: null,
    __busy: false,
    __last: null,
    __skew: 0,
    __goneSince: null,
    __poweroffSince: null,
    __dismissed: null,
    __ui: null,

    /**
     * Durumu oturumsuz okur. @return {Promise<Map>} {ok, data, date}: ok=false sunucuya ulaşılamadı; data=null kapatma yok.
     */
    async fetchStatus() {
      try {
        const r = await fetch("/shutdown-status", { cache: "no-store", credentials: "same-origin" });
        const date = r.headers.get("Date");
        if (r.status === 404) {
          return { ok: true, data: null, date };
        }
        if (!r.ok) {
          return { ok: false };
        }
        return { ok: true, data: await r.json(), date };
      } catch (e) {
        return { ok: false };
      }
    },

    /** Alt çubuk (bkz. ShutdownNotice.take): bu oturumun başlattığı kapatma — kullanıcı gizlemediyse pencereyi açar. */
    autoOpen(id) {
      if (this.__dismissed === id || this.__win) {
        return;
      }
      this.open(null);
    },

    /** @param status {Map?} başlatma yanıtındaki durum (pencere boş açılmasın) */
    open(status) {
      if (!this.__win) {
        this.__build();
      }
      if (status) {
        this.__last = status;
      }
      this.__render();
      this.__win.open();
      this.__tick();
    },

    __build() {
      const D = ankamon.ui.Dialog;
      const win = D.window("Ankamon kapatılıyor", 580);
      win.set({ modal: true, showMinimize: false });
      const ui = {};
      ui.title = new qx.ui.basic.Label("").set({ rich: true, wrap: true, allowGrowX: true });
      ui.bar = new qx.ui.indicator.ProgressBar(0, 100).set({ height: 14 });
      ui.steps = new qx.ui.basic.Label("").set({ rich: true, wrap: true, allowGrowX: true, selectable: true });
      ui.warnings = new qx.ui.basic.Label("").set({
        rich: true, wrap: true, allowGrowX: true, visibility: "excluded", padding: [8, 10],
        backgroundColor: "#fff4e5", textColor: "#7a4100",
        decorator: new qx.ui.decoration.Decorator().set({ radius: 6, width: 1, color: "#f0b35b" })
      });
      ui.final = new qx.ui.basic.Label("").set({
        rich: true, wrap: true, allowGrowX: true, visibility: "excluded", padding: [12, 14],
        backgroundColor: "#e6f4ea", textColor: "#0d4d22",
        decorator: new qx.ui.decoration.Decorator().set({ radius: 6, width: 1, color: "#81c995" })
      });
      [ui.title, ui.bar, ui.steps, ui.warnings, ui.final].forEach(w => win.add(w));
      ui.cancel = new qx.ui.form.Button("Kapatmadan vazgeç").set({
        toolTipText: "Servisler durmaya başlayana dek kapatmayı durdurur: durdurulan işler yeniden başlar, giriş yeniden açılır."
      });
      ui.cancel.addListener("execute", () => this.__cancel());
      ui.skip = new qx.ui.form.Button("Beklemeden sürdür").set({
        visibility: "excluded",
        toolTipText: "Süren görevlerin bitmesini beklemeden sonraki adıma geçer; bitmeyen görevler servisler dururken yarıda kalır."
      });
      ui.skip.addListener("execute", () => this.__skipWait());
      ui.close = new qx.ui.form.Button("Gizle").set({
        toolTipText: "Pencereyi kapatır; kapatma sürer. Sistem ▸ Kapat'tan yeniden açılabilir."
      });
      ui.close.addListener("execute", () => win.close());
      D.buttons(win, [ui.skip, ui.cancel, ui.close]);
      win.addListener("close", () => {
        if (this.__last) {
          this.__dismissed = this.__last.id;
        }
        if (this.__timer) {
          this.__timer.stop();
          this.__timer.dispose();
          this.__timer = null;
        }
        this.__win = null;
        this.__ui = null;
      });
      this.__win = win;
      this.__ui = ui;
      this.__timer = new qx.event.Timer(1000);
      this.__timer.addListener("interval", () => this.__tick());
      this.__timer.start();
    },

    async __tick() {
      if (this.__busy) {
        return;
      }
      this.__busy = true;
      try {
        const r = await this.fetchStatus();
        if (r.ok && r.date) {
          this.__skew = Date.parse(r.date) / 1000 - Date.now() / 1000;
        }
        const prev = this.__last;
        if (r.ok && r.data) {
          this.__last = r.data;
          this.__goneSince = null;
        } else if (prev && ["stopping", "poweroff"].includes(prev.phase)) {
          // Sunucu yanıt vermiyor (ya da durum dosyası artık yok): bilgisayar kapanıyor.
          if (this.__goneSince === null) {
            this.__goneSince = Date.now();
          }
        }
        if (this.__last && this.__last.phase === "poweroff" && this.__poweroffSince === null) {
          this.__poweroffSince = Date.now();
        }
        this.__render();
      } finally {
        this.__busy = false;
      }
    },

    async __cancel() {
      this.__ui.cancel.setEnabled(false);
      try {
        await ankamon.io.Api.post("/system/shutdown/cancel");
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
      this.__tick();
    },

    async __skipWait() {
      this.__ui.skip.setEnabled(false);
      try {
        await ankamon.io.Api.post("/system/shutdown/skip-wait");
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
      this.__tick();
    },

    /** Sunucu saatiyle şimdi (sn; nginx'in Date başlığından — tarayıcı saati yanlış olabilir). */
    __now() {
      return Date.now() / 1000 + this.__skew;
    },

    __mmss(sec) {
      const s = Math.max(0, Math.ceil(sec));
      return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    },

    /** Adım satırları (simge + ad + ayrıntı). */
    stepsHtml(steps) {
      const esc = qx.bom.String.escape;
      const icon = {
        done: '<span style="color:#1e8e3e;font-weight:bold">✓</span>',
        warn: '<span style="color:#e37400;font-weight:bold">⚠</span>',
        failed: '<span style="color:#c5221f;font-weight:bold">✗</span>',
        skipped: '<span style="opacity:.5">–</span>',
        pending: '<span style="opacity:.45">○</span>'
      };
      return (steps || []).map(s => {
        const mark = s.state === "running" ? ankamon.ui.JobSpinner.html("#1a73e8") : (icon[s.state] || icon.pending);
        const label = s.state === "running" ? `<b>${esc(s.label)}</b>` : esc(s.label);
        const detail = s.detail ? ` <span style="opacity:.7">— ${esc(s.detail)}</span>` : "";
        return `<div style="padding:2px 0;${s.state === "pending" || s.state === "skipped" ? "opacity:.65" : ""}">` +
          `<span style="display:inline-block;width:1.4em">${mark}</span>${label}${detail}</div>`;
      }).join("");
    },

    __percent(d) {
      if (["poweroff", "done"].includes(d.phase)) {
        return 100;
      }
      const steps = d.steps || [];
      if (!steps.length) {
        return 0;
      }
      let done = 0;
      steps.forEach(s => {
        if (["done", "skipped", "warn", "failed"].includes(s.state)) {
          done += 1;
        } else if (s.state === "running") {
          if (s.key === "notify" && d.countdown_ends_at && d.started_at) {
            const span = Math.max(1, d.countdown_ends_at - d.started_at);
            done += Math.min(1, Math.max(0, (this.__now() - d.started_at) / span));
          } else {
            done += 0.5;
          }
        }
      });
      return Math.round(100 * done / steps.length);
    },

    __render() {
      const ui = this.__ui;
      const d = this.__last;
      if (!ui) {
        return;
      }
      const esc = qx.bom.String.escape;
      if (!d) {
        ui.title.setValue("Kapatma durumu okunuyor…");
        return;
      }
      const big = t => `<span style="font-size:15px;font-weight:bold">${t}</span>`;
      let title = esc(d.message || "");
      if (d.phase === "countdown" && d.countdown_ends_at) {
        title = big(`Kullanıcılara geri sayım: ${this.__mmss(d.countdown_ends_at - this.__now())}`) +
          "<br>Süre dolunca açık oturumlar kapanır ve hazırlıklar başlar.";
      } else if (d.phase === "poweroff") {
        title = big(this.__goneSince === null ? "Ankamon kapandı; bilgisayar kapanıyor…" : "Bilgisayar kapanıyor…");
      } else if (d.phase === "done") {
        title = big("Ankamon güvenle durduruldu.");
      } else if (d.phase === "failed") {
        title = big("Kapatma durduruldu") + "<br>" + esc(d.message || "");
      } else if (d.phase === "cancelled") {
        title = big("Kapatmadan vazgeçildi") + "<br>" + esc(d.message || "");
      } else {
        title = big(esc(d.message || "Ankamon kapatılıyor…"));
      }
      ui.title.setValue(title);
      ui.bar.setValue(this.__percent(d));
      ui.steps.setValue(this.stepsHtml(d.steps));
      const warnings = d.warnings || [];
      ui.warnings.setValue(warnings.map(w => "⚠ " + esc(w)).join("<br>"));
      ui.warnings.setVisibility(warnings.length ? "visible" : "excluded");

      let final = "";
      if (d.phase === "poweroff") {
        const gone = this.__goneSince !== null && Date.now() - this.__goneSince >= this.POWER_GRACE_MS;
        const stuck = this.__poweroffSince !== null && Date.now() - this.__poweroffSince >= this.POWER_STUCK_MS;
        if (gone || stuck) {
          final = '<span style="font-size:16px"><b>Bilgisayar kapandı.</b> Ankamon bilgisayarının fişini çekebilirsiniz.</span>' +
            '<br><span style="opacity:.8">Güç ışığının söndüğünü denetleyin. Bilgisayarı yeniden açtığınızda Ankamon kendiliğinden ' +
            "başlar; kapalı kaldığı süre telafi edilir (zamanlanmış görevler, günlük yedek).</span>";
        } else if (this.__goneSince !== null) {
          const left = Math.ceil((this.POWER_GRACE_MS - (Date.now() - this.__goneSince)) / 1000);
          final = `Ankamon yanıt vermiyor; işletim sisteminin kapanması bekleniyor (${left} sn)…`;
        }
      } else if (d.phase === "done") {
        final = '<span style="font-size:16px"><b>Ankamon\'un verileri güvenle kapatıldı.</b></span><br>Bilgisayar açık kaldı: ' +
          "işletim sisteminden kapatın (ör. <code>sudo poweroff</code>), ardından Ankamon bilgisayarının fişini çekebilirsiniz. " +
          "Vazgeçerseniz bilgisayarı yeniden başlatın; Ankamon kendiliğinden açılır.";
      }
      ui.final.setValue(final);
      ui.final.setVisibility(final ? "visible" : "excluded");

      const finished = ["poweroff", "done", "failed", "cancelled"].includes(d.phase);
      ui.cancel.setVisibility(finished || !d.cancellable ? "excluded" : "visible");
      ui.cancel.setEnabled(!!d.cancellable);
      // Görev beklemesi sürüyor (süren görevler ya da kilit açma işleri): yönetici beklemeyi bırakabilir.
      const waiting = d.phase === "running" && (d.steps || []).some(s => ["jobs", "unlock"].includes(s.key) && s.state === "running");
      ui.skip.setVisibility(waiting ? "visible" : "excluded");
      if (!waiting) {
        ui.skip.setEnabled(true);
      }
      ui.close.setLabel(finished ? "Kapat" : "Gizle");
      this.__win.setCaption(d.phase === "cancelled" ? "Kapatmadan vazgeçildi"
        : d.phase === "failed" ? "Kapatma durduruldu" : "Ankamon kapatılıyor");
    }
  }
});
