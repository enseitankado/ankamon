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
 * Üstte konu satırı (öneri: kuruluş adının baş harfleri + kodun son 3 karakteri +
 * rastgele 2 karakter), altında kurallar; gönderilen bildirimler «Gönderilen bildirimler…» düğmesinin penceresindedir (kullanıcı
 * isteği 2026-12-11). Konu adını bilen herkes bildirimleri okuyabilir: uyarı konu kutusunun ipucundadır.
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

    // Tek satır (kullanıcı isteği 2026-12-20): «Bildirim Konusu:» + konu kutusu + Öner / Kaydet / Deneme gönder solda,
    // Yardım (resimli anlatım) satırın en sağında. Sunucu sabit ntfy.sh. Konu uyarısı konu kutusunun ipucundadır.
    const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
    row.add(new qx.ui.basic.Label("Bildirim Konusu:").set({ alignY: "middle" }));
    this.__topic = new qx.ui.form.TextField("").set({ placeholder: "Konu: ör. afl456k7", width: 240,
      toolTipText: ankamon.ui.anomaly.Notifications.TOPIC_WARNING });
    row.add(this.__topic);
    const suggest = new qx.ui.form.Button("Öner").set({ toolTipText: "Ayarlar ▸ Kuruluş'taki adın baş harfleri, kodun son 3 " +
      "karakteri ve rastgele 2 karakterden kısa bir konu adı üretir (ör. afl456k7)." });
    suggest.addListener("execute", () => this.__suggest());
    const save = new qx.ui.form.Button("Kaydet");
    save.addListener("execute", () => this.__saveConfig());
    const test = new qx.ui.form.Button("Deneme gönder");
    test.addListener("execute", () => this.__test());
    [suggest, save, test].forEach(b => row.add(b.set({ enabled: canEdit })));
    row.add(new qx.ui.core.Spacer(), { flex: 1 });
    const help = new qx.ui.form.Button("Yardım").set({ toolTipText: "Nasıl kullanılır? Resimli anlatım." });
    help.addListener("execute", () => ankamon.ui.anomaly.NotifyHelp.open());
    row.add(help);
    this.add(row);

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
    const sent = new qx.ui.form.Button("Gönderilen bildirimler…").set({ marginLeft: 12,
      toolTipText: "Telefona gönderilmiş bildirimlerin kaydı ayrı pencerede açılır." });
    sent.addListener("execute", () => this.__openMessages(canEdit));
    ruleBar.add(sent);
    rulesBox.add(ruleBar);
    // Birden çok bilgisayar/tür seçiliyse hücrede sayı, adların tamamı hücre ipucunda (kullanıcı isteği 2026-11-26).
    const ruleColumns = [
      { id: "name", label: "Kural", width: 180 },
      { id: "devices", label: "Bilgisayarlar", width: 160, cellHint: row => this.__ruleHint(row[0], "devices") },
      { id: "kinds", label: "Anomali türleri", cellHint: row => this.__ruleHint(row[0], "kinds") },
      { id: "mode", label: "Gönderim", width: 130 },
      { id: "style", label: "Mesaj", width: 70 },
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

    this.add(rulesBox, { flex: 1 });
    this.addListener("appear", () => this.load());
  },

  statics: {
    /** Konunun tahmin edilebilirliği uyarısı (konu kutusunun ipucu). */
    TOPIC_WARNING: "Konu adı parola gibidir: adı bilen ya da tahmin eden herkes bildirimleri okuyabilir.",

    MODES: {
      live: ["Anomali başlayınca", "Her yeni anomali için hemen bir bildirim gönderilir. Tekrar sınırı, aynı bilgisayar ve türde ne kadar sık bildirim gidebileceğidir.", "Tekrar sınırı:"],
      summary: ["Düzenli özet", "Anomaliler tek tek gönderilmez; seçilen aralıkta süren anomaliler bilgisayar ve tür başına sayılarak tek bildirimde gönderilir.", "Özet sıklığı:"]
    },

    /** Mesaj biçimi (kural başına): basit varsayılan; ayrıntılıda ne demek/bakılacak yer/kural adı da yazılır. */
    STYLES: { simple: "Basit", detailed: "Ayrıntılı" },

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
    __topic: null,
    __msgWin: null,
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
        N.MODES[r.mode][0], N.STYLES[r.style] || N.STYLES.simple, N.intervalText(r.mode, r.interval_minutes), r.max_per_hour, r.enabled ? "Açık" : "Kapalı"
      ]));
      this.__renderMessages();
    },

    __renderMessages() {
      if (!this.__msgTable || !this.__data) {
        return;
      }
      const F = ankamon.util.Format;
      this.__msgTable.getTableModel().setData(this.__data.messages.map(m => [
        m.id, F.dateTime(m.sent_at * 1000), m.rule_name, this.__messageDevice(m), m.title, m.body.replace(/\n/g, " · "),
        m.status === "ok" ? "Gönderildi" : "Hata: " + (m.error || "")
      ]));
    },

    /** Gönderilen bildirimler penceresi; açıkken yeniden basılırsa öne gelir. */
    __openMessages(canEdit) {
      if (this.__msgWin) {
        this.__msgWin.open();
        return;
      }
      const win = ankamon.ui.Dialog.window("Gönderilen bildirimler", 1120, { maximizable: true });
      win.setHeight(520);
      const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
      this.__delMsg = new qx.ui.form.Button("Seçilenleri sil").set({ enabled: false });
      this.__delMsg.addListener("execute", () => this.__deleteMessages(false));
      const delAll = new qx.ui.form.Button("Tümünü sil").set({ enabled: canEdit });
      delAll.addListener("execute", () => this.__deleteMessages(true));
      const refresh = new qx.ui.form.Button("Yenile");
      refresh.addListener("execute", () => this.load());
      [this.__delMsg, delAll, refresh].forEach(b => bar.add(b));
      win.add(bar);
      this.__msgTable = this.__page._createTable([
        { id: "time", label: "Zaman", width: 140 },
        { id: "rule", label: "Kural", width: 110 },
        { id: "device", label: "Cihaz", width: 140 },
        { id: "title", label: "Başlık", width: 260 },
        { id: "body", label: "Metin", width: 320 },
        { id: "status", label: "Durum", width: 100 }
      ], { prefsKey: "ntfy.messages.columns", filterable: true });
      this.__msgTable.getSelectionModel().setSelectionMode(qx.ui.table.selection.Model.MULTIPLE_INTERVAL_SELECTION);
      this.__msgTable.getSelectionModel().addListener("changeSelection", () =>
        this.__delMsg.setEnabled(canEdit && !this.__msgTable.getSelectionModel().isSelectionEmpty()));
      win.add(this.__msgTable, { flex: 1 });
      win.addListener("close", () => {
        this.__msgWin = null;
        this.__msgTable = null;
        this.__delMsg = null;
      });
      this.__msgWin = win;
      win.open();
      this.__renderMessages();
      this.load();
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
        await ankamon.io.Api.put("/ntfy/config", { server: "https://ntfy.sh", topic: (this.__topic.getValue() || "").trim() });
        ankamon.ui.Toast.show("Konu kaydedildi. Telefondaki ntfy uygulamasından bu konuya abone olun, sonra <b>Deneme gönder</b>.", { html: true });
        this.load();
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    async __test() {
      try {
        await ankamon.io.Api.put("/ntfy/config", { server: "https://ntfy.sh", topic: (this.__topic.getValue() || "").trim() });
        const id = (await ankamon.io.Api.post("/jobs", { type: "ntfy_test" })).id;
        for (let i = 0; i < 40; i++) {
          const job = (await ankamon.io.Api.get(`/jobs/${id}`)).job;
          if (!["queued", "running"].includes(job.status)) {
            if (job.status === "failed") {
              ankamon.ui.Dialog.alert("Gönderilemedi: " + qx.bom.String.escape(job.summary || ""));
            } else {
              ankamon.ui.Toast.show("Deneme bildirimi gönderildi.");
            }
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
      const style = new qx.ui.form.SelectBox();
      Object.entries(N.STYLES).forEach(([key, label]) => style.add(new qx.ui.form.ListItem(label, null, key)));
      style.setSelection([style.getSelectables(true).find(i => i.getModel() === (rule ? rule.style : "simple"))]);
      style.setToolTipText("Basit (varsayılan): cihaz, ne zaman, ölçüm ve tek satır öneri. Ayrıntılı: ayrıca ne demek olduğu, bakılacak yer ve kural adı." +
        "<br>Farkı örneklerle görmek için yanındaki <b>Farkı gör…</b> düğmesine basın.");
      const flags = new qx.ui.container.Composite(new qx.ui.layout.HBox(8, null));
      flags.add(enabled);
      flags.add(new qx.ui.core.Spacer(), { flex: 1 });
      flags.add(new qx.ui.basic.Label("Mesaj biçimi:").set({ alignY: "middle" }));
      flags.add(style);
      // Seçim listesinin yanında karşılaştırma (kullanıcı isteği 2026-12-23): bu kuralın gönderebileceği bütün mesajların
      // basit ve ayrıntılı örnekleri yan yana; yalnız ayrıntılıda olan satırlar işaretli. Pencereden biçim seçilebilir.
      const compare = new qx.ui.form.Button("Farkı gör…").set({
        toolTipText: "Bu kuralın gönderebileceği her mesajın Basit ve Ayrıntılı örneğini yan yana gösterir; ikisi arasında seçim yapabilirsiniz."
      });
      compare.addListener("execute", () => this.__compareStyles({
        style: style.getSelection()[0].getModel(),
        mode: mode.getSelection()[0].getModel(),
        kinds: kindList.getChecked(),
        ruleName: (name.getValue() || "").trim() || "Yeni kural",
        pick: key => style.setSelection([style.getSelectables(true).find(i => i.getModel() === key)])
      }));
      flags.add(compare);
      top.add(flags, { row: 4, column: 1 });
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
          max_per_hour: max.getValue(), enabled: enabled.getValue(), style: style.getSelection()[0].getModel(), all_devices: allDevices.getValue(),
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

    /**
     * «Basit / Ayrıntılı» karşılaştırma penceresi (kullanıcı isteği 2026-12-23). Örnekler sunucudan (NtfyApi samples — worker
     * gerçek biçimleyiciyle, uydurma bir cihazla üretir). Kural canlıysa seçili türlerin (hiçbiri seçili değilse hepsinin) anlık
     * bildirimleri ve mesai dışı toplu bildirimi, özetse özet bildirimi; «Bütün mesajlar» hepsini gösterir.
     * @param opts {Map} style, mode, kinds, ruleName, pick(style)
     */
    __compareStyles(opts) {
      const N = ankamon.ui.anomaly.Notifications;
      const samples = this.__data && this.__data.samples;
      if (!samples || !samples.live) {
        ankamon.ui.Dialog.alert("Örnek mesajlar henüz hazırlanmadı (Ankamon açıldıktan sonraki ilk dakika içinde hazırlanır). Biraz sonra yeniden deneyin.");
        return;
      }
      const esc = t => qx.bom.String.escape(String(t || ""));
      const token = samples.rule_token || "{{kural}}";
      const fill = t => String(t || "").split(token).join(opts.ruleName);
      const win = ankamon.ui.Dialog.window("Mesaj biçimi: Basit ile Ayrıntılı arasındaki fark", 1000);
      win.set({ height: 680 });
      const intro = new qx.ui.basic.Label(
        "<b>Basit</b>: telefonda bir bakışta okunur — başlıkta cihaz ve sorun, ardından yer, ne zaman ve ölçüm, tek satır öneri.<br>" +
        "<b>Ayrıntılı</b>: ayrıca sorunun ne demek olduğu, uzun öneri, Ankamon'da bakılacak yer ve kuralın adı yazılır." +
        " <span style='background:rgba(255,190,0,.28);padding:0 3px'>İşaretli satırlardaki bilgi</span> yalnız ayrıntılı biçimde vardır." +
        "<br><span style='opacity:.75'>Örnekler uydurma bir cihazla, gerçek bildirimi üreten kodla hazırlanmıştır.</span>")
        .set({ rich: true, wrap: true, allowGrowX: true, textColor: "text" });
      win.add(intro);
      const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      bar.add(new qx.ui.basic.Label("Gösterilen:"));
      const scope = new qx.ui.form.SelectBox();
      scope.add(new qx.ui.form.ListItem("Bu kuralın gönderebileceği mesajlar", null, "rule"));
      scope.add(new qx.ui.form.ListItem("Bütün mesaj türleri", null, "all"));
      bar.add(scope);
      bar.add(new qx.ui.core.Spacer(), { flex: 1 });
      const pickButtons = {};
      Object.entries(N.STYLES).forEach(([key, label]) => {
        const b = new qx.ui.form.Button(`${label} biçimi seç`);
        b.addListener("execute", () => {
          opts.pick(key);
          win.close();
        });
        pickButtons[key] = b;
        bar.add(b);
      });
      win.add(bar);
      // Sütun başlıkları: seçili biçim işaretli.
      const heads = new qx.ui.container.Composite(new qx.ui.layout.HBox(10));
      Object.entries(N.STYLES).forEach(([key, label]) => heads.add(new qx.ui.basic.Label(
        `<b>${label}</b>${key === opts.style ? " <span style='opacity:.75'>(şu an seçili)</span>" : ""}`)
        .set({ rich: true, textColor: "text", allowGrowX: true }), { flex: 1 }));
      win.add(heads);
      const list = new qx.ui.container.Composite(new qx.ui.layout.VBox(14)).set({ padding: [2, 4] });
      const scroll = new qx.ui.container.Scroll(list);
      win.add(scroll, { flex: 1 });

      // Bir örnek kartı: telefondaki bildirim gibi kalın başlık + satırlar; ayrıntılı kartta basitte olmayan satırlar işaretli.
      const card = (pair, other, mark) => {
        const lines = fill(pair[1]).split("\n");
        // Satır biçimleri iki biçimde farklı («Cihaz: …» / «… · …»): satır, BİLGİSİ basitte yoksa işaretlenir — «Etiket:» öneki
        // atılmış sözcüklerinin (3+ harf) çoğu basit metinde geçmiyorsa (ör. Ne demek, Bakılacak yer, Kural, tarih/saat).
        const words = t => String(t || "").toLocaleLowerCase("tr").split(/[\s·,;:()«»"'.]+/).filter(w => w.length >= 3);
        const pool = new Set(words(fill(other ? other[0] + "\n" + other[1] : "")));
        const extra = l => {
          const w = words(l.replace(/^[^:]{1,30}:\s*/, ""));
          return w.length > 0 && w.filter(x => pool.has(x)).length / w.length < 0.6;
        };
        const body = lines.map(l => {
          const html = esc(l) || "&nbsp;";
          return mark && l.trim() && extra(l) ? `<div style="background:rgba(255,190,0,.28);border-radius:3px;padding:0 3px">${html}</div>` : `<div style="padding:0 3px">${html}</div>`;
        }).join("");
        const text = fill(pair[0]) + "\n" + fill(pair[1]);
        const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(4)).set({
          padding: [8, 10], backgroundColor: "surface", allowGrowY: true,
          decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 8 })
        });
        box.add(new qx.ui.basic.Label(`<b>${esc(fill(pair[0]))}</b>${body}` +
          `<div style="opacity:.6;font-size:90%;margin-top:4px">${lines.length + 1} satır · ${[...text].length} karakter</div>`)
          .set({ rich: true, wrap: true, selectable: true, allowGrowX: true, textColor: "text" }));
        return box;
      };
      const section = (title, entry) => {
        if (!entry || !entry.simple || !entry.detailed) {
          return;
        }
        list.add(new qx.ui.basic.Label(`<b>${esc(title)}</b>`).set({ rich: true, textColor: "text" }));
        const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(10));
        row.add(card(entry.simple, entry.detailed, false), { flex: 1 });
        row.add(card(entry.detailed, entry.simple, true), { flex: 1 });
        list.add(row);
      };
      const render = () => {
        list.removeAll().forEach(w => w.dispose());
        const all = scope.getSelection()[0].getModel() === "all";
        const kinds = Object.keys(samples.live);
        const chosen = all || !opts.kinds.length ? kinds : kinds.filter(k => opts.kinds.includes(k));
        const live = all || opts.mode === "live";
        const label = k => (this.__data.kinds[k] && this.__data.kinds[k].label) || samples.live[k].label || k;
        if (live) {
          chosen.sort((a, b) => label(a).localeCompare(label(b), "tr")).forEach(k => section(`${label(k)} — anomali başlayınca`, samples.live[k]));
          if (all || !opts.kinds.length || opts.kinds.includes("after_hours_on")) {
            section(`${samples.after_hours_label || "Açık kalan cihaz"} — mesai dışında toplu bildirim (günde en çok 3)`, samples.after_hours);
          }
        }
        if (all || opts.mode === "summary") {
          section("Düzenli özet", samples.summary);
        }
        if (!list.getChildren().length) {
          list.add(new qx.ui.basic.Label("Bu kuralın seçimiyle gösterilecek örnek yok; «Bütün mesaj türleri»ni seçin.").set({ textColor: "app-muted" }));
        }
      };
      scope.addListener("changeSelection", render);
      render();
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [close]);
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
