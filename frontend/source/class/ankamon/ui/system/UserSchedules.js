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
 * Sistem ▸ Zamanlanmış görevler'in "Görevler" ve "Sonuçlar" bölümleri (kullanıcı isteği 2026-11-13; API SchedulesApi,
 * worker tasks/user_schedules.py):
 *   - Görevler: kullanıcı tanımlı zamanlamalar ve sistem görevleri — Yeni / Düzenle (çift tık); işaretlenen görevlere topluca
 *     Şimdi çalıştır / Etkinleştir / Durdur / Sil (işaret yoksa seçili satır). Sistem görevleri (Ankamon'un varsayılan
 *     zamanlamaları, veritabanı bakımı ve rutin yedekler) farklı satır rengiyle, yalnız ankamon hesabı değiştirir; silinemez
 *     (durdurulabilir), adı değişmez (kullanıcı isteği 2026-12-12). Etkin olmayan görevin satırı sönük/italik çizilir;
 *     «Sistem görevlerini gizle» (iki bölümde ortak, varsayılan açık) onları ve sonuçlarını gizler (kullanıcı isteği
 *     2026-12-11).
 *   - Sonuçlar: zamanlanmış görevlerin her çalıştırması ve Ankamon'un kendi otomatik görevleri (ör. haftalık otomatik
 *     SSH denetimi) — cihaz başına başarılı/hatalı/ulaşılamadı sayıları; çift tık görev çıktısını açar (ui.Jobs),
 *     SSH denetimi ve anomali taraması sonuçları ayrıca Sağlık ▸ Denetle'de (sağ menü) — olağan yerlerine de yansır.
 *
 * Yetki (kullanıcı isteği 2026-12-10): "system.schedules" görür, "system.schedules.manage" yeni görev ekler; var olan
 * görevin değiştirilip değiştirilemeyeceği satır başına sunucudan gelir (SchedulesApi editable — görevin işini yapma yetkisi,
 * varlık kapsamı). Değiştirilemeyen görev çift tıkla yalnız görüntülenir.
 */
