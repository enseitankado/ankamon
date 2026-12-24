/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * GNOME Adwaita (Linux) görünümü, koyu — ville.Fluent paletinden türetilmiş (vurgu #3584E4, bkz. Derive.colors) + Ankamon
 * kabuğunun "app-*" ve ortak (surface, error, text-primary-on-surface…) takma adları.
 *
 * Derive tanım anında çağrıldığından yükleme bağımlılığı açıkça bildirilir (derleyici bunu kendisi
 * görmüyor; olmadan paket bu sınıfı Derive'dan önce yükleyip arayüz hiç açılmıyordu).
 * @require(ankamon.theme.Derive)
 */
qx.Theme.define("ankamon.theme.ColorGnomeDark", {
  extend: ville.theme.fluent.Brand1Dark,

  colors: ankamon.theme.Derive.colors(ville.theme.fluent.Brand1Dark, "#3584E4", {
    "primary": "#78AEED",
    "secondary": "#9A9996",
    "surface": "#303030",
    "error": "#FF7B63",
    "text": "#FFFFFF",
    "text-primary-on-surface": "#FFFFFF",
    "app-background": "#242424",
    "app-header": "#303030",
    "app-header-text": "#FFFFFF",
    "app-nav": "#2A2A2A",
    "app-border": "#454545",
    "app-muted": "#9A9996",
    "app-ok": "#33D17A",
    "app-warn": "#F8E45C",
    "app-error": "#FF7B63",
    "light-background": "#3A3A3A" // bölme çizgisi; Fluent koyu paletinde de açık mavi kalmış (2026-12-24)
  })
});
