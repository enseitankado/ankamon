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
 * Alt satırlı grid'lerde (bkz. ui.table.GroupModel, page.Network) alt satırları ayırt eden satır
 * çizici: seçili olmayan alt satır, temanın seçim rengiyle satır zemininin hafif bir karışımı
 * (color-mix) zeminle, biraz sönük yazıyla ve solda seçim renginde ince bir şeritle çizilir. Renkler
 * o anki temadan türetildiği için her temada (açık/koyu) uyumludur; tema değişince Default'un
 * initThemeValues'u renkleri yeniler.
 *
 * seamless (Varlıklar — kullanıcı isteği 2026-12-04): açılan grup tek blok görünür — üst satırla alt satırları arasında ve
 * alt satırların kendi aralarında yatay çizgi yok (grubun son alt satırının çizgisi grubu sonraki satırdan ayırır), alt
 * satırların zemini üst satırının zebra rengi.
 */
qx.Class.define("ankamon.ui.table.GroupRowRenderer", {
  extend: qx.ui.table.rowrenderer.Default,

  /**
   * @param isChild {Function} (rowData) → alt satır mı
   * @param textOnly {Boolean?} true: zemin ve şerit yok, alt satır yalnız farklı YAZI rengiyle ayrılır (Varlıklar ▸
   *   Servisler — kullanıcı isteği 2026-11-30)
   * @param seamless {Boolean?} true: grup içinde satır çizgisi yok, alt satırlar üst satırın zemininde (bkz. sınıf açıklaması)
   */
  construct(isChild, textOnly = false, seamless = false) {
    super();
    this.__isChild = isChild;
    this.__textOnly = textOnly;
    this.__seamless = seamless;
  },

  members: {
    __isChild: null,
    __textOnly: false,
    __seamless: false,

    /** Sonraki satır alt satırsa (açık üst satır ya da grubun son olmayan alt satırı) alt çizgi çizilmez. */
    __joinsNext(rowInfo) {
      if (!this.__seamless || !rowInfo.table) {
        return false;
      }
      const next = rowInfo.table.getTableModel().getRowData(rowInfo.row + 1);
      return !!next && this.__isChild(next);
    },

    /** Alt satırın zemini: üst satırının zebra rengi (seçili/odaklı değilse). */
    __parentBackground(rowInfo) {
      if (!this.__seamless || !rowInfo.table || rowInfo.selected || (rowInfo.focusedRow && this.getHighlightFocusRow()) ||
          !rowInfo.rowData || !this.__isChild(rowInfo.rowData)) {
        return null;
      }
      const model = rowInfo.table.getTableModel();
      let row = rowInfo.row - 1;
      while (row >= 0) {
        const data = model.getRowData(row);
        if (!data || !this.__isChild(data)) {
          break;
        }
        row--;
      }
      return row % 2 === 0 ? this._colors.bgcolEven : this._colors.bgcolOdd;
    },

    __childStyle() {
      const c = this._colors;
      // Vurgu rengi temanın "primary"si (ankamon.theme.Color* hepsinde opak); bazı temaların
      // seçim zemini neredeyse saydam olduğundan (ör. rgba(…,0.05)) ondan türetilemez.
      // Tanımsız adı resolve() olduğu gibi ("primary") döndürür → geçersiz CSS; önce isDynamic.
      const mgr = qx.theme.manager.Color.getInstance();
      const accent = mgr.isDynamic("primary") ? mgr.resolve("primary") : c.colSelected;
      if (this.__textOnly) {
        // Yazı, temanın yazı rengiyle vurgu renginin karışımı: hem açık hem koyu temada okunur, normal satırdan ayrılır.
        return { color: `color-mix(in srgb, ${c.colNormal} 40%, ${accent})` };
      }
      return {
        background: `color-mix(in srgb, ${accent} 14%, ${c.bgcolEven})`,
        color: `color-mix(in srgb, ${c.colNormal} 80%, ${accent})`,
        accent: `inset 4px 0 0 ${accent}`
      };
    },

    __styled(rowInfo) {
      return !rowInfo.selected && rowInfo.rowData && this.__isChild(rowInfo.rowData);
    },

    // overridden: ilk çizim
    createRowStyle(rowInfo) {
      let style = super.createRowStyle(rowInfo);
      if (this.__joinsNext(rowInfo)) {
        style += ";border-bottom-color:transparent";
      }
      const parentBg = this.__parentBackground(rowInfo);
      if (parentBg) {
        style += `;background-color:${parentBg}`;
      }
      if (!this.__styled(rowInfo)) {
        return style;
      }
      const s = this.__childStyle();
      return s.background ? `${style};background-color:${s.background};color:${s.color};box-shadow:${s.accent}` : `${style};color:${s.color}`;
    },

    // overridden: seçim/odak değişince yerinde güncelleme
    updateDataRowElement(rowInfo, rowElem) {
      super.updateDataRowElement(rowInfo, rowElem);
      if (this.__joinsNext(rowInfo)) {
        rowElem.style.borderBottomColor = "transparent";
      }
      const parentBg = this.__parentBackground(rowInfo);
      if (parentBg) {
        rowElem.style.backgroundColor = parentBg;
      }
      if (this.__styled(rowInfo)) {
        const s = this.__childStyle();
        rowElem.style.color = s.color;
        if (s.background) {
          rowElem.style.backgroundColor = s.background;
          rowElem.style.boxShadow = s.accent;
        }
      } else {
        rowElem.style.boxShadow = "";
      }
    }
  }
});
