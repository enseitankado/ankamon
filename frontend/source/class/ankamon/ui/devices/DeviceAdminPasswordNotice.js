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
 * İlk kurulum uyarısı (kullanıcı isteği 2026-12-09): cihaz yönetici parolası (Linux ya da Windows) hiç tanımlı değilken ve
 * anahtarla yönetilen cihaz da yokken yönetici giriş yapınca bir uyarı penceresi açılır; düğmesi Sistem ▸ Ayarlar ▸ Cihaz
 * erişimi sekmesini açar. Koşulun TEK KAYNAĞI Genel bakış ▸ Öneriler'in accessPassword kuralıdır (RecommendationsApi):
 * pencere o öneri varken çıkar. Aynı tarayıcı sekmesinde oturum başına bir kez gösterilir (sessionStorage).
 */
qx.Class.define("ankamon.ui.devices.DeviceAdminPasswordNotice", {
  type: "static",

  statics: {
    RULE: "accessPassword",
    __STORE: "ankamon.deviceAdminPasswordNotice",

    /** Girişten sonra çağrılır (Application.__start); hata olursa sessizce geçer — uyarı Öneriler'de de durur. */
    async check(user) {
      const P = ankamon.ui.devices.DeviceAdminPasswordNotice;
      const mark = `${P.__STORE}.${user && user.id}`;
      if (!user || !user.is_admin || P.__seen(mark)) {
        return;
      }
      let res;
      try {
        res = await ankamon.io.Api.get("/recommendations");
      } catch (e) {
        return;
      }
      const item = ((res && res.items) || []).find(i => i.key === P.RULE);
      if (!item) {
        return;
      }
      P.__remember(mark);
      const esc = qx.bom.String.escape;
      const go = await ankamon.ui.Dialog.confirm(`<b>${esc(item.title)}</b><br><br>${esc(item.text)}`,
        (item.action && item.action.label) || "Cihaz erişimini aç");
      if (go) {
        qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, { page: "settings", tab: "Cihaz erişimi" });
      }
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
        // özel gezinti vb.: her girişte yeniden gösterilir
      }
    }
  }
});
