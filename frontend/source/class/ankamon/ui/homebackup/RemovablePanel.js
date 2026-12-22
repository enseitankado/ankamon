/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Yedekle/Geri al ▸ Taşınabilir Disk (kullanıcı isteği 2026-12-22): seçilen istemcilere taşınabilir disk yedekleme servisi kurulur.
 * Servis (Linux: systemd «ankamon-tasinabilir», Windows: SYSTEM zamanlanmış görevi) bir USB/SD disk takılınca seçilen ölçütlere uyan
 * dosyaları önce istemcinin yerel geçici dizininde 7-Zip arşivine sıkıştırır, sonra hedefe (bu cihazın diski, başka bir Ankamon
 * cihazı, SSH/SFTP, Samba, FTP) yükler. Aynı disk seçilen süre (saat/gün/hafta/ay) içinde bir kez yedeklenir. Arşiv istenirse
 * parolalı (AES-256), dosya listesi de gizli olabilir. Devre dışı bırakınca istemcideki her şey silinir, istenirse alınmış yedekler de.
 * Görevler: removable_test / removable_install / removable_remove / removable_status (bkz. worker executor/removable_backup.py).
 * Kayıtlı ayar: GET /api/removable-backups (parolasız; parola kutusu boş bırakılırsa kayıtlı parola korunur).
 */
