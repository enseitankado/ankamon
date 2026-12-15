/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Mobil görünüm yazı tipleri (bkz. ColorMobile): qooxdoo mobil Indigo temasının ailesi ($application-font: "Segoe UI",
 * "Slate Pro", sans-serif) ve dokunmatik ekranda okunacak büyüklük — Fluent boyutlarının %15 fazlası (Fluent'in kendi
 * yazı tipleri ve Ankamon'un app-* yazı tipleri birlikte).
 * @require(ankamon.theme.Derive)
 */
qx.Theme.define("ankamon.theme.FontMobile", {
  extend: ankamon.theme.FontFluent,

  fonts: Object.assign(
    ankamon.theme.Derive.fonts(ville.theme.fluent.Font, ["Segoe UI", "Slate Pro", "Roboto", "Helvetica", "sans-serif"],
      ["Consolas", "Cascadia Mono", "DejaVu Sans Mono", "monospace"], 1.15),
    ankamon.theme.Derive.fonts(ankamon.theme.FontFluent, ["Segoe UI", "Slate Pro", "Roboto", "Helvetica", "sans-serif"],
      ["Consolas", "Cascadia Mono", "DejaVu Sans Mono", "monospace"], 1.15))
});
