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
 * "Varlık türü" sütunu için hücre çizici: türün metninin SOLUNA türe özgü minik bir cihaz piktogramı koyar.
 * Simgeler ui.IconSet'tendir (satır içi SVG, rengi currentColor → temanın metin rengini alır): resim/kaynak
 * dosyası yoktur — bu derlenmiş build'de resim tabanlı simgelerin URL'si güvenilmez (bkz. ui.Shell sınıf
 * başı notu). Türler ui.network.Ops.TYPES ve worker netscan/classify.py ile aynı adlardır; bilinmeyen/boş
 * tür (alt satırlar, serbest metin) simge almaz, metin olduğu gibi gösterilir.
 */
qx.Class.define("ankamon.ui.table.DeviceTypeRenderer", {
  extend: qx.ui.table.cellrenderer.Default,

  statics: {
    /** Tür adı → ui.IconSet simgesi (bkz. Ops.TYPES). */
    TYPE_SHAPE: {
      "Bilgisayar": "computer",
      "Sunucu": "server",
      "Akıllı tahta": "smartBoard",   // dokunmatik PC (kullanıcı isteği 2026-12-25)
      "Yazıcı": "printer",
      "IP kamera": "cameraVideo",
      "Ağ cihazı": "wired",
      "Ağ geçidi / yönlendirici": "router",
      "Kablosuz erişim noktası": "access",
      "Telefon / tablet": "deviceMobile",
      "Apple cihazı": "laptop",
      "TV / medya": "tv",
      "Depolama (NAS)": "database",
      "IoT cihazı": "chip",
      "Raspberry Pi": "cpu",
      "IP telefon": "phoneDesk",
      "Sanal makine": "vm",
      "Ankamon sunucusu": "server"
    },

    /** Tür adının SVG'si (yoksa null). */
    svg(type) {
      const name = this.TYPE_SHAPE[type];
      return name ? ankamon.ui.IconSet.svg(name, 15, "display:inline-block;vertical-align:-3px;margin-right:5px;flex:none") : null;
    }
  },

  members: {
    /** Simgenin genişliği: page.Base sütunu içeriğe göre açarken metne ekler, yoksa ad «Akıllı t…» diye kesilir. */
    extraWidth: 20,

    // overridden
    _getContentHtml(cellInfo) {
      const text = qx.bom.String.escape(this._formatValue(cellInfo));
      const icon = ankamon.ui.table.DeviceTypeRenderer.svg(cellInfo.value);
      return icon ? icon + text : text;
    }
  }
});
