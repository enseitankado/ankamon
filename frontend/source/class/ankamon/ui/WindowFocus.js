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
 * Pencere açılınca ilk odak ve sürüklerken Esc (kullanıcı isteği 2026-12-24: masaüstü uygulaması gibi).
 *
 * İlk odak: qx açılan pencerenin yalnız kendisini odaklar; klavyeyle yazmak ya da Enter'a basmak için önce fareyle bir yere
 * tıklamak gerekiyordu. Artık pencerede odak
 *   1. pencerenin gösterdiği denetimde (ankamon.ui.WindowFocus.first(win, bileşen); ör. onayda «Vazgeç», bilgide «Tamam» —
 *      Enter yanlışlıkla silmesin diye onayda olumsuz düğme),
 *   2. yoksa ilk yazılabilir alandadır.
 * Pencereyi açan kod odağı kendisi verdiyse, pencerede iframe varsa (terminal, uzak ekran: odak onundur) ya da aygıtın birincil
 * işaretçisi dokunmaysa (alan odaklanınca ekran klavyesi pencereyi kapatır) alana dokunulmaz.
 *
 * Esc: pencere taşınırken ya da boyutlandırılırken, bölme çizgisi sürüklenirken basılırsa sürükleme bırakılır ve eski hâle dönülür;
 * önceden pencere kapanıyordu.
 */
qx.Class.define("ankamon.ui.WindowFocus", {
  type: "static",

  statics: {
    /** Pencereyi açan kodun kendi odağını vermesi için tanınan süre (ms). */
    SETTLE_MS: 40,

    __installed: false,
    /** Süren sürüklemeyi eski hâle döndüren işlev (yoksa null). */
    __cancelDrag: null,

    /** Uygulama açılışında bir kez çağrılır (bkz. Application.main). */
    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const root = qx.core.Init.getApplication().getRoot();
      root.addListener("windowAdded", e => this.__watch(e.getData()));
      this.__patchMove();
      this.__patchSplit();
      // Yakalama aşamasında: aynı Esc pencereyi kapatmasın (bkz. ui.WindowEscClose).
      window.addEventListener("keydown", e => {
        const cancel = e.key === "Escape" && this.__cancelDrag;
        if (cancel) {
          this.__cancelDrag = null;
          e.preventDefault();
          e.stopImmediatePropagation();
          cancel();
        }
      }, true);
      window.addEventListener("pointerup", () => {
        this.__cancelDrag = null;
      }, true);
    },

    /** Pencere açılınca odaklanacak denetim. @return {qx.ui.window.Window} win */
    first(win, widget) {
      win.setUserData("ankamon.firstFocus", widget);
      return win;
    },

    __watch(win) {
      if (win.getUserData("ankamon.focusWatched")) {
        return;
      }
      win.setUserData("ankamon.focusWatched", true);
      win.addListenerOnce("appear", () => qx.event.Timer.once(() => this.__focusFirst(win), this, this.SETTLE_MS));
    },

    __focusFirst(win) {
      if (win.isDisposed() || !win.isVisible() || !win.isActive() || win.getUserData("ankamon.page") || document.activeElement instanceof HTMLIFrameElement) {
        return;
      }
      const focused = qx.ui.core.FocusHandler.getInstance().getFocusedWidget();
      if (focused && focused !== win && qx.ui.core.Widget.contains(win, focused)) {
        return; // açan kod odağı vermiş
      }
      const wanted = win.getUserData("ankamon.firstFocus");
      const usable = w => w && !w.isDisposed() && w.isSeeable() && w.isEnabled();
      if (usable(wanted)) {
        wanted.focus();
        return;
      }
      if (win.getContentElement().getDomElement().querySelector("iframe") || window.matchMedia("(pointer: coarse)").matches) {
        return;
      }
      const find = widget => {
        for (const kid of widget._getChildren ? widget._getChildren() : []) {
          // Widget olmayan yerleşim öğesi (ör. SelectBox'ın içindeki qx.ui.core.Spacer) isVisible taşımaz: atlanır (yoksa
          // açılır kutulu her pencerede hata atıp ilk alana odak vermiyordu; tarayıcıda görüldü 2026-12-24).
          if (!(kid instanceof qx.ui.core.Widget) || !kid.isVisible() || !kid.isEnabled()) {
            continue;
          }
          const hit = kid instanceof qx.ui.form.AbstractField && kid.isFocusable() && !kid.getReadOnly() && kid.isSeeable() ? kid : find(kid);
          if (hit) {
            return hit;
          }
        }
        return null;
      };
      const field = find(win);
      if (field) {
        field.focus();
      }
    },

    /** Yalnız konumu bildiren olay: qx sürükleme işleyicileri kaynağı olmadan da çağrılabilsin. */
    __at(left, top) {
      return { getDocumentLeft: () => left, getDocumentTop: () => top, isLeftPressed: () => true, stop() {}, stopPropagation() {} };
    },

    __patchMove() {
      const self = this;
      const proto = qx.ui.window.Window.prototype;
      const down = proto._onMovePointerDown;
      proto._onMovePointerDown = function(e) {
        down.call(this, e);
        if (this.hasState("move")) {
          // Basıldığı noktaya sürükleyip bırakılmış gibi: pencere eski yerine döner, qx'in tıklama örtüsü de kalkar. (Yalnız bırakmak
          // yetmez: yerleşim özelliği zaten eski değerde olduğundan pencere sürüklendiği yerde kalıyordu.)
          const start = self.__at(e.getDocumentLeft(), e.getDocumentTop());
          self.__cancelDrag = () => {
            this._onMovePointerMove(start);
            this._onMovePointerUp(start);
          };
        }
      };
      // Boyutlandırma: çerçeve sürüklenir, pencere ancak bırakınca değişir; çerçeve kaldırılınca eski boyut kalır.
      const add = proto.addState;
      proto.addState = function(state) {
        add.call(this, state);
        if (state === "resize") {
          self.__cancelDrag = () => {
            this.releaseCapture(); // losecapture: çerçeve ve imleç kalkar
            this.removeState("resize");
          };
        }
      };
    },

    __patchSplit() {
      const self = this;
      const proto = qx.ui.splitpane.Pane.prototype;
      const down = proto._onPointerDown;
      const finalize = proto._finalizeSizes;
      proto._finalizeSizes = function() {
        if (!this.$$ankamonCancel) {
          finalize.call(this);
        }
      };
      proto._onPointerDown = function(e) {
        down.call(this, e);
        if (this._isActiveDragSession()) {
          self.__cancelDrag = () => {
            this.$$ankamonCancel = true;
            try {
              this._onPointerUp(self.__at(0, 0)); // qx olayı havuza döner, saklanamaz
            } finally {
              this.$$ankamonCancel = false;
            }
            // Tutma alanı çizginin üstüne döner.
            const splitter = this.getChildControl("splitter");
            splitter.fireDataEvent("move", splitter.getBounds());
          };
        }
      };
    }
  }
});
