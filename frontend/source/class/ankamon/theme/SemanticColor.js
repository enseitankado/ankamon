/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
 * Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com> — https://github.com/enseitankado/ankamon
 * Bu dosya AGPL-3.0-or-later ile lisanslıdır (bkz. LICENSE).
 */

/**
 * Durum/anlam renklerini GEÇERLİ temanın renk tokenlarından çözen tek kaynak (kullanıcı isteği 2026-12-22: Sağlık ▸ Durum,
 * Genel bakış ve Eklentiler sayfalarında sabit turuncu/mavi yerine temayla uyumlu renkler). Rich HTML (style="color:…") ve
 * tuval için somut «#rrggbb» gerekir; qx tema renk adını burada çözeriz, böylece tema değişince renkler de değişir.
 *
 * Roller:
 *   ok    → app-ok     (olumlu / sorun yok)
 *   warn  → app-warn   (dikkat)
 *   error → error      (acil / hata)       — "bad" eşanlamlı
 *   info  → primary    (bilgi; temanın vurgu rengi)  — "accent" eşanlamlı
 *   muted → app-muted  (ikincil metin)
 *   brand → app-header  (koyu marka tonu; ikinci bir ayırt edici renk gerektiğinde)
 *   border→ app-border
 *   surface, app-background: doğrudan ad verilerek de çözülebilir.
 * Bilinmeyen rol doğrudan tema renk adı sayılır (ör. resolve("app-nav")).
 */
qx.Class.define("ankamon.theme.SemanticColor", {
  type: "static",

  statics: {
    ROLES: {
      ok: "app-ok", warn: "app-warn", error: "error", bad: "error",
      info: "primary", accent: "primary", muted: "app-muted", brand: "app-header", border: "app-border"
    },

    /**
     * Rolün (ya da doğrudan tema renk adının) geçerli temadaki «#rrggbb» karşılığı.
     * @param role {String} ROLES anahtarı ya da tema renk adı
     * @param fallback {String?} çözülemezse dönecek renk (varsayılan "#5f6368")
     * @return {String}
     */
    resolve(role, fallback) {
      const name = this.ROLES[role] || role;
      try {
        return qx.theme.manager.Color.getInstance().resolve(name) || fallback || "#5f6368";
      } catch (e) {
        return fallback || "#5f6368";
      }
    },

    /** İki rengin (rol, tema renk adı ya da «#rrggbb») karşıtlık oranı, WCAG: 1 (aynı) … 21 (siyah/beyaz). @return {Number} */
    contrast(a, b) {
      const [x, y] = [a, b].map(color => {
        const rgb = qx.util.ColorUtil.stringToRgb(String(color).startsWith("#") ? color : this.resolve(color));
        const [r, g, bl] = rgb.map(c => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
      });
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    },

    /** Zeminin üstünde okunan yazı rengi: temanın yazısı yeterince seçiliyorsa (4,5) o, değilse siyaha/beyaza yakın olan. */
    readableOn(bg) {
      const best = [this.resolve("text-primary-on-surface", "#1f1f23"), "#1f1f23", "#ffffff"];
      return best.find(color => this.contrast(color, bg) >= 4.5) || best.sort((a, b) => this.contrast(b, bg) - this.contrast(a, bg))[0];
    },

    /**
     * Rolün yarı saydam hâli (satır içi HTML zemin/rozet için): rgba(r,g,b,alpha). Not: qx widget'ın backgroundColor
     * özelliği rgba'yı doğrulamada reddedebilir — orada mix() ile üretilen somut hex kullanın.
     * @param role {String}
     * @param alpha {Number} 0..1
     * @return {String}
     */
    tint(role, alpha) {
      try {
        const rgb = qx.util.ColorUtil.stringToRgb(this.resolve(role));
        return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`;
      } catch (e) {
        return `rgba(128,128,128,${alpha})`;
      }
    },

    /**
     * İki rolün (ya da renk adının) somut «#rrggbb» karışımı — widget backgroundColor'ı için güvenli (yumuşak tonlu zemin).
     * @param a {String} ilk rol/ad
     * @param b {String} ikinci rol/ad
     * @param ratio {Number} 0 = tam a, 1 = tam b
     * @return {String}
     */
    mix(a, b, ratio) {
      try {
        const C = qx.util.ColorUtil;
        const x = C.stringToRgb(this.resolve(a));
        const y = C.stringToRgb(this.resolve(b));
        return C.rgbToHexString([0, 1, 2].map(i => Math.round(x[i] + (y[i] - x[i]) * ratio)));
      } catch (e) {
        return this.resolve(a);
      }
    }
  }
});
