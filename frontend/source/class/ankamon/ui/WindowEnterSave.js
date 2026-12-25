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
 * Pencerede Enter = Kaydet (kullanıcı isteği 2026-12-26: Cihaz ayrıntıları ve Demirbaş kartı). Pencereyi açan kod kendisi ister:
 *   ankamon.ui.WindowEnterSave.attach(win, kaydetDüğmesi, { fields: page })
 *
 * Enter, düğmeye tıklanmış gibi çalışır: metin kutusunda, kapalı açılır listede (qx'te Enter listeyi açardı; boşluk ve Alt+↓ yine
 * açar), işaret kutusunda (boşluk işaretler) ve odak bir alanda değilken. Dokunulmayanlar:
 *   - çok satırlı kutu: Enter satır atlar, Ctrl+Enter kaydeder,
 *   - açık liste: Enter seçer; düğme: Enter o düğmeye basar; tablo ve süzgeç kutusu,
 *   - `fields` verilmişse onun dışındaki alanlar (pencerenin başka sekmesindeki, bu düğmenin kaydetmediği alanlar).
 * Olayı kendisi durduran bileşenler (ör. yerinde düzenlenen satır) önce gelir. attach pencere yerine onun bir bölümüne de
 * uygulanır (ör. ui.network.DeviceLoginPanel kendi düğmesiyle); bölümün içindeki Enter pencereye ulaşmaz.
 */
qx.Class.define("ankamon.ui.WindowEnterSave", {
  type: "static",

  statics: {
    __installed: false,

    /**
     * @param box {qx.ui.core.Widget} pencere ya da pencerenin bir bölümü
     * @param button {qx.ui.form.Button} Enter'da çalıştırılacak düğme
     * @param opts {Map?} {fields: Widget — düğmenin kaydettiği alanların kabı}
     */
    attach(box, button, opts = {}) {
      const fields = opts.fields || box;
      const inside = target => qx.ui.core.Widget.contains(fields, target);
      // Yakalama aşaması: işaret kutusu Enter'ı tuş inince alıp işareti çevirir; kapalı açılır liste açar.
      box.addListener("keydown", e => {
        if (this.__plain(e) && this.__inCheck(e.getTarget()) && inside(e.getTarget())) {
          e.stopPropagation();
        }
      }, this, true);
      box.addListener("keypress", e => {
        const target = e.getTarget();
        if (this.__plain(e) && inside(target) && (this.__inCheck(target) || this.__inClosedSelect(target))) {
          this.__press(button, e);
        }
      }, this, true);
      box.addListener("keypress", e => {
        if (e.getKeyIdentifier() !== "Enter" || e.isAltPressed() || e.isShiftPressed() || e.isMetaPressed()) {
          return;
        }
        const kind = this.__kind(e.getTarget(), box);
        if (kind === "own" || (kind === "text" && !e.isCtrlPressed()) || (kind !== "none" && !inside(e.getTarget()))) {
          return;
        }
        this.__press(button, e);
      }, this);
      box.setUserData("ankamon.enterSave", button);
      this.__install();
    },

    __plain(e) {
      return e.getKeyIdentifier() === "Enter" && !e.isAltPressed() && !e.isShiftPressed() && !e.isMetaPressed();
    },

    __up(widget, test, stop) {
      for (let w = widget; w && w !== stop; w = w.getLayoutParent()) {
        if (test(w)) {
          return w;
        }
      }
      return null;
    },

    __inCheck(target) {
      return target instanceof qx.ui.form.CheckBox;
    },

    __inClosedSelect(target) {
      const box = this.__up(target, w => w instanceof qx.ui.form.SelectBox);
      return !!box && !box.getChildControl("popup").isVisible();
    },

    /**
     * Enter'ın geldiği bileşen: "own" kendi işi var (düğme, tablo, süzgeç, açık liste), "text" çok satırlı kutu, "field" alan,
     * "none" alan değil (pencere, sekme düğmesi, yazı).
     */
    __kind(target, box) {
      if (this.__up(target, w => w instanceof qx.ui.table.Table || w instanceof qx.ui.form.AbstractSelectBox &&
          w.getChildControl("popup").isVisible(), box)) {
        return "own";
      }
      if (target instanceof qx.ui.form.TextArea) {
        return "text";
      }
      const field = this.__up(target, w => w instanceof qx.ui.form.AbstractField || w instanceof qx.ui.form.AbstractSelectBox ||
        w instanceof qx.ui.form.CheckBox || w instanceof qx.ui.form.Spinner, box);
      if (field) {
        const hint = field instanceof qx.ui.form.AbstractField ? String(field.getPlaceholder() || "") : "";
        return ankamon.ui.WindowEscClose.FILTER_HINT.test(hint) ? "own" : "field";
      }
      if (target instanceof qx.ui.form.RadioButton) {
        return "none"; // sekme düğmesi de budur
      }
      return target instanceof qx.ui.form.Button || target instanceof qx.ui.form.ToggleButton ? "own" : "none";
    },

    /** Düğmeye basılmış gibi: kapalı ya da görünmeyen düğme çalışmaz; basılı tutulan tuş yinelenmez. */
    __press(button, e) {
      e.stop();
      if (!e.getNativeEvent().repeat) {
        this.__run(button);
      }
    },

    __run(button) {
      if (!button.isDisposed() && button.isEnabled() && button.isSeeable()) {
        button.execute();
      }
    },

    /** Hiçbir bileşen odakta değilken (ör. üstteki bir pencere kapandı) qx tuşu iletmez: belgeden yakalanır (bkz. ui.WindowEscClose). */
    __install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      document.addEventListener("keydown", e => {
        if (e.key !== "Enter" || e.repeat || e.altKey || e.shiftKey || e.metaKey || e.defaultPrevented ||
            qx.ui.core.FocusHandler.getInstance().getFocusedWidget() || (e.target !== document.body && e.target !== document.documentElement)) {
          return;
        }
        const win = qx.core.Init.getApplication().getRoot().getActiveWindow();
        const button = win && !win.isDisposed() && win.isVisible() && win.getUserData("ankamon.enterSave");
        if (button) {
          e.preventDefault();
          this.__run(button);
        }
      });
    }
  }
});
