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
 * Başlıklı bölüm kutusu: simge karesi, ad ve altında tek satırlık durum; sağda bölümün düğmeleri, altta içeriği. Sağlık ▸ Bildirimler
 * ve Sistem ▸ Yedekler aynı görünümü kullanır (kullanıcı isteği 2026-12-29: ekranlar oturaklı ve tutarlı dursun). Renkler temadan
 * gelir ve tema değişince yenilenir.
 */
qx.Class.define("ankamon.ui.SectionCard", {
  extend: qx.ui.container.Composite,

  /** @param opts {Map} {icon: IconSet adı, title, text?: durum satırı, tone?: ok | warn | bad | info} */
  construct(opts) {
    super(new qx.ui.layout.VBox(10));
    ankamon.ui.SectionCard.frame(this).set({ padding: [12, 14], allowGrowX: true, allowGrowY: false });
    this.__icon = opts.icon;
    this.__tone = opts.tone || "info";
    const head = this.__head = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    this.__tile = new qx.ui.basic.Label("").set({ rich: true, alignY: "middle", marginRight: 4, width: 38, height: 38, allowShrinkX: false });
    head.add(this.__tile);
    const names = new qx.ui.container.Composite(new qx.ui.layout.VBox(2)).set({ alignY: "middle", marginRight: 10, allowGrowY: false });
    this.__title = new qx.ui.basic.Label("").set({ rich: true, textColor: "text" });
    // Uzun durum yazısı bölünür: bölünmezse kartı genişletip düğmeleri ekrandan çıkarıyordu.
    this.__text = new qx.ui.basic.Label("").set({ rich: true, wrap: true, allowGrowX: true, textColor: "app-muted" });
    names.add(this.__title);
    names.add(this.__text);
    head.add(names, { flex: 1 });
    this.add(head);
    this.setTitle(opts.title);
    this.setText(opts.text || "");
    this.__paint();
    ankamon.theme.SemanticColor.onThemeChange(this, () => this.__paint());
  },

  statics: {
    /** Kartın çerçevesi ve zemini, başlıksız içerik için de (ör. Bildirimler'de araç çubuğu + grid). @return {qx.ui.container.Composite} */
    frame(widget) {
      return widget.set({ backgroundColor: "surface",
        decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 10 }) });
    }
  },

  members: {
    __head: null,
    __tile: null,
    __title: null,
    __text: null,
    __icon: null,
    __tone: null,

    setTitle(title) {
      this.__title.setValue(`<span style="font-size:15px;font-weight:600">${qx.bom.String.escape(title)}</span>`);
    },

    /** Adın altındaki durum satırı (düz metin); tone verilirse simge karesinin rengi de değişir. */
    setText(text, tone) {
      this.__text.setValue(qx.bom.String.escape(text || ""));
      this.__text.setVisibility(text ? "visible" : "excluded");
      if (tone && tone !== this.__tone) {
        this.__tone = tone;
        this.__paint();
      }
    },

    /** Başlık satırına, adın sağına öğe ekler. @return {qx.ui.core.Widget} */
    addToHead(widget, options) {
      if (widget.setAlignY) {
        widget.set({ alignY: "middle", allowGrowY: false });   // durum yazısı iki satıra inince düğme uzamasın
      }
      this.__head.add(widget, options);
      return widget;
    },

    __paint() {
      const S = ankamon.theme.SemanticColor;
      this.__tile.setValue(`<div style="width:38px;height:38px;border-radius:9px;display:flex;align-items:center;justify-content:center;` +
        `background:${S.tint(this.__tone, 0.14)};color:${S.status(this.__tone)}">${ankamon.ui.IconSet.svg(this.__icon, 20, "display:block")}</div>`);
    }
  }
});
