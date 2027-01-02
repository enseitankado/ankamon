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
 * Varlık grubu ekranının altındaki sekmeler: Cihazlar | Oturumlar | Sensörler (kullanıcı isteği 2027-01-02: «varlık gruplarının
 * menüsü altındaki oturumlar ve sensörler kalksın, varlığın ekranına sekme olarak eklensin, sekme kulakçıkları altta çıksın»).
 *
 * Yalnız çubuğu çizer. Hangi sekmelerin olduğu ve basınca ne açılacağı ui.Shell'dedir (groupScreens): her sekme ayrı bir sayfadır
 * ve sol menü ağacında düğümü durur (pathOnly — menüde görünmez, üstteki yol gösteriminde görünür). Böylece tarayıcının Geri
 * düğmesi, sayfa yenileme ve bağlantılar sekmelerde de çalışır. Standart modda içerik alanının, masaüstü modunda grubun
 * penceresinin altında durur (ui.desktop.PageWindow). Tek sekme kalıyorsa çubuk çıkmaz.
 */
qx.Class.define("ankamon.ui.GroupScreenTabs", {
  extend: qx.ui.container.Composite,

  events: {
    /** Sekmeye basıldı: anahtarı (bkz. present). */
    pick: "qx.event.type.Data"
  },

  construct() {
    super(new qx.ui.layout.HBox(3));
    this.set({ visibility: "excluded", allowGrowY: false, paddingLeft: 16, paddingRight: 16, zIndex: 11 });
    if (!ankamon.theme.Registry.card()) { // sayfanın alt boşluğuna çıkar: kulakçık sayfanın çerçevesine değsin (kart temalarında zaten değiyor)
      this.setMarginTop(-9);
    }
    this.getContentElement().setAttribute("role", "tablist");
    this.getContentElement().setAttribute("aria-label", "Grup ekranının sekmeleri");
    this.__ears = new Map();
    this.addListener("keypress", this.__onKey, this);
    ankamon.theme.SemanticColor.onThemeChange(this, () => this.__paint());
  },

  members: {
    __ears: null,
    __selected: null,
    __signature: "",

    /**
     * @param tabs {Array} [{key, label, icon: ui.IconSet adı, tip}] — boş ya da tek öğeliyse çubuk gizlenir
     * @param selected {String|null} açık sekmenin anahtarı
     */
    present(tabs, selected) {
      if (tabs.length < 2) {
        this.exclude();
        return;
      }
      const signature = JSON.stringify(tabs.map(t => [t.key, t.label, t.tip]));
      if (signature !== this.__signature) {
        this.__signature = signature;
        this.removeAll().forEach(w => w.destroy());
        this.__ears.clear();
        tabs.forEach(tab => {
          const ear = new qx.ui.basic.Atom(`<span style="display:inline-flex;align-items:center;gap:6px;white-space:nowrap">` +
            `${ankamon.ui.IconSet.svg(tab.icon, 15, "display:block")}${qx.bom.String.escape(tab.label)}</span>`).set({
            rich: true, padding: [4, 14, 5, 12], cursor: "pointer", focusable: true, center: true, minWidth: 92
          });
          if (tab.tip) { // ipucu kulakçığın üstünde açılır: komşu sekmeyi örtmesin
            ear.setToolTip(new qx.ui.tooltip.ToolTip(tab.tip).set({ placeMethod: "widget", position: "top-left", showTimeout: 700 }));
          }
          const el = ear.getContentElement();
          el.setAttribute("role", "tab");
          el.setAttribute("data-grup-sekmesi", tab.key);
          ear.addListener("tap", () => this.fireDataEvent("pick", tab.key));
          ear.addListener("pointerover", () => this.__paint(tab.key));
          ear.addListener("pointerout", () => this.__paint());
          this.__ears.set(tab.key, ear);
          this.add(ear);
        });
      }
      this.__selected = selected;
      this.__paint();
      this.setVisibility("visible");
    },

    /** ←/→ sekmeler arasında gezer, Enter ya da boşluk açar. */
    __onKey(e) {
      const ears = [...this.__ears.entries()];
      const at = ears.findIndex(pair => pair[1].hasState("focused"));
      const key = e.getKeyIdentifier();
      if (at < 0) {
        return;
      }
      if (key === "Left" || key === "Right") {
        ears[(at + (key === "Left" ? -1 : 1) + ears.length) % ears.length][1].focus();
        e.stop();
      } else if (key === "Enter" || key === "Space") {
        this.fireDataEvent("pick", ears[at][0]);
        e.stop();
      }
    },

    /**
     * Kulakçık içeriğin alt kenarından sarkar: seçili olan içerikle aynı zemindedir ve kenar çizgisini keser, ötekiler menü
     * zemininde ve bir tık kısadır.
     */
    __paint(hover) {
      const S = ankamon.theme.SemanticColor;
      const card = ankamon.theme.Registry.card();
      const face = S.resolve(card ? "surface" : "app-background", "#ffffff");
      const rest = S.mix(face, "text-primary-on-surface", 0.05);
      const over = S.mix(face, "primary", 0.14);
      const accent = S.resolve("primary", "#1a73e8");
      const edge = S.resolve("app-border", "#d0d0d0");
      this.__ears.forEach((ear, key) => {
        const on = key === this.__selected;
        const fill = on ? face : key === hover ? over : rest;
        ear.setDecorator(new qx.ui.decoration.Decorator().set({
          backgroundColor: fill, radiusBottomLeft: 8, radiusBottomRight: 8, style: "solid",
          widthTop: on ? 0 : 1, widthLeft: 1, widthRight: 1, widthBottom: on ? 2 : 1,
          colorTop: edge, colorLeft: edge, colorRight: edge, colorBottom: on ? accent : edge
        }));
        ear.set({ marginTop: on ? -1 : 0, marginBottom: on ? 2 : 5 });
        const label = ear.getChildControl("label");
        label.setTextColor(on ? S.readableOn(fill) : "app-muted");
        label.setFont(on ? "bold" : "default");
        ear.getContentElement().setAttribute("aria-selected", on ? "true" : "false");
      });
    }
  },

  destruct() {
    this.__ears = null;
  }
});
