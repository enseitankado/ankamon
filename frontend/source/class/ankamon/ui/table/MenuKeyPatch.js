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
 * Menü tuşu ve Shift+F10 grid'lerde odaktaki satırın sağ tık menüsünü açar (kullanıcı isteği 2026-12-24) — bütün qx tablolarında,
 * eklentilerinkiler dahil. Menü ok tuşlarıyla gezilir, Esc ile kapanır. Sayfa kodu değişmez: menüler "cellContextmenu" olayını ya da
 * tablonun contextMenu özelliğini dinler, ikisi de farenin yolundan çalışır.
 */
qx.Class.define("ankamon.ui.table.MenuKeyPatch", {
  type: "static",

  statics: {
    __installed: false,
    /** Tuşla açıldı: tarayıcının aynı tuş için ayrıca göndereceği "contextmenu" yutulur (bu ana dek, epoch ms). */
    __mutedUntil: 0,

    /** Uygulama açılışında bir kez çağrılır (bkz. Application.main). */
    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const self = this;
      const proto = qx.ui.table.Table.prototype;
      const down = proto._onKeyDown;
      proto._onKeyDown = function(e) {
        const key = e.getKeyIdentifier();
        if ((key === "Apps" || (key === "F10" && e.isShiftPressed())) && !this.isEditing() && self.open(this)) {
          self.__mutedUntil = Infinity;
          e.stop();
          return;
        }
        down.call(this, e);
      };
      window.addEventListener("keyup", () => {
        if (this.__mutedUntil === Infinity) {
          this.__mutedUntil = Date.now() + 200;
        }
      }, true);
      window.addEventListener("contextmenu", e => {
        if (Date.now() < this.__mutedUntil && e.isTrusted && e.button !== 2) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      }, true);
      window.addEventListener("pointerdown", () => {
        this.__mutedUntil = 0;
      }, true);
    },

    /** Odaktaki (yoksa ilk seçili) satırın menüsünü o hücrenin altında açar. @return {Boolean} satır vardı */
    open(table) {
      const model = table.getSelectionModel();
      let row = table.getFocusedRow();
      if (row === null || row === undefined || row < 0) {
        row = model.isSelectionEmpty() ? null : model.getSelectedRanges()[0].minIndex;
      }
      if (row === null || row >= table.getTableModel().getRowCount()) {
        return false;
      }
      if (!model.isSelectedIndex(row)) {
        model.setSelectionInterval(row, row);
      }
      const columns = table.getTableColumnModel();
      let col = table.getFocusedColumn();
      if (col === null || col === undefined || !columns.isColumnVisible(col)) {
        col = columns.getVisibleColumnAtX(0);
      }
      table.scrollCellVisible(col, row);
      const scroller = this.__scrollerOf(table, col);
      const pane = scroller.getTablePane();
      const box = scroller.getPaneClipper().getContentLocation();
      const left = Math.max(box.left + 4, Math.min(box.right - 4, pane.getContentLocation().left + scroller.getTablePaneModel().getColumnLeft(col) + 12));
      const bottom = Math.max(box.top, Math.min(box.bottom, box.top + (row + 1) * table.getRowHeight() - scroller.getScrollY()));
      const source = pane.getContentElement().getDomElement();
      const native = new MouseEvent("contextmenu", { clientX: left, clientY: bottom, button: 2, bubbles: true, cancelable: true, view: window });
      const event = qx.event.Registration.createEvent("contextmenu", qx.event.type.Mouse, [native, source, null, true, true]);
      event.setTarget(pane);
      event.setCurrentTarget(scroller);
      scroller.fireEvent("cellContextmenu", qx.ui.table.pane.CellEvent, [scroller, event, row, col], true);
      const menu = table.getContextMenu();
      if (menu && menu.getChildren().length) {
        menu.openAtPointer(event);
      }
      return true;
    },

    __scrollerOf(table, col) {
      for (const scroller of table._getPaneScrollerArr()) {
        if (scroller.getTablePaneModel().getX(col) !== -1) {
          return scroller;
        }
      }
      return table.getPaneScroller(0);
    }
  }
});
