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
 * Varlık listesinin görünüm biçimleri (kullanıcı isteği 2026-12-30): «Liste» düğmesinin ▾ menüsü ve seçilen biçimin gösterimi. Varlıklar
 * ve grup sayfaları aynı sınıfı kullanır; Varlıklar'ın Ekranlar görünümündeki «Liste» düğmesi de Varlıklar'ın nesnesine bağlıdır.
 *
 * getStage() sayfaya tablonun yerine konur: «Ayrıntılar» tablonun kendisidir, öteki biçimlerde tablonun gövdesinin üstünde simgeler
 * (AssetIconView) durur. Sütun başlığı her biçimde görünür: süzgeç kutuları ve sıralama oradadır. Biçim kullanıcı başına saklanır.
 */
qx.Class.define("ankamon.ui.network.AssetViewModes", {
  extend: qx.core.Object,

  /**
   * @param config {Map} {user, prefKey: tercih anahtarı, table, columns: kullanıcı sütunları (model sütunu 2'den başlar),
   *   asset: satır → {type: varlık türü} | {strip: metin, hint: ipucu} (tıklanan şerit) | null (simge görünümlerinde yer almaz)}
   */
  construct(config) {
    super();
    this.__config = config;
    this.__stage = new qx.ui.container.Composite(new qx.ui.layout.Canvas());
    this.__stage.add(config.table, { edge: 0 });
    this.__at = {};
    const F = ankamon.ui.network.AssetViewModes.FIELDS;
    Object.keys(F).forEach(name => { this.__at[name] = 2 + config.columns.findIndex(c => F[name].includes(c.id)); });
  },

  events: {
    /** Biçim değişti (veri: yeni biçimin kimliği). */
    changeMode: "qx.event.type.Data"
  },

  statics: {
    DEFAULT: "details",

    /** Menü sırasıyla. tip: ne gösterdiği. */
    MODES: [
      { id: "large", label: "Büyük simgeler", icon: "viewLarge", tip: "Büyük simge, altında ad" },
      { id: "small", label: "Küçük simgeler", icon: "viewSmall", tip: "Küçük simge, yanında ad; soldan sağa dizilir" },
      { id: "tiles", label: "Döşe", icon: "viewTiles", tip: "Simgenin yanında ad, varlık türü ve IP" },
      { id: "list", label: "Liste", icon: "list", tip: "Küçük simge ve ad; yukarıdan aşağı, sütun sütun dizilir. Ekrana en çok varlık bu görünümde sığar" },
      { id: "content", label: "İçerik", icon: "viewContent", tip: "Satır başına bir varlık: tür, durum, son görülme, IP, MAC, işletim sistemi ve eklenme zamanı" },
      { id: "details", label: "Ayrıntılar", icon: "viewDetails", tip: "Bütün sütunlarıyla tablo" }
    ],

    /** «Sırala» maddeleri: sütun kimlikleri (iki sayfada farklı adlı olanlar birlikte; sayfada olmayan atlanır). */
    SORTS: [
      [["name"], "Ad"], [["status"], "Durum"], [["manageable"], "Yönetilebilir"], [["type"], "Varlık türü"], [["ip_mask", "ip"], "IP"],
      [["os"], "İşletim sistemi"], [["added"], "Eklenme zamanı"]
    ],

    /** Simgede ve ipucunda yazan bilgiler: ad → sütun kimlikleri (Varlıklar ve grup grid'inde farklı olabilir). */
    FIELDS: { name: ["name"], status: ["status"], manageable: ["manageable"], type: ["type"], ip: ["ip_mask", "ip"], mac: ["mac"],
      os: ["os"], model: ["brand_model"], seen: ["seen"], added: ["added"] },

    of(id) {
      return this.MODES.find(m => m.id === id) || this.MODES.find(m => m.id === this.DEFAULT);
    }
  },

  members: {
    __config: null,
    __stage: null,
    __view: null,
    __mode: "details",
    /** Bilgi adı → model sütunu (sayfada yoksa 1: o sütun onay kutusudur, okunmaz). */
    __at: null,

    getStage() {
      return this.__stage;
    },

    /** Geçerli biçim: MODES kaydı. */
    current() {
      return ankamon.ui.network.AssetViewModes.of(this.__mode);
    },

    /** Tablo mu gösteriliyor (alt satırlar yalnız onda). */
    isTable() {
      return this.__mode === "details";
    },

    /** Sayfa kurulurken kayıtlı biçime döner. */
    restore() {
      this.__show(ankamon.ui.network.AssetViewModes.of((this.__config.user.ui_prefs || {})[this.__config.prefKey]).id);
    },

    /** Kullanıcının seçimi: gösterilir ve hesabında saklanır. */
    choose(id) {
      const V = ankamon.ui.network.AssetViewModes;
      ankamon.page.Base.savePref(this.__config.user, this.__config.prefKey, id === V.DEFAULT ? null : id);
      this.__show(id);
    },

    __show(id) {
      if (id === this.__mode) {
        return;
      }
      this.__mode = id;
      const scroller = this.__config.table.getPaneScroller(0);
      // Bazı temalarda satır zemini saydamdır: simgelerin arkasından tablo görünmesin. Bileşenler gizlenmez (qx display:none yapar):
      // başlığın sütun genişletme ve sıralama hesabı gövdenin ekrandaki yerini okur.
      [scroller._paneClipper, scroller.getChildControl("scrollbar-y")].forEach(w =>
        w.getContentElement().setStyle("visibility", this.isTable() ? null : "hidden"));
      if (this.isTable()) {
        this.__view.exclude();
      } else {
        if (!this.__view) {
          this.__view = new ankamon.ui.network.AssetIconView(this.__config.table, row => this.__describe(row));
          this.__stage.add(this.__view, { left: 0, right: 0, top: 0, bottom: 0 });
          scroller._paneClipper.addListener("resize", this.__place, this);
          scroller._paneClipper.addListener("move", this.__place, this);
          this.__place();
        }
        this.__view.setMode(id);
        this.__view.show();
      }
      this.fireDataEvent("changeMode", id);
    },

    /** Satırın simge bilgisi, tablonun o anki hücrelerinden (yazılar tablodakiyle aynı kalır). */
    __describe(row) {
      const own = this.__config.asset(row);
      if (!own || own.strip) {
        return own;
      }
      const out = {};
      Object.keys(this.__at).forEach(name => {
        const value = this.__at[name] >= 2 ? row[this.__at[name]] : "";
        out[name] = value === null || value === undefined ? "" : String(value);
      });
      Object.assign(out, own);
      out.online = ankamon.ui.table.StatusRenderer.ONLINE.includes(out.status);
      out.ready = out.online && out.manageable.startsWith("Evet");
      return out;
    },

    /** Simgeler tablonun gövdesini ve dikey kaydırma çubuğunu örter; başlık ve onu kaydıran yatay çubuk açıkta kalır. */
    __place() {
      const scroller = this.__config.table.getPaneScroller(0);
      const body = scroller._paneClipper.getBounds();
      const all = scroller.getBounds();
      if (body && all) {
        this.__view.setLayoutProperties({ left: 0, right: 0, top: body.top, bottom: Math.max(0, all.height - body.top - body.height) });
      }
    },

    /**
     * «Liste» düğmesinin ▾ kulakçığındaki menü. @param onPick {Function} biçim seçildi (başka bir görünümdeyse çağıran Liste'ye geçer)
     * @param listShown {Boolean} liste o an görünüyor mu: görünmüyorsa hiçbir biçim işaretli değildir
     */
    menu(onPick, listShown) {
      const V = ankamon.ui.network.AssetViewModes;
      const menu = new qx.ui.menu.Menu();
      V.MODES.forEach(mode => menu.add(this.__item(ankamon.ui.IconSet.svg(mode.icon, 17, "display:inline-block;vertical-align:-4px"),
        mode.label, listShown && mode.id === this.__mode, mode.tip, () => {
          this.choose(mode.id);
          onPick();
        })));
      menu.add(new qx.ui.menu.Separator());
      menu.add(ankamon.ui.DeviceOps.menuButton("", "Sırala", null, this.__sortMenu()));
      return menu;
    },

    /** Simgeli madde; seçili olanın sağında ✓. */
    __item(icon, label, on, tip, handler) {
      const item = ankamon.ui.DeviceOps.menuButton(icon, label, handler);
      if (on) {
        item.getChildControl("label").setValue(`${item.getLabel()}<span style="padding-left:14px;font-weight:bold">✓</span>`);
      }
      if (tip) {
        item.setToolTipText(tip);
      }
      return item;
    },

    __sortMenu() {
      const { table, columns } = this.__config;
      const model = table.getTableModel();
      const sorted = model.getSortColumnIndex();
      const asc = model.isSortAscending();
      const menu = new qx.ui.menu.Menu();
      ankamon.ui.network.AssetViewModes.SORTS.forEach(([ids, label]) => {
        const index = columns.findIndex(c => ids.includes(c.id));
        if (index >= 0) {
          menu.add(this.__item("", label, sorted === index + 2, null, () => model.sortByColumn(index + 2, sorted === index + 2 ? asc : true)));
        }
      });
      menu.add(new qx.ui.menu.Separator());
      [["Artan", true], ["Azalan", false]].forEach(([label, value]) => {
        const item = this.__item("", label, sorted >= 0 && asc === value, null, () => model.sortByColumn(sorted, value));
        item.setEnabled(sorted >= 0);
        menu.add(item);
      });
      return menu;
    }
  },

  destruct() {
    // Sahne sayfanın çocuğudur, onunla birlikte yok edilir.
    this.__config = this.__stage = this.__view = null;
  }
});
