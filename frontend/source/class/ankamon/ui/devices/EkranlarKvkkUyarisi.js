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
 * Ekranlar görünümünün kişisel verilerin korunması (KVKK) ve yetki uyarısı (kullanıcı isteği 2026-12-10): kullanıcı Ekranlar'ı her
 * açtığında (Liste → Ekranlar, başka sayfadan / sol menüdeki bir gruptan Ekranlar'ı seçili sayfaya geçiş — bkz. page.Devices
 * __checkScreens) kipli bir bilgilendirme penceresi çıkar. Altındaki «Bir daha gösterme» işaretlenip pencere kapanınca (Tamam ya
 * da ESC) seçim SUNUCUDA yalnız o kullanıcı adına saklanır (PUT /api/auth/privacy-notice, göç 100 — ui_prefs'te değil: tercihlerin
 * toptan yazılması onu silmesin); /api/auth/me privacy_notices_dismissed ile gelir. Kurum ve üretici sorumluluğunu anlatan uzun
 * bildirim ayrıdır (ui.devices.EkranIzlemeKvkk — Ayarlar ▸ Cihaz erişimi ve Ekranlar ▸ ?); bu pencere izleyen kişiye kısa uyarıdır.
 */
qx.Class.define("ankamon.ui.devices.EkranlarKvkkUyarisi", {
  type: "static",

  statics: {
    /** Sunucudaki uyarı anahtarı (PrivacyNoticeApi::PRIVACY_NOTICE_KEYS). */
    NOTICE_KEY: "screens",
    __open: null,

    /** Kullanıcı bu uyarıyı kapatmış mı (/auth/me privacy_notices_dismissed). */
    isDismissed(user) {
      const list = (user && user.privacy_notices_dismissed) || [];
      return list.includes(ankamon.ui.devices.EkranlarKvkkUyarisi.NOTICE_KEY);
    },

    /** Ekranlar açıldı: kullanıcı kapatmadıysa uyarıyı gösterir (açıksa yenisi açılmaz). */
    showIfNeeded(user) {
      const U = ankamon.ui.devices.EkranlarKvkkUyarisi;
      if (!user || U.isDismissed(user) || (U.__open && !U.__open.isDisposed())) {
        return null;
      }
      return U.open(user);
    },

    html() {
      return `<p style="margin:0 0 6px">Bu görünümde cihazların ekranları canlı olarak görüntülenir. Ekranlarda öğrencilere, öğretmenlere ve
        başka kişilere ait <b>kişisel veriler</b> (ad, yazışma, belge, fotoğraf, açık oturum) bulunabilir. 6698 sayılı Kişisel Verilerin
        Korunması Kanunu ve kurumunuzun politikaları gereği:</p>
        <ul style="margin:0 0 6px;padding-left:20px">
        <li style="margin-bottom:4px"><b>Yalnız görev ve yetkiniz kapsamında</b> kullanın: ekranları kurumunuzun belirlediği amaçla (ör. ders düzeni,
        teknik destek, bilgi güvenliği) ve bu amaçla sınırlı, ölçülü biçimde izleyin. Bu görünüme erişim yetkisi kurumunuzdaki
        Ankamon yöneticisince tanımlanır.</li>
        <li style="margin-bottom:4px"><b>Kaydetmeyin, aktarmayın:</b> ekranlarda gördüklerinizi görev gerektirmedikçe kaydetmeyin, fotoğraflamayın,
        kopyalamayın ve başkalarıyla paylaşmayın.</li>
        <li style="margin-bottom:4px"><b>Erişimler kayıt altındadır:</b> Ankamon'a girişleriniz, ekranı büyütüp izleme ya da yönetme oturumlarınız
        ve yaptığınız işlemler kullanıcı adınızla kaydedilir.</li>
        <li><b>Sorumluluk:</b> yetkisiz ya da amaç dışı kullanım mevzuata ve kurum politikasına göre idari, hukuki ve cezai sorumluluk
        doğurabilir; kişileri gizlice gözetlemeye yönelik kullanım suç oluşturabilir.</li>
        </ul>
        <p style="margin:0">Emin olmadığınız durumda kurumunuzun yöneticisine ya da kişisel veri sorumlusuna danışın.</p>`;
    },

    /** Uyarıyı gösterir; kapanınca «Bir daha gösterme» işaretliyse sunucuya yazar. */
    open(user) {
      const U = ankamon.ui.devices.EkranlarKvkkUyarisi;
      const win = ankamon.ui.Dialog.window("Ekranlar — kişisel verilerin korunması ve yetki uyarısı", 600);
      win.setModal(true);
      // WindowDock bütün pencereleri küçültülebilir yapıp kipliliği kaldırır; bu uyarı kipli kalır.
      win.setUserData("ankamon.keepModal", true);
      win.add(new qx.ui.basic.Label(U.html()).set({ rich: true, wrap: true, selectable: true, allowGrowX: true }));
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      const never = new qx.ui.form.CheckBox("Bir daha gösterme").set({
        toolTipText: "Bu uyarı yalnız sizin hesabınız için bir daha gösterilmez (seçim sunucuda saklanır; başka kullanıcıları etkilemez)."
      });
      row.add(never);
      row.add(new qx.ui.core.Spacer(), { flex: 1 });
      const more = new qx.ui.form.Button("Ayrıntılı bildirim").set({
        toolTipText: "Kurumun ve yazılım üreticisinin sorumluluklarını anlatan ayrıntılı KVKK bildirimi (Ekranlar ▸ ? yardımında da var)"
      });
      more.addListener("execute", () => U.__openDetails());
      row.add(more);
      const ok = new qx.ui.form.Button("Okudum, anladım");
      ok.addListener("execute", () => win.close());
      row.add(ok);
      win.add(row);
      // Tamam ya da ESC (ui.WindowEscClose): işaret varsa kayıt yazılır — ikisi de uyarının okunduğu anlamına gelir.
      win.addListener("close", () => {
        if (U.__open === win) {
          U.__open = null;
        }
        if (never.getValue()) {
          U.__saveDismissed(user);
        }
      });
      U.__open = win;
      win.addListenerOnce("appear", () => ok.focus());
      win.open();
      return win;
    },

    /**
     * Ayrıntılı KVKK bildirimi (ui.devices.EkranIzlemeKvkk — Ayarlar'daki metnin aynısı). Kipli açılır: kipsiz pencere bu kipli
     * uyarının arkasında kalırdı (qx kipli pencereleri hep üstte dizer).
     */
    __openDetails() {
      const K = ankamon.ui.devices.EkranIzlemeKvkk;
      const win = ankamon.ui.Dialog.window(K.TITLE, 720);
      win.setModal(true);
      win.setUserData("ankamon.keepModal", true);
      win.add(new qx.ui.basic.Label(K.html()).set({ rich: true, wrap: true, selectable: true, allowGrowX: true }));
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [close]);
      win.open();
    },

    async __saveDismissed(user) {
      const key = ankamon.ui.devices.EkranlarKvkkUyarisi.NOTICE_KEY;
      try {
        const res = await ankamon.io.Api.put("/auth/privacy-notice", { key, dismissed: true });
        // Sayfa yenilenene dek aynı oturumda da gösterilmesin (/auth/me bir kez alınır).
        user.privacy_notices_dismissed = (res && res.dismissed) || ((user.privacy_notices_dismissed || []).concat([key]));
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    }
  }
});
