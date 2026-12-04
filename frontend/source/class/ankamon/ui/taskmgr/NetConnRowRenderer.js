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
 * Görev yöneticisi ▸ Ağ satır çizicisi (Process Hacker gibi): yeni görülen bağlantı yeşil, kapanan bağlantı
 * kaldırılmadan önce kırmızı zeminle çizilir. Renk temanın satır zemininin ÜSTÜNE yarı saydam bir katman
 * (background-image) olarak konur — açık ve koyu temada okunur, tek/çift satır ayrımı kaybolmaz. Seçili satır
 * temanın seçim rengiyle kalır.
 * @param stateOf {Function} (rowData) → "new" | "gone" | null
 */
qx.Class.define("ankamon.ui.taskmgr.NetConnRowRenderer", {
  extend: qx.ui.table.rowrenderer.Default,

  statics: {
    LAYER: {
      new: "linear-gradient(rgba(16,160,16,0.30),rgba(16,160,16,0.30))",
      gone: "linear-gradient(rgba(220,40,30,0.30),rgba(220,40,30,0.30))"
    }
  },

  construct(stateOf) {
    super();
    this.__stateOf = stateOf;
  },

  members: {
    __stateOf: null,

    __layer(rowInfo) {
      if (rowInfo.selected || !rowInfo.rowData) {
        return "";
      }
      return ankamon.ui.taskmgr.NetConnRowRenderer.LAYER[this.__stateOf(rowInfo.rowData)] || "";
    },

    // overridden: ilk çizim
    createRowStyle(rowInfo) {
      const style = super.createRowStyle(rowInfo);
      const layer = this.__layer(rowInfo);
      return layer ? `${style};background-image:${layer}` : style;
    },

    // overridden: seçim/odak değişince yerinde güncelleme
    updateDataRowElement(rowInfo, rowElem) {
      super.updateDataRowElement(rowInfo, rowElem);
      rowElem.style.backgroundImage = this.__layer(rowInfo);
    }
  }
});
