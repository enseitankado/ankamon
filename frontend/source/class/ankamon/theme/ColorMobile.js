/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Mobil görünüm (kullanıcı isteği 2026-12-15: qooxdoo Mobile Showcase'in «Indigo» teması — qxl.mobileshowcase) renkleri.
 * Değerler qooxdoo mobil temasının kaynağından (qx/mobile/scss/theme/indigo/_styles.scss): vurgu $highlight-color #3D72C9,
 * yazı #222, gezinme çubuğu koyu gri ($color-1 #383838), sayfa zemini $color-5 #E9E9E9, çizgiler $color-4 #BDBDBD.
 * ville.Fluent paletinin vurgu rampası bu maviyle değiştirilir (bkz. Derive.colors).
 *
 * Derive tanım anında çağrıldığından yükleme bağımlılığı açıkça bildirilir.
 * @require(ankamon.theme.Derive)
 */
qx.Theme.define("ankamon.theme.ColorMobile", {
  extend: ville.theme.fluent.Brand1,

  colors: ankamon.theme.Derive.colors(ville.theme.fluent.Brand1, "#3D72C9", {
    "primary": "#3D72C9",
    "secondary": "#646464",
    "surface": "#FFFFFF",
    "error": "#D0021B",
    "text": "#222222",
    "text-primary-on-surface": "#222222",
    "app-background": "#E9E9E9",
    "app-header": "#383838",
    "app-header-text": "#FFFFFF",
    "app-nav": "#FFFFFF",
    "app-border": "#BDBDBD",
    "app-muted": "#646464",
    "app-ok": "#2E8B3A",
    "app-warn": "#B36200",
    "app-error": "#D0021B",
    // Mobil temanın seçili satır/liste öğesi zemini ($list-active-background: lighten(#3D72C9, 20%) → #3D72C9).
    "app-mobile-active": "#3D72C9",
    "app-mobile-active-text": "#FFFFFF"
  })
});
