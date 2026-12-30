/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Metin tabanlı onay kutusu hücre render'ı: işaretliyse ortalanmış kalın "✓", değilse boş.
 *
 * qx.ui.table.cellrenderer.Boolean'ın varsayılan simgeleri (decoration/table/boolean-*.png) yalnız
 * Simple/Classic/Modern dekorasyon temasında var; Tangible'da yok ve görünmez kalıyor. Metin render'ı
 * hiçbir resim kaynağına bağlı olmadığından her temada güvenilir çalışır.
 */
qx.Class.define("ankamon.ui.table.CheckRenderer", {
  extend: qx.ui.table.cellrenderer.Default,

  members: {
    /**
     * Tablonun "checkableRow" userData'sı (kimlik → Boolean, bkz. page.Base._checkAll) satırı işaretlenemez sayıyorsa
     * kutu hiç çizilmez (ör. Varlıklar'da kulakçıkla açılan ağ servisi/paylaşım alt satırları — kullanıcı isteği 2026-12-04).
     */
    __uncheckable(cellInfo) {
      const can = cellInfo.table && cellInfo.table.getUserData("checkableRow");
      return !!(can && cellInfo.rowData && !can(cellInfo.rowData[0]));
    },

    // overridden
    _formatValue(cellInfo) {
      return cellInfo.value && !this.__uncheckable(cellInfo) ? "✓" : "";
    },

    // overridden
    _getCellStyle(cellInfo) {
      if (this.__uncheckable(cellInfo)) {
        return super._getCellStyle(cellInfo);
      }
      // Beyaz, hafif kenarlıklı kare: bir onay kutusu olduğu ilk bakışta anlaşılsın (yalnız metin yüzmesin). Hücre mutlak
      // konumludur, «margin: auto» onu ortalamaz: kutu sütunun sol kenarına yapışıyordu (kullanıcı isteği 2026-12-30). Boşluk
      // hücrenin ölçüsünden hesaplanır; kutu başlıktaki kutunun altında durur, mobil temanın yüksek satırında da ortalıdır.
      const size = 18;
      const gap = full => Math.max(0, Math.floor(((Number(full) || 0) - size) / 2));
      return super._getCellStyle(cellInfo) +
        "text-align:center;line-height:18px;font-weight:bold;color:#0067c0;cursor:pointer;" +
        "background-color:#ffffff;border:1px solid #c0c0c0;border-radius:3px;" +
        `padding:0;width:${size}px;height:${size}px;margin:${gap((cellInfo.styleHeight || 28) - 1)}px 0 0 ${gap(cellInfo.styleWidth)}px;box-sizing:border-box;`;
    }
  }
});
