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
 * «Yönetilebilir» sütunu için hücre çizici: cihaz çevrim içi VE değer «Evet (…)» ise hücrenin kendisi yeşildir (zemin + yazı —
 * kullanıcı isteği 2026-12-27: «çevrim içi ve yönetilebilir hücresinde evet olanların yönetilebilir hücresini yeşil yap»). Çevrim dışı
 * cihazın «Evet»i ve öteki değerler («Hayır (…)», «Onay bekliyor») satırın kendi renginde kalır: yeşil hücre «şu an yönetilebilir»
 * demektir. Varlıklar ve varlık grupları kullanır; aynı istekle «Durum» sütunu renksizdir (ui.table.StatusRenderer plain). Metnin tek
 * kaynağı page.Devices.manageableText'tir. Renkler çizim anında geçerli temadan.
 */
qx.Class.define("ankamon.ui.table.ManageableRenderer", {
  extend: qx.ui.table.cellrenderer.Default,

  /** @param statusColumn {Integer} «Durum» değerinin tablo modelindeki sütun indeksi */
  construct(statusColumn) {
    super();
    this.__statusColumn = statusColumn;
  },

  members: {
    __statusColumn: null,

    /** Hücre yeşil mi: çevrim içi cihazda «Evet (…)». */
    __isGreen(cellInfo) {
      return String(cellInfo.value || "").startsWith("Evet") && !!cellInfo.rowData &&
        ankamon.ui.table.StatusRenderer.ONLINE.includes(cellInfo.rowData[this.__statusColumn]);
    },

    // overridden
    _getCellStyle(cellInfo) {
      const style = super._getCellStyle(cellInfo) || "";
      if (!this.__isGreen(cellInfo)) {
        return style;
      }
      // Seçili satırda seçim rengi alttan görünür, yazı seçimin kendi renginde kalır. Yeşil zemin yazının karşıtlığını biraz
      // düşürdüğünden yazı, temanın durum yeşilinin bir adım koyusu (koyu temada açığı).
      const S = ankamon.theme.SemanticColor;
      return style + `;background-color:${S.tint("ok", cellInfo.selected ? 0.35 : 0.2)};` +
        (cellInfo.selected ? "" : `color:${S.mix(S.status("ok"), "table-row", 0.35)};`);
    }
  }
});
