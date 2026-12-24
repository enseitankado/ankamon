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
 * Simgeli araç çubukları tek Tab durağıdır (kullanıcı isteği 2026-12-24): Tab çubuğun son kullanılan (ilk seferde ilk) düğmesine
 * gelir, ←/→ ve Home/End çubuğun içinde gezdirir, Enter/Boşluk çalıştırır. Önceden Varlıklar'da listeye ulaşmak için 29 kez Tab'a
 * basmak gerekiyordu.
 *
 * Kapsam: ToolbarKeys.attach verilen çubuklar (ui.devices.ActionBar ve ui.network.AssetToolbar kurulurken kendilerini bağlar;
 * eklentilerin çubukları da bunlardandır). Yalnız düğmeler: çubuktaki yazı, seçim kutusu ve sürgü ok tuşlarını kendisi kullanır,
 * ayrı durak kalır.
 */
qx.Class.define("ankamon.ui.ToolbarKeys", {
  type: "static",

  statics: {
    __patched: false,

    attach(bar, label) {
      if (!this.__patched) {
        this.__patched = true;
        this.__patch();
      }
      bar.$$ankamonToolbar = true;
      bar.getContentElement().setAttributes({ role: "toolbar", "aria-label": label || "Araç çubuğu" });
      bar.addListener("focusin", e => {
        const tool = this.__toolOf(e.getTarget());
        if (tool) {
          bar.$$ankamonTool = tool;
        }
      });
      bar.addListener("keypress", e => this.__onKey(bar, e));
    },

    /** Tab sırası: çubuktaki düğmelerden yalnız etkin olanı durak sayılır (bkz. qx.ui.core.FocusHandler). */
    __patch() {
      const self = this;
      const proto = qx.ui.core.Widget.prototype;
      const tabable = proto.isTabable;
      proto.isTabable = function() {
        if (!tabable.call(this)) {
          return false;
        }
        const bar = self.__barOf(this);
        return !bar || self.__current(bar) === this;
      };
    },

    __isTool(widget) {
      return widget instanceof qx.ui.form.Button || widget instanceof qx.ui.toolbar.CheckBox || widget instanceof qx.ui.toolbar.RadioButton;
    },

    /** Düğme bir çubuğun içindeyse o çubuk. */
    __barOf(widget) {
      if (!this.__isTool(widget)) {
        return null;
      }
      for (let w = widget.getLayoutParent(); w; w = w.getLayoutParent()) {
        if (w.$$ankamonToolbar) {
          return w;
        }
        if (w instanceof qx.ui.form.AbstractSelectBox || w instanceof qx.ui.form.Spinner) {
          return null;
        }
      }
      return null;
    },

    __toolOf(widget) {
      for (let w = widget; w && !w.$$ankamonToolbar; w = w.getLayoutParent()) {
        if (this.__barOf(w)) {
          return w;
        }
      }
      return null;
    },

    /** Çubuğun kullanılabilir düğmeleri, ekrandaki sırayla. */
    __tools(bar) {
      const tools = [];
      const walk = parent => parent._getChildren().forEach(kid => {
        if (!kid.isVisible() || !kid.isEnabled()) {
          return;
        }
        if (this.__isTool(kid)) {
          if (kid.isFocusable() && kid.getBounds()) {
            tools.push(kid);
          }
        } else if (!(kid instanceof qx.ui.form.AbstractSelectBox) && !(kid instanceof qx.ui.form.Spinner)) {
          walk(kid);
        }
      });
      walk(bar);
      return tools;
    },

    __current(bar) {
      const tools = this.__tools(bar);
      return tools.includes(bar.$$ankamonTool) ? bar.$$ankamonTool : tools[0] || null;
    },

    __onKey(bar, e) {
      const key = e.getKeyIdentifier();
      if (!["Left", "Right", "Home", "End"].includes(key) || e.isCtrlPressed() || e.isAltPressed() || e.isShiftPressed()) {
        return;
      }
      const tool = this.__toolOf(e.getTarget());
      const tools = this.__tools(bar);
      const at = tools.indexOf(tool);
      if (at < 0) {
        return;
      }
      const to = { Left: (at - 1 + tools.length) % tools.length, Right: (at + 1) % tools.length, Home: 0, End: tools.length - 1 }[key];
      tools[to].tabFocus();
      e.stop();
    }
  }
});
