/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Alt satırlı grid'de satırın açılabildiğini gösteren ok (▸ / ▾) hücresi: normal yazıdan büyük çizilir (kullanıcı isteği
 * 2026-11-30 — Varlıklar ▸ Servisler). Hücre değeri düz metin kalır (süzgeç, dışa aktarma onu kullanır).
 */
qx.Class.define("ankamon.ui.table.ExpandArrowRenderer", {
  extend: qx.ui.table.cellrenderer.Default,

  statics: {
    /** Okun boyu (px). */
    SIZE: 18
  },

  members: {
    // overridden
    _getCellStyle(cellInfo) {
      const style = super._getCellStyle(cellInfo) || "";
      return `${style};font-size:${ankamon.ui.table.ExpandArrowRenderer.SIZE}px;line-height:${Math.max(16, cellInfo.styleHeight - 8)}px;` +
        "padding-top:0;padding-bottom:0;text-align:center;cursor:pointer";
    }
  }
});
