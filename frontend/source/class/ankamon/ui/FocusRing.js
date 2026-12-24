/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
 * Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com>
 * https://github.com/enseitankado/ankamon
 *
 * Bu program özgür yazılımdır: Free Software Foundation tarafından yayımlanan
 * GNU Affero Genel Kamu Lisansı'nın 3. sürümü ya da (tercihinize bağlı olarak)
 * daha sonraki herhangi bir sürümü koşulları altında yeniden dağıtabilir ve/veya
 * değiştirebilirsiniz.
 *
 * Bu program yararlı olması umuduyla dağıtılmaktadır, ancak HİÇBİR GARANTİSİ
 * YOKTUR; satılabilirlik veya belirli bir amaca uygunluk garantisi dahi
 * verilmez. Ayrıntılar için GNU Affero Genel Kamu Lisansı'na bakınız.
 *
 * Bu programla birlikte GNU Affero Genel Kamu Lisansı'nın bir kopyasını (LICENSE
 * dosyası) almış olmalısınız. Almadıysanız <https://www.gnu.org/licenses/>
 * adresine bakınız.
 *
 * Bu dosyadan (sınıf, işlev ya da işlev içi kod bloğu dahil) alınan her türlü
 * parça da AGPL-3.0-or-later ile lisanslıdır: parçayı kullanan türev eser aynı
 * lisansla yayımlanmalı, bu telif/atıf bildirimi ve değişiklik notu
 * korunmalıdır; değiştirilmiş sürüm ağ üzerinden hizmet olarak sunulursa
 * kullanıcılarına kaynak kodu sunulmalıdır (AGPLv3 madde 4, 5, 7(b) ve 13).
 */

/**
 * Klavye odağının ve zorlanmış renklerin görünürlüğü (kullanıcı isteği 2026-12-24).
 *
 * Odak halkası: Tab ya da ok tuşlarıyla gelinen düğme, liste ve bölme çizgisi çerçevelenir; önceden araç çubuğu düğmelerinde hangi
 * düğmede durulduğu belli değildi (qx tarayıcının çizgisini kapatır, düz düğmelerin süsü de odağı göstermez). Fareyle çalışırken
 * halka çıkmaz: tarayıcının :focus-visible kuralı betikle verilen odakta güvenilmez olduğundan son girdinin türü burada izlenir.
 * Yazı alanlarının odağı temanın kendi çerçevesiyle görünür; pencerenin kendisi çerçevelenmez.
 *
 * Zorlanmış renkler (Windows yüksek karşıtlık): tarayıcı arka plan renklerini siler; yalnız zeminle gösterilen seçili satır, açık
 * menü maddesi ve basılı düğme ayırt edilemiyordu. Seçili grid satırı bunun için aria-selected taşır (ekran okuyucu da okur).
 */
qx.Class.define("ankamon.ui.FocusRing", {
  type: "static",

  statics: {
    KEYS: /^(Tab|Arrow|Home|End|Page|F6|F10|ContextMenu)/,

    CSS: [
      ".ank-klavye .ank-odak{outline:2px solid var(--ank-odak,#0067c0)!important;outline-offset:1px}",
      // Grid, liste ve bölme çizgisi: içindekiler ve komşular çizgiyi örttüğünden halka üste çizilir.
      ".ank-klavye .ank-odak.ic{outline:none!important}",
      ".ank-klavye .ank-odak.ic::after{content:'';position:absolute;inset:0;border:2px solid var(--ank-odak,#0067c0);pointer-events:none;z-index:2147483000}",
      // Kart menü: kartın zemini sayfanınkinden farklı olabildiğinden (açık temada koyu kart) kartın kendi yazı rengi.
      ".ank-klavye :focus>.atz .atz-row.on,.ank-klavye .atz-scroll:focus .atz-row.on{outline:2px solid var(--fg);outline-offset:1px}",
      "@media (forced-colors:active){",
      ".ank-klavye .ank-odak{outline-color:Highlight!important}.ank-klavye .ank-odak.ic::after{border-color:Highlight}.ank-klavye :focus>.atz .atz-row.on{outline-color:CanvasText}",
      ".atz-row.on,.atz-bar>.on,[aria-selected=true],[aria-checked=true],[aria-pressed=true]{forced-color-adjust:none;background:Highlight!important;color:HighlightText!important}",
      ".atz-row.on *,.atz-bar>.on *,[aria-selected=true] *,[aria-checked=true] *,[aria-pressed=true] *{background:none!important;color:HighlightText!important}",
      "}"
    ].join(""),

    __installed: false,

    /** Uygulama açılışında bir kez çağrılır (bkz. Application.main). */
    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const root = document.documentElement;
      window.addEventListener("keydown", e => {
        if (this.KEYS.test(e.key)) {
          root.classList.add("ank-klavye");
        }
      }, true);
      window.addEventListener("pointerdown", () => root.classList.remove("ank-klavye"), true);
      document.head.appendChild(document.createElement("style")).textContent = this.CSS;

      const widget = qx.ui.core.Widget.prototype;
      const { visualizeFocus, visualizeBlur } = widget;
      const own = w => w instanceof qx.ui.form.AbstractField || w instanceof qx.ui.form.Spinner || w instanceof qx.ui.form.ComboBox ||
        w instanceof qx.ui.window.Window || w instanceof ankamon.ui.TazeNav || w instanceof qx.ui.root.Abstract;
      const inner = w => w instanceof qx.ui.table.Table || w instanceof qx.ui.core.scroll.AbstractScrollArea || w instanceof qx.ui.splitpane.Splitter;
      widget.visualizeFocus = function() {
        visualizeFocus.call(this);
        if (!own(this)) {
          (inner(this) ? ["ank-odak", "ic"] : ["ank-odak"]).forEach(name => this.getContentElement().addClass(name));
        }
      };
      widget.visualizeBlur = function() {
        visualizeBlur.call(this);
        ["ank-odak", "ic"].forEach(name => this.getContentElement().removeClass(name));
      };
      this.__markRows(qx.ui.table.rowrenderer.Default.prototype);
    },

    __markRows(proto) {
      const { getRowAttributes, updateDataRowElement } = proto;
      proto.getRowAttributes = function(info) {
        return getRowAttributes.call(this, info) + (info.selected ? 'aria-selected="true" ' : "");
      };
      proto.updateDataRowElement = function(info, el) {
        updateDataRowElement.call(this, info, el);
        if (info.selected) {
          el.setAttribute("aria-selected", "true");
        } else {
          el.removeAttribute("aria-selected");
        }
      };
    }
  }
});
