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
 * Sağlık ▸ Bildirimler: seçilen bilgisayarlar ve anomali türleri için telefona ntfy bildirimi (bkz. worker tasks/ntfy_notify.py).
 * Üstte konu kutusu (öneri: kuruluş adının baş harfleri + kodun son 3 karakteri + rastgele 2 karakter) ve bildirimlerin gidip
 * gitmediği, altında araç çubuğuyla kurallar; gönderilen bildirimler araç çubuğundaki düğmenin penceresindedir (kullanıcı isteği
 * 2026-12-11). Konu adını bilen herkes bildirimleri okuyabilir: uyarı konu kutusunun ipucundadır. Kural penceresi:
 * NotifyRuleWindow. Görünüm öteki sayfalarla aynı parçalardan (SectionCard, AssetToolbar) kurulur (kullanıcı isteği 2026-12-29).
 */
qx.Class.define("ankamon.ui.anomaly.Notifications", {
  extend: qx.ui.tabview.Page,

  /** @param page {ankamon.page.Anomalies} */
  construct(page) {
    super("Bildirimler");
    this.setUserData("key", "notifications");
    this.__page = page;
    this.setLayout(new qx.ui.layout.VBox(6));
    this.setPadding([10, 10, 8, 10]);
    // Düzenleme Bildirimler'in «Yönetir»i (anomalies.notify.manage — kullanıcı isteği 2026-12-10); anomalies.notify yalnız görür.
    const canEdit = this.__canEdit = page._can("anomalies.notify.manage");

    // Tek satır (kullanıcı isteği 2026-12-20): konu kutusu + Öner / Kaydet / Deneme gönder solda, Yardım (resimli anlatım) satırın
    // en sağında. Sunucu sabit ntfy.sh. Adın altında bildirimlerin gidip gitmediği yazar.
    const card = this.__card = new ankamon.ui.SectionCard({ icon: "bell", title: "Bildirim konusu", text: "Yükleniyor…" });
    this.__topic = new qx.ui.form.TextField("").set({ placeholder: "ör. afl456k7", width: 220, liveUpdate: true, enabled: canEdit,
      toolTipText: ankamon.ui.anomaly.Notifications.TOPIC_WARNING });
    card.addToHead(this.__topic);
    const suggest = new qx.ui.form.Button("Öner").set({ enabled: canEdit, toolTipText: "Ayarlar ▸ Kuruluş'taki adın baş harfleri, kodun son 3 " +
      "karakteri ve rastgele 2 karakterden kısa bir konu adı üretir (ör. afl456k7)." });
    suggest.addListener("execute", () => this.__suggest());
    this.__saveBtn = new qx.ui.form.Button("Kaydet").set({ enabled: false });
    this.__saveBtn.addListener("execute", () => this.__saveConfig());
    this.__testBtn = new qx.ui.form.Button("Deneme gönder").set({ enabled: false,
      toolTipText: "Konuyu kaydeder ve telefona bir deneme bildirimi gönderir." });
    this.__testBtn.addListener("execute", () => this.__test());
    this.__topic.addListener("changeValue", () => this.__syncTopic());
    [suggest, this.__saveBtn, this.__testBtn].forEach(b => card.addToHead(b));
    const help = new qx.ui.form.Button("Yardım").set({ toolTipText: "Nasıl kullanılır? Resimli anlatım." });
    help.addListener("execute", () => ankamon.ui.anomaly.NotifyHelp.open());
    card.addToHead(help);
    this.add(card);

    // Araç çubuğu ve kurallar birlikte, konu kartıyla aynı çerçevede (kullanıcı isteği 2026-12-30).
    const rules = ankamon.ui.SectionCard.frame(new qx.ui.container.Composite(new qx.ui.layout.VBox(10))).set({ padding: [12, 14] });
    const bar = ankamon.ui.network.AssetToolbar.bar().set({ margin: 0 });
    const tool = (icon, label, tip, handler) => bar.addTool({ icon, label, tip, handler });
    tool("plus", "Yeni kural", "Hangi cihazlardaki hangi sorunların telefona bildirileceğini seçin", () => this.__edit(null)).setEnabled(canEdit);
    this.__editBtn = tool("edit", "Düzenle", "Seçili kuralı düzenler (satıra çift tıklamak da aynı)", () => this.__edit(this.__selectedRule()));
    this.__delBtn = tool("trash", "Sil", "Seçili kuralı siler", () => this.__deleteRule(this.__selectedRule()));
    [this.__editBtn, this.__delBtn].forEach(b => b.setEnabled(false));
    bar.addSeparator();
    tool("messages", "Gönderilenler", "Telefona gönderilmiş bildirimlerin kaydı ayrı pencerede açılır", () => this.__openMessages(canEdit));
    bar.addSeparator();
    this.__count = bar.addControl(new qx.ui.basic.Label(""));
    rules.add(bar);
    // Birden çok bilgisayar/tür seçiliyse hücrede sayı, adların tamamı hücre ipucunda (kullanıcı isteği 2026-11-26).
    const ruleColumns = [
      { id: "name", label: "Kural", width: 150 },
      { id: "devices", label: "Bilgisayarlar", width: 130, cellHint: row => this.__ruleHint(row[0], "devices") },
      { id: "kinds", label: "Anomali türleri", cellHint: row => this.__ruleHint(row[0], "kinds") },
      { id: "mode", label: "Gönderim", width: 145 },
      { id: "style", label: "Mesaj", width: 70 },
      { id: "interval", label: "Sıklık / sınır", width: 115, hint: "Anomali başlayınca gönderilenlerde: aynı bilgisayar ve tür için en çok ne kadar sık. Düzenli özette: özetin sıklığı." },
      { id: "max", label: "Saatte en çok", width: 115 },
      { id: "on", label: "Durum", width: 70 }
    ];
    this.__ruleTable = page._createTable(ruleColumns, { prefsKey: "ntfy.rules.columns", filterable: true });
    // Kapalı kuralın satırı sönük (Zamanlanmış görevler'deki gibi), Durum hücresi renkli.
    const isOff = row => !!((this.__data && this.__data.rules) || []).find(r => r.id === row[0] && !r.enabled);
    this.__ruleTable.setDataRowRenderer(new ankamon.ui.system.ScheduleRowRenderer(() => false, isOff));
    ankamon.ui.anomaly.Notifications.colorStatus(this.__ruleTable, "on", { "^Açık$": "ok" });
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
    this.__stack = new qx.ui.container.Stack();
    this.__stack.add(this.__ruleTable);
    this.__stack.add(this.__buildEmpty());
    rules.add(this.__stack, { flex: 1 });
    this.add(rules, { flex: 1 });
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

    /** Durum sütununun rengi: {düzenli ifade: ok | warn | bad}; tema değişince yenilenir. */
    colorStatus(table, columnId, map) {
      const S = ankamon.theme.SemanticColor;
      const renderer = new qx.ui.table.cellrenderer.Conditional();
      Object.entries(map).forEach(([regex, role]) => renderer.addRegex(regex, null, S.live(role), null, "bold"));
      table.getTableColumnModel().setDataCellRenderer(table.getTableModel().getColumnIndexById(columnId), renderer);
      S.onThemeChange(table, () => table.updateContent());
    },

    /** "15 dakikada bir", "1 saatte bir", "1 günde bir": ek, birime göre. */
    every(n) {
      if (n < 60) {
        return `${n} dakikada bir`;
      }
      return n < 1440 ? `${n / 60} saatte bir` : `${n / 1440} günde bir`;
    },

    intervalText(mode, n) {
      if (mode === "live") {
        return n ? this.every(n) : "Sınır yok";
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
    __canEdit: false,
    __card: null,
    __topic: null,
    __saveBtn: null,
    __testBtn: null,
    __count: null,
    __stack: null,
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
        this.__syncTopic();
        this.__render();
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    /** Hiç kural yokken tablonun yerinde: ne eksik ve nasıl tamamlanır. */
    __buildEmpty() {
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(12, "middle"));
      box.add(new qx.ui.basic.Label('<div style="text-align:center"><div style="font-size:16px;font-weight:600;margin-bottom:6px">Henüz kural yok</div>' +
        "Telefona bildirim gitmesi için en az bir kural gerekir.<br>Kuralda hangi cihazlardaki hangi sorunların bildirileceğini seçersiniz.</div>")
        .set({ rich: true, textColor: "text", alignX: "center" }));
      const add = new qx.ui.form.Button("Yeni kural").set({ alignX: "center", allowGrowX: false, padding: [6, 18], enabled: this.__canEdit });
      add.addListener("execute", () => this.__edit(null));
      box.add(add);
      return box;
    },

    /** Kaydet yalnız konu değiştiyse, Deneme yalnız konu yazılıysa açık. */
    __syncTopic() {
      const topic = (this.__topic.getValue() || "").trim();
      this.__saveBtn.setEnabled(this.__canEdit && !!this.__data && topic !== (this.__data.config.topic || ""));
      this.__testBtn.setEnabled(this.__canEdit && !!topic);
    },

    /** Konunun altındaki satır: bildirim gidiyor mu, gitmiyorsa neden. */
    __renderState() {
      const d = this.__data;
      const on = d.rules.filter(r => r.enabled).length;
      const last = d.messages[0];
      const when = last && ankamon.util.Format.dateTime(last.sent_at * 1000);
      const [text, tone] = !d.config.topic ? ["Konu kaydedilmedi, bildirim gönderilmiyor", "warn"]
        : !on ? [d.rules.length ? "Açık kural yok, bildirim gönderilmiyor" : "Kural yok, bildirim gönderilmiyor", "warn"]
          : !last ? ["Henüz bildirim gönderilmedi", "info"]
            : last.status === "ok" ? ["Son bildirim: " + when, "ok"] : ["Son bildirim gönderilemedi: " + when, "bad"];
      this.__card.setText(text, tone);
      this.__count.setValue(d.rules.length ? `${d.rules.length} kural, ${on} açık` : "Kural yok");
      this.__stack.setSelection([this.__stack.getChildren()[d.rules.length ? 0 : 1]]);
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
      const d = this.__data;
      this.__ruleTable.getTableModel().setData(d.rules.map(r => [
        r.id, r.name, this.__ruleCell(r, "devices"), this.__ruleCell(r, "kinds"),
        N.MODES[r.mode][0], N.STYLES[r.style] || N.STYLES.simple, N.intervalText(r.mode, r.interval_minutes), r.max_per_hour, r.enabled ? "Açık" : "Kapalı"
      ]));
      this.__renderState();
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
      const bar = ankamon.ui.network.AssetToolbar.bar().set({ margin: 0 });
      this.__delMsg = bar.addTool({ icon: "trash", label: "Seçilenleri sil", tip: "Seçili kayıtları siler (Ctrl ve Shift ile çoklu seçim)",
        handler: () => this.__deleteMessages(false) });
      this.__delMsg.setEnabled(false);
      bar.addTool({ icon: "broom", label: "Tümünü sil", tip: "Gönderilen bütün bildirimlerin kaydını siler", handler: () => this.__deleteMessages(true) })
        .setEnabled(canEdit);
      win.add(bar);
      this.__msgTable = this.__page._createTable([
        { id: "time", label: "Zaman", width: 140 },
        { id: "rule", label: "Kural", width: 110 },
        { id: "device", label: "Cihaz", width: 140 },
        { id: "title", label: "Başlık", width: 260 },
        { id: "body", label: "Metin", width: 320 },
        { id: "status", label: "Durum", width: 100 }
      ], { prefsKey: "ntfy.messages.columns", filterable: true });
      ankamon.ui.anomaly.Notifications.colorStatus(this.__msgTable, "status", { "^Gönderildi$": "ok", "^Hata": "bad" });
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
      ankamon.ui.anomaly.NotifyRuleWindow.open({
        rule, preset, data: this.__data, devices: this.__devices,
        compare: opts => this.__compareStyles(opts), saved: () => this.load()
      });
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
      const tint = ankamon.theme.SemanticColor.tint("warn", 0.25);
      const token = samples.rule_token || "{{kural}}";
      const fill = t => String(t || "").split(token).join(opts.ruleName);
      const win = ankamon.ui.Dialog.window("Mesaj biçimi: Basit ile Ayrıntılı arasındaki fark", 1000);
      win.set({ height: 680 });
      const intro = new qx.ui.basic.Label(
        "<b>Basit</b>: telefonda bir bakışta okunur — başlıkta cihaz ve sorun, ardından yer, ne zaman ve ölçüm, tek satır öneri.<br>" +
        "<b>Ayrıntılı</b>: ayrıca sorunun ne demek olduğu, uzun öneri, Ankamon'da bakılacak yer ve kuralın adı yazılır." +
        ` <span style='background:${tint};padding:0 3px'>İşaretli satırlardaki bilgi</span> yalnız ayrıntılı biçimde vardır.` +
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
          return mark && l.trim() && extra(l) ? `<div style="background:${tint};border-radius:3px;padding:0 3px">${html}</div>` : `<div style="padding:0 3px">${html}</div>`;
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
