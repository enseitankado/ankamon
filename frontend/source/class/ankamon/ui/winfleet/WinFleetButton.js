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
 * Alt çubuktaki "▣ N pencere" düğmesi (bkz. ui.StatusBar, ui.winfleet.WinFleetTracker): açık pencere yokken gizli.
 * Tıklanınca (ya da sağ tıklanınca) toplu işlem menüsü: tümünü kapat / küçült / geri getir / büyüt, döşe, basamakla,
 * yan yana / alt alta hizala ve türe göre (başlık öneki: "Ekran — …", "Görev yöneticisi — …") gruplanmış alt menüler —
 * her grupta aynı işlemler + "Yalnız bu grubu göster". En üstte arama/çoklu seçimli yönetici penceresi
 * (ui.winfleet.WinFleetManager, Alt+Shift+W).
 *
 * Menü her açılışta o anki pencerelerden kurulur (yüzlerce pencerede de yalnız grup başına ilk LIST_LIMIT başlık
 * listelenir; tamamı yönetici penceresinde).
 */
qx.Class.define("ankamon.ui.winfleet.WinFleetButton", {
  extend: qx.ui.form.Button,

  construct() {
    super("▣");
    this.set({ padding: [0, 6], allowGrowY: false, maxHeight: 20, visibility: "excluded" });
    this.__menus = [];
    this.addListener("execute", () => this.openMenu());
    this.addListener("contextmenu", e => {
      this.openMenu();
      e.stop();
    });
    const T = ankamon.ui.winfleet.WinFleetTracker;
    T.setAnchor(this);
    qx.event.message.Bus.subscribe(T.CHANGED, this.__update, this);
    this.__update();
  },

  statics: {
    /** Grup alt menüsünde listelenen en çok pencere başlığı. */
    LIST_LIMIT: 15,
    /** Ana menüde ayrı alt menüsü olan en çok grup (kalanı "Diğer türler"de). */
    GROUP_LIMIT: 20,

    /**
     * Bir menüye bir pencere kümesi için toplu işlemleri ekler (ana menü ve grup alt menüleri ortak).
     * @param menu {qx.ui.menu.Menu}
     * @param wins {Window[]}
     * @param all {Boolean} ana menü mü (etiketlerde "Tümünü")
     */
    addOps(menu, wins, all) {
      const O = ankamon.ui.winfleet.WinFleetOps;
      const T = ankamon.ui.winfleet.WinFleetTracker;
      const shown = wins.filter(w => w.isVisible()).length;
      const mini = wins.filter(w => T.isMinimized(w)).length;
      const maxable = wins.filter(w => w.isAllowMaximize()).length;
      const item = (label, fn, enabled, tip) => {
        const b = new qx.ui.menu.Button(label).set({ enabled: enabled !== false, toolTipText: tip || null });
        b.addListener("execute", () => fn(wins));
        menu.add(b);
      };
      const label = (whole, part) => (all ? whole : part);
      if (!all) {
        item(`Yalnız bu grubu göster (${wins.length})`, w => O.showOnly(w), true,
          "Bu türdeki pencereler açılır ve öne gelir, öteki pencereler küçültülür");
        item("Öne getir", w => O.bringToFront(w));
      }
      item(`${label("Tümünü küçült", "Küçült")} (${shown})`, w => O.minimize(w), shown > 0);
      item(`${label("Tümünü geri getir", "Geri getir")} (${mini})`, w => O.restore(w), mini > 0, "Küçültülmüş pencereleri geri açar");
      item(`${label("Tümünü büyüt", "Büyüt")} (${maxable})`, w => O.maximize(w), maxable > 0,
        "Yalnız büyütülebilen pencereler (büyütme düğmesi olanlar)");
      menu.add(new qx.ui.menu.Separator());
      const arrangeTip = "Görünen pencereler (hiç görünen yoksa küçültülmüşler açılarak) yerleştirilir";
      item("Döşe (ızgara)", w => O.tile(w), wins.length > 0, arrangeTip);
      item("Basamakla", w => O.cascade(w), wins.length > 0, arrangeTip);
      item("Yan yana hizala", w => O.sideBySide(w), wins.length > 0, arrangeTip);
      item("Alt alta hizala", w => O.stacked(w), wins.length > 0, arrangeTip);
      menu.add(new qx.ui.menu.Separator());
      item(`${label("Tümünü kapat", "Kapat")} (${wins.length})`, w => O.close(w), wins.length > 0,
        "Kaydedilmemiş değişikliği olan pencereler için önce onay sorulur");
    }
  },

  members: {
    __menus: null,

    __update() {
      const T = ankamon.ui.winfleet.WinFleetTracker;
      const wins = T.list();
      const n = wins.length;
      if (!n) {
        this.setVisibility("excluded");
        return;
      }
      const mini = wins.filter(w => T.isMinimized(w)).length;
      this.set({
        visibility: "visible",
        label: `▣ ${n} pencere`,
        toolTipText: `${n} açık pencere` + (mini ? ` (${mini} küçültülmüş)` : "") +
          ` — kapat, küçült, döşe, türe göre yönet (${T.SHORTCUT}: pencere listesi)`
      });
    },

    openMenu() {
      // Kullanıcı pencerelerle ilgilenmeye başladı: toplu açılış balonu menünün üstünde kalmasın.
      ankamon.ui.winfleet.WinFleetBurstNotice.hide();
      this.__menus.forEach(m => m.destroy());
      this.__menus = [];
      const newMenu = () => {
        const m = new qx.ui.menu.Menu();
        this.__menus.push(m);
        return m;
      };
      const T = ankamon.ui.winfleet.WinFleetTracker;
      const O = ankamon.ui.winfleet.WinFleetOps;
      const self = ankamon.ui.winfleet.WinFleetButton;
      const wins = T.list();
      const menu = newMenu();
      const manage = new qx.ui.menu.Button(`Pencereleri yönet… (${wins.length})`).set({
        toolTipText: `Aranabilir, çoklu seçimli pencere listesi (${T.SHORTCUT})`
      });
      manage.addListener("execute", () => ankamon.ui.winfleet.WinFleetManager.open());
      menu.add(manage);
      menu.add(new qx.ui.menu.Separator());
      self.addOps(menu, wins, true);
      const groups = [...T.groups(wins).entries()];
      if (groups.length) {
        menu.add(new qx.ui.menu.Separator());
        menu.add(new qx.ui.menu.Button("Türe göre").set({ enabled: false }));
        const groupMenu = (kind, list) => {
          const sub = newMenu();
          self.addOps(sub, list, false);
          sub.add(new qx.ui.menu.Separator());
          list.slice(0, self.LIST_LIMIT).forEach(w => {
            const b = new qx.ui.menu.Button((T.isMinimized(w) ? "▫ " : "▣ ") + O.caption(w));
            b.addListener("execute", () => O.bringToFront([w]));
            sub.add(b);
          });
          if (list.length > self.LIST_LIMIT) {
            const more = new qx.ui.menu.Button(`… ${list.length - self.LIST_LIMIT} pencere daha — listede göster`);
            more.addListener("execute", () => ankamon.ui.winfleet.WinFleetManager.open(kind));
            sub.add(more);
          }
          return new qx.ui.menu.Button(`${kind} (${list.length})`, null, null, sub);
        };
        groups.slice(0, self.GROUP_LIMIT).forEach(([kind, list]) => menu.add(groupMenu(kind, list)));
        const rest = groups.slice(self.GROUP_LIMIT);
        if (rest.length) {
          const sub = newMenu();
          rest.forEach(([kind, list]) => sub.add(groupMenu(kind, list)));
          menu.add(new qx.ui.menu.Button(`Diğer türler (${rest.length})`, null, null, sub));
        }
      }
      menu.setOpener(this);
      menu.open();
    }
  },

  destruct() {
    qx.event.message.Bus.unsubscribe(ankamon.ui.winfleet.WinFleetTracker.CHANGED, this.__update, this);
    this.__menus.forEach(m => m.destroy());
  }
});
