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
 * Kaydetme düğmesine iki kez basınca iş iki kez yapılmaz (kullanıcı isteği 2026-12-24). Düğmenin işleyicisi sunucuya değiştiren bir
 * istek (POST/PUT/PATCH/DELETE) gönderdiyse yanıt gelene dek düğme meşguldür: soluklaşır, imleç bekler, yeni basışlar yok sayılır.
 * Boyutu, yazısı ve klavye odağı değişmez. Düğmeler tek tek değiştirilmez; LABELS'e uyan bütün düğmeler (eklentilerinkiler dahil)
 * kapsanır. Art arda basılması olağan düğmeler (ses +/−, tuş gönder…) bu yüzden kapsam dışıdır.
 */
qx.Class.define("ankamon.ui.BusyButton", {
  type: "static",

  statics: {
    LABELS: /^(Kaydet|Ekle|Uygula|Oluştur|Gönder|Değiştir|Güncelle|Başlat|Çalıştır|Kur|Yükle|Sil|Kaldır|Onayla)/,
    __installed: false,

    /** Uygulama açılışında bir kez çağrılır (bkz. Application.main). */
    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const self = this;
      const proto = qx.ui.form.Button.prototype;
      const execute = proto.execute;
      proto.execute = function() {
        if (this.$$ankamonBusy) {
          return;
        }
        const mark = ankamon.io.Api.writeMark();
        execute.call(this);
        const writes = ankamon.io.Api.writesSince(mark);
        if (writes.length && !this.isDisposed() && self.LABELS.test(String(this.getLabel() || "").trim())) {
          self.__hold(this, writes);
        }
      };
      const style = document.createElement("style");
      // Kısa işte yanıp sönmesin diye görünüm az gecikir; engelleme hemen başlar.
      style.textContent = ".ank-busy{opacity:.55!important;cursor:progress!important;transition:opacity 0s .15s}";
      document.head.appendChild(style);
    },

    __hold(button, writes) {
      const el = button.getContentElement();
      button.$$ankamonBusy = true;
      el.addClass("ank-busy");
      el.setAttribute("aria-busy", "true");
      Promise.allSettled(writes).then(() => {
        button.$$ankamonBusy = false;
        if (!button.isDisposed()) {
          el.removeClass("ank-busy");
          el.removeAttribute("aria-busy");
        }
      });
    }
  }
});
