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
 * Ekran izlemenin kişisel verilerin korunması (KVKK) bildirimi ve onayı — TEK NOKTA (kullanıcı isteği 2026-12-22). Her kullanıcı
 * kendi adına, yalnız Ayarlar ▸ Cihaz erişimi ▸ Ekran izleme'den onaylar; kayıt sunucuda hesaba bağlıdır (PUT
 * /auth/privacy-notice, göç 128) ve cihaz ekranını gösteren her uçta sunucuda da aranır (Core\ScreenConsent). Önceki kurum onayının
 * (settings.screen_kvkk_ack) ve Ekranlar'a ilk geçişte açılan beyan penceresinin yerini alır.
 *
 * Cihaz ekranını gösteren her işlev require(user) ile başlar: onay yoksa iş yapılmaz, kullanıcı doğrudan bu bölüme götürülür
 * (kullanıcı isteği 2026-12-23) — Ekranı göster, Bilgisayarı kullan, Ekran görüntüsü al, Ekranı başka bilgisayara aktar, Zaman
 * çizelgesi'ndeki görüntüler, Disk kullanımı'ndan görüntü indirme, Ekranlar/Mimari görünüm düğmeleri. Sağ menünün ve araç
 * çubuğunun «Ekran»ı da onaya dek alt menü açmaz, bu bölüme götürür (ui.DeviceOps.menu). Kurumun ve üreticinin sorumluluğunu anlatan bölüm (html) Ekranlar ▸ ?
 * yardımında da gösterilir (tek metin).
 */