qx.Class.define("ankamon.ui.system.UserSchedules", {
  extend: qx.core.Object,

  /** @param page {ankamon.page.Base} tablo yardımcıları */
  construct(page) {
    super();
    this.__page = page;
    this.tasks = this.__buildTasks();
    this.results = this.__buildResults();
  },

  statics: {
    /** users.ui_prefs: «Sistem görevlerini gizle» (yoksa açık). */
    HIDE_PREF: "system.schedules.hideSystem"
  },

  members: {
    BUILTIN_HINT: "Bu satır farklı renkte çünkü bir sistem görevi: görevi bir kullanıcı değil Ankamon'un kendisi oluşturdu. " +
      "Yalnız ankamon hesabı değiştirebilir.",
    /** @type {qx.ui.container.Composite} Görevler bölmesi */
    tasks: null,
    /** @type {qx.ui.container.Composite} Sonuçlar bölmesi */
    results: null,
    __page: null,
    __table: null,
    __runs: null,
    __schedules: null,
    __systemTasks: null,
    __runsData: null,
    __ntfyReady: false,
    __types: null,
    __serverTypes: null,
    __buttons: null,
    __timer: null,
    __canManage: false,
    __rows: null,
    __byKey: null,
    __hideBoxes: null,
    __busy: false,

    __hideSystem() {
      return (this.__page._user.ui_prefs || {})[ankamon.ui.system.UserSchedules.HIDE_PREF] !== false;
    },

    /** İki bölümdeki «Sistem görevlerini gizle» kutusu aynı tercihi gösterir. */
    __hideBox() {
      const box = new qx.ui.form.CheckBox("Sistem görevlerini gizle").set({ value: this.__hideSystem(),
        toolTipText: "Ankamon'un kendi görevlerini (varsayılan zamanlamalar, veritabanı bakımı, rutin yedekler) ve sonuçlarını gizler" });
      (this.__hideBoxes || (this.__hideBoxes = [])).push(box);
      box.addListener("changeValue", e => {
        const hide = !!e.getData();
        if (hide === this.__hideSystem()) {
          return;
        }
        ankamon.page.Base.savePref(this.__page._user, ankamon.ui.system.UserSchedules.HIDE_PREF, hide ? null : false);
        this.__hideBoxes.forEach(other => other.setValue(hide));
        this.__fill();
      });
      return box;
    },

    __buildTasks() {
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
      // Simgeli araç çubuğu (kullanıcı isteği 2026-12-23): düz düğme satırı pencerenin sol kenarına dayanıyordu.
      const bar = ankamon.ui.network.AssetToolbar.bar();
      const B = (icon, label, fn, tip) => {
        const b = bar.addTool({ icon, label, tip, handler: () => fn() });
        b.setUserData("tip", tip || null);
        return b;
      };
      this.__buttons = {
        add: B("plus", "Yeni görev", () => this.__edit(null), "Hazır komut, serbest komut, uzak bağlantı denetimi, anomali taraması… zamanla"),
        edit: B("edit", "Düzenle", () => this.__edit(this.__selected()), "Seçili görevi düzenler (satıra çift tıklamak da aynı)"),
        run: B("play", "Şimdi çalıştır", () => this.__runNow(), "İşaretli görevleri (yoksa seçili satırı) zamanlamasına dokunmadan bir kez çalıştırır"),
        enable: B("check", "Etkinleştir", () => this.__setEnabled(true), "İşaretli görevlerin (yoksa seçili satırın) zamanlamasını açar"),
        stop: B("pause", "Durdur", () => this.__setEnabled(false), "İşaretli görevlerin (yoksa seçili satırın) zamanlamasını durdurur"),
        del: B("trash", "Sil", () => this.__delete(), "İşaretli görevleri (yoksa seçili satırı) siler")
      };
      bar.addSeparator();
      bar.addControl(this.__hideBox());
      box.add(bar);
      this.__table = this.__page._createTable([
        { id: "name", label: "Görev", width: 260 },
        { id: "creator", label: "Oluşturan", width: 130 },
        { id: "type", label: "Tür", width: 150 },
        { id: "what", label: "Ayrıntı", width: 220 },
        { id: "target", label: "Hedef", width: 200 },
        { id: "when", label: "Zaman", width: 210 },
        { id: "next", label: "Sonraki", width: 140 },
        { id: "last", label: "Son çalışma", width: 140 },
        { id: "result", label: "Son sonuç", width: 170 },
        { id: "state", label: "Durum", width: 80 },
        { id: "notify", label: "Bildirim", width: 70 }
      ], { prefsKey: "system.userSchedules.columns", checkable: true, filterable: true });
      const builtin = row => !!((this.__byKey || {})[row[0]] || {}).builtin;
      // Etkin olmayan görevin satırı sönük/italik (kullanıcı isteği 2026-12-12); sistem görevi satırı ayrı renkte.
      const off = row => ((this.__byKey || {})[row[0]] || {}).enabled === false;
      this.__table.setDataRowRenderer(new ankamon.ui.system.ScheduleRowRenderer(builtin, off));
      const model = this.__table.getTableModel();
      const columns = [];
      for (let col = 2; col < model.getColumnCount(); col++) {
        columns.push({ id: model.getColumnId(col), cellHint: row => (builtin(row) ? this.BUILTIN_HINT : null) });
      }
      ankamon.page.Base.setCellHints(this.__table, columns);
      // Tarih sütunları zamana göre sıralanır (hücre «gg.aa.yyyy ss:dd:sn» metni; metin olarak sıralanınca önce gün sıralanıyordu).
      const task = row => (this.__byKey || {})[row[0]] || {};
      this.__sortByTime(model, "next", row => task(row).next_run_at);
      this.__sortByTime(model, "last", row => task(row).last_run_at);
      this.__table.getSelectionModel().addListener("changeSelection", () => this.__sync());
      model.addListener("dataChanged", () => this.__sync()); // onay kutuları
      this.__table.addListener("cellDbltap", e => {
        if (e.getColumn() !== 1) {
          this.__edit(this.__selected());
        }
      });
      box.add(this.__table, { flex: 1 });
      this.__sync();
      return box;
    },

    __buildResults() {
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
      const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      bar.add(new qx.ui.basic.Label("Zamanlanmış görevlerin ve Ankamon'un otomatik görevlerinin son 30 günlük çalıştırmaları. " +
        "Çift tık: görev çıktısı. Uzak bağlantı denetimi ve anomali taraması sonuçları Sağlık ekranlarına da yansır (sağ menü ▸ Sağlık ▸ Denetle).")
        .set({ rich: true, wrap: true, textColor: "app-muted", allowGrowX: true }), { flex: 1 });
      bar.add(this.__hideBox());
      box.add(bar);
      this.__runs = this.__page._createTable([
        { id: "time", label: "Zaman", width: 140 },
        { id: "name", label: "Görev", width: 230 },
        { id: "source", label: "Kaynak", width: 150 },
        { id: "type", label: "Tür", width: 140 },
        { id: "status", label: "Durum", width: 100 },
        { id: "devices", label: "Cihaz", width: 60 },
        { id: "ok", label: "Başarılı", width: 70 },
        { id: "bad", label: "Hatalı", width: 60 },
        { id: "unreach", label: "Ulaşılamadı", width: 85 },
        { id: "summary", label: "Özet" }
      ], { prefsKey: "system.scheduleRuns.columns", filterable: true });
      // Zaman sütunu çalıştırmanın zamanına göre sıralanır (kullanıcı bildirimi 2026-12-21: Cihaz'a göre sıralayıp sonra Zaman'a
      // göre sıralayınca yeni tarihli sonuçlar başa gelmiyordu — hücre «gg.aa.yyyy ss:dd:sn» metniydi, metin olarak sıralanınca önce
      // gün karşılaştırılıyor, 30.11 21.12'nin önüne geçiyordu; ilk açılışta sunucunun sırası eşit günlerde korunduğundan doğru görünüyordu).
      this.__sortByTime(this.__runs.getTableModel(), "time", row => ((this.__runsData || [])[row[0]] || {}).fired_at);
      this.__runs.addListener("cellDbltap", () => this.__openRun(this.__selectedRun()));
      this.__runs.addListener("cellContextmenu", e => this.__runMenu(e.getRow()));
      box.add(this.__runs, { flex: 1 });
      return box;
    },

    async load() {
      const [d] = await Promise.all([ankamon.io.Api.get("/schedules"), ankamon.ui.devices.Platforms.load().catch(() => {})]);
      this.__types = d.types;
      this.__serverTypes = d.server_types || []; // cihazda değil Ankamon sunucusunda çalışan türler (hedefsiz)
      const ext = this.__extTypes = d.ext_types || {}; // eklentilerin zamanlanabilen görev türleri (yalnız ad; ör. av_scan)
      this.__extHints = d.ext_hints || {}; // eklenti türlerinin açıklamaları (formu olmayan sunucu görevinde gösterilir)
      // Harici araç güncelleme görevleri (Core\ExternalToolUpdates): yalnız ankamon hesabına gelir, ona da işaretli gösterilir.
      // Başka hesaplara bu türler hiç gelmez (liste, sonuçlar, görev kayıtları — süzgeç sunucudadır).
      this.__ownerOnly = d.owner_only_types || [];
      this.__schedules = d.schedules;
      this.__systemTasks = d.system_tasks || [];
      this.__runsData = d.runs;
      this.__ntfyReady = !!d.ntfy_ready; // Sağlık ▸ Bildirimler'de konu tanımlı (görev bitince bildirim)
      this.__canManage = d.can_manage !== false;
      this.__fill();
      // Bekleyen hesap/elle çalıştırma varsa kısa süre sonra yeniden okunur (worker ≤10 sn).
      const pending = d.schedules.some(s => s.run_requested || (s.enabled && !s.next_run_at && s.repeat !== "when_online" && s.repeat !== "spread"));
      if (pending && !this.__timer) {
        this.__timer = qx.event.Timer.once(() => {
          this.__timer = null;
          if (this.tasks.isSeeable() || this.results.isSeeable()) {
            this.load().catch(() => {});
          }
        }, this, 4000);
      }
    },

    /**
     * Tarih sütununu hücre metni yerine zamana göre sıralatır. @param model {qx.ui.table.model.Simple} @param id {String} sütun
     * @param epochOf {Function} (satır) → epoch saniye | null (boş tarih artan sırada başta, azalan sırada sonda)
     */
    __sortByTime(model, id, epochOf) {
      const at = row => Number(epochOf(row)) || 0;
      model.setSortMethods(model.getColumnIndexById(id), {
        ascending: (a, b) => at(a) - at(b),
        descending: (a, b) => at(b) - at(a)
      });
    },

    /** Okunan veriyi iki grid'e yazar (veri gelince ve «Sistem görevlerini gizle» değişince). */
    __fill() {
      if (!this.__schedules) {
        return;
      }
      const F = ankamon.util.Format;
      const types = this.__types;
      const ext = this.__extTypes || {};
      const hide = this.__hideSystem();
      const at = sec => (sec ? F.dateTime(sec * 1000) : "");
      const checked = new Set((this.__rows || []).filter(r => r[1]).map(r => r[0]));
      this.__byKey = {};
      const rows = [];
      const add = (item, cells) => {
        this.__byKey[item.key] = item;
        if (!(hide && item.builtin)) {
          rows.push([item.key, checked.has(item.key)].concat(cells));
        }
      };
      this.__schedules.forEach(s => {
        s.key = String(s.id);
        add(s, [
          s.name, s.builtin ? "Ankamon (varsayılan)" : s.created_by || "(silinmiş hesap)",
          types[s.job_type] || ext[s.job_type] || s.job_type, this.__what(s),
          s.target_mode === "none" ? "Ankamon" : s.target_mode === "all_online" ? (s.job_type === "wol_upkeep" ? "Çevrimiçi bütün yönetilebilir cihazlar" : "Çevrimiçi bütün cihazlar") +
              this.__osNote(s)
            : `${s.device_ids.length} cihaz: ${s.device_names || ""}`,
          this.__when(s), s.run_requested ? "şimdi (elle)…" : !s.enabled ? "—" : s.repeat === "when_online"
            ? `cihaz çevrimiçi olunca (${s.device_ids.length - (s.fired_device_ids || []).length} bekliyor)`
            : s.repeat === "spread" ? "gün içinde, rastgele sırayla"
            : s.next_run_at ? at(s.next_run_at) : "hesaplanıyor…",
          at(s.last_run_at), s.last_status ? F.jobStatus(s.last_status) + (s.last_summary ? " · " + s.last_summary : "") : "",
          s.enabled ? "Etkin" : "Durdu", s.notify ? "Bitince" : ""
        ]);
      });
      this.__systemTasks.forEach(t => {
        t.builtin = true;
        t.system = true;
        add(t, [
          t.name, "Ankamon (varsayılan)", t.kind === "backup" ? "Yedekleme" : "Veritabanı bakımı", t.detail, "Ankamon",
          this.__systemWhen(t), t.enabled ? at(t.next_run_at) : "—", at(t.last_run_at),
          t.running ? "Çalışıyor…" : t.last_ok === null ? "" : (t.last_ok ? "Başarılı" : "Hatalı") +
            (t.last_summary ? " · " + t.last_summary : ""),
          t.enabled ? "Etkin" : "Durdu", ""
        ]);
      });
      this.__rows = rows;
      this.__table.getTableModel().setData(rows);
      this.__fitNameColumn(rows);

      const typeName = r => r.system_key && !r.system_key.startsWith("spread:") ? (r.system_key.startsWith("backup:") ? "Yedekleme" : "Veritabanı bakımı")
        : types[r.type] || ext[r.type] || { diagnose: "Uzak bağlantı denetimi (tam)", anomaly_scan: "Anomali taraması" }[r.type] ||
          r.type || "";
      const source = r => r.source === "auto" ? "Ankamon (otomatik)" : r.system_key && !r.system_key.startsWith("spread:") ? (r.manual ? "Sistem (elle)" : "Sistem")
        : r.manual ? "Zamanlanmış (elle)" : "Zamanlanmış";
      const status = r => r.job_id ? F.jobStatus(r.status)
        : r.system_status ? (r.system_status === "ok" ? "Başarılı" : "Hatalı") : "çalışmadı";
      this.__runs.getTableModel().setData(this.__runsData.map((r, i) => [
        i, at(r.fired_at), r.source === "auto" ? r.title : r.name, source(r), typeName(r), status(r),
        r.job_id ? Number(r.targets) : 0, Number(r.ok || 0), Number(r.failed || 0), Number(r.unreachable || 0),
        r.note || r.summary || ""
      ]).filter(row => !(hide && this.__runsData[row[0]].system)));
      this.__sync();
    },

    /** Görev sütunu en uzun görev adını kırpmayacak kadar geniş (en çok 520 px; kullanıcı isteği 2026-12-12). */
    __fitNameColumn(rows) {
      const longest = rows.reduce((n, r) => Math.max(n, String(r[2]).length), 0);
      this.__table.getTableColumnModel().getBehavior().setWidth(2, Math.min(520, Math.max(220, Math.round(longest * 7.4) + 30)));
    },

    __systemWhen(t) {
      if (t.time_of_day) {
        return `${this.__daysText(t.weekdays || [1, 2, 3, 4, 5, 6, 7])} ${t.time_of_day}`;
      }
      const m = t.every_minutes;
      return "Her " + (m % 1440 === 0 ? `${m / 1440} gün` : m % 60 === 0 ? `${m / 60} saat` : `${m} dk`);
    },

    /** Kısa ayrıntı: hazır işlemin adı, komutun ilk satırı, anomali türü sayısı. */
    __what(s) {
      const r = s.job_request || {};
      if (s.job_type === "action") {
        return s.job_title;
      }
      if (s.job_type === "command") {
        const c = r.commands || {};
        return (c.linux || c.windows || c.macos || r.command || "").split("\n")[0].slice(0, 80);
      }
      if (s.job_type === "anomaly_scan") {
        return `${(r.kinds || []).length} denetim`;
      }
      if (s.job_type === "wol_upkeep") {
        return "Önce BIOS, sonra işletim sistemi; yeni eklenen cihazda hemen";
      }
      if ((this.__ownerOnly || []).includes(s.job_type)) {
        return "Harici araç güncellemesi · yalnız ankamon hesabı görür";
      }
      // Eklenti türünün başlığını eklentinin kendisi verir (Core\JobTypes spec — ör. "…: tam").
      return this.__types && !this.__types[s.job_type] ? s.job_title || "" : "";
    },

    /** İşletim sistemi süzgeci olan «çevrimiçi bütün cihazlar» hedefinin eki: " (Linux, Windows)". */
    __osNote(s) {
      const P = ankamon.ui.devices.Platforms;
      return (s.target_os || []).length ? ` (${s.target_os.map(f => P.label(f)).join(", ")})` : "";
    },

    __when(s) {
      const D = ankamon.ui.system.ScheduleEditor.DAYS;
      if (s.repeat === "once") {
        return "Bir kez: " + ankamon.util.Format.dateTime(s.run_at * 1000);
      }
      if (s.repeat === "when_online") {
        // Cihaz çevrimiçi olunca, cihaz başına bir kez (göç 061).
        return `Çevrimiçi olunca, bir kez (${(s.fired_device_ids || []).length}/${s.device_ids.length} cihazda çalıştı)`;
      }
      if (s.repeat === "spread") {
        const [h, mm] = s.time_of_day.split(":").map(Number);
        const end = (h * 60 + mm + s.interval_minutes) % 1440;
        const pad = n => String(n).padStart(2, "0");
        const days = (s.weekdays || []).length === 7 ? "Günde bir" : (s.weekdays || []).map(d => D[d - 1]).join(", ");
        return `${days}, ${s.time_of_day}–${pad(Math.floor(end / 60))}:${pad(end % 60)} arasına dağıtarak`;
      }
      if (s.repeat === "interval") {
        const m = s.interval_minutes;
        return "Her " + (m % 1440 === 0 ? `${m / 1440} gün` : m % 60 === 0 ? `${m / 60} saat` : `${m} dk`);
      }
      return `${this.__daysText(s.weekdays || [])} ${s.time_of_day}`;
    },

    __daysText(w) {
      const D = ankamon.ui.system.ScheduleEditor.DAYS;
      return w.length === 7 ? "Her gün" : w.join() === "1,2,3,4,5" ? "Hafta içi" : w.join() === "6,7" ? "Hafta sonu" : w.map(d => D[d - 1]).join(", ");
    },

    __selected() {
      const sel = this.__table.getSelectionModel();
      if (sel.isSelectionEmpty()) {
        return null;
      }
      return (this.__byKey || {})[this.__table.getTableModel().getValue(0, sel.getLeadSelectionIndex())] || null;
    },

    /** Toplu işlemlerin hedefi: gösterilen satırlardan işaretliler; hiç işaret yoksa seçili satır. */
    __targets() {
      const checked = this.__page._checkedIds(this.__table).map(key => this.__byKey[key]).filter(Boolean);
      const one = this.__selected();
      return checked.length ? checked : one ? [one] : [];
    },

    __editable(item) {
      // Sistem görevinin kendi editable'ı sahipliği ve yönetme yetkisini birlikte taşır.
      return item.editable !== false && this.__canManage;
    },

    __selectedRun() {
      const sel = this.__runs.getSelectionModel();
      if (sel.isSelectionEmpty()) {
        return null;
      }
      return this.__runsData[this.__runs.getTableModel().getValue(0, sel.getLeadSelectionIndex())] || null;
    },

    __sync() {
      const b = this.__buttons;
      if (!b || !this.__table) {
        return;
      }
      const one = this.__selected();
      const targets = this.__byKey ? this.__targets() : [];
      const usable = targets.filter(t => this.__editable(t));
      b.add.setEnabled(this.__canManage);
      b.edit.setEnabled(!!one && this.__editable(one));
      b.run.setEnabled(!this.__busy && usable.length > 0);
      b.enable.setEnabled(!this.__busy && usable.some(t => !t.enabled));
      b.stop.setEnabled(!this.__busy && usable.some(t => t.enabled));
      b.del.setEnabled(!this.__busy && usable.some(t => !t.builtin));
      const why = !this.__canManage ? "Zamanlanmış görevler: yalnız Görür yetkiniz var."
        : targets.length && !usable.length ? (targets.some(t => t.builtin) ? "Sistem görevlerini yalnız ankamon hesabı değiştirebilir."
          : "Bu görevi değiştirme yetkiniz yok: görevin işi ya da hedef cihazları yetkinizin dışında.") : null;
      Object.keys(b).forEach(k => b[k].setToolTipText(why || b[k].getUserData("tip") || null));
      if (!why && targets.length && targets.every(t => t.builtin)) {
        b.del.setToolTipText("Ankamon'un varsayılan görevleri silinemez; durdurulabilir.");
      }
    },

    __edit(s) {
      if (!this.__types) {
        return;
      }
      const reload = () => this.load().catch(e => ankamon.ui.Dialog.error(e));
      if (s && s.system) {
        ankamon.ui.system.SystemTaskEditor.open(Object.assign({}, s, { editable: this.__editable(s) }), reload);
        return;
      }
      const readOnly = s ? !this.__editable(s) : !this.__canManage;
      if (!s && readOnly) {
        return;
      }
      ankamon.ui.system.ScheduleEditor.open(s, this.__types, reload, this.__serverTypes, this.__extTypes || {},
        this.__extHints || {}, readOnly, {
          systemTasks: this.__systemTasks || [], ntfyReady: this.__ntfyReady,
          onEditSystem: t => ankamon.ui.system.SystemTaskEditor.open(Object.assign({}, t, { editable: this.__editable(t) }), reload)
        });
    },

    /** Onay metnindeki görev listesi (uzunsa ilk on). */
    __names(items) {
      const names = items.slice(0, 10).map(t => `• ${qx.bom.String.escape(t.name)}`);
      if (items.length > 10) {
        names.push(`… ve ${items.length - 10} görev daha`);
      }
      return names.join("<br>");
    },

    /** Görevlere sırayla `call` uygular; başarısızları ve atlananları sonunda tek pencerede söyler. */
    async __apply(items, call, skipped) {
      const problems = skipped.slice();
      this.__busy = true;
      this.__sync();
      try {
        for (const item of items) {
          try {
            await call(item);
          } catch (e) {
            problems.push(`${qx.bom.String.escape(item.name)}: ${qx.bom.String.escape(e.message || String(e))}`);
          }
        }
        await this.load();
      } catch (e) {
        problems.push(qx.bom.String.escape(e.message || String(e)));
      } finally {
        this.__busy = false;
        this.__sync();
      }
      if (problems.length) {
        ankamon.ui.Dialog.alert(problems.join("<br>"), "Uygulanamayanlar");
      }
    },

    __split(allowed, reason) {
      const items = [];
      const skipped = [];
      this.__targets().forEach(t => {
        if (!this.__editable(t)) {
          skipped.push(`${qx.bom.String.escape(t.name)}: değiştirme yetkiniz yok`);
        } else if (!allowed(t)) {
          skipped.push(`${qx.bom.String.escape(t.name)}: ${reason}`);
        } else {
          items.push(t);
        }
      });
      return { items, skipped };
    },

    async __runNow() {
      const { items, skipped } = this.__split(() => true, "");
      if (!items.length) {
        return;
      }
      const ok = await ankamon.ui.Dialog.confirm(`${items.length} görev şimdi bir kez çalıştırılacak (zamanlaması değişmez):<br>` +
        `${this.__names(items)}<br>Sonuçlar bölümünden izleyebilirsiniz.`, "Çalıştır");
      if (ok) {
        await this.__apply(items, t => t.system ? ankamon.io.Api.post("/schedules/system/run", { key: t.key })
          : ankamon.io.Api.post(`/schedules/${t.id}/run`, {}), skipped);
      }
    },

    async __setEnabled(enabled) {
      const { items, skipped } = this.__split(() => true, "");
      const changing = items.filter(t => !!t.enabled !== enabled);
      if (!changing.length) {
        return;
      }
      if (changing.length > 1 || changing[0].system) {
        const ok = await ankamon.ui.Dialog.confirm(`${changing.length} görev ${enabled ? "etkinleştirilecek" : "durdurulacak"}:<br>` +
          this.__names(changing), enabled ? "Etkinleştir" : "Durdur");
        if (!ok) {
          return;
        }
      }
      await this.__apply(changing, t => t.system ? ankamon.io.Api.put("/schedules/system", { key: t.key, enabled })
        : ankamon.io.Api.put(`/schedules/${t.id}/enabled`, { enabled }), skipped);
    },

    async __delete() {
      const { items, skipped } = this.__split(t => !t.builtin, "Ankamon'un varsayılan görevleri silinemez (durdurabilirsiniz)");
      if (!items.length) {
        return;
      }
      const ok = await ankamon.ui.Dialog.confirm(`${items.length} zamanlanmış görev silinsin mi?<br>${this.__names(items)}<br>` +
        "Geçmiş çalıştırmaları Sonuçlar'da kalır.", "Sil");
      if (ok) {
        await this.__apply(items, t => ankamon.io.Api.del(`/schedules/${t.id}`), skipped);
      }
    },

    __openRun(r) {
      if (r && r.job_id) {
        ankamon.ui.Jobs.show(r.job_id, `Görev çıktısı — ${r.source === "auto" ? r.title : r.name}`);
      }
    },

    /** Sonuçlar satırı sağ menüsü (Dashboard'daki kalıp: satır seçilir, tablonun kendi bağlam menüsü kurulur). */
    __runMenu(row) {
      const table = this.__runs;
      const old = table.getContextMenu();
      if (old) {
        qx.event.Timer.once(() => old.destroy(), null, 0);
      }
      if (row === null || row === undefined || row < 0) {
        table.setContextMenu(null);
        return;
      }
      table.getSelectionModel().setSelectionInterval(row, row);
      const r = this.__selectedRun();
      if (!r) {
        table.setContextMenu(null);
        return;
      }
      const menu = new qx.ui.menu.Menu();
      const item = (label, fn, enabled = true) => {
        const b = new qx.ui.menu.Button(label).set({ enabled });
        b.addListener("execute", fn);
        menu.add(b);
      };
      item("Görev çıktısını aç", () => this.__openRun(r), !!r.job_id);
      if (r.type === "diagnose" || r.type === "anomaly_scan") {
        item("Sağlık ▸ Denetle'de göster", () => qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE,
          { page: "anomalies", tab: "reports" }));
      }
      if (r.schedule_id) {
        const s = (this.__schedules || []).find(x => x.id === r.schedule_id);
        item(s && (s.editable === false || !this.__canManage) ? "Zamanlanmış görevi göster" : "Zamanlanmış görevi düzenle",
          () => this.__edit(s), !!s);
      }
      table.setContextMenu(menu);
    }
  }
});
