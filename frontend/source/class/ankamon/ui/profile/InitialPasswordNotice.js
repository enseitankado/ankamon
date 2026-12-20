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
 * Kurulumdaki rastgele parola uyarısı (kullanıcı isteği 2026-12-09): install.sh ilk kurulumda ankamon hesabına rastgele bir
 * parola atar ve kurulum çıktısında «ilk girişten sonra değiştirin» der. ankamon bu parolayla giriş yaptığında
 * (/auth/me password_initial — AuthApi::initialPassword) bir soru penceresi açılır; «Parolayı şimdi değiştir» Profil penceresini
 * Hesap sekmesiyle (parola kutusu seçili) açar. «Sonra» denirse Genel bakış ▸ Öneriler'deki uyarı (RecommendationsApi::initialPassword) parola
 * değişene dek durur. Aynı tarayıcı sekmesinde oturum başına bir kez sorulur (sessionStorage) — parola değişmedikçe sonraki
 * girişlerde yeniden sorulur.
 */
qx.Class.define("ankamon.ui.profile.InitialPasswordNotice", {
  type: "static",

  statics: {
    __STORE: "ankamon.initialPasswordNotice",

    /**
     * Girişten sonra çağrılır (Application.__start). @return {Promise} soru kapanınca (Profil açıldıysa o da kapanınca)
     * çözülür — ardından açılacak başka ilk kurulum uyarısı (ui.devices.DeviceAdminPasswordNotice) üst üste binmesin.
     */
    async check(user) {
      const N = ankamon.ui.profile.InitialPasswordNotice;
      const mark = `${N.__STORE}.${user && user.id}`;
      if (!user || !user.password_initial || N.__seen(mark)) {
        return;
      }
      N.__remember(mark);
      const go = await ankamon.ui.Dialog.confirm("<b>ankamon hesabının parolasını değiştirin</b><br><br>Ankamon kurulurken bu " +
        "hesaba rastgele bir parola atandı. Bu parola kurulum çıktısında gösterildi ve sunucudaki .env dosyasında açık metin olarak " +
        "duruyor. Güvenliğiniz için yalnız sizin bildiğiniz bir parola belirleyin.<br><br>Şimdi değiştirmezseniz Genel bakış ▸ " +
        "Öneriler'de hatırlatılır.", "Parolayı şimdi değiştir", { cancelLabel: "Sonra" });
      if (!go) {
        return;
      }
      await new Promise(resolve => ankamon.ui.profile.ProfileWindow.open(user, null, { tab: "password", onClose: resolve }));
    },

    __seen(mark) {
      try {
        return window.sessionStorage.getItem(mark) === "1";
      } catch (e) {
        return false;
      }
    },

    __remember(mark) {
      try {
        window.sessionStorage.setItem(mark, "1");
      } catch (e) {
        // özel gezinti vb.: her girişte yeniden sorulur
      }
    }
  }
});