qx.Class.define("ankamon.ui.devices.EkranIzlemeKvkk", {
  type: "static",

  statics: {
    /** Sunucudaki kayıt anahtarı (PrivacyNoticeApi::SCREEN_MONITORING). */
    NOTICE_KEY: "screen-monitoring",
    /** Bus iletisi: kullanıcı onayladı ya da onayını geri aldı (veri = onaylı mı); açık Ekranlar görünümü yeniden değerlendirir. */
    CHANGED: "ankamon.ui.devices.EkranIzlemeKvkk.changed",
    /** Onayın verildiği Ayarlar sekmesi. */
    SETTINGS_TAB: "Cihaz erişimi",
    TEXT_HEIGHT: 320,
    /** Cihaz ekranı gösterebilen yetkiler: biri olan kullanıcı onay bölümünü görür (sunucudaki eşi Core\ScreenConsent::VIEW_FEATURES). */
    VIEW_FEATURES: ["screen", "logs", "logs.manage"],

    TITLE: "Ekran izleme — kişisel verilerin korunması (KVKK) ve sorumluluk bildirimi",

    html() {
      return `<p style="margin:4px 0">Ekran görüntüsü, açık oturum, dosya adı ve yazışma gibi içerikler <b>kişisel veri</b> olabilir; öğrencilerin
        ve çocukların verileri ayrıca özen ister. Bu özelliği açmadan ve kullanmadan önce:</p>
        <ul style="margin:4px 0;padding-left:20px">
        <li><b>Veri sorumlusu kurumdur.</b> 6698 sayılı Kişisel Verilerin Korunması Kanunu (KVKK) bakımından veri sorumlusu, Ankamon'u kuran ve
        kullanan kurumdur. Hangi cihazın, kimler tarafından, ne amaçla ve ne kadar süre izleneceğine kurum karar verir.</li>
        <li><b>Aydınlatma ve hukuki sebep.</b> İzlenen kişilerin önceden aydınlatılması (m. 10), geçerli bir işleme şartının bulunması (m. 5, 6) ve
        izlemenin amaçla bağlantılı, sınırlı ve ölçülü olması (m. 4) kurumun yükümlülüğüdür.</li>
        <li><b>Güvenlik ve yetki.</b> Yetkili kullanıcıların belirlenmesi, parolaların korunması, alınan ekran görüntülerinin saklanması, silinmesi
        ve paylaşılmaması (m. 7, 12) kurumun sorumluluğundadır. İlgili kişilerin başvurularını (m. 11) kurum yanıtlar.</li>
        <li><b>Amaç dışı kullanım yasaktır.</b> Gizli ya da kişileri gözetlemeye yönelik kullanım KVKK yanında Türk Ceza Kanunu'na (m. 132–136)
        göre suç oluşturabilir; sorumluluk bunu yapan kişi ve kurumdadır.</li>
        <li><b>Üreticinin konumu.</b> Ankamon kurumun kendi sunucusunda çalışır; ekran görüntüleri ve kayıtlar üreticiye gönderilmez, üreticinin
        kurulu sistemlere ve bu verilere erişimi yoktur. Yazılımın üreticisi ve katkıda bulunanlar bu verilerin <b>veri sorumlusu ya da veri
        işleyeni değildir</b>; izleme kararlarından, aydınlatma yapılmamasından, yetkisiz ya da hukuka aykırı kullanımdan ve bundan doğan zarar,
        idari ya da cezai yaptırımdan, yasanın izin verdiği ölçüde, sorumlu tutulamaz.</li>
        <li><b>Garanti yoktur.</b> Yazılım AGPL-3.0-or-later lisansıyla, herhangi bir garanti verilmeden “olduğu gibi” sunulur (lisans m. 15–16).</li>
        </ul>
        <p style="margin:4px 0">Ekran izlemeyi kullanmak, bu bildirimin okunduğu ve yükümlülüklerin kurumca üstlenildiği anlamına gelir. Bu metin hukuki danışmanlık değildir;
        kurumunuzun hukuk birimine ya da kişisel veri sorumlusuna danışın.</p>`;
    },

    /** Onaylayan kullanıcının kişisel beyanı (kullanıcı isteği 2026-12-11; Ayarlar'daki onay metninin ikinci bölümü). */
    declarationHtml() {
      const p = t => `<p style="margin:0 0 8px">${t}</p>`;
      const h = t => `<p style="margin:10px 0 4px"><b>${t}</b></p>`;
      const ul = items => `<ul style="margin:0 0 8px;padding-left:20px">${items.map(i => `<li style="margin-bottom:4px">${i}</li>`).join("")}</ul>`;
      return p("Ekranlar görünümünde cihazların ekranları <b>canlı</b> olarak görüntülenir ve yetkiniz varsa uzaktan yönetilebilir. " +
          "Ekranlarda üçüncü kişilere ait ad, yazışma, belge, fotoğraf, açık oturum gibi <b>kişisel veriler</b> ve özel hayata ilişkin " +
          "bilgiler bulunabilir. Onaylamadan önce aşağıdaki bilgilendirmeyi okuyun.") +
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
        p("«Okudum, onaylıyorum» kutusunu işaretleyerek kendi adınıza şunları beyan edersiniz:") +
        ul(["Bu cihazların ekranlarını görüntülemek için kurumumca <b>görevlendirildim ve yetkilendirildim</b>.",
          "Ekranları yalnız görev kapsamımda, gerektiği kadar ve ölçülü biçimde izleyeceğim; merak ya da kişisel amaçla izlemeyeceğim.",
          "Gördüğüm kişisel verileri görevim ve hukuki dayanağı olmadan kaydetmeyeceğim, fotoğraflamayacağım, kopyalamayacağım ve kimseyle paylaşmayacağım.",
          "Hesabımı ve parolamı başkasına kullandırmayacağım; açık oturumumu gözetimsiz bırakmayacağım.",
          "Yetkisiz, amaç dışı ya da hukuka aykırı kullanımdan doğacak <b>idari, hukuki ve cezai sorumluluğun</b> bana ait olabileceğini biliyorum."]) +
        p("Bu metin hukuki danışmanlık değildir. Emin olmadığınız durumda onaylamayın; kurum yöneticinize ya da veri sorumlusuna danışın.");
    },

    /** Onayın ait olduğu hesap: "Ad Soyad (kullanıcı adı)" — HTML kaçışlı. */
    accountName(user) {
      const name = user.full_name && user.full_name !== user.username ? `${user.full_name} (${user.username})` : user.username;
      return qx.bom.String.escape(String(name || ""));
    },

    /** Kullanıcı bildirimi onaylamış mı (/auth/me screen_consent_at). */
    isAccepted(user) {
      return !!(user && user.screen_consent_at);
    },

    /** Oturum sahibinin onay anını günceller; durum değiştiyse duyurur. */
    apply(user, at) {
      const before = this.isAccepted(user);
      user.screen_consent_at = at || null;
      if (before !== this.isAccepted(user)) {
        qx.event.message.Bus.dispatchByName(this.CHANGED, this.isAccepted(user));
      }
    },

    /**
     * Onayın verildiği bölümü açar; bölüm görünür alana kaydırılır ve neden açıldığı üstünde yazar (page.Settings openWith).
     * @param install {Boolean?} onaydan sonra otomatik kurulum seçeneğine de götürülsün (bkz. setupInstall)
     */
    openSettings(install) {
      qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE,
        { page: "settings", tab: this.SETTINGS_TAB, consent: true, install: install === true });
    },

    /**
     * Cihazda ekran programı yok ve otomatik kurulum kapalı — kullanıcı kutucuktaki bağlantıya tıkladı (kullanıcı isteği
     * 2026-12-24). Sıra: önce KVKK onayı (onaylayınca sayfa kurulum seçeneğine geçer), onay varsa doğrudan Ayarlar ▸ Cihaz erişimi ▸
     * «Ekran paylaşım programını cihazlara otomatik kur». Ayarı değiştirme yetkisi olmayana kimden isteyeceği söylenir.
     */
    setupInstall(user) {
      const allowed = user.is_admin || (user.features || []).includes("settings.screen_install");
      if (!this.isAccepted(user)) {
        this.openSettings(allowed);
        return;
      }
      if (!allowed) {
        ankamon.ui.Dialog.alert("Bu bilgisayarın ekranını göstermek için küçük bir yardımcı program gerekiyor ve programın cihazlara otomatik " +
          "kurulması kapalı. Bu ayarı değiştirme yetkiniz yok; yöneticinizden <b>Ayarlar ▸ Cihaz erişimi ▸ Ekran paylaşım programı</b> " +
          "bölümündeki «Ekran paylaşım programını cihazlara otomatik kur» seçeneğini açmasını isteyin.", "Yardımcı program kurulu değil");
        return;
      }
      qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, { page: "settings", tab: this.SETTINGS_TAB, install: true });
    },

    /** Ekran sayfasının (docker/rootfs/screen/index.html) «tm-screen-setup» iletisini dinler: hangi pencerede açık olursa olsun. */
    __listener: null,

    listen(user) {
      if (this.__listener) {
        window.removeEventListener("message", this.__listener); // oturum değişti: eski kullanıcının dinleyicisi kalmasın
      }
      this.__listener = e => {
        if (e.origin === window.location.origin && e.data && e.data.type === "tm-screen-setup") {
          this.setupInstall(user);
        }
      };
      window.addEventListener("message", this.__listener);
    },

    /** Otomatik kurulum açıldı: programı olmayan kutucuklar (öteki sekmelerdekiler dahil) hemen bağlanır, köprü kuruluma başlar. */
    installEnabled() {
      if (window.BroadcastChannel) {
        const channel = new BroadcastChannel("ankamon-screen-install");
        channel.postMessage("on");
        channel.close();
      }
    },

    /**
     * Cihaz ekranını gösteren işlevlerin kapısı (kullanıcı isteği 2026-12-23): kullanıcı onaylamadıysa onay bölümünü açar.
     * @return {Boolean} devam edilebilir mi
     */
    require(user) {
      if (this.isAccepted(user)) {
        return true;
      }
      this.openSettings();
      return false;
    },

    /**
     * Ekran kutucuklarını açan görünüm düğmeleri (Ekranlar ve eklenti görünümleri — ör. Mimari): tıklayan onaysız kullanıcı onay
     * bölümüne götürülür. Yalnız tıklamada (execute): kayıtlı görünüm sayfa açılırken kendiliğinden seçilince yönlendirilmez,
     * kutucukların yerinde bilgi kutusu durur (page.Devices __buildKvkkNotice) — yoksa sayfanın kendisine hiç ulaşılamazdı.
     * @param buttons {Map} ui.devices.ActionBar.addViewControls'un döndürdüğü id → düğme
     */
    guardViews(buttons, user) {
      buttons.forEach((button, id) => {
        if (id === "screens" || id.startsWith("ext:")) {
          button.addListener("execute", () => this.require(user));
        }
      });
    },

    /**
     * Ayarlar ▸ Cihaz erişimi ▸ Ekran izleme'deki onay: katlanır metin ve «Okudum, onaylıyorum» kutusu. Onaylanmamışken metin açık
     * gelir ve kutu ancak metin sonuna kadar kaydırılınca etkinleşir. Kutu değişince hemen kaydedilir (sayfanın Kaydet'i değil).
     * @param user {Map} oturum sahibi @return {{widget, checkbox, stop: Function}}
     */
    consent(user) {
      const wrap = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
      const fold = new qx.ui.container.Composite(new qx.ui.layout.VBox(4)).set({
        padding: [6, 10], allowGrowX: true,
        decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 6 })
      });
      const head = new qx.ui.basic.Label().set({ rich: true, wrap: true, cursor: "pointer" });
      const text = new qx.ui.basic.Label(`<p style="margin:4px 0"><b>Kurumun ve üreticinin sorumluluğu</b></p>${this.html()}
        <p style="margin:14px 0 4px"><b>Sizin sorumluluğunuz ve beyanınız</b></p>${this.declarationHtml()}`)
        .set({ rich: true, wrap: true, selectable: true, allowGrowX: true });
      const scroll = new qx.ui.container.Scroll(text).set({
        height: this.TEXT_HEIGHT, scrollbarX: "off", visibility: this.isAccepted(user) ? "excluded" : "visible"
      });
      const draw = () => {
        const open = scroll.isVisible();
        head.setValue(`<b>${open ? "▾" : "▸"} Kişisel verilerin korunması (KVKK), sorumluluk ve yetki beyanı</b>`);
        head.setToolTipText(open ? "Bildirimi kapat" : "Bildirimi aç");
      };
      head.addListener("tap", () => {
        scroll.setVisibility(scroll.isVisible() ? "excluded" : "visible");
        draw();
      });
      draw();
      fold.add(head);
      fold.add(scroll);
      wrap.add(fold);

      const checkbox = new qx.ui.form.CheckBox("Okudum, onaylıyorum").set({
        value: this.isAccepted(user), enabled: this.isAccepted(user), allowGrowX: false
      });
      const note = new qx.ui.basic.Label().set({ rich: true, wrap: true, textColor: "app-muted", marginLeft: 22 });
      const redraw = () => note.setValue(this.isAccepted(user)
        ? `<b>${this.accountName(user)}</b> hesabıyla onaylandı · ${new Date(user.screen_consent_at * 1000).toLocaleString("tr-TR")}`
        : checkbox.isEnabled() ? `Onay yalnız <b>${this.accountName(user)}</b> hesabı için geçerlidir; onaylamadan cihaz ekranları açılmaz.`
          : `Onaylayabilmek için bildirimi açıp sonuna kadar kaydırın. Onay yalnız <b>${this.accountName(user)}</b> hesabı için geçerlidir.`);
      wrap.add(checkbox);
      wrap.add(note);
      redraw();

      // Sona gelindi mi: kaydırma, pencere boyu ve yazı ölçümü ayrı ayrı olaylar ürettiğinden kısa aralıkla yoklanır.
      const timer = new qx.event.Timer(300);
      timer.addListener("interval", () => {
        const pane = scroll.getChildControl("pane");
        const view = pane.getBounds();
        const body = text.getBounds();
        if (scroll.isSeeable() && view && body && body.height > 0 && pane.getScrollY() + view.height >= body.height - 6) {
          timer.stop();
          checkbox.setEnabled(true); // sonuna kadar okundu
          redraw();
        }
      });
      if (!checkbox.isEnabled()) {
        timer.start();
      }

      let quiet = false;
      const revert = value => {
        quiet = true;
        checkbox.setValue(value);
        quiet = false;
      };
      checkbox.addListener("changeValue", async e => {
        if (quiet) {
          return;
        }
        const accepted = e.getData();
        if (!accepted && !await ankamon.ui.Dialog.confirm("Onayınız geri alınsın mı? Açık ekran görüntüleriniz birkaç saniye içinde kesilir ve yeniden " +
          "onaylayana kadar hiçbir cihazın ekranını göremezsiniz.", "Onayı geri al")) {
          revert(true);
          return;
        }
        checkbox.setEnabled(false);
        try {
          const res = await ankamon.io.Api.put("/auth/privacy-notice", { key: this.NOTICE_KEY, accepted });
          this.apply(user, res.accepted_at);
        } catch (err) {
          revert(!accepted);
          ankamon.ui.Dialog.error(err);
        }
        if (!checkbox.isDisposed()) {
          checkbox.setEnabled(true);
          redraw();
        }
      });
      // stop: sayfa bölümleri yeniden kurarken yoklamayı bitirir (TabView'un dispose'u alt öğeleri kapatmaz).
      return { widget: wrap, checkbox, stop: () => !timer.isDisposed() && (timer.stop(), timer.dispose()) };
    }
  }
});
