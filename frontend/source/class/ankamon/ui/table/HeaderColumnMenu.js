/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Sütun başlığına sağ tıklama menüsü — Ankamon'daki TÜM qx tabloları için, eklentiler dahil (kullanıcı isteği 2026-12-15):
 *  - «‹Sütun› sütununu gizle»: tıklanan sütun gizlenir;
 *  - «Soluna sütun göster ▸»: gizli sütunlar listelenir, seçilen sütun görünür olur ve tıklanan sütunun hemen soluna taşınır.
 *
 * Gizleme/gösterme ve taşıma tablonun sütun modeli üzerinden yapılır (setColumnVisible / moveColumn): tabloyu kuran sayfanın
 * kendi kalıcılığı (page.Base __setupColumnPrefs / setupColumnLayout — "visibilityChanged", "orderChanged") olduğu gibi çalışır,
 * tercih kullanıcı başına saklanır.
 *
 * Hangi sütunların kullanıcıya açık olduğu tablonun kendi sütun menüsünden (sağ üstteki düğme) öğrenilir: sayfalar o menüden
 * iç sütunları (kimlik, işaret kutusu…) çıkarır; menüde kalanlar gizlenip gösterilebilir. Bunun için qx sütun menüsü fabrikası
 * her maddeye sütun numarasını yazar. Kendi sütun menüsü olmayan tabloda (GridExport yalnız yazdır/dışa aktar düğmesi açar)
 * başlığı olan her görünür sütun gizlenebilir, «Soluna göster» listesinde yalnız bu menüyle gizlenenler çıkar (iç sütunlar
 * kullanıcıya açılmasın); böyle tablolarda tercih saklanmaz.
 *
 * Tablo kendine `table.setUserData("ankamon.headerMenu", false)` diyerek menüden çıkabilir.
 */
