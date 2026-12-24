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
 * Tablo başlığı gereksiz yere baştan kurulmaz (kullanıcı isteği 2026-12-24: arayüz «donma takılma hissi vererek» oluşuyordu) —
 * bütün qx tablolarında, eklentilerinkiler dahil.
 *
 * qx, tablo kurulurken başlık hücrelerini yapar; sütun modeli bir kez bile değiştiyse (genişlik, gizleme, başlık çizicisi) bir sonraki
 * turda ertelenmiş "modelChanged" ile hepsini atıp yeniden yapar. Süzgeç kutulu bir hücre yedi bileşendir: ikinci yapım kalkınca
 * Firefox'ta tablolu sayfaların ilk açılışındaki donma %20–30 kısaldı. Görünen sütunlar, sıraları ve çizicileri aynıysa hücreler
 * yerinde güncellenir; biri bile farklıysa qx'in yolu işler. Yerinde kalan süzgeç kutusu yazılanı ve odağı da korur.
 */
qx.Class.define("ankamon.ui.table.HeaderReusePatch", {
  type: "static",

  statics: {
    __installed: false,

    /** Uygulama açılışında bir kez çağrılır (bkz. Application.main). */
    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const self = this;
      const proto = qx.ui.table.pane.Header.prototype;
      const update = proto._updateContent;
      proto._updateContent = function(complete) {
        update.call(this, complete);
        // Hangi sütun için yapıldığı hücrenin üstüne bir kez yazılır: sütunlar değişince qx, asıl yapımdan önce eski hücreyi yeni
        // sütun için de günceller; hücre o sütunun süzgecine bağlı olmaz.
        const cells = self.__cells(this);
        this._getChildren().forEach((cell, x) => {
          cell.$$ankamonBuiltFor = cell.$$ankamonBuiltFor || cells[x];
        });
      };
      const changed = proto.onPaneModelChanged;
      proto.onPaneModelChanged = function() {
        const cells = self.__cells(this);
        const children = this._getChildren();
        const same = children.length === cells.length && children.every((cell, x) => {
          const built = cell.$$ankamonBuiltFor;
          return built && built.col === cells[x].col && built.renderer === cells[x].renderer;
        });
        if (!same) {
          changed.call(this);
          return;
        }
        const columnModel = this.getTable().getTableColumnModel();
        children.forEach((cell, x) => cell.setWidth(columnModel.getColumnWidth(cells[x].col)));
        this._updateContent();
      };
    },

    /** Başlığın göstermesi gereken hücreler, soldan sağa: sütun ve başlık çizicisi. */
    __cells(header) {
      const columnModel = header.getTable().getTableColumnModel();
      const paneModel = header.getPaneScroller().getTablePaneModel();
      return Array.from({ length: paneModel.getColumnCount() }, (_, x) => {
        const col = paneModel.getColumnAtX(x);
        return { col, renderer: col === undefined ? null : columnModel.getHeaderCellRenderer(col) };
      });
    }
  }
});
