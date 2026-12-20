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
 * Pencere yöneticisi penceresi (bkz. ui.winfleet.WinFleetTracker; alt çubuk "▣ N pencere" ▸ Pencereleri yönet ya da
 * Alt+Shift+W): bütün açık pencerelerin aranabilir listesi — başlık/türe göre süzme, tür seçimi, çoklu seçim (Ctrl /
 * Shift), seçilenleri öne getir / küçült / geri getir / döşe / basamakla / kapat. Seçim yoksa işlemler listede görünen
 * (süzülmüş) pencerelere uygulanır. Satıra çift tıklama ya da Enter: o pencere öne gelir.
 *
 * Liste pencereler açılıp kapandıkça kendini tazeler (seçim korunur). Tek örnek; filonun kendi penceresi olduğundan
 * sayılmaz ve toplu işlemlerden etkilenmez (userData "ankamon.winfleet.ignore").
 *
 * Kullanıcı isteği 2026-12-07: bütün pencerelerin her zaman üstünde durur (alwaysOnTop — öne getirilen pencereler de altında
 * kalır; onay kutuları gibi kipli pencereler qx'te yine bunun üstündedir) ve öteki pencerelerden kolay ayrılsın diye içi ile
 * başlık çubuğu temanın vurgu renginin arka plana hafifçe karıştırılmış tonundadır (__tint; tema değişince yeniden hesaplanır).
 */
qx.Class.define("ankamon.ui.winfleet.WinFleetManager", {
  extend: qx.ui.window.Window,

  statics: {
    __instance: null,
    ALL_KINDS: "",

    /** Açar (açıksa öne getirir); kind verilirse o türe süzülür. */
    open(kind) {
      let win = this.__instance;
      if (!win || win.isDisposed()) {
        win = this.__instance = new ankamon.ui.winfleet.WinFleetManager();
      }
      ankamon.ui.winfleet.WinFleetBurstNotice.hide();
      win.showKind(kind || null);
      if (!win.isVisible()) {
        win.open();
        win.center();
      }
      win.setActive(true);
      win.focusFilter();
    },

    /** @return {ankamon.ui.winfleet.WinFleetManager|null} açılmış örnek */
    getInstance() {
      const win = this.__instance;
      return win && !win.isDisposed() ? win : null;
    },

    toggle() {
      const win = this.__instance;
      if (win && !win.isDisposed() && win.isVisible() && win.isActive()) {
        win.close();
      } else {
        this.open();
      }
    }
  },

  construct() {
    super("Pencereler");
    this.setUserData("ankamon.winfleet.ignore", true);
    this.set({
      layout: new qx.ui.layout.VBox(8), contentPadding: 10, width: 620, height: 460,
      showMaximize: true, allowMaximize: true, showMinimize: true, allowMinimize: true, alwaysOnTop: true
    });
    this.__tint();
    qx.theme.manager.Color.getInstance().addListener("changeTheme", this.__retint, this);
    const T = ankamon.ui.winfleet.WinFleetTracker;

    // Satırlar saydam: Fluent tabanlı temalarda her kap kendi zeminini çizer, düğme satırı tonlu pencerede ayrı renkte bir
    // şerit gibi duruyordu (kullanıcı isteği 2026-12-20).
    const top = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" })).set({ backgroundColor: "transparent" });
    this.__filter = new qx.ui.form.TextField().set({ placeholder: "Süz… (başlık ya da tür)", liveUpdate: true });
    // Dolu süzgeç kutusu vurgu tonuna boyanır (kullanıcı isteği 2026-11-26, bkz. ui.table.ActiveFilterTint).
    ankamon.ui.table.ActiveFilterTint.attach(this.__filter);
    this.__filter.addListener("changeValue", () => this.__refresh());
    this.__filter.addListener("keypress", e => {
      if (e.getKeyIdentifier() === "Down") {
        this.__table.focus();
        if (this.__table.getTableModel().getRowCount()) {
          this.__table.getSelectionModel().setSelectionInterval(0, 0);
          this.__table.setFocusedCell(0, 0, true);
        }
      }
    });
    top.add(this.__filter, { flex: 1 });
    this.__kind = new qx.ui.form.SelectBox().set({ width: 200 });
    this.__kind.addListener("changeSelection", () => {
      if (!this.__fillingKinds) {
        this.__refresh();
      }
    });
    top.add(this.__kind);
    this.add(top);

    const model = new qx.ui.table.model.Simple();
    model.setColumns(["Başlık", "Tür", "Durum"]);
    const table = this.__table = new qx.ui.table.Table(model, {
      tableColumnModel: obj => new qx.ui.table.columnmodel.Resize(obj)
    }).set({ statusBarVisible: false, showCellFocusIndicator: false, columnVisibilityButtonVisible: true });
    table.getSelectionModel().setSelectionMode(qx.ui.table.selection.Model.MULTIPLE_INTERVAL_SELECTION);
    const behavior = table.getTableColumnModel().getBehavior();
    behavior.setWidth(0, "3*");
    behavior.setWidth(1, "1*");
    behavior.setWidth(2, 100);
    table.getSelectionModel().addListener("changeSelection", () => this.__updateHint());
    table.addListener("cellDbltap", e => {
      const win = this.__winAt(e.getRow());
      if (win) {
        ankamon.ui.winfleet.WinFleetOps.bringToFront([win]);
      }
    });
    table.addListener("keypress", e => {
      if (e.getKeyIdentifier() === "Enter") {
        ankamon.ui.winfleet.WinFleetOps.bringToFront(this.__selected());
      } else if (e.getKeyIdentifier() === "Delete") {
        this.__run("close");
      }
    });
    this.add(table, { flex: 1 });

    this.__hint = new qx.ui.basic.Label("").set({ textColor: "app-muted", rich: true, backgroundColor: "transparent" });
    this.add(this.__hint);

    const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(6)).set({ backgroundColor: "transparent" });
    const button = (label, op, tip) => {
      const b = new qx.ui.form.Button(label).set({ toolTipText: tip || null });
      b.addListener("execute", () => this.__run(op));
      row.add(b);
      return b;
    };
    button("Öne getir", "bringToFront", "Seçilenleri açar ve öne getirir (Enter / çift tıklama)");
    button("Küçült", "minimize");
    button("Geri getir", "restore", "Küçültülmüş olanları geri açar");
    button("Döşe", "tile", "Izgara düzeninde yerleştirir");
    button("Basamakla", "cascade");
    button("Yalnız bunlar", "showOnly", "Bunlar açılır, öteki bütün pencereler küçültülür");
    row.add(new qx.ui.core.Spacer(), { flex: 1 });
    button("Kapat", "close", "Kaydedilmemiş değişikliği olan pencereler için önce onay sorulur (Delete)");
    this.add(row);

    this.__onChange = new qx.util.DeferredCall(() => this.__refresh());
    qx.event.message.Bus.subscribe(T.CHANGED, this.__changed, this);
    this.addListener("appear", () => this.__refresh());
  },

  members: {
    // İç alanın ve başlık çubuğunun vurgu karışımı: açık temada hafif, koyu temada biraz daha güçlü (koyu tonlar az ayrışır).
    __TINT_PANE: [0.07, 0.16],
    __TINT_CAPTION: [0.2, 0.32],
    __filter: null,
    __kind: null,
    __table: null,
    __hint: null,
    __onChange: null,
    __fillingKinds: false,
    __kindWanted: null,

    /** Tema rengi karışımları: vurgu rengi (primary) app-background'a karıştırılır (bkz. ui.table.ActiveFilterTint.color). */
    __tint() {
      const C = qx.util.ColorUtil;
      const M = qx.theme.manager.Color.getInstance();
      const rgbOf = (name, fallback) => {
        try {
          return C.stringToRgb(M.resolve(name) || fallback).slice(0, 3);
        } catch (e) {
          return C.cssStringToRgb(fallback).slice(0, 3);
        }
      };
      const bg = rgbOf("app-background", "#ffffff");
      const accent = rgbOf("primary", "#0067c0");
      const dark = (0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2]) / 255 < 0.5 ? 1 : 0;
      const mix = ratio => C.rgbToHexString(bg.map((v, i) => Math.round(v * (1 - ratio[dark]) + accent[i] * ratio[dark])));
      this.getChildControl("pane").setBackgroundColor(mix(this.__TINT_PANE));
      this.getChildControl("captionbar").setBackgroundColor(mix(this.__TINT_CAPTION));
    },

    /** Renk teması Meta.setTheme'in ilk adımı: görünüm teması da yerleşince yeniden boyanır. */
    __retint() {
      qx.event.Timer.once(() => !this.isDisposed() && this.__tint(), this, 0);
    },

    focusFilter() {
      qx.event.Timer.once(() => !this.isDisposed() && this.__filter.focus(), this, 0);
    },

    /** Tür süzgecini ayarlar (null: tüm türler); liste tazelenir. */
    showKind(kind) {
      this.__kindWanted = kind;
      this.__refresh();
    },

    __changed() {
      if (this.isVisible()) {
        this.__onChange.schedule();
      }
    },

    __winAt(row) {
      const data = this.__table.getTableModel().getRowData(row);
      const win = data && data[3];
      return win && !win.isDisposed() ? win : null;
    },

    __selected() {
      const out = [];
      this.__table.getSelectionModel().iterateSelection(i => {
        const w = this.__winAt(i);
        if (w) {
          out.push(w);
        }
      });
      return out;
    },

    __listed() {
      const model = this.__table.getTableModel();
      const out = [];
      for (let i = 0; i < model.getRowCount(); i++) {
        const w = this.__winAt(i);
        if (w) {
          out.push(w);
        }
      }
      return out;
    },

    __targets() {
      const sel = this.__selected();
      return sel.length ? sel : this.__listed();
    },

    __run(op) {
      const wins = this.__targets();
      if (wins.length) {
        ankamon.ui.winfleet.WinFleetOps[op](wins);
      }
    },

    __fillKinds(groups) {
      const current = this.__kindWanted !== null ? this.__kindWanted :
        (this.__kind.getSelection()[0] ? this.__kind.getSelection()[0].getModel() : "");
      this.__kindWanted = null;
      this.__fillingKinds = true;
      try {
        this.__kind.removeAll().forEach(item => item.dispose());
        let total = 0;
        groups.forEach(list => {
          total += list.length;
        });
        const add = (label, value) => {
          const item = new qx.ui.form.ListItem(label, null, value);
          this.__kind.add(item);
          return item;
        };
        let pick = add(`Tüm türler (${total})`, "");
        groups.forEach((list, kind) => {
          const item = add(`${kind} (${list.length})`, kind);
          if (kind === current) {
            pick = item;
          }
        });
        this.__kind.setSelection([pick]);
        return pick.getModel();
      } finally {
        this.__fillingKinds = false;
      }
    },

    __refresh() {
      if (this.isDisposed()) {
        return;
      }
      const T = ankamon.ui.winfleet.WinFleetTracker;
      const wins = T.list();
      const kind = this.__fillKinds(T.groups(wins));
      const needle = String(this.__filter.getValue() || "").toLocaleLowerCase("tr").trim();
      const selected = new Set(this.__selected());
      const rows = [];
      wins.forEach(w => {
        const k = T.kindOf(w);
        if (kind && k !== kind) {
          return;
        }
        const caption = String(w.getCaption() || "Pencere");
        if (needle && !(caption + " " + k).toLocaleLowerCase("tr").includes(needle)) {
          return;
        }
        const state = T.isMinimized(w) ? "Küçültülmüş" : (w.isMaximized() ? "Büyütülmüş" : "Açık");
        rows.push([caption, k, state, w]);
      });
      const model = this.__table.getTableModel();
      const col = model.getSortColumnIndex();
      const asc = model.isSortAscending();
      model.setData(rows, false);
      if (col >= 0) {
        model.sortByColumn(col, asc);
      }
      const sm = this.__table.getSelectionModel();
      sm.resetSelection();
      if (selected.size) {
        for (let i = 0; i < model.getRowCount(); i++) {
          if (selected.has(model.getRowData(i)[3])) {
            sm.addSelectionInterval(i, i);
          }
        }
      }
      this.setCaption(`Pencereler (${wins.length})`);
      this.__updateHint();
    },

    __updateHint() {
      const listed = this.__table.getTableModel().getRowCount();
      const sel = this.__table.getSelectionModel().getSelectedCount();
      this.__hint.setValue(sel ?
        `${sel} pencere seçili — işlemler seçilenlere uygulanır.` :
        `Seçim yok — işlemler listedeki ${listed} pencereye uygulanır. (Ctrl / Shift ile çoklu seçim)`);
    }
  },

  destruct() {
    qx.event.message.Bus.unsubscribe(ankamon.ui.winfleet.WinFleetTracker.CHANGED, this.__changed, this);
    qx.theme.manager.Color.getInstance().removeListener("changeTheme", this.__retint, this);
    this._disposeObjects("__onChange");
  }
});
