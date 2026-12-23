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
 * Ekranlar ▸ eklenti görünümü (ör. Mimari) sekmesi: bina adı rozeti (kullanıcı isteği 2026-12-23: metin zeminle uyumsuzdu).
 *
 * Zemin ve yazı rengi temanın düğme görünümüne bırakılmaz: Fluent ve Ankamon temalarında düğmenin etiketi kendi renginde
 * boyanır (düğmeye verilen textColor ona ulaşmaz), bazılarında düğme zemini degrade olduğundan seçili sekme ayırt edilmez.
 * Burada zemin temanın renklerinden seçilir, yazı da o zeminde en okunur olan (koyu/açık) olur; ikisi etikete doğrudan yazılır.
 */
qx.Class.define("ankamon.ui.devices.PlanTab", {
  extend: qx.ui.form.Button,

  statics: {
    DARK: "#17191c",
    LIGHT: "#ffffff",

    /** WCAG bağıl parlaklığı. */
    __luminance(hex) {
      const [r, g, b] = qx.util.ColorUtil.stringToRgb(hex).map(v => (v /= 255) <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    },

    /** @return {Number} iki rengin WCAG karşıtlık oranı */
    contrast(a, b) {
      const [x, y] = [this.__luminance(a), this.__luminance(b)].sort((m, n) => n - m);
      return (x + 0.05) / (y + 0.05);
    },

    /** @return {String} zeminde karşıtlığı yüksek olan yazı rengi */
    textOn(bg) {
      return this.contrast(bg, this.LIGHT) >= this.contrast(bg, this.DARK) ? this.LIGHT : this.DARK;
    },

    /**
     * Zemin ve üstündeki yazı: orta tonda (ör. macOS mavisi) ne koyu ne açık yazı 4,5'e ulaşır; beyaz yazı yakınsa o seçilir ve
     * zemin gerektiği kadar koyulaştırılır.
     * @return {Map} {bg, text}
     */
    pair(bg) {
      const text = this.contrast(bg, this.LIGHT) >= 3.4 ? this.LIGHT : this.textOn(bg);
      const away = text === this.LIGHT ? 0 : 255;
      for (let i = 0; i < 20 && this.contrast(bg, text) < 4.6; i++) {
        bg = qx.util.ColorUtil.rgbToHexString(qx.util.ColorUtil.stringToRgb(bg).map(v => Math.round(v + (away - v) * 0.04)));
      }
      return { bg, text };
    }
  },

  construct(label, tip) {
    super(label);
    this.set({ appearance: "atom", padding: [3, 12], cursor: "pointer", toolTipText: tip || null });
    ["pointerover", "pointerout", "focusin", "focusout"].forEach(type => this.addListener(type, this.__paint, this));
    this.__paint();
  },

  properties: {
    /** Seçili sekme mi. */
    active: { check: "Boolean", init: false, apply: "__paint" }
  },

  members: {
    __paint() {
      const S = ankamon.theme.SemanticColor;
      const page = S.resolve("app-background", "#ffffff");
      const accent = S.resolve("primary", S.resolve("background-selected", "#0067c0"));
      const { bg, text } = this.self(arguments).pair(this.getActive() ? accent : S.mix("app-background", this.hasState("hovered") ? "primary" : "app-muted", this.hasState("hovered") ? 0.18 : 0.12));
      this.set({
        backgroundColor: bg,
        textColor: text,
        font: "bold",
        decorator: new qx.ui.decoration.Decorator().set({
          width: 1, radius: 6,
          color: this.hasState("focused") ? this.self(arguments).textOn(page) : this.getActive() ? bg : S.resolve("app-border", bg)
        })
      });
      this.getChildControl("label").set({ textColor: text, backgroundColor: "transparent" });
    }
  }
});
