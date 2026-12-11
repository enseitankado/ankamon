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
 * Ekranlar görünümüne ilk geçişte istenen sorumluluk, bilgilendirme ve yetki sahipliği beyanı (kullanıcı isteği 2026-12-11).
 * Metin sonuna kadar kaydırılmadan «Okudum ve anladım» kutusu etkinleşmez; kutu işaretlenmeden devam edilemez. Kabul SUNUCUDA
 * yalnız o kullanıcı adına saklanır (PUT /api/auth/privacy-notice, göç 100 tablosu — ui_prefs'te değil) ve pencere bir daha
 * gelmez. Vazgeçilirse (düğme, ESC, ×) hiçbir şey kaydedilmez, ekranlar yüklenmez. Kapının tek noktası ensureAccepted'dır:
 * ekran kutucuklarını açan her görünüm önce onu bekler (bkz. page.Devices __checkScreens). Kurum ve üretici sorumluluğunu
 * anlatan ayrıntılı bildirim ayrıdır (ui.devices.EkranIzlemeKvkk — Ayarlar ▸ Cihaz erişimi ve Ekranlar ▸ ?).
 */
qx.Class.define("ankamon.ui.devices.EkranlarKvkkUyarisi", {
  type: "static",

  statics: {
    /** Sunucudaki kayıt anahtarı (PrivacyNoticeApi::PRIVACY_NOTICE_KEYS). Eski «screens» («bir daha gösterme») kabul sayılmaz. */
    NOTICE_KEY: "screens-declaration",
    /** Açık beyan penceresinin sözü: aynı anda ikinci pencere açılmaz. */
    __pending: null,

    /** Kullanıcı beyanı kabul etmiş mi (/auth/me privacy_notices_dismissed). */
    isAccepted(user) {
      const list = (user && user.privacy_notices_dismissed) || [];
      return list.includes(ankamon.ui.devices.EkranlarKvkkUyarisi.NOTICE_KEY);
    },

    /** Kabul edilmişse hemen true; değilse beyanı gösterir. Söz: true = kabul edildi ve kaydedildi, false = vazgeçildi. */
    ensureAccepted(user) {
      const U = ankamon.ui.devices.EkranlarKvkkUyarisi;
      if (U.isAccepted(user)) {
        return Promise.resolve(true);
      }
      if (!U.__pending) {
        U.__pending = U.__open(user).then(ok => {
          U.__pending = null;
          return ok;
        });
      }
      return U.__pending;
    },

    html() {
      const p = t => `<p style="margin:0 0 8px">${t}</p>`;
      const h = t => `<p style="margin:10px 0 4px"><b>${t}</b></p>`;
      const ul = items => `<ul style="margin:0 0 8px;padding-left:20px">${items.map(i => `<li style="margin-bottom:4px">${i}</li>`).join("")}</ul>`;
      return p("Ekranlar görünümünde cihazların ekranları <b>canlı</b> olarak görüntülenir ve yetkiniz varsa uzaktan yönetilebilir. " +
          "Ekranlarda üçüncü kişilere ait ad, yazışma, belge, fotoğraf, açık oturum gibi <b>kişisel veriler</b> ve özel hayata ilişkin " +
          "bilgiler bulunabilir. Devam etmeden önce aşağıdaki bilgilendirmeyi okuyun.") +
        h("1. İlgili mevzuat") +
        ul(["<b>Türkiye Cumhuriyeti Anayasası m. 20 ve 22:</b> özel hayatın gizliliği, kişisel verilerin korunması ve haberleşmenin gizliliği temel haklardır.",
          "<b>6698 sayılı Kişisel Verilerin Korunması Kanunu (KVKK):</b> kişisel veriler hukuka ve dürüstlük kurallarına uygun, belirli ve meşru " +
            "amaçlarla, bu amaçla bağlantılı, sınırlı ve ölçülü işlenir (m. 4); işleme bir hukuki sebebe dayanır (m. 5, 6); ilgili kişiler " +
            "aydınlatılır (m. 10); veriler yetkisiz erişime karşı korunur, öğrenilen veriler başkasına açıklanamaz ve amaç dışında kullanılamaz — " +
            "bu yükümlülük görevden ayrıldıktan sonra da sürer (m. 12). Aykırılıkta suç ve idari para cezası hükümleri uygulanır (m. 17, 18).",
          "<b>5237 sayılı Türk Ceza Kanunu:</b> haberleşmenin gizliliğini ihlal (m. 132), kişiler arasındaki konuşmaların dinlenmesi ve kayda alınması " +
            "(m. 133), özel hayatın gizliliğini ihlal (m. 134), kişisel verilerin hukuka aykırı olarak kaydedilmesi, verilmesi, yayılması veya ele " +
            "geçirilmesi (m. 135, 136) suçtur; bu suçların kamu görevlisince görevin verdiği yetki kötüye kullanılarak ya da meslek kolaylığından " +
            "yararlanılarak işlenmesi cezayı artırır (m. 137). Bilişim sistemine hukuka aykırı girmek veya sistemi ve verileri bozmak da suçtur (m. 243, 244).",
          "<b>5651 sayılı Kanun</b> ve ilgili düzenlemeler ile kurumunuzun bilgi güvenliği politikaları: ağ ve sistem erişimlerine ilişkin kayıt " +
            "tutma ve kullanım kuralları uygulanır."]) +
        h("2. Bilgilendirme") +
        ul(["Ankamon'a girişleriniz, ekranı büyütüp izleme ve yönetme oturumlarınız ve yaptığınız işlemler <b>kullanıcı adınızla kaydedilir</b>.",
          "Cihazları kullanan kişilerin izleme yapılabileceği konusunda önceden aydınlatılması kurumun yükümlülüğüdür; aydınlatma yapılmamışsa " +
            "izlemeye başlamadan kurum yöneticinize bildirin.",
          "Bu görünüm gizli gözetim için değildir; yalnız kurumun belirlediği amaçlarla (ör. teknik destek, bilgi güvenliği, kurum içi düzen) kullanılır."]) +
        h("3. Yetki sahipliği ve sorumluluk beyanı") +
        p("«Okudum ve anladım» kutusunu işaretleyip devam ederek şunları beyan edersiniz:") +
        ul(["Bu cihazların ekranlarını görüntülemek için kurumumca <b>görevlendirildim ve yetkilendirildim</b>.",
          "Ekranları yalnız görev kapsamımda, gerektiği kadar ve ölçülü biçimde izleyeceğim; merak ya da kişisel amaçla izlemeyeceğim.",
          "Gördüğüm kişisel verileri görevim ve hukuki dayanağı olmadan kaydetmeyeceğim, fotoğraflamayacağım, kopyalamayacağım ve kimseyle paylaşmayacağım.",
          "Hesabımı ve parolamı başkasına kullandırmayacağım; açık oturumumu gözetimsiz bırakmayacağım.",
          "Yetkisiz, amaç dışı ya da hukuka aykırı kullanımdan doğacak <b>idari, hukuki ve cezai sorumluluğun</b> bana ait olabileceğini biliyorum."]) +
        p("Bu metin hukuki danışmanlık değildir. Emin olmadığınız durumda devam etmeyin; kurum yöneticinize ya da veri sorumlusuna danışın.");
    },

    /** Beyan penceresini açar. @return {Promise<Boolean>} */
    __open(user) {
      const U = ankamon.ui.devices.EkranlarKvkkUyarisi;
      return new Promise(resolve => {
        const win = ankamon.ui.Dialog.window("Ekranlar — sorumluluk, bilgilendirme ve yetki beyanı", 660);
        win.setModal(true);
        // WindowDock bütün pencereleri küçültülebilir yapıp kipliliği kaldırır; bu pencere kipli kalır.
        win.setUserData("ankamon.keepModal", true);
        win.set({ showMinimize: false, allowMinimize: false });
        const root = qx.core.Init.getApplication().getRoot().getBounds() || { height: 700 };
        const text = new qx.ui.basic.Label(U.html()).set({ rich: true, wrap: true, selectable: true, width: 590, allowGrowX: false });
        const scroll = new qx.ui.container.Scroll().set({
          height: Math.max(160, Math.min(380, root.height - 240)), scrollbarY: "on", scrollbarX: "off"
        });
        scroll.add(text);
        win.add(scroll);
        const agree = new qx.ui.form.CheckBox("Okudum ve anladım").set({ enabled: false });
        const hint = new qx.ui.basic.Label("Devam edebilmek için metni sonuna kadar kaydırın.").set({ textColor: "text-disabled" });
        const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
        row.add(agree);
        row.add(hint);
        row.add(new qx.ui.core.Spacer(), { flex: 1 });
        const cancel = new qx.ui.form.Button("Vazgeç");
        const ok = new qx.ui.form.Button("Kabul et ve devam et").set({ enabled: false });
        row.add(cancel);
        row.add(ok);
        win.add(row);

        // Sona gelindi mi: kaydırma, pencere boyu ve yazı ölçümü ayrı ayrı olaylar ürettiğinden kısa aralıkla yoklanır.
        const timer = new qx.event.Timer(300);
        timer.addListener("interval", () => {
          const pane = scroll.getChildControl("pane");
          const view = pane.getBounds();
          const body = text.getBounds();
          if (view && body && body.height > 0 && pane.getScrollY() + view.height >= body.height - 6) {
            agree.setEnabled(true);
            hint.exclude();
            timer.stop();
          }
        });
        agree.addListener("changeValue", e => ok.setEnabled(!!e.getData()));

        let accepted = false;
        ok.addListener("execute", async () => {
          ok.setEnabled(false);
          if (await U.__save(user)) {
            accepted = true;
            win.close();
          } else {
            ok.setEnabled(true);
          }
        });
        cancel.addListener("execute", () => win.close());
        win.addListener("close", () => {
          timer.stop();
          timer.dispose();
          resolve(accepted);
        });
        win.addListenerOnce("appear", () => {
          scroll.getChildControl("pane").setScrollY(0);
          timer.start();
        });
        win.open();
      });
    },

    /** Kabulü sunucuya yazar. @return {Promise<Boolean>} yazıldı mı */
    async __save(user) {
      const key = ankamon.ui.devices.EkranlarKvkkUyarisi.NOTICE_KEY;
      try {
        const res = await ankamon.io.Api.put("/auth/privacy-notice", { key, dismissed: true });
        // /auth/me bir kez alınır: sayfa yenilenene dek de yeniden sorulmasın.
        user.privacy_notices_dismissed = (res && res.dismissed) || ((user.privacy_notices_dismissed || []).concat([key]));
        return true;
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return false;
      }
    }
  }
});
