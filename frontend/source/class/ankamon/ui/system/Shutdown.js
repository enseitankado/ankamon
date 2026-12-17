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
 * Ankamon'u donanım bakımı gibi işler için kontrollü kapatma (kullanıcı isteği 2026-12-09). Önceden Sistem ▸ Kapat
 * sekmesiydi; 2026-12-17'de kaldırıldı, bu içerik artık profil menüsünden (ui.profile.UserMenu, ui.system.ShutdownWindow)
 * ayrı bir pencerede açılıyor — ui.system.Tab'ı (qx.ui.tabview.Page) genişletmesi TabView'a bağımlı değil, sahte bir
 * "sayfa" nesnesiyle (ShutdownWindow._page) de çalışır. Üstte renkli kutuda açık oturumlar, altında hazırlıklar (hepsi
 * varsayılan işaretli: geri sayımlı uyarı, görev bekleme, cihaz kilitlerini açma, yedekler, bilgisayarı da kapatma), neden
 * ve düğme. Ekran yalın (kullanıcı isteği 2026-12-17): seçeneğin yanında yalnız o an bir şey değiştiriyorsa not çıkar
 * (süren görev, kilitli cihaz, güç yardımcısı yok); son yedek tarihleri ipucunda. Olacaklar onay penceresinde sırayla
 * yazılır; başlayınca ilerleme penceresi (ui.system.ShutdownProgress). Öteki açık oturumlar geri sayımlı uyarıyı alt
 * çubuktan alır (ui.system.ShutdownNotice). Backend: ShutdownApi, Core\Shutdown; yürütücü worker/ankamon/shutdown.
 */
