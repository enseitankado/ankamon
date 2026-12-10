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
 * Sistem → Kapat (kullanıcı isteği 2026-12-09): Ankamon'u donanım bakımı gibi işler için kontrollü kapatma. Açık oturumlar,
 * kapatmadan önceki hazırlıklar (hepsi varsayılan işaretli: geri sayımlı uyarı, görev bekleme, cihaz kilitlerini açma,
 * yedekler, bilgisayarı da kapatma), neden, onay; başlayınca ilerleme penceresi (ui.system.ShutdownProgress). Öteki açık
 * oturumlar geri sayımlı uyarıyı alt çubuktan alır (ui.system.ShutdownNotice). Backend: ShutdownApi, Core\Shutdown;
 * yürütücü worker/ankamon/shutdown.
 */
qx.Class.define("ankamon.ui.system.Shutdown", {
  extend: ankamon.ui.system.Tab,

  construct(page) {
    super(page, "Kapat");
    const body = new qx.ui.container.Composite(new qx.ui.layout.VBox(10)).set({ maxWidth: 820, allowGrowX: true });
    const scroll = new qx.ui.container.Scroll(body);
    this.add(scroll, { flex: 1 });

    const label = (opts) => new qx.ui.basic.Label("").set(Object.assign({ rich: true, wrap: true, allowGrowX: true }, opts || {}));
    const heading = text => label({ value: `<b>${text}</b>`, paddingTop: 6 });

    body.add(label({
      value: "Ankamon'u bilgisayarın bakımı (fişin çekilmesi, donanım değişikliği, taşıma) için güvenle kapatır. Kapatma " +
        "başlayınca açık oturumlara geri sayımlı uyarı gider; süre dolunca oturumlar kapanır, aşağıdaki hazırlıklar yapılır, " +
        "servisler sırayla durur ve veritabanı temiz kapanır. Sonunda bilgisayarın fişini çekebilirsiniz."
    }));

    this.__running = label({
      visibility: "excluded", padding: [8, 10], backgroundColor: "#e8f0fe",
      decorator: new qx.ui.decoration.Decorator().set({ radius: 6, width: 1, color: "#8ab4f8" })
    });
    this.__showProgress = new qx.ui.form.Button("İlerlemeyi göster").set({ visibility: "excluded", allowGrowX: false });
    this.__showProgress.addListener("execute", () => ankamon.ui.system.ShutdownProgress.open(null));
    body.add(this.__running);
    body.add(this.__showProgress);

    body.add(heading("Açık oturumlar"));
    this.__sessions = label();
    body.add(this.__sessions);

    body.add(heading("Kapatmadan önce"));
    const grid = new qx.ui.container.Composite(new qx.ui.layout.Grid(10, 6).setColumnFlex(1, 1));
    body.add(grid);
    this.__checks = {};
    this.__notes = {};
    const OPTS = [
      ["notify", "Açık oturumlara geri sayımlı uyarı gönder"],
      ["wait_jobs", "Süren görevlerin bitmesini bekle (en çok 5 dk)"],
      ["unlock", "Ankamon'un koyduğu ekran ve giriş kilitlerini aç"],
      ["backup_config", "Yapılandırma yedeği al"],
      ["backup_full", "Tam veritabanı yedeği al (loglar ve sensör verisi dahil)"],
      ["backup_files", "Dosya yedeği al (/data altındaki dosyalar)"],
      ["poweroff", "Bilgisayarı da kapat"]
    ];
    OPTS.forEach(([key, text], row) => {
      const cb = new qx.ui.form.CheckBox(text).set({ value: true });
      const note = label({ textColor: "app-muted" });
      grid.add(cb, { row, column: 0 });
      if (key !== "notify") { // uyarının notu geri sayım seçicisinin yanında (aşağıda)
        grid.add(note, { row, column: 1 });
      }
      this.__checks[key] = cb;
      this.__notes[key] = note;
    });
    // Geri sayım süresi uyarı satırında (Core\Shutdown::COUNTDOWNS).
    this.__countdown = new qx.ui.form.SelectBox().set({ width: 110, toolTipText: "Kapatma başlamadan önce kullanıcılara tanınan süre" });
    [[30, "30 sn"], [60, "1 dk"], [120, "2 dk"], [300, "5 dk"], [600, "10 dk"]].forEach(([sec, text]) =>
      this.__countdown.add(new qx.ui.form.ListItem(text, null, sec)));
    this.__countdown.setModelSelection([120]);
    const notifyRow = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    notifyRow.add(this.__countdown);
    notifyRow.add(this.__notes.notify, { flex: 1 });
    grid.add(notifyRow, { row: 0, column: 1 });
    this.__checks.notify.bind("value", this.__countdown, "enabled");

    body.add(heading("Kapatma nedeni"));
    this.__reason = new qx.ui.form.TextField().set({
      placeholder: "İsteğe bağlı — ör. Donanım bakımı. Açık oturumlardaki uyarıda görünür.", maxLength: 200, maxWidth: 560
    });
    body.add(this.__reason);

    body.add(heading("Ankamon kapalıyken"));
    body.add(label({
      value: "<ul style='margin:0;padding-left:18px'>" +
        "<li>Yönetilen cihazlar çalışmayı sürdürür; Ankamon'dan yönetilemez, ekranları izlenemez.</li>" +
        "<li>Cihazların logları (TCP ile gönderenler) cihazlarda birikir, Ankamon açılınca gelir. Sensör ölçümleri alınmaz; " +
        "grafiklerde kapalı kalınan süre boş görünür.</li>" +
        "<li>Kaçırılan zamanlanmış görevler ve günlük yedek açılışta bir kez telafi edilir.</li>" +
        "<li>Bilgisayar yeniden açılınca Ankamon kendiliğinden başlar; kullanıcılar yeniden giriş yapar.</li></ul>"
    }));

    this.__last = label({ textColor: "app-muted", paddingTop: 4 });
    body.add(this.__last);

    const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(10).set({ alignY: "middle" })).set({ paddingTop: 6 });
    this.__start = new qx.ui.form.Button("Ankamon'u kapat…").set({ allowGrowX: false, textColor: "#c5221f" });
    this.__start.addListener("execute", () => this.__confirm());
    this.__startNote = label({ textColor: "app-muted" });
    row.add(this.__start);
    row.add(this.__startNote, { flex: 1 });
    body.add(row);

    // Kapatma sürerken üstteki durum kutusu tazelenir (sınamada servisler dururken hâlâ geri sayım iletisini gösteriyordu).
    // Oturumsuz /shutdown-status okunur: PHP durduktan sonra da çalışır.
    this.__poll = new qx.event.Timer(2000);
    this.__poll.addListener("interval", () => this.__pollStatus());
    this.__poll.start();
  },

  destruct() {
    if (this.__poll) {
      this.__poll.stop();
      this.__poll.dispose();
      this.__poll = null;
    }
  },

  members: {
    __data: null,
    __running: null,
    __showProgress: null,
    __sessions: null,
    __checks: null,
    __notes: null,
    __countdown: null,
    __reason: null,
    __last: null,
    __start: null,
    __startNote: null,
    __poll: null,
    __polling: false,
    __active: false,

    async __pollStatus() {
      if (!this.__active || this.__polling || !this._isShown()) {
        return;
      }
      this.__polling = true;
      try {
        const r = await ankamon.ui.system.ShutdownProgress.fetchStatus();
        const st = r.ok ? r.data : null;
        if (!r.ok) {
          this.__running.setValue("<b>Kapatma sürüyor:</b> Ankamon yanıt vermiyor (servisler durdu ya da bilgisayar kapanıyor).");
        } else if (st && ["cancelled", "failed"].includes(st.phase)) {
          this.load(); // vazgeçildi/durdu: API açık, sekme olağan hâline döner
        } else if (st) {
          this.__running.setValue(this.__runningHtml(st));
        }
      } finally {
        this.__polling = false;
      }
    },

    __runningHtml(st) {
      const esc = qx.bom.String.escape;
      const by = this.__data && this.__data.status && this.__data.status.by;
      const head = ["done", "poweroff"].includes(st.phase) ? "Kapatma bitti:" : "Kapatma sürüyor:";
      return `<b>${head}</b> ${esc(st.message || "")}` + (by && by.name ? ` (${esc(by.name)})` : "");
    },

    async _load() {
      const d = await ankamon.io.Api.get("/system/shutdown");
      this.__data = d;
      this.__render(d);
    },

    __render(d) {
      const esc = qx.bom.String.escape;
      const F = ankamon.util.Format;

      const others = (d.sessions || []).reduce((n, s) => n + Number(s.sessions) - (s.mine ? 1 : 0), 0);
      this.__sessions.setValue(this.__sessionsHtml(d.sessions || []));

      const n = this.__notes;
      n.notify.setValue(others ? `${others} açık oturum uyarılır; süre dolunca kapatılır`
        : "Şu an sizden başka açık oturum yok — geri sayım beklenmez");
      const jobs = d.jobs || [];
      n.wait_jobs.setValue(jobs.length
        ? `Şu an ${jobs.length} görev: ${esc(jobs.slice(0, 3).map(j => j.title).join(", "))}${jobs.length > 3 ? " …" : ""}`
        : "Şu an süren görev yok");
      const locks = d.locks || { screen: 0, input: 0 };
      const lockCount = locks.screen + locks.input;
      this.__setAvailable("unlock", lockCount > 0);
      n.unlock.setValue(lockCount
        ? `${locks.screen} cihazda ekran kilidi, ${locks.input} cihazda giriş aygıtı kilidi — açılmazsa Ankamon kapalıyken kilitli kalır`
        : "Ankamon'un kilitlediği cihaz yok");
      const B = (d.backups && d.backups.kinds) || {};
      const lastBackup = kind => {
        const b = B[kind] || {};
        if (!b.at) {
          return "Henüz alınmadı";
        }
        return `Son: ${F.dateTime(b.at)}${b.ok ? "" : " (başarısız)"}${b.bytes ? " · " + F.bytes(b.bytes) : ""}`;
      };
      n.backup_config.setValue(lastBackup("config"));
      n.backup_full.setValue(lastBackup("full") + " — büyük veritabanında birkaç dakika sürebilir");
      n.backup_files.setValue(lastBackup("files"));
      const power = !!(d.power && d.power.available);
      this.__setAvailable("poweroff", power);
      n.poweroff.setValue(power ? "Ankamon kapandıktan sonra bilgisayar da kapanır"
        : "Ana makinedeki yardımcı güç kapatmayı desteklemiyor (sunucuda <code>sudo ./install.sh --update</code>). " +
          "Ankamon durdurulur, bilgisayarı siz kapatırsınız.");

      const last = d.last;
      const result = { "system.shutdown.complete": "tamamlandı", "system.shutdown.cancelled": "vazgeçildi",
        "system.shutdown.failed": "durduruldu" };
      this.__last.setValue(last ? `Son kontrollü kapatma: ${F.dateTime(last.ts)} — ${esc(last.username || "")}` +
        (last.reason ? ` — «${esc(last.reason)}»` : "") + (last.result ? ` (${result[last.result] || last.result})` : "") : "");

      const st = d.status;
      const active = st && ankamon.ui.system.ShutdownProgress.ACTIVE.includes(st.phase);
      this.__active = !!active;
      this.__running.setValue(active ? this.__runningHtml(st) : "");
      this.__running.setVisibility(active ? "visible" : "excluded");
      this.__showProgress.setVisibility(active ? "visible" : "excluded");
      // Kapatmayı başlatmak Kapat'ın «Yönetir»i (system.shutdown.manage — kullanıcı isteği 2026-12-10).
      const canStart = this._page._can("system.shutdown.manage");
      this.__start.setEnabled(canStart && !active && !!d.ready);
      this.__start.setToolTipText(canStart ? null : "Kapat: yalnız Görür yetkiniz var.");
      this.__startNote.setValue(!d.ready ? "Kapatma yürütücüsü (shutdown-ops servisi) çalışmıyor — Sistem ▸ Altyapı ▸ Servisler"
        : active ? "Bir kapatma zaten sürüyor" : "");
    },

    /** Uygulanamayan seçenek (kilitli cihaz yok, güç yardımcısı yok) işaretsiz ve pasif; yeniden uygulanınca varsayılanı (işaretli) döner. */
    __setAvailable(key, available) {
      const cb = this.__checks[key];
      const was = cb.isEnabled();
      cb.setEnabled(available);
      if (!available) {
        cb.setValue(false);
      } else if (!was) {
        cb.setValue(true);
      }
    },

    __sessionsHtml(sessions) {
      const esc = qx.bom.String.escape;
      if (!sessions.length) {
        return "Açık oturum yok.";
      }
      return sessions.map(s => {
        const name = s.full_name ? `${esc(s.full_name)} (${esc(s.username)})` : esc(s.username);
        const where = s.computer ? `${esc(s.computer)} · ${esc(s.ip || "")}` : esc(s.ip || "");
        const count = Number(s.sessions) > 1 ? ` · ${s.sessions} oturum` : "";
        const state = s.active ? '<span style="color:#1e8e3e">Aktif</span>' : '<span style="opacity:.7">Arka planda</span>';
        const mine = s.mine ? ' <span style="color:#1a73e8">(bu oturum — kapatma bitene dek açık kalır)</span>' : "";
        return `<div style="padding:1px 0">● ${name} — ${where}${count} — ${state}${mine}</div>`;
      }).join("");
    },

    __options() {
      const out = {};
      Object.entries(this.__checks).forEach(([key, cb]) => {
        out[key] = cb.isEnabled() && cb.getValue();
      });
      return out;
    },

    /** Onay: olacakları sırayla söyler (güncel oturum/görev bilgisiyle), sonra kapatmayı başlatır. */
    async __confirm() {
      let d;
      try {
        d = await ankamon.io.Api.get("/system/shutdown");
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      this.__data = d;
      this.__render(d);
      if (!d.ready || (d.status && ankamon.ui.system.ShutdownProgress.ACTIVE.includes(d.status.phase))) {
        return;
      }
      const esc = qx.bom.String.escape;
      const o = this.__options();
      const countdown = this.__countdown.getModelSelection().getItem(0);
      const cdText = this.__countdown.getSelection()[0].getLabel();
      const others = (d.sessions || []).filter(s => !s.mine || Number(s.sessions) > 1);
      const names = others.map(s => esc(s.full_name || s.username));
      const otherCount = (d.sessions || []).reduce((n, s) => n + Number(s.sessions) - (s.mine ? 1 : 0), 0);
      const items = [];
      if (!otherCount) {
        items.push("Sizden başka açık oturum yok; geri sayım beklenmez.");
      } else if (o.notify) {
        items.push(`${otherCount} açık oturuma (${names.join(", ")}) <b>${cdText}</b> geri sayımlı uyarı gider; süre dolunca ` +
          "oturumları kapatılır.");
      } else {
        items.push(`${otherCount} açık oturum (${names.join(", ")}) <b>uyarılmadan hemen</b> kapatılır.`);
      }
      items.push("Yeni giriş ve yeni görev engellenir; zamanlanmış görevler ve ağ taraması durur.");
      if (o.unlock) {
        items.push("Ankamon'un koyduğu ekran ve giriş kilitleri açılır.");
      }
      if (o.wait_jobs) {
        items.push(`Süren görevler beklenir (en çok 5 dk; şu an ${(d.jobs || []).length}); bitmeyenler yarıda kalır.`);
      }
      const kinds = [["backup_config", "yapılandırma"], ["backup_full", "tam veritabanı"], ["backup_files", "dosyalar"]]
        .filter(pair => o[pair[0]]).map(pair => pair[1]);
      if (kinds.length) {
        items.push(`Yedekler alınır: ${kinds.join(", ")}. Yedek alınamazsa kapatma durur, Ankamon çalışmayı sürdürür.`);
      } else {
        items.push("<b>Yedek alınmaz.</b>");
      }
      items.push("Servisler sırayla durur, veritabanı temiz kapanır, bekleyen yazmalar diske aktarılır.");
      items.push(o.poweroff ? "Bilgisayar kapanır; ardından fişini çekebilirsiniz."
        : "<b>Bilgisayar açık kalır</b>: Ankamon durduktan sonra bilgisayarı siz kapatırsınız.");

      const D = ankamon.ui.Dialog;
      const win = D.window("Ankamon kapatılsın mı?", 560);
      win.set({ modal: true });
      win.add(new qx.ui.basic.Label("<b>Ankamon kapatılacak.</b> Sırasıyla:<ol style='margin:6px 0 6px;padding-left:20px'>" +
        items.map(t => `<li style="margin:2px 0">${t}</li>`).join("") + "</ol>" +
        "Servisler durmaya başlayana dek ilerleme penceresindeki <b>Kapatmadan vazgeç</b> ile geri dönebilirsiniz; " +
        "sonrasında vazgeçilemez. Ankamon'u yeniden açmak için bilgisayarı açmanız (ya da yeniden başlatmanız) gerekir.")
        .set({ rich: true, wrap: true, allowGrowX: true }));
      const cancel = new qx.ui.form.Button("Vazgeç");
      const ok = new qx.ui.form.Button("Ankamon'u kapat").set({ textColor: "#c5221f" });
      cancel.addListener("execute", () => win.close());
      ok.addListener("execute", async () => {
        ok.setEnabled(false);
        try {
          const res = await ankamon.io.Api.post("/system/shutdown", {
            confirm: true, countdown, reason: this.__reason.getValue() || "", options: o
          });
          win.close();
          ankamon.ui.system.ShutdownProgress.open(res.status);
          this.load();
        } catch (e) {
          ok.setEnabled(true);
          D.error(e);
        }
      });
      D.buttons(win, [cancel, ok]);
      win.open();
    }
  }
});
