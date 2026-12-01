/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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
 * Sağlık ▸ Antivirüs (kullanıcı isteği 2026-12-01; backend AntivirusApi, worker ankamon/antivirus).
 *
 * Üstte motor ve imza durumu (imza yaşı eskiyse uyarı rengi) ile düğmeler; ortada taramalar (sürenler ve bitenler, canlı
 * ilerleme), altta bulgular. Taramada bir satır seçilince bulgular o taramanınkiyle sınırlanır. Cihazdaki tarama bu ekrandan
 * bağımsız sürer. Sonuç dili: "temiz" yerine "zararlı bulunmadı" (motor her zararlıyı tanımaz).
 */
qx.Class.define("ankamon.ui.health.Antivirus", {
  extend: qx.ui.tabview.Page,

  /** @param page {ankamon.page.Anomalies} */
  construct(page) {
    super("Antivirüs");
    this.setUserData("key", "antivirus");
    this.__page = page;
    this.setLayout(new qx.ui.layout.VBox(6));
    this.setPadding(8);

    this.__state = new qx.ui.basic.Label("").set({ rich: true, wrap: true, allowGrowX: true });
    this.add(this.__state);
    const bar = new qx.ui.container.Composite(new qx.ui.layout.Flow(6, 4));
    const button = (label, feature, hint, handler) => {
      const b = new qx.ui.form.Button(label).set({ toolTipText: hint, paddingLeft: 9, paddingRight: 9, font: "small" });
      b.addListener("execute", handler, this);
      if (feature === "admin" ? page.isAntivirusAdmin() : page.canAntivirus(feature)) {
        bar.add(b);
      }
      return b;
    };
    button("Tarama başlat…", "antivirus.scan", "Cihaz seçip dizin ya da tam tarama başlatın", this.__start);
    this.__pause = button("Duraklat", "antivirus.scan", "Seçili taramayı duraklatır; kaldığı dosyadan sürdürülür", () => this.__control("pause"));
    this.__resume = button("Sürdür", "antivirus.scan", "Duraklatılmış taramayı sürdürür", () => this.__control("resume"));
    this.__cancel = button("İptal", "antivirus.scan", "Seçili taramayı iptal eder", () => this.__control("cancel"));
    this.__level = button("Kaynak kullanımı…", "antivirus.scan", "Süren taramanın kaynak kademesi; hemen uygulanır", () =>
      ankamon.ui.antivirus.ScanDialog.changeLevel(this.__activeSelected(), () => this.refresh()));
    this.__detail = button("Ayrıntı", "antivirus", "Seçili taramanın bütün bilgileri ve taranamayan dosyalar", this.__showDetail);
    this.__remove = button("Kaydı sil", "antivirus.quarantine", "Bitmiş taramanın kaydını (dosya yollarıyla) siler", this.__deleteScan);
    button("İmzaları güncelle", "antivirus.scan", "ClamAV imzalarını şimdi denetler ve indirir", () => this.__call(() => ankamon.io.Api.post("/antivirus/update")));
    button("Cihazdan kaldır…", "antivirus.scan", "Cihazlara dağıtılmış motoru ve imzaları kaldırır", this.__uninstall);
    button("Ayarlar…", "admin", "Eş zamanlı tarama, merkezi sınırlar, karar süresi, referans cihaz", () =>
      ankamon.ui.antivirus.ScanDialog.settings(this.__data.settings, () => this.refresh()));
    button("Referans taraması", "admin", "Referans cihazın sistem dosyalarını şimdi tarar ve özet havuzunu besler", () =>
      this.__call(() => ankamon.io.Api.post("/antivirus/reference")));
    this.add(bar);

    const split = new qx.ui.splitpane.Pane("vertical");
    this.add(split, { flex: 1 });
    this.__scanColumns = [
      { id: "device", label: "Cihaz", width: "3*", minWidth: 120 },
      { id: "status", label: "Durum", width: "2*", minWidth: 90 },
      { id: "result", label: "Sonuç", width: "3*", minWidth: 130 },
      { id: "what", label: "Kapsam", width: "3*", minWidth: 110 },
      { id: "progress", label: "İlerleme", width: "3*", minWidth: 130 },
      { id: "area", label: "Şu an", width: "3*", minWidth: 110 },
      { id: "engine", label: "Yer", width: "1*", minWidth: 80, hint: "Taramanın yapıldığı yer: Merkezde (Ankamon), Cihazda ya da Defender" },
      { id: "level", label: "Kaynak", width: "2*", minWidth: 90, hint: "Kaynak kademesi; ders ya da açık oturum nedeniyle düşürüldüyse nedeni yazar" },
      { id: "skipped", label: "Taranamayan", width: "2*", minWidth: 90, hint: "100 MB üstü, parolalı arşiv, sınır aşımı ve okuma hatası toplamı (ayrıntıda ayrı ayrı)" },
      { id: "pool", label: "Havuzdan", width: "1*", minWidth: 70, hidden: true, hint: "Özeti Ankamon'un doğruladığı içerikle aynı olduğundan yeniden taranmayan sistem dosyaları" },
      { id: "sig", label: "İmza", width: "2*", minWidth: 80, hidden: true },
      { id: "started", label: "Başlama", width: "2*", minWidth: 110 },
      { id: "by", label: "Başlatan", width: "2*", minWidth: 80 },
      { id: "note", label: "Not", width: "4*", minWidth: 120 }
    ];
    this.__scanTable = page._createTable(this.__scanColumns, { prefsKey: "health.antivirus.scans.columns", persistSort: true });
    this.__scanFilters = page._addColumnFilters(this.__scanTable, this.__scanColumns, () => this.__applyScans(),
      { rows: () => (this.__scanRows || []).map(r => r.cells), persist: true });
    this.__fit(this.__scanTable, this.__scanColumns);
    this.__scanTable.getSelectionModel().setSelectionMode(qx.ui.table.selection.Model.MULTIPLE_INTERVAL_SELECTION);
    this.__paint(this.__scanTable, 2, { "Sürüyor": "#1a73e8", "Hata": "#c5221f", "Yarım": "#e37400", "Cihaz kapandı": "#e37400" });
    this.__paintFound(this.__scanTable, 3);
    this.__scanTable.getSelectionModel().addListener("changeSelection", () => {
      this.__applyFindings();
      this.__syncButtons();
    });
    this.__scanTable.addListener("cellDbltap", () => this.__showDetail());
    split.add(this.__scanTable, 3);

    const bottom = new qx.ui.container.Composite(new qx.ui.layout.VBox(4)).set({ paddingTop: 4 });
    const fbar = new qx.ui.container.Composite(new qx.ui.layout.Flow(6, 4));
    this.__findingTitle = new qx.ui.basic.Label("").set({ rich: true, alignY: "middle", padding: [4, 8, 0, 0] });
    fbar.add(this.__findingTitle);
    this.__findingButtons = {};
    if (page.canAntivirus("antivirus.quarantine")) {
      [["quarantine", "Karantinaya al…", "Dosyayı cihazda karantinaya taşır (geri alınabilir)"], ["restore", "Geri yükle…", "Karantinadaki dosyayı eski yerine koyar"],
        ["ignore", "Yok say", "Bulguyu yanlış alarm sayar; dosyaya dokunulmaz"], ["unignore", "Yok saymayı kaldır", "Bulguyu yeniden bildirir"]].forEach(([op, label, hint]) => {
        const b = new qx.ui.form.Button(label).set({ toolTipText: hint, enabled: false, paddingLeft: 9, paddingRight: 9, font: "small" });
        b.addListener("execute", () => this.__decide(op));
        this.__findingButtons[op] = b;
        fbar.add(b);
      });
    }
    this.__where = new qx.ui.form.Button("Hangi cihazlarda?").set({ enabled: false, paddingLeft: 9, paddingRight: 9, font: "small", toolTipText: "Aynı içeriğin bulunduğu cihazlar (özet kayıtlarından)" });
    this.__where.addListener("execute", this.__showWhere, this);
    fbar.add(this.__where);
    bottom.add(fbar);
    this.__findingColumns = [
      { id: "device", label: "Cihaz", width: "2*", minWidth: 110 },
      { id: "status", label: "Karar", width: "2*", minWidth: 100 },
      { id: "signature", label: "Zararlı", width: "3*", minWidth: 130 },
      { id: "path", label: "Dosya", width: "5*", minWidth: 180 },
      { id: "area", label: "Alan", width: "1*", minWidth: 70 },
      { id: "others", label: "Başka cihaz", width: "1*", minWidth: 80, hint: "Aynı içeriğin görüldüğü başka cihaz sayısı" },
      { id: "size", label: "Boyut", width: "1*", minWidth: 70 },
      { id: "seen", label: "Görüldü", width: "2*", minWidth: 110 },
      { id: "by", label: "Karar veren", width: "2*", minWidth: 80 },
      { id: "note", label: "Not", width: "3*", minWidth: 100 }
    ];
    this.__findingTable = page._createTable(this.__findingColumns, { prefsKey: "health.antivirus.findings.columns" });
    this.__findingFilters = page._addColumnFilters(this.__findingTable, this.__findingColumns, () => this.__applyFindings(),
      { rows: () => (this.__findingRows || []).map(r => r.cells) });
    this.__fit(this.__findingTable, this.__findingColumns);
    this.__paint(this.__findingTable, 2, { "Karar bekliyor": "#c5221f", "Karantinada": "#1e8e3e", "Karantinaya alınıyor": "#e37400" });
    this.__findingTable.getSelectionModel().addListener("changeSelection", () => this.__syncButtons());
    this.__findingTable.addListener("cellDbltap", () => {
      const f = this.__finding();
      if (f) {
        const F = ankamon.ui.health.Antivirus.FINDING;
        ankamon.ui.anomaly.RowDetail.open(f.signature, [["Cihaz", f.device], ["Dosya", f.path], ["Zararlı", f.signature], ["Karar", F[f.status]],
          ["Alan", f.area === "system" ? "Sistem" : "Kullanıcı"], ["Sistem paketine ait", f.package ? "Evet" : "Hayır"], ["SHA-256", f.sha256],
          ["Boyut", f.size ? ankamon.util.Format.bytes(f.size) : ""], ["İlk görülme", ankamon.util.Format.dateTime(f.first_seen_at * 1000)],
          ["Son görülme", ankamon.util.Format.dateTime(f.last_seen_at * 1000)], ["Karar veren", f.decided_by], ["Not", f.status_note]]);
      }
    });
    bottom.add(this.__findingTable, { flex: 1 });
    split.add(bottom, 2);

    this.__timer = new qx.event.Timer(4000);
    this.__timer.addListener("interval", () => this.isSeeable() && this.refresh(true));
    this.addListener("appear", () => {
      this.refresh(true);
      this.__timer.start();
    });
    this.addListener("disappear", () => this.__timer.stop());
    this.__syncButtons();
  },

  statics: {
    FINDING: { reported: "Karar bekliyor", ignored: "Yok sayıldı", quarantining: "Karantinaya alınıyor", quarantined: "Karantinada",
      restoring: "Geri yükleniyor", restored: "Geri yüklendi", gone: "Dosya yok" },
    ACTIVE: ["queued", "running", "paused", "device_off"],
    SKIP: { big: "100 MB üstü", encrypted: "Parolalı arşiv", limit: "Tarama sınırı aşıldı", error: "Okuma hatası" }
  },

  destruct() {
    this.__timer.stop();
    this.__timer.dispose();
  },

  members: {
    __page: null,
    __data: null,
    __scanRows: null,
    __shownScans: null,
    __findingRows: null,
    __shownFindings: null,
    __busy: false,

    async refresh(quiet) {
      if (this.__busy || this.isDisposed()) {
        return;
      }
      this.__busy = true;
      try {
        const data = await ankamon.io.Api.get("/antivirus");
        if (!this.isDisposed()) {
          this.__setData(data);
        }
      } catch (e) {
        if (!quiet) {
          ankamon.ui.Dialog.error(e);
        }
      } finally {
        this.__busy = false;
      }
    },

    async __call(fn) {
      try {
        await fn();
        await this.refresh();
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    /** Sütunların en küçük genişliği (oransal genişlik bunun altına inmez). */
    __fit(table, columns) {
      const behavior = table.getTableColumnModel().getBehavior();
      const offset = table.getUserData("offset") || 1;
      columns.forEach((c, i) => behavior.setMinWidth(i + offset, c.minWidth));
    },

    __paint(table, column, colors) {
      const r = new qx.ui.table.cellrenderer.Conditional();
      Object.entries(colors).forEach(([text, color]) => r.addRegex(`^${text}`, null, color, null, "bold"));
      table.getTableColumnModel().setDataCellRenderer(column, r);
    },

    __paintFound(table, column) {
      const r = new qx.ui.table.cellrenderer.Conditional();
      r.addRegex("^[0-9]+ zararlı", null, "#c5221f", null, "bold");
      table.getTableColumnModel().setDataCellRenderer(column, r);
    },

    __setData(data) {
      const D = ankamon.ui.antivirus.ScanDialog;
      const F = ankamon.util.Format;
      const num = n => Number(n || 0).toLocaleString("tr-TR");
      this.__data = data;
      this.__showState();
      const levels = D.LEVELS;
      this.__scanRows = data.scans.map(s => {
        const active = ankamon.ui.health.Antivirus.ACTIVE.includes(s.status);
        const skipped = s.skipped_big + s.skipped_encrypted + s.skipped_limit + s.skipped_error;
        const status = D.STATUS[s.status] + (s.control && active ? " (" + ({ pause: "duraklatılıyor", cancel: "iptal ediliyor", resume: "sürdürülüyor" })[s.control] + ")" : "");
        const result = s.found ? `${s.found} zararlı` : s.status === "done" ? "Zararlı bulunmadı" : s.status === "partial" ? "Bulunmadı (yarım)" : "";
        const pct = s.files_total ? Math.min(100, Math.floor(s.files_done * 100 / s.files_total)) : 0;
        const progress = s.files_total ? `%${pct} · ${num(s.files_done)} / ${num(s.files_total)}` : active ? s.phase : "";
        const eff = active && s.level_effective && s.level_effective !== s.level;
        const what = s.kind === "dir" ? s.paths.join(", ") : s.kind === "full" ? "Cihazın tamamı" : "Referans (sistem dosyaları)";
        const cells = [s.id, s.device, status, result, what, progress,
          s.status === "running" ? [s.area || s.phase, s.current_path].filter(Boolean).join(" · ") : "", s.engine === "auto" && !active ? "" : D.ENGINES[s.engine],
          levels[s.level] + (eff ? ` → ${levels[s.level_effective]} (${s.level_reason})` : ""), skipped || "", s.pool_hits ? num(s.pool_hits) : "",
          s.sig_version, F.dateTime((s.started_at || s.created_at) * 1000), s.created_by_name, s.note];
        return { scan: s, cells };
      });
      this.__findingRows = data.findings.map(f => ({ finding: f, cells: [f.id, f.device, ankamon.ui.health.Antivirus.FINDING[f.status], f.signature, f.path,
        f.area === "system" ? (f.package ? "Sistem (paket)" : "Sistem") : "Kullanıcı", f.other_devices || "", f.size ? F.bytes(f.size) : "",
        F.dateTime(f.last_seen_at * 1000), f.decided_by, f.status_note] }));
      this.__applyScans();
      this.__applyFindings();
    },

    __showState() {
      const s = this.__data.state;
      const esc = qx.bom.String.escape;
      const age = s.sig_built_at ? Math.floor((this.__data.now - s.sig_built_at) / 86400) : null;
      const old = age === null || age >= this.__data.settings.sig_warn_days;
      const parts = [`<b>ClamAV ${esc(s.engine_version || "?")}</b>`,
        age === null ? `<span style="color:#c5221f;font-weight:bold">İmza yok${s.update_running ? " — indiriliyor…" : ""}</span>`
          : `<span style="${old ? "color:#c5221f;font-weight:bold" : ""}">İmza ${esc(s.sig_version)} · ${age === 0 ? "bugün" : age + " günlük"}${old ? " — eski!" : ""}</span>` +
            (s.update_running ? " (güncelleniyor…)" : "")];
      if (s.update_error) {
        parts.push(`<span style="color:#c5221f">${esc(s.update_error)}</span>`);
      }
      parts.push(s.device_bundle ? "Cihaz motoru hazır" : "Cihaz motoru yok (yalnız merkezi tarama)");
      parts.push("Merkezi motor " + esc(s.central_state));
      parts.push(`Özet havuzu ${Number(s.pool_valid).toLocaleString("tr-TR")} geçerli` + (s.pool_recheck ? `, ${Number(s.pool_recheck).toLocaleString("tr-TR")} yeniden taranacak` : ""));
      this.__state.setValue(parts.join(" &nbsp;·&nbsp; "));
      this.__state.setToolTipText("Motor zararlıların hepsini tanımaz (2022 ölçümünde yaklaşık %60): «zararlı bulunmadı» sonucu cihazın temiz olduğunu " +
        "kanıtlamaz. Özetleri cihaz hesaplar; tamamen ele geçirilmiş bir cihaz yanlış bilgi verebilir.");
    },

    __match(columns, fields, cells) {
      const B = ankamon.page.Base;
      return columns.every((c, i) => {
        const text = (fields[c.id].getValue() || "").trim();
        return !text || B.filterMatch(cells[i + 1], text, c.choiceOf);
      });
    },

    __keep(table, rows) {
      const ids = new Set(this.__page._selectedIds(table));
      const model = table.getTableModel();
      model.setData(rows.map(r => r.cells));
      const sel = table.getSelectionModel();
      if (ids.size) {
        sel.setBatchMode(true);
        sel.resetSelection();
        for (let row = 0; row < model.getRowCount(); row++) {
          if (ids.has(model.getValue(0, row))) {
            sel.addSelectionInterval(row, row);
          }
        }
        sel.setBatchMode(false);
      }
    },

    __applyScans() {
      if (!this.__scanRows) {
        return;
      }
      this.__keep(this.__scanTable, this.__scanRows.filter(r => this.__match(this.__scanColumns, this.__scanFilters, r.cells)));
      this.__syncButtons();
    },

    __applyFindings() {
      if (!this.__findingRows) {
        return;
      }
      const scan = this.__scan();
      const rows = this.__findingRows.filter(r => (!scan || r.finding.scan_id === scan.id) && this.__match(this.__findingColumns, this.__findingFilters, r.cells));
      this.__findingTitle.setValue(`<b>Bulgular</b> (${rows.length})` + (scan ? ` — ${qx.bom.String.escape(scan.device)}, seçili tarama` : ""));
      this.__keep(this.__findingTable, rows);
      this.__syncButtons();
    },

    __selectedScans() {
      const ids = new Set(this.__page._selectedIds(this.__scanTable));
      return (this.__scanRows || []).map(r => r.scan).filter(s => ids.has(s.id));
    },

    __scan() {
      return this.__selectedScans()[0] || null;
    },

    __activeSelected() {
      return this.__selectedScans().filter(s => ankamon.ui.health.Antivirus.ACTIVE.includes(s.status));
    },

    __finding() {
      const id = this.__page._selectedIds(this.__findingTable)[0];
      const row = (this.__findingRows || []).find(r => r.finding.id === id);
      return row ? row.finding : null;
    },

    __syncButtons() {
      const active = this.__activeSelected();
      const scan = this.__scan();
      this.__pause.setEnabled(active.some(s => s.status !== "paused"));
      this.__resume.setEnabled(active.some(s => s.status === "paused"));
      this.__cancel.setEnabled(active.length > 0);
      this.__level.setEnabled(active.length > 0);
      this.__detail.setEnabled(!!scan);
      this.__remove.setEnabled(!!scan && active.length === 0);
      const f = this.__findingTable ? this.__finding() : null;
      const allowed = { quarantine: ["reported", "ignored", "restored"], restore: ["quarantined"], ignore: ["reported", "restored"], unignore: ["ignored"] };
      Object.entries(this.__findingButtons || {}).forEach(([op, b]) => b.setEnabled(!!f && allowed[op].includes(f.status)));
      if (this.__where) {
        this.__where.setEnabled(!!f && !!f.sha256);
      }
    },

    async __start() {
      try {
        const devices = (await ankamon.io.Api.get("/devices")).devices;
        const picked = await this.__pick(devices, "Tarama yapılacak cihazlar", "Devam");
        if (picked.length) {
          ankamon.ui.antivirus.ScanDialog.open(picked, { onStarted: () => this.refresh() });
        }
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    /** Aranabilir cihaz seçme penceresi. @return {Promise<Array>} */
    __pick(devices, caption, okLabel) {
      return new Promise(resolve => {
        const win = ankamon.ui.Dialog.window(caption, 460);
        const search = new qx.ui.form.TextField().set({ placeholder: "Cihaz ara…", liveUpdate: true });
        ankamon.ui.table.ActiveFilterTint.attach(search);
        win.add(search);
        const list = new qx.ui.container.Composite(new qx.ui.layout.VBox(0));
        win.add(new qx.ui.container.Scroll(list).set({ height: 320 }), { flex: 1 });
        const name = d => d.label || d.hostname || d.ip || d.device || "#" + d.id;
        const checks = devices.slice().sort((a, b) => name(a).localeCompare(name(b), "tr", { numeric: true })).map(d => {
          const c = new qx.ui.form.CheckBox(name(d) + (d.online === false ? "  (kapalı)" : ""));
          c.setUserData("device", d);
          c.setUserData("text", `${name(d)} ${d.hostname || ""} ${d.ip || ""}`.toLocaleLowerCase("tr"));
          list.add(c);
          return c;
        });
        search.addListener("changeValue", e => {
          const t = (e.getData() || "").trim().toLocaleLowerCase("tr");
          checks.forEach(c => c.setVisibility(!t || c.getUserData("text").includes(t) ? "visible" : "excluded"));
        });
        let answer = [];
        const all = new qx.ui.form.Button("Görünenleri seç");
        all.addListener("execute", () => checks.forEach(c => c.getVisibility() === "visible" && c.setValue(true)));
        const ok = new qx.ui.form.Button(okLabel);
        ok.addListener("execute", () => {
          answer = checks.filter(c => c.getValue()).map(c => c.getUserData("device"));
          if (!answer.length) {
            ankamon.ui.Dialog.alert("En az bir cihaz seçin.");
            return;
          }
          win.close();
        });
        win.addListener("close", () => resolve(answer));
        ankamon.ui.Dialog.buttons(win, [all, ok]);
        win.open();
      });
    },

    async __control(op) {
      const scans = this.__activeSelected().filter(s => (op === "resume" ? s.status === "paused" : op === "pause" ? s.status !== "paused" : true));
      if (!scans.length || (op === "cancel" && !(await ankamon.ui.Dialog.confirm(`${scans.length} tarama iptal edilsin mi? Kaldığı yer silinir.`, "İptal et")))) {
        return;
      }
      this.__call(async () => {
        for (const s of scans) {
          await ankamon.io.Api.post(`/antivirus/scans/${s.id}/control`, { op });
        }
      });
    },

    async __showDetail() {
      const s = this.__scan();
      if (!s) {
        return;
      }
      try {
        const r = await ankamon.io.Api.get("/antivirus/scans/" + s.id);
        const D = ankamon.ui.antivirus.ScanDialog;
        const F = ankamon.util.Format;
        const x = r.scan;
        const S = ankamon.ui.health.Antivirus.SKIP;
        const skip = Object.keys(S).map(k => `${S[k]}: ${x["skipped_" + k]}`).join(" · ");
        const at = t => (t ? F.dateTime(t * 1000) : "");
        ankamon.ui.anomaly.RowDetail.open(`Antivirüs taraması #${x.id} — ${x.device}`, [["Durum", D.STATUS[x.status]], ["Sonuç", x.found ? `${x.found} zararlı bulundu` :
          x.status === "done" ? "Zararlı bulunmadı" : ""], ["Kapsam", x.kind === "dir" ? x.paths.join("\n") : D.KINDS[x.kind]],
        ["Yer", `${D.ENGINES[x.engine]}${x.engine_reason ? " — " + x.engine_reason : ""}`], ["Motor / imza", `${x.engine_version} / ${x.sig_version}`],
        ["Kaynak", D.LEVELS[x.level] + (x.level_effective && x.level_effective !== x.level ? ` → ${D.LEVELS[x.level_effective]} (${x.level_reason})` : "")],
        ["İlerleme", `${x.files_done} / ${x.files_total} dosya, ${F.bytes(x.bytes_done)}`], ["Özet havuzundan", x.pool_hits], ["Taranamayan", skip],
        ["Aşama", [x.phase, x.area].filter(Boolean).join(" · ")], ["Şu anki dosya", x.current_path], ["Not", x.note], ["Başlatan", x.created_by_name],
        ["Sıraya alınma", at(x.created_at)], ["Başlama", at(x.started_at)], ["Son haber", at(x.heartbeat_at)], ["Bitiş", at(x.finished_at)],
        ["Taranamayan dosyalar", r.unscanned.map(u => `${S[u.reason]}: ${u.path}${u.detail ? " (" + u.detail + ")" : ""}`).join("\n")]]);
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    async __deleteScan() {
      const s = this.__scan();
      if (s && await ankamon.ui.Dialog.confirm("Tarama kaydı silinsin mi? Bulgular listede kalır.", "Sil")) {
        this.__call(() => ankamon.io.Api.del("/antivirus/scans/" + s.id));
      }
    },

    async __decide(op) {
      const f = this.__finding();
      if (!f) {
        return;
      }
      const esc = qx.bom.String.escape;
      const body = { op };
      if (op === "quarantine") {
        let text = `<b>${esc(f.device)}</b><br><code>${esc(f.path)}</code><br>karantinaya alınsın mı? Dosya cihazda taşınır; sonra geri yüklenebilir.`;
        if (f.package) {
          text += "<br><br><b style='color:#c5221f'>Bu dosya bir sistem paketine ait.</b> Yanlış alarmsa karantina cihazı açılmaz ya da kullanılamaz " +
            "hâle getirebilir. Önce «Hangi cihazlarda?» ile bakın.";
          body.confirm_package = true;
        }
        if (!(await ankamon.ui.Dialog.confirm(text, "Karantinaya al"))) {
          return;
        }
      } else if (op === "restore" && !(await ankamon.ui.Dialog.confirm(`Zararlı olarak bulunan dosya eski yerine konsun mu?<br><code>${esc(f.path)}</code>`, "Geri yükle"))) {
        return;
      }
      this.__call(() => ankamon.io.Api.post("/antivirus/findings/" + f.id, body));
    },

    async __showWhere() {
      const f = this.__finding();
      try {
        const r = await ankamon.io.Api.get(`/antivirus/findings/${f.id}/devices`);
        const F = ankamon.ui.health.Antivirus.FINDING;
        ankamon.ui.anomaly.RowDetail.open("Aynı içeriğin bulunduğu cihazlar", [["Zararlı", f.signature], ["SHA-256", r.sha256],
          ["Cihazlar", r.devices.map(d => `${d.device} — ${d.status === "inventory" ? "özet envanterinde var (taranınca bulgu olur)" : F[d.status]}` +
            (d.path ? ` — ${d.path}` : "")).join("\n")], ["Not", "Yalnız sistem dosyalarının özetleri cihaz envanterinde tutulur; kullanıcı dosyaları ancak taranınca görülür."]]);
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    async __uninstall() {
      const list = (this.__data.engines || []).filter(e => e.bundle_version).map(e => ({ id: e.device_id, label: e.device }));
      if (!list.length) {
        ankamon.ui.Dialog.alert("Motorun dağıtıldığı cihaz yok.");
        return;
      }
      const picked = await this.__pick(list, "Motoru cihazdan kaldır", "Kaldır");
      if (picked.length) {
        this.__call(() => ankamon.io.Api.post("/antivirus/uninstall", { device_ids: picked.map(d => d.id) }));
      }
    }
  }
});
