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
 * Sütun seçici menüsünde (grid'in sağ üst köşesindeki düğme) satırları sıralama (kullanıcı isteği 2026-12-27): sütun maddesi
 * sürüklenir, bırakılınca grid'in sütunu da o yere taşınır; menü açık kalır, art arda sıralanabilir. Klavyede vurgulu maddede
 * Ctrl+↑ / Ctrl+↓. Sıra, başlık sürüklenmiş gibi işlenir (orderChanged): kullanıcı tercihi olarak page.Base.setupColumnLayout saklar.
 *
 * Bütün tablolarda ui.table.GridExport.attach bağlar. Sürükleme ui.NavSorter'dır (sol menüyle aynı nesne: dokunmatikte uzun basınca
 * başlar, Esc vazgeçer, uzun listede kenara gelince kayar). Maddenin sütunu ui.table.HeaderColumnMenu.COLUMN_KEY'dedir.
 */
qx.Class.define("ankamon.ui.table.ColumnMenuSorter", {
  type: "static",

  statics: {
    HINT: "Sürükleyerek ya da Ctrl+↑ / Ctrl+↓ ile sütunun sırasını değiştirin",

    /** @param table {qx.ui.table.Table} sütun düğmesi görünen tablo (menü nesnesi tablonun ömrü boyunca aynıdır, maddeleri yenilenir) */
    attach(table) {
      const S = ankamon.ui.table.ColumnMenuSorter;
      const menu = table.getChildControl("column-button").getMenu();
      const element = () => menu.getContentElement().getDomElement();
      const itemAt = target => {
        for (let w = qx.ui.core.Widget.getWidgetByElement(target); w && w !== menu; w = w.getLayoutParent()) {
          if (S.__column(w) !== null) {
            return w;
          }
        }
        return null;
      };
      const sorter = new ankamon.ui.NavSorter({
        // Ekrana sığmayan menüde maddeler kayan bölmededir (qx MenuSlideBar).
        scroller: () => {
          const bar = menu.getChildControl("slidebar", true);
          return bar ? bar.getChildControl("scrollpane").getContentElement().getDomElement() : element();
        },
        itemAt,
        siblings: () => S.__items(menu),
        block: item => [item.getContentElement().getDomElement()],
        commit: (item, target) => S.__move(table, menu, item, target),
        done: () => {}
      });
      menu.addListenerOnce("appear", () => sorter.attach(element()));
      // Bırakmanın ürettiği «tap» sütunu gizlemesin ve menüyü kapatmasın.
      menu.addListener("tap", e => sorter.justDragged() && e.stopPropagation(), this, true);

      // Klavyeyle taşınan madde: satırlar kayınca duran imlecin altına başka madde gelir, vurgu ona geçmesin (yoksa ikinci Ctrl+↓
      // ötekini taşıyıp sırayı geri alırdı). Fare gerçekten kımıldayınca vurgu yine imleci izler.
      let held = null;
      ["pointerover", "pointerout"].forEach(type => menu.addListener(type, e => held && e.stopPropagation(), this, true));
      const onMove = e => {
        if (held && (e.movementX || e.movementY)) {
          held = null;
          const under = itemAt(e.target);
          under ? menu.setSelectedButton(under) : menu.resetSelectedButton();
        }
      };

      const onKey = e => {
        const step = !e.ctrlKey || e.altKey || e.metaKey ? 0 : e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
        const item = step ? menu.getSelectedButton() : null;
        if (!item || S.__column(item) === null) {
          held = e.key === "Control" ? held : null;
          return;
        }
        e.preventDefault();
        e.stopPropagation(); // menü vurguyu öteki maddeye taşımasın
        const items = S.__items(menu);
        const target = items[items.indexOf(item) + step];
        if (target) {
          held = item;
          S.__move(table, menu, item, target);
          menu.setSelectedButton(item);
          item.getContentElement().getDomElement().scrollIntoView({ block: "nearest" });
        }
      };
      menu.addListener("appear", () => {
        window.addEventListener("keydown", onKey, true);
        window.addEventListener("pointermove", onMove, true);
      });
      menu.addListener("disappear", () => {
        window.removeEventListener("keydown", onKey, true);
        window.removeEventListener("pointermove", onMove, true);
        held = null;
        sorter.cancel();
      });
      table.addListener("columnVisibilityMenuCreateEnd", () => S.__items(menu).forEach(item => item.setToolTipText(S.HINT)));
    },

    /** Menü maddesinin model sütunu; sütun maddesi değilse null. */
    __column(widget) {
      const col = widget.getUserData(ankamon.ui.table.HeaderColumnMenu.COLUMN_KEY);
      return typeof col === "number" ? col : null;
    },

    /** Menüde görünen sütun maddeleri, sırayla. */
    __items(menu) {
      return menu.getChildren().filter(child => this.__column(child) !== null && child.getVisibility() === "visible");
    },

    /** Maddeyi ve sütununu target'ın yerine taşır: aşağı taşınan hedefin arkasına, yukarı taşınan önüne geçer. */
    __move(table, menu, item, target) {
      const cm = table.getTableColumnModel();
      const from = cm.getOverallX(this.__column(item));
      const to = cm.getOverallX(this.__column(target));
      cm.moveColumn(from, to);
      if (from < to) {
        menu.addAfter(item, target);
      } else {
        menu.addBefore(item, target);
      }
      qx.ui.core.queue.Manager.flush();
    }
  }
});
