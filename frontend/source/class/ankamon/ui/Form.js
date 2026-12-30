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

/** Etiket + alan satırlarından oluşan basit form ızgarası. */
qx.Class.define("ankamon.ui.Form", {
  extend: qx.ui.container.Composite,

  construct() {
    const layout = new qx.ui.layout.Grid(10, 8);
    layout.setColumnFlex(1, 1);
    layout.setColumnAlign(0, "left", "middle");
    super(layout);
    this.__row = 0;
    this.__fields = {};
  },

  statics: {
    __softSheet: null
  },

  members: {
    __row: null,
    __fields: null,

    /**
     * Alan ekler ve geri döner.
     * @param label {String|qx.ui.core.Widget} etiket metni ya da hazır etiket (ör. uzun etiketi iki satıra kaydıran — bkz.
     *   ui.ExtensionsSettings)
     */
    addField(key, label, widget) {
      this.add(label instanceof qx.ui.core.Widget ? label : new qx.ui.basic.Label(label), { row: this.__row, column: 0 });
      this.add(widget, { row: this.__row, column: 1 });
      this.__fields[key] = widget;
      this.__row++;
      return widget;
    },

    text(key, label, value, placeholder) {
      return this.addField(key, label, new qx.ui.form.TextField(value || "").set({ placeholder: placeholder || null }));
    },

    /** @param warning {Map?} {note, hint}: kutunun yanında uyarı rengiyle kısa not, üzerine gelince ipucu */
    password(key, label, placeholder, warning) {
      const field = new qx.ui.form.PasswordField().set({ placeholder: placeholder || null });
      if (!warning) {
        return this.addField(key, label, field);
      }
      field.setToolTip(ankamon.ui.ToolTipPolicy.wrapped(warning.hint));
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      row.add(field, { flex: 1 });
      row.add(new qx.ui.basic.Label(warning.note).set({ textColor: "app-warn", toolTip: ankamon.ui.ToolTipPolicy.wrapped(warning.hint) }));
      this.add(new qx.ui.basic.Label(label), { row: this.__row, column: 0 });
      this.add(row, { row: this.__row, column: 1 });
      this.__fields[key] = field;
      this.__row++;
      return field;
    },

    /**
     * Metin alanlarının ipucu (placeholder) yazısı temanın ipucu renginden daha açık/soluk (kullanıcı isteği 2026-11-10,
     * Cihaz ekle: örnek değerler girilmiş değer sanılmasın). Renk temanın "text-placeholder"ının yarı saydamı — açık
     * temada açılır, koyu temada söner; tema değişince pencere yeniden açıldığında yeni renk. Firefox'un ::placeholder
     * opacity'si (0.54) sıfırlanır ki iki tarayıcıda aynı görünsün.
     * 2026-12-04 (kullanıcı isteği, Cihaz ayrıntıları: "renkler çok canlı, girilmiş değer gibi algılanıyor"): daha soluk (%45) ve
     * eğik yazı; açılır kutuların (ComboBox — Konum açıklaması, Varlık türü) iç metin kutusu da kapsanır.
     */
    softPlaceholders() {
      const color = qx.theme.manager.Color.getInstance().resolve("text-placeholder") || "#888";
      const rule = `color:color-mix(in srgb, ${color} 45%, transparent) !important;opacity:1;font-style:italic`;
      const sheet = ankamon.ui.Form.__softSheet || (ankamon.ui.Form.__softSheet = qx.bom.Stylesheet.createElement(""));
      qx.bom.Stylesheet.removeAllRules(sheet);
      ["::placeholder", "::-webkit-input-placeholder"].forEach(pseudo => {
        try {
          qx.bom.Stylesheet.addRule(sheet, `input.ankamon-soft-placeholder${pseudo}, textarea.ankamon-soft-placeholder${pseudo}`, rule);
        } catch (e) {
          // tarayıcı bu sözde öğeyi tanımıyor: diğeri yeter
        }
      });
      Object.values(this.__fields).forEach(widget => {
        const field = widget instanceof qx.ui.form.ComboBox ? widget.getChildControl("textfield") : widget;
        if (field instanceof qx.ui.form.AbstractField) {
          field.getContentElement().addClass("ankamon-soft-placeholder");
        }
      });
      return this;
    },

    /**
     * Alanın sağına yalnız simgeli "panoya kopyala" düğmesi koyar (kullanıcı isteği 2026-12-03, Cihaz ayrıntıları: takma ad,
     * IP, MAC). Kopyalanan, alanın o anki değeridir; başarıda simge kısa süre ✓ olur. Alan ızgaradaki yerinden alınıp
     * [alan | düğme] satırına konur (values()/getField aynı alanı döner).
     * @return {qx.ui.form.Button} düğme
     */
    addCopyButton(key) {
      const field = this.__fields[key];
      const props = field.getLayoutProperties();
      this.remove(field);
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(4).set({ alignY: "middle" }));
      row.add(field, { flex: 1 });
      const icon = ankamon.ui.Shell.ICON.copy;
      const button = new qx.ui.form.Button(icon).set({ padding: [1, 6], focusable: false, toolTipText: "Panoya kopyala" });
      button.addListener("execute", async () => {
        const value = String(field.getValue() || "").trim();
        if (!value) {
          return;
        }
        const ok = await ankamon.util.Clipboard.copy(value);
        if (!button.isDisposed()) {
          button.setLabel(ok ? "✓" : "✗");
          button.setToolTipText(ok ? `Kopyalandı: ${value}` : "Kopyalanamadı (tarayıcı izin vermedi)");
          qx.event.Timer.once(() => {
            if (!button.isDisposed()) {
              button.setLabel(icon);
              button.setToolTipText("Panoya kopyala");
            }
          }, null, 1500);
        }
      });
      row.add(button);
      this.add(row, props);
      return button;
    },

    /**
     * Alanı çok hafifçe öne çıkarır (kullanıcı isteği 2026-12-03, Cihaz ayrıntıları: takma ad ve konum açıklaması): arka plan
     * temanın vurgu renginin (primary) çok hafif tonu ve solda ince vurgu çizgisi. Ton kutunun yazı rengine göre seçilir
     * (koyu yazıya açık, açık yazıya koyu — bkz. ui.table.ActiveFilterTint.color); dolu süzgeç tonundan belirgin biçimde
     * daha hafiftir, karışmaz. ComboBox'ta iç metin kutusu boyanır.
     */
    emphasize(key) {
      const widget = this.__fields[key];
      const field = widget instanceof qx.ui.form.ComboBox ? widget.getChildControl("textfield") : widget;
      const paint = () => {
        if (field.isDisposed()) {
          return;
        }
        const C = qx.util.ColorUtil;
        const M = qx.theme.manager.Color.getInstance();
        const rgb = (name, fallback) => {
          try {
            return C.stringToRgb(M.resolve(name) || fallback).slice(0, 3);
          } catch (e) {
            return C.cssStringToRgb(fallback).slice(0, 3);
          }
        };
        const lum = c => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
        const el = field.getContentElement().getDomElement();
        const text = el ? window.getComputedStyle(el).color : null;
        const darkText = lum(text ? C.cssStringToRgb(text).slice(0, 3) : rgb("text", "#202020")) < 0.5;
        let bg = rgb("app-background", "#ffffff");
        if (darkText && lum(bg) < 0.5) {
          bg = [255, 255, 255];
        } else if (!darkText && lum(bg) >= 0.5) {
          bg = [32, 32, 32];
        }
        const accent = rgb("primary", "#0067c0");
        const mix = darkText ? 0.07 : 0.13;
        const tint = C.rgbToHexString(bg.map((v, i) => Math.round(v * (1 - mix) + accent[i] * mix)));
        field.setBackgroundColor(tint);
        if (widget !== field) {
          widget.setBackgroundColor(tint); // ComboBox: açma oku bölümü de aynı tonda
        }
        field.getContentElement().setStyle("boxShadow", `inset 3px 0 0 rgba(${accent.join(",")},.55)`);
      };
      if (field.getContentElement().getDomElement()) {
        paint();
      } else {
        field.addListenerOnce("appear", paint);
      }
      return widget;
    },

    /** Daha önce eklenmiş alan. */
    getField(key) {
      return this.__fields[key];
    },

    /**
     * Onay kutusu: metni kutunun hemen sağında, satır formun bütün genişliğini kullanır; sığmayan metin alt satıra iner (kullanıcı
     * isteği 2026-12-30: uzun metin dar etiket sütununda üç satıra sıkışıyor, yanında boşluk kalıyordu). Metne basmak da işaretler.
     * @param label {String} metin
     * @param html {Boolean?} label hazır HTML (çağıran kaçışlar)
     */
    check(key, label, value, html) {
      const box = new qx.ui.form.CheckBox().set({ value: !!value, rich: true, iconPosition: "top-left", allowGrowX: false });
      box.setLabel(html ? label : qx.bom.String.escape(String(label)));
      this.add(box, { row: this.__row++, column: 0, colSpan: 2 });
      this.__fields[key] = box;
      return box;
    },

    /** @param options {Array} [{value, label}] */
    select(key, label, options, value) {
      const box = new qx.ui.form.SelectBox();
      options.forEach(option => {
        const item = new qx.ui.form.ListItem(option.label, null, option.value);
        box.add(item);
        if (option.value === value) {
          box.setSelection([item]);
        }
      });
      return this.addField(key, label, box);
    },

    /** Bütün alanların değerleri: anahtar → değer. */
    values() {
      const values = {};
      Object.entries(this.__fields).forEach(([key, widget]) => {
        if (widget instanceof qx.ui.form.SelectBox) {
          const item = widget.getSelection()[0];
          values[key] = item ? item.getModel() : "";
        } else {
          const value = widget.getValue();
          values[key] = typeof value === "string" ? value.trim() : value;
        }
      });
      return values;
    }
  }
});
