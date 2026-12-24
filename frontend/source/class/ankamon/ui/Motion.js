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
 * Kısa açılış hareketleri (kullanıcı isteği 2026-12-23): pencere, menü ve açılır kutu birden belirmek yerine çok kısa sürede
 * büyüyerek (ölçek + saydamlık) açılır. Bütün qx pencerelerine, menülerine ve açılır kutularına (eklentilerinkiler dahil)
 * kendiliğinden uygulanır. Kapanış hareketsizdir: kapatılan şey beklemeden gitmelidir.
 *
 * Yalnız transform ve opacity oynatılır (yerleşim hesaplanmaz) ve bitince öğede hiçbir biçem kalmaz. İşletim sisteminde
 * hareketi azaltmış kullanıcıda hareket yoktur. İpuçları (ToolTip) ve Fluent temasının kendi hareketi olan menüler hariç.
 */
qx.Class.define("ankamon.ui.Motion", {
  type: "static",

  statics: {
    OPEN_MS: 120,
    __installed: false,

    /** Uygulama açılışında bir kez çağrılır (bkz. Application.main). */
    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const root = qx.core.Init.getApplication().getRoot();
      root.getWindows().forEach(win => this.__watchWindow(win));
      root.addListener("windowAdded", e => this.__watchWindow(e.getData()));
      [qx.ui.menu.Menu, qx.ui.popup.Popup].forEach(clazz => this.__watchPopups(clazz.prototype));
      // qx'in ve Fluent temasının kendi hareketleri (menü, sekme çizgisi) hareketi azaltmış kullanıcıda anında son hâline geçer.
      const css = qx.bom.element.AnimationCss;
      const animate = css.animate;
      css.animate = function(el, desc, duration) {
        return ankamon.ui.PageSwitch.reducedMotion() ? animate.call(this, el, desc, 1) : animate.call(this, el, desc, duration);
      };
    },

    __watchWindow(win) {
      if (!win.$$ankamonMotion) {
        win.$$ankamonMotion = true;
        win.addListener("appear", () => this.open(win));
      }
    },

    /** Menü ve açılır kutular köke pencereler gibi haber vererek eklenmez: görünür olmaları izlenir. */
    __watchPopups(proto) {
      const self = this;
      const apply = proto._applyVisibility;
      proto._applyVisibility = function(value, old) {
        apply.call(this, value, old);
        if (value === "visible" && !this.$$ankamonMotion && !(this instanceof qx.ui.tooltip.ToolTip)) {
          this.$$ankamonMotion = true;
          this.addListenerOnce("appear", () => {
            this.$$ankamonMotion = false;
            // Fluent'in kendi hareketi (ville.theme.MMenu) alt menüde ve düğmeden açılan menüdedir; sağ tık menüsünde yoktur.
            const own = typeof this.getOpenAnimation === "function" && this.getOpenAnimation() &&
              (this.hasState("submenu") || this.getOpener());
            if (!own) {
              self.open(this, true);
            }
          });
        }
      };
    },

    /**
     * Bileşenin açılış hareketi; görünür olduğu anda (appear), ilk karesi çizilmeden çağrılır.
     * @param widget {qx.ui.core.Widget}
     * @param popup {Boolean?} menü/açılır kutu: üst kenarından açılır (pencere ortasından)
     */
    open(widget, popup) {
      const el = widget.getContentElement() && widget.getContentElement().getDomElement();
      if (el) {
        this.openElement(el, popup ? "50% 0" : "50% 50%");
      }
    },

    openElement(el, origin) {
      if (typeof el.animate === "function" && !document.hidden && !ankamon.ui.PageSwitch.reducedMotion()) {
        el.animate([
          { opacity: 0, transform: "scale(.975)", transformOrigin: origin },
          { opacity: 1, transform: "none", transformOrigin: origin }
        ], { duration: this.OPEN_MS, easing: "cubic-bezier(.2,.8,.2,1)" });
      }
    }
  }
});