qx.Class.define("ankamon.ui.system.Shutdown", {
  extend: ankamon.ui.system.Tab,

  construct(page) {
    super(page, "Kapat");
    const body = new qx.ui.container.Composite(new qx.ui.layout.VBox(8)).set({ maxWidth: 640, allowGrowX: true });
    const scroll = new qx.ui.container.Scroll(body);
    this.add(scroll, { flex: 1 });

    const label = (opts) => new qx.ui.basic.Label("").set(Object.assign({ rich: true, wrap: true, allowGrowX: true }, opts || {}));

    this.__running = label({
      visibility: "excluded", padding: [8, 10], backgroundColor: "#e8f0fe",
      decorator: new qx.ui.decoration.Decorator().set({ radius: 6, width: 1, color: "#8ab4f8" })
    });
    this.__showProgress = new qx.ui.form.Button("İlerlemeyi göster").set({ visibility: "excluded", allowGrowX: false, font: "small" });
    this.__showProgress.addListener("execute", () => ankamon.ui.system.ShutdownProgress.open(null));
    body.add(this.__running);
    body.add(this.__showProgress);

    // Açık oturumlar: ekranın en belirgin parçası (kullanıcı isteği 2026-12-17). Başka oturum varsa uyarı renginde, yoksa olumlu.
    this.__sessionBox = new qx.ui.container.Composite(new qx.ui.layout.VBox(6)).set({ padding: [12, 14] });
    this.__sessionTitle = label();
    this.__sessions = label();
    this.__sessionBox.add(this.__sessionTitle);
    this.__sessionBox.add(this.__sessions);
    body.add(this.__sessionBox);

    this.__checks = {};
    this.__notes = {};
    const options = new qx.ui.container.Composite(new qx.ui.layout.VBox(4)).set({ paddingTop: 4 });
    body.add(options);
    const check = (key, text) => (this.__checks[key] = new qx.ui.form.CheckBox(text).set({ value: true }));
    const row = (...items) => {
      const box = new qx.ui.container.Composite(new qx.ui.layout.HBox(10).set({ alignY: "middle" }));
      items.forEach(item => box.add(item, { flex: item instanceof qx.ui.basic.Label && item.getRich() ? 1 : 0 })); // not satırı sarar
      options.add(box);
      return box;
    };
    // Not yalnız söyleyecek bir şeyi varken görünür.
    const note = key => (this.__notes[key] = label({ font: "small", textColor: "app-warn", visibility: "excluded" }));
    // Geri sayım süresi uyarı satırında (Core\Shutdown::COUNTDOWNS).
    this.__countdown = new qx.ui.form.SelectBox().set({ width: 90, toolTipText: "Kapatma başlamadan önce kullanıcılara tanınan süre" });
    [[30, "30 sn"], [60, "1 dk"], [120, "2 dk"], [300, "5 dk"], [600, "10 dk"]].forEach(([sec, text]) =>
      this.__countdown.add(new qx.ui.form.ListItem(text, null, sec)));
    this.__countdown.setModelSelection([120]);
    this.__notifyRow = row(check("notify", "Açık oturumları geri sayımla uyar"), this.__countdown);
    this.__checks.notify.bind("value", this.__countdown, "enabled");
    row(check("wait_jobs", "Süren görevlerin bitmesini bekle (en çok 5 dk)"), note("wait_jobs"));
    this.__unlockRow = row(check("unlock", "Ankamon'un kilitlediği cihazların kilidini aç"), note("unlock"));
    row(new qx.ui.basic.Label("Yedek al:"), check("backup_config", "Yapılandırma"), check("backup_full", "Veritabanı"),
      check("backup_files", "Dosyalar"));
    row(check("poweroff", "Bilgisayarı da kapat"), note("poweroff"));

    this.__reason = new qx.ui.form.TextField().set({
      placeholder: "Kapatma nedeni (isteğe bağlı; uyarıda görünür) — ör. Donanım bakımı", maxLength: 200
    });
    body.add(this.__reason);

    const actions = new qx.ui.container.Composite(new qx.ui.layout.HBox(10).set({ alignY: "middle" })).set({ paddingTop: 4 });
    this.__start = new qx.ui.form.Button("Ankamon'u kapat…").set({ allowGrowX: false, textColor: "#c5221f", paddingLeft: 14, paddingRight: 14 });
    this.__start.addListener("execute", () => this.__confirm());
    this.__startNote = label({ textColor: "app-muted" });
    actions.add(this.__start);
    actions.add(this.__startNote, { flex: 1 });
    body.add(actions);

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
    __sessionBox: null,
    __sessionTitle: null,
    __sessions: null,
    __notifyRow: null,
    __unlockRow: null,
    __checks: null,
    __notes: null,
    __countdown: null,
    __reason: null,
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

      this.__renderSessions(d.sessions || []);

      const note = (key, text) => {
        this.__notes[key].setValue(text);
        this.__notes[key].setVisibility(text ? "visible" : "excluded");
      };
      const jobs = d.jobs || [];
      note("wait_jobs", jobs.length
        ? `${jobs.length} görev sürüyor: ${esc(jobs.slice(0, 3).map(j => j.title).join(", "))}${jobs.length > 3 ? " …" : ""}` : "");
      const locks = d.locks || { screen: 0, input: 0 };
      const locked = [[locks.screen, "ekran"], [locks.input, "fare/klavye"]].filter(([n]) => n > 0);
      this.__setAvailable("unlock", locked.length > 0);
      this.__unlockRow.setVisibility(locked.length ? "visible" : "excluded");
      note("unlock", locked.length ? locked.map(([n, what]) => `${n} cihazda ${what}`).join(", ") + " kilitli" : "");
      const kinds = (d.backups && d.backups.kinds) || {};
      ["config", "full", "files"].forEach(kind => {
        const b = kinds[kind] || {};
        this.__checks["backup_" + kind].setToolTipText(b.at
          ? `Son yedek: ${F.dateTime(b.at)}${b.ok ? "" : " (başarısız)"}${b.bytes ? " · " + F.bytes(b.bytes) : ""}` : "Henüz yedek alınmadı");
      });
      const power = !!(d.power && d.power.available);
      this.__setAvailable("poweroff", power);
      note("poweroff", power ? "" : "Desteklenmiyor: Ankamon durunca bilgisayarı siz kapatın (sunucuda <code>sudo ./install.sh --update</code>).");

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

    /** Açık oturumlar kutusu: büyük başlık (sizden başka kaç oturum) ve oturum başına bir satır. */
    __renderSessions(sessions) {
      const esc = qx.bom.String.escape;
      const others = sessions.reduce((n, s) => n + Number(s.sessions) - (s.mine ? 1 : 0), 0);
      this.__notifyRow.setVisibility(others ? "visible" : "excluded");
      const colors = qx.theme.manager.Color.getInstance();
      const accent = colors.resolve(others ? "app-warn" : "app-ok");
      const ok = colors.resolve("app-ok");
      const [r, g, b] = qx.util.ColorUtil.stringToRgb(accent);
      this.__sessionBox.setBackgroundColor(`rgba(${r}, ${g}, ${b}, 0.12)`);
      const frame = new qx.ui.decoration.Decorator().set({ radius: 8, width: [1, 1, 1, 6], color: accent });
      this.__sessionBox.setDecorator(frame);
      this.__sessionTitle.setValue(`<span style="font-size:17px;font-weight:600;color:${accent}">` +
        (others ? `Sizden başka ${others} açık oturum var` : "Sizden başka açık oturum yok") + "</span>");
      this.__sessions.setValue(sessions.map(s => {
        const name = esc(s.full_name || s.username);
        const where = [s.computer, s.ip].filter(Boolean).map(esc).join(" · ");
        const count = Number(s.sessions) > 1 ? ` · ${s.sessions} oturum` : "";
        const chip = s.mine ? ["Siz", accent] : s.active ? ["Aktif", ok] : ["Arka planda", "#80868b"];
        return '<div style="display:flex;align-items:center;gap:8px;padding:3px 0">' +
          `<span style="flex:none;width:10px;height:10px;border-radius:50%;background:${s.active || s.mine ? ok : "#80868b"}"></span>` +
          `<b style="font-size:14px">${name}</b>` +
          `<span style="border:1px solid ${chip[1]};color:${chip[1]};border-radius:9px;padding:0 7px;font-size:11px">${chip[0]}</span>` +
          `<span style="opacity:.75">${where}${count}</span></div>`;
      }).join(""));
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
