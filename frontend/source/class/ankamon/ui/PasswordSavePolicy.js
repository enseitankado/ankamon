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
 * KALICI KURAL (kullanıcı isteği 2026-12-04): Ankamon'daki HİÇBİR parola kutusu için tarayıcı "Parola kaydedilsin mi?" diye
 * sormaz — giriş formu, giriş ekranı İstemci ekle'nin ankamon parolası, cihaz/yönetici/profil parolaları, eklentilerin gizli
 * alanları dahil (yenileri de: hepsi qx.ui.form.PasswordField'dan gelir).
 *
 * Neden autocomplete yetmez: Chrome/Edge/Firefox kaydetme önerisini autocomplete="off"/"new-password"e bakmadan, sayfada
 * type="password" kutusu doldurulup form gönderilince ya da kutu (XHR'den sonra) sayfadan kalkınca sunar. Bu yüzden kutu
 * type="password" DEĞİL, CSS -webkit-text-security: disc ile maskelenmiş bir metin kutusudur: ekranda yine nokta görünür,
 * parola yöneticisi parola alanı görmediği için kaydetmeyi önermez ve kendiliğinden doldurmaz. Destek: Chrome/Edge/Safari,
 * Firefox (ESR 128'de sınandı, 2026-12-04). Desteklemeyen tarayıcıda kutu eskisi gibi type="password" kalır (güvenli taraf).
 * Maskeli metin kutusunda kopyala/kes kapatılır (parola kutusunda olduğu gibi), yazım denetimi ve otomatik düzeltme kapalı.
 *
 * Elle autocomplete verme: "current-password"/"new-password" metin kutusunu da tarayıcının gözünde parola alanı yapar ve
 * öneri geri gelir; bu sınıf her parola kutusuna autocomplete="off" koyar ve sonradan verilen parola ipuçlarını yok sayar.
 * Application.main → install() bir kez.
 */
qx.Class.define("ankamon.ui.PasswordSavePolicy", {
  type: "static",

  statics: {
    __installed: false,

    /** Tarayıcı maskeli metin kutusunu destekliyor mu (yoksa type="password" kalır). */
    maskSupported() {
      return typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("-webkit-text-security", "disc");
    },

    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const masked = this.maskSupported();
      const proto = qx.ui.form.PasswordField.prototype;
      const original = proto._createInputElement;
      proto._createInputElement = function() {
        const el = masked ? new qx.html.Input("text") : original.call(this);
        if (masked) {
          el.setStyle("-webkit-text-security", "disc");
          el.setAttribute("autocorrect", "off");
          el.setAttribute("autocapitalize", "off");
          el.setAttribute("spellcheck", "false");
          // Parola yöneticisi eklentileri (LastPass, 1Password, Bitwarden) de bu kutuyu görmezden gelsin.
          el.setAttribute("data-lpignore", "true");
          el.setAttribute("data-1p-ignore", "true");
          el.setAttribute("data-bwignore", "true");
          el.setAttribute("data-form-type", "other");
          this.addListenerOnce("appear", () => {
            const dom = el.getDomElement();
            if (dom) {
              const block = e => e.preventDefault();
              dom.addEventListener("copy", block);
              dom.addEventListener("cut", block);
            }
          });
        }
        el.setAttribute("autocomplete", "off");
        // Sonradan verilen "current-password"/"new-password" ipucu kutuyu yeniden parola alanı yapmasın.
        const setAttribute = el.setAttribute;
        el.setAttribute = function(name, value, direct) {
          if (name === "autocomplete" && /password/i.test(String(value || ""))) {
            value = "off";
          }
          return setAttribute.call(this, name, value, direct);
        };
        return el;
      };
    }
  }
});
