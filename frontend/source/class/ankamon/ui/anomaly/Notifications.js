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
 * Anomaliler ▸ Bildirimler: seçilen bilgisayarlar ve anomali türleri için telefona ntfy bildirimi (bkz. worker tasks/ntfy_notify.py).
 * Üstte konu (öneri: kuruluş adının baş harfleri + kodun son 3 karakteri + rastgele 2 karakter), ortada kurallar, altta
 * gönderilen bildirimler. Konu adını bilen herkes bildirimleri okuyabilir: kısa konu için ekranda uyarı görünür.
 */
qx.Class.define("ankamon.ui.anomaly.Notifications", {
  extend: qx.ui.tabview.Page,

  /** @param page {ankamon.page.Anomalies} */
  construct(page) {
    super("Bildirimler");
    this.setUserData("key", "notifications");
    this.__page = page;
    this.setLayout(new qx.ui.layout.VBox(8));
    this.setPadding(8);
    // Düzenleme Bildirimler'in «Yönetir»i (anomalies.notify.manage — kullanıcı isteği 2026-12-10); anomalies.notify yalnız görür.
    const canEdit = page._can("anomalies.notify.manage");

    const box = new qx.ui.groupbox.GroupBox("ntfy konusu").set({ layout: new qx.ui.layout.VBox(6) });
    // Kullanıcı isteği 2026-12-04: "Öner…" cümlesi açıklamadan kalktı (düğmenin ipucuna taşındı); ntfy uygulamasının
    // Google Play ve App Store sayfalarına bağlantı (resmî uygulama: io.heckel.ntfy / App Store id1625396347).
    const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;
    box.add(new qx.ui.basic.Label(
      "Telefona kurulan <b>ntfy</b> uygulamasından aynı konuya abone olduğunuzda bildirimler telefonunuza anında ulaştırılır. " +
      "Uygulamayı indirin: " + link("https://play.google.com/store/apps/details?id=io.heckel.ntfy", "Android (Google Play)") +
      " · " + link("https://apps.apple.com/app/ntfy/id1625396347", "iPhone / iPad (App Store)") + ". " +
      "Konu adı parola gibidir: adı bilen herkes bildirimleri görebilir. " +
      "Bildirim metni (cihazın takma adı, bilgisayar adı, IP'si, konumu, anomali türü ve ölçüm ayrıntısı) seçilen sunucuya gönderilir."
    ).set({ rich: true, wrap: true, textColor: "app-muted", allowGrowX: true, selectable: true }));
    const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
    row.add(new qx.ui.basic.Label("Sunucu:").set({ alignY: "middle" }));
    this.__server = new qx.ui.form.TextField("https://ntfy.sh").set({ width: 190 });
    row.add(this.__server);
    row.add(new qx.ui.basic.Label("Konu:").set({ alignY: "middle", marginLeft: 8 }));
    this.__topic = new qx.ui.form.TextField("").set({ liveUpdate: true, placeholder: "ör. afl456k7" });
    this.__topic.addListener("changeValue", () => this.__showStrength());
    row.add(this.__topic, { flex: 1 });
    const suggest = new qx.ui.form.Button("Öner").set({ toolTipText: "Ayarlar ▸ Kuruluş'taki adın baş harfleri, kodun son 3 " +
      "karakteri ve rastgele 2 karakterden kısa bir konu adı üretir (ör. afl456k7)." });
    suggest.addListener("execute", () => this.__suggest());
    const save = new qx.ui.form.Button("Kaydet");
    save.addListener("execute", () => this.__saveConfig());
    const test = new qx.ui.form.Button("Deneme gönder");
    test.addListener("execute", () => this.__test());
    [suggest, save, test].forEach(b => row.add(b.set({ enabled: canEdit })));
    box.add(row);
    this.__strength = new qx.ui.basic.Label("").set({ rich: true, wrap: true, allowGrowX: true });
    box.add(this.__strength);
    this.add(box);

    const split = new qx.ui.splitpane.Pane("vertical");
    // Kalın, kolay tutulan ayırıcı (kullanıcı isteği 2026-11-26): Sağlık'ın öteki sekmeleriyle aynı kalınlık (Status.SPLITTER).
    const thick = ankamon.ui.health.Status.SPLITTER;
    split.getChildControl("splitter").set({ height: thick, minHeight: thick, maxHeight: thick });
    const rulesBox = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
    const ruleBar = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
    ruleBar.add(new qx.ui.basic.Label("Kurallar").set({ font: "bold", alignY: "middle" }));
    const add = new qx.ui.form.Button("Yeni kural").set({ enabled: canEdit });
    add.addListener("execute", () => this.__edit(null));
    this.__editBtn = new qx.ui.form.Button("Düzenle").set({ enabled: false });
    this.__editBtn.addListener("execute", () => this.__edit(this.__selectedRule()));
    this.__delBtn = new qx.ui.form.Button("Sil").set({ enabled: false });
    this.__delBtn.addListener("execute", () => this.__deleteRule(this.__selectedRule()));
    [add, this.__editBtn, this.__delBtn].forEach(b => ruleBar.add(b));
    rulesBox.add(ruleBar);
    // Birden çok bilgisayar/tür seçiliyse hücrede sayı, adların tamamı hücre ipucunda (kullanıcı isteği 2026-11-26).
    const ruleColumns = [
      { id: "name", label: "Kural", width: 180 },
      { id: "devices", label: "Bilgisayarlar", width: 160, cellHint: row => this.__ruleHint(row[0], "devices") },
      { id: "kinds", label: "Anomali türleri", cellHint: row => this.__ruleHint(row[0], "kinds") },
      { id: "mode", label: "Gönderim", width: 130 },
      { id: "interval", label: "Sıklık / sınır", width: 190 },
      { id: "max", label: "Saatte en çok", width: 100 },
      { id: "on", label: "Durum", width: 70 }
    ];
    this.__ruleTable = page._createTable(ruleColumns, { prefsKey: "ntfy.rules.columns", filterable: true });
    ankamon.page.Base.setCellHints(this.__ruleTable, ruleColumns);
    this.__ruleTable.getSelectionModel().addListener("changeSelection", () => {
      const has = !!this.__selectedRule() && canEdit;
      this.__editBtn.setEnabled(has);
      this.__delBtn.setEnabled(has);
    });
    // Çift tıklama = Düzenle; sağ tık = Düzenle / Sil / Yeni kural (kullanıcı isteği 2026-11-27). Sağ menü önce
    // imleç altındaki satırı seçer (UserSchedules.__runMenu kalıbı), sonra düğmelerle aynı işlevleri çağırır.
    this.__ruleTable.addListener("cellDbltap", e => {
      if (!canEdit || e.getRow() === null || e.getRow() === undefined) {
        return;
      }
      this.__ruleTable.getSelectionModel().setSelectionInterval(e.getRow(), e.getRow());
      const rule = this.__selectedRule();
      if (rule) {
        this.__edit(rule);
      }
    });
    this.__ruleTable.addListener("cellContextmenu", e => this.__ruleMenu(e.getRow(), canEdit));
    rulesBox.add(this.__ruleTable, { flex: 1 });

    const msgBox = new qx.ui.container.Composite(new qx.ui.layout.VBox(6)).set({ paddingTop: 6 });
    const msgBar = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
    msgBar.add(new qx.ui.basic.Label("Gönderilen bildirimler").set({ font: "bold", alignY: "middle" }));
    this.__delMsg = new qx.ui.form.Button("Seçilenleri sil").set({ enabled: false });
    this.__delMsg.addListener("execute", () => this.__deleteMessages(false));
    const delAll = new qx.ui.form.Button("Tümünü sil").set({ enabled: canEdit });
    delAll.addListener("execute", () => this.__deleteMessages(true));
    msgBar.add(this.__delMsg);
    msgBar.add(delAll);
    msgBox.add(msgBar);
    this.__msgTable = page._createTable([
      { id: "time", label: "Zaman", width: 150 },
      { id: "rule", label: "Kural", width: 160 },
      { id: "device", label: "Cihaz", width: 160 },
      { id: "title", label: "Başlık", width: 240 },
      { id: "body", label: "Metin" },
      { id: "status", label: "Durum", width: 150 }
    ], { prefsKey: "ntfy.messages.columns", filterable: true });
    this.__msgTable.getSelectionModel().setSelectionMode(qx.ui.table.selection.Model.MULTIPLE_INTERVAL_SELECTION);
    this.__msgTable.getSelectionModel().addListener("changeSelection", () =>
      this.__delMsg.setEnabled(canEdit && !this.__msgTable.getSelectionModel().isSelectionEmpty()));
    msgBox.add(this.__msgTable, { flex: 1 });
    split.add(rulesBox, 1);
    split.add(msgBox, 1);
    this.add(split, { flex: 1 });
    this.addListener("appear", () => this.load());
  },

  statics: {
    MODES: {
      live: ["Anomali başlayınca", "Her yeni anomali için hemen bir bildirim gönderilir. Tekrar sınırı, aynı bilgisayar ve türde ne kadar sık bildirim gidebileceğidir.", "Tekrar sınırı:"],
      summary: ["Düzenli özet", "Anomaliler tek tek gönderilmez; seçilen aralıkta süren anomaliler bilgisayar ve tür başına sayılarak tek bildirimde gönderilir.", "Özet sıklığı:"]
    },

    /** Yeni kuralda seçili gelen aralık (dakika): canlıda "aynı bilgisayar + tür, 1 günde 1". */
    DEFAULT_INTERVAL: { live: 1440, summary: 180 },

    /** "15 dakikada bir", "1 saatte bir", "1 günde bir": ek, birime göre. */
    every(n) {
      if (n < 60) {
        return `${n} dakikada bir`;
      }
      return n < 1440 ? `${n / 60} saatte bir` : `${n / 1440} günde bir`;
    },

    intervalText(mode, n) {
      if (mode === "live") {
        return n ? `Aynı bilgisayar + tür: ${this.every(n)}` : "Tekrar sınırı yok";
      }
      return this.every(n);
    },

    /** Türkçe harfler sadeleşir, yalnız a-z0-9, kelimeler - ile (baş harfler ve kodun sonu buradan alınır). */
    slug(text) {
      const map = { "İ": "i", "I": "i", "ı": "i", "Ç": "c", "ç": "c", "Ğ": "g", "ğ": "g", "Ö": "o", "ö": "o", "Ş": "s", "ş": "s", "Ü": "u", "ü": "u" };
      return String(text || "").replace(/[İIıÇçĞğÖöŞşÜü]/g, c => map[c]).normalize("NFD").replace(/[̀-ͯ]/g, "")
        .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    },

    /** Karıştırılan harfler (l, 1, o, 0) yok: telefona elle yazılabilsin. */
    randomSuffix(length = 2) {
      const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
      const bytes = new Uint8Array(length);
      window.crypto.getRandomValues(bytes);
      return Array.from(bytes, b => alphabet[b % alphabet.length]).join("");
    }
  },

  members: {
    __page: null,
    __server: null,
    __topic: null,
    __strength: null,
    __ruleTable: null,
    __msgTable: null,
    __editBtn: null,
    __delBtn: null,
    __delMsg: null,
    __data: null,
    __devices: null,

    async load() {
      try {
        const [data, devices] = await Promise.all([ankamon.io.Api.get("/ntfy"), ankamon.io.Api.get("/devices")]);
        if (this.isDisposed()) {
          return;
        }
        this.__data = data;
        this.__devices = devices.devices;
        if (!this.__topic.getValue()) {
          this.__server.setValue(data.config.server || "https://ntfy.sh");
          this.__topic.setValue(data.config.topic || "");
        }
        this.__render();
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    /**
     * Yeni kural penceresini hazır değerlerle açar (Genel bakış ▸ Öneriler bağlantısı — page.Anomalies.openWith newRule).
     * @param preset {Map} {name, kinds, interval_minutes?}
     */
    async openNewRule(preset) {
      if (!this.__page._can("anomalies.notify.manage")) {
        return;
      }
      await this.load();
      if (this.__data && !this.isDisposed()) {
        this.__edit(null, preset);
      }
    },

    __deviceName(id) {
      const b = (this.__devices || []).find(x => x.id === id);
      return b ? b.label || b.hostname || b.ip : "#" + id;
    },

    /** Kuralın bilgisayar / tür adları (ipucu ve tek öğeli hücre için). */
    __ruleNames(rule, what) {
      if (what === "devices") {
        return rule.device_ids.map(id => this.__deviceName(id));
      }
      return rule.kinds.map(k => ((this.__data && this.__data.kinds[k]) || {}).label || k);
    },

    /** Hücre: tek öğe adıyla, birden çoğu sayıyla ("12 bilgisayar", "5 anomali türü"); bayrak/boş liste "Tüm …". */
    __ruleCell(rule, what) {
      if (what === "devices" && rule.all_devices) {
        return "Tüm cihazlar";
      }
      const names = this.__ruleNames(rule, what);
      if (!names.length) {
        return what === "devices" ? "Hiçbiri" : "Tüm türler";
      }
      return names.length === 1 ? names[0] : `${names.length} ${what === "devices" ? "bilgisayar" : "anomali türü"}`;
    },

    __ruleHint(id, what) {
      const rule = this.__data && this.__data.rules.find(r => r.id === id);
      if (!rule) {
        return null;
      }
      if (what === "devices" && rule.all_devices) {
        return "Tüm cihazlar: kayıtlı bütün bilgisayarlar ve ileride eklenecek olanlar.";
      }
      const names = this.__ruleNames(rule, what);
      if (!names.length) {
        return what === "devices" ? null : "Bütün anomali türleri (ileride eklenecek türler dahil).";
      }
      return names.slice().sort((a, b) => a.localeCompare(b, "tr")).join("\n");
    },

    /** Bildirimin gönderildiği cihaz: takma adı; cihaza bağlı olmayan (özet, deneme) bildirimde "—". */
    __messageDevice(m) {
      if (m.device_id === null || m.device_id === undefined) {
        return "—";
      }
      return m.device_name || "(silinmiş cihaz)";
    },

    __render() {
      const N = ankamon.ui.anomaly.Notifications;
      const F = ankamon.util.Format;
      const d = this.__data;
      this.__ruleTable.getTableModel().setData(d.rules.map(r => [
        r.id, r.name, this.__ruleCell(r, "devices"), this.__ruleCell(r, "kinds"),
        N.MODES[r.mode][0], N.intervalText(r.mode, r.interval_minutes), r.max_per_hour, r.enabled ? "Açık" : "Kapalı"
      ]));
      this.__msgTable.getTableModel().setData(d.messages.map(m => [
        m.id, F.dateTime(m.sent_at * 1000), m.rule_name, this.__messageDevice(m), m.title, m.body.replace(/\n/g, " · "),
        m.status === "ok" ? "Gönderildi" : "Hata: " + (m.error || "")
      ]));
      this.__showStrength();
    },

    __showStrength() {
      const t = (this.__topic.getValue() || "").trim();
      if (!t) {
        this.__strength.setValue('<span style="color:#b06000">Konu seçilmedi: kural olsa da bildirim gönderilmez.</span>');
      } else if (!/^[A-Za-z0-9_-]{1,64}$/.test(t)) {
        this.__strength.setValue('<span style="color:#c42b1c">Yalnız harf, rakam, - ve _ kullanılabilir (en çok 64 karakter).</span>');
      } else if (t.length < 16) {
        this.__strength.setValue(`<span style="color:#b06000">Telefonda ntfy ▸ + ▸ konu adı: <b>${qx.bom.String.escape(t)}</b> — kısa konu tahmin edilebilir; genel sunucuda bildirimleri başkası da okuyabilir. Sonuna ekleme yaparak uzatabilirsiniz.</span>`);
      } else {
        this.__strength.setValue(`<span style="color:#2fa84a">Telefonda ntfy ▸ + ▸ konu adı: <b>${qx.bom.String.escape(t)}</b></span>`);
      }
    },

    /** Kuruluş sayfa açıkken Ayarlar'dan kaydedilmiş olabilir: yüklenmiş kopya değil, sunucudaki güncel değer okunur. */
    async __suggest() {
      const N = ankamon.ui.anomaly.Notifications;
      let org = (this.__data && this.__data.organization) || {};
      try {
        const fresh = await ankamon.io.Api.get("/ntfy");
        if (this.isDisposed()) {
          return;
        }
        this.__data = fresh;
        org = fresh.organization || {};
      } catch (e) {
        // Okunamazsa eldeki değerle sürülür: öneri yine üretilir.
      }
      const initials = N.slug(org.name).split("-").filter(Boolean).map(word => word[0]).join("");
      const prefix = initials + N.slug(org.code).replace(/-/g, "").slice(-3);
      if (!prefix) {
        ankamon.ui.Dialog.alert("Ayarlar ▸ Kuruluş'ta ad ve kod tanımlı değil; \"ankamon\" ve rastgele 2 karakter önerildi. Tanımlarsanız konu kuruluşunuzdan türetilir.");
      }
      this.__topic.setValue((prefix || "ankamon").slice(0, 62) + N.randomSuffix());
    },

    async __saveConfig() {
      try {
        await ankamon.io.Api.put("/ntfy/config", { server: this.__server.getValue(), topic: (this.__topic.getValue() || "").trim() });
        ankamon.ui.Dialog.alert("Konu kaydedildi. Telefondaki ntfy uygulamasından bu konuya abone olun, sonra <b>Deneme gönder</b>.");
        this.load();
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    async __test() {
      try {
        await ankamon.io.Api.put("/ntfy/config", { server: this.__server.getValue(), topic: (this.__topic.getValue() || "").trim() });
        const id = (await ankamon.io.Api.post("/jobs", { type: "ntfy_test" })).id;
        for (let i = 0; i < 40; i++) {
          const job = (await ankamon.io.Api.get(`/jobs/${id}`)).job;
          if (!["queued", "running"].includes(job.status)) {
            ankamon.ui.Dialog.alert(job.status === "failed" ? "Gönderilemedi: " + qx.bom.String.escape(job.summary || "") : "Deneme bildirimi gönderildi.");
            break;
          }
          await new Promise(r => setTimeout(r, 500));
        }
        this.load();
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    __selectedRule() {
      const sm = this.__ruleTable.getSelectionModel();
      if (sm.isSelectionEmpty() || !this.__data) {
        return null;
      }
      const id = this.__ruleTable.getTableModel().getValue(0, sm.getSelectedRanges()[0].minIndex);
      return this.__data.rules.find(r => r.id === id) || null;
    },

    /** Kurallar satırı sağ menüsü: sağ tıklanan satır seçilir; boş alanda yalnız "Yeni kural". */
    __ruleMenu(row, canEdit) {
      const table = this.__ruleTable;
      const old = table.getContextMenu();
      if (old) {
        qx.event.Timer.once(() => old.destroy(), null, 0);
      }
      const hasRow = row !== null && row !== undefined && row >= 0 && row < table.getTableModel().getRowCount();
      if (hasRow) {
        table.getSelectionModel().setSelectionInterval(row, row);
      }
      const rule = hasRow ? this.__selectedRule() : null;
      const menu = new qx.ui.menu.Menu();
      const item = (label, fn, enabled) => {
        const b = new qx.ui.menu.Button(label).set({ enabled });
        b.addListener("execute", fn);
        menu.add(b);
      };
      if (rule) {
        item("Düzenle", () => this.__edit(rule), canEdit);
        item("Sil", () => this.__deleteRule(rule), canEdit);
        menu.addSeparator();
      }
      item("Yeni kural", () => this.__edit(null), canEdit);
      table.setContextMenu(menu);
    },

    __edit(rule, preset) {
      const N = ankamon.ui.anomaly.Notifications;
      const d = this.__data;
      const win = ankamon.ui.Dialog.window(rule ? `Kural — ${rule.name}` : "Yeni bildirim kuralı", 820);
      const top = new qx.ui.container.Composite(new qx.ui.layout.Grid(10, 8));
      top.getLayout().setColumnFlex(1, 1);
      const name = new qx.ui.form.TextField(rule ? rule.name : (preset && preset.name) || "");
      const mode = new qx.ui.form.SelectBox();
      Object.entries(N.MODES).forEach(([key, [label]]) => mode.add(new qx.ui.form.ListItem(label, null, key)));
      const interval = new qx.ui.form.SelectBox();
      const max = new qx.ui.form.Spinner(1, rule ? rule.max_per_hour : 20, 600);
      const enabled = new qx.ui.form.CheckBox("Kural açık").set({ value: rule ? rule.enabled : true });
      const intervalLabel = new qx.ui.basic.Label("").set({ alignY: "middle" });
      [["Kural adı:", name], ["Ne zaman gönderilsin:", mode], [intervalLabel, interval], ["Saatte en çok:", max]].forEach(([text, widget], i) => {
        top.add(text instanceof qx.ui.basic.Label ? text : new qx.ui.basic.Label(text).set({ alignY: "middle" }), { row: i, column: 0 });
        top.add(widget, { row: i, column: 1 });
      });
      top.add(enabled, { row: 4, column: 1 });
      win.add(top);
      const hint = new qx.ui.basic.Label("").set({ rich: true, wrap: true, textColor: "app-muted", allowGrowX: true });
      win.add(hint);
      const fillIntervals = keep => {
        const key = mode.getSelection()[0].getModel();
        hint.setValue(qx.bom.String.escape(N.MODES[key][1]));
        intervalLabel.setValue(N.MODES[key][2]);
        interval.removeAll().forEach(i => i.dispose());
        d.intervals[key].forEach(n => interval.add(new qx.ui.form.ListItem(N.intervalText(key, n), null, n)));
        // Varsayılan: canlıda tekrar sınırı "aynı bilgisayar + tür, 1 günde 1" (kullanıcı isteği 2026-11-26), özette 2. seçenek.
        const fallback = N.DEFAULT_INTERVAL[key];
        const hit = interval.getSelectables(true).find(i => i.getModel() === keep) ||
          interval.getSelectables(true).find(i => i.getModel() === fallback);
        interval.setSelection([hit || interval.getSelectables(true)[Math.min(1, d.intervals[key].length - 1)]]);
      };
      const lists = new qx.ui.container.Composite(new qx.ui.layout.HBox(10)).set({ height: 320 });
      const left = ankamon.ui.StepBox.create(1, "Bilgisayarlar", "tüm cihazlar ya da seçilenler");
      // "Tüm cihazlar": kimlik listesi değil bayrak (all_devices, göç 065) — sonradan eklenen cihazlar da kapsanır.
      const allDevices = new qx.ui.form.CheckBox("Tüm cihazlar (ileride eklenecekler dahil)").set({
        value: rule ? !!rule.all_devices : true,
        toolTipText: "İşaretliyse kural kayıtlı bütün bilgisayarları<br><b>ve ileride Ankamon'a eklenecek bilgisayarları da</b> kapsar;<br>" +
          "yeni cihaz eklendiğinde kuralı düzenlemeniz gerekmez.<br>İşaretsizse yalnız aşağıda seçtiğiniz bilgisayarlar için bildirim gönderilir."
      });
      left.add(allDevices);
      left.add(new qx.ui.basic.Label("Sonradan eklenen cihazlar da kendiliğinden kapsanır; seçmek için işareti kaldırın.").set({
        textColor: "app-muted", rich: true, wrap: true, allowGrowX: true, marginLeft: 24
      }));
      const deviceList = new ankamon.ui.homebackup.CheckColumn();
      left.add(deviceList, { flex: 1 });
      const syncAll = () => deviceList.setEnabled(!allDevices.getValue());
      allDevices.addListener("changeValue", syncAll);
      syncAll();
      const right = ankamon.ui.StepBox.create(2, "Anomali türleri", "hiçbiri işaretli değilse tümü");
      // Açık kalan cihaz (kullanıcı isteği 2026-12-09): kapsamı kendi yapılandırmasında, bildirimi toplu ve günde en çok 3
      // (worker tasks/ntfy_after_hours.py).
      right.add(new qx.ui.basic.Label("<b>Ağa yeni eklenen cihaz</b> ve <b>Açık kalan cihaz</b> bilgisayara bağlı değildir: işaretliyse " +
        "soldaki seçim ne olursa olsun gönderilir (yeni cihaz: ağda ilk kez görülen her cihaz için; açık kalan cihaz: kendi " +
        "yapılandırmasında seçili varlıklar için). <b>Açık kalan cihaz</b> bildirimi topludur — mesai dışında açık kalan " +
        "cihazların sayısı ve adları tek bildirimde — ve günde en çok 3 kez gider; tekrar sınırı ona uygulanmaz.")
        .set({ textColor: "app-muted", rich: true, wrap: true, allowGrowX: true }));
      const kindList = new ankamon.ui.homebackup.CheckColumn();
      right.add(kindList, { flex: 1 });
      lists.add(left, { flex: 1 });
      lists.add(right, { flex: 1 });
      win.add(lists, { flex: 1 });
      deviceList.setItems(this.__devices.map(b => ({
        value: b.id, label: b.label || b.hostname || b.ip || "#" + b.id, checked: !!rule && rule.device_ids.includes(b.id)
      })), "Kayıtlı bilgisayar yok.");
      // Hazır kuralda (preset) seçili tür listenin başında görünsün.
      const presetKinds = (preset && preset.kinds) || [];
      const kindEntries = Object.entries(d.kinds).sort((a, b) => presetKinds.includes(b[0]) - presetKinds.includes(a[0]));
      kindList.setItems(kindEntries.map(([key, k]) => ({ value: key, label: k.label, checked: ((rule || preset || {}).kinds || []).includes(key) })), "Tür yok.");
      if (rule) {
        mode.setSelection([mode.getSelectables(true).find(i => i.getModel() === rule.mode)]);
      }
      fillIntervals(rule ? rule.interval_minutes : null);
      mode.addListener("changeSelection", () => fillIntervals(null));
      const ok = new qx.ui.form.Button("Kaydet");
      ok.addListener("execute", async () => {
        const body = {
          name: name.getValue() || "", mode: mode.getSelection()[0].getModel(), interval_minutes: interval.getSelection()[0].getModel(),
          max_per_hour: max.getValue(), enabled: enabled.getValue(), all_devices: allDevices.getValue(),
          device_ids: allDevices.getValue() ? [] : deviceList.getChecked(), kinds: kindList.getChecked()
        };
        if (!body.all_devices && !body.device_ids.length) {
          ankamon.ui.Dialog.alert("En az bir bilgisayar seçin ya da <b>Tüm cihazlar</b>ı işaretleyin.");
          return;
        }
        try {
          await (rule ? ankamon.io.Api.put(`/ntfy/rules/${rule.id}`, body) : ankamon.io.Api.post("/ntfy/rules", body));
          win.close();
          this.load();
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        }
      });
      ankamon.ui.Dialog.buttons(win, [ok]);
      win.open();
    },

    async __deleteRule(rule) {
      if (rule && await ankamon.ui.Dialog.confirm(`<b>${qx.bom.String.escape(rule.name)}</b> kuralı silinsin mi?`, "Sil")) {
        try {
          await ankamon.io.Api.del(`/ntfy/rules/${rule.id}`);
          this.load();
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        }
      }
    },

    async __deleteMessages(all) {
      const tm = this.__msgTable.getTableModel();
      const ids = [];
      if (!all) {
        this.__msgTable.getSelectionModel().iterateSelection(i => ids.push(tm.getValue(0, i)));
      }
      const what = all ? "Gönderilen bütün bildirim kayıtları" : `${ids.length} bildirim kaydı`;
      if (!(all || ids.length) || !await ankamon.ui.Dialog.confirm(`${what} silinsin mi? (Telefona ulaşmış bildirimler etkilenmez.)`, "Sil")) {
        return;
      }
      try {
        await ankamon.io.Api.del("/ntfy/messages?" + (all ? "all=1" : "ids=" + ids.join(",")));
        this.load();
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    }
  }
});
