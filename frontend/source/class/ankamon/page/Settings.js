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
 * Ayarlar: herkese açık "Görünüm" (tema) sekmesi + yalnız yöneticiye görünen "Cihaz erişimi"
 * (SSH + Samba + ekran istemcisinin otomatik kurulumu), "SSH güveni" (ui.devices.SshTrustPanel — onay bekleyen cihazlar,
 * bağlanma yöntemi, SSH kimliği; kullanıcı isteği 2026-12-07), "Ağ" (sunucunun bilgisayar adı + kartları) ve
 * "Ders saatleri" (ui.LessonTimesEditor, /api/lesson-times). Kuruluş sekmesinde tesisin mesai saatleri de
 * (ui.FacilityWorkHoursEditor → organization.work_hours; Açık kalan cihaz anomalisi)
 * sekmeleri. Sayfa herkese açıktır (bkz. ui.Shell.PAGES); admin
 * olmayan kullanıcı yalnız kendi tema tercihini görür (sekme yok, tek bölüm doğrudan), `/settings`
 * admin uç noktasına hiç istek atılmaz. Admin'de bölümler dikey uzamak yerine kategori başına bir
 * sekmede toplanır; "Kaydet" tüm sekmelerdeki formları (hangisi görünür olursa olsun, hepsi DOM'da
 * kalır, TabView yalnız gizler) tek seferde kaydeder.
 */
