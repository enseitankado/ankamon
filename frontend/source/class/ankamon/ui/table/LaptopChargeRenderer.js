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
 * Cihazlar grid'inin «Pil» sütunu için hücre çizici (kullanıcı isteği 2026-12-27: «prize takılıysa priz sembolü de olsun»). Değer düz
 * metindir ("%98 · prizde" — page.Devices.chargeText; süzgeç, sıralama ve dışa aktarma onu kullanır). Prize takılıyken «· prizde»
 * yerine fiş simgesi çizilir: yazıyla birlikte sütuna sığmıyor, simge kesiliyordu. Yazısı ipucundadır.
 */
qx.Class.define("ankamon.ui.table.LaptopChargeRenderer", {
  extend: qx.ui.table.cellrenderer.Default,

  statics: {
    ON_MAINS: " · prizde",
    HINT: "Prize takılı.",

    onMains(value) {
      return typeof value === "string" && value.endsWith(ankamon.ui.table.LaptopChargeRenderer.ON_MAINS);
    }
  },

  members: {
    // overridden
    _getCellAttributes(cellInfo) {
      const R = ankamon.ui.table.LaptopChargeRenderer;
      return R.onMains(cellInfo.value) ? `title="${qx.bom.String.escape(R.HINT)}"` : "";
    },

    // overridden
    _getContentHtml(cellInfo) {
      const R = ankamon.ui.table.LaptopChargeRenderer;
      if (!R.onMains(cellInfo.value)) {
        return qx.bom.String.escape(this._formatValue(cellInfo));
      }
      return qx.bom.String.escape(cellInfo.value.slice(0, -R.ON_MAINS.length)) +
        ankamon.ui.IconSet.svg("plug", 15, "display:inline-block;vertical-align:-2px;margin-left:5px");
    }
  }
});
