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
 * Ayarlar: her bölüm kendi yetkisiyle görünür (kullanıcı isteği 2026-12-22; TABS, backend Core\SettingsAccess — GET /settings da
 * yalnız yetkili bölümleri döner). Herkese açık "Görünüm" (tema); "Kuruluş" (kuruluş, tesis envanter kodu, çalışma saatleri —
 * ui.FacilityWorkHoursEditor → organization.work_hours; Açık kalan cihaz anomalisi); "Cihaz erişimi" (cihaz yönetici hesapları +
 * Ekran izleme: cihaz ekranı görebilen her kullanıcının KVKK onayını verdiği TEK yer, ui.devices.EkranIzlemeKvkk); "Cihaz güveni"
 * (ui.devices.SshTrustPanel); "Ağ" (sunucunun bilgisayar adı + kartları). "Ders saatleri" ETAP eklentisinde.
 *
 * Görür düzeyinde bölüm salt okunurdur; değiştirme "….manage" ister. Yalnız teması olan kullanıcıda sekme yoktur. "Kaydet"
 * değiştirilebilen formları (hangi sekme görünür olursa olsun, hepsi DOM'da kalır) tek seferde kaydeder; onay kutusu, Cihaz
 * güveni ve Ağ işlemleri anında uygulanır.
 */
qx.Class.define("ankamon.page.Settings", {
  extend: ankamon.page.Base,

  construct(user) {
    super(user, "Ayarlar");
    // Genişlik sınırı yok: sekme başlıkları kalan genişliği kullanır, kaydırma düğmeleri yalnız alan daralınca çıkar.
    // Form bölümlerinin okunaklı genişliği __section'da korunur.
    this.__body = new qx.ui.container.Composite(new qx.ui.layout.VBox(12));
    this.add(this.__body, { flex: 1 });
    // Profil penceresinde değişen kuruluş bilgisi burada da görünür (kullanıcı isteği 2026-12-20).
    qx.event.message.Bus.subscribe(ankamon.ui.OrganizationForm.CHANGED, this.__onOrganization, this);
  },

  destruct() {
    qx.event.message.Bus.unsubscribe(ankamon.ui.OrganizationForm.CHANGED, this.__onOrganization, this);
    this.__disposeTrust();
  },

  statics: {
    /**
     * Sekmeler: [ad (= anahtar), açan yetkilerden biri]. Sol menü de (ui.Shell PAGES) buradan kurulur. Görünüm herkese açıktır;
     * tek başına kaldığında sekme çizilmez, bu yüzden ötekilerden biri varken listelenir.
     */
    TABS: [
      ["Görünüm", ["settings.organization", "settings.accounts", "settings.wol", "screen", "logs", "logs.manage", "settings.trust", "settings.network"]],
      ["Kuruluş", ["settings.organization"]],
      // screen, logs, logs.manage: ekran izleme onayı (ui.devices.EkranIzlemeKvkk.VIEW_FEATURES — kullanıcı isteği 2026-12-23).
      ["Cihaz erişimi", ["settings.accounts", "settings.wol", "screen", "logs", "logs.manage"]],
      ["Cihaz güveni", ["settings.trust"]],
      ["Ağ", ["settings.network"]]
    ]
  },

  members: {
    __body: null,
    __consent: null,
    /** Kullanıcı onay isteyen bir ekran işlevinden buraya yönlendirildi: bölümler kurulunca onay bölümü gösterilir (openWith). */
    __consentAsked: false,
    /** Ekran kutucuğundan otomatik kurulum seçeneğine yönlendirildi (EkranIzlemeKvkk.setupInstall): onaydan sonra o bölüm gösterilir. */
    __installAsked: false,
    __installBox: null,
    __trust: null,
    __org: null,
    __workHours: null,

    __onOrganization(msg) {
      if (this.__org && !this.__org.isDisposed()) {
        this.__org.sync(msg.getData());
        this.__workHours.sync(msg.getData().work_hours);
      }
    },

    /** Yenileme alanları baştan kurar: eski hâli gösterilirse kullanıcı birazdan silinecek kutuya yazmaya başlayabilir. */
    isReopenInstant() {
      return false;
    },

    __refreshSeq: 0,

    async _refresh() {
      // SSH güveni paneli kendi zamanlayıcısıyla tabloyu okur: sekmeler yeniden kurulmadan önce açıkça kapatılır (TabView'un
      // dispose'u alt öğeleri kapatmaz). Eski içerik, yenisinin verisi gelene dek durur: önce silinirse sayfa boş kalıyordu
      // (kullanıcı isteği 2026-12-23).
      const clear = () => {
        this.__disposeTrust();
        this.__body.removeAll().forEach(widget => widget.dispose());
      };
      const allowed = new Set(ankamon.page.Settings.TABS.filter(tab => tab[1].some(f => this._can(f))).map(tab => tab[0]));
      if (!allowed.size) {
        clear();
        this.__addThemeSection(this.__body);
        return;
      }

      const seq = ++this.__refreshSeq;
      const settings = await ankamon.io.Api.get("/settings");
      if (this.isDisposed() || seq !== this.__refreshSeq) {
        return;
      }
      // Açık sekme korunur: yönlendirmeyle açılan sekme tercihe yazılmadığından Kaydet'ten ya da ikinci yönlendirmeden sonra sayfa
      // «Görünüm»e dönüyordu (2026-12-24, ekran kutucuğundan kurulum seçeneğine giderken).
      const open = this.currentTab();
      clear();
      if (open) {
        this.selectTab(open);
      }
      if ("screen_consent_at" in settings) {
        ankamon.ui.devices.EkranIzlemeKvkk.apply(this._user, settings.screen_consent_at); // başka sekmede değişmiş olabilir
      }
      const tabs = new qx.ui.tabview.TabView();
      // Kaydet'e katılan bölümler: isteğin alanlarını döndüren işlevler (yalnız değiştirme yetkisi olanlar eklenir).
      const collect = [];
      const saveTabs = new Set();

      const view = this.__page("Görünüm");
      const themes = new qx.ui.container.Composite(new qx.ui.layout.VBox(12)).set({ paddingRight: 8 });
      this.__addThemeSection(themes);
      view.add(new qx.ui.container.Scroll(themes), { flex: 1 });
      tabs.add(view);

      let orgPage = null;
      let workHours = null;
      let accessScroll = null;
      let consentBox = null;
      this.__installBox = null;
      if (allowed.has("Kuruluş")) {
        orgPage = this.__page("Kuruluş");
        // Kuruluş sekmesinin içeriği kaydırılır; kutuların hepsi aynı genişliktedir (__section varsayılanı).
        const orgBody = new qx.ui.container.Composite(new qx.ui.layout.VBox(12)).set({ paddingRight: 8 });
        orgPage.add(new qx.ui.container.Scroll(orgBody), { flex: 1 });
        const org = this.__org = new ankamon.ui.OrganizationForm(settings.organization);
        this.__section(orgBody, "Kuruluş", ankamon.ui.OrganizationForm.HINT, org);
        // Tesis Envanteri kodunun kurum parçaları (kullanıcı isteği 2026-11-13): ASIL KAYNAK burası — cihazların Fiziksel konum
        // önerisi ve Demirbaş eklentisinin demirbaş numarası öneki (eklenti ayarı yalnız burası boşken kendi değerini kullanır).
        const facility = new ankamon.ui.Form();
        const o = settings.organization || {};
        facility.text("il_kodu", "İl kodu", o.il_kodu || "", "ör. 55 (en çok 2 basamak)");
        facility.text("ilce_kodu", "İlçe kodu", o.ilce_kodu || "", "ör. 11 (en çok 2 basamak)");
        facility.text("tesis_kodu", "Tesis kodu", o.tesis_kodu || "", "ör. 165 (en çok 4 basamak)");
        facility.softPlaceholders();
        // Bina listesi arayüzden kaldırıldı (kullanıcı isteği 2026-12-20): istekte buildings gönderilmez, kayıtlı değer korunur.
        this.__section(orgBody, "Tesis envanter kodu", ankamon.ui.network.PhysicalLocation.HINT_HTML, facility);
        // Çalışma saatleri (organization.work_hours) — Açık kalan cihaz anomalisi (worker anomaly/after_hours) bu saatlerin
        // dışında çevrim içi görülen varlıkları bulur; tanımsızken o denetim çalışmaz.
        workHours = this.__workHours = new ankamon.ui.FacilityWorkHoursEditor(o.work_hours || null);
        this.__section(orgBody, "Kurum çalışma saatleri", ankamon.ui.FacilityWorkHoursEditor.HINT, workHours);
        orgBody.setEnabled(this._can("settings.organization.manage"));
        if (this._can("settings.organization.manage")) {
          saveTabs.add(orgPage);
          collect.push(() => ({
            organization: Object.assign(org.changes(), facility.values(), workHours.isChanged() ? { work_hours: workHours.getValue() } : {})
          }));
        }
        tabs.add(orgPage);
      }

      if (allowed.has("Cihaz erişimi")) {
        // Bildirimle birlikte sayfa uzun: sekmenin içeriği kaydırılır.
        const accessPage = this.__page("Cihaz erişimi");
        const access = new qx.ui.container.Composite(new qx.ui.layout.VBox(12)).set({ paddingRight: 8 });
        accessScroll = new qx.ui.container.Scroll(access);
        accessPage.add(accessScroll, { flex: 1 });
        if (this._can("settings.accounts")) {
          // Cihaz yönetici hesapları (kullanıcı isteği 2026-12-21; servis türü ve Samba 2026-12-24 kaldırıldı): Linux ve Windows hesapları tek listede; işletim sistemi
          // ve servis seçilerek birden çok hesap (settings.admin_accounts — backend Core\DeviceAdminAccounts eski ssh_access,
          // windows_admin_access ve samba_access ayarlarını listenin birincil hesaplarından yazar). Bu sekmede «SSH» ve «root»
          // geçmez (kullanıcıya «cihaz yönetici hesabı», kullanıcı isteği 2026-12-09).
          const accounts = new ankamon.ui.devices.DeviceAdminAccountsEditor(settings.admin_accounts || [],
            !this._can("settings.accounts.manage"));
          this.__section(access, "Cihaz yönetici hesapları", ankamon.ui.devices.DeviceAdminAccountsEditor.HINT, accounts, 900);
          if (this._can("settings.accounts.manage")) {
            saveTabs.add(accessPage);
            collect.push(() => ({ admin_accounts: accounts.values() }));
          }
        }
        if (this._can("settings.accounts")) {
          access.add(new qx.ui.basic.Label(
            `Cihazlar loglarını bu sunucunun <b>${settings.syslog_port}</b> numaralı portuna (TCP ya da UDP) gönderir. ` +
            `Sensör verisi cihazlardan <b>${settings.scrape_interval}</b> aralıkla okunur.`
          ).set({ rich: true, wrap: true, textColor: "app-muted" }));
        }
        if (this._can("settings.wol")) {
          // Ağdan uyandırmayı BIOS'ta ve işletim sisteminde açık tutan varsayılan görevin anahtarı (kullanıcı isteği 2026-12-30).
          const W = ankamon.ui.devices.WolUpkeepSetting;
          const wol = new W(settings.wol_upkeep);
          this.__section(access, W.TITLE, W.hint(settings.wol_upkeep), wol, 900);
          saveTabs.add(accessPage);
          collect.push(() => wol.changes());
        }
        // KVKK (ekran izleme) onay bölümü sayfanın sonunda (kullanıcı isteği 2026-12-24); bkz. __addScreenSection.
        if (ankamon.ui.devices.EkranIzlemeKvkk.VIEW_FEATURES.some(f => this._can(f))) {
          consentBox = this.__addScreenSection(access, settings, accessPage, saveTabs, collect);
        }
        tabs.add(accessPage);
      }

      if (allowed.has("Cihaz güveni")) {
        const trustPage = this.__page(ankamon.ui.devices.SshTrustPanel.TAB);
        this.__trust = new ankamon.ui.devices.SshTrustPanel(this, settings.auto_enroll_approved !== false,
          { manage: this._can("settings.trust.manage"), admin: this._user.is_admin });
        trustPage.add(new qx.ui.container.Scroll(this.__trust), { flex: 1 });   // bölümler kısa pencereye sığmazsa sekme kayar
        tabs.add(trustPage);
      }

      if (allowed.has("Ağ")) {
        // Ağ (eski adı "Ağ arabirimleri" — kullanıcı isteği 2026-11-26): önce sunucunun bilgisayar adı (mDNS <ad>.local), sonra
        // kartlar. Kartlar (kullanıcı isteği 2026-11-10): cihaz ağı / idari ağ ayrımı YOK — sunucunun bütün kartları listelenir
        // ve Ankamon bütün hizmetlerini hepsi üzerinden yürütür (bkz. worker/ankamon/netroles.py, SettingsApi::interfaces).
        const netPage = this.__page("Ağ");
        const netBody = new qx.ui.container.Composite(new qx.ui.layout.VBox(12)).set({ enabled: this._can("settings.network.manage") });
        netPage.add(netBody);
        this.__addHostnameSection(netBody, settings);
        // Açıklama metni (kullanıcı isteği 2026-12-24). «Sunucu» = Ankamon'un kurulu olduğu bilgisayar: kart host'ta `ip link` ile
        // kapatılır, pasif kartlar /data/netif/disabled'da saklanır ve Ankamon her açılışta yeniden uygular (netif-ops.sh).
        this.__section(netBody, "Ağ arabirimleri",
          "Ankamon'un kurulu olduğu bilgisayarda (sunucu) bulunan ağ kartları \"Etkin\" kutusuyla devre dışı bırakılır ya da " +
          "yeniden devreye alınır; bu ayar bilgisayar ya da Ankamon yeniden başlasa da korunur (Ankamon her açılışta yeniden " +
          "uygular). Ağ varlıklarını algılamak için etkin olan arabirimlerin <b>hepsi</b> kullanılır; algılamayı durdurmak için " +
          "Ağ ▸ Varlıklar ▸ <i>Ağlar</i> düğmesini kullanabilirsiniz. Ağ kartları birbirinden yalıtılmıştır: kartlar arasında IP " +
          "yönlendirmesi yapılmaz, ağlar birbirine açılmaz.", this.__ifaceTable(settings.interfaces), 900);
        tabs.add(netPage);
      }

      // Sekme anahtarı = etiket: "Ağ arabirimleri" → "Ağ" oldu (kullanıcı isteği 2026-11-26); kayıtlı eski anahtar yeni sekmeye eşlenir.
      const prefs = this._user.ui_prefs || {};
      if (prefs["tab.settings"] === "Ağ arabirimleri") {
        prefs["tab.settings"] = "Ağ";
      } else if (prefs["tab.settings"] === "Ders saatleri") {
        prefs["tab.settings"] = "Görünüm"; // sekme ETAP eklentisine taşındı (2026-12-10)
      } else if (prefs["tab.settings"] === "SSH güveni") {
        prefs["tab.settings"] = ankamon.ui.devices.SshTrustPanel.TAB; // «SSH güveni» → «Cihaz güveni» (2026-12-10)
      }
      this._rememberTab(tabs, "settings"); // sekmeler her yüklemede yeniden kurulur; son seçili geri gelir

      this.__body.add(tabs, { flex: 1 });
      // Üstteki hesap listesi uzun olabilir: yönlendirilen kullanıcı bölümü aramasın. Önce KVKK onayı, sonra kurulum seçeneği.
      const reveal = box => qx.event.Timer.once(() => box && !box.isDisposed() && box.getBounds() && accessScroll.scrollChildIntoViewY(box, "top"), this, 50);
      const installBox = this.__installAsked ? this.__installBox : null;
      if (consentBox && !ankamon.ui.devices.EkranIzlemeKvkk.isAccepted(this._user) && (this.__consentAsked || this.__installAsked)) {
        reveal(consentBox);
        if (installBox) {
          this.__consent.checkbox.addListener("changeValue", e => e.getData() && reveal(installBox));
        }
      } else if (installBox || (consentBox && this.__consentAsked)) {
        reveal(installBox || consentBox);
      }
      this.__consentAsked = false;
      this.__installAsked = false;

      if (!collect.length) {
        return;
      }
      const save = new qx.ui.form.Button("Kaydet").set({ allowGrowX: false, marginTop: 12 });
      save.addListener("execute", async () => {
        const hoursError = workHours && this._can("settings.organization.manage") ? workHours.validate() : null;
        if (hoursError) {
          tabs.setSelection([orgPage]);
          ankamon.ui.Dialog.alert(qx.bom.String.escape(hoursError));
          return;
        }
        try {
          const body = Object.assign({}, ...collect.map(part => part()));
          const saved = await ankamon.io.Api.put("/settings", body);
          if (body.screen_vnc_autoinstall) {
            ankamon.ui.devices.EkranIzlemeKvkk.installEnabled(); // programı olmayan ekran kutucukları beklemeden kuruluma başlar
          }
          if (saved.organization) {
            qx.event.message.Bus.dispatchByName(ankamon.ui.OrganizationForm.CHANGED, saved.organization);
          }
          ankamon.ui.Toast.saved("Ayarlar kaydedildi.");
          this.refresh();
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        }
      });
      this.__body.add(save);
      // Kaydet yalnız kaydedilecek formu olan sekmede görünür (ötekilerde işlem anında uygulanır ya da bölüm salt okunurdur).
      const syncSave = () => save.setVisibility(saveTabs.has(tabs.getSelection()[0]) ? "visible" : "excluded");
      tabs.addListener("changeSelection", syncSave);
      syncSave();
    },

    /** {page: "settings", tab, consent?, install?} ile açılış (ui.Shell __openPage). Sayfa o sırada yenilenmektedir: istek _refresh'te uygulanır. */
    openWith(data) {
      this.__consentAsked = !!data.consent;
      this.__installAsked = !!data.install;
      if (data.tab) {
        this.selectTab(data.tab);
      }
    },

    /**
     * Ayarlar ▸ Cihaz erişimi ▸ Ekran izleme: cihaz ekranı görebilen her kullanıcı (EkranIzlemeKvkk.VIEW_FEATURES) KVKK bildirimini
     * burada kendi adına onaylar (hemen kaydedilir). «settings.screen_install» yetkilisi ayrıca ekran paylaşım programının otomatik kurulumunu açıp kapatır
     * (worker/ankamon/screen/__main__.py; Linux ve Windows için tek ayar). Kurulum ancak kendi onayı varken açılabilir
     * (kullanıcı isteği 2026-12-22). Görünen metinde program adı (x11vnc, UltraVNC) yok (kullanıcı isteği 2026-12-09).
     */
    __addScreenSection(target, settings, tabPage, saveTabs, collect) {
      const consent = this.__consent = ankamon.ui.devices.EkranIzlemeKvkk.consent(this._user);
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(10));
      if (this.__consentAsked && !consent.checkbox.getValue()) {
        const asked = new qx.ui.basic.Label("<b>Açmak istediğiniz ekran işlevi onayınızı bekliyor.</b> Bildirimi okuyup onayladıktan sonra " +
          "işlevi yeniden açabilirsiniz.").set({ rich: true, wrap: true });
        consent.checkbox.addListener("changeValue", e => asked.setVisibility(e.getData() ? "excluded" : "visible"));
        box.add(asked);
      }
      box.add(consent.widget);
      if (this._can("settings.screen_install")) {
        const install = new qx.ui.form.CheckBox("Ekran paylaşım programını cihazlara otomatik kur").set({
          toolTipText: "Açmak için aşağıdaki bildirimi kendi hesabınızla onaylamış olmanız gerekir.",
          value: settings.screen_vnc_autoinstall !== false
        });
        const sync = () => install.setEnabled(consent.checkbox.getValue() === true || install.getValue() === true);
        consent.checkbox.addListener("changeValue", sync);
        install.addListener("changeValue", sync);
        sync();
        saveTabs.add(tabPage);
        const initial = install.getValue();
        collect.push(() => install.getValue() === initial ? {} : { screen_vnc_autoinstall: install.getValue() });
        const installForm = new qx.ui.container.Composite(new qx.ui.layout.VBox(10));
        if (this.__installAsked && !initial) {
          const asked = new qx.ui.basic.Label("<b>Ekranını açmak istediğiniz bilgisayarda yardımcı program kurulu değil.</b> Aşağıdaki " +
            "seçeneği işaretleyip <b>Kaydet</b>'e basın; program kendiliğinden kurulur ve ekran açılır.").set({ rich: true, wrap: true });
          install.addListener("changeValue", e => asked.setVisibility(e.getData() ? "excluded" : "visible"));
          installForm.add(asked);
        }
        installForm.add(install);
        // Başlık ve açıklama kullanıcının metnidir (kullanıcı isteği 2026-12-26).
        this.__installBox = this.__section(target, "Ekran paylaşımı",
          "Kurumun ortak ayarıdır: bütün cihazlar ve kullanıcılar için geçerlidir. Cihazlar sayfasındaki ekran önizlemesi ve " +
          "fare/klavye ile müdahale için cihazın ekran erişimini açar. Bu erişim yalnızca cihazın kendi içinden bağlantı kabul eder " +
          "ve kullanıcının açık oturumu kapanmaz. Hazır komutlardaki \"Ekran istemcisini kur\" komutu kendiliğinden uygulanır.",
          installForm, 900);
      }
      // Bölüm oturum sahibine özeldir (kullanıcı isteği 2026-12-23): kimin onayı olduğu yazar; bütün kullanıcıları ilgilendiren kurulum
      // ayarı yukarıda ayrı bölümdedir. KVKK onay bölümü sayfanın en sonundadır (kullanıcı isteği 2026-12-24).
      const account = ankamon.ui.devices.EkranIzlemeKvkk.accountName(this._user);
      const section = this.__section(target, "Ekran izleme — kişisel onayınız",
        `Bu bölüm yalnız <b>${account}</b> hesabına aittir. Her kullanıcı kendi onayını verir, yöneticininki dahil hiç kimsenin ` +
        "onayı başkasının yerine geçmez.<br><br>" +
        "Cihazların ekranlarını ve alınmış ekran görüntülerini görmeden, cihazları ekrandan yönetmeden önce aşağıdaki bildirimi okuyup " +
        "onaylamanız gerekir. Onay hemen kaydedilir ve istediğinizde geri alınabilir.", box, 900);
      return section;
    },

    __disposeTrust() {
      if (this.__consent) {
        this.__consent.stop();
        this.__consent = null;
      }
      if (this.__trust && !this.__trust.isDisposed()) {
        this.__trust.dispose();
      }
      this.__trust = null;
    },

    /** Tema seçimi: her temanın ön izlemesiyle (ui.ThemePicker — kullanıcı isteği 2026-12-20). */
    __addThemeSection(target) {
      const registry = ankamon.theme.Registry;
      ankamon.ui.ThemePicker.prefs = this._user.ui_prefs; // ön izlemedeki duvar kâğıdı seçili olan
      const picker = new ankamon.ui.ThemePicker(registry.THEMES[this._user.theme] ? this._user.theme : registry.DEFAULT);
      picker.addListener("pick", async e => {
        if (ankamon.ui.desktop.Mode.isDesktop() && !await ankamon.ui.desktop.Mode.confirmLeave("Tema değiştirilsin mi? Sayfa yeniden yüklenecek.", "Değiştir")) {
          return;
        }
        picker.setBusy(true);
        try {
          await ankamon.io.Api.put("/auth/theme", { theme: e.getData() });
        } catch (err) {
          picker.setBusy(false);
          ankamon.ui.Dialog.error(err);
          return;
        }
        // Sayfa yeniden yüklenir (anında, DOM'da canlı uygulamak yerine): qx.ui.table.Table satırları
        // tema değişince kendiliğinden yeniden boyar ama sütun BAŞLIĞI (qx.ui.table.pane.Header
        // widget'ları) canlı tema değişiminde boyanmıyor — eski temanın renginde TAKILI kalıyor
        // (çerçevenin kendi bir eksiği/hatası; ölçüldü: iki ayrı cihaz/loglar gibi tüm grid'lerde aynı).
        // Açılışta (Application.js tema sayfa oluşturulmadan ÖNCE uygulanıyor) sorun yok — bu yüzden
        // en güvenilir düzeltme, canlı DOM güncellemesi yerine sayfayı yeniden yüklemek. Yüklenince
        // Genel bakış'a değil yine Ayarlar'a dönülür (kullanıcı isteği; bkz. Shell.REOPEN_KEY).
        try {
          sessionStorage.setItem(ankamon.ui.Shell.REOPEN_KEY, "settings");
        } catch (storageErr) {
          // sessionStorage yoksa yalnız ilk sayfa açılır — tema yine uygulanır.
        }
        ankamon.ui.desktop.Mode.reload();
      });
      // Mod (kullanıcı isteği 2026-12-29) temadan ayrı seçilir ve bütün temalarda geçerlidir; ön izlemeler seçili moda göre çizilir.
      const look = new qx.ui.container.Composite(new qx.ui.layout.VBox(16));
      look.add(new ankamon.ui.desktop.Options(this._user));
      look.add(picker);
      this.__section(target, "Görünüm", "Önce düzeni, sonra temayı seçin; seçilen düzen bütün temalarda geçerlidir. Tema ön izlemesinin üzerinde " +
        "durunca büyür. Seçim hemen uygulanır (sayfa yeniden yüklenir) ve hesabınızda saklanır.", look, 1190);
    },

    /**
     * Ayarlar ▸ Ağ ▸ Bilgisayar adı (kullanıcı isteği 2026-11-26): sunucunun hostname'i (SettingsApi server_hostname) ve
     * mDNS hatırlatması (istemciler https://<ad>.local ile ulaşır — Avahi). "Adı değiştir" ayrı kaydedilir (sayfanın Kaydet'i
     * değil): ad değişince etkilenen istemci özellikleri onay penceresinde somut adlarla sayılır (__confirmHostname), onaylanırsa
     * POST /settings/hostname → root netif-ops → host yardımcısı ankamon-hostctl (install.sh). Yardımcı kurulu değilse alan
     * salt okunur ve güncelleme hatırlatılır (sunucuda `sudo ./install.sh --update` yardımcıyı kurar).
     * Görünen metinler sade (kullanıcı isteği 2026-11-27: son kullanıcıya teknik ayrıntı — Avahi/mDNS, hostctl, TLS SAN,
     * rsyslog dosya yolu — gösterilmez; ayrıntılar bu yorumlarda). Ad kuralı RFC 1123 etiketi: [a-z0-9-], ≤63, tireyle
     * başlayıp bitmez (backend SettingsApi aynı kuralı denetler).
     */
    __addHostnameSection(target, settings) {
      const info = settings.server_hostname || { hostname: "", changeable: false };
      const editable = !!info.changeable && this._can("settings.network.manage");
      const httpsPort = settings.https_port;
      const urlOf = name => httpsPort === 0 ? `http://${name}.local` : `https://${name}.local${httpsPort && httpsPort !== 443 ? ":" + httpsPort : ""}`;
      const esc = qx.bom.String.escape;
      const valid = name => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name);

      const form = new qx.ui.container.Composite(new qx.ui.layout.VBox(8));
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      row.add(new qx.ui.basic.Label("Bilgisayar adı"));
      const field = new qx.ui.form.TextField(info.hostname).set({ width: 260, maxLength: 63, enabled: editable,
        placeholder: "ör. ankamon-sunucu" });
      row.add(field);
      const apply = new qx.ui.form.Button("Adı değiştir").set({ enabled: false, allowGrowY: false });
      row.add(apply);
      form.add(row);
      const example = new qx.ui.basic.Label().set({ rich: true, wrap: true, selectable: true });
      form.add(example);
      let current = info.hostname;
      const update = () => {
        const name = (field.getValue() || "").trim().toLowerCase();
        const ok = valid(name);
        apply.setEnabled(editable && ok && name !== current);
        if (!ok && name) {
          example.setValue("<span style='color:#c5221f'>Bu ad kullanılamaz. Yalnız küçük harf, rakam ve kısa çizgi (-) " +
            "kullanın; Türkçe harf (ç, ğ, ı, ö, ş, ü) ve boşluk olmaz. Ad kısa çizgiyle başlayamaz ve bitemez.</span>");
          return;
        }
        const shown = ok ? name : current;
        // <ad>.local: Avahi/mDNS ile yerel ağda duyurulan ad (teknik ayrıntı metinde gösterilmez).
        example.setValue(`Panelin adresi: <b>${esc(urlOf(shown))}</b>` +
          (ok && name !== current ? ` (şu an: ${esc(urlOf(current))})` : ""));
      };
      field.addListener("input", update);
      update();
      this.__addNameReach(form, settings);
      apply.addListener("execute", async () => {
        const name = (field.getValue() || "").trim().toLowerCase();
        if (!valid(name) || name === current || !(await this.__confirmHostname(current, name, urlOf, settings))) {
          return;
        }
        apply.setEnabled(false);
        field.setEnabled(false);
        try {
          const res = await ankamon.io.Api.post("/settings/hostname", { hostname: name });
          current = (res.server_hostname || {}).hostname || name;
          field.setValue(current);
          // Sunucu tarafında TLS sertifikası yeni adla (SAN) yeniden üretilir, nginx yeniden yüklenir.
          ankamon.ui.Dialog.alert(`Bilgisayarın adı artık <b>${esc(current)}</b>. Panele bundan sonra ` +
            `<b>${esc(urlOf(current))}</b> adresinden girin.`);
        } catch (err) {
          ankamon.ui.Dialog.error(err);
        }
        field.setEnabled(editable);
        update();
      });
      // Kurulu değilse (changeable=false): host yardımcısı ankamon-hostctl yok — `sudo ./install.sh --update` kurar.
      const hint = "Ankamon'un çalıştığı bu bilgisayarın ağdaki adı. Yönetilen cihazlar ve diğer bilgisayarlar panele bu adla ulaşır. " +
        "Adı değiştirmeden önce nelerin etkileneceği gösterilir; değişiklik birkaç saniye sürebilir." +
        (info.changeable ? "" : "<br><br><b style='color:#e37400'>Ad şu an buradan değiştirilemiyor.</b> Bu özellik, Ankamon " +
          "sunucuda güncellendiğinde açılır.");
      this.__section(target, "Bilgisayar adı", hint, form, 900);
    },

    /**
     * Ağda adla bulunma (kullanıcı isteği 2026-12-04). Bazı ağlar gerçek mDNS'i (UDP 5353→5353) süzer; o ağdaki Linux cihazlar
     * sunucuyu ne <ad> ne <ad>.local ile bulur (Avahi/nss-mdns hep 5353'ten sorar, LLMNR istemcisi yok). Durum: SettingsApi
     * server_name_network (worker tasks/server_name_network: kart başına tasiyor | kismen | suzuyor | belirsiz). Çare: adın
     * yönetilen Linux cihazların hosts dosyasına yazılması, server_name_hosts.mode auto | always | off (arayüzde tek işaret:
     * auto/off, «?» → ui.system.ServerNameReachHelp; worker
     * tasks/server_name_hosts → actions/server-name-hosts; ad, adres ya da kip değişince kayıtlar kendiliğinden güncellenir).
     * "Şimdi denetle": POST /settings/name-check, sonra GET /settings/name-status checked_at ≥ requested_at olana dek yoklanır.
     * Görünen metin sade (2026-11-27 kuralı): mDNS/Avahi/hosts yerine "ad duyurusu", "ad kaydı". Ekranda kısa sonuç, uzun açıklaması
     * satırın ipucunda (kullanıcı isteği 2026-12-30).
     */
    __addNameReach(form, settings) {
      const esc = qx.bom.String.escape;
      const F = ankamon.util.Format;
      const name = (settings.server_hostname || {}).hostname || "";
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(6)).set({ marginTop: 8 });
      box.add(new qx.ui.basic.Label("<b>Ağda adla bulunma</b>").set({ rich: true, alignX: "left",
        toolTipText: "Cihazlar Ankamon'a ulaşmak ve loglarını göndermek için onu ağda adıyla arar. Bazı ağlarda araya giren ağ cihazları " +
          "bu aramayı engeller. Burada her ağ için adın bulunup bulunmadığı görünür." }));
      const status = new qx.ui.container.Composite(new qx.ui.layout.VBox(3));   // ağ başına bir satır, her birinin kendi ipucu
      box.add(status);
      const checkRow = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      const checked = new qx.ui.basic.Label().set({ rich: true, textColor: "app-muted" });
      const check = new qx.ui.form.Button("Şimdi denetle").set({ allowGrowY: false });
      check.setToolTipText("Adın ağda bulunup bulunmadığını şimdi yeniden dener. Birkaç saniye sürer; kendiliğinden de 6 saatte bir yapılır.");
      checkRow.add(checked);
      checkRow.add(check);
      box.add(checkRow);

      // Tek işaret (kullanıcı isteği 2026-12-09; önceden Otomatik/Her zaman/Kapalı seçim listesi): işaretli = auto (varsayılan),
      // işaretsiz = off. «always» kipi yalnız API'de kaldı (PUT /settings server_name_hosts.mode); kayıtlıysa işaretli görünür.
      const modeRow = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
      const auto = new qx.ui.form.CheckBox("Linux cihazlara adı otomatik tanıt (önerilen)").set({
        toolTipText: "Ankamon'u adıyla bulamayan Linux cihazlara Ankamon nerede olduğunu kendisi öğretir; böylece o cihazlar " +
          "loglarını gönderebilir. Ayrıntı için yandaki ? düğmesine tıklayın."
      });
      modeRow.add(auto);
      const help = new qx.ui.form.Button("?").set({
        width: 26, minWidth: 26, padding: [1, 0], font: "bold", allowGrowY: false,
        toolTipText: "Bu seçenek ne işe yarar?"
      });
      help.addListener("execute", () => ankamon.ui.system.ServerNameReachHelp.open(name));
      modeRow.add(help);
      box.add(modeRow);
      const summary = new qx.ui.basic.Label().set({ rich: true, wrap: true, selectable: true });
      box.add(summary);
      const conflict = new qx.ui.basic.Label().set({ rich: true, wrap: true, selectable: true, marginTop: 12, visibility: "excluded",
        toolTipText: "Bu cihazlarda birisi Ankamon'un adını elle başka bir adrese yönlendirmiş. O satır durdukça cihaz Ankamon'u bulamaz " +
          "ve logları gelmez. Ankamon elle yazılmış satıra dokunmaz: satırı cihazda düzeltin ya da silin." });
      box.add(conflict);
      form.add(box);

      const S = ankamon.theme.SemanticColor;
      const mark = (role, sign) => `<span style="color:${S.status(role)}">${sign}</span>`;
      const windows = `Windows bilgisayarlar Ankamon'u kısa adıyla${name ? ` (${name})` : ""} yine bulur; Linux cihazlar için aşağıdaki seçeneği açık bırakın.`;
      /** Ağın kısa sonucu ve ipucundaki açıklaması. @return {String[]} [html, ipucu] */
      const ifaceLine = i => {
        const where = `<b>${esc(i.iface)}</b>${i.addr ? ` (${esc(i.addr)})` : ""}`;
        switch (i.status) {
          case "tasiyor":
            return [`${mark("ok", "✓")} ${where}: Ankamon adıyla bulunuyor`,
              `Bu ağdaki bilgisayarlar Ankamon'u ${name ? `«${name}» ` : ""}adıyla bulabiliyor. Yapmanız gereken bir şey yok.`];
          case "kismen":
            return [`${mark("warn", "⚠")} ${where}: bazı cihazlar adıyla bulamıyor`,
              `Araya giren ağ cihazları ad duyurularının bir kısmını engelliyor: yanıt veren ${i.legacy} bilgisayardan ${i.filtered_count} tanesi ` +
              `Ankamon'un adını ağdan öğrenemiyor. ${windows}`];
          case "suzuyor":
            return [`${mark("warn", "⚠")} ${where}: Linux cihazlar adıyla bulamıyor`, `Araya giren ağ cihazları ad duyurularını engelliyor. ${windows}`];
          default:
            return [`<span style="opacity:.7">–</span> ${where}: belirlenemedi`,
              "Denetim sırasında bu ağda yanıt veren bilgisayar yoktu. Bilgisayarlar açıkken «Şimdi denetle»ye basın."];
        }
      };
      let modeLock = false;
      const setAuto = on => {
        modeLock = true;
        auto.setValue(on);
        modeLock = false;
      };
      let writtenNow = 0;   // işaret kaldırma onayında «şu an N cihaz»
      const render = data => {
        const net = data.server_name_network || {};
        const ifaces = net.ifaces || [];
        const lines = ifaces.length ? ifaces.map(ifaceLine) : [[net.error ? "Denetlenemedi." : "Henüz denetlenmedi.", null]];
        status.removeAll().forEach(w => w.destroy());
        lines.forEach(([html, tip]) => status.add(new qx.ui.basic.Label(html).set({ rich: true, wrap: true, selectable: true, alignX: "left", toolTipText: tip })));
        checked.setValue(net.checked_at ? `Son denetim: ${esc(F.ago(net.checked_at))}` : "");

        const h = data.server_name_hosts || {};
        setAuto((h.mode || "auto") !== "off");
        const c = h.counts || {};
        const issues = h.issues || [];
        const named = list => list.slice(0, 5).map(i => esc(i.name)).join(", ") + (list.length > 5 ? "…" : "");
        const parts = [];
        const written = (c.yazildi || 0) + (c.guncel || 0);
        writtenNow = written;
        if (written) {
          parts.push(`Adı tanıtılan: <b>${written}</b> cihaz`);
        }
        if (c.mdns) {
          parts.push(`Adı ağdan bulan: <b>${c.mdns}</b> cihaz`);
        }
        const failed = c.failed ? issues.filter(i => i.status === "failed").map(i => i.name) : [];
        if (c.failed) {
          parts.push(`Ulaşılamayan: <b>${c.failed}</b> cihaz`);
        }
        const off = h.mode === "off";
        summary.setValue(off ? "Kapalı" : (parts.length ? parts.join(" · ") : "Henüz adı tanıtılan cihaz yok"));
        summary.setToolTipText(off ? "Ankamon cihazlara adını yazmaz, önceden yazdıklarını kaldırır."
          : (parts.length ? "Adı tanıtılan: Ankamon'un adını kendisinin yazdığı cihazlar.\nAdı ağdan bulan: yardıma gerek duymayan cihazlar.\n" +
            "Ulaşılamayan: o an bağlanılamayan cihazlar; yarım saat sonra yeniden denenir." + (failed.length ? `\nŞu an: ${failed.join(", ")}` : "")
            : "Açık ve yönetilebilir Linux cihazlar birkaç dakika içinde işlenir."));
        const conflicted = issues.filter(i => i.conflict);
        conflict.setVisibility(h.conflicts ? "visible" : "excluded");
        if (h.conflicts) {
          conflict.setValue(`<span style="color:${S.status("warn")}"><b>Dikkat:</b> ${h.conflicts} cihazda (${named(conflicted)}) adı başka bir adrese ` +
            "yönlendiren, elle yazılmış bir satır var. O satırı cihazda düzeltin.</span>");
        }
      };
      render(settings);

      auto.addListener("changeValue", async e => {
        const on = e.getData();
        if (modeLock) {
          return;
        }
        // Kaldırmak cihazlardaki kayıtları siler: önce sorulur.
        if (!on && !(await ankamon.ui.Dialog.confirm("İşaret kaldırılırsa Ankamon, Linux cihazlara yazdığı ad kayıtlarını " +
          `siler${writtenNow ? ` (şu an <b>${writtenNow}</b> cihazda var)` : ""} ve yenisini yazmaz. Ankamon'u kendisi bulamayan ` +
          "cihazlar loglarını gönderemez.<br><br>İşaret kaldırılsın mı?", "İşareti kaldır"))) {
          setAuto(true);
          return;
        }
        auto.setEnabled(false);
        try {
          await ankamon.io.Api.put("/settings", { server_name_hosts: { mode: on ? "auto" : "off" } });
          if (!box.isDisposed()) {
            render(await ankamon.io.Api.get("/settings/name-status"));
          }
        } catch (err) {
          setAuto(!on);
          ankamon.ui.Dialog.error(err);
        }
        if (!box.isDisposed()) {
          auto.setEnabled(true);
        }
      });
      check.addListener("execute", async () => {
        check.setEnabled(false);
        checked.setValue("Denetleniyor…");
        try {
          let data = await ankamon.io.Api.post("/settings/name-check", {});
          const asked = (data.server_name_network || {}).requested_at || 0;
          // Worker hızlı turda (≤10 sn) denetler; kart başına ~3 sn bekler.
          for (let n = 0; n < 20 && !box.isDisposed(); n++) {
            await new Promise(resolve => setTimeout(resolve, 2000));
            data = await ankamon.io.Api.get("/settings/name-status");
            if (((data.server_name_network || {}).checked_at || 0) >= asked) {
              break;
            }
          }
          if (!box.isDisposed()) {
            render(data);
          }
        } catch (err) {
          ankamon.ui.Dialog.error(err);
        }
        if (!box.isDisposed()) {
          check.setEnabled(true);
        }
      });
    },

    /**
     * Ad değişikliği onayı: ad değişince Ankamon'a OTOMATİK bağlanan istemci özelliklerinden hangilerinin etkileneceği (kodda
     * araştırıldı, 2026-11-26): TiHA merkezi log (90-tiha-remote.conf hedefi <ad>.local:514), katılım komutları (EnrollApi::base —
     * tarayıcının adresiyle üretilir, betik bitince aynı adrese /done bildirir), panel yer imleri ve TLS sertifikası (tls.sh SAN
     * <ad>.local; CA aynı kalır). IP ile çalışanlar (ekran izleme/müdahale, yansıtma RTSP — executor/cast.server_address, sohbet,
     * görev yöneticisi, ses, sensör okuma, SSH/Samba) etkilenmez.
     * @return {Promise<Boolean>}
     */
    __confirmHostname(oldName, newName, urlOf, settings) {
      const esc = qx.bom.String.escape;
      const o = `<b>${esc(oldName)}.local</b>`;
      const n = `<b>${esc(newName)}.local</b>`;
      const viaName = window.location.hostname.toLowerCase() === `${oldName}.local`.toLowerCase();
      // Görünen metin sade (kullanıcı isteği 2026-11-27); teknik karşılıkları sırasıyla: TiHA 90-tiha-remote.conf hedefi
      // <ad>.local:<syslog_port> (rsyslog kuyruğu, log gecikmesi anomalisi); /k/<kod> katılım komutları (EnrollApi::base);
      // mDNS önbelleği + Avahi yeniden başlatma; tls.sh SAN yenileme + nginx reload (ankamon-ca.crt kurulu tarayıcıda uyarı yok).
      const items = [
        `<b>Cihazların logları:</b> cihazlar loglarını eski ada (${o}) gönderiyorsa loglar gelmez, cihazda bekler. ` +
          `Log sunucusunu yeni adla (${n}) yeniden ayarlayın (TiHA'daki "Merkezi log sunucusu" adımı ya da «Log sunucusunu ` +
          "ayarla» hazır komutu); bekleyen loglar sonra gelir.",
        "<b>Kurulum komutları:</b> daha önce alınmış ama çalıştırılmamış komutlar çalışmaz. Panele yeni adresle girip yeni " +
          "komut alın.",
        // server_name_hosts: ad anahtarın parçası; worker bütün kayıtlı cihazları yeni adla yeniden yazar (2026-12-04).
        "<b>Linux cihazlardaki ad kaydı:</b> Ankamon'un adını tanıttığı cihazlarda kayıt birkaç dakika içinde yeni adla " +
          "kendiliğinden güncellenir; kapalı olan cihazlar açılınca güncellenir.",
        `<b>Panel adresi:</b> panele bundan sonra ${esc(urlOf(newName))} adresinden girin; kayıtlı yer imlerini güncelleyin. ` +
          "Eski ad birkaç dakika daha çalışabilir." +
          (viaName ? ` <b style="color:#c5221f">Panele şu an eski adla bağlısınız:</b> işlem bitince sayfayı yeni adresle açın.` : ""),
        "<b>Güvenlik uyarısı:</b> Ankamon sertifikası yüklü olmayan tarayıcılar yeni adreste bir kez güvenlik uyarısı " +
          "gösterebilir.",
        "<b>Diğer cihazlar:</b> panele adıyla bağlanan başka cihazlar varsa (yazıcı, kamera vb.) ayarlarını yeni adla güncelleyin.",
        "<span style='opacity:.8'>Etkilenmeyenler: ekran izleme ve müdahale, ekran yansıtma, sohbet, görev yöneticisi, cihaz sesi, " +
          "sensörler, cihaz yönetimi ve ağ taraması aynen çalışır.</span>"
      ];
      return new Promise(resolve => {
        const D = ankamon.ui.Dialog;
        const win = D.window("Bilgisayar adı değişsin mi?", 640);
        let answer = false;
        win.add(new qx.ui.basic.Label(
          `Bilgisayarın adı <b>${esc(oldName)}</b> yerine <b>${esc(newName)}</b> olacak. Şunlara dikkat edin:` +
          "<ul style='margin:6px 0 0 0;padding-left:18px'>" +
          items.map(i => `<li style="margin-bottom:6px">${i}</li>`).join("") + "</ul>"
        ).set({ rich: true, wrap: true, selectable: true }));
        const cancel = new qx.ui.form.Button("Vazgeç");
        const ok = new qx.ui.form.Button("Adı değiştir");
        cancel.addListener("execute", () => win.close());
        ok.addListener("execute", () => {
          answer = true;
          win.close();
        });
        win.addListener("close", () => resolve(answer));
        D.buttons(win, [cancel, ok]);
        win.open();
        win.addListenerOnce("appear", () => cancel.focus());
      });
    },

    /**
     * Arabirim seçimi: ilk seçenek boş değer (otomatik/seçilmedi), sonra sunucunun kartları ("eth1 —
     * 10.0.0.5/16"). Kayıtlı arabirim artık yoksa (kart söküldü) yine listede tutulur ki seçim kaybolmasın.
     */
    /** Sunucunun ağ kartları tablosu (SettingsApi::interfaces): ad, tür, durum, MAC, hız, IPv4 adresleri. */
    __ifaceTable(interfaces) {
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(0));
      this.__fillIfaceTable(box, interfaces || []);
      return box;
    },

    /**
     * Kart tablosu (SettingsApi::interfaces): Etkin (kablo çıkarmadan aç/kapat — kullanıcı isteği 2026-11-10; POST
     * /settings/interface → root netif-ops servisi), ad, tür, bağlantı, MAC, hız, IPv4. Tarayıcının bağlandığı kart
     * (serving) kapatılmak istenirse panel bağlantısının kopacağı söylenip onay istenir.
     */
    __fillIfaceTable(box, list) {
      box.removeAll().forEach(w => w.dispose());
      if (!list.length) {
        box.add(new qx.ui.basic.Label("Ağ arabirimi bulunamadı."));
        return;
      }
      const KIND = { wired: "Kablolu", wireless: "Kablosuz", virtual: "Sanal" };
      const grid = new qx.ui.container.Composite(new qx.ui.layout.Grid(14, 6));
      ["Etkin", "Arabirim", "Tür", "Bağlantı", "MAC", "Hız", "IPv4 adresi"].forEach((h, col) =>
        grid.add(new qx.ui.basic.Label(h).set({ textColor: "app-muted", font: "bold" }), { row: 0, column: col }));
      list.forEach((i, idx) => {
        const row = idx + 1;
        const check = new qx.ui.form.CheckBox().set({ value: !!i.enabled, alignY: "top",
          toolTipText: i.enabled ? "Kartı pasif yap (kablo çıkarmadan devre dışı bırakır)" : "Kartı etkinleştir" });
        check.addListener("changeValue", async e => {
          if (check.getUserData("reverting")) {
            return;
          }
          const enabled = e.getData();
          const revert = () => {
            check.setUserData("reverting", true);
            check.setValue(!enabled);
            check.setUserData("reverting", false);
          };
          if (!enabled) {
            const others = list.filter(o => o !== i && o.enabled && o.kind !== "virtual").length;
            const warn = i.serving
              ? `<b style="color:#c5221f">Dikkat:</b> şu an bu panele <b>${qx.bom.String.escape(i.name)}</b> kartı üzerinden ` +
                "bağlısınız. Kart pasif olunca tarayıcınızın Ankamon bağlantısı KOPAR; yeniden açmak için başka bir karttan " +
                "bağlanmanız ya da sunucuda kartı elle açmanız gerekir.<br><br>"
              : "";
            const last = !others ? "Bu, sunucunun etkin son fiziksel kartı: kapatılınca hiçbir ağa erişilemez.<br><br>" : "";
            const sure = await ankamon.ui.Dialog.confirm(`${warn}${last}<b>${qx.bom.String.escape(i.name)}</b> kartı pasif ` +
              "yapılsın mı? Bu karttaki ağlarda tarama, log alımı, cihaz yönetimi ve panel erişimi durur; ayar sunucu yeniden " +
              "başlasa da korunur.", "Pasif yap");
            if (!sure) {
              revert();
              return;
            }
          }
          check.setEnabled(false);
          try {
            const res = await ankamon.io.Api.post("/settings/interface", { name: i.name, enabled });
            this.__fillIfaceTable(box, res.interfaces || list);
          } catch (err) {
            // Kart değişince tarayıcı süren isteği düşürebilir (ör. Chromium "ağ değişti" — tarayıcı sunucuyla aynı makinedeyse)
            // ya da yanıt kopabilir: işlem yine de yapılmış olabilir. Gerçek durum sunucudan yeniden okunur; hata yalnız istenen
            // değişiklik olmadıysa gösterilir.
            let fresh = null;
            for (let i = 0; i < 4 && !fresh; i++) {
              await new Promise(resolve => setTimeout(resolve, 1000));
              fresh = await ankamon.io.Api.get("/settings").then(st => st.interfaces).catch(() => null);
            }
            const now = fresh && fresh.find(o => o.name === i.name);
            if (now && !!now.enabled === enabled) {
              this.__fillIfaceTable(box, fresh);
              return;
            }
            revert();
            check.setEnabled(true);
            ankamon.ui.Dialog.error(err);
          }
        });
        grid.add(check, { row, column: 0 });
        grid.add(new qx.ui.basic.Label(i.name + (i.serving ? " ●" : "")).set({ font: "bold",
          toolTipText: i.serving ? "Tarayıcınız Ankamon'a bu kart üzerinden bağlı" : null }), { row, column: 1 });
        grid.add(new qx.ui.basic.Label(KIND[i.kind] || ""), { row, column: 2 });
        const link = !i.enabled ? ["Pasif", "#c5221f"] : i.carrier ? ["Bağlı", "#1e8e3e"] : ["Bağlantı yok", "#e37400"];
        grid.add(new qx.ui.basic.Label(link[0]).set({ textColor: link[1] }), { row, column: 3 });
        grid.add(new qx.ui.basic.Label(ankamon.ui.network.Ops.macText(i.mac, i.name) || "—").set({ selectable: true, font: "monospace" }), { row, column: 4 });
        grid.add(new qx.ui.basic.Label(i.speed ? (i.speed >= 1000 ? i.speed / 1000 + " Gbit/sn" : i.speed + " Mbit/sn") : "—"), { row, column: 5 });
        grid.add(new qx.ui.basic.Label(i.addresses.length ? i.addresses.map(qx.bom.String.escape).join("<br>")
          : "<span style='opacity:.6'>IPv4 adresi yok</span>").set({ rich: true, selectable: true }), { row, column: 6 });
      });
      box.add(grid);
      if (list.some(i => i.serving)) {
        box.add(new qx.ui.basic.Label("● Tarayıcınızın Ankamon'a bağlandığı kart.").set({ textColor: "app-muted", marginTop: 6 }));
      }
    },

    /** Sekme sayfası: TabView.Page düz bir qx.ui.core.Widget değildir — VBox düzeni elle kurulur. */
    __page(label) {
      const page = new qx.ui.tabview.Page(label);
      page.setLayout(new qx.ui.layout.VBox(12));
      return page;
    },

    __section(target, title, hint, form, maxWidth = 620) {
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(10)).set({
        padding: 16,
        maxWidth,
        backgroundColor: "surface",
        decorator: new qx.ui.decoration.Decorator().set({ radius: 8, width: 1, color: "app-border" })
      });
      box.add(new qx.ui.basic.Label(title).set({ font: "bold" }));
      box.add(new qx.ui.basic.Label(hint).set({ rich: true, wrap: true, textColor: "app-muted" }));
      box.add(form);
      target.add(box);
      return box;
    }
  }
});