qx.Class.define("ankamon.ui.homebackup.RemovablePanel", {
  extend: qx.ui.container.Composite,

  statics: {
    PERIODS: [
      { value: "hour", label: "Saatte en çok bir kez" },
      { value: "day", label: "Günde en çok bir kez" },
      { value: "week", label: "Haftada en çok bir kez" },
      { value: "month", label: "Ayda en çok bir kez" }
    ],
    PERIOD_TEXT: { hour: "saatlik", day: "günlük", week: "haftalık", month: "aylık" },
    LEVELS: [
      { value: 1, label: "Hızlı (1)" },
      { value: 3, label: "Az (3)" },
      { value: 5, label: "Normal (5)" },
      { value: 7, label: "Yüksek (7)" },
      { value: 9, label: "En yüksek (9) — yavaş" }
    ],
    KINDS: [
      { value: "local", label: "Bu istemcinin diski" },
      { value: "device", label: "Başka bir Ankamon cihazı (SSH ile, hesap kendiliğinden açılır)" },
      { value: "ssh", label: "SSH / SFTP sunucusu" },
      { value: "smb", label: "Samba / Windows paylaşımı" },
      { value: "ftp", label: "FTP sunucusu" }
    ],
    DEFAULT_EXCLUDE: "System?Volume?Information $RECYCLE.BIN .Trash-* .Spotlight-V100 .fseventsd *.tmp ~$*",

    /** Ekranlar önizlemesindeki simgenin ve listedeki «Kurulu» notunun ipucu (bkz. DevicesApi removable_backup). */
    describe(rb) {
      if (!rb) {
        return "";
      }
      const t = rb.target || {};
      const where = {
        local: () => `bu cihazın diski (${t.path})`,
        ssh: () => `SFTP ${t.user || ""}@${t.device_name || t.host}:${t.path}`,
        smb: () => `Samba //${t.host}/${t.share}/${t.path || ""}`,
        ftp: () => `FTP${t.tls ? "S" : ""} ${t.host}/${t.path || ""}`
      }[t.kind];
      return `Taşınabilir disk yedekleme kurulu: ${ankamon.ui.homebackup.RemovablePanel.PERIOD_TEXT[rb.period] || ""}, ` +
        `hedef ${where ? where() : "?"}${rb.protect ? ", parolalı" : ""}`;
    }
  },

  /**
   * @param devices {Array} [{id, name, family}] çevrim içi cihazlar
   * @param selected {Array} başta işaretli cihaz kimlikleri
   */
  construct(devices, selected) {
    super(new qx.ui.layout.VBox(10));
    this.__devices = devices;
    this.__configs = {};
    this.__rows = {};
    const S = ankamon.ui.homebackup.RemovablePanel;
    const body = new qx.ui.container.Composite(new qx.ui.layout.HBox(10));

    const step1 = ankamon.ui.StepBox.create(1, "İstemcileri seç", "takılan diskleri yedeklenecek cihazlar");
    this.__deviceList = new ankamon.ui.homebackup.CheckColumn();
    step1.add(this.__deviceList, { flex: 1 });
    this.__info = new qx.ui.basic.Label("").set({ rich: true, wrap: true, selectable: true, allowGrowX: true, textColor: "app-muted" });
    step1.add(this.__info);
    this.__statusButton = new qx.ui.form.Button("Durumu oku (son yedekler, takılı diskler)").set({ enabled: false, allowGrowX: false });
    this.__statusButton.addListener("execute", () => this.__readStatus());
    step1.add(this.__statusButton);
    step1.setWidth(280);
    body.add(step1, { flex: 2 });

    const step2 = ankamon.ui.StepBox.create(2, "Yedekleme ayarı");
    const grid = new qx.ui.layout.Grid(10, 7);
    grid.setColumnFlex(1, 1);
    grid.setColumnAlign(0, "left", "middle");
    this.__form = new qx.ui.container.Composite(grid).set({ padding: [2, 8, 2, 2] });
    this.__row = 0;
    this.__build();
    step2.add(new qx.ui.container.Scroll(this.__form), { flex: 1 });
    step2.setWidth(520);
    body.add(step2, { flex: 3 });
    this.add(body, { flex: 1 });

    const step3 = ankamon.ui.StepBox.create(3, "Uygula");
    const head = step3.getChildren()[0];
    this.__note = new qx.ui.basic.Label("").set({ textColor: "app-muted", rich: true, wrap: true, alignY: "middle", marginLeft: 10 });
    head.add(this.__note, { flex: 1 });
    this.__test = new qx.ui.form.Button("Bağlantı ve yazma testi").set({ enabled: false });
    this.__test.addListener("execute", () => this.__submit("removable_test"));
    this.__install = new qx.ui.form.Button("Kaydet ve kur").set({ minWidth: 120, font: "bold", enabled: false });
    this.__install.addListener("execute", () => this.__submit("removable_install"));
    this.__remove = new qx.ui.form.Button("Devre dışı bırak…").set({ enabled: false, textColor: "app-danger" });
    this.__remove.addListener("execute", () => this.__disable());
    [this.__test, this.__install, this.__remove].forEach(b => head.add(b));
    this.add(step3);

    this.__deviceList.addListener("changeChecked", () => this.__chosenChanged());
    this.__deviceList.setItems(devices.map(b => ({ value: b.id, label: b.name, checked: selected.includes(b.id), side: "" })), "Çevrim içi cihaz yok.");
    this.__loadConfigs();
    this.__targetChanged();
    this.__protectChanged();
  },

  members: {
    __devices: null,
    __configs: null,
    __deviceList: null,
    __info: null,
    __statusButton: null,
    __form: null,
    __row: 0,
    __rows: null,
    __f: null,
    __note: null,
    __test: null,
    __install: null,
    __remove: null,
    __loadedFor: null,

    /** Satır: etiket + alan (+ sağda açıklama). Gizlenince etiketi de gizlenir. */
    __add(key, label, widget, hint) {
      const lab = new qx.ui.basic.Label(label);
      this.__form.add(lab, { row: this.__row, column: 0 });
      let cell = widget;
      if (hint) {
        // Kutu sabit genişlikte, açıklama kalan yeri alır (sarılır); kutu satır boyunca uzamaz.
        cell = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
        widget.set({ width: widget instanceof qx.ui.form.Spinner ? 110 : 230, allowGrowX: false, allowGrowY: false });
        cell.add(widget);
        cell.add(new qx.ui.basic.Label(hint).set({ textColor: "app-muted", rich: true, wrap: true, alignY: "middle" }), { flex: 1 });
      }
      this.__form.add(cell, { row: this.__row, column: 1 });
      this.__rows[key] = [lab, cell];
      this.__f[key] = widget;
      this.__row++;
      return widget;
    },

    __section(title) {
      this.__form.add(new qx.ui.basic.Label(title).set({ font: "bold", marginTop: this.__row ? 8 : 0 }), { row: this.__row, column: 0, colSpan: 2 });
      this.__row++;
    },

    __select(options, value) {
      const box = new qx.ui.form.SelectBox();
      options.forEach(o => {
        const item = new qx.ui.form.ListItem(o.label, null, o.value);
        box.add(item);
        if (o.value === value) {
          box.setSelection([item]);
        }
      });
      return box;
    },

    __show(key, visible) {
      (this.__rows[key] || []).forEach(w => w.setVisibility(visible ? "visible" : "excluded"));
    },

    __build() {
      const S = ankamon.ui.homebackup.RemovablePanel;
      this.__f = {};
      this.__section("Ne zaman");
      this.__add("period", "Sıklık", this.__select(S.PERIODS, "day"),
        "aynı disk bu süre içinde bir kez yedeklenir");

      this.__section("Neyi");
      this.__add("labels", "Disk etiketi", new qx.ui.form.TextField().set({ placeholder: "boş: bütün diskler — virgülle, ör. OGRENCI, ODEV" }));
      this.__add("max_disk_gb", "En büyük disk", new qx.ui.form.Spinner(0, 0, 100000), "GB — daha büyük diskler yedeklenmez (0: sınır yok)");
      this.__add("include", "Alınacak dosyalar", new qx.ui.form.TextField().set({ placeholder: "boş: hepsi — boşlukla ayrılmış desenler, ör. *.docx *.pdf Odevler/*" }));
      this.__add("exclude", "Alınmayacaklar", new qx.ui.form.TextField(S.DEFAULT_EXCLUDE));
      this.__add("max_file_mb", "En büyük dosya", new qx.ui.form.Spinner(0, 0, 10000000), "MB — daha büyük dosyalar atlanır (0: sınır yok)");

      this.__section("Arşiv");
      this.__add("level", "Sıkıştırma", this.__select(S.LEVELS, 5), "7-Zip (.7z)");
      this.__add("protect", "Parola", new qx.ui.form.CheckBox("Arşivi parolayla koru (AES-256)"));
      this.__add("password", "Arşiv parolası", new qx.ui.form.PasswordField());
      this.__add("password2", "Parola (tekrar)", new qx.ui.form.PasswordField());
      this.__add("hide_names", "", new qx.ui.form.CheckBox("Dosya listesini de şifrele (parolasız açılınca dosya adları da görünmez)"));
      this.__f.protect.addListener("changeValue", () => this.__protectChanged());

      this.__section("Nereye");
      this.__add("kind", "Hedef", this.__select(S.KINDS, "local"));
      const targets = new qx.ui.form.SelectBox();
      this.__devices.forEach(b => targets.add(new qx.ui.form.ListItem(b.name, null, b.id)));
      this.__add("device_id", "Hedef cihaz", targets);
      this.__add("host", "Sunucu", new qx.ui.form.TextField().set({ placeholder: "ad ya da IP adresi" }));
      this.__add("port", "Port", new qx.ui.form.Spinner(1, 22, 65535));
      this.__add("share", "Paylaşım adı", new qx.ui.form.TextField().set({ placeholder: "ör. Yedekler" }));
      this.__add("domain", "Etki alanı", new qx.ui.form.TextField().set({ placeholder: "gerekmiyorsa boş" }));
      this.__add("user", "Kullanıcı", new qx.ui.form.TextField());
      this.__add("tpassword", "Parola", new qx.ui.form.PasswordField());
      this.__add("tls", "", new qx.ui.form.CheckBox("Şifreli bağlantı (FTPS / TLS)"));
      this.__add("path", "Dizin", new qx.ui.form.TextField());
      this.__pathHint = new qx.ui.basic.Label("").set({ rich: true, wrap: true, textColor: "app-muted" });
      this.__form.add(this.__pathHint, { row: this.__row++, column: 0, colSpan: 2 });
      this.__f.kind.addListener("changeSelection", () => this.__targetChanged());
      this.__f.device_id.addListener("changeSelection", () => this.__targetChanged());
    },

    __pathHint: null,

    __val(key) {
      const w = this.__f[key];
      if (w instanceof qx.ui.form.SelectBox) {
        const item = w.getSelection()[0];
        return item ? item.getModel() : null;
      }
      const v = w.getValue();
      return typeof v === "string" ? v.trim() : v;
    },

    __set(key, value) {
      const w = this.__f[key];
      if (w instanceof qx.ui.form.SelectBox) {
        const item = w.getSelectables(true).find(i => i.getModel() === value);
        if (item) {
          w.setSelection([item]);
        }
      } else if (w instanceof qx.ui.form.CheckBox) {
        w.setValue(!!value);
      } else if (w instanceof qx.ui.form.Spinner) {
        w.setValue(Number(value) || 0);
      } else {
        w.setValue(value == null ? "" : String(value));
      }
    },

    __kind() {
      return this.__val("kind");
    },

    /** Seçili istemcilerin işletim sistemi ailesi (hepsi aynıysa), yoksa null. */
    __family() {
      const fams = [...new Set(this.__chosen().map(b => b.family || "linux"))];
      return fams.length === 1 ? fams[0] : null;
    },

    __targetFamily() {
      const d = this.__devices.find(b => b.id === this.__val("device_id"));
      return d ? d.family || "linux" : "linux";
    },

    __protectChanged() {
      const on = this.__f.protect.getValue();
      ["password", "password2", "hide_names"].forEach(k => this.__show(k, on));
    },

    __targetChanged() {
      const kind = this.__kind();
      const remote = kind !== "local";
      this.__show("device_id", kind === "device");
      ["host", "port", "user", "tpassword"].forEach(k => this.__show(k, remote && kind !== "device"));
      this.__show("share", kind === "smb");
      this.__show("domain", kind === "smb");
      this.__show("tls", kind === "ftp");
      const ports = { ssh: 22, smb: 445, ftp: 21 };
      if (ports[kind] && this.__lastKind !== kind && Object.values(ports).includes(this.__f.port.getValue())) {
        this.__f.port.setValue(ports[kind]);
      }
      this.__lastKind = kind;
      const win = (kind === "local" ? this.__family() : kind === "device" ? this.__targetFamily() : null) === "windows";
      const ph = {
        local: win ? "ör. D:\\UsbYedekleri" : "ör. /srv/usb-yedekleri",
        device: win ? "ör. D:\\UsbYedekleri (hedef cihazın diskinde)" : "ör. /srv/usb-yedekleri (hedef cihazın diskinde)",
        ssh: "ör. /yedek/usb (sunucudaki dizin)",
        smb: "paylaşım içindeki alt dizin; boş: paylaşımın kökü",
        ftp: "ör. usb/yedekler (oturumun başlangıç dizinine göre)"
      }[kind];
      this.__f.path.setPlaceholder(ph);
      this.__pathHint.setValue("Arşivler hedefte <b>&lt;dizin&gt;/&lt;istemci adı&gt;/</b> altına " +
        "<b>&lt;istemci&gt;_&lt;disk etiketi&gt;_&lt;disk no&gt;_&lt;YYYY-AA-GG_SS-DD&gt;.7z</b> adıyla yazılır; arşiv önce istemcinin " +
        "geçici dizininde (Linux /tmp, Windows C:\\Windows\\Temp) oluşturulur." +
        (kind === "device" ? "<br>Hedef cihazda yalnız SFTP ile bu dizine yazabilen <b>ankamonyedek</b> hesabı açılır (oturum açamaz)." : "") +
        (kind === "smb" || kind === "ftp" ? "<br>Linux istemcide gerekirse " + (kind === "smb" ? "smbclient" : "curl") +
          " paketi kurulur; devre dışı bırakınca kaldırılır." : ""));
    },

    __lastKind: null,

    __chosen() {
      const ids = this.__deviceList.getChecked();
      return this.__devices.filter(b => ids.includes(b.id));
    },

    async __loadConfigs() {
      try {
        const res = await ankamon.io.Api.get("/removable-backups");
        this.__configs = {};
        res.items.forEach(r => {
          this.__configs[r.device_id] = r;
        });
      } catch (e) {
        this.__configs = {};
      }
      if (this.isDisposed()) {
        return;
      }
      const S = ankamon.ui.homebackup.RemovablePanel;
      const checked = this.__deviceList.getChecked();
      this.__deviceList.setItems(this.__devices.map(b => {
        const c = this.__configs[b.id];
        return { value: b.id, label: b.name, checked: checked.includes(b.id), side: c ? "Kurulu · " + (S.PERIOD_TEXT[c.config.period] || "") : "" };
      }), "Çevrim içi cihaz yok.");
      this.__loadedFor = null;
      this.__chosenChanged();
    },

    __chosenChanged() {
      const chosen = this.__chosen();
      const installed = chosen.filter(b => this.__configs[b.id]);
      const n = chosen.length;
      this.__test.setEnabled(n > 0);
      this.__install.setEnabled(n > 0);
      this.__install.setLabel(n > 1 ? `Kaydet ve kur (${n} istemci)` : "Kaydet ve kur");
      this.__remove.setEnabled(installed.length > 0);
      this.__statusButton.setEnabled(installed.length > 0);
      // Formu kurulu ayarla doldur: seçimdeki ilk kurulu istemcinin ayarı (yalnız seçim değişince, yazılanı ezmemek için).
      const first = installed[0];
      const key = first ? first.id : null;
      if (key !== this.__loadedFor) {
        this.__loadedFor = key;
        if (first) {
          this.__fill(this.__configs[first.id].config);
        }
      }
      const lines = installed.map(b => {
        const c = this.__configs[b.id];
        return `<b>${qx.bom.String.escape(b.name)}</b>: ${qx.bom.String.escape(this.__describe(c.config))}` +
          ` <span style="opacity:.75">(${ankamon.util.Format.dateTime(c.updated_at * 1000)}${c.updated_by ? ", " + qx.bom.String.escape(c.updated_by) : ""})</span>`;
      });
      this.__info.setValue(lines.length ? "Kurulu: " + lines.join("<br>") : (n ? "Seçili istemcilerde kurulu değil." : ""));
      this.__note.setValue(n > 1 && installed.length && installed.length < n
        ? "Ayar bütün seçili istemcilere aynen uygulanır (kurulu olanlarınki güncellenir)."
        : installed.length ? "Değişiklik «Kaydet ve kur» ile istemciye gönderilir; parola kutusu boş kalırsa kayıtlı parola korunur." :
          "Önce «Bağlantı ve yazma testi» ile hedefi deneyin.");
      this.__targetChanged();
    },

    __describe(cfg) {
      const S = ankamon.ui.homebackup.RemovablePanel;
      return S.describe({ period: cfg.period, target: cfg.target, protect: cfg.archive && cfg.archive.protect })
        .replace(/^Taşınabilir disk yedekleme kurulu: /, "");
    },

    __fill(cfg) {
      const c = cfg.criteria || {};
      const a = cfg.archive || {};
      const t = cfg.target || {};
      this.__set("period", cfg.period || "day");
      this.__set("labels", c.labels);
      this.__set("max_disk_gb", c.max_disk_gb);
      this.__set("include", c.include);
      this.__set("exclude", c.exclude);
      this.__set("max_file_mb", c.max_file_mb);
      this.__set("level", a.level || 5);
      this.__set("protect", a.protect);
      this.__set("hide_names", a.hide_names);
      ["password", "password2", "tpassword"].forEach(k => this.__set(k, ""));
      this.__f.password.setPlaceholder(a.has_password ? "kayıtlı parola korunur" : "");
      this.__f.password2.setPlaceholder(a.has_password ? "kayıtlı parola korunur" : "");
      this.__set("kind", t.kind === "ssh" && t.device_id ? "device" : t.kind);
      if (t.device_id) {
        this.__set("device_id", t.device_id);
      }
      ["host", "share", "domain", "path"].forEach(k => this.__set(k, t[k]));
      this.__set("user", t.device_id ? "" : t.user);
      this.__set("port", t.port || { ssh: 22, smb: 445, ftp: 21 }[t.kind] || 22);
      this.__set("tls", t.tls);
      this.__f.tpassword.setPlaceholder(t.has_password ? "kayıtlı parola korunur" : "");
      this.__lastKind = this.__kind();
      this.__protectChanged();
      this.__targetChanged();
    },

    /** Formdan worker'ın beklediği ayar (bkz. executor/removable_backup.normalize); hata metni fırlatır. */
    __config() {
      const kind = this.__kind();
      const stored = this.__loadedFor ? this.__configs[this.__loadedFor].config : null;
      const protect = this.__val("protect");
      let password = this.__f.password.getValue() || "";
      if (protect) {
        if (password !== (this.__f.password2.getValue() || "")) {
          throw new Error("Arşiv parolası ile tekrarı aynı değil.");
        }
        if (!password && !(stored && stored.archive && stored.archive.has_password)) {
          throw new Error("Arşiv parolası girin.");
        }
        if (/["\x00-\x1f]/.test(password)) {
          throw new Error("Arşiv parolasında çift tırnak (\") kullanılamaz.");
        }
      }
      const path = this.__val("path");
      if (!path && ["local", "device", "ssh"].includes(kind)) {
        throw new Error("Hedef dizini girin.");
      }
      const target = { kind: kind === "device" ? "ssh" : kind, path };
      if (kind === "device") {
        target.device_id = this.__val("device_id");
        if (!target.device_id) {
          throw new Error("Hedef cihazı seçin.");
        }
        if (this.__deviceList.getChecked().includes(target.device_id)) {
          throw new Error("Hedef cihaz yedeklenen istemcilerden biri olamaz: o istemci için «Bu istemcinin diski» hedefini kullanın.");
        }
      } else if (kind !== "local") {
        Object.assign(target, { host: this.__val("host"), port: this.__val("port"), user: this.__val("user") });
        if (!target.host) {
          throw new Error("Hedef sunucunun adını ya da IP adresini girin.");
        }
        const tp = this.__f.tpassword.getValue() || "";
        // Boş parola + kayıtlı parola: null → worker kayıtlı parolayı kullanır (aynı sunucu ve kullanıcıysa).
        target.password = tp || (stored && stored.target && stored.target.has_password ? null : "");
        if (kind === "smb") {
          target.share = this.__val("share");
          target.domain = this.__val("domain");
          if (!target.share) {
            throw new Error("Samba paylaşım adını girin.");
          }
        }
        if (kind === "ftp") {
          target.tls = this.__val("tls");
        }
      }
      return {
        period: this.__val("period"),
        criteria: {
          labels: this.__val("labels"), include: this.__val("include"), exclude: this.__val("exclude"),
          max_file_mb: this.__val("max_file_mb"), max_disk_gb: this.__val("max_disk_gb")
        },
        archive: {
          level: this.__val("level"), protect, hide_names: protect && this.__val("hide_names"),
          password: protect ? (password || null) : ""
        },
        target
      };
    },

    __submit(type) {
      let config;
      try {
        config = this.__config();
      } catch (e) {
        ankamon.ui.Dialog.alert(qx.bom.String.escape(e.message), "Taşınabilir Disk");
        return;
      }
      const ids = this.__deviceList.getChecked();
      const title = type === "removable_test" ? "Taşınabilir disk — bağlantı ve yazma testi" : "Taşınabilir disk yedeklemesini kur";
      ankamon.ui.Jobs.show(ankamon.io.Api.post("/jobs", { type, config, device_ids: ids }).then(res => res.id),
        title + (ids.length > 1 ? ` (${ids.length} istemci)` : ""),
        { onDone: () => type === "removable_install" && !this.isDisposed() && this.__loadConfigs() });
    },

    async __disable() {
      const chosen = this.__chosen().filter(b => this.__configs[b.id]);
      if (!chosen.length) {
        return;
      }
      const names = chosen.map(b => qx.bom.String.escape(b.name)).join(", ");
      const win = ankamon.ui.Dialog.window("Taşınabilir disk yedeklemesini devre dışı bırak", 520);
      win.add(new qx.ui.basic.Label(
        `<b>${names}</b>: istemciden servis, program, ayar, anahtar, kayıtlar ve geçici dosyalar silinir; Ankamon'un kurduğu ` +
        "paketler kaldırılır, hedef cihaza açılan yedek hesabının bu istemciye ait yetkisi geri alınır. İstemci başlangıç durumuna döner."
      ).set({ rich: true, wrap: true }));
      // Hedef sonradan değiştiyse eski hedeflerdeki yedekler de silinir (istemcinin yedek listesi her yedeğin hedefini taşır).
      const del = new qx.ui.form.CheckBox("Bugüne kadar alınmış yedekleri de sil (hedef değiştiyse eski hedeflerdekiler dahil)");
      win.add(del);
      const confirm = new qx.ui.form.CheckBox("Evet, yedekler geri alınamaz biçimde silinsin").set({ visibility: "excluded", textColor: "app-danger", marginLeft: 20 });
      win.add(confirm);
      const ok = new qx.ui.form.Button("Devre dışı bırak").set({ textColor: "app-danger" });
      const sync = () => {
        confirm.setVisibility(del.getValue() ? "visible" : "excluded");
        ok.setEnabled(!del.getValue() || confirm.getValue());
        ok.setLabel(del.getValue() ? "Devre dışı bırak ve yedekleri sil" : "Devre dışı bırak");
      };
      del.addListener("changeValue", sync);
      confirm.addListener("changeValue", sync);
      const cancel = new qx.ui.form.Button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      ok.addListener("execute", () => {
        const deleteBackups = del.getValue();
        win.close();
        ankamon.ui.Jobs.show(
          ankamon.io.Api.post("/jobs", { type: "removable_remove", delete_backups: deleteBackups, device_ids: chosen.map(b => b.id) }).then(res => res.id),
          "Taşınabilir disk yedeklemesini kaldır" + (deleteBackups ? " (yedeklerle birlikte)" : ""),
          { onDone: () => !this.isDisposed() && this.__loadConfigs() });
      });
      ankamon.ui.Dialog.buttons(win, [cancel, ok]);
      sync();
      win.open();
    },

    /** «removable_status» görevi: istemcideki servisin durumu, takılı diskler, son yedekler ve kayıtlar. */
    async __readStatus() {
      const chosen = this.__chosen().filter(b => this.__configs[b.id]);
      if (!chosen.length) {
        return;
      }
      this.__statusButton.setEnabled(false);
      this.__info.setValue(ankamon.ui.JobSpinner.label("Durum okunuyor…"));
      try {
        const id = (await ankamon.io.Api.post("/jobs", { type: "removable_status", device_ids: chosen.map(b => b.id) })).id;
        let targets = [];
        for (let i = 0; i < 240; i++) {
          const res = await ankamon.io.Api.get(`/jobs/${id}`);
          targets = (res.job && res.job.targets) || [];
          if (targets.length && !targets.some(t => ["queued", "running"].includes(t.status))) {
            break;
          }
          await new Promise(r => setTimeout(r, 500));
        }
        if (this.isDisposed()) {
          return;
        }
        this.__info.setValue(targets.map(t => this.__statusHtml(t, chosen.find(b => b.id === t.device_id))).join("<hr>"));
      } catch (e) {
        if (!this.isDisposed()) {
          this.__info.setValue("Durum okunamadı: " + qx.bom.String.escape(e.message || String(e)));
        }
      }
      if (!this.isDisposed()) {
        this.__statusButton.setEnabled(true);
      }
    },

    __statusHtml(t, device) {
      const E = qx.bom.String.escape;
      const F = ankamon.util.Format;
      const name = `<b>${E(device ? device.name : t.device || "")}</b>`;
      let s;
      try {
        s = JSON.parse(t.output || "{}");
      } catch (e) {
        s = null;
      }
      if (t.status !== "ok" || !s) {
        return `${name}: durum okunamadı — ${E(String(t.output || t.status).slice(-300))}`;
      }
      const size = b => F.bytes(Number(b) || 0);
      const out = [`${name}: servis ${s.active === "active" ? "<span style='color:#2e7d32'>çalışıyor</span>" : "<span style='color:#c62828'>" + E(s.active || "?") + "</span>"}` +
        `, ${s.backup_count || 0} yedek (${size(s.backup_bytes)})`];
      const vols = s.volumes || [];
      out.push("Takılı taşınabilir disk: " + (vols.length ? vols.map(v => `${E(v.label || v.id)} (${E(v.fstype || "")}, ${size(v.size)})`).join(", ") : "yok"));
      (s.backups || []).slice(-5).reverse().forEach(b => {
        out.push(`• ${F.dateTime(b.t * 1000)} — ${E(b.label || b.disk)}: ${b.files} dosya, ${size(b.size)}`);
      });
      (s.log || []).filter(l => l.level === "err").slice(-3).forEach(l => {
        out.push(`<span style="color:#c62828">${F.dateTime(l.t * 1000)} ${E(l.msg)}</span>`);
      });
      return out.join("<br>");
    }
  }
});
