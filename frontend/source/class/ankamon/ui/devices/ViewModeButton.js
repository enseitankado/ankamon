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
 * Araç çubuğunun menülü görünüm düğmesi (kullanıcı isteği 2026-12-30: «Liste» çok işlevli olsun): öteki görünüm düğmeleriyle aynı
 * kümede seçilir, ama tıklayınca doğrudan seçilmez, görünüm biçimlerinin menüsünü açar. Menüden bir biçim seçilince düğme de seçili
 * olur (bkz. ActionBar.addViewControls, ui.network.AssetViewModes.menu).
 */
qx.Class.define("ankamon.ui.devices.ViewModeButton", {
  extend: qx.ui.toolbar.RadioButton,

  /** @param buildMenu {Function} () → qx.ui.menu.Menu: her açılışta yeniden kurulur (işaretli madde o anki biçim) */
  construct(label, buildMenu) {
    super(label);
    this.__buildMenu = buildMenu;
    // Menü açıkken düğmeye basınca menü yöneticisi onu kapatır; ardından gelen tıklama yeniden açmasın.
    this.addListener("pointerdown", () => {
      this.__wasOpen = !!(this.__menu && !this.__menu.isDisposed() && this.__menu.isVisible());
    }, this, true);
    const content = this.getContentElement();
    content.setAttribute("aria-haspopup", "menu");
  },

  members: {
    __buildMenu: null,
    __menu: null,
    __wasOpen: false,

    // overridden: seçimi menü maddesi yapar
    _onExecute() {
      if (this.__wasOpen) {
        this.__wasOpen = false;
        return;
      }
      const old = this.__menu;
      this.__menu = this.__buildMenu();
      this.__menu.setOpener(this);
      this.__menu.open();
      if (old && !old.isDisposed()) {
        old.destroy();
      }
    }
  },

  destruct() {
    if (this.__menu && !this.__menu.isDisposed()) {
      this.__menu.destroy();
    }
    this.__menu = this.__buildMenu = null;
  }
});
