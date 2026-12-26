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
 * "Ankamon istemcisi ekle" penceresi (eski adı "Ankamon'a katılım komutu"; ad: kullanıcı isteği 2026-12-21; pencere: kullanıcı
 * isteği 2026-11-24). İki sekme (kullanıcı isteği 2026-12-24):
 *
 * 1. «Seçili cihazlar»: Varlıklar'da / grup sayfasında işaretli satırlarla «Ekle»ye basılınca bu sekmeyle açılır. Liste ve «Ekle»
 *    düğmesi; cihazlar AYNI pencerede SIRAYLA eklenir, her satıra «İstemci eklendi» ya da eklenemediyse nedeni yazılır. Pencerenin
 *    kendi kurulum kodu YOKTUR: «İstemci kur» hazır komutunu (extEntry.enroll — ui.devices.ClientLifecycleCommands) parametreyle,
 *    sorusuz çalıştırır; hangi ailede nasıl kurulacağını sunucu seçer (kullanıcı isteği 2026-12-25: Windows'a SSH değil Windows
 *    hesabıyla, yönetim kanallarından — Windows eklentisi; Linux'a uzaktan yönetim servisiyle). Windows eklentisi yüklü/etkin
 *    değilse Windows hedefe neden eklenemediği yazılır; desteklenmeyen işletim sistemi (macOS…) belirtilir. Hedef olarak seçmek
 *    açık onaydır: güven kendiliğinden onaylanır (backend POST /api/enroll/targets).
 *    Satır görünümü (kullanıcı isteği 2026-12-25): sütunlar satır kırmaz, pencere içeriğe göre genişler; iş sürerken satırda
 *    kurulumun o anki adımı görünür (job_targets.progress); eklenemeyen satırda genel neden yazar, sunucunun özgün çıktısı
 *    «Ayrıntı»ya tıklanınca açılır. Uzaktan eklenemeyen cihaz kalırsa sonunda cihazın başında tarayıcıyla Ankamon'u açıp
 *    «İstemci ekle» talimatlarını uygulama hatırlatılır (sunucunun o anki adresiyle).
 * 2. «Yükleme betiği»: seçim yokken bu sekmeyle açılır. Ağda görünen ama Ankamon'un yönetemediği bir bilgisayarda çalıştırılacak
 *    TEK komut. Komut Ankamon'dan süreli bir betik çeker (bkz. backend Api/EnrollApi.php): yönetici değilse sudo ister, OpenSSH'i
 *    kurar, Ankamon'un açık anahtarını ekler (parola taşımaz), cihazı bildirir; cihaz ikinci bir onay beklemeden doğrudan eklenir
 *    (kullanıcı isteği 2026-12-12; backend create → auto_approve). Otomatik onay herhangi bir nedenle başarısız olursa istek
 *    Sistem ▸ Ayarlar ▸ Cihaz güveni'nde (ui.devices.SshTrustPanel) bekler. Kod süreli ve cihaz sayısı sınırlıdır; iptal edilebilir.
 *    Açıkken 5 sn'de bir tazelenir: betiğin kaç kez çekildiği ve katılan cihazlar canlı görünür.
 *
 *
 * Kodun bitişi (kullanıcı isteği 2026-12-25): ekrandaki kodla istemci eklendikçe pencerenin ortasında kalan sayı bildirilir; son
 * istemci de eklenince «artık kullanılamaz» bildirimiyle kodun kutusu kalkar. Biten kod hiçbir oturumda listelenmez (göç 134).
 *
 * Ayarlar ▸ Cihaz erişimi (uzaktan kurulumda kullanılan yönetici hesapları) ve Cihaz güveni düğmeleri pencerenin alt satırında,
 * Kapat'ın solundadır (kullanıcı isteği 2026-12-25); iki sekmede de görünürler.
 */
qx.Class.define("ankamon.ui.devices.EnrollDialog", {
  extend: qx.core.Object,

  statics: {
    __instance: null,
    DURATIONS: [[15, "15 dakika"], [60, "1 saat"], [240, "4 saat"], [1440, "24 saat"]],

    /** Komutun ne yaptığını anlatan metin (giriş ekranındaki "İstemci ekle" de kullanır — ui.devices.EnrollLoginDialog). */
    intro(sshUser) {
      // Kısa metin (kullanıcı isteği 2026-12-12); betik ayrıntıları ve onay: komutu çalıştıran bilgisayar ikinci onay beklemeden eklenir.
      return new qx.ui.basic.Label("Ağda görünen ama Ankamon'un yönetemediği bir bilgisayarı Ankamon'a eklemek için o bilgisayarda bir " +
        "<b>terminal</b> açıp aşağıdaki komutu yazın. Komut gerekli güvenli yönetim servisini etkinleştirir ve güvenlik anahtarını kurar.")
        .set({ rich: true, wrap: true, selectable: true });
    },

    /**
     * Eklentisi yüklü olmayan ya da kapalı olan işletim sisteminin satırı (kullanıcı isteği 2026-12-10: Windows katılımı
     * Windows eklentisinde): komut yerine sunucunun iletisi (backend Core/EnrollFamilyProviders::missing), uyarı renginde.
     * @param title {String} satır başlığı (ör. "Windows")
     * @param text {String} sunucunun düz metin iletisi
     */
    missingRow(title, text) {
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
      row.add(new qx.ui.basic.Label(qx.bom.String.escape(title)).set({ rich: true, width: 180 }));
      row.add(new qx.ui.basic.Label("⚠ " + qx.bom.String.escape(text)).set({ rich: true, wrap: true, selectable: true,
        textColor: "error" }), { flex: 1 });
      return row;
    },

    /**
     * Komut satırları (Linux, Windows) ve Kopyala düğmeleri.
     * @param missing {Map?} komutu verilemeyen aileler: aile → ileti (eklentisi yok/kapalı; backend EnrollFamilyProviders)
     */
    addCommands(box, commands, sshUser, missing = null) {
      const line = (title, cmd, tip) => {
        if (!cmd) {
          return;
        }
        const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
        row.add(new qx.ui.basic.Label(title).set({ width: 180, toolTipText: tip }));
        const field = new qx.ui.form.TextField(cmd).set({ readOnly: true, font: "app-mono", toolTipText: tip });
        field.addListener("focusin", () => field.selectAllText());
        row.add(field, { flex: 1 });
        const copy = new qx.ui.form.Button("Kopyala");
        copy.addListener("execute", async () => {
          await ankamon.util.Clipboard.copy(cmd);
          copy.setLabel("Kopyalandı ✓");
          qx.event.Timer.once(() => !copy.isDisposed() && copy.setLabel("Kopyala"), null, 1500);
        });
        row.add(copy);
        box.add(row);
      };
      // Tek Linux satırı (2026-12-07): curl yoksa wget'i kendisi seçer; root değilse sudo, o da yoksa doas — ikisi de yoksa
      // önce «su -» denmesini söyler. Pardus/Debian/Ubuntu, RHEL ailesi, Fedora, openSUSE, Alpine, Arch.
      line("Linux", commands.linux, "Terminale yapıştırın. curl ya da wget ile çalışır; terminal cihaz yönetici hesabında değilse sudo (ya da doas) " +
        "parolası sorulur. Debian/Ubuntu/Pardus, RHEL/AlmaLinux/Rocky/CentOS, Fedora, openSUSE, Alpine ve Arch'ta çalışır.");
      line("Windows (cmd / PowerShell)", commands.windows, "Komut İstemi'ni ya da PowerShell'i \"Yönetici olarak çalıştır\" ile " +
        "açıp yapıştırın (aynı satır ikisinde de çalışır). Windows 7 / Server 2008 R2 ve sonrası. " +
        `Windows'ta '${sshUser}' adlı yerel yönetici hesabı (yoksa) rastgele parolayla açılır.`);
      // Katılımı eklentide olan ama eklentisi yüklü olmayan/kapalı aileler (ör. Windows): komut yok, neden yazılır.
      const NAMES = { windows: "Windows", macos: "macOS" };
      Object.entries(missing || {}).forEach(([fam, text]) => {
        if (!commands[fam] && text) {
          box.add(ankamon.ui.devices.EnrollDialog.missingRow(NAMES[fam] || fam, text));
        }
      });
    },

    /**
     * «Debug» kutusu (kullanıcı isteği 2026-12-25; varsayılan kapalı): işaretliyken üretilen komutun betiği bütün adımları ve
     * durumları yazar, işaretsizken tek ilerleme satırı ve sonucu gösterir. Betiğe gömülür; üretilmiş komutu değiştirmez. Giriş
     * ekranındaki «İstemci ekle» de kullanır (ui.devices.EnrollLoginDialog; kullanıcı isteği 2026-12-26).
     */
    debugBox(value = false) {
      return new qx.ui.form.CheckBox("Debug").set({ value, toolTipText: "İşaretliyken üretilen komut, istemci " +
        "ekleme adımlarını ve durumlarını ekrana ayrıntılı yazar (sorun ararken). İşaretsizken yalnız ilerleme ve sonuç görünür." });
    },

    /** Kullanıcı istemci ekleyebilir mi (backend EnrollApi::allowed; asıl denetim sunucuda). */
    allowed(user) {
      const features = (user && user.features) || [];
      return !!user && (!!user.is_admin || features.includes("devices.enroll") || features.includes("devices.manage"));
    },

    /** «İstemci ekle…» sağ menü maddesi; yetki yoksa null. @param groupId {Integer?} açık varlık grubu (hedef olarak seçili gelir) */
    menuButton(user, groupId) {
      return this.allowed(user)
        ? ankamon.ui.DeviceOps.menuButton(ankamon.ui.Shell.ICON.add || "＋", "İstemci ekle…", () => this.open(groupId, null, user)) : null;
    },

    /**
     * Pencereyi açar (açıksa öne getirir). Seçili satır yoksa «Yükleme betiği» sekmesiyle, varsa «Seçili cihazlar» sekmesiyle
     * (kullanıcı isteği 2026-12-24).
     * @param groupId {Integer?} yükleme betiğiyle eklenen istemcinin konacağı varlık grubu (pencerede değiştirilebilir)
     * @param targets {Array?} işaretli satırlar: [{asset_id?, device_id?, name, ip, family?}] — asset_id Ağ ▸ Varlıklar satırı
     *   (net_devices), device_id cihaz kaydı (grup sayfası); bkz. assetTarget / deviceTarget
     * @param user {Map?} oturum kullanıcısı (Cihaz erişimi / Cihaz güveni düğmelerinin yetkisi, hazır komutların süzülmesi)
     */
    open(groupId, targets, user) {
      const W = ankamon.ui.devices.EnrollDialog;
      if (!W.__instance || W.__instance.isDisposed()) {
        W.__instance = new W(user);
      }
      W.__instance.setGroup(groupId || 0);
      W.__instance.setTargets(targets || []);
      W.__instance.__win.open();
      W.__instance.__win.setActive(true);
      return W.__instance;
    },

    /** Ağ ▸ Varlıklar satırı (NetworkApi::devices) → hedef. */
    assetTarget(d) {
      return { asset_id: d.id, name: d.label || d.device_name || d.hostname || d.ip || d.mac || "#" + d.id, ip: d.ip || "",
        family: d.os_family || null, os: d.os_guess || "", unreachable: ankamon.ui.network.Ops.visibleOnly(d) };
    },

    /** Grup sayfası satırı (DevicesApi): cihaz kaydı olmayan (passive) satırın kimliği varlık kimliğinin eksisidir. */
    deviceTarget(b) {
      const name = b.label || b.hostname || b.ip || "#" + Math.abs(b.id);
      // Yalnız varlığı temsil eden kayıt (asset_only, göç 132) da pasiftir ama kendi cihaz kaydı vardır (kimliği artı).
      return b.passive && b.id < 0 ? { asset_id: -b.id, name, ip: b.ip || "", family: null, os: b.os_name || "" }
        : { device_id: b.id, name, ip: b.ip || "", family: b.os_family || null, os: b.os_name || "" };
    },

    /** Bir iş (POST /api/jobs) en çok bu kadar beklenir; Windows ekleme betiği yavaş ağda 25 dakikaya dek sürebilir. */
    JOB_WAIT_MS: 40 * 60 * 1000,
    POLL_MS: 3000
  },

  construct(user) {
    super();
    this.__user = user || null;
    this.__rows = [];
    const win = this.__win = ankamon.ui.Dialog.window("Ankamon istemcisi ekle", 760);
    win.set({ contentPadding: 12, layout: new qx.ui.layout.VBox(10), resizable: true, minWidth: 460 });
    const tabs = this.__tabs = new qx.ui.tabview.TabView().set({ contentPadding: 10 });
    this.__selPage = new qx.ui.tabview.Page("Seçili cihazlar").set({ layout: new qx.ui.layout.VBox(10) });
    this.__scriptPage = new qx.ui.tabview.Page("Yükleme betiği").set({ layout: new qx.ui.layout.VBox(10) });
    tabs.add(this.__selPage);
    tabs.add(this.__scriptPage);
    tabs.addListener("changeSelection", () => qx.event.Timer.once(() => this.__fitWidth(), this, 0));
    win.add(tabs, { flex: 1 });
    this.__body = new qx.ui.container.Composite(new qx.ui.layout.VBox(10));
    this.__scriptPage.add(this.__body, { flex: 1 });
    this.__buildSelectedPage();
    const close = new qx.ui.form.Button("Kapat");
    close.addListener("execute", () => win.close());
    const footer = ankamon.ui.Dialog.buttons(win, [close]);
    this.__nav = new qx.ui.container.Composite(new qx.ui.layout.HBox(8));
    footer.addAt(this.__nav, 0);
    footer.addAt(new qx.ui.core.Spacer(), 1, { flex: 1 });
    this.__syncNav(false);
    this.__timer = new qx.event.Timer(5000);
    this.__timer.addListener("interval", () => this.__load(false));
    this.__timer.start();
    // İstemci eklendi bildirimi gelince 5 sn beklenmez: kodun kalan sayısı hemen okunur.
    this.__onJoined = () => this.__load(false);
    qx.event.message.Bus.subscribe(ankamon.ui.network.JoinedClientNotices.CHANGED, this.__onJoined, this);
    win.addListener("close", () => this.dispose());
    this.__load(true);
  },

  destruct() {
    qx.event.message.Bus.unsubscribe(ankamon.ui.network.JoinedClientNotices.CHANGED, this.__onJoined, this);
    this.__timer.stop();
    this.__timer.dispose();
    if (ankamon.ui.devices.EnrollDialog.__instance === this) {
      ankamon.ui.devices.EnrollDialog.__instance = null;
    }
  },

  members: {
    __win: null,
    __tabs: null,
    __selPage: null,
    __scriptPage: null,
    __body: null,
    __nav: null,         // alt satırın solu: Cihaz erişimi, Cihaz güveni
    __navTrust: null,
    __onJoined: null,
    __timer: null,
    __sig: null,
    __minutes: 60,
    __uses: 1,
    __group: 0,
    __debug: false,
    __last: null,
    __user: null,
    __rows: null,        // Seçili cihazlar: [{asset_id?, device_id?, name, ip, family, os, state, status: Label}]
    __grid: null,
    __summary: null,
    __addBar: null,      // alt şerit: «Ekle» (ui.devices.EnrollAddBar)
    __running: false,
    __batch: null,       // süren eklemenin satırları
    __accountJob: null,  // işlere eklenecek tek kullanımlık Windows hesabı ({account, password} ya da boş)

    /** Hedef varlık grubu (pencere zaten açıksa yeniden çizilir). */
    setGroup(id) {
      if (id !== this.__group) {
        this.__group = id;
        if (this.__last) {
          this.__render(this.__last);
        }
      }
    },

    /**
     * Seçili satırlar: boşsa «Yükleme betiği» sekmesi, doluysa liste yenilenir ve «Seçili cihazlar» sekmesi açılır. Ekleme
     * sürerken yeni seçim alınmaz (sıradaki cihazlar karışmasın).
     */
    setTargets(list) {
      if (this.__running) {
        this.__tabs.setSelection([this.__selPage]);
        if (list.length) {
          ankamon.ui.Dialog.alert("Önceki seçimin eklenmesi sürüyor. Bitince yeni seçimle «Ekle»ye yeniden basın.");
        }
        return;
      }
      if (!list.length) {
        this.__tabs.setSelection([this.__scriptPage]);
        return;
      }
      const seen = new Set();
      this.__rows = list.filter(t => {
        const key = t.device_id ? "d" + t.device_id : "a" + t.asset_id;
        return (t.device_id || t.asset_id) && !seen.has(key) && seen.add(key);
      }).map(t => Object.assign({}, t, t.unreachable
        // Yalnız görünür varlığa (kullanıcı isteği 2026-12-25) uzaktan istemci kurulamaz; ekleme denenmez.
        ? { state: "fail", text: "Yalnız görünür varlık: IP ile ulaşılamıyor, uzaktan eklenemez." } : { state: "pending" }));
      this.__renderRows();
      this.__tabs.setSelection([this.__selPage]);
      this.__addBar.drawAttention();
    },

    __can(feature) {
      const u = this.__user;
      return !!u && (!!u.is_admin || (u.features || []).includes(feature));
    },

    /**
     * Ayarlar ▸ Cihaz erişimi ve Cihaz güveni düğmeleri (yetkiye göre; kullanıcı isteği 2026-12-24).
     * @param trustFallback {Boolean} kullanıcı bilinmiyorsa sunucunun can_approve değeri
     */
    __navButtons(trustFallback = false) {
      const out = [];
      if (this.__can("settings.accounts")) {
        const access = new qx.ui.form.Button("Cihaz erişimi…").set({
          toolTipText: "Ayarlar ▸ Cihaz erişimi: Ankamon'un cihazlara bağlanıp istemciyi kurarken sırayla denediği yönetici hesapları"
        });
        access.addListener("execute", () => qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE,
          { page: "settings", tab: "Cihaz erişimi" }));
        out.push(access);
      }
      if (this.__can("settings.trust") || (!this.__user && trustFallback)) {
        const trust = new qx.ui.form.Button("Cihaz güveni…").set({
          toolTipText: "Ayarlar ▸ Cihaz güveni: onay bekleyen ve onaylanmış cihazlar, cihazların kimliği"
        });
        trust.addListener("execute", () => ankamon.ui.devices.SshTrustPanel.show());
        out.push(trust);
      }
      return out;
    },

    /** Alt satırın solundaki düğmeler; sunucunun can_approve yanıtı gelince (kullanıcı bilinmiyorsa) yeniden kurulur. */
    __syncNav(trustFallback) {
      if (this.__navTrust === trustFallback) {
        return;
      }
      this.__navTrust = trustFallback;
      this.__nav.removeAll().forEach(w => w.dispose());
      this.__navButtons(trustFallback).forEach(b => this.__nav.add(b));
    },

    /**
     * Ekrandaki kodlarla istemci eklendiyse pencerenin ortasında bildirir (kullanıcı isteği 2026-12-25): kod bittiyse artık
     * kullanılamadığı (kutusu yeni yanıtta yoktur, çizimde kalkar), bitmediyse kaç istemci kaldığı.
     * @param before {Map} ekrandaki son yanıt   @param now {Map} yeni yanıt (GET /enroll)
     */
    __announceJoined(before, now) {
      const say = (text, kind) => ankamon.ui.Toast.show(text, { kind, over: this.__win });
      (before.tokens || []).forEach(old => {
        const done = (now.finished || []).find(t => t.code === old.code);
        const live = now.tokens.find(t => t.code === old.code);
        if (done) {
          say(`Bu kod ${done.max_uses} istemci için üretilmişti, artık kullanılamaz.`, "info");
        } else if (live && live.joined > old.joined) {
          say(`${live.max_uses - live.joined} istemci kaldı.`, "ok");
        }
      });
    },

    /** «Seçili cihazlar» sekmesinin iskeleti: açıklama, liste, özet, Ekle düğmesi. */
    __buildSelectedPage() {
      const page = this.__selPage;
      page.add(new qx.ui.basic.Label("İşaretlediğiniz cihazlar Ankamon istemcisi olarak <b>sırayla</b> eklenir. Hedef olarak " +
        "seçtiğiniz cihazların güveni kendiliğinden onaylanır. Ankamon cihaza Ayarlar ▸ Cihaz erişimi'ndeki yönetici " +
        "hesaplarıyla sırayla bağlanır ve işletim sistemine özel kurulumu çalıştırır: Windows'ta Windows hesabıyla (dosya " +
        "paylaşımı, WinRM ya da WMI üzerinden), Linux'ta uzaktan yönetim servisiyle. Kurulum, Komut çalıştır ▸ Hazır komutlar ▸ " +
        "İstemci ▸ «İstemci kur» komutuyla yapılır.").set({ rich: true, wrap: true, selectable: true }));
      const gridLayout = new qx.ui.layout.Grid(14, 6);
      gridLayout.setColumnFlex(3, 1);
      gridLayout.setColumnMinWidth(3, 320);
      const grid = this.__grid = new qx.ui.container.Composite(gridLayout);
      page.add(new qx.ui.container.Scroll(grid).set({ minHeight: 120, maxHeight: 380 }), { flex: 1 });
      this.__summary = new qx.ui.basic.Label("").set({ rich: true, wrap: true, textColor: "app-muted" });
      page.add(this.__summary);
      // «Ekle» vurgulu şeritte (kullanıcı isteği 2026-12-27; önceden sağ altta tek başına duran düz düğme gözden kaçıyordu).
      this.__addBar = new ankamon.ui.devices.EnrollAddBar();
      this.__addBar.addListener("enrollSelected", () => this.__addSelected());
      page.add(this.__addBar);
      this.__renderRows();
    },

    __renderRows() {
      const grid = this.__grid;
      grid.removeAll().forEach(w => w.dispose());
      const rows = this.__rows || [];
      if (!rows.length) {
        grid.add(new qx.ui.basic.Label("Seçili cihaz yok. Varlıklar'da eklemek istediğiniz cihazları işaretleyip araç çubuğundaki " +
          "«Ekle»ye basın. Seçim yokken bir bilgisayarı eklemek için «Yükleme betiği» sekmesindeki komutu o bilgisayarda " +
          "çalıştırın.").set({ rich: true, wrap: true, textColor: "app-muted" }), { row: 0, column: 0, colSpan: 4 });
        this.__syncAddBar();
        this.__summary.setValue("");
        return;
      }
      ["Cihaz", "IP", "İşletim sistemi", "Durum"].forEach((h, column) =>
        grid.add(new qx.ui.basic.Label(`<b>${h}</b>`).set({ rich: true }), { row: 0, column }));
      const esc = qx.bom.String.escape;
      // Sütunlar satır kırmaz (kullanıcı isteği 2026-12-25): hücreler tek satır, pencere içeriğe göre genişler (__fitWidth).
      rows.forEach((r, i) => {
        grid.add(new qx.ui.basic.Label(esc(r.name)).set({ rich: true, wrap: false }), { row: i + 1, column: 0 });
        grid.add(new qx.ui.basic.Label(esc(r.ip || "")).set({ rich: true, wrap: false }), { row: i + 1, column: 1 });
        r.osLabel = new qx.ui.basic.Label(this.__osText(r)).set({ rich: true, wrap: false });
        grid.add(r.osLabel, { row: i + 1, column: 2 });
        const cell = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
        r.status = new qx.ui.basic.Label("").set({ rich: true, wrap: false, selectable: true });
        // Özgün çıktı satıra yazılmaz (kullanıcı isteği 2026-12-25): «Ayrıntı» ile ayrı pencerede açılır.
        r.more = new qx.ui.basic.Label("<u>Ayrıntı</u>").set({ rich: true, cursor: "pointer", visibility: "excluded",
          toolTipText: "Sunucunun bu cihaz için verdiği çıktının tamamını gösterir" });
        r.more.addListener("tap", () => this.__showDetail(r));
        cell.add(r.status);
        cell.add(r.more);
        grid.add(cell, { row: i + 1, column: 3 });
        this.__showState(r);
      });
      // İşletim sistemi adları katalogdan gelir (Windows ailesi eklentinin kataloğunda); pencere kataloğu yükleyen bir sayfadan
      // önce açıldıysa adlar katalog gelince yenilenir (yoksa «windows» ham kalıyordu; tarayıcıda görüldü 2026-12-24).
      ankamon.ui.devices.Platforms.load().then(() => rows.forEach(r => {
        if (r.osLabel && !r.osLabel.isDisposed()) {
          r.osLabel.setValue(this.__osText(r));
        }
      })).catch(() => {});
      this.__syncAddBar();
      this.__fitWidth();
    },

    __osText(r) {
      const esc = qx.bom.String.escape;
      if (r.family) {
        return esc(ankamon.ui.devices.Platforms.label(r.family));
      }
      return r.os ? esc(r.os) : "<span style='color:gray'>bilinmiyor</span>";
    },

    /**
     * Satırın durum hücresi: bekliyor / sürüyor / eklendi / eklenemedi (genel nedeniyle). Hücre tek satırdır: uzun metin kısaltılır,
     * tamamı ve sunucunun özgün çıktısı (detail) «Ayrıntı» penceresindedir (kullanıcı isteği 2026-12-25).
     */
    __setState(r, state, text, detail = "") {
      // Genel neden cümleleri (__cause, en uzunu ~100 karakter) kesilmeden sığar; tanınmayan uzun çıktı kısaltılır.
      const MAX = state === "busy" ? 90 : 120;
      const full = String(text || "");
      const shown = full.length > MAX ? full.slice(0, MAX - 1).trimEnd() + "…" : full;
      const extra = shown !== full && !String(detail).includes(full) ? full + (detail ? "\n\n" + detail : "") : detail;
      Object.assign(r, { state, text: shown, detail: extra });
      this.__showState(r);
      this.__syncAddBar();
      this.__fitWidth();
    },

    __showState(r) {
      if (!r.status || r.status.isDisposed()) {
        return;
      }
      const esc = qx.bom.String.escape;
      const SC = ankamon.theme.SemanticColor;
      const text = esc(r.text || "");
      const html = {
        pending: "<span style='color:gray'>Eklenmeyi bekliyor</span>",
        busy: `${ankamon.ui.JobSpinner.html()} ${text}`,
        ok: `<span style='color:${SC.status("ok")}'>✓ ${text || "İstemci eklendi."}</span>`,
        fail: `<span style='color:${SC.status("bad")}'>✕ ${text}</span>`
      }[r.state] || text;
      r.status.setValue(html);
      if (r.more && !r.more.isDisposed()) {
        r.more.setVisibility(r.detail && r.state !== "busy" ? "visible" : "excluded");
      }
    },

    /** «Ayrıntı»: satırın tam metni ve sunucunun özgün çıktısı, seçilip kopyalanabilir. */
    __showDetail(r) {
      const win = ankamon.ui.Dialog.window(`${r.name} — ayrıntı`, 760, { maximizable: true });
      win.set({ resizable: true, height: 460 });
      const esc = qx.bom.String.escape;
      win.add(new qx.ui.basic.Label(`<b>${esc(r.text || "")}</b>`).set({ rich: true, wrap: true, selectable: true }));
      const area = new qx.ui.form.TextArea(String(r.detail || "")).set({ readOnly: true, font: "app-mono", wrap: true });   // uzun satır yana kaçmasın
      win.add(area, { flex: 1 });
      const copy = new qx.ui.form.Button("Kopyala");
      copy.addListener("execute", async () => {
        await ankamon.util.Clipboard.copy(String(r.detail || ""));
        copy.setLabel("Kopyalandı ✓");
        qx.event.Timer.once(() => !copy.isDisposed() && copy.setLabel("Kopyala"), null, 1500);
      });
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [copy, close]);
      ankamon.ui.WindowFocus.first(win, close).open();
    },

    /** Alt şerit (ui.devices.EnrollAddBar): düğme, kalan/eklenemeyen sayısı, sürerken kaç cihazın bittiği. */
    __syncAddBar() {
      const rows = this.__rows || [];
      const batch = (this.__running && this.__batch) || [];
      const left = rows.filter(r => r.state !== "ok" && !r.unreachable);
      this.__addBar.showState({ total: rows.length, left: left.length, failed: left.filter(r => r.state === "fail").length,
        added: rows.filter(r => r.state === "ok").length, batch: batch.length,
        finished: batch.filter(r => r.state === "ok" || r.state === "fail").length });
    },

    /**
     * Hazır komutlardaki istemci ekleme tanımları (extEntry.enroll): çekirdeğin «İstemci kur»u (her aile; aileye özel yolu sunucu
     * seçer) ve varsa eklentilerinki. Kullanıcının yetkisine göre süzülmüş gelir.
     */
    async __enrollEntries() {
      const core = ankamon.ui.devices.ClientLifecycleCommands.entries(this.__user);
      const ext = await ankamon.ext.Extensions.readyCommands(this.__user).catch(() => []);
      return core.concat(ext).filter(e => e && e.enroll && typeof e.enroll.job === "function");
    },

    /** «Ekle»: eklenmemiş satırlar sırayla (biri bitmeden öteki başlamaz). */
    async __addSelected() {
      if (this.__running) {
        return;
      }
      const rows = this.__rows.filter(r => r.state !== "ok" && !r.unreachable);
      if (!rows.length) {
        return;
      }
      // Cihaz erişimi'nde parolalı Windows hesabı yoksa bildirir ve hesabı ister (kullanıcı isteği 2026-12-24); vazgeçilirse durur.
      const account = await ankamon.ui.devices.WindowsAccountDialog.ensure({
        device_ids: rows.filter(r => r.device_id).map(r => r.device_id),
        asset_ids: rows.filter(r => !r.device_id && r.asset_id).map(r => r.asset_id)
      }, "İstemci ekle");
      if (!account || this.isDisposed() || this.__running) {
        return;
      }
      this.__accountJob = account.job;
      this.__running = true;
      this.__batch = rows;
      rows.forEach(r => this.__setState(r, "pending"));
      try {
        const entries = await this.__enrollEntries();
        for (const r of rows) {
          if (this.isDisposed()) {
            return;
          }
          try {
            await this.__addOne(r, entries);
          } catch (e) {
            this.__setState(r, "fail", "Eklenemedi: " + (e.message || String(e)));
          }
        }
      } finally {
        this.__accountJob = {};   // bir kereliğine girilen parola pencerede kalmasın
        if (!this.isDisposed()) {
          this.__running = false;
          this.__batch = null;
          this.__syncAddBar();
          const ok = this.__rows.filter(r => r.state === "ok").length;
          const failed = this.__rows.filter(r => r.state === "fail");
          this.__summary.setValue(`${ok} cihaz Ankamon istemcisi` + (failed.length ? `, <b>${failed.length} cihaz eklenemedi</b> ` +
            "(genel nedeni satırında; özgün çıktı için «Ayrıntı»ya tıklayın).<br>" + this.__manualHint() : "."));
          if (failed.some(r => rows.includes(r))) {
            this.__remindManual(failed);
          }
        }
      }
    },

    /**
     * Uzaktan eklenemeyen cihaz için son çare (kullanıcı isteği 2026-12-25): cihazın başında tarayıcıyla Ankamon'u açıp «İstemci
     * ekle» talimatlarını uygulamak. Adres sunucunun o anki adresidir (bu sayfanın açıldığı adres; komutlar da onu kullanır).
     */
    __manualHint() {
      const url = qx.bom.String.escape(`${window.location.protocol}//${window.location.host}`);
      return "Uzaktan istemci ekleme başarılı olmadı. Cihazınızı bir Ankamon istemcisi olarak yapılandırmak için cihazın başına " +
        `gidin, bir web tarayıcısıyla <b>${url}</b> adresini ziyaret edin ve <b>«İstemci ekle»</b> düğmesine tıklayarak ` +
        "talimatları uygulayın.";
    },

    __remindManual(failed) {
      const esc = qx.bom.String.escape;
      const names = failed.slice(0, 8).map(r => esc(r.name)).join(", ") + (failed.length > 8 ? ` … (+${failed.length - 8})` : "");
      ankamon.ui.Dialog.alert(`<b>Eklenemeyen cihaz${failed.length > 1 ? "lar" : ""}:</b> ${names}<br><br>` + this.__manualHint(),
        "İstemci eklenemedi");
    },

    /** Tek cihaz: hedefi hazırla (güveni onayla) → «İstemci kur» hazır komutunu çalıştır → sonucu yaz. */
    async __addOne(r, entries) {
      this.__setState(r, "busy", "Hazırlanıyor, güven onaylanıyor…");
      const body = r.device_id ? { device_ids: [r.device_id] } : { asset_ids: [r.asset_id] };
      const t = ((await ankamon.io.Api.post("/enroll/targets", body)).targets || [])[0];
      if (!t) {
        this.__setState(r, "fail", "Eklenemedi: sunucu yanıt vermedi.");
        return;
      }
      if (t.family && t.family !== r.family) {
        r.family = t.family;
        r.osLabel.setValue(this.__osText(r));
      }
      if (!t.ok) {
        this.__setState(r, "fail", t.reason || "Eklenemedi.");
        return;
      }
      r.device_id = t.device_id;   // yeniden denemede cihaz kaydıyla devam edilir
      if (t.client) {
        this.__setState(r, "ok", "Zaten Ankamon istemcisi.");
        return;
      }
      // Tek komut, tek iş (kullanıcı isteği 2026-12-25): yol seçimi (Windows'ta Windows hesabıyla yönetim kanalları, olmazsa SSH;
      // Linux'ta SSH) sunucuda — önceden pencere Windows'ta önce SSH'ı deniyor, SSH zaman aşımında yönetici hesabına geçmiyordu.
      const family = t.family || "linux";
      const entry = entries.find(e => (e.enroll.platforms || []).includes(family));
      if (!entry) {
        this.__setState(r, "fail", "İstemci kurma hazır komutunu çalıştırma yetkiniz yok.");
        return;
      }
      const res = await this.__runJob(entry, t.device_id, r);
      if (this.isDisposed()) {
        return;
      }
      if (res.status === "ok") {
        this.__setState(r, "ok", "İstemci eklendi.", res.output || "");
        return;
      }
      this.__setState(r, "fail", "Eklenemedi: " + this.__cause(res.output), res.output || "");
    },

    /**
     * İş çıktısından eklenememenin GENEL nedeni (kullanıcı isteği 2026-12-25: özgün hata satıra yazılmasın; tamamı «Ayrıntı»da).
     * Bilinen durumlar sade bir cümleye çevrilir; tanınmayan çıktıda son anlamlı satır (kısaltılmış) gösterilir. Çıktıda birden çok
     * durum geçiyorsa en son geçeni (son aşamanın sonucu) seçilir: Windows'ta kanallar kapalıyken SSH'a geçilir, çıktının başındaki
     * «kanallar kapalı» asıl neden değildir.
     */
    __cause(output) {
      const text = String(output || "");
      const CAUSES = [
        [/yönetim girişini reddediyor/i, "Kurulum yapıldı ama bilgisayar Ankamon'un hesabıyla girişe izin vermiyor (yönetim servisi " +
          "ayarında hesap kısıtlaması olabilir)."],
        [/yarım kalmış olabilir/i, "Kurulum bilgisayarda yarım kaldı: başladıktan sonra bilgisayara ulaşılamadı."],
        [/445, 5985, 135|bağlantı noktalarının hepsi kapalı/i,
          "Windows'un uzaktan yönetim kanalları kapalı (güvenlik duvarı ya da bilgisayar kapalı)."],
        [/bildirildi ama Ankamon'un anahtarıyla/i, "Bilgisayar eklendi ama yönetim bağlantısı kurulamadı (güvenlik duvarı)."],
        [/betik çalıştı ama/i, "Kurulum betiği çalıştı ama bilgisayar Ankamon'a eklenmedi."],
        [/parolası girilmiş bir .* hesabı yok|yönetici hesabı yok/i, "Cihaz erişiminde bu işletim sistemi için yönetici hesabı yok."],
        [/yönetici yetkisi yok|ağ üzerinden yönetici/i, "Hesabın bu bilgisayarda (ağ üzerinden) yönetici yetkisi yok."],
        [/kabul edilmedi|parola yanlış|kullanıcı adı ya da parola|devre dışı|kilitlenmiş|Permission denied/i,
          "Yönetici hesabı kabul edilmedi (kullanıcı adı ya da parola)."],
        [/eklenti(si)? yüklü değil|eklenti .* etkin değil/i, "Bu işletim sistemini ekleyen eklenti yüklü ya da etkin değil."],
        [/impacket/i, "Ankamon'da Windows'a uzaktan kurulum bileşeni eksik."],
        [/dakikada (tamamlanmadı|bitmedi)/i, "Kurulum zamanında bitmedi."],
        [/timed out|zaman aşımı|No route to host|Connection refused|bağlanılamadı|yanıt vermiyor/i,
          "Cihaza bağlanılamadı (kapalı ya da güvenlik duvarı engelliyor)."]
      ];
      // Her durumun çıktıdaki son geçtiği satırın başı; en sondaki kazanır, aynı satırda listede önce gelen (daha özel olan).
      const hits = CAUSES.map(([rx, cause], order) => {
        let at = -1;
        for (const m of text.matchAll(new RegExp(rx.source, rx.flags + "g"))) {
          at = text.lastIndexOf("\n", m.index) + 1;
        }
        return { at, order, cause };
      }).filter(h => h.at >= 0).sort((a, b) => b.at - a.at || a.order - b.order);
      if (hits.length) {
        return hits[0].cause;
      }
      const lines = text.split("\n").map(x => x.trim()).filter(x => x && !x.startsWith("|"));
      return lines.length ? lines[lines.length - 1].replace(/^Atlandı:\s*/, "") : "neden bildirilmedi.";
    },

    /**
     * Hazır komutu tek cihazda parametreyle çalıştırır (POST /api/jobs: entry.enroll.job() + device_ids) ve bitmesini bekler.
     * @return {Promise<Map>} hedefin sonucu {status, output}
     */
    async __runJob(entry, deviceId, r) {
      const W = ankamon.ui.devices.EnrollDialog;
      let id;
      try {
        id = (await ankamon.io.Api.post("/jobs", Object.assign({}, entry.enroll.job(), this.__accountJob, { device_ids: [deviceId] }))).id;
      } catch (e) {
        return { status: "failed", output: e.message || String(e) };
      }
      const started = Date.now();
      let errors = 0;
      while (Date.now() - started < W.JOB_WAIT_MS) {
        await new Promise(done => qx.event.Timer.once(done, null, W.POLL_MS));
        if (this.isDisposed()) {
          return { status: "failed", output: "" };
        }
        const s = Math.floor((Date.now() - started) / 1000);
        const clock = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
        let job;
        try {
          job = (await ankamon.io.Api.get("/jobs/" + id)).job;
          errors = 0;
        } catch (e) {
          if (++errors >= 10) {
            return { status: "failed", output: "Görevin durumu okunamadı: " + (e.message || String(e)) };
          }
          continue;
        }
        const target = (job.targets || []).find(x => Number(x.device_id) === Number(deviceId));
        // Kurulumun o anki adımı (kullanıcı isteği 2026-12-25; worker job_targets.progress): dakikalarca yalnız «çalışıyor…» kalmasın.
        const step = target && target.progress && target.progress.text;
        this.__setState(r, "busy", `${clock} · ${step || entry.label + " çalışıyor…"}`);
        if (target && !["queued", "running"].includes(target.status)) {
          return { status: target.status, output: target.output || "" };
        }
        if (job.finished_at) {
          return { status: target ? target.status : "failed", output: (target && target.output) || job.summary || "" };
        }
      }
      return { status: "failed", output: "Görev " + Math.round(W.JOB_WAIT_MS / 60000) + " dakikada bitmedi; sonucu Sistem ▸ " +
        "Görevler'de izleyin." };
    },

    async __load(force) {
      let res;
      try {
        res = await ankamon.io.Api.get("/enroll");
      } catch (e) {
        if (force && !this.isDisposed()) {
          this.__body.removeAll().forEach(w => w.dispose());
          this.__body.add(new qx.ui.basic.Label(qx.bom.String.escape(e.message || String(e))).set({ rich: true, textColor: "error" }));
        }
        return;
      }
      if (this.isDisposed()) {
        return;
      }
      // Yalnız değişince yeniden çiz (seçili metin / odak kaybolmasın).
      const sig = JSON.stringify(res);
      if (!force && sig === this.__sig) {
        return;
      }
      const before = this.__last;
      this.__sig = sig;
      this.__last = res;
      this.__render(res);
      if (before && this.__win.isSeeable()) {
        this.__announceJoined(before, res);
      }
    },

    /**
     * Pencereyi içeriğin sığacağı genişliğe açar (ekranı aşmadan); daraltmaz. qooxdoo sığmayan içeriği kırpmaz: pencerenin iç
     * bölmesi (pane) içeriğin en küçük genişliğine büyüyüp pencerenin dışına taşar (tarayıcıda ölçüldü: pencere 760, bölme 858).
     * Taşma = bölmenin genişliği − pencerenin iç genişliği.
     * «Seçili cihazlar» listesi kaydırma kabındadır: kap taşmayı yatay kaydırma çubuğuyla yutar, bölme taşmaz. Sütunlar satır
     * kırmasın ve Durum kesilmesin diye (kullanıcı isteği 2026-12-25) ızgaranın istediği genişliğin kabın görünen genişliğini
     * aştığı kadarı da taşmadır. Satırlar çizilince, durum metni değişince ve sekme değişince çağrılır.
     * Liste boşken ızgaraya bakılmaz (kullanıcı isteği 2026-12-26): içinde yalnız satır kıran «Seçili cihaz yok…» açıklaması vardır,
     * onun istediği genişlik tek satıra yazılmış hâlidir — sekmeye geçince pencere ekran boyunca uzuyordu.
     */
    __fitWidth() {
      const win = this.__win;
      if (this.isDisposed() || win.isDisposed()) {
        return;
      }
      if (!win.isVisible()) {
        win.addListenerOnce("appear", () => qx.event.Timer.once(() => this.__fitWidth(), this, 0));
        return;
      }
      qx.ui.core.queue.Manager.flush();
      const own = win.getBounds();
      const pane = win.getChildControl("pane").getBounds();
      if (!own || !pane) {
        return;
      }
      const insets = win.getInsets();
      let overflow = pane.width - (own.width - insets.left - insets.right);
      const grid = this.__grid;
      const view = grid && (this.__rows || []).length && grid.isSeeable() ? grid.getLayoutParent().getBounds() : null;
      if (view) {
        overflow = Math.max(overflow, grid.getSizeHint().width - view.width);
      }
      if (overflow <= 0) {
        return;
      }
      const width = Math.min(qx.bom.Viewport.getWidth() - 24, own.width + overflow + 4);
      if (width > own.width) {
        win.setWidth(width);
        qx.event.Timer.once(() => !win.isDisposed() && win.center(), this, 0);
      }
    },

    __render(res) {
      const esc = qx.bom.String.escape;
      const F = ankamon.util.Format;
      const body = this.__body;
      body.removeAll().forEach(w => w.dispose());
      const label = (html, extra = {}) => new qx.ui.basic.Label(html).set(Object.assign({ rich: true, wrap: true, selectable: true }, extra));

      body.add(ankamon.ui.devices.EnrollDialog.intro(res.ssh_user));

      const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      bar.add(new qx.ui.basic.Label("Geçerlilik:"));
      const dur = new qx.ui.form.SelectBox().set({ width: 110 });
      ankamon.ui.devices.EnrollDialog.DURATIONS.forEach(([m, text]) => {
        const item = new qx.ui.form.ListItem(text, null, m);
        dur.add(item);
        if (m === this.__minutes) {
          dur.setSelection([item]);
        }
      });
      dur.addListener("changeSelection", e => (this.__minutes = e.getData()[0].getModel()));
      bar.add(dur);
      bar.add(new qx.ui.basic.Label("Cihaz sayısı:"));
      const uses = new qx.ui.form.Spinner(1, this.__uses, 200).set({ width: 70, toolTipText: "Bu komutla en çok kaç bilgisayar katılabilir" });
      uses.addListener("changeValue", e => (this.__uses = e.getData()));
      bar.add(uses);
      // Hedef grup (kullanıcı isteği 2026-12-20): grup sayfasından açılınca o grup seçili gelir; varlık erişimi gruplarla sınırlı
      // kullanıcı yalnız kendi gruplarını görür ve birini seçmek zorundadır.
      const groups = res.groups || [];
      if (groups.length) {
        bar.add(new qx.ui.basic.Label("Grup:"));
        const pick = new qx.ui.form.SelectBox().set({ minWidth: 160, toolTipText: "Eklenen istemci bu varlık grubuna konur" });
        const options = (res.group_required ? [] : [{ id: 0, name: "(grup yok)" }]).concat(groups);
        options.forEach(g => {
          const item = new qx.ui.form.ListItem(g.name, null, g.id);
          pick.add(item);
          if (g.id === this.__group) {
            pick.setSelection([item]);
          }
        });
        this.__group = pick.getSelection()[0].getModel();
        pick.addListener("changeSelection", e => (this.__group = e.getData()[0].getModel()));
        bar.add(pick);
      }
      const debug = ankamon.ui.devices.EnrollDialog.debugBox(this.__debug);
      debug.addListener("changeValue", e => (this.__debug = !!e.getData()));
      bar.add(debug);
      const blocked = res.group_required && !groups.length;
      const make = new qx.ui.form.Button(res.tokens.length ? "Yeni komut üret" : "Komut üret");
      make.addListener("execute", async () => {
        make.setEnabled(false);
        try {
          await ankamon.io.Api.post("/enroll", { minutes: this.__minutes, max_uses: this.__uses, group_id: this.__group || null,
            debug: this.__debug });
          await this.__load(true);
        } catch (e) {
          ankamon.ui.Dialog.error(e);
          make.setEnabled(true);
        }
      });
      body.add(bar);
      // Komut üret ikinci satırda, sağa hizalı (kullanıcı isteği 2026-12-24); Cihaz erişimi ve Cihaz güveni pencerenin alt
      // satırında (2026-12-25). Üst satırda yalnız seçenekler (geçerlilik, cihaz sayısı, grup).
      this.__syncNav(!!res.can_approve);
      const buttons = new qx.ui.container.Composite(new qx.ui.layout.HBox(8, "right"));
      buttons.add(make);
      body.add(buttons);
      // Seçenek satırı (grup seçimiyle) 760 px'e sığmayınca sağdaki öğeler pencere kenarında kesiliyordu (kullanıcı isteği
      // 2026-12-21): pencere satırın istediği genişliğe kendiliğinden açılır.
      qx.event.Timer.once(() => this.__fitWidth(), this, 0);
      if (blocked) {
        make.setEnabled(false);
        body.add(label("Varlık erişiminiz gruplarla sınırlı ve hiçbir grupta Yönetme yetkiniz yok: istemci ekleyemezsiniz. " +
          "Yöneticiden bir varlık grubunda Yönetme yetkisi isteyin.", { textColor: "error" }));
      }

      res.tokens.forEach(t => {
        const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(6)).set({
          padding: 10, decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 6 })
        });
        const left = Math.max(0, t.expires_at - Math.floor(Date.now() / 1000));
        box.add(label(`<b>Kod ${esc(t.code)}</b>${t.debug ? " <b>(debug kodu: betik ayrıntılı çıktı verir)</b>" : ""} — ${left >= 3600 ? Math.floor(left / 3600) + " sa " : ""}${Math.ceil(left % 3600 / 60)} dk ` +
          `daha geçerli (${F.dateTime(t.expires_at * 1000)}'e kadar) · ${t.uses}/${t.max_uses} cihaz katıldı · betik ${t.fetches} kez çekildi` +
          (t.group ? ` · grup: ${esc(t.group)}` : "") +
          (t.created_by ? ` · üreten: ${esc(t.created_by)}` : "")));
        ankamon.ui.devices.EnrollDialog.addCommands(box, t.commands, res.ssh_user, res.missing);
        if (t.requests.length) {
          const STATUS = { pending: "onay bekliyor", approved: "onaylandı", rejected: "reddedildi" };
          box.add(label("<b>Bildiren cihazlar:</b><br>" + t.requests.map(j =>
            `• ${esc(j.hostname || j.ip || "")} (${esc(j.ip || "")}, ${esc(j.mac || "")}${j.os ? ", " + esc(j.os) : ""}) — ` +
            `${STATUS[j.status]}, ${F.dateTime(j.at * 1000)}`).join("<br>")));
        }
        const revoke = new qx.ui.form.Button("Kodu iptal et").set({ allowGrowX: false, toolTipText: "Bu komut artık betik çekemez" });
        revoke.addListener("execute", async () => {
          await ankamon.io.Api.post("/enroll/revoke", { code: t.code });
          this.__load(true);
        });
        box.add(revoke);
        body.add(box);
      });
    }
  }
});
