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
 * Bölme çizgileri (menü ile sayfa, liste ile ayrıntı arası…) klavyeyle de çalışır ve çift tıkla ilk yerine döner (kullanıcı isteği
 * 2026-12-24). Bütün qx.ui.splitpane.Pane'lere (eklentilerinkiler dahil) kendiliğinden uygulanır:
 *   Tab ile çizgi odaklanır · ok tuşları 16 px (Shift ile 64 px) · Home/End en küçük/en büyük · Enter ya da çift tık: varsayılan yer.
 *
 * Varsayılan yer, bölmenin ilk çizildiği andaki ölçüsüdür. Kullanıcının sakladığı ölçüyle açılan bölme asıl varsayılanını kendisi
 * bildirir: split.setUserData("ankamon.defaultSize", piksel).
 */
qx.Class.define("ankamon.ui.SplitterKeys", {
  type: "static",

  statics: {
    STEP: 16,
    BIG_STEP: 64,
    __installed: false,

    /** Uygulama açılışında, ilk bölme kurulmadan önce bir kez çağrılır (bkz. Application.main). */
    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const self = this;
      const proto = qx.ui.splitpane.Pane.prototype;
      const create = proto._createChildControlImpl;
      proto._createChildControlImpl = function(id, hash) {
        const control = create.call(this, id, hash);
        if (id === "splitter") {
          self.__equip(this, control);
        }
        return control;
      };
      // qx ölçüyü bölmenin dış kenarından hesaplar; çerçeveli bölmede (Modern) çizgi her sürüklemede çerçeve payı (3 px) kadar atlıyordu.
      const setPointer = proto._setLastPointerPosition;
      proto._setLastPointerPosition = function(x, y) {
        const insets = this.getInsets();
        setPointer.call(this, x - insets.left, y - insets.top);
      };
    },

    __equip(pane, splitter) {
      splitter.setFocusable(true);
      splitter.getContentElement().setAttributes({ role: "separator", "aria-label": "Bölme çizgisi" });
      splitter.addListener("keypress", e => this.__onKey(pane, e));
      splitter.addListener("focusin", () => this.__announce(pane));
      splitter.addListenerOnce("appear", () => {
        const first = this.__sides(pane)[0];
        if (first) {
          pane.$$ankamonSplit = this.__sides(pane).map(side => ({ width: side.getWidth(), height: side.getHeight(), flex: side.getLayoutProperties().flex }));
          this.__announce(pane);
        }
        // Çizginin üstünde qx'in tutma alanı durur; tıklamalar ona gelir.
        pane.getBlocker().addListener("dbltap", () => this.reset(pane));
      });
    },

    /** Bölmenin iki yanındaki bileşenler. */
    __sides(pane) {
      return pane.getChildren().slice(0, 2);
    },

    __horizontal(pane) {
      return pane.getOrientation() === "horizontal";
    },

    __size(pane) {
      const bounds = this.__sides(pane)[0] && this.__sides(pane)[0].getBounds();
      return bounds ? bounds[this.__horizontal(pane) ? "width" : "height"] : 0;
    },

    __onKey(pane, e) {
      const across = this.__horizontal(pane);
      const step = e.isShiftPressed() ? this.BIG_STEP : this.STEP;
      const move = { [across ? "Left" : "Up"]: -step, [across ? "Right" : "Down"]: step, Home: -100000, End: 100000 }[e.getKeyIdentifier()];
      if (move) {
        this.moveBy(pane, move);
      } else if (e.getKeyIdentifier() === "Enter") {
        this.reset(pane);
      } else {
        return;
      }
      e.stop();
    },

    /** Çizgiyi kaydırır: qx'in kendi sürüklemesiyle aynı yoldan, en küçük/en büyük ölçüler ve saklama geçerli kalır. */
    moveBy(pane, delta) {
      qx.ui.core.queue.Manager.flush(); // önceki adımın yerleşimi
      const at = pane.getChildControl("splitter").getContentLocation();
      if (!at) {
        return;
      }
      const across = this.__horizontal(pane);
      const event = by => ({ getDocumentLeft: () => at.left + (across ? by : 0), getDocumentTop: () => at.top + (across ? 0 : by),
        isLeftPressed: () => true, stop() {} });
      pane._onPointerDown(event(0));
      qx.ui.core.queue.Manager.flush(); // qx'in sürgü öğesi ilk kullanımda burada kurulur
      pane._onPointerMove(event(delta));
      pane._onPointerUp(event(delta));
      qx.ui.core.queue.Manager.flush();
      this.__announce(pane);
    },

    /** Varsayılan yer (bkz. sınıf açıklaması). */
    reset(pane) {
      const size = pane.getUserData("ankamon.defaultSize");
      const saved = pane.$$ankamonSplit;
      if (size) {
        this.moveBy(pane, size - this.__size(pane));
      } else if (saved) {
        this.__sides(pane).forEach((side, i) => {
          side.set({ width: saved[i].width, height: saved[i].height });
          side.setLayoutProperties({ flex: saved[i].flex });
        });
        qx.ui.core.queue.Manager.flush();
        this.__announce(pane);
      }
    },

    /** Ekran okuyucu için çizginin yeri: ilk bölümün yüzdesi. */
    __announce(pane) {
      const [a, b] = this.__sides(pane).map(side => (side.getBounds() || {})[this.__horizontal(pane) ? "width" : "height"] || 0);
      pane.getChildControl("splitter").getContentElement().setAttributes({
        "aria-orientation": this.__horizontal(pane) ? "vertical" : "horizontal",
        "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": a + b ? Math.round(100 * a / (a + b)) : 0
      });
    }
  }
});
