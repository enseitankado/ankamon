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
 * Kuruluş adı ve kodu (settings.organization). Aynı bilgi iki yerde düzenlenir (kullanıcı isteği 2026-12-20): Sistem ▸ Ayarlar ▸
 * Kuruluş ve ankamon'un Profil penceresi. Birinde kaydedilen öbüründe hemen görünür: kaydeden CHANGED yayımlar, açık olan form
 * sync() ile tazelenir. Kullanıcının yazıp kaydetmediği değer ezilmez; kaydederken yalnız değişen alanlar gider (changes()),
 * böylece eski değerle açık kalmış bir sayfa başka yerde yapılan değişikliği geri almaz.
 */
qx.Class.define("ankamon.ui.OrganizationForm", {
  extend: ankamon.ui.Form,

  /** @param org {Map|null} kayıtlı settings.organization */
  construct(org) {
    super();
    this.__saved = {};
    this.constructor.FIELDS.forEach(([key, label]) => {
      this.__saved[key] = (org || {})[key] || "";
      this.text(key, label, this.__saved[key]);
    });
  },

  statics: {
    /** Bus iletisi: kuruluş bilgisi kaydedildi; veri = settings.organization. */
    CHANGED: "ankamon.ui.OrganizationForm.changed",
    FIELDS: [["name", "Kuruluş adı"], ["code", "Kuruluş kodu"]],
    HINT: "Tesisin ya da kurumun adı ve kodu (ör. MEB kurum kodu). Bildirim başlıklarında görünür; Sağlık ▸ Bildirimler'deki ntfy " +
      "konu önerisi bunlardan türetilir.",

    /** Verilen alanları kaydeder (verilmeyenler korunur) ve açık formlara duyurur. @return {Promise<Map>} settings.organization */
    async save(changes) {
      const { organization } = await ankamon.io.Api.put("/settings", { organization: changes });
      qx.event.message.Bus.dispatchByName(this.CHANGED, organization);
      return organization;
    }
  },

  members: {
    __saved: null,

    /** @return {Map} kullanıcının değiştirdiği alanlar */
    changes() {
      const values = this.values();
      return Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== this.__saved[key]));
    },

    /** Başka yerde kaydedilen değerleri alır; burada değiştirilmiş alana dokunmaz. */
    sync(org) {
      const changed = this.changes();
      Object.keys(this.__saved).forEach(key => {
        this.__saved[key] = (org || {})[key] || "";
        if (!(key in changed)) {
          this.getField(key).setValue(this.__saved[key]);
        }
      });
    }
  }
});