qx.Class.define("ankamon.page.Settings", {
  extend: ankamon.page.Base,

  construct(user) {
    super(user, "Ayarlar");
    // Genişlik sınırı yok: sekme başlıkları kalan genişliği kullanır, kaydırma düğmeleri yalnız alan daralınca çıkar.
    // Form bölümlerinin okunaklı genişliği __section'da korunur.
    this.__body = new qx.ui.container.Composite(new qx.ui.layout.VBox(12));
    this.add(this.__body, { flex: 1 });
  },

  destruct() {
    this.__disposeTrust();
  },

  members: {
    __body: null,
    __trust: null,

    async _refresh() {
      // SSH güveni paneli kendi zamanlayıcısıyla tabloyu okur: sekmeler yeniden kurulmadan önce açıkça kapatılır (TabView'un
      // dispose'u alt öğeleri kapatmaz).
      this.__disposeTrust();
      this.__body.removeAll().forEach(widget => widget.dispose());
      if (!this._user.is_admin) {
        this.__addThemeSection(this.__body);
        return;
      }

      const settings = await ankamon.io.Api.get("/settings");
      const tabs = new qx.ui.tabview.TabView();

      const view = this.__page("Görünüm");
      this.__addThemeSection(view);
      tabs.add(view);

      const orgPage = this.__page("Kuruluş");
      // Bina satırları sayfayı uzatabilir (en çok 50): Kuruluş sekmesinin içeriği kaydırılır.
      const orgBody = new qx.ui.container.Composite(new qx.ui.layout.VBox(12)).set({ paddingRight: 8 });
      orgPage.add(new qx.ui.container.Scroll(orgBody), { flex: 1 });
      const org = new ankamon.ui.Form();
      org.text("name", "Kuruluş adı", (settings.organization || {}).name || "");
      org.text("code", "Kuruluş kodu", (settings.organization || {}).code || "");
      this.__section(orgBody, "Kuruluş",
        "Tesisin ya da kurumun adı ve kodu (ör. MEB kurum kodu). Bildirim başlıklarında görünür; Sağlık ▸ Bildirimler'deki ntfy konu önerisi bunlardan türetilir.", org);
      // Tesis Envanteri kodunun kurum parçaları (kullanıcı isteği 2026-11-13): ASIL KAYNAK burası — cihazların Fiziksel konum
      // önerisi ve Envanter eklentisinin envanter numarası öneki (eklenti ayarı yalnız burası boşken kendi değerini kullanır).
      const facility = new ankamon.ui.Form();
      const o = settings.organization || {};
      facility.text("il_kodu", "İl kodu", o.il_kodu || "", "ör. 55 (en çok 2 basamak)");
      facility.text("ilce_kodu", "İlçe kodu", o.ilce_kodu || "", "ör. 11 (en çok 2 basamak)");
      facility.text("tesis_kodu", "Tesis kodu", o.tesis_kodu || "", "ör. 165 (en çok 4 basamak)");
      facility.softPlaceholders();
      // Bağımsız binalar (kullanıcı isteği 2026-11-27): organization.buildings [{no, code, name}] — Envanter eklentisi de okur.
      const buildings = new ankamon.ui.FacilityBuildingsEditor(o.buildings || [],
        ["il_kodu", "ilce_kodu", "tesis_kodu"].map(key => facility.getField(key)));
      const facilityBox = new qx.ui.container.Composite(new qx.ui.layout.VBox(10));
      facilityBox.add(facility);
      facilityBox.add(new qx.ui.basic.Label(
        "<b>Binalar:</b> tesiste birbirinden ayrı kaç bina varsa sayısını girin (tek binalı tesiste 1). Her binaya 1'den başlayarak " +
        "bir numara verilir; bu numara kodun <b>4. parçasıdır</b> (il.ilçe.tesis.<b>bina</b>.kat.salon) — ör. 2. binanın kodu " +
        "55.11.165.<b>2</b>, o binadaki bir salonunki 55.11.165.2.1.4 olur. <b>Kod adı</b> binanın kısa adıdır (ör. A Blok), " +
        "<b>görünür ad</b> ekranlarda gösterilecek açık adıdır (ör. Ana bina)."
      ).set({ rich: true, wrap: true, textColor: "app-muted", marginTop: 6 }));
      facilityBox.add(buildings);
      this.__section(orgBody, "Tesis Envanteri kodu",
        ankamon.ui.network.PhysicalLocation.HINT_HTML +
        "<br><br>Buradaki il, ilçe ve tesis kodları kodun ilk üç parçasıdır ve tüm Ankamon'da <b>asıl kaynaktır</b>: Konum açıklaması " +
        "alanına yalnız bina.kat.salon yazılınca bu önek eklenir; Envanter eklentisi envanter numarasının önekini buradan alır (burası boşsa eklentinin kendi " +
        "ayarındaki kodlar kullanılır).", facilityBox, 760);
      // Mesai saatleri (kullanıcı isteği 2026-12-09): organization.work_hours — Açık kalan cihaz anomalisi (worker
      // anomaly/after_hours) bu saatlerin dışında çevrim içi görülen varlıkları bulur; tanımsızken o denetim çalışmaz.
      const workHours = new ankamon.ui.FacilityWorkHoursEditor(o.work_hours || null);
      const workBox = new qx.ui.container.Composite(new qx.ui.layout.VBox(10));
      workBox.add(workHours);
      const afterHours = new qx.ui.form.Button("Açık kalan cihaz denetimini yapılandır…").set({
        allowGrowX: false, toolTipText: "Hangi varlıkların denetleneceği ve denetimin açılıp kapanması (kayıtlı mesai saatleriyle)."
      });
      afterHours.addListener("execute", () => ankamon.ui.anomaly.AfterHoursWindow.open());
      workBox.add(afterHours);
      this.__section(orgBody, "Mesai saatleri",
        "Tesisin açılış ve kapanış saati: her gün aynı ya da hafta içi (Pzt–Cum) ve hafta sonu (Cmt–Paz) ayrı; hafta sonu kapalı " +
        "da olabilir. <b>Açık kalan cihaz</b> denetimi bu saatlerin dışında açık görülen cihazları bulur ve toplu bildirim gönderir; " +
        "mesai saatleri girilmeden çalışmaz. Hangi varlıkların denetleneceği aşağıdaki düğmeyle seçilir (önce bu sayfayı kaydedin).",
        workBox);
      tabs.add(orgPage);

      // Bildirimle birlikte sayfa uzun: sekmenin içeriği kaydırılır.
      const accessPage = this.__page("Cihaz erişimi");
      const access = new qx.ui.container.Composite(new qx.ui.layout.VBox(12)).set({ paddingRight: 8 });
      accessPage.add(new qx.ui.container.Scroll(access), { flex: 1 });
      // Cihaz yönetici hesabı (kullanıcı isteği 2026-12-09): Linux ve Windows cihazlar için ayrı kullanıcı adı ve parola; bu
      // sekmede «SSH» ve «root» geçmez (kullanıcıya «cihaz yönetici hesabı»). Linux hesabı settings.ssh_access (Linux ve macOS),
      // Windows hesabı settings.windows_admin_access (varsayılan Administrator; worker ssh_trust.admin_access). Parola tanımlı
      // değilse ağ taramasından onay isteği açılmaz (worker tasks/asset_ssh_check).
      const saved = set => set ? "kayıtlı — değiştirmek için yazın" : "henüz girilmedi";
      const linuxAdmin = new ankamon.ui.Form();
      linuxAdmin.text("user", "Kullanıcı adı", settings.ssh_access.user);
      linuxAdmin.password("password", "Parola", saved(settings.ssh_access.password_set));
      this.__section(access, "Linux cihaz yönetici hesabı",
        "Ankamon Linux (ve macOS) cihazlara bu hesapla bağlanarak uzaktan işlemleri, toplu komutları ve web terminali çalıştırır. " +
        "Hesap, cihazda tam yetkili yönetici hesabı olmalıdır. Ankamon'un anahtarını almış cihazlarda parola kullanılmaz; " +
        "parola yalnız onayladığınız ve kimliği kaydedilmiş cihazlara gönderilir. Parola tanımlanmadan ağda bulunan Linux " +
        "cihazlar onaya sunulmaz.", linuxAdmin);
      const windowsAccess = settings.windows_admin_access || { user: "Administrator", password_set: false };
      const windowsAdmin = new ankamon.ui.Form();
      windowsAdmin.text("user", "Kullanıcı adı", windowsAccess.user || "Administrator");
      windowsAdmin.password("password", "Parola", saved(windowsAccess.password_set));
      this.__section(access, "Windows cihaz yönetici hesabı",
        "Ankamon parolayla bağlandığı Windows cihazlarda bu hesabı kullanır. Varsayılan kullanıcı adı Administrator'dır; " +
        "Windows'ta bu hesap çoğu zaman kapalı gelir — cihazlarınızda açık değilse yönetici yetkili başka bir hesabın adını " +
        "yazın. Giriş ekranındaki İstemci ekle komutuyla katılan Windows bilgisayarlar Ankamon'un anahtarıyla yönetilir, bu " +
        "hesabı kullanmaz. Parola tanımlanmadan ağda bulunan Windows cihazlar onaya sunulmaz.", windowsAdmin);
      // Onay ve kimlikler ayrı sekmede (kullanıcı isteği 2026-12-07; eskiden buradaki düğme pencere açıyordu).
      const trustPage = this.__page(ankamon.ui.devices.SshTrustPanel.TAB);
      const trust = new qx.ui.form.Button("Onaylar ve kimlikler sekmesine geç").set({ allowGrowX: false });
      trust.addListener("execute", () => tabs.setSelection([trustPage]));
      this.__section(access, "Cihaz onayları ve kimlikleri", "Onay bekleyen cihazlar, cihazların MAC adresi ve kimliği, anahtar ve " +
        "cihaza özel parolalar bir sonraki sekmededir.", trust);
      const samba = new ankamon.ui.Form();
      samba.text("user", "Kullanıcı adı", settings.samba_access.user);
      samba.password("password", "Parola", saved(settings.samba_access.password_set));
      this.__section(access, "Samba erişimi",
        "Cihazlardaki dosya paylaşımlarına (Samba) erişirken kullanılan hesap.", samba);
      // Ekranlar: cihazda x11vnc yoksa "Ekran istemcisini kur" arka planda kendiliğinden çalışsın mı
      // (bkz. worker/ankamon/screen/__main__.py; kutucukta "İstemci yükleniyor…" görünür).
      const vncAuto = new qx.ui.form.CheckBox("Linux cihazlarda ekran istemcisini (x11vnc) otomatik kur").set({
        value: settings.screen_vnc_autoinstall !== false
      });
      // Windows: UltraVNC kalıcı bir hizmet — ayrı seçenek, varsayılan kapalı (kullanıcı isteği 2026-12-09).
      const vncAutoWin = new qx.ui.form.CheckBox("Windows cihazlarda ekran sunucusunu (UltraVNC) otomatik kur").set({
        value: settings.screen_vnc_autoinstall_windows === true
      });
      const vncBox = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
      vncBox.add(vncAuto);
      vncBox.add(vncAutoWin);
      this.__section(access, "Ekran izleme",
        "Cihazlar sayfasındaki ekran önizlemesi ve fare/klavye ile müdahale için cihazda bir ekran programı gerekir: Linux'ta " +
        "x11vnc (yalnız izlenirken çalışır), Windows'ta UltraVNC (Windows eklentisi; kalıcı bir Windows hizmeti olarak kurulur, " +
        "yalnız bilgisayarın kendi içinden bağlantı kabul eder, kullanıcının açık oturumu kapanmaz). Seçenek açıkken ağda olan ama " +
        "ekran programı kurulu olmayan cihaza hazır işlemlerdeki \"Ekran istemcisini kur\" arka planda kendiliğinden uygulanır; " +
        "kurulum sürerken önizlemede \"İstemci yükleniyor…\" yazar. Windows seçeneği kapalıyken UltraVNC yalnız hazır işlemle, " +
        "seçtiğiniz bilgisayarlara kurulur.", vncBox);
      access.add(ankamon.ui.devices.EkranIzlemeKvkk.box());
      access.add(new qx.ui.basic.Label(
        `Cihazlar loglarını bu sunucunun <b>${settings.syslog_port}</b> numaralı portuna (TCP ya da UDP) gönderir. ` +
        `Sensör verisi cihazlardan <b>${settings.scrape_interval}</b> aralıkla okunur.`
      ).set({ rich: true, wrap: true, textColor: "app-muted" }));
      tabs.add(accessPage);

      this.__trust = new ankamon.ui.devices.SshTrustPanel();
      trustPage.add(this.__trust, { flex: 1 });
      tabs.add(trustPage);

      // Ağ (eski adı "Ağ arabirimleri" — kullanıcı isteği 2026-11-26): önce sunucunun bilgisayar adı (mDNS <ad>.local), sonra
      // kartlar. Kartlar (kullanıcı isteği 2026-11-10): cihaz ağı / idari ağ ayrımı YOK — sunucunun bütün kartları listelenir
      // ve Ankamon bütün hizmetlerini hepsi üzerinden yürütür (bkz. worker/ankamon/netroles.py, SettingsApi::interfaces).
      const netPage = this.__page("Ağ");
      this.__addHostnameSection(netPage, settings);
      this.__section(netPage, "Ağ arabirimleri",
        "Sunucunun işletim sisteminde bulunan ağ kartları; \"Etkin\" kutusuyla bir kart kablo çıkarmadan devre dışı bırakılır ya da " +
        "yeniden devreye alınır (sunucu yeniden başlasa da korunur). Ankamon'un bütün giriş/çıkış hizmetleri etkin kartların " +
        "<b>hepsi</b> üzerinden çalışır; ağlar arasında rol ayrımı (cihaz ağı / idari ağ) yoktur: panel ve web terminal, " +
        `log alımı (port ${settings.syslog_port}), sensör okuma, uzaktan yönetim bağlantısı ve Samba ile cihaz yönetimi, ağ taraması ve görülen akış ` +
        "gözlemi, servis/paylaşım/etkinlik taramaları, loglardan cihaz kaydı, Wake-on-LAN (cihazın bulunduğu ağa), ekran " +
        "yansıtma ve yerel ad duyurusu (Avahi). Bir cihazın cihaz olup olmadığına hangi ağda görüldüğü değil MAC adresi karar " +
        "verir (eklentilerin tanıdığı akıllı tahta MAC önekleri; uymayan cihazın Cihaz ayrıntıları'nda varlık türü \"Akıllı tahta\" seçilir). Yeni bir " +
        "kart takılınca ya da adresi değişince bir sonraki ağ taramasında kendiliğinden kullanılmaya başlar; ağ başına taramayı " +
        "durdurmak için Ağ ▸ Varlıklar ▸ <i>Ağlar</i> düğmesi. Kartlar arasında IP yönlendirmesi yapılmaz (ağlar birbirine " +
        "açılmaz).", this.__ifaceTable(settings.interfaces), 900);
      tabs.add(netPage);

      const lessonsPage = this.__page("Ders saatleri");
      const lessons = new ankamon.ui.LessonTimesEditor(await ankamon.io.Api.get("/lesson-times"));
      this.__section(lessonsPage, "Tesisin ders saatleri",
        "Her dersin başlangıç ve bitiş saati (teneffüs ve öğle arası, dersler arasındaki boşluktur). " +
        "Oturumlar ▸ Kullanıcılar çizelgesinde bir oturumun üzerine gelince hangi derslere denk geldiği " +
        "(ör. \"1. ders: 5 dk sonra açıldı, bitimden 2 dk önce kapandı\") bu saatlere göre yazılır.", lessons);
      tabs.add(lessonsPage);

      // Eklentiler artık Sistem ▸ Eklentiler'de (kullanıcı isteği 2026-11-23; bkz. page.System).

      // Sekme anahtarı = etiket: "Ağ arabirimleri" → "Ağ" oldu (kullanıcı isteği 2026-11-26); kayıtlı eski anahtar yeni sekmeye eşlenir.
      const prefs = this._user.ui_prefs || {};
      if (prefs["tab.settings"] === "Ağ arabirimleri") {
        prefs["tab.settings"] = "Ağ";
      }
      this._rememberTab(tabs, "settings"); // sekmeler her yüklemede yeniden kurulur; son seçili geri gelir

      this.__body.add(tabs, { flex: 1 });

      const save = new qx.ui.form.Button("Kaydet").set({ allowGrowX: false, marginTop: 12 });
      save.addListener("execute", async () => {
        const hoursError = workHours.validate();
        if (hoursError) {
          tabs.setSelection([orgPage]);
          ankamon.ui.Dialog.alert(qx.bom.String.escape(hoursError));
          return;
        }
        try {
          await ankamon.io.Api.put("/settings", {
            ssh_access: linuxAdmin.values(),
            windows_admin_access: windowsAdmin.values(),
            samba_access: samba.values(),
            screen_vnc_autoinstall: vncAuto.getValue(),
            screen_vnc_autoinstall_windows: vncAutoWin.getValue(),
            organization: Object.assign(org.values(), facility.values(), { buildings: buildings.getValue(), work_hours: workHours.getValue() })
          });
          await ankamon.io.Api.put("/lesson-times", lessons.getValue());
          ankamon.ui.Dialog.alert("Ayarlar kaydedildi.");
          this.refresh();
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        }
      });
      this.__body.add(save);
      // SSH güveninin işlemleri anında uygulanır, Kaydet'e bağlı değil: o sekmede düğme gizlenir.
      const syncSave = () => save.setVisibility(tabs.getSelection()[0] === trustPage ? "excluded" : "visible");
      tabs.addListener("changeSelection", syncSave);
      syncSave();
    },

    __disposeTrust() {
      if (this.__trust && !this.__trust.isDisposed()) {
        this.__trust.dispose();
      }
      this.__trust = null;
    },

    __addThemeSection(target) {
      const form = new qx.ui.container.Composite(new qx.ui.layout.VBox(8));
      const box = new qx.ui.form.SelectBox();
      const registry = ankamon.theme.Registry;
      Object.keys(registry.THEMES).forEach(key => {
        const item = new qx.ui.form.ListItem(registry.THEMES[key].label, null, key);
        box.add(item);
        if (key === (this._user.theme || registry.DEFAULT)) {
          box.setSelection([item]);
        }
      });
      box.addListener("changeSelection", async e => {
        const item = e.getData()[0];
        if (!item) {
          return;
        }
        const key = item.getModel();
        box.setEnabled(false);
        try {
          await ankamon.io.Api.put("/auth/theme", { theme: key });
        } catch (err) {
          box.setEnabled(true);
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
        window.location.reload();
      });
      form.add(box);
      this.__section(target, "Görünüm", "Tema seçimi seçer seçmez uygulanır (sayfa yeniden yüklenir) ve hesabınızda saklanır.", form);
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
      const httpsPort = settings.https_port;
      const urlOf = name => httpsPort === 0 ? `http://${name}.local` : `https://${name}.local${httpsPort && httpsPort !== 443 ? ":" + httpsPort : ""}`;
      const esc = qx.bom.String.escape;
      const valid = name => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name);

      const form = new qx.ui.container.Composite(new qx.ui.layout.VBox(8));
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      row.add(new qx.ui.basic.Label("Bilgisayar adı"));
      const field = new qx.ui.form.TextField(info.hostname).set({ width: 260, maxLength: 63, enabled: !!info.changeable,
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
        apply.setEnabled(!!info.changeable && ok && name !== current);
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
        field.setEnabled(!!info.changeable);
        update();
      });
      // Kurulu değilse (changeable=false): host yardımcısı ankamon-hostctl yok — `sudo ./install.sh --update` kurar.
      const hint = "Ankamon'un çalıştığı bu bilgisayarın ağdaki adı. Tahtalar ve diğer bilgisayarlar panele bu adla ulaşır. " +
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
     * Görünen metin sade (2026-11-27 kuralı): mDNS/Avahi/hosts yerine "ad duyurusu", "ad kaydı".
     */
    __addNameReach(form, settings) {
      const esc = qx.bom.String.escape;
      const F = ankamon.util.Format;
      const name = (settings.server_hostname || {}).hostname || "";
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(6)).set({ marginTop: 8 });
      box.add(new qx.ui.basic.Label("<b>Ağda adla bulunma</b>").set({ rich: true }));
      const status = new qx.ui.basic.Label().set({ rich: true, wrap: true, selectable: true });
      box.add(status);
      const checkRow = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      const checked = new qx.ui.basic.Label().set({ rich: true, textColor: "app-muted" });
      const check = new qx.ui.form.Button("Şimdi denetle").set({ allowGrowY: false });
      check.setToolTipText("Ankamon, ağdaki bilgisayarlara adını iki yoldan sorar ve ad duyurularının ağda engellenip " +
        "engellenmediğini ölçer. Birkaç saniye sürer; kendiliğinden de 6 saatte bir yapılır.");
      checkRow.add(checked);
      checkRow.add(check);
      box.add(checkRow);

      // Tek işaret (kullanıcı isteği 2026-12-09; önceden Otomatik/Her zaman/Kapalı seçim listesi): işaretli = auto (varsayılan),
      // işaretsiz = off. «always» kipi yalnız API'de kaldı (PUT /settings server_name_hosts.mode); kayıtlıysa işaretli görünür.
      const modeRow = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
      const auto = new qx.ui.form.CheckBox("Linux cihazlara Ankamon'un adını otomatik tanıt (önerilen)").set({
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
      form.add(box);

      const ifaceLine = i => {
        const where = `<b>${esc(i.iface)}</b> ağı (${esc(i.addr || "")})`;
        switch (i.status) {
          case "tasiyor":
            return `<span style="color:#188038">✓</span> ${where}: bilgisayarlar Ankamon'u adıyla bulabiliyor.`;
          case "kismen":
            return `<span style="color:#e37400">⚠</span> ${where}: ağ cihazları ad duyurularının bir kısmını engelliyor — ` +
              `yanıt veren ${i.legacy} bilgisayardan ${i.filtered_count} tanesi Ankamon'un adını ağdan öğrenemiyor.`;
          case "suzuyor":
            return `<span style="color:#e37400">⚠</span> ${where}: ağ cihazları ad duyurularını engelliyor — bu ağdaki ` +
              "Linux cihazlar Ankamon'u adıyla bulamaz.";
          default:
            return `<span style="opacity:.7">–</span> ${where}: belirlenemedi (ağda yanıt veren bilgisayar yok).`;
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
        let text = ifaces.length ? ifaces.map(ifaceLine).join("<br>") : (net.error ? "Denetlenemedi." : "Henüz denetlenmedi.");
        if (ifaces.some(i => i.status === "kismen" || i.status === "suzuyor")) {
          text += `<br><span style="opacity:.85">Windows bilgisayarlar Ankamon'u kısa adıyla (<b>${esc(name)}</b>) yine bulur. ` +
            "Linux cihazlar için aşağıdaki seçenek Ankamon'un adını cihazlara kendisinin tanıtmasını sağlar.</span>";
        }
        status.setValue(text);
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
        if (c.failed) {
          const failed = issues.filter(i => i.status === "failed");
          parts.push(`Ulaşılamayan: <b>${c.failed}</b> cihaz` + (failed.length ? ` (${named(failed)})` : ""));
        }
        let sum = h.mode === "off"
          ? "Kapalı: Ankamon cihazlara ad kaydı yazmaz, önceden yazdıklarını kaldırır."
          : (parts.length ? parts.join(" · ") : "Henüz işlenen cihaz yok: açık ve yönetilebilir Linux cihazlar birkaç dakika içinde işlenir.");
        const conflicted = issues.filter(i => i.conflict);
        if (h.conflicts) {
          sum += `<br><span style="color:#e37400">${h.conflicts} cihazda (${named(conflicted)}) adı başka bir adrese ` +
            "yönlendiren, elle yazılmış bir satır var; Ankamon'un kaydı orada geçersiz kalır. O satırı cihazda düzeltin.</span>";
        }
        summary.setValue(sum);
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
        `<b>Tahtaların logları:</b> tahtalar loglarını eski ada (${o}) gönderiyorsa loglar gelmez, tahtada bekler. ` +
          `TiHA'daki "Merkezi log sunucusu" adımını yeni adla (${n}) yeniden uygulayın; bekleyen loglar sonra gelir.`,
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
        "<span style='opacity:.8'>Etkilenmeyenler: ekran izleme ve müdahale, ekran yansıtma, sohbet, görev yöneticisi, tahta sesi, " +
          "sensörler, tahta yönetimi ve ağ taraması aynen çalışır.</span>"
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
    }
  }
});
