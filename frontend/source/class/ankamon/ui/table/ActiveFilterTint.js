/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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
 * Dolu süzgeç kutusunu renklendirir (kullanıcı isteği 2026-11-26, KALICI KURAL): bir grid süzülürken kutunun arka planı
 * temanın vurgu renginin (primary) arka plana karıştırılmış tonuna döner — açık temada açık, koyu temada koyu bir ton;
 * kutu boşalınca temanın kendi görünümüne döner. Elle yazım, hazır listeden seçim ve sayfa açılırken geri yüklenen
 * kayıtlı süzgeç aynı changeValue olayından geçtiği için hepsinde çalışır.
 *
 * Tek kaynak: bütün sütun başlığı süzgeç kutuları (ui.table.FilterHeaderCell → page.Base._addColumnFilters /
 * _makeFilterable / filterTable, eklentiler dahil) bunu kendiliğinden alır; grid'in üstündeki tek süzgeç kutuları
 * (pencere araç çubukları) `ankamon.ui.table.ActiveFilterTint.attach(kutu)` ile bağlanır.
 *
 * Renk widget'ın backgroundColor'ına yazılır (temanın dekoratörü/çerçevesi korunur; kullanıcı değeri tema değerini ezer).
 * Tema canlı değiştirilebildiğinden (ui.theme.Registry.apply) renk qx.theme.manager.Color "changeTheme"de yeniden hesaplanır.
 */
