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
 * Zamanlanmış görevler ▸ Görevler grid'inin satır çizicisi (kullanıcı isteği 2026-12-12): sistem görevi satırı eskisi gibi
 * (ui.table.GroupRowRenderer) ayrı renkte; etkin olmayan (durdurulmuş) görevin satırı ayrıca sönük ve italik yazıyla çizilir —
 * hem kullanıcı hem sistem görevi için. Renk o anki temanın yazı renginden türetilir (açık/koyu temada uyumlu).
 */
qx.Class.define("ankamon.ui.system.ScheduleRowRenderer", {
  extend: ankamon.ui.table.GroupRowRenderer,

  /**
   * @param isBuiltin {Function} (rowData) → sistem görevi mi
   * @param isOff {Function} (rowData) → etkin değil mi
   */
  construct(isBuiltin, isOff) {
    super(isBuiltin);
    this.__isOff = isOff;
  },

  members: {
    __isOff: null,

    __off(rowInfo) {
      return !rowInfo.selected && !!rowInfo.rowData && this.__isOff(rowInfo.rowData);
    },

    __dim() {
      return `color-mix(in srgb, ${this._colors.colNormal} 48%, transparent)`;
    },

    // overridden
    createRowStyle(rowInfo) {
      const style = super.createRowStyle(rowInfo);
      return this.__off(rowInfo) ? `${style};color:${this.__dim()};font-style:italic` : style;
    },

    // overridden: seçim/odak değişince yerinde güncelleme
    updateDataRowElement(rowInfo, rowElem) {
      super.updateDataRowElement(rowInfo, rowElem);
      if (this.__off(rowInfo)) {
        rowElem.style.color = this.__dim();
        rowElem.style.fontStyle = "italic";
      } else {
        rowElem.style.fontStyle = "";
      }
    }
  }
});
