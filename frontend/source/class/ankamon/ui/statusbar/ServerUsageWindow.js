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
 * Ankamon sunucusunun kaynak kullanımı penceresi (kullanıcı isteği 2026-12-09: "alt panellerde cpu, ram, disk, ağ üzerine
 * tıklayınca tüketimi/kullanıma göre sıralı detaylar listelenir"). Alt çubuğun (ui.StatusBar) CPU/RAM/Disk/Ağ mini
 * panellerine tıklanınca açılır; Windows Kaynak İzleyicisi gibi panel başına ilgili sekme ve sıralama:
 *  - CPU → "Süreçler", CPU kullanımına göre; RAM → "Süreçler", belleğe göre (süreç başına CPU, bellek, disk, ağ);
 *  - Disk → "Disk": son 1 dakikada diske okuyan/yazan süreçler (G/Ç hızına göre) + disk alanı (/data'daki veri depoları
 *    boyuta göre; du ölçümü önbellekli, en çok 10 dakikada bir — "Yeniden hesapla" ile hemen);
 *  - Ağ → "Ağ": arabirim başına trafik + Ankamon süreçlerinin açık TCP bağlantıları (trafiğe göre);
 *  - Sıcaklık → "Sıcaklık": işlemci, disk, anakart sıcaklıkları ve geçmişi (kullanıcı isteği 2026-12-20; SensorHistory).
 * Üstte, her sekmede: ana makinenin tamamı ile Ankamon konteyneri yan yana — CPU, RAM (önbellek hariç), disk meşguliyeti
 * ve hızı, /data diskinin doluluğu, ağ (bağlantı hızına göre doluluk) yüzdeleri (kullanıcı isteği 2026-12-09: "pencerede
 * host'un kullanım yüzdeleri de gözüksün"; alt çubuk yalnız konteyneri gösterir, ağ hariç).
 * Veri: GET /api/system/usage/{processes,disk-space,network} (yalnız yönetici; bkz. backend Api/ServerUsageApi). Pencere
 * görünürken görünen sekmenin verisi POLL_MS'de bir (saniyede 1 kez — kullanıcı isteği 2026-12-20) yoklanır; sunucudaki
 * ölçücü de pencere açıkken o sıklıkta örnekler. Kapanınca/küçültülünce yoklama durur, sunucudaki ölçüm de (worker
 * serverusage.py — `want` dosyası eskir) kendiliğinden biter. Sütun sıralaması tazelemede korunur, seçili satır
 * kimliğiyle geri seçilir; "Duraklat" listeyi dondurur.
 */
qx.Class.define("ankamon.ui.statusbar.ServerUsageWindow", {
  extend: qx.core.Object,

  statics: {
    __instance: null,
    POLL_MS: 1000,
    // Disk alanı (du önbelleği; en çok 10 dakikada bir yeniden ölçülür) daha seyrek yoklanır; ölçüm sürerken biraz daha
    // sık. Diskin anlık doluluk yüzdesi üstteki özette POLL_MS'de bir tazelenir.
    SPACE_POLL_MS: 6000,
    SPACE_WAIT_MS: 2000,
    // Disk sekmesinin süreç tablosu: son bu kadar sürede diske okuyan/yazan süreçler kalır.
    DISK_ACTIVE_MS: 60000,
    /** Alt çubuk paneli → [sekme, Süreçler'de sıralanacak sütun]. */
    VIEWS: { cpu: ["procs", "cpu"], ram: ["procs", "mem"], disk: ["disk", null], net: ["net", null], temp: ["temp", null] },

    /**
     * Pencereyi açar (açıksa öne getirir) ve panelin sekmesine geçer.
     * @param user {Map} oturum sahibi (sütun düzeni ui_prefs'te)
     * @param view {String} cpu | ram | disk | net | temp
     */
    open(user, view) {
      const W = ankamon.ui.statusbar.ServerUsageWindow;
      if (!W.__instance || W.__instance.isDisposed()) {
        W.__instance = new W(user);
      }
      W.__instance.showView(view);
      return W.__instance;
    },

    /** bayt/sn → "12,3 Mbit/sn" / "820 Kbit/sn" (alt çubuğun Ağ paneliyle aynı birim). */
    bitRate(bps) {
      const F = ankamon.ui.taskmgr.Fmt;
      const b = (Number(bps) || 0) * 8;
      return b >= 1e6 ? F.num(b / 1e6, 1) + " Mbit/sn" : F.num(b / 1e3, 0) + " Kbit/sn";
    },

    /**
     * Yüzde çubuğu (HTML): alt çubuğun mini panelleriyle aynı renk geçişi (yeşilden kırmızıya; bkz. MiniPanel.setProgress).
     * @param percent {Number|null} 0-100; null: boş iz
     */
    meter(percent) {
      const track = "background:rgba(127,127,127,0.22);height:3px;border-radius:2px;margin-top:2px;overflow:hidden";
      if (percent === null || percent === undefined || isNaN(percent)) {
        return `<div style="${track}"></div>`;
      }
      const p = Math.max(1, Math.min(100, percent));
      const at = v => (v * 100 / p).toFixed(1) + "%";
      const fill = `linear-gradient(90deg, #2ecc71 0%, #8bc34a ${at(35)}, #f1c40f ${at(55)}, #e67e22 ${at(75)}, ` +
        `#e74c3c ${at(88)}, #c0392b ${at(100)})`;
      return `<div style="${track}"><div style="width:${p}%;height:3px;background:${fill}"></div></div>`;
    },

    /** Bağlantı hızı (Mbit/sn) → "1 Gbit/sn" / "100 Mbit/sn". */
    linkSpeed(mbit) {
      if (!mbit) {
        return "";
      }
      return mbit >= 1000 ? ankamon.ui.taskmgr.Fmt.num(mbit / 1000, mbit % 1000 ? 1 : 0) + " Gbit/sn" : mbit + " Mbit/sn";
    }
  },

  /** @param user {Map} oturum sahibi */
  construct(user) {
    super();
    this.__user = user;
    this.__serviceNotes = {};
    this.__diskSeen = new Map();
    const root = qx.core.Init.getApplication().getRoot().getBounds() || { width: 1300, height: 700 };
    const win = this.__win = ankamon.ui.Dialog.window("Ankamon sunucusu — kaynak kullanımı", Math.min(1180, root.width - 40),
      { maximizable: true });
    win.set({ height: Math.min(620, root.height - 60), minWidth: 520, minHeight: 300, resizable: true, contentPadding: 8,
      layout: new qx.ui.layout.VBox(6) });

    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    this.__status = new qx.ui.basic.Label("Ölçülüyor …").set({ rich: true, textColor: "app-muted", minWidth: 60, allowShrinkX: true });
    bar.add(this.__status, { flex: 1 });
    this.__pause = new qx.ui.form.ToggleButton("Duraklat").set({ toolTipText: "Listeler donar; sürdürünce yeniden ölçülür" });
    this.__pause.addListener("changeValue", e => {
      this.__pause.setLabel(e.getData() ? "Sürdür" : "Duraklat");
      if (!e.getData()) {
        this.__poll();
      }
    });
    bar.add(this.__pause);
    win.add(bar);

    // Ana makine ↔ Ankamon karşılaştırması (her sekmede görünür; bkz. __takeSummary).
    this.__summary = new qx.ui.embed.Html("").set({ height: 76, minHeight: 76, allowGrowY: false, textColor: "text",
      overflowX: "auto", overflowY: "hidden" });
    win.add(this.__summary);

    const tabs = this.__tabs = new qx.ui.tabview.TabView().set({ contentPadding: 4 });
    tabs.add(this.__buildProcsPage());
    tabs.add(this.__buildDiskPage());
    tabs.add(this.__buildNetPage());
    const temp = this.__pages.temp = new qx.ui.tabview.Page("Sıcaklık").set({ layout: new qx.ui.layout.VBox(4) });
    this.__sensors = new ankamon.ui.statusbar.SensorHistory();
    temp.add(this.__sensors, { flex: 1 });
    tabs.add(temp);
    tabs.addListener("changeSelection", () => {
      this.__spaceAt = 0;
      this.__poll();
    });
    win.add(tabs, { flex: 1 });

    this.__timer = new qx.event.Timer(ankamon.ui.statusbar.ServerUsageWindow.POLL_MS);
    this.__timer.addListener("interval", this.__poll, this);
    this.__timer.start();
    // Açılınca ve küçültülmüşken geri açılınca hemen ölçülür (sonraki tıkırtı beklenmez).
    win.addListener("appear", () => this.__poll());
    win.addListener("close", () => this.dispose());
  },

  destruct() {
    this.__timer.stop();
    this.__timer.dispose();
    const W = ankamon.ui.statusbar.ServerUsageWindow;
    if (W.__instance === this) {
      W.__instance = null;
    }
  },

  members: {
    __user: null,
    __win: null,
    __tabs: null,
    __status: null,
    __pause: null,
    __timer: null,
    __busy: false,
    __pages: null,
    __procTable: null,
    __procCols: null,
    __procNote: null,
    __diskTable: null,
    __diskCols: null,
    __spaceTable: null,
    __spaceStatus: null,
    __spaceAt: 0,
    __spaceReady: false,
    __ifTable: null,
    __connTable: null,
    __netNote: null,
    __serviceNotes: null,
    __diskSeen: null,
    __memTotalKb: 0,
    __fsTotal: 0,
    __summary: null,
    __sensors: null,

    /** Panelin sekmesine geçer; CPU/RAM'de Süreçler o sütuna göre (çoktan aza) sıralanır. */
    showView(view) {
      const [key, sortId] = ankamon.ui.statusbar.ServerUsageWindow.VIEWS[view] || ["procs", "cpu"];
      if (sortId) {
        this.__sortBy(this.__procTable, sortId, false);
      }
      const page = this.__pages[key];
      if (page && this.__tabs.getSelection()[0] !== page) {
        this.__tabs.setSelection([page]);
      }
      if (!this.__win.isVisible()) {
        this.__win.open();
      }
      this.__win.setActive(true);
      this.__poll();
    },

    // ------------------------------------------------------------------ kurulum
    /**
     * Pencere tablosu: gizli kimlik sütunu (0), sütun süzgeçleri + hazır değer listeleri, Yazdır/Dışa aktar (GridExport,
     * sütun menüsünde), kullanıcı başına sütun gizleme/sırası (ui_prefs "<prefsKey>.hidden/.order").
     * @param cols {Array} [{id, label, width?, renderer?, hidden?}]
     */
    __makeTable(cols, prefsKey, title, choicesFor) {
      const model = new qx.ui.table.model.Simple();
      ankamon.page.Base.keepSortOnReload(model);
      model.setColumns(["key"].concat(cols.map(c => c.label)), ["key"].concat(cols.map(c => c.id)));
      const table = new qx.ui.table.Table(model, {
        tableColumnModel: obj => new qx.ui.table.columnmodel.Resize(obj)
      }).set({ statusBarVisible: false, showCellFocusIndicator: false, columnVisibilityButtonVisible: true, minWidth: 200, minHeight: 80 });
      const cm = table.getTableColumnModel();
      cm.setColumnVisible(0, false);
      const behavior = cm.getBehavior();
      cols.forEach((c, i) => {
        behavior.setWidth(i + 1, c.width || "1*");
        if (c.renderer) {
          cm.setDataCellRenderer(i + 1, c.renderer);
        }
      });
      ankamon.page.Base.setupColumnLayout(table, cols, 1, prefsKey, this.__user);
      ankamon.page.Base.filterTable(table, { offset: 1, choicesFor: choicesFor || [] });
      table.setUserData("exportTitle", title);
      return table;
    },

    /** Sayıyı biçimleyip sağa yaslayan, zeminsiz hücre (toplam bayt, PID gibi). */
    __plainRenderer(format) {
      const renderer = new qx.ui.table.cellrenderer.Default();
      renderer.setDefaultCellStyle("text-align:right");
      renderer._getContentHtml = cellInfo => {
        const v = cellInfo.value;
        return v === null || v === undefined || v === "" ? "" : qx.bom.String.escape(format(v, cellInfo.rowData));
      };
      return renderer;
    },

    /** Servis hücresi: üzerine gelince servisin açıklaması (Sistem ▸ Altyapı ▸ Servisler'deki). */
    __serviceRenderer() {
      const renderer = new qx.ui.table.cellrenderer.Default();
      renderer._getCellAttributes = cellInfo => {
        const note = this.__serviceNotes[cellInfo.value];
        return note ? `title="${qx.bom.String.escape(note)}"` : "";
      };
      return renderer;
    },

    __buildProcsPage() {
      const F = ankamon.ui.taskmgr.Fmt;
      const W = ankamon.ui.statusbar.ServerUsageWindow;
      const heat = (fmt, max) => new ankamon.ui.taskmgr.HeatRenderer(fmt, max);
      const memMax = () => (this.__memTotalKb || 8388608) * 0.1;
      const page = new qx.ui.tabview.Page("Süreçler").set({ layout: new qx.ui.layout.VBox(4) });
      this.__pages = { procs: page };
      const cols = [
        { id: "name", label: "Süreç", width: 230 },
        { id: "service", label: "Servis", width: 120, renderer: this.__serviceRenderer() },
        { id: "cpu", label: "CPU", width: 70, renderer: heat(v => F.pct(v), 25) },
        { id: "mem", label: "Bellek", width: 95, renderer: heat(v => F.memKb(v), memMax) },
        { id: "disk", label: "Disk", width: 95, renderer: heat(v => F.bytesRate(v), 5 * 1048576) },
        { id: "net", label: "Ağ", width: 100, renderer: heat(v => W.bitRate(v), 250000) },
        { id: "pid", label: "PID", width: 65, renderer: this.__plainRenderer(v => String(v)) },
        { id: "user", label: "Kullanıcı", width: 85 },
        { id: "threads", label: "İş parçacığı", width: 90, hidden: true, renderer: this.__plainRenderer(v => String(v)) },
        { id: "shm", label: "Paylaşılan bellek", width: 120, hidden: true, renderer: heat(v => F.memKb(v), memMax) },
        { id: "rss", label: "Yerleşik bellek (RSS)", width: 140, hidden: true, renderer: heat(v => F.memKb(v), memMax) },
        { id: "rd", label: "Disk okuma", width: 95, hidden: true, renderer: heat(v => F.bytesRate(v), 5 * 1048576) },
        { id: "wr", label: "Disk yazma", width: 95, hidden: true, renderer: heat(v => F.bytesRate(v), 5 * 1048576) },
        { id: "cmd", label: "Komut satırı", width: "1*" }
      ];
      this.__procCols = cols;
      this.__procTable = this.__makeTable(cols, "serverUsage.procs.columns", "Ankamon sunucusu — süreçler", ["service", "user"]);
      this.__sortBy(this.__procTable, "cpu", false);
      page.add(this.__procTable, { flex: 1 });
      this.__procNote = new qx.ui.basic.Label("").set({ textColor: "app-muted", rich: true });
      page.add(this.__procNote);
      return page;
    },

    __buildDiskPage() {
      const F = ankamon.ui.taskmgr.Fmt;
      const heat = (fmt, max) => new ankamon.ui.taskmgr.HeatRenderer(fmt, max);
      const page = this.__pages.disk = new qx.ui.tabview.Page("Disk").set({ layout: new qx.ui.layout.VBox(4) });
      const split = new qx.ui.splitpane.Pane("vertical");

      const top = new qx.ui.container.Composite(new qx.ui.layout.VBox(4));
      top.add(new qx.ui.basic.Label("Diske okuyan / yazan süreçler (son 1 dakika)").set({ font: "bold" }));
      const rate = () => heat(v => F.bytesRate(v), 5 * 1048576);
      const cols = [
        { id: "name", label: "Süreç", width: 230 },
        { id: "service", label: "Servis", width: 120, renderer: this.__serviceRenderer() },
        { id: "disk", label: "Toplam", width: 95, renderer: rate() },
        { id: "rd", label: "Okuma", width: 95, renderer: rate() },
        { id: "wr", label: "Yazma", width: 95, renderer: rate() },
        { id: "pid", label: "PID", width: 65, renderer: this.__plainRenderer(v => String(v)) },
        { id: "user", label: "Kullanıcı", width: 85 },
        { id: "cmd", label: "Komut satırı", width: "1*" }
      ];
      this.__diskCols = cols;
      this.__diskTable = this.__makeTable(cols, "serverUsage.disk.columns", "Ankamon sunucusu — disk etkinliği", ["service", "user"]);
      this.__sortBy(this.__diskTable, "disk", false);
      top.add(this.__diskTable, { flex: 1 });
      split.add(top, 1);

      const bottom = new qx.ui.container.Composite(new qx.ui.layout.VBox(4)).set({ paddingTop: 4 });
      const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      bar.add(new qx.ui.basic.Label("Disk alanı").set({ font: "bold" }));
      const recompute = new qx.ui.form.Button("Yeniden hesapla").set({
        toolTipText: "Veri depolarının boyutunu şimdi yeniden ölçer (en düşük öncelikle; büyük kurulumda birkaç saniye sürebilir)"
      });
      recompute.addListener("execute", async () => {
        try {
          await ankamon.io.Api.post("/system/usage/disk-space");
          this.__spaceStatus.setValue(`${ankamon.ui.JobSpinner.html()} Yeniden hesaplanıyor …`);
          this.__spaceAt = 0;
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        }
      });
      bar.add(recompute);
      const details = new qx.ui.form.Button("Disk kullanımı sayfası").set({
        toolTipText: "Sistem ▸ Disk kullanımı: veritabanındaki kayıtların (loglar, sensör verisi, görevler …) ayrıntılı dökümü ve silme"
      });
      details.addListener("execute", () => qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, { page: "diskusage" }));
      bar.add(details);
      this.__spaceStatus = new qx.ui.basic.Label("").set({ rich: true, textColor: "app-muted", minWidth: 60, allowShrinkX: true });
      bar.add(this.__spaceStatus, { flex: 1 });
      bottom.add(bar);
      const scols = [
        { id: "store", label: "Veri deposu", width: 210 },
        { id: "path", label: "Konum", width: 150 },
        { id: "bytes", label: "Boyut", width: 100, renderer: heat(v => F.transferBytes(v), () => (this.__fsTotal || 1) * 0.25) },
        { id: "pct", label: "Disk payı", width: 80, renderer: heat(v => F.pct(v), 50) },
        { id: "note", label: "Açıklama", width: "1*" }
      ];
      this.__spaceTable = this.__makeTable(scols, "serverUsage.space.columns", "Ankamon sunucusu — disk alanı");
      this.__sortBy(this.__spaceTable, "bytes", false);
      bottom.add(this.__spaceTable, { flex: 1 });
      split.add(bottom, 1);
      page.add(split, { flex: 1 });
      return page;
    },

    __buildNetPage() {
      const F = ankamon.ui.taskmgr.Fmt;
      const W = ankamon.ui.statusbar.ServerUsageWindow;
      const heat = (fmt, max) => new ankamon.ui.taskmgr.HeatRenderer(fmt, max);
      const bits = () => heat(v => W.bitRate(v), 1250000);
      const page = this.__pages.net = new qx.ui.tabview.Page("Ağ").set({ layout: new qx.ui.layout.VBox(4) });
      const split = new qx.ui.splitpane.Pane("vertical");

      const top = new qx.ui.container.Composite(new qx.ui.layout.VBox(4));
      top.add(new qx.ui.basic.Label("Ağ arabirimleri").set({ font: "bold" }));
      const icols = [
        { id: "name", label: "Arabirim", width: 100 },
        { id: "state", label: "Durum", width: 80 },
        { id: "traffic", label: "Trafik", width: 110, renderer: bits() },
        { id: "rx", label: "↓ Alma", width: 110, renderer: bits() },
        { id: "tx", label: "↑ Gönderme", width: 110, renderer: bits() },
        { id: "speed", label: "Bağlantı hızı", width: 100 },
        { id: "addrs", label: "Adresler", width: "1*" },
        { id: "mac", label: "MAC", width: 130, hidden: true },
        { id: "rx_total", label: "Alınan (toplam)", width: 120, renderer: this.__plainRenderer(v => F.transferBytes(v)) },
        { id: "tx_total", label: "Gönderilen (toplam)", width: 130, renderer: this.__plainRenderer(v => F.transferBytes(v)) }
      ];
      this.__ifTable = this.__makeTable(icols, "serverUsage.ifaces.columns", "Ankamon sunucusu — ağ arabirimleri", ["state"]);
      this.__sortBy(this.__ifTable, "traffic", false);
      top.add(this.__ifTable, { flex: 1 });
      split.add(top, 1);

      const bottom = new qx.ui.container.Composite(new qx.ui.layout.VBox(4)).set({ paddingTop: 4 });
      bottom.add(new qx.ui.basic.Label("Ankamon servislerinin açık bağlantıları (TCP)").set({ font: "bold" }));
      const ccols = [
        { id: "service", label: "Servis", width: 210 },
        { id: "proc", label: "Süreç", width: 140 },
        { id: "dir", label: "Yön", width: 60 },
        { id: "name", label: "Cihaz", width: 150 },
        { id: "remote", label: "Uzak uç", width: 170 },
        { id: "local", label: "Yerel uç", width: 160, hidden: true },
        { id: "traffic", label: "Trafik", width: 110, renderer: bits() },
        { id: "down", label: "↓ Alma", width: 110, renderer: bits() },
        { id: "up", label: "↑ Gönderme", width: 110, renderer: bits() },
        { id: "recv", label: "Alınan (toplam)", width: 120, renderer: this.__plainRenderer(v => F.transferBytes(v)) },
        { id: "sent", label: "Gönderilen (toplam)", width: 130, renderer: this.__plainRenderer(v => F.transferBytes(v)) }
      ];
      this.__connTable = this.__makeTable(ccols, "serverUsage.conns.columns", "Ankamon sunucusu — açık bağlantılar",
        ["service", "dir", "name"]);
      this.__sortBy(this.__connTable, "traffic", false);
      bottom.add(this.__connTable, { flex: 1 });
      split.add(bottom, 2);
      page.add(split, { flex: 1 });
      this.__netNote = new qx.ui.basic.Label("").set({ textColor: "app-muted", rich: true });
      page.add(this.__netNote);
      return page;
    },

    // ------------------------------------------------------------------ yardımcılar
    /** Tablo kimlik sütunuyla (id) sıralanır; tazelemede korunur (keepSortOnReload). */
    __sortBy(table, id, ascending) {
      const model = table.getTableModel();
      for (let i = 0, n = model.getColumnCount(); i < n; i++) {
        if (model.getColumnId(i) === id) {
          model.sortByColumn(i, ascending);
          return;
        }
      }
    },

    /** Satırları yükler; seçili satırlar kimlikle (sütun 0), kaydırma konumu korunur. */
    __setRows(table, rows) {
      const model = table.getTableModel();
      const selection = table.getSelectionModel();
      const ids = [];
      selection.iterateSelection(r => ids.push(model.getValue(0, r)));
      const scroller = table.getPaneScroller(0);
      const top = scroller.getScrollY();
      model.setData(rows);
      if (ids.length) {
        selection.setBatchMode(true);
        selection.resetSelection();
        // Satır numaraları modelin GÖSTERDİĞİ (süzülmüş) satırlardan — bkz. page.Base._makeFilterable.
        for (let i = 0, n = model.getRowCount(); i < n; i++) {
          if (ids.includes(model.getValue(0, i))) {
            selection.addSelectionInterval(i, i);
          }
        }
        selection.setBatchMode(false);
      }
      scroller.setScrollY(top);
    },

    __currentKey() {
      const page = this.__tabs.getSelection()[0];
      return Object.keys(this.__pages).find(k => this.__pages[k] === page) || "procs";
    },

    // ------------------------------------------------------------------ yoklama
    async __poll() {
      if (this.__busy || this.isDisposed() || !this.__win.isSeeable() || this.__pause.getValue()) {
        return;
      }
      // Pencere boyutlandırılırken/taşınırken tablolar yeniden çizilmez (her tazeleme sürüklemede ~60-90 ms'lik duraklama
      // yapıyordu); bırakılınca sonraki tıkırtı sürdürür (kullanıcı isteği 2026-12-20).
      if (this.__win.hasState("resize") || this.__win.hasState("move")) {
        return;
      }
      const W = ankamon.ui.statusbar.ServerUsageWindow;
      const Api = ankamon.io.Api;
      const key = this.__currentKey();
      this.__busy = true;
      try {
        if (key === "procs" || key === "disk") {
          // Ağ sütunu yalnız Süreçler'de: Disk sekmesinde sunucu bağlantıları boşuna örneklemesin.
          this.__takeProcs(await Api.get("/system/usage/processes", key === "procs" ? { net: 1 } : {}));
        }
        if (key === "disk" && !this.isDisposed() &&
            Date.now() - this.__spaceAt >= (this.__spaceReady ? W.SPACE_POLL_MS : W.SPACE_WAIT_MS)) {
          this.__spaceAt = Date.now();
          this.__takeSpace(await Api.get("/system/usage/disk-space"));
        }
        if (key === "temp") {
          // Üstteki karşılaştırma bu sekmede de canlı kalır; süreç listesi yalnız özeti için istenir.
          const res = await Api.get("/system/usage/processes");
          if (!this.isDisposed() && res.ready) {
            this.__takeSummary(res.summary);
            this.__stamp(res.ts);
          }
          if (!this.isDisposed()) {
            await this.__sensors.poll();
          }
        }
        if (key === "net") {
          this.__takeNet(await Api.get("/system/usage/network"));
        }
      } catch (e) {
        if (!this.isDisposed()) {
          this.__status.setValue(`<span style="color:#e74c3c">Ölçüm alınamadı: ${qx.bom.String.escape(String(e.message || e))}</span>`);
        }
      } finally {
        this.__busy = false;
      }
    },

    __stamp(ts) {
      const at = ts ? new Date(ts * 1000).toLocaleTimeString("tr-TR") : "—";
      this.__status.setValue(`Son ölçüm: ${at} · saniyede bir tazelenir`);
    },

    /**
     * Üstteki karşılaştırma: ana makinenin tamamı (CPU, RAM önbellek hariç, disk meşguliyeti ve hızı, /data diskinin
     * doluluğu, ağ — en yoğun kartın bağlantı hızına göre) ve Ankamon konteyneri (alt çubuktaki değerler).
     * @param sum {Map|null} worker serverusage._summary: {host, ankamon, ncpu}
     */
    __takeSummary(sum) {
      if (this.isDisposed()) {
        return;
      }
      const esc = qx.bom.String.escape;
      const muted = qx.theme.manager.Color.getInstance().resolve("app-muted");
      if (!sum || !sum.host) {
        this.__summary.setHtml(`<div style="padding:4px;color:${muted}">Ana makinenin kullanımı ölçülüyor …</div>`);
        return;
      }
      const F = ankamon.ui.taskmgr.Fmt;
      const W = ankamon.ui.statusbar.ServerUsageWindow;
      const h = sum.host;
      const a = sum.ankamon || {};
      const has = v => v !== null && v !== undefined;
      const pct = v => (has(v) ? F.pct(v, v < 10 ? 1 : 0) : "—");
      const rate = (rd, wr, fmt) => (has(rd) && has(wr) ? `↓${fmt(rd)} ↑${fmt(wr)}` : "");
      const td = "padding:1px 12px 4px 0;vertical-align:top;white-space:nowrap";
      // Yüzdeli hücre: kalın yüzde + ayrıntı + çubuk; title üzerine gelince açıklama.
      const cell = (p, detail, title) => `<td style="${td}" title="${esc(title || "")}"><b>${pct(p)}</b>` +
        (detail ? ` <span style="color:${muted}">${esc(detail)}</span>` : "") + W.meter(p) + "</td>";
      // Yüzdesiz hücre (konteynerde ölçülemeyen/ortak değerler).
      const plain = (text, title, dim) => `<td style="${td}" title="${esc(title || "")}">` +
        `<span style="${dim ? "color:" + muted : ""}">${esc(text || "—")}</span></td>`;
      const head = ["", "CPU", "RAM (önbellek hariç)", "Disk G/Ç", "Disk alanı (/data)", "Ağ"]
        .map(t => `<td style="${td};color:${muted};font-size:11px">${esc(t)}</td>`).join("");
      const ncpu = sum.ncpu || 1;
      const hostCache = has(h.mem_cache) ? ` Ayrıca ${F.sizeB(h.mem_cache)} önbellek (gerektiğinde boşaltılır).` : "";
      const hostRow = [
        `<td style="${td}"><b>Ana makine</b> <span style="color:${muted};font-size:11px">(tamamı)</span></td>`,
        cell(h.cpu, `${ncpu} çekirdek`, `Ana makinenin bütün çekirdeklerinin (${ncpu}) toplam kullanımı — Ankamon ve öteki programlar`),
        cell(h.mem_pct, has(h.mem_used) ? `${F.sizeB(h.mem_used)} / ${F.sizeB(h.mem_total)}` : "",
          "Ana makinede kullanılan bellek (toplam − kullanılabilir), önbellek hariç." + hostCache),
        cell(h.disk_busy, (has(h.disk_busy) ? "meşgul · " : "") + rate(h.disk_rd, h.disk_wr, F.bytesRate),
          "Disk meşguliyeti: diskin ölçüm aralığında okuma/yazmayla geçen süresinin oranı" +
          (h.disk_name ? ` (en meşgul disk: ${h.disk_name})` : "") + ". Hız: ana makinedeki bütün fiziksel disklerin toplamı."),
        cell(h.fs_pct, has(h.fs_used) ? `${F.sizeB(h.fs_used)} / ${F.sizeB(h.fs_size)}` : "",
          "Ankamon'un veri dizininin (/data) bulunduğu diskin doluluğu — diskteki bütün dosyalar"),
        cell(h.net_pct, rate(h.net_rx, h.net_tx, W.bitRate),
          "Ana makinenin bütün ağ kartlarının alma (↓) / gönderme (↑) hızı" +
          (h.net_iface ? `; yüzde en yoğun kartın (${h.net_iface}) bağlantı hızına (${W.linkSpeed(h.net_speed)}) göre` +
            " — alma ya da göndermeden büyüğü" : "; kartların bağlantı hızı okunamadığından yüzde yok"))
      ].join("");
      const memDenom = a.mem_limit ? "konteynere ayrılan bellek sınırına" : "ana makinenin toplam belleğine";
      const ankRow = [
        `<td style="${td}" title="Alt çubuktaki CPU, RAM ve Disk panelleri bu satırdır"><b>Ankamon</b> ` +
          `<span style="color:${muted};font-size:11px">(konteyner)</span></td>`,
        cell(a.cpu, "", `Ankamon konteynerinin CPU kullanımı — ana makinenin ${ncpu} çekirdeğinin toplamına göre (alt çubuktaki CPU)`),
        cell(a.mem_pct, has(a.mem_used) ? F.sizeB(a.mem_used) + (a.mem_limit ? " / " + F.sizeB(a.mem_limit) : "") : "",
          `Ankamon konteynerinin belleği, önbellek hariç; yüzde ${memDenom} göre (alt çubuktaki RAM).` +
          (has(a.mem_cache) ? ` Ayrıca ${F.sizeB(a.mem_cache)} önbellek.` : "") + (a.mem_estimated ?
            " Bu sunucunun çekirdeğinde konteyner bellek sayacı kapalı; değer Ankamon süreçlerinin belleği toplanarak hesaplanır." : "")),
        cell(a.disk_busy, rate(a.disk_rd, a.disk_wr, F.bytesRate),
          "Diskin meşguliyetinden Ankamon'a düşen pay (aktarılan veriye göre) ve konteynerin diske okuma (↓) / yazma (↑) hızı " +
          "(alt çubuktaki Disk)"),
        plain("ana makineyle aynı disk", "Konteynerin kendi diski yok; veri dizini ana makinenin diskindedir — kapladığı alan aşağıda", true),
        plain("ana makineyle ortak", "Ankamon ana makinenin ağını kullanır; alt çubuktaki Ağ ana makinenin tamamıdır", true)
      ].join("");
      this.__summary.setHtml(`<table style="border-collapse:collapse;font-size:12px;line-height:15px">` +
        `<tr>${head}</tr><tr>${hostRow}</tr><tr>${ankRow}</tr></table>`);
    },

    __takeProcs(res) {
      if (this.isDisposed()) {
        return;
      }
      if (!res.ready) {
        this.__status.setValue(`${ankamon.ui.JobSpinner.html()} Ölçülüyor … (ilk ölçüm birkaç saniye sürer)`);
        return;
      }
      const F = ankamon.ui.taskmgr.Fmt;
      const mem = res.mem || {};
      this.__takeSummary(res.summary);
      this.__memTotalKb = (mem.host_total || 0) / 1024;
      res.procs.forEach(p => {
        if (p.service_note) {
          this.__serviceNotes[p.service] = p.service_note;
        }
      });
      const pick = (p, cols) => [p.key].concat(cols.map(c => p[c.id] === undefined ? null : p[c.id]));
      this.__setRows(this.__procTable, res.procs.map(p => pick(p, this.__procCols)));

      // Disk sekmesi: şu an ya da son DISK_ACTIVE_MS içinde diske okuyan/yazan süreçler.
      const now = Date.now();
      const seen = this.__diskSeen;
      const alive = new Set();
      res.procs.forEach(p => {
        alive.add(p.key);
        if (p.disk > 0) {
          seen.set(p.key, now);
        }
      });
      [...seen.keys()].forEach(k => {
        if (!alive.has(k) || now - seen.get(k) > ankamon.ui.statusbar.ServerUsageWindow.DISK_ACTIVE_MS) {
          seen.delete(k);
        }
      });
      this.__setRows(this.__diskTable, res.procs.filter(p => seen.has(p.key)).map(p => pick(p, this.__diskCols)));

      const sum = k => res.procs.reduce((a, p) => a + (Number(p[k]) || 0), 0);
      const mb = bytes => F.sizeB(bytes || 0);
      const parts = [`${res.procs.length} süreç`, `toplam CPU ${F.pct(sum("cpu"))} (${res.ncpu} çekirdeğin toplamına göre)`,
        `süreçlerin özel belleği ${F.memKb(sum("mem"))}`];
      if (mem.used !== null && mem.used !== undefined) {
        const kernel = Math.max(0, (mem.kernel || 0) - (mem.slab_reclaimable || 0));
        parts.push(`konteynerin belleği ${mem.estimated ? "(süreçlerden hesaplandı)" : "önbellek hariç"} ${mb(mem.used)}: ` +
          `özel ${mb(mem.anon)}, paylaşılan ${mb(mem.shmem)}` +
          (kernel ? `, çekirdek ${mb(kernel)}` : "") + (mem.cache ? ` (ayrıca önbellek ${mb(mem.cache)})` : ""));
      }
      this.__procNote.setValue(parts.join(" · ") + "<br>CPU: bütün çekirdeklerin toplamına göre. Disk: okuma + yazma hızı. " +
        "Ağ: sürecin açık TCP bağlantılarının trafiği. Bellek: sürecin yalnız kendine ait belleği — paylaşılan bellek " +
        "(ör. veritabanı tamponları) ve çekirdek belleği süreçlere bölünemez; alt çubuktaki RAM bunları da içerir " +
        "(önbelleği içermez). " +
        "Boş Disk hücresi: sürecin sayaçları okunamıyor (ör. PHP işçileri)." +
        (res.net_ready || this.__currentKey() !== "procs" ? "" : " Ağ sütunu ölçülüyor …"));
      this.__stamp(res.ts);
    },

    __takeSpace(res) {
      if (this.isDisposed()) {
        return;
      }
      const F = ankamon.ui.taskmgr.Fmt;
      const fs = res.fs || null;
      this.__fsTotal = fs ? fs.total : 0;
      this.__spaceReady = !!res.ready && !res.running;
      const disk = fs ? ` · /data diski: ${F.sizeB(fs.total - fs.free)} / ${F.sizeB(fs.total)} kullanılıyor ` +
        `(${F.pct(100 * (fs.total - fs.free) / (fs.total || 1), 0)}), ${F.sizeB(fs.avail)} boş` : "";
      if (!res.ready) {
        this.__spaceStatus.setValue(`${ankamon.ui.JobSpinner.html()} Veri depolarının boyutu ölçülüyor …${disk}`);
        return;
      }
      const when = res.ts ? ankamon.util.Format.ago(Math.round(res.ts)) : "—";
      const took = res.took ? ` (${F.num(res.took, 1)} sn sürdü)` : "";
      this.__spaceStatus.setValue((res.running ? `${ankamon.ui.JobSpinner.html()} Yeniden hesaplanıyor … · ` : "") +
        `Ölçüm: ${when}${took}${disk}`);
      this.__setRows(this.__spaceTable, res.rows.map(r =>
        [r.key, r.store, r.path, r.bytes, fs && fs.total ? 100 * r.bytes / fs.total : null, r.note]));
    },

    __takeNet(res) {
      if (this.isDisposed()) {
        return;
      }
      const W = ankamon.ui.statusbar.ServerUsageWindow;
      this.__takeSummary(res.summary);
      if (!res.ready) {
        this.__status.setValue(`${ankamon.ui.JobSpinner.html()} Ölçülüyor … (ilk ölçüm birkaç saniye sürer)`);
      } else {
        this.__stamp(res.ts);
      }
      const rate = v => (v === null || v === undefined ? null : v);
      const sumOrNull = (a, b) => (a === null || a === undefined || b === null || b === undefined ? null : a + b);
      this.__setRows(this.__ifTable, (res.ifaces || []).map(i => [
        i.name, i.name, i.state === "up" ? "Açık" : (i.state === "down" ? "Kapalı" : i.state), sumOrNull(i.rx, i.tx),
        rate(i.rx), rate(i.tx), W.linkSpeed(i.speed), (i.addrs || []).join(", "), i.mac, i.rx_total, i.tx_total
      ]));
      const names = res.names || {};
      const conns = res.conns || [];
      // connwatch'ın "SSH · <servis>" adı arayüz dilinde (kalıcı kural: «SSH» değil «uzaktan yönetim bağlantısı»).
      const service = name => String(name || "").replace(/^SSH · (.+)$/, "Uzaktan yönetim bağlantısı ($1)")
        .replace(/^SSH$/, "Uzaktan yönetim bağlantısı");
      this.__setRows(this.__connTable, conns.map(c => [
        `${c.local}>${c.remote}`, service(c.service), `${c.proc} (${c.pid})`, c.dir === "out" ? "Giden" : "Gelen", names[c.rip] || "",
        c.remote, c.local, sumOrNull(c.rate_in, c.rate_out), rate(c.rate_in), rate(c.rate_out), c.recv, c.sent
      ]));
      this.__netNote.setValue((res.conns_ready ? `${conns.length} açık bağlantı` : "Bağlantılar ölçülüyor …") +
        " · Arabirimler alt çubuktaki Ağ paneliyle aynıdır (sanal/köprü arabirimleri sayılmaz); sunucu ana makinenin ağını " +
        "kullandığından ana makinedeki öteki programların trafiği de dahildir.<br>Bağlantılar: Ankamon servislerinin " +
        "döngü (127.0.0.1) dışındaki TCP bağlantıları; UDP trafiği (ör. ağ taraması, ping) burada görünmez.");
    }
  }
});
