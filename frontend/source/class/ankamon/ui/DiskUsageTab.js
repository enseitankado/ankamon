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
 * Disk kullanımı sayfasının (bkz. page.DiskUsage, ui.DiskUsage) tek bir veri sekmesi: bir veri türünün kapsamlarını
 * (cihaz, görev, "tümü"…) kayıt sayısı ve YAKLAŞIK boyutuyla listeler; Ctrl/Shift ile tekli ya da
 * çoklu seçilen kapsamları sağ menüden veya "Seçilenleri sil" düğmesinden KALICI olarak siler ya da "İndir" ile
 * dosya olarak indirir (satırın scope'u silme ve indirme isteğinde aynıdır — bkz. backend StorageExportApi).
 * Türün kendine özgü kısmı (sütunlar, yükleme, silme isteği) `spec` ile verilir:
 *
 *   label    {String}   sekme başlığı
 *   about    {String?}  ekrandaki kısa açıklama: veri ne, neden tutuluyor (çekirdek türler: ui.DiskUsage.ABOUT)
 *   noun     {String}   onay metninde kayıt türü, ör. "istemci log kaydı"
 *   columns  {Array}    _createTable sütunları (kimlik sütunu hariç)
 *   load     {Function} async () => {rows, info} — rows: [{name, n, bytes, estimated, deletable,
 *                       all?, group? (tek ya da dizi), groupAll?, cells}] (cells: columns ile aynı sırada), info: durum satırı metni
 *   remove   {Function} async row => silinen kayıt sayısı
 *   onDeleted{Function?} silme bittikten sonra (ör. arkadaki log grid'ini tazelemek için)
 *   download {Function?} row => indirme adresi, birden çok dosyada [{url, name}] (yoksa null) — eklenti sekmeleri; çekirdek
 *                       sekmeler EXPORT_NEEDS ile /api/storage/export. Silinebilen her satır indirilebilmelidir (kullanıcı isteği 2026-12-29)
 *
 * Yetki (kullanıcı isteği 2026-12-10): sayfayı "diskusage" açar (Görür); silme ve indirme Disk kullanımı'nın Yönetir'i
 * "logs.manage" — yalnız Görür'de bu düğmeler ve menü maddeleri yok (sunucu da 403 döner).
 */
qx.Class.define("ankamon.ui.DiskUsageTab", {
  extend: qx.ui.tabview.Page,

  /**
   * @param page {ankamon.page.Base} tablo yardımcıları (_createTable/_addColumnFilters) için
   * @param spec {Map} yukarıya bakın
   */
  construct(page, spec) {
    super(spec.label);
    this.__spec = spec;
    this.__user = page._user;
    this.__canManage = page._can("logs.manage");
    this.setLayout(new qx.ui.layout.VBox(8));
    this.setPadding(8);

    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    // Sekme çubuğu gizli (page.DiskUsage): açık türün adı burada.
    bar.add(new qx.ui.basic.Label(spec.label).set({ font: "bold", marginRight: 6 }));
    // Yardım: bu verinin ne olduğu, nerede/ne kadar saklandığı, kendiliğinden temizlenip temizlenmediği (bkz. ui.DiskUsageHelp).
    const help = new qx.ui.form.Button("?").set({
      width: 30, minWidth: 30, padding: [3, 0], font: "bold",
      toolTipText: "Bu kayıtlar nedir, nerede ve ne kadar saklanır, kendiliğinden silinir mi — diski doldurabilir mi?"
    });
    help.addListener("execute", () => ankamon.ui.DiskUsageHelp.open(spec, this.__rows));
    bar.add(help);
    const refresh = new qx.ui.form.Button("Tazele");
    refresh.addListener("execute", () => this.load());
    bar.add(refresh);
    // İndir (kullanıcı isteği 2026-11-12): seçili kapsamların verisi dosya olarak — silmeyle aynı kapsam (bkz. backend
    // StorageExportApi; EXPORT_NEEDS). Eklenti sekmesi kendi indirme adresini spec.download(row) → url ile verir; ikisi de
    // yoksa düğme konmaz.
    const needs = ankamon.ui.DiskUsageTab.EXPORT_NEEDS[spec.mode];
    const mayExport = needs === "admin" ? this.__user.is_admin : needs === "owner" ? this.__user.username === "ankamon" : needs && needs.every(f => page._can(f));
    if (this.__canManage && (typeof spec.download === "function" || mayExport)) {
      this.__downloadBtn = new qx.ui.form.Button(`${ankamon.ui.Shell.ICON.backup} Seçilenleri indir`).set({
        enabled: false, toolTipText: "Seçili satırların verisini bilgisayarınıza indirir (loglar/ölçümler gzip'li CSV, görevler NDJSON, " +
          "ekran görüntüleri tar, yedekler kurtarma parolasıyla kilitli .ankamon dosyası)"
      });
      this.__downloadBtn.addListener("execute", () => this.__downloadMany(this.__selected()));
      bar.add(this.__downloadBtn);
    }
    this.__deleteBtn = new qx.ui.form.Button(`${ankamon.ui.Shell.ICON.delete} Seçilenleri kalıcı sil`).set({ enabled: false });
    this.__deleteBtn.addListener("execute", () => this.__deleteMany(this.__selected()));
    if (this.__canManage) {
      bar.add(this.__deleteBtn);
    }
    this.add(bar);
    // Açıklama vermeyen eklentinin sekmesi de açıklamasız kalmaz (her sekmede «neden tutuluyor» yazar, kullanıcı isteği 2026-12-30).
    const about = spec.about || ankamon.ui.DiskUsage.ABOUT[spec.mode] ||
      `«${spec.label}» eklentisinin bu bilgisayarda tuttuğu veriler. Eklentinin ekranlarında gördüğünüz kayıtlar ve dosyalar buradan gelir.`;
    this.add(new qx.ui.basic.Label(qx.bom.String.escape(about)).set({ rich: true, wrap: true, allowGrowX: true, selectable: true }));
    // Durum satırı düğmelerin altında: yanlarında dar kalınca birkaç satıra bölünüp düğmeleri dikeyde uzatıyordu.
    this.__status = new qx.ui.basic.Label("").set({ textColor: "app-muted", rich: true, wrap: true, allowGrowX: true });
    this.add(this.__status);

    const columns = spec.columns;
    this.__table = page._createTable(columns, { prefsKey: "disk." + (spec.mode || "tab") + ".columns" });
    // Soldaki tür listesi yer kapladığından esneyen (genişliği verilmemiş) ad sütunu dar ekranda birkaç piksele iniyordu: okunur en az
    // genişlik; sığmayan sütunlar yatay kaydırmayla görünür.
    const sizes = this.__table.getTableColumnModel().getBehavior();
    columns.forEach((c, i) => !c.width && sizes.setMinWidth(i + this.__table.getUserData("offset"), 200));
    // Görev kuyruğu / Bakım raporları: çalışan görevin durumunda dönen halka (DiskUsage.JOB_STATUS.running).
    const statusCol = columns.some(c => c.id === "status") ? this.__table.getTableModel().getColumnIndexById("status") : -1;
    if (statusCol >= 0) {
      this.__table.getTableColumnModel().setDataCellRenderer(statusCol,
        new ankamon.ui.table.JobStateRenderer([ankamon.ui.DiskUsage.JOB_STATUS.running]));
    }
    // Explorer tarzı seçim: düz tıklama YALNIZ o satırı seçer (öncekileri bırakır); Ctrl ile satır
    // eklenir/çıkarılır, Shift ile aralık seçilir. (_TOGGLE kipi her düz tıklamayı seçime ekleyip
    // çıkarıyordu — kullanıcı istemedi.)
    this.__table.getSelectionModel().setSelectionMode(qx.ui.table.selection.Model.MULTIPLE_INTERVAL_SELECTION);
    const fields = page._addColumnFilters(this.__table, columns, () => {
      this.__colFilters = columns
        .map((column, index) => ({ index: index + 1, text: (fields[column.id].getValue() || "").toLowerCase().trim() }))
        .filter(f => f.text);
      this.__apply();
    }, { rows: () => (this.__rows || []).map((r, i) => [i].concat(r.cells)) });
    this.__table.getSelectionModel().addListener("changeSelection", () => this.__updateButton());
    this.__table.addListener("cellContextmenu", this.__onContextMenu, this);
    this.add(this.__table, { flex: 1 });

    // İlk kez görünür olunca yüklenir: açılmayan sekmeler için sunucuya sorgu gitmez.
    this.addListenerOnce("appear", () => this.load());
  },

  statics: {
    /**
     * Çekirdek indirme uç noktasının (GET /api/storage/export?mode=…) bildiği sekmeler ve indirilen verinin görme yetkileri
     * (sunucudaki eşi StorageExportApi::NEEDS; "admin": yalnız yönetici, "owner": yalnız ankamon hesabı).
     */
    EXPORT_NEEDS: { system: ["logs.system"], command: ["logs.command"], queue: ["logs.system", "logs.command"], metrics: ["metrics"],
      jobs: "admin", diagnose: ["diagnose"], backups: "owner", screenshots: ["logs", "screen"], chat: ["logs"],
      movements: ["logs", "logs.system", "logs.command"], ntfy: ["anomalies.notify"] },

    /**
     * url'yi gizli bir iframe'de açar: sunucu dosyayı ek (attachment) olarak verirse tarayıcı indirir, sayfa değişmez.
     * Hata yanıtı (JSON) iframe'e yüklenir — okunup kullanıcıya gösterilir. iframe bir süre sonra kaldırılır.
     */
    download(url, name) {
      const frame = document.createElement("iframe");
      frame.style.display = "none";
      frame.addEventListener("load", () => {
        let text = "";
        try {
          text = frame.contentDocument && frame.contentDocument.body ? frame.contentDocument.body.textContent : "";
        } catch (e) {
          text = "";
        }
        if (text) {
          let message = text;
          try {
            message = JSON.parse(text).error || text;
          } catch (e) {
            // düz metin
          }
          ankamon.ui.Dialog.error(new Error(`${name || "İndirme"}: ${message}`));
        }
      });
      frame.src = url;
      document.body.appendChild(frame);
      // Uzun hazırlanan indirmeler (yedek arşivi) için geniş süre; indirme başladıktan sonra iframe'in kalkması onu kesmez.
      setTimeout(() => frame.remove(), 10 * 60 * 1000);
    }
  },

  members: {
    __spec: null,
    __downloadBtn: null,
    __canManage: false,
    __user: null,

    /** Sekmenin tanımı (page.DiskUsage.openWith sekmeyi spec.mode ile bulur). */
    getSpec() {
      return this.__spec;
    },

    __table: null,
    __status: null,
    __deleteBtn: null,
    __colFilters: null,
    // [{name, n, bytes, estimated, deletable, all, cells}]; tablo satırının cells[0]'ı bu dizideki
    // indekstir — sıralama/süzme satır konumunu değiştirdiğinden satır KİMLİĞE göre bulunur.
    __rows: null,
    __loading: false,

    async load() {
      if (this.__loading) {
        return;
      }
      this.__loading = true;
      this.__status.setValue("Yükleniyor…");
      try {
        const { rows, info } = await this.__spec.load();
        this.__rows = rows;
        this.__apply();
        this.__status.setValue(info || "");
      } catch (e) {
        this.__status.setValue("");
        ankamon.ui.Dialog.error(e);
      } finally {
        this.__loading = false;
      }
    },

    __apply() {
      const filters = this.__colFilters || [];
      const shown = (this.__rows || [])
        .map((r, i) => [i].concat(r.cells))
        .filter(cells => filters.every(f => ankamon.page.Base.filterMatch(cells[f.index], f.text)));
      this.__table.getSelectionModel().resetSelection();
      this.__table.getTableModel().setData(shown);
      this.__updateButton();
    },

    __selected() {
      const tm = this.__table.getTableModel();
      const out = [];
      this.__table.getSelectionModel().iterateSelection(r => {
        const row = this.__rows && this.__rows[tm.getValue(0, r)];
        if (row) {
          out.push(row);
        }
      });
      return out;
    },

    __updateButton() {
      if (this.__downloadBtn) {
        const d = this.__downloadable(this.__selected()).length;
        this.__downloadBtn.setEnabled(d > 0);
        this.__downloadBtn.setLabel(`${ankamon.ui.Shell.ICON.backup} Seçilenleri indir` + (d > 0 ? ` (${d})` : ""));
      }
      const n = this.__selected().filter(r => r.deletable && r.n > 0).length;
      this.__deleteBtn.setEnabled(n > 0);
      this.__deleteBtn.setLabel(`${ankamon.ui.Shell.ICON.delete} Seçilenleri kalıcı sil` + (n > 0 ? ` (${n})` : ""));
    },

    __onContextMenu(e) {
      const tableRow = e.getRow();
      if (tableRow === null) {
        return;
      }
      const selModel = this.__table.getSelectionModel();
      // Çoklu seçimin içindeki bir satıra sağ tıklanırsa seçim KORUNUR; seçim dışındaki bir satıra
      // sağ tıklanırsa (dosya yöneticilerindeki gibi) seçim o satıra sıfırlanır.
      if (!selModel.isSelectedIndex(tableRow)) {
        selModel.setSelectionInterval(tableRow, tableRow);
      }
      const selected = this.__selected();
      if (!selected.length || !this.__canManage) {
        return;
      }
      const menu = new qx.ui.menu.Menu();
      const del = new qx.ui.menu.Button(`${ankamon.ui.Shell.ICON.delete} Kalıcı olarak sil…` +
        (selected.length > 1 ? ` (${selected.length})` : ""));
      del.setEnabled(selected.some(r => r.deletable && r.n > 0));
      del.addListener("execute", () => this.__deleteMany(selected));
      if (this.__downloadBtn) {
        const n = this.__downloadable(selected).length;
        const down = new qx.ui.menu.Button(`${ankamon.ui.Shell.ICON.backup} İndir` + (n > 1 ? ` (${n})` : ""));
        down.setEnabled(n > 0);
        down.addListener("execute", () => this.__downloadMany(selected));
        menu.add(down);
      }
      menu.add(del);
      this.__table.setContextMenu(menu);
    },

    /**
     * İndirilebilir satırlar: kapsamı (scope) olan ve boş olmayanlar; "tümü" seçiliyse yalnız o, grup satırı seçiliyse
     * o grubun tek tek satırları ayrıca indirilmez (silmeyle aynı kural — bkz. __deleteMany).
     */
    __downloadable(selected) {
      const candidates = selected.filter(r => r.n > 0 && this.__urls(r).length > 0);
      const all = candidates.find(r => r.all);
      const groups = new Set(candidates.filter(r => r.groupAll).map(r => r.groupAll));
      return all ? [all] : candidates.filter(r => r.groupAll || ![].concat(r.group).some(g => groups.has(g)));
    },

    /** Satırın indirme adresleri: [{url, name}]; indirilemeyen satırda boş. */
    __urls(row) {
      if (typeof this.__spec.download !== "function") {
        return row.scope ? [{ url: "/api/storage/export?" + new URLSearchParams(Object.assign({ mode: this.__spec.mode }, row.scope)).toString(), name: row.name }] : [];
      }
      const found = this.__spec.download(row);
      return !found ? [] : Array.isArray(found) ? found : [{ url: found, name: row.name }];
    },

    /** Seçili kapsamları birer dosya olarak indirir (tarayıcının indirme listesine düşer). */
    __downloadMany(selected) {
      const rows = this.__downloadable(selected);
      if (rows.length && this.__spec.showsScreens && !ankamon.ui.devices.EkranIzlemeKvkk.require(this.__user)) {
        return;
      }
      rows.flatMap(row => this.__urls(row)).forEach(({ url, name }, i) => {
        // Tarayıcılar art arda tetiklenen indirmeleri engelleyebilir: aralıklı.
        qx.event.Timer.once(() => ankamon.ui.DiskUsageTab.download(url, name), this, i * 800);
      });
      if (rows.length) {
        this.__status.setValue(`İndirme başlatıldı: ${qx.bom.String.escape(rows.map(r => r.name).join(", "))} ` +
          "<span style='opacity:.7'>(büyük veride hazırlanması birkaç dakika sürebilir)</span>");
      }
    },

    /**
     * Seçili kapsamları onaydan sonra TEK TEK siler; her birinin durumu (bekliyor/siliniyor/tamam/
     * hata) ilerleme penceresinde canlı güncellenir. Sonunda silinen toplam kayıt, tahmini boşalan
     * alan ("~" tahminlerin toplamı) ve /data'nın GERÇEK toplam/boş alanı raporlanır. Seçimde "tümü"
     * satırı varsa diğerleri zaten onun kapsamında olduğundan yalnız o silinir; bir grup satırı
     * (groupAll: <grup>) seçiliyse o gruba ait (group: <grup>) satırlar ayrıca silinmez.
     */
    async __deleteMany(selected) {
      const candidates = selected.filter(r => r.deletable && r.n > 0);
      const all = candidates.find(r => r.all);
      const groups = new Set(candidates.filter(r => r.groupAll).map(r => r.groupAll));
      const toDelete = all ? [all] : candidates.filter(r => r.groupAll || ![].concat(r.group).some(g => groups.has(g)));
      if (!toDelete.length) {
        return;
      }
      const F = ankamon.util.Format;
      const esc = qx.bom.String.escape;
      const totalN = toDelete.reduce((sum, r) => sum + r.n, 0);
      const scope = toDelete.length > 1
        ? `<b>${toDelete.length} kapsamdaki</b> (${esc(toDelete.map(r => r.name).join(", "))})`
        : `<b>${esc(toDelete[0].name)}</b> kapsamındaki`;
      const ok = await ankamon.ui.Dialog.confirm(
        `${scope} toplam <b>${totalN}</b> ${this.__spec.noun} ` +
        "<b>kalıcı olarak diskten silinecek. Bu işlem GERİ ALINAMAZ.</b><br><br>Emin misiniz?",
        "Kalıcı olarak sil", { maximizable: true }
      );
      if (!ok) {
        return;
      }

      const progress = ankamon.ui.Dialog.window("Siliniyor…", 520);
      const list = new qx.ui.container.Composite(new qx.ui.layout.VBox(4));
      const scroll = new qx.ui.container.Scroll(list).set({ maxHeight: 320 });
      const steps = toDelete.map(row => {
        const line = new qx.ui.basic.Label(`⏳ ${esc(row.name)} — bekliyor`).set({ rich: true });
        list.add(line);
        return { row, line };
      });
      progress.add(scroll, { flex: 1 });
      const summary = new qx.ui.basic.Label("").set({ rich: true, wrap: true });
      progress.add(summary);
      const closeBtn = new qx.ui.form.Button("Kapat").set({ enabled: false });
      closeBtn.addListener("execute", () => progress.close());
      ankamon.ui.Dialog.buttons(progress, [closeBtn]);
      progress.open();

      let deletedTotal = 0;
      let freed = 0;
      let hadError = false;
      let disk = null;
      for (const { row, line } of steps) {
        line.setValue(`⏳ ${esc(row.name)} — siliniyor…`);
        scroll.scrollChildIntoView(line);
        try {
          const deleted = await this.__spec.remove(row);
          deletedTotal += deleted;
          freed += row.bytes || 0;
          line.setValue(`✓ ${esc(row.name)} — ${deleted} kayıt silindi`);
        } catch (e) {
          hadError = true;
          line.setValue(`✗ ${esc(row.name)} — hata: ` + esc(e && e.message ? e.message : String(e)));
        }
      }

      await this.load();
      disk = this.__spec.lastDisk && this.__spec.lastDisk();
      summary.setValue(
        `<b>${deletedTotal}</b> kayıt silindi, yaklaşık <b>~${F.bytes(freed)}</b> boşaltıldı.` +
        (disk && disk.total != null && disk.free != null
          ? `<br>Disk: toplam ${F.bytes(disk.total)}, boş ${F.bytes(disk.free)}. ` +
            "<span style='opacity:.7'>(Silinen alan veritabanı tarafından yeniden kullanılır; dosya boyutu hemen küçülmeyebilir.)</span>"
          : "") +
        (hadError ? `<br><span style="color:${ankamon.theme.SemanticColor.status("bad")}">Bazı kapsamlarda hata oluştu (yukarıya bakın).</span>` : "")
      );
      closeBtn.setEnabled(true);
      if (deletedTotal || freed) {
        ankamon.ui.DiskUsageSummary.invalidate(); // Özet göstergesi ve Genel bakış yeniden hesaplar
      }
      if (this.__spec.onDeleted) {
        this.__spec.onDeleted();
      }
    }
  },

  destruct() {
    if (!this.__canManage) {
      this._disposeObjects("__deleteBtn"); // yalnız Görür'de bir kapsayıcıya eklenmedi: sekmeyle birlikte gitmez
    }
  }
});
