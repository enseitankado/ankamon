/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Arayüzde metin olarak yazılmış simgeler (⚙ 🔒 ✕ ▾ … — ui.Shell ICON, düğme/menü etiketleri, hücreler, eklentiler) bütün
 * temalarda aynı GPL simge kümesinden çizilir (kullanıcı isteği 2026-12-20): «Ankamon Simge» yazı tipi yalnız bu karakterleri
 * içerir (unicode-range) ve her yazı tipi ailesinin önüne eklenir; harfler temanın kendi yazı tipinde kalır.
 * Yazı tipini scripts/ankamon-simge-seti.py üretir (kaynak: Fluent-icon-theme, GPL-3.0).
 *
 * @asset(ankamon/simge/*)
 */
qx.Class.define("ankamon.ui.IconFont", {
  type: "static",

  statics: {
    FAMILY: "Ankamon Simge",

    /** Uygulama başlarken bir kez; yazı tipi yüklenince (ya da 3 sn sonra) sonuçlanır — etiketler doğru genişlikte ölçülsün. */
    install() {
      const url = qx.util.ResourceManager.getInstance().toUri("ankamon/simge/ankamon-simge.woff2");
      const style = document.createElement("style");
      style.textContent = `@font-face{font-family:'${this.FAMILY}';src:url('${url}') format('woff2');font-display:block;` +
        "unicode-range:U+2139,U+2190-21FF,U+223F,U+2295-2298,U+2300-23FF,U+25A0-27BF,U+27F3,U+2900-297F,U+29C9,U+2B00-2BFF,U+FF0B,U+1F000-1FAFF}";
      document.head.appendChild(style);
      const proto = qx.bom.Font.prototype;
      const apply = proto._applyFamily;
      const family = this.FAMILY;
      proto._applyFamily = function(value, old) {
        return apply.call(this, value && !value.includes(family) ? [family].concat(value) : value, old);
      };
      if (!document.fonts || !document.fonts.load) {
        return Promise.resolve();
      }
      return Promise.race([
        document.fonts.load(`16px '${family}'`, "✓⚙").catch(() => null),
        new Promise(resolve => setTimeout(resolve, 3000))
      ]);
    }
  }
});