qx.Class.define("ankamon.ui.table.HeaderColumnMenu", {
  type: "static",

  statics: {
    __installed: false,
    /** Sütun maddesine yazılan userData anahtarı (model sütun numarası). */
    COLUMN_KEY: "ankamon.column",
    /** Bu menüyle gizlenen sütunlar (menüsüz tablolarda «Soluna göster» listesi). */
    USER_HIDDEN_KEY: "ankamon.headerMenuHidden",

    /** Uygulama açılışında bir kez çağrılır (bkz. Application.main). */
    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const S = ankamon.ui.table.HeaderColumnMenu;
      // Sütun menüsü maddelerine sütun numarası.
      const buttonProto = qx.ui.table.columnmenu.Button.prototype;
      const factory = buttonProto.factory;
      buttonProto.factory = function (item, options) {
        const made = factory.call(this, item, options);
        if (item === "menu-button" && made && options && typeof options.column === "number") {
          made.setUserData(S.COLUMN_KEY, options.column);
        }
        return made;
      };
      // Başlık alanına sağ tıklama: her Scroller kendi başlık kırpıcısını _createHeaderClipper ile kurar.
      const scrollerProto = qx.ui.table.pane.Scroller.prototype;
      const createClipper = scrollerProto._createHeaderClipper;
      scrollerProto._createHeaderClipper = function () {
        const clipper = createClipper.apply(this, arguments);
        clipper.addListener("contextmenu", e => S.__open(this, e));
        return clipper;
      };
    },

    /** Başlık etiketinden düz metin (bazı başlıklar HTML taşır). */
    __plain(text) {
      const div = document.createElement("div");
      div.innerHTML = String(text === null || text === undefined ? "" : text);
      return (div.textContent || "").replace(/\s+/g, " ").trim();
    },

    /**
     * Kullanıcıya açık sütunlar: [{col, label}] (tablonun x sırasıyla) ve menünün sütun maddelerinden mi öğrenildiği.
     * Sütun menüsü yeniden kurulur (qx bunu her açılışta zaten yapar; sayfaların düzenleme dinleyicileri de çalışır).
     */
    __columns(table) {
      const tm = table.getTableModel();
      const cm = table.getTableColumnModel();
      const listed = new Map();
      if (table.getColumnVisibilityButtonVisible()) {
        try {
          table._initColumnMenu();
          const menu = table.getChildControl("column-button").getMenu();
          menu.getChildren().forEach(child => {
            const col = child.getUserData && child.getUserData(this.COLUMN_KEY);
            if (typeof col === "number" && child.getVisibility() !== "excluded") {
              listed.set(col, this.__plain(child.getLabel()) || this.__plain(tm.getColumnName(col)));
            }
          });
        } catch (err) {
          listed.clear();
        }
      }
      const fromMenu = listed.size > 0;
      const out = [];
      for (let x = 0; x < tm.getColumnCount(); x++) {
        const col = cm.getOverallColumnAtX(x);
        if (fromMenu) {
          if (listed.has(col)) {
            out.push({ col, label: listed.get(col) });
          }
          continue;
        }
        const label = this.__plain(tm.getColumnName(col));
        const userHidden = (table.getUserData(this.USER_HIDDEN_KEY) || []).includes(col);
        if (label && label.toLowerCase() !== "id" && (cm.isColumnVisible(col) || userHidden)) {
          out.push({ col, label });
        }
      }
      return { columns: out, fromMenu };
    },

    /** Sütunu görünür yapar ve `before` sütununun hemen soluna taşır. */
    __showLeftOf(table, col, before) {
      const cm = table.getTableColumnModel();
      cm.setColumnVisible(col, true);
      const from = cm.getOverallX(col);
      const at = cm.getOverallX(before);
      const to = from < at ? at - 1 : at;
      if (from !== to) {
        cm.moveColumn(from, to);
      }
      table.setUserData(this.USER_HIDDEN_KEY, (table.getUserData(this.USER_HIDDEN_KEY) || []).filter(c => c !== col));
    },

    /** Başlık sağ tıklamasında menüyü kurar ve açar. */
    __open(scroller, e) {
      const table = scroller.getTable();
      if (!table || table.isDisposed() || table.getUserData("ankamon.headerMenu") === false) {
        return;
      }
      const col = scroller._getColumnForPageX(e.getDocumentLeft());
      e.preventDefault();
      e.stopPropagation();
      if (col === null || col === undefined) {
        return;
      }
      const cm = table.getTableColumnModel();
      const { columns } = this.__columns(table);
      const here = columns.find(c => c.col === col);
      const visible = columns.filter(c => cm.isColumnVisible(c.col));
      const hidden = columns.filter(c => !cm.isColumnVisible(c.col));
      const name = here ? here.label : this.__plain(table.getTableModel().getColumnName(col));

      const old = table.getUserData("ankamon.headerMenuWidget");
      if (old && !old.isDisposed()) {
        old.destroy();
      }
      const menu = new qx.ui.menu.Menu();
      table.setUserData("ankamon.headerMenuWidget", menu);

      const hide = new qx.ui.menu.Button(name ? `«${name}» sütununu gizle` : "Bu sütunu gizle");
      if (!here) {
        hide.setEnabled(false);
        hide.setToolTipText("Bu sütun gizlenemez.");
      } else if (visible.length <= 1) {
        hide.setEnabled(false);
        hide.setToolTipText("Görünen tek sütun gizlenemez.");
      }
      hide.addListener("execute", () => {
        cm.setColumnVisible(col, false);
        const mine = table.getUserData(this.USER_HIDDEN_KEY) || [];
        if (!mine.includes(col)) {
          table.setUserData(this.USER_HIDDEN_KEY, mine.concat([col]));
        }
      });
      menu.add(hide);

      const sub = new qx.ui.menu.Menu();
      hidden.forEach(c => {
        const item = new qx.ui.menu.Button(c.label);
        item.addListener("execute", () => this.__showLeftOf(table, c.col, col));
        sub.add(item);
      });
      const show = new qx.ui.menu.Button(name ? `«${name}» soluna sütun göster` : "Soluna sütun göster", null, null, sub);
      if (!hidden.length) {
        show.setEnabled(false);
        show.setToolTipText("Gizli sütun yok.");
      }
      menu.add(show);

      menu.addListenerOnce("disappear", () => qx.event.Timer.once(() => {
        if (!menu.isDisposed() && !menu.isVisible()) {
          menu.destroy();
          if (table.getUserData("ankamon.headerMenuWidget") === menu) {
            table.setUserData("ankamon.headerMenuWidget", null);
          }
        }
      }, this, 0));
      menu.openAtPointer(e);
    }
  }
});
