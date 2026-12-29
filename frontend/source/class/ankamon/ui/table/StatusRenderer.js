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
 * "Durum" sütunu için hücre çizici: çevrim içi metni (ve soluna konan küçük yuvarlak) yeşil, çevrim
 * dışı metni kırmızı çizilir — renkler etkin temadan (app-ok / app-error; koyu temalarda da okunur).
 * Alt satırlar (port/paylaşım — "açık"/"paylaşım") renk almaz, metni olduğu gibi gösterilir. Değere
 * göre karar verir: Ağ "Çevrim içi"/"Çevrim dışı", Cihazlar "Çevrimiçi"/"Kapalı".
 *
 * Varlıklar ve varlık gruplarında yazı renksizdir (plain — kullanıcı isteği 2026-12-27): yazı ve yuvarlak satırın kendi renginde,
 * çevrim içi dolu, çevrim dışı boş yuvarlak. Yalnız çevrim içi VE «Yönetilebilir: Evet» cihazda yuvarlağın kendisi yeşildir; yeşil
 * yuvarlak «şu an yönetilebilir» demektir (kullanıcı isteği 2026-12-29: önceden «Yönetilebilir» hücresinin zemini yeşildi, artık
 * o hücre varsayılan renginde). Metnin tek kaynağı page.Devices.manageableText'tir.
 *
 * İpucu (kullanıcı isteği 2026-11-10: Varlıklar, Akıllı Tahtalar ve varlık gruplarında Durum hücresinin ipucu = o satırın
 * "Son görülme" hücresi): seenColumn verilirse satırın o model sütunundaki değer title olarak yazılır (ui.ToolTipPolicy gösterir).
 */
qx.Class.define("ankamon.ui.table.StatusRenderer", {
  extend: qx.ui.table.cellrenderer.Default,

  /**
   * @param seenColumn {Integer?} "Son görülme" değerinin tablo modelindeki sütun indeksi
   * @param plain {Boolean?} renksiz: yazı ve yuvarlak satırın kendi renginde
   * @param manageableColumn {Integer?} (plain) «Yönetilebilir» değerinin model sütunu: çevrim içi cihazda «Evet» ise yuvarlak yeşil
   */
  construct(seenColumn, plain = false, manageableColumn = null) {
    super();
    this.__seenColumn = seenColumn ?? null;
    this.__plain = plain;
    this.__manageableColumn = manageableColumn;
  },

  statics: {
    ONLINE: ["Çevrim içi", "Çevrimiçi"],
    OFFLINE: ["Çevrim dışı", "Kapalı"],

    /** Temadaki ilk tanımlı rengi döner (temalar hata rengini farklı adlarla tanımlar). */
    __themeColor(names, fallback) {
      const mgr = qx.theme.manager.Color.getInstance();
      const name = names.find(n => mgr.isDynamic(n));
      return name ? mgr.resolve(name) : fallback;
    },

    /** Durum metninin rengi: çevrim içi yeşil, çevrim dışı kırmızı, diğerleri null. */
    colorOf(value) {
      const S = ankamon.ui.table.StatusRenderer;
      if (S.ONLINE.includes(value)) {
        return S.__themeColor(["app-ok"], "#2fa84a");
      }
      if (S.OFFLINE.includes(value)) {
        return S.__themeColor(["app-error", "error", "invalid"], "#d93025");
      }
      return null;
    },

    /** Renkli yuvarlak + renkli metin (color null ise yalnız metin). */
    html(text, color) {
      return color
        ? `<span style="color:${color}"><span style="font-size:10px;vertical-align:middle;margin-right:5px">&#9679;</span>${text}</span>`
        : text;
    },

    /**
     * Renksiz gösterim: çevrim içi dolu, çevrim dışı boş yuvarlak + metin, hepsi satırın yazı renginde; diğer değerlerde yalnız metin.
     * @param dot {String?} çevrim içi yuvarlağının rengi (verilmezse satırın yazı rengi)
     */
    plainHtml(text, value, dot = null) {
      const S = ankamon.ui.table.StatusRenderer;
      const online = S.ONLINE.includes(value);
      return online || S.OFFLINE.includes(value)
        ? '<span style="display:inline-block;box-sizing:border-box;width:7px;height:7px;margin-right:6px;border-radius:50%;' +
          `vertical-align:middle;border:1px solid ${(online && dot) || "currentColor"};` +
          `${online ? `background:${dot || "currentColor"}` : ""}"></span>${text}`
        : text;
    }
  },

  members: {
    __seenColumn: null,
    __plain: false,
    __manageableColumn: null,

    /** Yuvarlağın rengi: çevrim içi ve «Evet (…)» ise temanın durum yeşili, değilse null (satırın yazı rengi). */
    __dotColor(cellInfo) {
      const manageable = this.__manageableColumn === null || !cellInfo.rowData ? "" : cellInfo.rowData[this.__manageableColumn];
      return String(manageable || "").startsWith("Evet") ? ankamon.theme.SemanticColor.status("ok") : null;
    },

    // overridden
    _getCellAttributes(cellInfo) {
      const seen = this.__seenColumn === null || !cellInfo.rowData ? null : cellInfo.rowData[this.__seenColumn];
      return seen ? `title="${qx.bom.String.escape(`Son görülme: ${seen}`).replace(/"/g, "&quot;")}"` : "";
    },

    // overridden
    _getContentHtml(cellInfo) {
      const S = ankamon.ui.table.StatusRenderer;
      const text = qx.bom.String.escape(this._formatValue(cellInfo));
      return this.__plain ? S.plainHtml(text, cellInfo.value, this.__dotColor(cellInfo)) : S.html(text, S.colorOf(cellInfo.value));
    }
  }
});