qx.Class.define("ankamon.ui.table.ActiveFilterTint", {
  type: "static",

  statics: {
    /** Kutu doluyken ipucunun sonuna eklenen satır. */
    NOTE_COLUMN: "Bu sütun süzülüyor — temizleyince bütün satırlar görünür.",
    NOTE_LIST: "Liste süzülüyor — temizleyince bütün satırlar görünür.",

    /** Vurgu renginin arka plana karışma oranı: açık temada hafif, koyu temada biraz daha güçlü (koyu tonlar az ayrışır). */
    __MIX_LIGHT: 0.2,
    __MIX_DARK: 0.34,

    __cache: null,
    __themeHooked: false,

    /**
     * Kutunun (ve isteğe bağlı yanındaki widget'ların, ör. ▾ hazır liste düğmesi) dolu süzgeçte renklenmesini bağlar.
     * @param field {qx.ui.form.TextField} süzgeç kutusu
     * @param opts {Map?} {note: String — ipucuna eklenecek satır (varsayılan NOTE_LIST), also: [qx.ui.core.Widget] —
     *   kutuyla birlikte renklenen widget'lar}
     */
    attach(field, opts = {}) {
      const T = ankamon.ui.table.ActiveFilterTint;
      if (!field || field.getUserData("ankamonActiveFilterTint")) {
        return;
      }
      const note = opts.note || T.NOTE_LIST;
      const widgets = [field].concat(opts.also || []);
      let baseTip = field.getToolTipText();
      let internal = false;
      // text: liveUpdate'siz kutuda (ör. SSH etkinliği) yazılan metin değere ancak odak çıkınca geçer — "input" olayının verisi.
      const update = text => {
        if (field.isDisposed()) {
          return;
        }
        const active = !!String((typeof text === "string" ? text : field.getValue()) || "").trim();
        const color = active ? T.color(field) : null;
        widgets.forEach(w => {
          if (w.isDisposed()) {
            return;
          }
          if (color) {
            w.setBackgroundColor(color);
          } else {
            w.resetBackgroundColor();
          }
        });
        internal = true;
        try {
          field.setToolTipText(active ? (baseTip ? baseTip + " — " : "") + note : baseTip);
        } finally {
          internal = false;
        }
      };
      // İpucunu sonradan çağıran koyar (ör. Base._addColumnFilters): o metin taban olarak saklanır, not ona eklenir.
      field.addListener("changeToolTipText", e => {
        if (!internal) {
          baseTip = e.getData();
          if (String(field.getValue() || "").trim()) {
            update();
          }
        }
      });
      field.addListener("changeValue", () => update());
      field.addListener("input", e => update(e.getData()));
      // Kayıtlı süzgeç kutu çizilmeden yazılır: yazı rengi (ton seçimi, bkz. color) ancak görününce kesinleşir.
      field.addListenerOnce("appear", () => update());
      field.setUserData("ankamonActiveFilterTint", update);
      T.__hookTheme();
      update();
    },

    /** Kutunun renk durumunu yeniler (değeri olay üretmeden değiştiren kod için). */
    refresh(field) {
      const update = field && !field.isDisposed() && field.getUserData("ankamonActiveFilterTint");
      if (update) {
        update();
      }
    },

    /**
     * Geçerli temada dolu süzgeç kutusunun arka plan rengi (#rrggbb; tema değişince yeniden hesaplanır): vurgu rengi (primary)
     * app-background'a karıştırılır. Ton kutunun YAZI rengine göre seçilir — koyu yazıya açık, açık yazıya koyu ton; bazı
     * temalarda (ör. darktheme) koyu arka planlı kutunun yazısı da koyudur, arka plana göre seçilen ton okunmazdı.
     * @param field {qx.ui.form.TextField?} yazı rengi okunacak kutu (verilmezse temanın "text" rengi)
     */
    color(field) {
      const T = ankamon.ui.table.ActiveFilterTint;
      const C = qx.util.ColorUtil;
      const M = qx.theme.manager.Color.getInstance();
      const rgbOf = (value, fallback) => {
        try {
          return C.stringToRgb(M.resolve(value) || fallback).slice(0, 3);
        } catch (e) {
          return C.cssStringToRgb(fallback).slice(0, 3);
        }
      };
      const lum = rgb => (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
      let text = null;
      if (field && !field.isDisposed()) {
        const el = field.getContentElement() && field.getContentElement().getDomElement();
        text = field.getTextColor() || (el ? window.getComputedStyle(el).color : null);
      }
      const darkText = lum(rgbOf(text || "text", "#202020")) < 0.5;
      const key = darkText ? "light" : "dark";
      T.__cache = T.__cache || {};
      if (T.__cache[key]) {
        return T.__cache[key];
      }
      let bg = rgbOf("app-background", "#ffffff");
      // Arka plan yazıyla aynı yönde koyu/açıksa (okunmaz) nötr bir taban alınır.
      if (darkText && lum(bg) < 0.5) {
        bg = [255, 255, 255];
      } else if (!darkText && lum(bg) >= 0.5) {
        bg = [32, 32, 32];
      }
      const accent = rgbOf("primary", "#0067c0");
      const mix = darkText ? T.__MIX_LIGHT : T.__MIX_DARK;
      T.__cache[key] = C.rgbToHexString(bg.map((v, i) => Math.round(v * (1 - mix) + accent[i] * mix)));
      return T.__cache[key];
    },

    /** Tema değişince önbellek boşalır ve renklenmiş kutular yeni temanın tonuna geçer (tek dinleyici, kutu başına değil). */
    __hookTheme() {
      const T = ankamon.ui.table.ActiveFilterTint;
      if (T.__themeHooked) {
        return;
      }
      T.__themeHooked = true;
      // Pencereler de kökün altındadır; boş kutuda update yalnız rengi sıfırlar (ucuz).
      const walk = w => {
        const update = w.getUserData && w.getUserData("ankamonActiveFilterTint");
        if (update && w.getValue) {
          update();
        }
        (w._getChildren ? w._getChildren() : []).forEach(walk);
      };
      qx.theme.manager.Color.getInstance().addListener("changeTheme", () => {
        T.__cache = null;
        // Renk teması Meta.setTheme'in ilk adımı: kutunun yazı rengi (görünüm teması) henüz değişmedi — kurulum bitince yenilenir.
        qx.event.Timer.once(() => {
          T.__cache = null;
          const root = qx.core.Init.getApplication() && qx.core.Init.getApplication().getRoot();
          if (root) {
            qx.ui.core.queue.Manager.flush();
            walk(root);
          }
        }, null, 0);
      });
    }
  }
});
