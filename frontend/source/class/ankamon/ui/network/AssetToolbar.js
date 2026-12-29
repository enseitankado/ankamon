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
 * Ağ ▸ Varlıklar'ın kendi araç çubuğu (kullanıcı isteği 2026-11-24): sayfanın işleri (Şimdi tara, Servisler,
 * Grup oluştur, Ağlar…) ayrı bir düğme satırında değil, cihaz araç çubuğunun (ui.devices.ActionBar) SOLUNDA, onunla aynı
 * satırda ve aynı görünümde ikinci bir panel olarak durur — dikey alan kazanılır. Görünüm ActionBar'ın ortak
 * yardımcılarından gelir (panelLook, flattenTool, toolHtml); simgeler ui.devices.ActionIcons. İşlev kodu sayfadadır.
 *
 * Başka sayfaların simgeli araç çubuğu da budur (kullanıcı isteği 2026-12-23: Zamanlanmış görevler, Hesaplar, Cihaz güveni, Arızalar,
 * Servis çağrıları): bar(…) onu sayfa kenarına hizalı kurar.
 */
qx.Class.define("ankamon.ui.network.AssetToolbar", {
  extend: qx.ui.container.Composite,

  /**
   * @param opts {Map?} {lines: yazıya ayrılan satır sayısı (varsayılan 1; 2: etiketlerde "\n" ile iki satır),
   *   wrap: true → dar pencerede düğmeler alt satıra geçer}
   */
  construct(opts = {}) {
    super(opts.wrap ? new qx.ui.layout.Flow(1, 2).set({ alignY: "middle" }) : new qx.ui.layout.HBox(1).set({ alignY: "middle" }));
    this.__lines = opts.lines || 1;
    this.__colors = ankamon.ui.devices.ActionBar.panelLook(this);
    this.__flat = new qx.ui.decoration.Decorator().set({ radius: 5 });
    // ActionBar'la aynı dolgu/kenar; sağ kenar boşluğu yanındaki çubuğun sol boşluğuyla birleşir.
    this.set({ padding: [3, 6], margin: [6, 0, 8, 8], allowGrowX: false });
    ankamon.ui.ToolbarKeys.attach(this, opts.name);
  },

  statics: {
    /**
     * Sayfa/sekme içindeki tablonun üstünde duran araç çubuğu: dar pencerede sarılır, soldan ve üstten sıfıra dayanmaz.
     * @param tools {Array} addTool tanımları; null öğe grup ayırıcısıdır @return {ankamon.ui.network.AssetToolbar} userData "tools": düğmeler
     */
    bar(tools = []) {
      const bar = new ankamon.ui.network.AssetToolbar({ wrap: true }).set({ margin: [4, 8, 4, 4], allowGrowY: false });
      bar.setUserData("tools", tools.map(spec => (spec ? bar.addTool(spec) : bar.addSeparator())));
      return bar;
    }
  },

  members: {
    /** Düğme grupları arasında ince dikey çizgi. */
    addSeparator() {
      const line = new qx.ui.core.Widget().set({ width: 1, height: 34, allowGrowY: false, alignY: "middle", marginLeft: 5, marginRight: 5,
        backgroundColor: "app-border" });
      this.add(line);
      return line;
    },

    /** Çubuğun içindeki yazı, onay kutusu, seçim kutusu… düğmelerle aynı zemin ve yazı renginde. @return {qx.ui.core.Widget} */
    addControl(widget) {
      widget.set({ alignY: "middle", allowGrowY: false, marginLeft: 8, marginRight: 4 });
      if (widget instanceof qx.ui.basic.Label || widget instanceof qx.ui.form.CheckBox) {
        widget.setTextColor(this.__colors.text);
      }
      this.add(widget);
      return widget;
    },

    __colors: null,
    __flat: null,
    __lines: 1,

    /**
     * Sürgülü ayar (kullanıcı isteği 2026-11-30, Wi-Fi Monitör): üstte değerli yazı, altında sürgü; seçenekler sıralı listeden.
     * @param spec {Map} {label, values: [değer, …], value, text: (değer) → yazı, tip?, handler: (değer) → void}
     *   handler sürükleme durunca (~0,7 sn) bir kez çağrılır; ilk değer tetiklemez
     * @return {qx.ui.container.Composite} userData "ankamon.slider": sürgü
     */
    addSlider(spec) {
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(3)).set({ padding: [4, 8], width: 100, allowGrowY: false, backgroundColor: "transparent" });
      const label = new qx.ui.basic.Label("").set({ rich: true, allowGrowX: true, textAlign: "center", textColor: this.__colors.text });
      const slider = new qx.ui.form.Slider().set({ minimum: 0, maximum: spec.values.length - 1, singleStep: 1, pageStep: 1,
        value: Math.max(0, spec.values.indexOf(spec.value)), height: 16 });
      const show = () => label.setValue(`<div style="font-size:11px;line-height:13px;white-space:nowrap">${qx.bom.String.escape(spec.label)}<br>` +
        `<b>${qx.bom.String.escape(spec.text(spec.values[slider.getValue()]))}</b></div>`);
      show();
      let timer = null;
      let last = slider.getValue();
      slider.addListener("changeValue", () => {
        show();
        if (timer) {
          timer.stop();
        }
        timer = qx.event.Timer.once(() => {
          timer = null;
          if (!slider.isDisposed() && slider.getValue() !== last) {
            last = slider.getValue();
            spec.handler(spec.values[last]);
          }
        }, this, 700);
      });
      box.add(label);
      box.add(slider);
      if (spec.tip) {
        [box, label, slider].forEach(w => w.setToolTipText(spec.tip));
      }
      box.setUserData("ankamon.slider", slider);
      this.add(box);
      return box;
    },

    /**
     * @param spec {Map} {label, icon (ActionIcons adı), tip?, handler: (düğme) → void, menu?: true (yazıya ▾ eklenir),
     *   toggle?: true (iki durumlu düğme: basılı / normal — handler (düğme, açık mı) değer değişince çağrılır; ilk değer
     *   value ile verilir ve handler'ı tetiklemez)}
     * @return {qx.ui.toolbar.Button|qx.ui.toolbar.CheckBox}
     */
    addTool(spec) {
      const Bar = ankamon.ui.devices.ActionBar;
      const button = (spec.toggle ? new qx.ui.toolbar.CheckBox("") : new qx.ui.toolbar.Button(""))
        .set({ rich: true, show: "label", center: true, padding: [4, 3], minWidth: 46 });
      button.setUserData("ankamon.assetTool", spec);
      this.setToolLabel(button, spec.label);
      if (spec.tip) {
        button.setToolTipText(spec.tip);
      }
      Bar.flattenTool(button, this.__colors, this.__flat);
      // Kapalı düğme: ActionBar'daki gibi yazı rengi kalır, yalnız opaklık düşer (temanın soluk yazısıyla okunmuyordu).
      button.addListener("changeEnabled", e => button.setOpacity(e.getData() ? 1 : Bar.OFF_OPACITY));
      if (spec.toggle) {
        // İki durumlu düğme (kullanıcı isteği 2026-11-26, Servisler): basılıyken ActionBar görünüm düğmeleri
        // (addViewControls) gibi temanın vurgu rengiyle dolu — temaların kendi "basılı" görünümü çoğunda belirgin değil.
        button.setValue(!!spec.value);
        this.__paintToggle(button);
        button.addListener("changeValue", e => {
          this.__paintToggle(button);
          spec.handler(button, e.getData());
        });
      } else {
        button.addListener("execute", () => spec.handler(button));
      }
      this.add(button);
      return button;
    },

    /**
     * Grid sütununun hazır seçimli süzgecini araç çubuğundan da açan düğme (kullanıcı isteği 2026-12-29). Etkileşim iki
     * yönlüdür: seçim sütun başlığındaki süzgeç kutusuna yazılır, kutu elle değişince ya da temizlenince düğmenin yazısı ve
     * vurgusu da değişir. Tek kaynak kutudur; düğme ayrı durum tutmaz.
     * @param spec {Map} {label, icon, tip?, fields: () → süzgeç kutuları (Base._addColumnFilters / filterTable; tablo çubuktan sonra
     *   kurulabilir), column: sütun id}
     * @return {qx.ui.toolbar.Button} tablo kurulunca bir kez button.getUserData("ankamon.syncFilter")() çağrılır
     */
    addColumnFilter(spec) {
      const button = this.addTool({ label: spec.label, icon: spec.icon, menu: true, tip: spec.tip,
        handler: b => spec.fields().openChoices(spec.column, b) });
      let watching = false;
      const sync = () => {
        const fields = spec.fields();
        if (!watching) {
          watching = true;
          fields.onFilterChange(sync);
        }
        if (button.isDisposed()) {
          return;
        }
        const text = (fields[spec.column].getValue() || "").trim();
        const chosen = ankamon.page.Base.parseChoices(text);
        const short = value => (value.length > 20 ? value.slice(0, 19) + "…" : value);
        this.setToolLabel(button, !text ? spec.label
          : !chosen ? `${spec.label}: ${short(text)}`
            : chosen.length === 1 ? short(chosen[0] || "(Boş)") : `${spec.label} (${chosen.length})`);
        button.setToolTipText((spec.tip || "") + (text ? `\nSüzülüyor: ${text.replace(/"/g, "").replace(/\s*\|\s*/g, ", ")}` : ""));
        this.__paintToggle(button, !!text);
      };
      button.setUserData("ankamon.syncFilter", sync);
      return button;
    },

    /** İki durumlu düğmenin basılı / normal görünümü (bkz. ActionBar.addViewControls). */
    __paintToggle(button, on = button.getValue()) {
      const mgr = qx.theme.manager.Color.getInstance();
      const accent = ["primary", "background-selected"].find(n => mgr.isDynamic(n)) || "#0067c0";
      const [r, g, b] = qx.util.ColorUtil.cssStringToRgb(mgr.resolve(accent));
      const onAccent = (r * 299 + g * 587 + b * 114) / 1000 >= 130 ? "#111111" : "white";
      button.setUserData("ankamon.checked", on);
      button.setBackgroundColor(on ? accent : "transparent");
      button.getChildControl("label").setTextColor(on ? onAccent : this.__colors.text);
    },

    /** Düğme yazısı (ör. işaretli sayısıyla "Grup oluştur (3)"); simge aynı kalır. */
    setToolLabel(button, label) {
      const spec = button.getUserData("ankamon.assetTool");
      button.setLabel(ankamon.ui.devices.ActionBar.toolHtml(ankamon.ui.devices.ActionIcons.svg(spec.icon),
        label + (spec.menu ? " ▾" : ""), this.__lines));
    }
  }
});
