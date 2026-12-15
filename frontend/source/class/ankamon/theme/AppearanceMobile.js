/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Mobil görünümün (bkz. ThemeMobile) dokunmaya uygun görünüm ayarları: ville.Fluent görünümü temel alınır, parmakla
 * dokunulan öğeler (menü ağacı satırı, menü maddesi, düğme, sütun başlığı) qooxdoo mobil temasındaki gibi daha yüksek;
 * seçili ağaç satırı mobil listenin etkin öğesi gibi mavi zemin + beyaz yazı. Fluent'in maddeleri silinmez, stilleri sarılır
 * (include/alias korunur, dönen stilin üstüne yazılır — bkz. Derive.wrapAppearance).
 * @require(ankamon.theme.Derive)
 */
qx.Theme.define("ankamon.theme.AppearanceMobile", {
  extend: ville.theme.fluent.Appearance,

  appearances: {
    "tree-folder": ankamon.theme.Derive.wrapAppearance(ville.theme.fluent.Appearance, "tree-folder", states => ({
      padding: [9, 10, 9, 6],
      backgroundColor: states.selected ? "app-mobile-active" : undefined
    })),
    "tree-folder/label": ankamon.theme.Derive.wrapAppearance(ville.theme.fluent.Appearance, "tree-folder/label", states => ({
      textColor: states.selected ? "app-mobile-active-text" : states.disabled ? "NeutralStrokeDisabled" : "NeutralForeground1"
    })),
    "menu-button": ankamon.theme.Derive.wrapAppearance(ville.theme.fluent.Appearance, "menu-button", states => ({
      padding: [10, 10],
      backgroundColor: states.selected ? "app-mobile-active" : undefined,
      textColor: states.selected ? "app-mobile-active-text" : undefined
    })),
    "button": ankamon.theme.Derive.wrapAppearance(ville.theme.fluent.Appearance, "button", () => ({ padding: [8, 16] })),
    "table-header-cell": ankamon.theme.Derive.wrapAppearance(ville.theme.fluent.Appearance, "table-header-cell",
      () => ({ padding: [10, 8] }))
  }
});
