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
 * Bitişik seçenek şeridi (segmented control): bir görünümün hangi süzgeçle açık olduğunu gösterir ve değiştirir (ör. Zaman
 * çizelgesi ▸ Son 24 saat | Son 7 gün | …). Tek çerçevede durur ve seçili olan dolgulu çizilir; böylece yanındaki işlev
 * düğmelerinden (ör. «Rapor») ilk bakışta ayrılır (kullanıcı isteği 2026-12-26).
 *
 * Seçili seçeneğe yeniden basmak da "pick" olayını verir (aralığı yeniden uygular). select(null): hiçbiri seçili değil
 * (ör. kullanıcı çizelgeyi elle kaydırdı).
 *
 * Az kullanılan seçenekler şeridi uzatmasın diye tek düğmenin menüsüne konabilir: {label, tip?, menu: [{key, label, tip?}]}. Menüden
 * biri seçiliyken düğme onun adını taşır (kullanıcı isteği 2027-01-02: zaman çizelgesi rahatlatıldı).
 */
qx.Class.define("ankamon.ui.SegmentBar", {
  extend: qx.ui.container.Composite,

  events: {
    /** Seçeneğe basıldı: anahtarı. */
    pick: "qx.event.type.Data"
  },

  /** @param items {Array} [{key, label, tip?} | {label, tip?, menu: [{key, label, tip?}]}] */
  construct(items) {
    super(new qx.ui.layout.HBox(1));
    this.set({
      padding: 2, allowGrowX: false, allowGrowY: false, alignY: "middle",
      decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 7 })
    });
    this.__buttons = new Map();
    items.forEach(item => {
      const b = new qx.ui.form.Button(item.menu ? item.label + " ▾" : item.label).set({
        appearance: "atom", padding: [3, 10], cursor: "pointer", toolTipText: item.tip || null
      });
      b.getContentElement().setAttribute("role", "button");
      if (item.menu) {
        b.setUserData("ankamon.segmentMenu", item);
        b.addListener("execute", () => this.__openMenu(b, item));
      } else {
        b.addListener("execute", () => this.fireDataEvent("pick", item.key));
      }
      this.__buttons.set(item.menu ? "menu:" + item.label : item.key, b);
      this.add(b);
    });
    this.__paint();
    ankamon.theme.SemanticColor.onThemeChange(this, () => this.__paint());
  },

  members: {
    __buttons: null,
    __selected: null,

    /** @param key {String|null} seçili görünecek seçenek (null: hiçbiri) — olay vermez */
    select(key) {
      if (key !== this.__selected) {
        this.__selected = key;
        this.__paint();
      }
    },

    /** @return {String|null} */
    getSelected() {
      return this.__selected;
    },

    __openMenu(button, item) {
      const menu = new qx.ui.menu.Menu();
      item.menu.forEach(sub => {
        const entry = new qx.ui.menu.Button(sub.label).set({ toolTipText: sub.tip || null });
        if (sub.key === this.__selected) {
          entry.getChildControl("label").setFont("bold");
        }
        entry.addListener("execute", () => this.fireDataEvent("pick", sub.key));
        menu.add(entry);
      });
      menu.addListenerOnce("disappear", () => qx.event.Timer.once(() => menu.destroy(), null, 0));
      menu.setOpener(button);
      menu.placeToWidget(button, true);
      menu.show();
    },

    __paint() {
      const S = ankamon.theme.SemanticColor;
      const fill = S.resolve("primary", "#1a73e8");
      this.__buttons.forEach((b, key) => {
        const more = b.getUserData("ankamon.segmentMenu");
        const sub = more && more.menu.find(x => x.key === this.__selected);
        const on = more ? !!sub : key === this.__selected;
        if (more) {
          b.setLabel((sub ? sub.label : more.label) + " ▾");
        }
        b.setDecorator(new qx.ui.decoration.Decorator().set({ radius: 5, backgroundColor: on ? fill : "transparent" }));
        // Renk etikete verilir: tema etikete kendi rengini yazdığından düğmeninki görünmüyor, seçili yazı koyu kalıyordu.
        b.getChildControl("label").setTextColor(on ? S.readableOn(fill) : "text-primary-on-surface");
        b.getContentElement().setAttribute("aria-pressed", on ? "true" : "false");
      });
    }
  },

  destruct() {
    this.__buttons = null;
  }
});
