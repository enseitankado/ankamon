/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * «Ankamon Taze»: macOS Açık'ın kopyası; sol ağaç menü yerine kart görünümlü, katlanınca simge şeridine dönen sol menü
 * (ui.TazeNav — bkz. Registry.isTaze). Anahtar: "ankamon-taze".
 *
 * @asset(qx/icon/Tango/*)
 */
qx.Theme.define("ankamon.theme.ThemeTaze", {
  meta: {
    color: ankamon.theme.ColorTaze,
    decoration: ville.theme.fluent.Decoration,
    font: ankamon.theme.FontMac,
    icon: qx.theme.icon.Tango,
    appearance: ville.theme.fluent.Appearance
  }
});
