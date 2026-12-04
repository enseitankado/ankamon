/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Görev yöneticisi ▸ Ağ hücre çizicisi: hücrenin DEĞERİ düz kalır (sıralama, sütun süzgeci ve hazır değer listesi
 * onunla çalışır), yalnız görünüşü `format(değer, satır)` ile çizilir — süreç adının yanındaki simge, bayt
 * değerlerinin "12,3 KB" yazımı gibi. `format` HTML döndürür; metni kaçırmak çağıranın işidir.
 * @param format {Function} (value, rowData) → HTML
 * @param right {Boolean?} sağa yaslı (sayılar)
 */
qx.Class.define("ankamon.ui.taskmgr.NetCellRenderer", {
  extend: qx.ui.table.cellrenderer.Default,

  construct(format, right = false) {
    super();
    this.__format = format;
    if (right) {
      this.setDefaultCellStyle("text-align:right");
    }
  },

  members: {
    __format: null,

    // overridden
    _getContentHtml(cellInfo) {
      const v = cellInfo.value;
      return v === null || v === undefined || v === "" ? "" : this.__format(v, cellInfo.rowData);
    }
  }
});
