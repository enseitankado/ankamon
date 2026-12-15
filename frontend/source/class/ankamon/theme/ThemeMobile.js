/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Mobil görünüm (kullanıcı isteği 2026-12-15): qooxdoo Mobile Showcase'in (qxl.mobileshowcase) varsayılan «Indigo» teması —
 * koyu gri üst çubuk, beyaz liste zemini, #3D72C9 vurgu, büyük yazı ve parmakla dokunulacak yükseklikte satırlar. Anahtar:
 * "mobile" (bkz. Registry; touch: true — grid satırları da yükselir, bkz. page.Base). qx.ui.mobile ayrı bir bileşen
 * takımıdır, masaüstü bileşenlerine uygulanamaz: görünüm ville.Fluent üzerine mobil temanın değerleriyle kurulur
 * (ColorMobile, FontMobile, AppearanceMobile).
 * @asset(ville/theme/fluent/decoration/*)
 */
qx.Theme.define("ankamon.theme.ThemeMobile", {
  meta: {
    color: ankamon.theme.ColorMobile,
    decoration: ville.theme.fluent.Decoration,
    font: ankamon.theme.FontMobile,
    icon: qx.theme.icon.Tango,
    appearance: ankamon.theme.AppearanceMobile
  }
});
