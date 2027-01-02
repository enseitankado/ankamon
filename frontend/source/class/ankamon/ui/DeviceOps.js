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
 * Cihaz işlemleri (tek ya da çoklu): web terminal, kapatma, uyandırma (WoL), hazır işlem + serbest komut
 * (run — tek pencerede birleşik). Hem Cihazlar grid'i hem de sol ağaçtaki sağ menüler buradan çağırır.
 * Her işlem yetki ister; kullanıcıda yoksa düğme/menü zaten eklenmez, sunucu da ayrıca denetler.
 */
qx.Class.define("ankamon.ui.DeviceOps", {
  type: "static",

  statics: {
    /**
     * Cihaz ekle (device null) / Düzenle. Düzenle artık Cihaz ayrıntıları penceresi (kullanıcı isteği 2026-11-09):
     * cihazın ağ envanteri satırı + "Cihaz" sekmesinde cihaza özel alanlar (bkz. ui.network.DeviceWindow, deviceForm).
     * Cihazlar'ın ve Bakım ▸ Ahenk'in sağ menüsündeki "Düzenle" buradan geçer (tek kaynak). Verilen satırda kayıt
     * alanları yoksa (ör. Ahenk grid'i) cihaz /api/devices/{id}'den okunur.
     * @param device {Map|null} @param onSaved {Function?} kayıttan sonra (grid'i tazelemek için) @param user {Map?}
     */
    async editDevice(device, onSaved, user = null) {
      if (device && device.id) {
        ankamon.ui.network.DeviceWindow.open({ device, onSaved, user });
        return;
      }
      const win = ankamon.ui.Dialog.window("Varlık ekle", 460);   // eski adı «Cihaz ekle» (kullanıcı isteği 2026-12-21)
      const fields = this.deviceForm(null);
      fields.form.softPlaceholders(); // örnek değerler ("ör. A Blok…", "de:ad:…") girilmiş değer sanılmasın
      win.add(fields.form);
      const cancel = new qx.ui.form.Button("Vazgeç");
      const save = new qx.ui.form.Button("Kaydet");
      cancel.addListener("execute", () => win.close());
      save.addListener("execute", async () => {
        const values = fields.read();
        if (!values) {
          return;
        }
        try {
          await ankamon.io.Api.post("/devices", values);
          win.close();
          if (onSaved) {
            onSaved();
          }
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        }
      });
      ankamon.ui.Dialog.buttons(win, [cancel, save]);
      win.open();
    },

    /**
     * Cihaz kaydının düzenlenebilir alanları (devices tablosu, PATCH /api/devices/{id}) — TEK liste: Cihaz ekle penceresi
     * ve Cihaz ayrıntıları ▸ Cihaz sekmesi buradan kurulur; cihaza yeni düzenlenebilir alan eklenince ikisinde de
     * kendiliğinden görünür (kullanıcı isteği 2026-11-09).
     * @param device {Map|null} null: yeni cihaz (takma ad ve kablolu MAC zorunlu)
     * @param opts {Map?} {noLabel: true} — takma ad alanı yok (Cihaz ayrıntıları'nda tek takma ad Genel sekmesinde);
     *   {noLocation: true} — fiziksel konum alanı yok (aynı nedenle Genel sekmesinde);
     *   {form: Form} — alanlar yeni form yerine bu formun altına eklenir (Cihaz ayrıntıları ▸ Genel: tek hizalı liste; kullanıcı
     *   isteği 2026-12-15); {noNotes: true} — Not alanı yok (başka formda)
     * @return {Map} {form, read(), keys} — read(): doğrulanmış değerler ya da (hata gösterilip) null; keys: bu işlevin eklediği alanlar
     */
    deviceForm(device, opts = {}) {
      const form = opts.form || new ankamon.ui.Form();
      const keys = [];
      const adding = !device;
      device = device || { monitor_enabled: true, exporter_port: 9100 };
      // Yeni cihazda takma ad ve kablolu MAC zorunlu (bkz. DevicesApi::create): kablolu MAC cihazı ağ taramasında
      // bulur (IP girilmezse oradan dolar), uzaktan uyandırmayı sağlar. Kablosuz MAC (Wi-Fi kartı) isteğe bağlı —
      // cihaz Wi-Fi'ye bağlanınca oturum yoklaması kendiliğinden doldurur. Bilgisayar adı elle girilmez — cihazın
      // loglarından ve donanım bilgisinden öğrenilir.
      const mark = adding ? " *" : "";
      if (!opts.noLabel) {
        form.text("label", "Takma ad" + mark, device.label, "ör. A Blok 2. Derslik");
        keys.push("label");
      }
      if (!opts.noLocation) {
        // Fiziksel konum: Tesis Envanteri kodu (il.ilçe.tesis.bina.kat.salon) ya da serbest metin, hazır değer listeli.
        keys.push("location");
        form.addField("location", ankamon.ui.network.PhysicalLocation.LABEL, ankamon.ui.network.PhysicalLocation.field(device.location));
      }
      // opts.noAddresses (kayıtlı cihaz, Cihaz ayrıntıları — kullanıcı isteği 2026-12-03): IP/MAC kutuları yok; salt okunurdular,
      // pencerenin bilgi tablosunda kopyala düğmeli satır olarak gösterilir.
      const addresses = adding || !opts.noAddresses;
      if (addresses) {
        keys.push("ip", "mac", "wifi_mac");
        form.text("ip", "IP adresi", device.ip).setToolTipText(
          "Cihazın bilinen adresi. Ağ taraması cihazın MAC'ini başka adreste görürse ya da cihaz yeni adresinden log " +
          "gönderirse kendiliğinden güncellenir.");
        form.text("mac", "Kablolu MAC" + mark, device.mac, "de:ad:de:ad:de:ad").setToolTipText(
          "Kablolu ağ kartının MAC adresi: iki nokta üst üste ile ayrılmış altı onaltılık çift (ör. de:ad:de:ad:de:ad). " +
          "Uzaktan uyandırma ve ağ taramasında cihazı bulmak için kullanılır.");
        form.text("wifi_mac", "Kablosuz MAC", device.wifi_mac, "de:ad:de:ad:de:ad").setToolTipText(
          "Wi-Fi kartının kalıcı (fabrika) MAC adresi — isteğe bağlı. Cihaz açıkken Ankamon karttan okuyup kendiliğinden " +
          "doldurur. Cihaz Wi-Fi ile bağlıyken ağ taramasında tanınmasını sağlar; uzaktan uyandırma kablolu MAC ile yapılır.");
      }
      // Sıra (kullanıcı isteği 2026-12-15): «Sensör verisi toplansın» sensör portundan önce.
      form.check("monitor_enabled", "Sensör verisi toplansın", device.monitor_enabled !== false)
        .setToolTipText("Sensör verisi bilgisayar ağda ulaşılabilir olduğunda toplanır.");
      form.text("exporter_port", "Sensör portu", String(device.exporter_port ?? 9100));
      keys.push("monitor_enabled", "exporter_port", "os_family");
      // İşletim sistemi (kullanıcı isteği 2026-11-12): sağ menü / araç çubuğu / Komut çalıştır işlevleri buna göre seçilir
      // (platforms/README.md). Boş = kendiliğinden (SSH bilgisi, yoksa ağ taraması tahmini).
      const P = ankamon.ui.devices.Platforms;
      const detected = device.id ? ` — şu an: ${P.describe(Object.assign({}, device, device.os_source === "manual" ? { os_source: null } : {}))}` : "";
      form.select("os_family", "İşletim sistemi", [{ value: "", label: "Kendiliğinden" + (device.os_source !== "manual" ? detected : "") }]
        .concat((P.catalog().family_order || ["linux"]).map(f => ({ value: f, label: P.label(f) }))), device.os_family_manual || "")
        .setToolTipText("Cihazın işletim sistemi ailesi: işlevler (ekran, kilit, komut, kapat…) bu sisteme göre uygulanır; " +
          "sistemde uygulaması olmayan işlev bu cihazda devre dışı olur. Kendiliğinden: uzaktan yönetim bağlantısıyla toplanan bilgi, yoksa ağ taraması tahmini.");
      // Kayıtlı cihazda IP ve MAC'ler SALT OKUNUR (kullanıcı isteği 2026-11-11): ağ taramasından / cihazın kendisinden
      // öğrenilir; Kaydet bunları göndermez (pencere açıkken tarayıcının güncellediği değer eskisiyle ezilmesin).
      const locked = adding || !addresses ? [] : ["ip", "mac", "wifi_mac"];
      locked.forEach(key => form.getField(key).set({ readOnly: true }));
      // "Bu bir akıllı tahtadır" işareti formdan kalktı (kullanıcı isteği 2026-11-10: varlık türü seçilebiliyor) — Genel ▸
      // Varlık türü "Akıllı tahta" seçilince devices.smart_board da işaretlenir (bkz. ui.network.DeviceWindow / DeviceBulkEdit).
      if (!opts.noNotes) {
        form.addField("notes", "Not", new qx.ui.form.TextArea(device.notes || "").set({ wrap: true, autoSize: true, minimalLineHeight: 3 }));
        keys.push("notes");
      }
      const read = () => {
        const all = form.values();
        const values = {};
        keys.filter(key => key in all).forEach(key => (values[key] = all[key]));
        locked.forEach(key => delete values[key]);
        values.exporter_port = parseInt(values.exporter_port, 10) || 0;
        if (adding && (!values.label || !values.mac)) {
          ankamon.ui.Dialog.error("Takma ad ve kablolu MAC adresi zorunlu.");
          return null;
        }
        if (values.mac && !ankamon.page.Devices.MAC_RE.test(values.mac)) {
          ankamon.ui.Dialog.error("Kablolu MAC adresi de:ad:de:ad:de:ad biçiminde olmalı.");
          return null;
        }
        if (values.wifi_mac && !ankamon.page.Devices.MAC_RE.test(values.wifi_mac)) {
          ankamon.ui.Dialog.error("Kablosuz MAC adresi de:ad:de:ad:de:ad biçiminde olmalı.");
          return null;
        }
        return values;
      };
      return { form, read, keys };
    },

    /**
     * Cihaz Pardus ETAP mı (işletim sistemi adından — facts.os_name). ETAP'a özgü görünür ayrıntılar (etapadmin yönetici
     * hesabı, açılışta parola sıfırlama, PIN/QR girişi) yalnız seçimde ETAP cihaz varken gösterilir: başka bir Linux
     * dağıtımında kullanıcı bu farkı görmez (kullanıcı isteği 2026-12-07).
     */
    isEtap(device) {
      return /etap/i.test((device && (device.os_name || (device.facts || {}).os_name)) || "");
    },

    /** @return {Boolean} cihazlardan en az biri Pardus ETAP mı (bkz. isEtap). */
    etapIn(devices) {
      return (devices || []).some(d => this.isEtap(d));
    },

    /** Cihazda açılışta parola sıfırlama servisi uyarısı (yalnız Pardus ETAP): parola kutusunun yanındaki kısa not ve ipucu. */
    BOOT_WIPE_NOTE: "⚠ Açılışta sıfırlanabilir",
    BOOT_WIPE_HINT: "Cihazda açılışta parola sıfırlama servisi etkinse etapadmin dışındaki hesapların parolası her açılışta " +
      "rastgele bir değerle değişir: bu parola yalnız bir sonraki açılışa kadar geçerli olur, sonrasında giriş EBA-QR, PIN " +
      "ya da USB ile yapılır. Servis cihazda etkinse işlem çıktısı da bunu söyler.",

    /** Cihazın ekranı güç tasarrufunda mı (uykuda; bkz. 025_device_display_state.sql). */
    isScreenAsleep(device) {
      return !!device.online && ["Off", "Standby", "Suspend"].includes(device.display_state);
    },

    /**
     * ETAP'ın kuralıyla tam addan kullanıcı adı (bkz. actions/user-add gen_username): Türkçe harfler sadeleşir, küçük
     * harf, boşluk atılır, en çok 31 karakter. Kutu salt okunur olduğundan kuralın kabul etmeyeceği karakterler de atılır.
     */
    etapUsername(fullName) {
      const map = { "İ": "i", "I": "i", "ı": "i", "Ç": "c", "ç": "c", "Ğ": "g", "ğ": "g", "Ö": "o", "ö": "o", "Ş": "s", "ş": "s", "Ü": "u", "ü": "u" };
      return String(fullName || "")
        .replace(/[İIıÇçĞğÖöŞşÜü]/g, c => map[c])
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, "")
        .replace(/^[^a-z_]+/, "")
        .slice(0, 31);
    },

    /**
     * Yeni sekme açmadan, uygulama içinde (büyütülebilir, küçültülebilir — bkz. ui.WindowDock) bir
     * pencerede iframe gösterir. webshell/webshellMulti ortak kullanır (bkz. screen()/filemanager() ile
     * aynı Grow+Iframe deseni; buradaki fark üstteki yazı boyutu çubuğu).
     * @return {Map} {win, frame}
     */
    __terminalWindow(caption, url, devices) {
      const root = qx.core.Init.getApplication().getRoot();
      const bounds = root.getBounds() || { width: 1024, height: 700 };
      const win = new qx.ui.window.Window(caption).set({
        contentPadding: 0,
        layout: new qx.ui.layout.VBox(),
        width: Math.min(1024, bounds.width - 40),
        height: Math.min(640, bounds.height - 40)
      });
      // Yazı boyutu (kullanıcı isteği): seçim tarayıcıda kalıcı, açılışta URL'yle (webssh ?fontsize=;
      // çoklu terminal bölmeleri localStorage'dan okur — bkz. multishell/index.html) uygulanır, sonra
      // A−/A+ ile CANLI değişir (oturum kopmaz — bkz. docker/rootfs/webssh-fontsize-patch.py).
      let size = this.__terminalFontSize();
      if (url.startsWith("/webshell/") || url.startsWith("/hostshell/")) {
        url += "&fontsize=" + size;
      }
      const frame = new qx.ui.embed.Iframe(url);
      const sizeLabel = new qx.ui.basic.Label(size + " px").set({ alignY: "middle", minWidth: 40, textAlign: "center" });
      const apply = w => {
        try {
          if (w.wssh && w.wssh.set_fontsize) {
            w.wssh.set_fontsize(size);
          }
          for (let i = 0; i < w.frames.length; i++) {
            apply(w.frames[i]); // çoklu terminal: her bölme ayrı bir webssh iframe'i
          }
        } catch (e) {
          // erişilemeyen çerçeve — atla
        }
      };
      const step = delta => {
        size = Math.max(8, Math.min(32, size + delta));
        sizeLabel.setValue(size + " px");
        try {
          localStorage.setItem("ankamon.webshell.fontSize", String(size));
        } catch (e) {
          // sorun değil — yalnız kalıcılık kaybolur.
        }
        const el = frame.getContentElement().getDomElement();
        if (el && el.contentWindow) {
          apply(el.contentWindow);
        }
      };
      const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(4).set({ alignY: "middle" })).set({ padding: [3, 8] });
      const sizeCaption = new qx.ui.basic.Label("Yazı boyutu:").set({ alignY: "middle" });
      bar.add(sizeCaption);
      [["A−", -1, "Yazıyı küçült"], [null], ["A+", 1, "Yazıyı büyüt"]].forEach(([text, delta, tip]) => {
        if (!text) {
          bar.add(sizeLabel);
          return;
        }
        const btn = new qx.ui.form.Button(text).set({ padding: [1, 8], toolTipText: tip });
        btn.addListener("execute", () => step(delta));
        bar.add(btn);
      });
      // Hazır komutlar (kullanıcı isteği 2026-11-23): seçilen işlem terminale yazılıp çalıştırılır; çoklu terminalde
      // her panoya kendi cihazının komutu gider (bkz. ui.ssh.TerminalActions).
      const actionsBtn = devices && devices.length ? ankamon.ui.ssh.TerminalActions.button(devices, frame) : null;
      if (actionsBtn) {
        bar.addAt(actionsBtn, 0);
        bar.addAt(new qx.ui.core.Spacer(12), 1);
      }
      // Kopyala / Yapıştır (kullanıcı isteği 2026-11-27): yazı boyutu düğmelerinin hemen önünde; terminalde sağ tık
      // menüsü de aynı işleri yapar (bkz. ui.ssh.TerminalClipboard).
      ankamon.ui.ssh.TerminalClipboard.install(win, bar, bar.indexOf(sizeCaption), frame);
      win.add(bar);
      win.add(frame, { flex: 1 });
      win.addListener("close", () => {
        if (actionsBtn && actionsBtn.getMenu()) {
          actionsBtn.getMenu().destroy(); // menü köke bağlıdır, pencereyle birlikte gitmez
        }
        frame.setSource("about:blank");
        win.destroy();
      });
      win.addListenerOnce("appear", () => win.center());
      win.setUserData("ankamon.live", "terminal"); // sayfadan ayrılınca kopacak iş (ui.desktop.Mode.liveWork)
      if (devices && devices.length) {
        win.setUserData("ankamon.restore", { t: "terminal", ids: devices.map(d => d.id), caption });
      }
      root.add(win);
      win.open();
      return { win, frame };
    },

    /** Web terminal yazı boyutu (px): kayıtlı seçim ya da xterm varsayılanı 15. */
    __terminalFontSize() {
      try {
        const v = parseInt(localStorage.getItem("ankamon.webshell.fontSize"), 10);
        if (v >= 8 && v <= 32) {
          return v;
        }
      } catch (e) {
        // localStorage erişilemiyor — varsayılana düş.
      }
      return 15;
    },

    /**
     * Komut istemi: Ankamon'u çalıştıran ana makineye (konteynerin dışına) SSH kabuğu — yalnız sistem sahibi ankamon
     * (kullanıcı isteği 2026-12-15; pencerede açılır 2026-12-17). Bağlantıyı sunucu kurar (/hostshell/ → webssh; anahtar
     * tarayıcıya hiç gelmez, bkz. HostShellApi, install.sh).
     */
    async hostShell() {
      try {
        const c = await ankamon.io.Api.post("/system/host-shell", {}); // kurulu değilse 409 → neden iletisi
        // Kullanıcı adı yalnız webssh formunu doldurur; gerçek değeri sunucu belirler (webssh-hostshell-patch.py).
        const url = "/hostshell/?hostname=127.0.0.1&port=" + c.port + "&username=" + encodeURIComponent(c.user) +
          "&title=" + encodeURIComponent("Sunucu");
        this.__terminalWindow("Komut istemi — sunucu", url);
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    /** @param device {Map} en az {id, label|hostname|ip} */
    async webshell(device) {
      try {
        const c = await ankamon.io.Api.get("/devices/" + device.id + "/shell");
        const name = device.label || device.hostname || device.ip;
        const url = "/webshell/?hostname=" + encodeURIComponent(c.hostname) +
          "&port=" + c.port + "&username=" + encodeURIComponent(c.username) +
          "&password=" + encodeURIComponent(c.password) + "&title=" + encodeURIComponent(name);
        this.__terminalWindow("Web terminal — " + name, url, [device]);
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    /**
     * Yönetilemeyen (çevrim içi, «Yönetilebilir: Hayır») cihazda web terminali: kullanıcı adı ve parola sorulur (kullanıcı isteği
     * 2026-12-29 — bkz. ui.ssh.ManualLogin). Giriş olmazsa pencere nedeniyle yeniden açılır. «Hazır komutlar» düğmesi yoktur: o
     * komutlar yönetici hesabını varsayar, bir kısmı da görev olarak çalışır.
     */
    async webshellManual(device) {
      const M = ankamon.ui.ssh.ManualLogin;
      const name = device.label || device.hostname || device.ip;
      let problem = null;
      for (;;) {
        const login = await M.ask(device, problem);
        if (!login) {
          return;
        }
        let c;
        try {
          c = await ankamon.io.Api.post("/devices/" + device.id + "/shell",
            { username: login.username, accept_new_identity: login.acceptIdentity });
        } catch (e) {
          ankamon.ui.Dialog.error(e);
          return;
        }
        const { win, frame } = this.__terminalWindow("Web terminal — " + name, M.url(c, login.password, name), null);
        problem = await M.watch(frame);
        if (!problem) {
          return;
        }
        win.close();
      }
    },

    /**
     * Yönetilemeyen TEK cihaz seçiliyken «Komut çalıştır ▸ Web terminal…» (kullanıcı isteği 2026-12-29); uygun değilse null. Cihaz
     * menüsü, istemci olmayan varlıkların menüsü (passiveMenu) ve ikisinden türeyen araç çubuğunun Komut düğmesi kullanır.
     * @param device {Map} seçimdeki cihaz  @param total {Integer} işaretli cihaz ve varlıkların tamamı (bkz. selectionTargets)
     */
    manualShellGroup(device, user, total) {
      if (total !== 1 || !ankamon.ui.ssh.ManualLogin.usable(device, user)) {
        return null;
      }
      const ICON = ankamon.ui.Shell.ICON;
      const item = this.menuButton(ICON.webshell, "Web terminal…", () => this.webshellManual(device));
      item.setUserData("ankamon.menuKey", "Web terminal");
      item.setToolTipText("Ankamon bu cihazı yönetemiyor: cihazdaki bir hesabın kullanıcı adı ve parolası sorulur.");
      const commands = new qx.ui.menu.Menu();
      commands.add(item);
      return this.menuButton(ICON.run, "Komut çalıştır", null, commands);
    },

    /**
     * İşaretli satırlardan menünün ve araç çubuğunun alacakları: istemciler + istemci olmayan varlıkların işe yarayanları
     * (uyandırılabilecekler; tek başına seçiliyse elle girişle terminali açılabilen).
     * @param managed {Array} işaretli istemciler  @param passive {Array} işaretli istemci olmayan varlıklar
     * @return {Array} dizinin `total` alanı, dışarıda bırakılanlar dahil işaretlilerin sayısıdır: tek seçim isteyen iş ona bakar
     */
    selectionTargets(managed, passive, user) {
      const total = managed.length + passive.length;
      const power = user.is_admin || user.features.includes("power");
      const out = managed.concat(passive.filter(b => (power && this.wakeable([b]).length > 0) ||
        (total === 1 && ankamon.ui.ssh.ManualLogin.usable(b, user))));
      out.total = total;
      return out;
    },

    /**
     * Dosya yöneticisini (FileBrowser Quantum, SFTP, root) uygulama içinde büyük bir pencerede
     * açar (yeni sekme yerine — bkz. screen() ile aynı iframe/Window deseni). Açılış köprüsü
     * (/filemanager-open/) önce cihazı bu makineye bağlar (sshfs), sonra gezinmeye başlar.
     * @param device {Map} en az {id, label|hostname|ip}
     * @param path {String?} cihazdaki bu dizinde açılır ("/media/ali/USB", "E:" — disk ve USB simgeleri, bkz. iconMessage);
     *   verilmezse /home'da
     */
    async filemanager(device, path = null) {
      let c;
      try {
        c = await ankamon.io.Api.get("/devices/" + device.id + "/filemanager");
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      const name = device.label || device.hostname || device.ip;
      // Kimlik bilgisi URL'ye konmaz (API de döndürmez): bağlama köprüsü onu kendisi okur.
      const url = "/filemanager-open/?device=" + c.device +
        "&hostname=" + encodeURIComponent(c.hostname) + "&title=" + encodeURIComponent(name) +
        (path ? "&path=" + encodeURIComponent(path) : "") +
        // Dosya yöneticisi Ankamon'un geçerli dilinde açılır (kullanıcı isteği 2026-12-21; bkz. filemanager-open syncPrefs).
        "&lang=" + encodeURIComponent(qx.locale.Manager.getInstance().getLanguage() || "tr");

      const root = qx.core.Init.getApplication().getRoot();
      const bounds = root.getBounds() || { width: 1024, height: 700 };
      const win = new qx.ui.window.Window("Dosya yöneticisi — " + name).set({
        contentPadding: 0,
        layout: new qx.ui.layout.Grow(),
        width: Math.min(1200, bounds.width - 40),
        height: Math.min(800, bounds.height - 40)
      });
      const frame = new qx.ui.embed.Iframe(url);
      win.add(frame);
      win.addListener("close", () => {
        frame.setSource("about:blank"); // sshfs bağlantısı boşta kalınca kendi zaman aşımıyla çözülür
        win.destroy();
      });
      win.addListenerOnce("appear", () => win.center());
      root.add(win);
      win.open();
    },

    /**
     * Diskin dosya yöneticisinde açılabilen (bağlı) bölümleri: [{path, label}]. Açılış bölümleri (/boot, /boot/efi) dosya bakılacak
     * yer değildir: başka bağlı bölüm varken menüyü kalabalıklaştırmasın.
     * @param disk {Map} devices.netifs disks/usb öğesi (worker executor/netif.py)
     */
    diskMounts(disk) {
      const mounted = (disk.parts || []).filter(p => p.mount && p.mount !== "[SWAP]");
      const useful = mounted.filter(p => !/^\/boot(\/|$)/.test(p.mount));
      return (useful.length ? useful : mounted)
        .map(p => ({ path: p.mount, label: [p.label, disk.model, p.mount].filter(Boolean).join(" — ") }));
    },

    /** Dosya yöneticisi maddesi ve alt menüsündeki disklerin simgeleri («Ankamon Simge» yazı tipinden). */
    DISK_ICON: "⛁",

    /** Diski dosya yöneticisinde açamamanın nedeni (kapalı maddenin ipucu). */
    DISK_NOT_MOUNTED: "Disk bağlı değil; dosya yöneticisinde açılamaz",

    /**
     * Araç çubuğunda Dosyalar ▸ Dosya yöneticisi alt menüsü (kullanıcı isteği 2026-12-28; yalnız TEK cihaz seçiliyken): başta
     * kullanıcı dizinleri (eski davranış), altında cihazın sabit diskleri, sonra harici (USB) diskleri. Disk maddesi dosya
     * yöneticisini o diskin dizininde açar; bağlı bölümü olmayan disk listede kalır ama kapalıdır.
     * @return {qx.ui.menu.Menu|null} disk bilgisi yoksa null (madde alt menüsüz kalır)
     */
    filemanagerMenu(device) {
      const net = device.netifs || {};
      const groups = [[net.disks || [], "Sabit"], [net.usb || [], "Harici"]].filter(([disks]) => disks.length);
      if (!groups.length) {
        return null;
      }
      const menu = new qx.ui.menu.Menu();
      const home = this.menuButton(ankamon.ui.Shell.ICON.filemanager, "Kullanıcı dizinleri", () => this.filemanager(device));
      home.setUserData("ankamon.defaultItem", true); // çoklu seçimde "her cihazda aç" bunu çalıştırır (ActionBar.__runEach)
      menu.add(home);
      groups.forEach(([disks, kind]) => {
        menu.add(new qx.ui.menu.Separator());
        disks.forEach(disk => {
          const mounts = this.diskMounts(disk);
          (mounts.length ? mounts : [null]).forEach(m => {
            const name = m ? m.label : ankamon.ui.devices.DiskIconMenu.label(disk) + " — bağlı değil";
            const item = this.menuButton(this.DISK_ICON, `${kind}: ${name}`, m ? () => this.filemanager(device, m.path) : null);
            if (!m) {
              item.set({ enabled: false, toolTipText: this.DISK_NOT_MOUNTED, showToolTipWhenDisabled: true });
            }
            menu.add(item);
          });
        });
      });
      return menu;
    },

    /** Ekran sayfasının alt barındaki simgelere çift tıklama iletileri (bkz. iconMessage). */
    ICON_MESSAGES: ["tm-disk", "tm-wifi", "tm-rbk", "tm-ready-command", "tm-sensor-setup"],

    /** Wi-Fi simgesine çift tıklamayla çalışan hazır komut (actions/wifi-on). */
    WIFI_ON_ACTION: "wifi-on",

    /**
     * Wi-Fi simgesine çift tıklamanın «Wi-Fi'yi aç» hazır komutunu çalıştırabileceği işletim sistemi aileleri; hazır komut yetkisi yoksa boş.
     * Komutun kendisi tıklanınca katalogdan denetlenir (Windows'ta böyle bir hazır komut yok).
     */
    wifiOnFamilies(user) {
      return user && (user.is_admin || (user.features || []).includes("actions")) ? ["linux"] : [];
    },

    /**
     * Ekran sayfasının alt barındaki simgeye çift tıklama (kullanıcı isteği 2026-12-21, 2026-12-27). Disk ve USB: diskin dizini dosya
     * yöneticisinde; birden çok bağlı bölüm varsa menüden seçilir, açılabilecek bölüm yoksa nedeni söylenir. Wi-Fi: «Wi-Fi'yi aç» hazır komutu, çıktı penceresi açılmaz, sonucu
     * bildirim söyler. Eklenti simgeleri (ör. mic/cam) "tm-exticon" olarak gelir ve "screen.iconMessage" kancasına gider (bkz.
     * ext.Extensions).
     * @param data {Map} sayfanın iletisi {type: ICON_MESSAGES öğesi, disk: disk adı (tm-disk), x, y}
     * @param frameEl {Element} iletiyi gönderen iframe (menünün konumu için)
     */
    iconMessage(data, device, user, frameEl) {
      const can = key => !!user && (user.is_admin || user.features.includes(key));
      if (!device || !device.online) {
        return;
      }
      if (data.type === "tm-ready-command") {
        // Kutucuktaki bağlantı (kullanıcı isteği 2026-12-28): cihazın istediği hazır komut Komut çalıştır penceresinde seçili gelir.
        if (can("actions")) {
          this.run([device], user, String(data.action || ""));
        } else {
          ankamon.ui.Dialog.alert("Hazır komut çalıştırma yetkiniz yok; yöneticinizden bu bilgisayarda «Windows 7 uyumluluk paketini kur» " +
            "hazır komutunu çalıştırmasını isteyin.", "Hazır komut gerekli");
        }
        return;
      }
      if (data.type === "tm-sensor-setup") {
        // Alt bardaki «Sensör izleme kurulu değil» yazısı (kullanıcı isteği 2026-12-30).
        ankamon.ui.devices.SensorSetupNotice.open(device, user);
        return;
      }
      if (data.type === "tm-rbk") {
        // Taşınabilir disk yedekleme simgesi: Yedekle/Geri al penceresi Taşınabilir Disk sekmesiyle (kullanıcı isteği 2026-12-22).
        if (can("devices.removable_backup")) {
          ankamon.ui.homebackup.Window.open([device], user, "Taşınabilir Disk");
        }
        return;
      }
      if (data.type === "tm-wifi") {
        if (this.wifiOnFamilies(user).includes(ankamon.ui.devices.Platforms.familyOf(device))) {
          this.toastJob({ type: "action", action: this.WIFI_ON_ACTION, device_ids: [device.id], values: {} }, "Wi-Fi'yi aç",
            "Wi-Fi'yi açma komutu gönderildi", { devices: [device], done: "Wi-Fi açık" });
        }
        return;
      }
      if (!can("filemanager")) {
        return;
      }
      const net = device.netifs || {};
      const disk = [...(net.disks || []), ...(net.usb || [])].find(d => d.name === data.disk);
      if (!disk) {
        // Disk verisi güncel değil (ör. cihazda oturum kapandı): kullanıcı dizinlerini aç (kullanıcı isteği 2027-01-02)
        this.filemanager(device);
        return;
      }
      const mounts = this.diskMounts(disk);
      if (!mounts.length) {
        ankamon.ui.devices.DiskIconMenu.showNoFiles(device, disk, user);
        return;
      }
      if (mounts.length === 1) {
        this.filemanager(device, mounts[0].path);
        return;
      }
      const menu = new qx.ui.menu.Menu();
      mounts.forEach(m => {
        const item = new qx.ui.menu.Button(m.label);
        item.addListener("execute", () => this.filemanager(device, m.path));
        menu.add(item);
      });
      menu.addListener("disappear", () => qx.event.Timer.once(() => menu.destroy(), null, 0));
      const rect = frameEl.getBoundingClientRect();
      menu.openAtPoint({ left: Math.round(rect.left + data.x), top: Math.round(rect.top + data.y) });
    },

    /**
     * Cihazın canlı ekranını (salt izleme) yeniden boyutlanabilir, büyütülebilir bir pencerede gösterir;
     * pencere içindeki sayfa ayrıca tarayıcı tam ekranına geçebilir. Birden fazla cihaz verilirse aynı
     * pencerede düşük kaliteli önizleme kutucukları (q=thumb) açılır. Görüntü /screen/ sayfasından
     * (noVNC) gelir; cihaz listesi URL fragmanında taşınır. Pencere kapanınca akış(lar) ve cihazdaki
     * x11vnc biter.
     * Kullanıcının "screen.control" yetkisi varsa sayfada "🖱 Müdahale" düğmesi çıkar (fare/klavye ile
     * yönetim); sunucu (ekran köprüsü) bu yetkiyi ayrıca oturumdan denetler.
     * @param devices {Array} [{id, label|hostname|ip}]
     * @param user {Map?} oturum sahibi
     * @param manage {Boolean?} "Ekranı yönet" kipi (tek cihaz)
     * Tek cihazlık pencere cihaz başına BİR tane açılır (kullanıcı isteği): aynı cihazın penceresi zaten
     * açıksa yenisi açılmaz, o öne getirilir ("Ekranı yönet" istenmişse izleme penceresi yönetim kipiyle
     * değiştirilir). Açık pencereler SCREEN_WINDOWS iletisiyle duyurulur — Ekranlar sekmesi o cihazın
     * önizlemesini durdurup "Ayrı pencerede izleniyor" yazar (bkz. Devices.js, screen/index.html "tm-popped").
     * Pencerenin qx başlık çubuğu yoktur (kullanıcı isteği 2026-12-10): kapatma düğmesi görüntünün üstündeki koyu barın sağ
     * ucunda (sayfa "tm-close"), pencere koyu barlardan — müdahale kapalıyken görüntünün kendisinden de — sürüklenir (sayfa
     * "tm-drag", bkz. __screenDrag). Başlık (caption) veri olarak kalır: alt çubuk şeridi, Pencereler menüsü ve türe göre
     * gruplama ("Ekran — …") onu okur. Görüntünün çevresinde koyu ince çerçeve: kenarlardan ve köşelerden rahat boyutlandırma
     * (iframe'in üstüne gelen işaretçi qx'e ulaşmaz — bkz. ui.WindowResizeGrip); büyütülünce çerçeve kalkar.
     */
    screen(devices, user, manage = false) {
      const list = devices.map(b => ({ id: b.id, name: b.label || b.hostname || b.ip || "#" + b.id, locks: b.input_locks || [],
        // İşletim sistemi ailesi: müdahale bandı (fare/dokunmatik kilidi) yalnız Linux cihazda (bkz. screen/index.html setControl).
        os_family: b.os_family || null,
        session: b.session_username || "", bootAt: b.boot_at || null, sound: ankamon.ui.devices.SoundControl.state(b),
        soundTip: ankamon.ui.devices.SoundControl.tip(b),
        // Alt bar (tek cihaz penceresi): ağ/Wi-Fi/USB simgeleri hemen; sensör verisi ilk tazelemede (syncScreenLocks).
        online: b.online, sensorSetup: b.sensor_setup || null, hwHint: ankamon.ui.network.HardwareColumns.tileHints(b.facts), net: b.online ? b.netifs || null : null, rbk: b.removable_backup ? ankamon.ui.homebackup.RemovablePanel.describe(b.removable_backup) : null,
        // Başlıktaki giriş kilidi ve ses aktarımı düğmeleri yalnız işlevin tanımlı olduğu ailede (Windows'ta ekran izlenir ama
        // bunlar yok — kullanıcı isteği 2026-12-09; bkz. platforms/catalog.json input_lock, sound_control).
        caps: { input: ankamon.ui.devices.Platforms.supports("Klavyeyi kilitle", ankamon.ui.devices.Platforms.familyOf(b)),
          audio: ankamon.ui.devices.Platforms.supports("Cihazın sesini bu bilgisayara aktar", ankamon.ui.devices.Platforms.familyOf(b)) } }));
      if (!list.length) {
        return;
      }
      // Ekran izleme onayı (KVKK) olmadan ekran penceresi de açılmaz, onay bölümüne gidilir (kullanıcı isteği 2026-12-22/23; sunucu da
      // reddeder).
      if (!ankamon.ui.devices.EkranIzlemeKvkk.require(user)) {
        return;
      }
      const control = !!user && (user.is_admin || user.features.includes("screen.control"));
      // manage ("Ekranı yönet"): tek cihaz, sayfa doğrudan müdahale (fare/klavye) kipinde açılır.
      manage = manage && control && list.length === 1;
      const single = list.length === 1 ? list[0].id : null;
      const open = single !== null && this.__screenWins.get(single);
      if (open) {
        if (!manage || open.manage) {
          open.win.open(); // görünür + öne
          if (manage) {
            open.win.maximize();
          }
          open.win.focus();
          return;
        }
        open.win.close(); // izleme → yönetim: aynı cihaza iki akış açık kalmasın
      }
      // input: başlıktaki klavye ve fare/dokunmatik kilidi düğmeleri. chat: sohbeti açık cihazlar yüksek çözünürlükte akar.
      const input = !!user && (user.is_admin || user.features.includes("screen.input"));
      // sound: başlıktaki ses simgesine basınca Yönet ▸ Ses kontrolü alt menüsü (bkz. ui.devices.SoundControl).
      const sound = !!user && (user.is_admin || user.features.includes("devices.sound"));
      // win: ayrı pencere kipi (kapatma düğmesi, Esc ve sürükleme sayfadan — bkz. screen/index.html spec.win).
      const spec = { devices: list, q: list.length > 1 ? "thumb" : "view", control, manage, input, sound,
        // Alt bardaki disk / USB / Wi-Fi / taşınabilir disk simgelerine çift tıklama (bkz. iconMessage). Eklenti bayrakları (ör.
        // mic/cam) aşağıda "screen.previewFlags" kancasıyla eklenir.
        files: !!user && (user.is_admin || user.features.includes("filemanager")),
        rbk: !!user && (user.is_admin || user.features.includes("devices.removable_backup")),
        disks: ankamon.ui.devices.DiskIconMenu.uses(user),
        wifi: this.wifiOnFamilies(user),
        chat: ankamon.ui.chat.Window.openIds(), win: true,
        accent: qx.theme.manager.Color.getInstance().resolve("primary") };   // eklentilerin başlıktaki simgeleri temanın renginde
      ankamon.ext.Extensions.handle("screen.previewFlags", spec, user);
      const hash = btoa(unescape(encodeURIComponent(JSON.stringify(spec))));
      const caption = list.length > 1 ? `Ekranlar (${list.length} cihaz)`
        : this.__screenCaption(manage, list[0].name, list[0].session);

      const root = qx.core.Init.getApplication().getRoot();
      const bounds = root.getBounds() || { width: 1024, height: 700 };
      const win = new qx.ui.window.Window(caption).set({
        contentPadding: 0,
        layout: new qx.ui.layout.Grow(),
        minWidth: 320,
        minHeight: 220,
        width: Math.min(1024, bounds.width - 40),
        height: Math.min(640, bounds.height - 40)
      });
      win.getChildControl("captionbar").exclude();
      // Serbest (büyütülmemiş) pencerede de görüntünün çevresinde çerçeve/boşluk yok (kullanıcı isteği 2026-12-11): temanın
      // pencere ve bölme süslemeleri kaldırılır; kenardan boyutlandırmayı ui.WindowResizeGrip'in saydam şeritleri sağlar.
      win.set({ decorator: null, padding: 0 });
      win.getChildControl("pane").set({ decorator: null, padding: 0, backgroundColor: this.SCREEN_PANE_COLOR });
      const frame = new qx.ui.embed.Iframe("/screen/#" + hash);
      frame.setDecorator(null); // temanın iframe kenarlığı da görüntünün çevresinde ince çerçeve çiziyordu
      // Sayfadaki "Tam ekran" (Fullscreen API) iframe içinden ancak bu izinle çalışır.
      frame.getContentElement().setAttribute("allowfullscreen", "true");
      frame.getContentElement().setAttribute("allow", "fullscreen");
      win.add(frame);
      // "🖱 Müdahale" büyütülmüş ya da el değmemiş pencerede tarayıcıda tam ekran olur (aşağıdaki "tm-expand"; ⛶ fiziksel ekranı
      // kaplar — sayfa kendi yapar, Fullscreen API); kullanıcı pencereyi taşıyıp/boyutlandırıp özel boyut verdiyse müdahale yerinde
      // açılır — sayfaya "tm-custom" ile bildirilir.
      const initial = { width: win.getWidth(), height: win.getHeight() };
      const announceCustom = () => this.__announceScreenCustom(win, frame, initial);
      ["maximize", "restore", "resize"].forEach(type => win.addListener(type, announceCustom));
      // "🖱 Müdahale" (kullanıcı isteği 2026-12-13): sayfa tarayıcıda tam ekran ister ("tm-expand") — pencere büyütülür, müdahale
      // bitince (sayfa on:false yollar) yalnız bizim büyuttüğümüz pencere eski boyutuna döner. ⛶ fiziksel ekranı sayfa kendisi kaplar.
      let maximizedByControl = false;
      let spread = false;
      let menu = null;
      const onMessage = e => {
        if (e.origin !== location.origin || !e.data || e.source !== frame.getWindow()) {
          return;
        }
        if (e.data.type === "tm-expand") {
          if (e.data.on && !win.isMaximized()) {
            win.maximize();
            maximizedByControl = true;
          } else if (!e.data.on && maximizedByControl) {
            maximizedByControl = false;
            win.restore();
          }
        } else if (e.data.type === "tm-spread") {
          // ⛶: üst belge tam ekran oldu, görüntü onu bütünüyle kaplar (bkz. screen/index.html toggleFullscreen).
          const dom = frame.getContentElement().getDomElement();
          spread = !!e.data.on;
          ankamon.ui.devices.ScreenFrame.spread(dom, spread);
        } else if (e.data.type === "tm-click") {
          qx.ui.menu.Manager.getInstance().hideAll();
        } else if (e.data.type === "tm-menu") {
          // Sağ tık (müdahale kapalıyken; tam ekranda da — kullanıcı isteği 2026-12-20): cihazın olağan sağ menüsü.
          const open = single !== null && this.__screenWins.get(single);
          const target = (open && open.device) || devices.find(b => b.id === e.data.id);
          const dom = frame.getContentElement().getDomElement();
          if (target && dom) {
            if (menu) {
              const old = menu;
              qx.event.Timer.once(() => old.destroy(), null, 0);
            }
            menu = ankamon.ui.devices.Platforms.decorate(this.managedDeviceMenuBody(target, user), [target]);
            const rect = dom.getBoundingClientRect();
            menu.openAtPoint({ left: Math.round(rect.left + e.data.x), top: Math.round(rect.top + e.data.y) });
          }
        } else if (e.data.type === "tm-details") {
          // Görüntüsü gelmeyen cihaza çift tıklama: Cihaz ayrıntıları (kullanıcı isteği 2026-12-27; Ekranlar kutucuğundaki gibi).
          const open = single !== null && this.__screenWins.get(single);
          const target = (open && open.device) || devices.find(b => b.id === e.data.id);
          if (target) {
            this.editDevice(target, null, user);
          }
        } else if (e.data.type === "tm-diskmenu") {
          // Alt bardaki disk/USB simgesine sağ tıklama: o diskin hazır komutları (kullanıcı isteği 2026-12-27).
          const open = single !== null && this.__screenWins.get(single);
          ankamon.ui.devices.DiskIconMenu.openAt((open && open.device) || devices.find(b => b.id === e.data.id), user,
            frame.getContentElement().getDomElement(), e.data);
        } else if (this.ICON_MESSAGES.includes(e.data.type)) {
          const open = single !== null && this.__screenWins.get(single);
          this.iconMessage(e.data, (open && open.device) || devices.find(b => b.id === e.data.id), user, frame.getContentElement().getDomElement());
        } else if (e.data.type === "tm-exticon") {
          // Eklenti kutucuk simgesine (ör. mic/cam) çift tıklama: eklenti kancası ele alır (bkz. ext.Extensions).
          const open = single !== null && this.__screenWins.get(single);
          ankamon.ext.Extensions.handle("screen.iconMessage", e.data, (open && open.device) || devices.find(b => b.id === e.data.id), user, frame.getContentElement().getDomElement());
        } else if (e.data.type === "tm-drag") {
          this.__screenDrag(win, e.data);
          if (e.data.phase === "end") {
            announceCustom();
          }
        } else if (e.data.type === "tm-screen-setup") {
          win.close(); // Ayarlar açılıyor (ui.devices.EkranIzlemeKvkk.listen): pencere önünü kapatmasın
        } else if (e.data.type === "tm-close" || e.data.type === "tm-esc") {
          win.close(); // Esc: sayfa yalnız müdahale kapalıyken ve tam ekran değilken iletir (açıkken tuş cihaza gider)
        } else if (e.data.type === "tm-inputlock" && input) {
          this.__toggleInputLock(e.data.id, e.data.device, e.data.lock, e.data.locks || [], frame);
        } else if (e.data.type === "tm-soundmenu" && sound) {
          const open = single !== null && this.__screenWins.get(single);
          const target = (open && open.device) || devices.find(b => b.id === e.data.id);
          if (target) {
            ankamon.ui.devices.SoundControl.openMenuAt([target], user, frame.getContentElement().getDomElement(), e.data.x, e.data.y);
          }
        }
      };
      window.addEventListener("message", onMessage);
      const onChat = () => {
        const target = frame.getWindow();
        if (target) {
          target.postMessage({ type: "tm-chat", ids: ankamon.ui.chat.Window.openIds() }, location.origin);
        }
      };
      qx.event.message.Bus.subscribe(ankamon.ui.chat.Window.CHANGED, onChat, this);
      win.addListener("close", () => {
        window.removeEventListener("message", onMessage);
        if (spread) {
          ankamon.ui.devices.ScreenFrame.spread(null, false);
        }
        if (menu) {
          menu.destroy();
        }
        qx.event.message.Bus.unsubscribe(ankamon.ui.chat.Window.CHANGED, onChat, this);
        // Son kare Ekranlar kutucuğuna geçer: kutucuk "Bağlanıyor…" göstermeden yeni akışını kurar (bkz. takeLastFrames).
        if (single !== null) {
          const shot = this.__captureFrame(frame);
          if (shot) {
            this.__lastFrames.set(single, shot);
          }
        }
        frame.setSource("about:blank"); // WebSocket'ler hemen kapansın (cihazdaki x11vnc de biter)
        if (single !== null && this.__screenWins.get(single)?.win === win) {
          this.__screenWins.delete(single);
          this.__announceScreenWindows();
        }
        win.destroy();
      });
      win.addListenerOnce("appear", () => {
        if (!win.isMaximized()) {
          win.center();
        }
      });
      win.setUserData("ankamon.live", "screen");
      win.setUserData("ankamon.restore", { t: "screen", ids: list.map(d => d.id), caption });
      // Masaüstünde küçültülen ya da örtülen ekran bir süre sonra duraklar (bkz. ui.desktop.Desktop.__pauseScreens).
      win.setUserData("ankamon.pause", paused => {
        const target = !win.isDisposed() && frame.getWindow();
        target && target.postMessage({ type: "tm-pause", paused }, location.origin);
      });
      root.add(win);
      win.open();
      if (manage) {
        win.maximize();
      }
      if (single !== null) {
        this.__screenWins.set(single, { win, manage, frame, name: list[0].name });
        this.__announceScreenWindows();
      }
    },

    /** Ekran penceresinin zemin rengi (sayfa yüklenene dek; koyu barlarla aynı). */
    SCREEN_PANE_COLOR: "#1f2630",

    /**
     * Sayfaya pencerenin kullanıcının verdiği özel boyutta/yerde olup olmadığını bildirir (bkz. screen/index.html winCustom):
     * büyütülmemiş ve ya açılış boyutundan farklı ya da sürüklenerek serbest bırakılmış.
     */
    __announceScreenCustom(win, frame, initial) {
      const target = !win.isDisposed() && frame.getWindow();
      if (target) {
        const custom = !win.isMaximized() && (!!win.getUserData("ankamon.screenCustom") ||
          win.getWidth() !== initial.width || win.getHeight() !== initial.height);
        target.postMessage({ type: "tm-custom", custom }, location.origin);
      }
    },

    /**
     * Ekran penceresini sayfanın sürükleme iletisiyle taşır ("tm-drag" {phase: start|move|end, x, y} — x/y üst sayfanın
     * görüntü alanında işaretçinin yeri; bkz. screen/index.html). Pencere ekranın üstünden taşmaz (kapatma düğmesi hep
     * erişilebilir), yanlardan ve alttan en az bir parçası görünür kalır. Büyütülmüş pencere sürüklenince Windows'taki gibi
     * önce eski boyutuna döner ve işaretçinin altında, tutulduğu yer oranında konumlanır (başlık çubuğu olmadığından geri
     * alma düğmesinin yerini tutar).
     */
    __screenDrag(win, d) {
      if (win.isDisposed()) {
        return;
      }
      if (d.phase === "start") {
        const b = win.getBounds();
        win.setUserData("ankamon.screenDrag", b ? { dx: b.left - d.x, dy: b.top - d.y, maximized: win.isMaximized() } : null);
        return;
      }
      const st = win.getUserData("ankamon.screenDrag");
      if (d.phase !== "move" || !st) {
        win.setUserData("ankamon.screenDrag", null);
        return;
      }
      if (st.maximized) {
        st.maximized = false;
        if (win.isMaximized()) {
          const full = win.getBounds();
          const ratio = full && full.width ? Math.min(1, Math.max(0, (d.x - full.left) / full.width)) : 0.5;
          win.restore();
          st.dx = -Math.round(ratio * (win.getWidth() || win.getSizeHint().width));
        }
      }
      const area = ankamon.ui.winfleet.WinFleetTracker.workArea();
      const width = win.getWidth() || (win.getBounds() || {}).width || 400;
      const keep = 80; // yanlardan görünür kalan en az genişlik (px)
      const left = Math.min(area.width - keep, Math.max(keep - width, d.x + st.dx));
      const top = Math.min(area.height - 40, Math.max(0, d.y + st.dy));
      win.moveTo(Math.round(left), Math.round(top));
      win.setUserData("ankamon.screenCustom", true);
      win.setUserData("ankamon.snap", null); // masaüstünde yarıya yaslıydı: artık serbest
    },

    /** Cihaz kimliği → {win, manage}: açık tek cihazlık ekran pencereleri (bkz. screen). */
    __screenWins: new Map(),

    /**
     * Tek cihazlık ekran penceresinin başlığı: "Ekran yönetimi — A2-4 / ali oturumu" — cihazda oturum açmış kullanıcı varsa
     * adın sağında "/" ile (kullanıcı isteği 2026-11-23); birden çok oturum "ali, veli oturumu".
     */
    __screenCaption(manage, name, session) {
      return (manage ? "Ekran yönetimi — " : "Ekran — ") + name + (session ? ` / ${session} oturumu` : "");
    },

    /** Message Bus konusu: açık ekran pencerelerinin cihaz kimlikleri (veri: Array). */
    SCREEN_WINDOWS: "ankamon.screenWindows",

    /** Ekran penceresi şu an açık olan cihazların kimlikleri. */
    screenWindowIds() {
      return [...this.__screenWins.keys()];
    },

    __announceScreenWindows() {
      qx.event.message.Bus.dispatchByName(this.SCREEN_WINDOWS, this.screenWindowIds());
    },

    /** Kapanan ekran pencerelerinin son kareleri: cihaz id → JPEG veri adresi. */
    __lastFrames: new Map(),

    /** Bekleyen son kareleri verir ve unutur (bkz. page.Devices.__pushPopped). */
    takeLastFrames() {
      const frames = Object.fromEntries(this.__lastFrames);
      this.__lastFrames.clear();
      return frames;
    },

    /** Pencerenin canlı tuvalinden küçültülmüş son kare; alınamazsa null (kutucuk o durumda olağan yoldan bağlanır). */
    __captureFrame(frame) {
      try {
        const src = frame.getWindow().document.querySelector(".tile.live .screen canvas");
        if (!src || !src.width || !src.height) {
          return null;
        }
        const scale = Math.min(1, 960 / src.width);
        const copy = document.createElement("canvas");
        copy.width = Math.round(src.width * scale);
        copy.height = Math.round(src.height * scale);
        copy.getContext("2d").drawImage(src, 0, 0, copy.width, copy.height);
        return copy.toDataURL("image/jpeg", 0.75);
      } catch (e) {
        return null;
      }
    },

    /** Açık ekran penceresi var mı (syncScreenLocks beslemesi gerekir mi). */
    hasScreenWindows() {
      return this.__screenWins.size > 0;
    },

    /** Cihaz listesi tazelendi: açık ekran pencerelerindeki kilit düğmeleri güncel duruma gelsin. */
    syncScreenLocks(devices, bar = null) {
      this.__screenWins.forEach((open, id) => {
        const device = devices.find(b => b.id === id);
        if (device) {
          // Başlıktaki "/ ali oturumu" cihaz listesi her tazelendiğinde güncellenir (oturum açılır/kapanır).
          open.win.setCaption(this.__screenCaption(open.manage, open.name, device.session_username || ""));
        }
        const target = open.frame.getWindow();
        if (device && target) {
          // Pencerede qx başlık çubuğu yok: "/ ali oturumu" görüntünün üstündeki koyu barda (bkz. screen/index.html showName).
          target.postMessage({ type: "tm-session", id, session: device.session_username || "", bootAt: device.boot_at || null }, location.origin);
          target.postMessage({ type: "tm-locks", id, locks: device.input_locks || [] }, location.origin);
          // Başlıktaki ses simgesi (kullanıcı isteği 2026-11-24): durum her tazelemede; simgenin menüsü güncel cihazla açılır.
          open.device = device;
          target.postMessage({ type: "tm-sound", id, sound: ankamon.ui.devices.SoundControl.state(device),
            soundTip: ankamon.ui.devices.SoundControl.tip(device) }, location.origin);
          // Alt bar (kullanıcı isteği 2026-11-26): Ekranlar kutucuklarındaki gibi ağ/Wi-Fi/USB simgeleri; Ekranlar'ın Sensörler
          // düğmesi açıksa sağında son ölçümler (bkz. Devices.__previewList — aynı alanlar).
          if (bar) {
            const m = device.online ? (bar.metrics || {})[id] : null;
            target.postMessage({ type: "tm-stats", id, online: !!device.online, net: device.online ? ankamon.ui.network.Ops.colorNetifs(device.netifs || null) : null,
              rbk: device.removable_backup ? ankamon.ui.homebackup.RemovablePanel.describe(device.removable_backup) : null,
              hide: (bar.hidden || {})[id] || [], statsOn: bar.statsOn !== false,
              hwHint: ankamon.ui.network.HardwareColumns.tileHints(device.facts), sensorSetup: device.sensor_setup || null,
              stats: m ? { cpu: m.cpu_percent ?? null, mem: m.mem_percent ?? null, temp: m.cpu_temp ?? m.temp_max ?? null,
                disk_temp: m.disk_temp ?? null, fan: m.fan_rpm ?? null, battery: m.battery_v ?? null,
                charge: m.charge_pct ?? null, ac: m.ac_online ?? null } : null }, location.origin);
          }
        }
      });
    },

    /**
     * Ekran penceresi başlığındaki kilit düğmesi: iş penceresi açılmaz, düğme işin sonucunu gösterir. Fare kilidi dokunmayı da
     * tuttuğundan (bkz. worker executor/inputlock.py) düğme ikisini birlikte temsil eder: açarken ayrı dokunmatik kilidi de kalkar.
     */
    async __toggleInputLock(id, inputDev, lock, locks, frame) {
      const inputDevs = !lock && inputDev === "mouse" && locks.includes("touch") ? ["mouse", "touch"] : [inputDev];
      // İş bitti denince cihaz listesi henüz eski olabilir: başarılı işin sonucu bilinen durumdur, listeden okunmaz.
      let result = null;
      try {
        for (const dev of inputDevs) {
          const jobId = (await ankamon.io.Api.post("/jobs", { type: "input_lock", device: dev, lock, device_ids: [id] })).id;
          if (dev === inputDev) {
            // Pencere açmayan iş: ekran ortasında kendiliğinden solan rozet (kullanıcı isteği 2026-12-09).
            const name = inputDev === "mouse" ? "Fare ve dokunmatik" : inputDev === "touch" ? "Dokunmatik" : "Klavye";
            ankamon.ui.CommandBadge.show(`${name} ${lock ? "kilitleme" : "kilidini açma"} komutu gönderildi`);
          }
          let target = null;
          for (let i = 0; i < 60 && !target; i++) {
            const res = await ankamon.io.Api.get(`/jobs/${jobId}`);
            const t = ((res.job && res.job.targets) || [])[0];
            if (t && !["queued", "running"].includes(t.status)) {
              target = t;
            } else {
              await new Promise(r => setTimeout(r, 500));
            }
          }
          if (!target || target.status !== "ok") {
            throw new Error((target && target.output) || "İşlem zaman aşımına uğradı");
          }
        }
        result = lock ? [...new Set(locks.concat([inputDev]))] : locks.filter(d => !inputDevs.includes(d));
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        // Başarısız: hangi durumda kaldığı cihaz listesinden okunur; okunamazsa eski durum gösterilir.
        result = await ankamon.io.Api.get("/devices").then(res => {
          const device = res.devices.find(b => b.id === id);
          return device ? device.input_locks || [] : locks;
        }).catch(() => locks);
      }
      const target = frame.getWindow();
      if (target) {
        target.postMessage({ type: "tm-locks", id, locks: result, done: true }, location.origin);
      }
    },

    /** İşaretlenmiş görev sonucu ("facts" görevinin output'u — JSON metin) için ayrıştırılmış
     * donanım bilgisi döner; hâlâ çalışıyorsa/okunamadıysa null. */
    __parseFacts(target) {
      if (target.status !== "ok") {
        return null;
      }
      try {
        return JSON.parse(target.output || "{}");
      } catch (e) {
        return null;
      }
    },

    /**
     * "Bilgi kartı": seçili cihaz(lar)ın donanım ve durum bilgisini (sistem, işlemci, bellek, disk ve
     * boş alan, disk/bölüm GUID'leri, kablolu ağ, Wi-Fi kartı ve bağlantı durumu, ekran, BIOS, UEFI açılış
     * girdileri ve tüm UEFI değişkenleri — bkz. ui.FactsView) gösterir.
     * Worker cihaza SSH ile canlı bağlanıp toplar; aynı cihaza 60 dakika içinde tekrar bağlanmaz,
     * son toplanan değeri döner (bkz. backend "facts" görev türü, worker/ankamon/executor/hwfacts.py
     * CACHE_SECONDS). Birden fazla cihaz seçiliyse hepsi aynı pencerede listelenir; "Yazdır" ayrı bir
     * sekmede cihaz başına bir kartlık yazdırılabilir sayfa açar.
     * @param devices {Array} [{id, label|hostname|ip}]
     */
    async infoCard(devices) {
      const ids = devices.map(b => b.id);
      if (!ids.length) {
        return;
      }
      const name = b => b.label || b.hostname || b.ip || ("#" + b.id);
      // Kart başlığındaki kimlik (kod adı, MAC…) için cihaz kaydı: Cihazlar sayfası tam satırı verir, başka
      // girişler (ör. Bakım ▸ Ahenk) yalnız id/ad verebilir — MAC'i eksikse liste bir kez okunur.
      const deviceById = new Map(devices.map(b => [b.id, b]));
      if (devices.some(b => !b.mac)) {
        ankamon.io.Api.get("/devices").then(res => {
          (Array.isArray(res) ? res : (res.devices || [])).forEach(b => {
            if (deviceById.has(b.id)) {
              deviceById.set(b.id, Object.assign({}, b, deviceById.get(b.id), { mac: b.mac, wifi_mac: b.wifi_mac }));
            }
          });
          if (!stop) {
            render();
          }
        }, () => {});
      }
      const caption = devices.length > 1 ? `Bilgi kartı (${devices.length} cihaz)` : "Bilgi kartı — " + name(devices[0]);
      // Geniş pencere: GUID'li satırlar, açılış girdisi denetimleri ve UEFI değişken değerleri tek satıra sığsın
      // (ekran darsa ekranın genişliğine iner, satırlar o zaman kırılır).
      const rootBounds = qx.core.Init.getApplication().getRoot().getBounds() || { width: 1280, height: 700 };
      const win = ankamon.ui.Dialog.window(caption, Math.max(Math.min(960, rootBounds.width - 40), Math.min(1400, rootBounds.width - 60)),
        { maximizable: true });
      // Dialog.window pencereyi içeriğin DOĞAL yüksekliğine göre boyutlandırır; Scroll'un flex:1'i
      // onsuz küçük kalır (sarılacağı sabit bir yükseklik olmadan esneyecek yer bulamaz) — bkz.
      // benzer not Base.js _createTable civarında. Sabit bir yükseklik vererek Scroll'a gerçek alan açılır.
      win.setHeight(Math.min(Math.max(560, Math.round(rootBounds.height * 0.8)), rootBounds.height - 80));
      const status = new qx.ui.basic.Label(ankamon.ui.JobSpinner.label("Toplanıyor…")).set({ textColor: "app-muted", rich: true });
      win.add(status);
      const body = new qx.ui.container.Composite(new qx.ui.layout.VBox(8));
      const scroll = new qx.ui.container.Scroll();
      scroll.add(body);
      win.add(scroll, { flex: 1 });

      const printBtn = new qx.ui.form.Button("Yazdır").set({ enabled: false });
      const closeBtn = new qx.ui.form.Button("Kapat");
      closeBtn.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [printBtn, closeBtn]);

      let stop = false;
      win.addListener("close", () => { stop = true; });

      let jobId;
      let targets = [];
      // Sensörler (anlık + en düşük/en yüksek) facts görevinden bağımsız, hemen gelir — bkz. FactsView.__sensorRows.
      const sensors = new Map();
      ids.forEach(id => ankamon.io.Api.get(`/metrics/${id}/sensors`)
        .then(res => sensors.set(id, res.sensors || {}), () => sensors.set(id, null))
        .then(() => !stop && render()));
      const render = () => {
        body.removeAll().forEach(w => w.dispose());
        targets.forEach(t => {
          const card = new qx.ui.container.Composite(new qx.ui.layout.VBox(3)).set({
            padding: 10,
            decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border" })
          });
          const facts = this.__parseFacts(t);
          card.add(new qx.ui.basic.Label(qx.bom.String.escape(t.device)).set({ font: "bold" }));
          card.add(new qx.ui.basic.Label(this.__infoCardIdentity(deviceById.get(t.device_id), facts))
            .set({ rich: true, selectable: true, textColor: "app-muted" }));
          if (facts) {
            card.add(new qx.ui.basic.Label(ankamon.ui.FactsView.html(facts, sensors.get(t.device_id))).set({ rich: true, selectable: true, allowGrowX: true }));
          } else if (["queued", "running"].includes(t.status)) {
            card.add(new qx.ui.basic.Label(t.status === "running" ? ankamon.ui.JobSpinner.label("Toplanıyor…") : "Sırada")
              .set({ textColor: "app-muted", rich: true }));
          } else {
            card.add(new qx.ui.basic.Label("Okunamadı: " + qx.bom.String.escape(t.output || ""))
              .set({ textColor: "app-error", rich: true, wrap: true }));
          }
          body.add(card);
        });
      };

      const tick = async () => {
        if (stop) {
          return;
        }
        let res;
        try {
          res = await ankamon.io.Api.get(`/jobs/${jobId}`);
        } catch (e) {
          status.setValue("Durum alınamadı: " + qx.bom.String.escape(e.message || String(e)));
          return;
        }
        if (stop) {
          return;
        }
        targets = (res.job && res.job.targets) || [];
        render();
        const running = res.job.status === "queued" || res.job.status === "running";
        status.setValue(running ? ankamon.ui.JobSpinner.label("Toplanıyor…") : "");
        printBtn.setEnabled(!running);
        if (running) {
          qx.event.Timer.once(tick, this, 700);
        }
      };
      printBtn.addListener("execute", () => this.__printInfoCard(targets, sensors, deviceById));
      win.open();

      try {
        jobId = (await ankamon.io.Api.post("/jobs", { type: "facts", device_ids: ids })).id;
      } catch (e) {
        status.setValue("");
        ankamon.ui.Dialog.error(e);
        return;
      }
      tick();
    },

    /**
     * Bilgi kartı başlığındaki cihaz kimliği: kod adı (takma ad), bilgisayar adı, kablolu/kablosuz MAC, IP, mimari, işlemci.
     * @param device {Map|undefined} cihaz kaydı (label, hostname, mac — kablolu kart, wifi_mac — Wi-Fi kartı, ip)
     * @param facts {Map|null} facts (arch, cpu_model)
     * @return {String} kaçırılmış HTML
     */
    __infoCardIdentity(device, facts) {
      const esc = qx.bom.String.escape;
      const b = device || {};
      const f = facts || {};
      return [["Kod adı", b.label], ["Bilgisayar adı", b.hostname], ["Kablolu MAC", b.mac], ["Kablosuz MAC", b.wifi_mac], ["IP", b.ip],
        ["Mimari", f.arch], ["İşlemci", f.cpu_model]]
        .filter(pair => pair[1])
        .map(([k, v]) => `${esc(k)}: <b>${esc(String(v))}</b>`)
        .join(" &nbsp;·&nbsp; ");
    },

    /** "Bilgi kartı" penceresindeki "Yazdır": qx pencere ağacı yerine YENİ, sade bir sekmede
     * yazdırılabilir sayfa açar — qx'in mutlak konumlu kutuları tarayıcı yazdırmasında güvenilmez
     * kırpılıyor (bkz. diğer özel görünümler: /screen/, /webshell/ — aynı "ayrı sade sayfa" deseni).
     * Her cihaz yeni sayfadan başlar ve başlığında hangi cihaz olduğu yazar. Kart sayfadan uzun olduğundan
     * bölünmesine izin verilir (eskiden "bölünmesin" kuralı kartı ikinci sayfaya itip ilk sayfayı boş
     * bırakıyordu); yalnız tablo satırları ve bölüm başlıkları sayfa sınırında bölünmez. */
    __printInfoCard(targets, sensors, deviceById = new Map()) {
      const esc = qx.bom.String.escape;
      const when = esc(new Date().toLocaleString("tr-TR"));
      const cards = targets.map(t => {
        const facts = this.__parseFacts(t);
        const device = deviceById.get(t.device_id) || {};
        return `<section class="card"><h1>Cihaz bilgi kartı — ${esc(device.label || t.device)}</h1>` +
          `<div class="id">${this.__infoCardIdentity(device, facts)}</div><div class="when">${when}</div>` +
          (facts ? ankamon.ui.FactsView.html(facts, sensors.get(t.device_id)) : `<p>${esc(t.output || "Okunamadı")}</p>`) +
          "</section>";
      }).join("");
      const title = targets.length === 1 ? `Bilgi kartı — ${esc((deviceById.get(targets[0].device_id) || {}).label || targets[0].device)}`
        : `Bilgi kartı (${targets.length} cihaz)`;
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
        <style>
          body{font-family:sans-serif;margin:16px;color:#111;font-size:12px}
          h1{font-size:17px;margin:0 0 4px}
          .id{margin-bottom:2px}
          .when{color:#555;margin-bottom:8px}
          .card + .card{break-before:page;page-break-before:always}
          tr{break-inside:avoid;page-break-inside:avoid}
          *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
        </style></head><body>${cards}</body></html>`;
      const w = window.open("", "_blank");
      if (!w) {
        return;
      }
      w.document.write(html);
      w.document.close();
      w.focus();
      w.print();
    },

    /**
     * "Ekranımı yansıt": bu bilgisayarın ekranını seçili (çevrimiçi) cihazlarda tam ekran gösterir.
     * Yayın sayfası (/cast/) AYRI bir tarayıcı penceresinde açılır: yayın sürerken Ankamon'da çalışmaya
     * devam edilebilir, pencereyi kapatmak yansıtmayı bitirir. Ekran yakalama HTTPS ister (nginx HTTP'yi
     * zaten HTTPS'e yönlendirir). Ayrıntı: docker/rootfs/cast/index.html, worker executor/cast.py.
     */
    cast(devices, preset = null) {
      const list = devices.map(b => ({ id: b.id, name: b.label || b.hostname || b.ip || "#" + b.id, online: !!b.online }));
      if (!list.length) {
        ankamon.ui.Dialog.alert("Önce bir ya da daha fazla cihaz işaretleyin.");
        return;
      }
      // preset {quality, audio}: sağ menüden seçilen ayarlar — sayfa ayar sormaz (bkz. cast/index.html).
      const hash = btoa(unescape(encodeURIComponent(JSON.stringify(Object.assign({ devices: list }, preset || {})))));
      // Göreli adres: HTTP'deysek nginx HTTPS'e yönlendirir, tarayıcı fragmanı (#…) korur.
      const w = window.open("/cast/#" + hash, "ankamon-cast", "popup,width=820,height=760");
      if (!w) {
        ankamon.ui.Dialog.alert("Tarayıcı açılır pencereyi engelledi. Bu site için açılır pencerelere izin verip yeniden deneyin.");
        return;
      }
      w.focus();
    },

    // "Ekranımı yansıt" alt menüsündeki Ses onay kutusunun değeri: menü bir seçimde kapandığından sayfa
    // oturumu boyunca hatırlanır (Ses'i kapatıp menüyü yeniden açan kullanıcı kapalı bulsun); varsayılan açık.
    __castAudio: true,

    // cast/index.html'deki QUALITY anahtarlarıyla AYNI.
    CAST_QUALITIES: [
      ["text", "Sunum / metin — 1080p, 15 kare/sn"],
      ["video", "Video / hareket — 720p, 30 kare/sn"],
      ["low", "Zayıf ağ — 720p, 10 kare/sn"]
    ],

    /** "Ekranımı yansıt" alt menüsü: kalite seçenekleri + Ses (varsayılan açık); kalite seçilince yansıtma başlar. */
    __castMenu(devices) {
      const m = new qx.ui.menu.Menu();
      if (!devices.length) {
        m.add(new qx.ui.menu.Button("Çevrimiçi cihaz yok").set({ enabled: false }));
        return m;
      }
      this.CAST_QUALITIES.forEach(([quality, label]) => {
        const btn = new qx.ui.menu.Button(label);
        btn.addListener("execute", () => this.cast(devices, { quality, audio: this.__castAudio }));
        m.add(btn);
      });
      m.add(new qx.ui.menu.Separator());
      const audio = new qx.ui.menu.CheckBox("Ses").set({ value: this.__castAudio });
      audio.addListener("changeValue", e => { this.__castAudio = e.getData(); });
      m.add(audio);
      return m;
    },

    /**
     * Seçili cihazları kapatır (SSH ile). Birden fazlaysa önce onay alır. Çıktı penceresi açılmaz, bildirim gösterilir (toastJob).
     * @param user {Map?} oturum sahibi
     * @param sessionOps {Map?} Cihazlar sayfasının işleyicileri (bkz. Devices.__sessionOps): varsa kapatma komutu
     *   cihaza ulaşınca kutucuğun sol altında "Kapanıyor…" (shutdownSent; kullanıcı isteği 2026-11-10).
     */
    async shutdown(devices, user, sessionOps) {
      const ids = devices.map(b => b.id);
      if (!ids.length) {
        return;
      }
      const M = ankamon.ui.desktop.Mode;
      if (ids.length > 1 || M.isDesktop()) {
        // Masaüstünde birkaç pencere üst üste durur: hangi grubun hangi cihazı olduğu tek cihazda da söylenir.
        const ok = await ankamon.ui.Dialog.confirm(M.isDesktop() ? M.deviceQuestion(devices, "kapatılsın mı?")
          : `<b>${ids.length} cihaz</b> kapatılsın mı? Her biri uzaktan yönetim bağlantısıyla tek tek kapatılacak.`,
        ids.length === 1 ? "Cihazı kapat" : M.isDesktop() ? `${ids.length} cihazı kapat` : "Kapat", M.isDesktop() ? { title: "Cihaz kapatma" } : undefined);
        if (!ok) {
          return;
        }
      }
      const job = this.toastJob({ type: "action", action: "shutdown", device_ids: ids }, "Bilgisayarı kapat", "Kapatma komutu gönderildi",
        { devices });
      if (sessionOps && sessionOps.shutdownSent) {
        job.then(jobId => sessionOps.shutdownSent(jobId, devices)).catch(() => {});
      }
    },

    /**
     * Seçili cihazları yeniden başlatır (hazır işlem "reboot"). Birden fazlaysa önce onay alır. @param user {Map?}
     * @param sessionOps {Map?} Cihazlar sayfasının işleyicileri: komut cihaza ulaşınca kutucukta "Yeniden başlatılıyor…"
     *   (rebootSent — kapanırken kutucuk bağlantı hatası göstermez, kullanıcı isteği 2026-12-09).
     */
    async reboot(devices, user, sessionOps) {
      const ids = devices.map(b => b.id);
      if (!ids.length) {
        return;
      }
      const M = ankamon.ui.desktop.Mode;
      if (ids.length > 1 || M.isDesktop()) {
        const ok = await ankamon.ui.Dialog.confirm(M.isDesktop() ? M.deviceQuestion(devices, "yeniden başlatılsın mı? Açık oturumlar kapanır.")
          : `<b>${ids.length} cihaz</b> yeniden başlatılsın mı? Açık oturumlar kapanır.`,
        ids.length > 1 && M.isDesktop() ? `${ids.length} cihazı yeniden başlat` : "Yeniden başlat", M.isDesktop() ? { title: "Yeniden başlatma" } : undefined);
        if (!ok) {
          return;
        }
      }
      const job = this.toastJob({ type: "action", action: "reboot", device_ids: ids }, "Bilgisayarı yeniden başlat",
        "Yeniden başlatma komutu gönderildi", { devices });
      if (sessionOps && sessionOps.rebootSent) {
        job.then(jobId => sessionOps.rebootSent(jobId, devices)).catch(() => {});
      }
    },

    /**
     * Seçili (kapalı) cihazları ağdan uyandırır (WoL). Cihazın neden açılmayabileceği (WOL_INTRO) bildirimin «Çıktı»sında.
     * @param user {Map?} oturum sahibi
     * @param sessionOps {Map?} Cihazlar sayfasının işleyicileri (bkz. Devices.__sessionOps): varsa görev
     *   başlayınca kutucuğun kullanıcı adı alanına "SS:DD:sn Magic paket gönderildi" yazılır (wolSent).
     */
    wol(devices, user, sessionOps) {
      const ids = devices.map(b => b.id);
      if (ids.length) {
        // «Gönderildi» ancak iş bitince (kullanıcı bildirimi 2026-12-29): sunucu cihazın ağına bağlı değilse paket ona ulaşmaz.
        this.toastJob({ type: "wol", device_ids: ids }, "Uyandırma (WoL)", "Uyandırma paketi gönderiliyor…",
          { intro: this.WOL_INTRO, devices, done: "Uyandırma paketi gönderildi",
            finished: job => {
              const ok = new Set((job.targets || []).filter(t => t.status === "ok").map(t => t.device_id));
              const sent = devices.filter(b => ok.has(b.id));
              if (sent.length && sessionOps && sessionOps.wolSent) {
                sessionOps.wolSent(sent);
              }
            } }).catch(() => {});
      }
    },

    /**
     * Uyandırılabilecek (kapalı) cihazlar. Kablolu MAC yeter: Ankamon istemcisi olmayan varlık (passive) da uyandırılır (kullanıcı
     * bildirimi 2026-12-29). Yönetilemeyen açık cihazda (ssh_blocked — sshView) portu yanıt veriyorsa açılacak bir şey yok.
     * @param devices {Array} cihaz kayıtları (sshView'dan geçmiş olabilir)
     */
    wakeable(devices) {
      return devices.map(b => (b.passive || b.ssh_blocked ? b : this.sshView(b)))
        .filter(b => !b.read_only && (b.passive ? !!b.mac && !(b.alive ?? b.online) : !b.online && (!b.ssh_blocked || b.ssh_silent)));
    },

    /** «Bilgisayarı aç (WoL)» maddesi — TEK KAYNAK (cihaz menüsü, araç çubuğu, Varlıklar'ın sağ menüsü); kapalı cihaz yoksa pasif. */
    wakeButton(devices, user, sessionOps = null) {
      const off = this.wakeable(devices);
      const button = this.menuButton(ankamon.ui.Shell.ICON.wol, "Bilgisayarı aç (WoL)" + (off.length > 1 ? ` (${off.length} cihaz)` : ""),
        () => this.wol(off, user, sessionOps));
      button.setEnabled(off.length > 0);
      return button;
    },

    /**
     * Seçimin tamamı istemci olmayan varlıklarsa araç çubuğunun menüsü: tek ve çevrim içiyse Web terminal (elle giriş), güç maddeleri
     * (yalnız uyandırma açık) + tail.
     * @param passive {Array} varlık kayıtları (passive)  @param tail {Array?} sayfaya özgü maddeler
     * @param total {Integer?} işaretlilerin tamamı (selectionTargets)
     */
    passiveMenu(passive, user, sessionOps = null, tail = [], total = passive.length) {
      const menu = new qx.ui.menu.Menu();
      const shell = this.manualShellGroup(passive[0], user, total);
      if (shell) {
        menu.add(shell);
      }
      if (user.is_admin || user.features.includes("power")) {
        this.__powerItems([], user, sessionOps, passive).forEach(item => menu.add(item));
      }
      if (tail.length) {
        menu.add(new qx.ui.menu.Separator());
        tail.forEach(item => menu.add(item));
      }
      return menu;
    },

    /**
     * Başka bir sistemle açık olduğu için yönetilemeyen cihazlardan (ör. ağdan kurulum ortamı) yeniden başlatılabilenler: yalnız o
     * sistemi tanıyan eklenti yapar ("device.foreignReboot" kancası). @return {Map} {supported: [cihaz], run(cihazlar)}
     */
    __foreignReboot(devices, user) {
      const query = { devices: devices.filter(b => !b.online && b.foreign_system), user, supported: [] };
      return query.devices.length && ankamon.ext.Extensions.handle("device.foreignReboot", query) ? query : { supported: [] };
    },

    /** Varlıklar'ın sağ menüsü (güç maddelerinin tümü yalnız araç çubuğundadır): bu cihazlar için «yeniden başlat» ya da null. */
    foreignRebootButton(devices, user) {
      const { supported, run } = this.__foreignReboot(devices, user);
      return supported.length ? this.menuButton(ankamon.ui.Shell.ICON.reboot, "Bilgisayarı yeniden başlat" +
        (supported.length > 1 ? ` (${supported.length} cihaz)` : ""), () => run(supported)) : null;
    },

    /** Aç / kapat / yeniden başlat: her biri seçimin yalnız uygun kısmına; uygun cihaz yoksa madde görünür ama pasiftir. */
    __powerItems(devices, user, sessionOps, passive) {
      const ICON = ankamon.ui.Shell.ICON;
      const { supported: foreign, run } = this.__foreignReboot(devices, user);
      const on = devices.filter(b => b.online);
      const n = on.length > 1 ? ` (${on.length} cihaz)` : "";
      const shutdown = this.menuButton(ICON.shutdown, "Bilgisayarı kapat" + n, () => this.shutdown(on, user, sessionOps));
      const starts = on.length + foreign.length;
      const reboot = this.menuButton(ICON.reboot, "Bilgisayarı yeniden başlat" + (starts > 1 ? ` (${starts} cihaz)` : ""), () => {
        this.reboot(on, user, sessionOps);
        if (foreign.length) {
          run(foreign);
        }
      });
      shutdown.setEnabled(on.length > 0);
      reboot.setEnabled(starts > 0);
      return [this.wakeButton(devices.concat(passive), user, sessionOps), shutdown, reboot];
    },

    // Bildirimle izlenen işin sonucu bu aralıkla ve en çok bu kadar süre sorulur (bkz. __watchToastJob).
    TOAST_JOB_POLL_MS: 1500,
    TOAST_JOB_WATCH_MS: 5 * 60 * 1000,

    /**
     * Sonucu yalnız «yapıldı» olan komutlar (kapat, yeniden başlat, uyandır, kilitle…) çıktı penceresi açmaz, bildirim gösterir
     * (kullanıcı isteği 2026-12-26; önceden pencere açılıyor, altındaki kutuyla 7 gün gizlenebiliyordu). Bildirimdeki «Çıktı» eski
     * pencereyi açar. Pencere olmadığından başarısızlık ayrıca bildirilir (__watchToastJob); görev başlatılamazsa hata penceresi.
     * @param body {Map} POST /jobs gövdesi  @param caption {String} çıktı penceresinin başlığı ve işin adı
     * @param text {String} bildirim metni ("Kapatma komutu gönderildi")
     * @param opts {Map?} {devices: Array — hedef cihaz kayıtları (bildirimin ikinci satırında ad/sayı), intro: bkz. ui.Jobs.show,
     *   done: String — sonucu gönderildiği anda belli olmayan işte (ör. Wi-Fi'yi aç) iş başarıyla bitince gösterilecek bildirim,
     *   finished: Function(job) — iş bitince (başarısız cihaz olsa da) çağrılır}
     * @return {Promise} görev kimliği (başlatılamazsa reddedilir; hata zaten gösterilir)
     */
    toastJob(body, caption, text, opts = {}) {
      const esc = qx.bom.String.escape;
      const job = ankamon.io.Api.post("/jobs", body).then(res => res.id);
      const ids = body.device_ids || [];
      const target = opts.devices ? ankamon.ui.CommandBadge.target(opts.devices) : ids.length > 1 ? `${ids.length} cihaz` : "";
      const output = { label: "Çıktı", run: () => ankamon.ui.Jobs.show(job, caption, opts.intro ? { intro: opts.intro } : {}) };
      job.then(id => {
        ankamon.ui.Toast.show(`<b>${esc(text)}</b>` + (target ? `<br>${esc(target)}` : ""), { html: true, action: output });
        this.__watchToastJob(id, caption, output, opts.done ? { text: opts.done, target } : null, opts.finished);
      }, e => ankamon.ui.Dialog.error(e));
      return job;
    },

    /** Penceresiz işin sonucunu bekler; yapılamayan cihaz varsa uyarı, hepsi yapıldıysa ve istendiyse (done) bitti bildirimi gösterir. */
    async __watchToastJob(id, caption, output, done = null, finished = null) {
      const until = Date.now() + this.TOAST_JOB_WATCH_MS;
      let job = null;
      while (Date.now() < until) {
        await new Promise(resolve => setTimeout(resolve, this.TOAST_JOB_POLL_MS));
        try {
          job = (await ankamon.io.Api.get(`/jobs/${id}`)).job;
        } catch (e) {
          return; // oturum kapandı ya da bağlantı koptu: sonuç Arka plan işlemlerinde durur
        }
        if (!["queued", "running"].includes(job.status)) {
          break;
        }
      }
      if (finished && job) {
        finished(job);
      }
      const failed = ((job && job.targets) || []).filter(t => ["failed", "unreachable", "skipped"].includes(t.status));
      const esc = qx.bom.String.escape;
      if (!failed.length) {
        if (done && job && job.status === "done") {
          ankamon.ui.Toast.show(`<b>${esc(done.text)}</b>` + (done.target ? `<br>${esc(done.target)}` : ""), { html: true, action: output });
        }
        return;
      }
      const names = failed.slice(0, 3).map(t => esc(t.device || "#" + t.device_id)).join(", ") + (failed.length > 3 ? ` … +${failed.length - 3}` : "");
      // Nedeni de yazar (çıktının son dolu satırı): tek cihazda ya da hepsinin nedeni aynıysa.
      const reasons = new Set(failed.map(t => String(t.output || "").trim().split("\n").pop().trim().slice(0, 200)));
      const reason = reasons.size === 1 ? [...reasons][0] : "";
      ankamon.ui.Toast.show(`<b>${esc(caption)}: ${failed.length > 1 ? `${failed.length} cihazda ` : ""}yapılamadı</b><br>${names}` +
        (reason ? `<br><span style="opacity:.8">${esc(reason)}</span>` : ""), { html: true, kind: "warn", ms: 12000, action: output });
    },

    // Uyandırma çıktısının başındaki sabit açıklama (bkz. ui.Jobs opts.intro):
    // "paket gönderildi" görünse de cihazın neden açılmayabileceği ve TiHA'nın WoL ön koşulları.
    // Kaynak: TiHA sihirbazının "Wake-on-LAN" adımı (m15, tiha-wake-on-lan.service) — bkz.
    // https://github.com/enseitankado/tiha
    WOL_INTRO: [
      "UYANDIRMA (Wake-on-LAN) HAKKINDA",
      "",
      "Ankamon, cihazın ağ kartına \"sihirli paket\" gönderir. Aşağıda \"gönderildi\" yazması paketin ağa",
      "çıktığını gösterir; cihazın açılacağını garanti etmez. Cihaz açılmazsa nedeni çoğunlukla cihazdadır:",
      "",
      "• Cihaz düzgün kapatılmadıysa uyanmaz. Elektrik kesilmesi, güç düğmesine uzun basılması ya da",
      "  donma gibi ANİ kapanışlarda ağ kartı uyandırmaya hazırlanmaz ya da kartta bekleme gücü kalmaz;",
      "  sihirli paket ulaşsa bile cihaz açılmaz. Böyle bir cihazı bir kez elle açın; bundan sonra",
      "  Ankamon'dan \"Bilgisayarı kapat\" ile ya da cihazın kendi menüsünden kapatılınca yeniden uyandırılabilir.",
      "• Cihazın prizi, uzatma kablosu ya da sınıf sigortası kapalıysa uyanmaz (bekleme gücü yok).",
      "",
      "ÖN KOŞULLAR — TiHA sihirbazının \"Wake-on-LAN\" adımı (github.com/enseitankado/tiha):",
      "• TiHA'da bu adım uygulanmış olmalı: cihaza tiha-wake-on-lan.service kurulur ve her açılışta",
      "  ağ kartında uyandırmayı açar (ethtool -s <arayüz> wol g).",
      "• Cihazın BIOS'unda \"Wake on LAN\" AÇIK; \"ErP\" / \"Deep Sleep\" (derin uyku) KAPALI olmalı.",
      "• Cihaz ile Ankamon sunucusu AYNI ağda (aynı VLAN / yayın alanında) olmalı; sihirli paket bir",
      "  yayındır, yönlendiriciden (router) öteye geçmez.",
      "• Cihazın MAC adresi Ankamon'da kayıtlı olmalı (cihaz bir kez açık görülünce kendiliğinden kaydedilir)."
    ].join("\n"),

    /**
     * Birden fazla cihazın web terminalini, uygulama içinde tek pencerede yan yana panolar
     * hâlinde açar (bkz. /multishell/ — toplu komut yazma üstten yapılır). Her panonun bağlantı
     * bilgisi (host/kullanıcı/parola) ayrı ayrı /shell ucundan alınır (tek cihazdaki ile aynı uç,
     * aynı komut loguna işlenir), tarayıcıya hiç sunucuya gitmeyen URL fragmanıyla (#...) taşınır.
     */
    async webshellMulti(devices) {
      if (devices.length < 2) {
        if (devices.length === 1) {
          this.webshell(devices[0]);
        }
        return;
      }
      let panes;
      try {
        panes = await Promise.all(devices.map(async device => {
          const c = await ankamon.io.Api.get("/devices/" + device.id + "/shell");
          return { ...c, title: device.label || device.hostname || device.ip };
        }));
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      const hash = btoa(unescape(encodeURIComponent(JSON.stringify(panes))));
      this.__terminalWindow(`Web terminal (${devices.length} cihaz)`, "/multishell/#" + hash, devices);
    },

    /**
     * Tek cihaz için sağ menü (ağaçtaki cihaz düğümü ve Cihazlar grid'indeki satır ortak kullanır).
     * Çevrimiçiyse: Web terminal, Komut çalıştır, …, Bilgisayarı aç/kapat. Çevrimdışıysa: yalnız
     * Bilgisayarı aç/kapat (kapat devre dışı).
     * @param devices {Array?} grid'de o satır işaretli ÇOKLU seçimin bir parçasıysa Web terminal
     *   (webshellMulti), Ekranı göster (screen — aynı pencerede önizleme kutucukları), Komut çalıştır,
     *   Bilgisayarı kapat ve Bilgisayarı aç (WoL) seçili TÜM cihazlara uygulanır; verilmezse/tek elemanlıysa
     *   yalnız bu tek cihaza. Dosya yöneticisi (sshfs bağlama, tek seferde tek kök) doğası gereği tekildir.
     * @param sessionOps {Map?} Ekranlar önizlemesinden açılınca verilir: {login(devices, acc), logout(devices)}
     *   — "Oturum aç"/"Oturumu kapat" onaydan sonra iş penceresi AÇMADAN bunlara devredilir; durum
     *   kutucukların sol altında gösterilir (bkz. page.Devices __sessionJob). Verilmezse (grid satırı)
     *   canlı iş penceresi açılır.
     * @return {qx.ui.menu.Menu|null} hiç seçenek yoksa null (hiçbir yetki yoksa menü açılmaz)
     */
    /**
     * Sağ menü maddesi: simge sabit genişlikte ortalanmış bir kutuda, etiket hep aynı sütundan başlar.
     * Simgeler Unicode karakter (bkz. Shell.ICON) ve bazıları emoji yazı tipinden (👤, 🖱) farklı
     * genişlikte çizildiğinden "simge + boşluk" düz metni maddeleri birbirine göre kaydırıyordu.
     * @param handler {Function?} "execute" işleyicisi (alt menü açan maddede null)
     * @param submenu {qx.ui.menu.Menu?} alt menü
     */
    menuButton(icon, label, handler = null, submenu = null) {
      const btn = new qx.ui.menu.Button(
        `<span style="display:inline-block;width:1.4em;text-align:center">${icon || ""}</span>` +
        qx.bom.String.escape(label), null, null, submenu);
      btn.getChildControl("label").setRich(true);
      // Araç çubuğu maddeyi bu anahtarla tanır (etiket, cihaz sayısı eki olmadan — bkz. ui.devices.ActionBar).
      // "(N tahta)" da silinir: Ahenk eklentisi akıllı tahta kapsamında bu eki kullanır; silinmeyince sayı ekli
      // maddeler (Veritabanı, Yapılandırma, Paket Güncelle …) çubukta hiç düğme olmuyordu (2026-11-12 terim geçişi).
      btn.setUserData("ankamon.menuKey", label.replace(/ \(\d+( cihaz| tahta)?\)$/, ""));
      btn.setUserData("ankamon.menuIcon", icon);
      if (handler) {
        btn.addListener("execute", handler, this);
      }
      // Devre dışı madde belirgin soluk (kullanıcı isteği): zengin (HTML) etikete temaların "disabled" yazı
      // rengi çoğu temada yansımıyor ya da normalden zor ayrılıyordu — opaklık temadan bağımsız.
      const dim = () => btn.setOpacity(btn.getEnabled() && !btn.getUserData("ankamon.faded") ? 1 : this.DISABLED_OPACITY);
      btn.addListener("changeEnabled", dim);
      dim();
      return btn;
    },

    /**
     * Sağ menünün «Grup ▸» maddesi (kullanıcı isteği 2026-12-30): grup üyeliği ve grup kurma maddeleri menünün ilk düzeyinde ayrı
     * ayrı durmaz. Varlıklar, grup sayfaları, Ekranlar kutucuğu ve araç çubuğundaki Varlık düğmesi kullanır.
     * @param items {Array} grup maddeleri; null olanlar (yetki yok / grup görünümü değil) atlanır
     * @return {qx.ui.menu.Button|null} madde yoksa null
     */
    groupMenuButton(items) {
      const shown = items.filter(Boolean);
      if (!shown.length) {
        return null;
      }
      const menu = new qx.ui.menu.Menu();
      shown.forEach(item => menu.add(item));
      return this.menuButton(ankamon.ui.Shell.GROUP_ICON, "Grup", null, menu);
    },

    /**
     * Grid'in boş alanına sağ tık menüsünün ortak maddeleri (kullanıcı isteği 2026-12-30): Ağı tara (Varlıklar: Yönetir yetkisiyle)
     * ve Listeyi tazele. @return {Array} menü maddeleri
     */
    emptyAreaItems(user, onRefresh, onScan) {
      const items = [];
      if (user.is_admin || user.features.includes("network.manage")) {
        const scan = this.menuButton(ankamon.ui.IconSet.svg("radar", 15, "display:inline-block;vertical-align:-3px"), "Ağı tara", async () => {
          if (await ankamon.ui.network.Ops.scanNow()) {
            ankamon.ui.Toast.show("Ağ taraması başlatıldı; bulunan varlıklar listeye kendiliğinden eklenir.", { kind: "info" });
            if (onScan) {
              onScan();
            }
          }
        });
        scan.setToolTipText("Bütün ağlarda varlıkları, ardından çevrim içi olanların servislerini tarar.");
        items.push(scan);
      }
      items.push(this.menuButton("↻", "Listeyi tazele", onRefresh));
      return items;
    },

    /**
     * menuButton maddesini devre dışı maddeler gibi soluk çizer ama kullanılabilir bırakır (kullanıcı isteği 2026-12-27: Varlıklar ▸
     * Ağlar'da sunucunun artık bağlı olmadığı ağ). İşaret maddede durur: menüye eklenirken gelen "changeEnabled" soluğu silmesin.
     */
    fadeMenuButton(btn) {
      btn.setUserData("ankamon.faded", true);
      btn.setOpacity(this.DISABLED_OPACITY);
    },

    /**
     * menu()'nün dışında kalan iki ortak madde (Cihazlar sağ menüsünde Düzenle/Sil'in üstünde, Bakım ▸ Ahenk'te
     * de): Logları göster (Loglar sayfasını bu cihaza süzülmüş açar — bkz. ui.Shell.OPEN_LOGS) ve hemen altında
     * Bilgi kartı (kullanıcı isteği; yalnız çevrimiçi cihazda). Yetkiye göre boş dizi dönebilir.
     * @param opts {Map?} {noLogs: true} — Logları göster eklenmez (Cihazlar/Varlıklar: Cihaz ayrıntıları ▸ Loglar
     *   düğmesine taşındı — kullanıcı isteği 2026-11-11)
     */
    logsAndInfo(device, user, devices = [device], opts = {}) {
      const can = feature => user.is_admin || user.features.includes(feature);
      const ICON = ankamon.ui.Shell.ICON;
      const items = [];
      if (can("logs.system") && !opts.noLogs) {
        items.push(this.menuButton(ICON.logs, "Logları göster", () =>
          qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_LOGS, device.id)));
      }
      if (device.online && (can("devices") || can("screen"))) {
        const count = devices.length > 1 ? ` (${devices.length} cihaz)` : "";
        items.push(this.menuButton(ICON.info, "Bilgi kartı" + count, () => this.infoCard(ankamon.ui.devices.Platforms.only("Bilgi kartı", devices))));
      }
      return items;
    },

    /**
     * Yönetilebilir cihazın sağ menüsünün sayfadan bağımsız ortak gövdesi — page.Devices satır/kutucuk menüsü ve araç
     * çubuğu ile Ağ ▸ Varlıklar araç çubuğu (kullanıcı isteği 2026-11-23) aynı maddeleri buradan alır: menu() + eklenti
     * maddeleri (ankamon.ext.Extensions.addDeviceMenu; parent verilen madde o çekirdek grubunun alt menüsüne) +
     * logsAndInfo (Logları göster yok — Cihaz ayrıntıları ▸ Loglar). Sayfaya özgü maddeler `tail` ile son bölüme eklenir
     * (Cihazlar: Düzenle / Sil). İşletim sistemine göre devre dışı bırakma (ui.devices.Platforms.decorate) çağıranda.
     * Yönetilemeyen cihaz (açık ama Ankamon SSH ile giriş yapamıyor — page.Devices.sshBlocked) menüye KAPALI cihaz olarak girer
     * (sshView; kullanıcı isteği 2026-12-04): SSH isteyen maddeler o cihaza uygulanmaz, yalnız o seçiliyse kapalıdır.
     * @param tail {Array?} son bölüme, Bilgi kartı'nın ardına eklenecek menü maddeleri
     * @param passive {Array?} seçimdeki istemci olmayan kapalı varlıklar: yalnız «Bilgisayarı aç (WoL)» onlara da uygulanır
     * @param total {Integer?} işaretlilerin tamamı (selectionTargets)
     * @return {qx.ui.menu.Menu}
     */
    managedDeviceMenuBody(device, user, devices = [device], sessionOps = null, tail = [], scope = null, passive = [],
      total = devices.length + passive.length) {
      const view = devices.map(b => this.sshView(b));
      const anchor = view[devices.indexOf(device)] || this.sshView(device);
      // Çapa (menünün açık/kapalı cihaz dalı) yönetilemiyorsa seçimde yönetilebilir bir açık cihaz varsa o olur: işler ona uygulanır.
      device = anchor.online ? anchor : view.find(b => b.online) || anchor;
      devices = view;
      const menu = this.menu(device, user, devices, sessionOps, passive) || new qx.ui.menu.Menu();
      // Çevrim içi ama yönetilemeyen tek cihazda (sshView onu kapalı gösterir) Web terminal elle girişle açılır (kullanıcı isteği
      // 2026-12-29); açık cihazdaki gibi menünün başında.
      const manual = this.manualShellGroup(device, user, total);
      if (manual) {
        menu.addAt(manual, 0);
      }
      const reachable = devices.some(b => b.online);
      // Eklentinin kendi grupları (parent çekirdekte bir grup değilse — ör. "Wi-Fi"): ad → alt menülü üst madde.
      const extGroups = new Map();
      // "after" verilen maddeler (Extensions.addDeviceMenu) bütün eklenti maddeleri yerleşince kardeşinin ardına girer: kayıt
      // sırası eklentilerin yüklenme sırasıdır, kardeş henüz eklenmemiş olabilir.
      const afterOthers = [];
      const own = ankamon.ext.Extensions.deviceMenuItems(device, devices, user, scope).map(item => {
        const parent = item.getUserData("ankamon.menuParent");
        if (!parent && this.__siblingBefore(menu, item)) {
          afterOthers.push([item, menu]);   // ana menüde kardeşinin hemen ardında (ör. Windows ▸, Ekran'ın altında)
          return null;
        }
        if (parent && menu.getChildren().some(c => c.getUserData("ankamon.consentGate") && c.getUserData("ankamon.menuKey") === parent)) {
          item.destroy();   // Ekran grubu KVKK onayını bekliyor: eklentinin o gruptaki maddesi de onaydan sonra gelir
          return null;
        }
        if (parent === "Dosyalar" && !ankamon.ext.Extensions.buildingBar()) {
          item.destroy();   // Dosyalar yalnız araç çubuğunda (bkz. menu — kullanıcı isteği 2026-12-23): maddesi sağ menüye dağılmasın
          return null;
        }
        const host = parent && menu.getChildren().find(c => c instanceof qx.ui.menu.Button && c.getMenu()
          && c.getUserData("ankamon.menuKey") === parent);
        if (parent && this.SSH_GROUPS.includes(parent) && !reachable) {
          // SSH isteyen gruba asılan eklenti maddesi (ör. Dosyalar ▸ Antivirüs taraması) grup yokken "Diğer"e düşüyordu ve
          // kapalı/yönetilemeyen cihazda da açık kalıyordu (kullanıcı isteği 2026-12-04): seçimde açık, yönetilebilir cihaz yoksa
          // kapalı. Grup yalnız elle girişli Web terminal için de kurulmuş olabilir (manualShellGroup): orada da kapalıdır.
          item.setEnabled(false);
          item.setToolTipText("Seçili cihaz kapalı ya da şu an yönetilemiyor (uzaktan yönetim bağlantısıyla giriş yapılamıyor)");
        }
        if (host) {
          if (item.getUserData("ankamon.menuAfter")) {
            afterOthers.push([item, host.getMenu()]);
          } else {
            host.getMenu().add(item);
          }
          return null;
        }
        if (parent && item.getUserData("ankamon.menuParentOnly")) {
          item.destroy();   // grup yok: bu kopya gösterilmez (asıl madde başka grupta ya da eklentinin bölümünde)
          return null;
        }
        if (parent && this.SSH_GROUPS.includes(parent)) {
          return item;
        }
        if (parent) {
          // Çekirdekte olmayan grup (kullanıcı isteği 2026-12-04: Wi-Fi maddeleri sağ menüde tek "Wi-Fi ▸" altında): ilk
          // maddenin yerinde kurulur, simgesi o maddenin simgesi; aynı adlı öteki maddeler altına toplanır. Araç çubuğu bu
          // alt menüye iner (ankamon.extGroup — bkz. ui.devices.ActionBar.__collect).
          const group = extGroups.get(parent);
          if (group) {
            group.getMenu().add(item);
            return null;
          }
          const created = this.menuButton(item.getUserData("ankamon.menuIcon"), parent, null, new qx.ui.menu.Menu());
          created.setUserData("ankamon.extGroup", true);
          created.getMenu().add(item);
          extGroups.set(parent, created);
          return created;
        }
        return item;
      }).filter(Boolean);
      afterOthers.forEach(([item, target]) => {
        const anchor = this.__siblingBefore(target, item);
        if (anchor) {
          target.addAfter(item, anchor);
        } else {
          target.add(item);
        }
      });
      if (own.length) {
        if (menu.getChildren().length) {
          menu.add(new qx.ui.menu.Separator());
        }
        own.forEach(item => menu.add(item));
      }
      if (devices.some(b => b.read_only)) {
        this.__lockForReadOnly(menu);   // eklenti maddeleri de yerleştikten sonra
      }
      const last = this.logsAndInfo(device, user, devices, { noLogs: true }).concat(tail);
      if (last.length) {
        if (menu.getChildren().length) {
          menu.add(new qx.ui.menu.Separator());
        }
        last.forEach(item => menu.add(item));
      }
      return menu;
    },

    /** Eklenti maddesinin ardına gireceği kardeş: "after" listesinden menüde bulunan ilk ad (yetkiye göre bazı gruplar olmayabilir). */
    __siblingBefore(menu, item) {
      for (const key of [].concat(item.getUserData("ankamon.menuAfter") || [])) {
        const sibling = menu.getChildren().find(c => c.getUserData("ankamon.menuKey") === key);
        if (sibling) {
          return sibling;
        }
      }
      return null;
    },

    /**
     * Varlıklar'ın kendi satır sağ menüsüne eklentilerin açtığı maddeler (Extensions.addDeviceMenu assetMenu; Wi-Fi 2026-12-10'dan
     * 2026-12-11'e dek buradaydı, artık barOnly — yalnız araç çubuğunda). Cihaz sağ menüsündeki gibi parent adlı tek alt menüde
     * toplanır (ör. "Wi-Fi ▸"); yönetilemeyen açık cihaz kapalı sayılır (sshView). İşletim sistemine göre devre dışı bırakma
     * (ui.devices.Platforms.decorate) çağıranda.
     * @param device {Map} sağ tıklanan varlığın cihaz kaydı (yoksa seçimin ilk yönetilebilir cihazı)
     * @param devices {Array} seçimin cihaz kayıtları (yalnız yönetilebilir varlıklar)
     * @return {Array} qx.ui.menu.Button listesi (boş olabilir)
     */
    assetMenuItems(device, devices, user, scope = null) {
      const view = devices.map(b => this.sshView(b));
      const anchor = view.find(b => b.id === device.id) || view[0];
      const pick = anchor.online ? anchor : view.find(b => b.online) || anchor;
      const groups = new Map();
      const out = [];
      ankamon.ext.Extensions.deviceMenuItems(pick, view, user, scope, { assetMenu: true }).forEach(item => {
        const parent = item.getUserData("ankamon.menuParent");
        if (!parent) {
          out.push(item);
          return;
        }
        let group = groups.get(parent);
        if (!group) {
          // Çekirdeğin Yönet grubu (BIOS/Setup, kullanıcı isteği 2027-01-02) cihaz sağ menüsündeki simgesiyle.
          group = this.menuButton(parent === "Yönet" ? ankamon.ui.Shell.ICON.screenControl : item.getUserData("ankamon.menuIcon"), parent, null,
            new qx.ui.menu.Menu());
          group.setUserData("ankamon.extGroup", true);
          groups.set(parent, group);
          out.push(group);
        }
        if (item.getEnabled() && this.SSH_GROUPS.includes(parent) && !view.some(b => b.online)) {     // zaten kapalıysa kendi nedeni kalır
          item.set({ enabled: false, toolTipText: "Seçili cihaz kapalı ya da şu an yönetilemiyor", showToolTipWhenDisabled: true });
        }
        group.getMenu().add(item);
      });
      if (view.some(b => b.read_only)) {
        groups.forEach(group => this.__lockForReadOnly(group.getMenu()));
      }
      return out;
    },

    /** Yalnız açık ve yönetilebilir cihazda kurulan (SSH isteyen) menü grupları — eklenti maddelerinin "parent" adları. */
    SSH_GROUPS: ["Komut çalıştır", "Yönet", "Ekran", "Dosyalar", "Ses kontrolü"],

    /**
     * Menünün gördüğü cihaz: yönetilemeyen açık cihaz (page.Devices.sshBlocked — ör. SSH anahtarı/parolası reddediliyor) kapalı
     * (online: false) ve ssh_blocked: «Yönetilebilir» metniyle kopyalanır — SSH isteyen bütün maddeler (eklentilerinkiler dahil,
     * hepsi device.online'a bakar) onu atlar; Bilgisayarı aç (WoL) da sunulmaz (cihaz zaten açık). Diğer cihaz olduğu gibi döner.
     */
    sshView(device) {
      const blocked = ankamon.page.Devices.sshBlocked(device);
      // ssh_silent: servis/sensör portu da yanıt vermiyor — ağ kaydı uyuyan cihazı da canlı gösterebilir, WoL açık kalır.
      return blocked ? Object.assign({}, device, { online: false, ssh_blocked: blocked, ssh_silent: !device.online }) : device;
    },

    /** Varlık grubunda yalnız «Okuma» düzeyi olan kullanıcının da kullanabildiği çekirdek maddeler. */
    READ_ONLY_ITEMS: ["Ekranı göster", "Oturum geçmişi", "Oturum hareketleri"],

    /**
     * Seçimde yalnız Okuma yetkisi olan cihaz varsa (device.read_only — DevicesApi) işlem maddeleri kapalı durur ve nedenini söyler;
     * etkin görünüp sunucuda reddediliyordu (yetki denetimi 2026-12-24).
     */
    __lockForReadOnly(menu) {
      menu.getChildren().forEach(item => {
        if (!(item instanceof qx.ui.menu.AbstractButton) || item.getUserData("ankamon.readOnlyOk")) {
          return;   // readOnlyOk: eklentinin yalnız bakan maddesi (Extensions.addDeviceMenu readOnly)
        }
        const sub = item.getMenu && item.getMenu();
        if (sub) {
          this.__lockForReadOnly(sub);
        } else if (!this.READ_ONLY_ITEMS.includes(item.getUserData("ankamon.menuKey"))) {
          item.setEnabled(false);
          item.setToolTipText("Bu varlık grubunda yetkiniz «Okuma» düzeyinde: işlem yapılamaz.");
          item.setShowToolTipWhenDisabled(true);
        }
      });
    },

    /** Devre dışı sağ menü maddelerinin opaklığı (bkz. menuButton). */
    DISABLED_OPACITY: 0.38,

    menu(device, user, devices = [device], sessionOps = null, passive = []) {
      const can = feature => user.is_admin || user.features.includes(feature);
      // İşletim sistemine göre (kullanıcı isteği 2026-11-12; platforms/README.md): pencere açan maddeler yalnız işlevin
      // uygulaması olan cihazlarla açılır (os); işi worker yapan maddelerde desteklemeyen hedefi worker "Atlandı" yazar.
      // Maddelerin devre dışı/ipucu hâli: ui.devices.Platforms.decorate (page.Devices __rowMenu sonunda).
      const P = ankamon.ui.devices.Platforms;
      P.load().catch(() => {});
      const os = (key, list) => P.only(key, list);
      const menu = new qx.ui.menu.Menu();
      // Menü simgeleri resim değil, metne eklenen Unicode karakterdir — bkz. ankamon.ui.Shell.ICON
      // başındaki not (background-image tabanlı simgeler bu derlenmiş build'de güvenilmez).
      const ICON = ankamon.ui.Shell.ICON;
      const add = (icon, label, handler) => menu.add(this.menuButton(icon, label, handler));
      // Çoklu seçimde toplu uygulanan maddelerin etiketinde cihaz sayısı görünür.
      const count = devices.length > 1 ? ` (${devices.length} cihaz)` : "";
      // Alt menü yardımcıları: madde yoksa grup hiç eklenmez (yetkiye göre boş alt menü görünmesin).
      const sub = () => new qx.ui.menu.Menu();
      const subAdd = (target, icon, label, handler) => target.add(this.menuButton(icon, label, handler));
      // Cihazın durumuna bağlı madde (Uyut, Kilitle, Kilidi aç): yalnız uygun cihazlara uygulanır; uygun cihaz
      // yoksa (ör. zaten uykuda) görünür ama devre dışıdır.
      const stateAdd = (target, icon, label, list, handler) => {
        const button = this.menuButton(icon, label, () => handler(list));
        button.setEnabled(list.length > 0);
        target.add(button);
      };
      // Bilgisayarı aç (WoL) + Bilgisayarı kapat: her zaman yan yana (kullanıcı isteği), çevrimiçi/
      // çevrimdışı cihazda da. Her biri seçimin yalnız uygun kısmına uygulanır (aç → kapalı olanlar,
      // kapat → açık olanlar); uygulanacak cihaz yoksa madde görünür ama devre dışıdır.
      // "Kullanıcılar" ▸ Oturum geçmişi (kullanıcı isteği): Oturumlar sayfası o cihaza süzülmüş açılır
      // (bkz. page.Sessions.openWith, ui.sessions.List.showDevice). Tek cihaz: sağ tıklanan. Sayfa 'logs' ister.
      const sessionHistory = target => {
        if (can("logs")) {
          const name = device.label || device.hostname || device.ip || "#" + device.id;
          subAdd(target, ICON.sessions, "Oturum geçmişi", () => qx.event.message.Bus.dispatchByName(
            ankamon.ui.Shell.OPEN_PAGE, { page: "sessions", device: { id: device.id, name } }));
        }
      };
      const power = () => {
        if (!can("power")) {
          return;
        }
        this.__powerItems(devices, user, sessionOps, passive).forEach(item => menu.add(item));
      };
      const group = (icon, label, submenu) => {
        if (submenu.getChildren().length) {
          menu.add(this.menuButton(icon, label, null, submenu));
        } else {
          submenu.dispose();
        }
      };
      if (device.online) {
        const online = devices.filter(b => b.online);
        // Komut çalıştır ▸ Komut çalıştır, Web terminal (kullanıcı isteği: sıra bu).
        const commands = sub();
        if (can("actions") || can("shell")) {
          // Görünen ad "Komut çalıştır" (kullanıcı isteği 2026-12-04; önce "Hazır / Serbest komut çalıştır", serbest komut yetkisi —
          // "shell" — olmayanda "Hazır komut çalıştır"). Menü anahtarı ESKİ ADIYLA kalır: araç çubuğu Komut düğmesi, sabitlenen komutlar
          // ve platforms/catalog.json bu anahtarla eşleşir; grubun adıyla ("Komut çalıştır") aynı olsaydı grup da işlev sanılırdı.
          const runButton = this.menuButton(ICON.run, "Komut çalıştır" + count, () => this.run(devices, user));
          runButton.setUserData("ankamon.menuKey", "Hazır / Serbest komut çalıştır");
          runButton.setUserData("ankamon.menuText", "Komut çalıştır");
          commands.add(runButton);
        }
        if (can("shell")) {
          subAdd(commands, ICON.webshell, "Web terminal" + count, () =>
            devices.length > 1 ? this.webshellMulti(devices) : this.webshell(device));
        }
        // Komut menüsüne sabitlenen hazır komutlar (kullanıcı isteği 2026-11-23; Komut çalıştır penceresinde sabitlenir):
        // araç çubuğunun Komut düğmesi de bu alt menüden türer.
        ankamon.ui.devices.ReadyCommandPins.addMenuItems(commands, devices, user);
        // Sıra (kullanıcı isteği 2026-12-31): Yönet, Ekran, Windows (ext/windows, yalnız Windows cihazda), Komut çalıştır, …

        // Yönet ▸ Uyandır, Uyut, giriş kilitleri, Web Filtre ▸ …
        // Ekran ▸ Ekranı göster, Bilgisayarı kullan, Ekranı kilitle, Ekran kilidini aç, Ekranımı yansıt ▸ <kalite> + Ses, Ekran görüntüsü al, Ekranı başka bilgisayara aktar…, Ekran aktarımını
        // durdur (kullanıcı isteği, 2026-11-05: eski "Ekran" grubu "Yönet" oldu, görüntü iletimi ayrı "Ekran" grubunda).
        // Araç çubuğu (ui.devices.ActionBar) aynı maddeleri kendi düğmelerine dağıtır — değişiklik orada da gözden geçirilir.
        const screens = sub();
        const display = sub();
        // Ekran görebilen ama KVKK bildirimini onaylamamış kullanıcı (kullanıcı isteği 2026-12-23): «Ekran» alt menü değil, onay bölümüne
        // götüren tek maddedir (aşağıda). Cihaz ekranını göstermeyen maddeler onay beklemez, o sürede Yönet'te durur (free).
        const Kvkk = ankamon.ui.devices.EkranIzlemeKvkk;
        const gated = can("screen") && !Kvkk.isAccepted(user);
        const free = gated ? screens : display;
        // Web sitesi aç: seçili cihazlardan oturumu açık olanlarda varsayılan tarayıcıyla, tam ekran; pencerede önce ön izlenebilir
        // (bkz. ui.devices.WebsiteOpenWindow, worker executor/open_url.py). Windows'ta oturum yoklaması yok (session_username hep
        // boş): çevrimiçi Windows cihazlar listeye girer, oturum yoksa görev "açık oturum yok" der (executor/open_url_windows.py).
        // Yönet ve Ekran alt menülerinin İKİSİNDE de (kullanıcı isteği 2026-12-04: araç çubuğundaki ayrı "Web sitesi" düğmesi kalktı;
        // Ekran ve Yönet düğmeleri bu alt menülerin aynasıdır).
        const website = target => {
          if (!can("screen.web")) {
            return;
          }
          const withSession = os("Web sitesi aç…", online).filter(b => b.session_username || P.familyOf(b) === "windows");
          const webCount = withSession.length > 1 ? ` (${withSession.length} cihaz)` : "";
          const button = this.menuButton(ICON.web, "Web sitesi aç…" + webCount, () => this.openWebsite(withSession));
          button.setEnabled(withSession.length > 0);
          if (!withSession.length) {
            button.setShowToolTipWhenDisabled(true);
            button.setToolTipText("Seçili cihazlarda açık oturum yok: site, oturumu açık bir kullanıcının ekranında açılır");
          }
          target.add(button);
        };
        // Ekranı göster yalnız Ekran alt menüsünde; Bilgisayarı kullan Ekran ve Yönet altında (kullanıcı isteği 2026-12-13/14; aşağıda).
        // Ekranı uyandır / Ekranı uyut (kullanıcı isteği 2026-11-13: araç çubuğunda Güç altında "Uyandır" bilgisayarı uyandırmak
        // sanılmasın diye başlarında "Ekranı" var). Uyandır: güç tasarrufuna girmiş (önizlemede siyah) ekranı uyandırır — çoklu seçimde tüm açık
        // cihazlar (bkz. worker executor/display.py). Ekranlar önizlemesinde iş penceresi açılmaz.
        let wakeInto = null;
        // Bilgisayarı kullan (fare/klavye ile müdahale) tek cihazda anlamlı: çoklu seçimde de yalnız sağ tıklanan cihaz. Yönet'in ilk
        // maddesi (kullanıcı isteği 2026-12-31), Ekran'da Ekranı göster'in ardında (2026-12-14; araç çubuğu düğmeleri bu menülerin
        // aynasıdır). Onaysız kullanıcıda da görünür; tıklayınca onay bölümüne gider (screen()).
        const control = target => {
          if (can("screen") && can("screen.control")) {
            subAdd(target, ICON.screenControl, "Bilgisayarı kullan", () => this.screen([device], user, true));
          }
        };
        control(screens);
        if (can("screen")) {
          // Ekran alt menüsünde de, Ekranı göster'in ardında (kullanıcı isteği 2026-12-23: uykudaki / güç korumasındaki ekranı uyandırma
          // Ekran'da aranıyor). Windows'taki uygulaması eklentide (ext/windows/session/wake.ps1 — executor/display.py).
          wakeInto = target => subAdd(target, ICON.wakeScreen, "Ekranı uyandır" + count, () => (sessionOps && sessionOps.wake
            ? sessionOps.wake(online)
            : this.toastJob({ type: "wake", device_ids: online.map(b => b.id) }, "Ekranı uyandır", "Ekranı uyandırma komutu gönderildi",
              { devices: online })));
          wakeInto(screens);
          // Uyut: ekranı güç tasarrufuna sokar (DPMS kapalı; cihaza dokunulunca açılır).
          stateAdd(screens, ICON.sleepScreen, "Ekranı uyut" + count, online.filter(b => !this.isScreenAsleep(b)), list => (sessionOps && sessionOps.sleep
            ? sessionOps.sleep(list)
            : this.toastJob({ type: "sleep", device_ids: list.map(b => b.id) }, "Ekranı uyut", "Ekranı uyutma komutu gönderildi",
              { devices: list })));
        }
        // Ekranı kilitle: "Ekran kilidini aç"a dek cihazda tam ekran "Kilitli"; klavye, fare ve dokunmatik çalışmaz, yeniden
        // açılışta da sürer (bkz. worker executor/screenlock.py). Oturumu kilitle'den (parolayla açılır) ayrı. Ekran grubunda
        // (kullanıcı isteği 2026-11-11: Yönet'e taşınınca "artık yok" sanılıyordu); araç çubuğunda Ekran ve Kilit düğmelerinde.
        // Yönet ▸ Kilit (kullanıcı isteği 2026-12-09): araç çubuğundaki ayrı Kilit düğmesi Yönet'in altına alındı; alt menüde
        // eski Kilit düğmesinin maddeleri — ekran kilidi, klavye/fare/dokunmatik kilitleri ve Oturumu kilitle. Giriş kilitleri artık
        // Yönet'in doğrudan altında değil, yalnız burada. Ekran kilidi Ekran grubunda da kalır (2026-11-11 isteği); Oturumu kilitle
        // Kullanıcı/oturum'da da.
        const locks = sub();
        // Ekran ▸ Ekranı göster (kullanıcı isteği 2026-12-13): araç çubuğunun Ekran düğmesinde vardı, sağ menünün Ekran alt menüsünde
        // yoktu (yalnız Yönet'te). İkisi de aynı işi yapar; araç çubuğu aynı adlı maddeyi bir kez gösterir (ActionBar __leaves).
        // Yönet ▸ Ekranı göster kalktı (kullanıcı isteği 2026-12-13): Ekranı göster yalnız Ekran'da. Bilgisayarı kullan (fare/klavye
        // ile müdahale) da Yönet'ten Ekran'a taşındı; ekran önizlemelerinin sağ menüsü ve araç çubuğu aynı menüden türer.
        if (can("screen") && !gated) {
          subAdd(display, ICON.screen, "Ekranı göster" + count, () => this.screen(os("Ekranı göster", devices), user));
        }
        if (!gated) {
          control(display);
        }
        if (wakeInto && !gated) {
          wakeInto(display);
        }
        if (can("screen.lock")) {
          // Kapat/yeniden başlat gibi pencere açmaz, bildirim gösterir (toastJob). Durumu bilinmeyen cihaz (screen_locked gelmeyen çağıran) iki maddede de sayılır.
          (gated ? [locks] : [display, locks]).forEach(target => {
            stateAdd(target, ICON.screenLock, "Ekranı kilitle" + count, online.filter(b => b.screen_locked !== true), list => (sessionOps && sessionOps.screenLock
              ? sessionOps.screenLock(list, true)
              : this.toastJob({ type: "screen_lock", device_ids: list.map(b => b.id) }, "Ekranı kilitle",
                  "Ekranı kilitleme komutu gönderildi", { devices: list })));
            stateAdd(target, ICON.screenUnlock, "Ekran kilidini aç" + count, online.filter(b => b.screen_locked !== false), list => (sessionOps && sessionOps.screenLock
              ? sessionOps.screenLock(list, false)
              : this.toastJob({ type: "screen_unlock", device_ids: list.map(b => b.id) }, "Ekran kilidini aç",
                  "Ekran kilidini açma komutu gönderildi", { devices: list })));
          });
        }
        if (can("cast")) {
          free.add(this.menuButton(ICON.cast, "Ekranımı yansıt" + count, null, this.__castMenu(os("Ekranımı yansıt", online))));
        }
        // Ekran görüntüsü: görev başlayınca izleyici açılır, görüntü gelince orada görünür / indirilir / kopyalanır (kullanıcı
        // isteği 2026-12-10 — bkz. ui.devices.ScreenshotCapture); Oturumlar ▸ Zaman çizelgesi'nde de işaret olarak görünür
        // (bkz. worker executor/screenshot.py).
        if (can("screen.screenshot") && !gated) {
          subAdd(display, ICON.screenshot, "Ekran görüntüsü al" + count, () => ankamon.ui.devices.ScreenshotCapture.run(online, user));
        }
        // Ekran aktarımı: sağ tıklanan cihazın ekranı başka cihazlarda (bkz. ui.devices.RelayDialog, executor/relay.py).
        if (can("screen.relay")) {
          if (!gated) {
            subAdd(display, ICON.relay, "Ekranı başka bilgisayara aktar…", () => ankamon.ui.devices.RelayDialog.open(device, os("Ekranı başka bilgisayara aktar…", online), user));
          }
          stateAdd(free, ICON.relayStop, "Ekran aktarımını durdur", online.filter(b => b.relay_source || b.relay_is_source || b.relay_source === undefined),
            list => this.toastJob({ type: "relay_stop", device_ids: list.map(b => b.id) }, "Ekran aktarımını durdur",
              "Ekran aktarımını durdurma komutu gönderildi", { devices: list }));
        }
        if (!gated) {
          website(display);
        }
        // Klavye/fare/dokunmatik kilidi: seçili cihazların yalnız uygun olanlarına (bkz. worker executor/inputlock.py). Klavye
        // kilidi ekran klavyesini, fare kilidi dokunmayı da kapatır. Durumu bilinmeyen cihaz iki maddede de sayılır.
        if (can("screen.input")) {
          if (locks.getChildren().length) {
            locks.add(new qx.ui.menu.Separator());
          }
          const inputLocks = b => b.input_locks || [];
          const known = b => b.input_locks !== undefined;
          // Fare kilidi dokunmayı da tuttuğundan dokunmatik "kilitli" sayılır; kendi kilidi yoksa açılacak bir şey de yoktur.
          const held = (b, d) => inputLocks(b).includes(d) || (d === "touch" && inputLocks(b).includes("mouse"));
          const n = list => (list.length > 1 ? ` (${list.length} cihaz)` : "");
          [["keyboard", ICON.keyboard, "Klavyeyi kilitle", "Klavye kilidini aç", "Klavye kilitle"],
            ["mouse", ICON.mouse, "Fareyi kilitle", "Fare kilidini aç", "Fare kilitle"],
            ["touch", ICON.touch, "Dokunmatiği kilitle", "Dokunmatik kilidini aç", "Dokunmatik kilitle"]].forEach(([inputDev, icon, on, off, caption]) => {
            const lockable = online.filter(b => !known(b) || !held(b, inputDev));
            const unlockable = online.filter(b => !known(b) || inputLocks(b).includes(inputDev));
            stateAdd(locks, icon, on + n(lockable), lockable, list => this.toastJob(
              { type: "input_lock", device: inputDev, lock: true, device_ids: list.map(b => b.id) }, on, `${caption}me komutu gönderildi`,
              { devices: list }));
            stateAdd(locks, ICON.unlockInput, off + n(unlockable), unlockable, list => this.toastJob(
              { type: "input_lock", device: inputDev, lock: false, device_ids: list.map(b => b.id) }, off, `${off}ma komutu gönderildi`,
              { devices: list }));
          });
        }
        // Oturumu kilitle (Kullanıcı/oturum'daki maddenin eşi — eski Kilit düğmesinde de vardı).
        if (can("devices.login")) {
          const lockableSessions = online.filter(b => (b.session_username === undefined || !!b.session_username) && b.session_locked !== true);
          if (locks.getChildren().length) {
            locks.add(new qx.ui.menu.Separator());
          }
          stateAdd(locks, ICON.lock, "Oturumu kilitle" + (lockableSessions.length > 1 ? ` (${lockableSessions.length} cihaz)` : ""),
            lockableSessions, list => this.sessionAction("lock", list, sessionOps));
        }
        if (locks.getChildren().length) {
          screens.add(this.menuButton(ICON.lock, "Kilit", null, locks));
        } else {
          locks.dispose();
        }
        // Yönet ▸ Ses kontrolü (kullanıcı isteği 2026-11-24): sessize al/aç, düzey, en yüksek düzey sınırı (cihazda bekçi) —
        // bkz. ui.devices.SoundControl. Ekranlar kutucuğundaki ses simgesi aynı alt menüyü açar; araç çubuğunda Yönet aynası.
        const sound = ankamon.ui.devices.SoundControl.menu(os("Ses kontrolü", online), user);
        if (sound) {
          screens.add(this.menuButton(ankamon.ui.devices.SoundControl.ICON.sound, "Ses kontrolü", null, sound));
        }
        website(screens);
        // Yönet ▸ Görev yöneticisi ve Sohbet (kullanıcı isteği 2026-11-26: eskiden menünün üst düzeyinde ve araç çubuğunda ayrı
        // düğmeydiler). Görev yöneticisi: canlı SSH, çoklu seçimde bütün çevrim içi cihazlar TEK pencerede (ui.taskmgr.Window).
        // Sohbet: tek cihazda o cihazın penceresi, çoklu seçimde hepsine tek pencere (karşı taraf varsayılan salt okur; ui.chat.Window).
        if (can("taskmgr")) {
          subAdd(screens, ICON.taskmgr, "Görev yöneticisi" + count, () => ankamon.ui.taskmgr.Window.open(os("Görev yöneticisi", online), user));
        }
        if (can("devices.chat")) {
          const chatTargets = os("Sohbet", online);
          const chatCount = chatTargets.length > 1 ? ` (${chatTargets.length} cihaz)` : "";
          subAdd(screens, ICON.chat, "Sohbet" + chatCount, () => ankamon.ui.chat.Window.open(chatTargets.length ? chatTargets : [device]));
        }
        group(ICON.screenControl, "Yönet" + count, screens);
        if (gated) {
          display.dispose();
          const consent = this.menuButton(ICON.screen, "Ekran (onayınız gerekli)…", () => Kvkk.openSettings());
          consent.setUserData("ankamon.menuKey", "Ekran");
          consent.setUserData("ankamon.consentGate", true);   // araç çubuğunun Ekran düğmesi de bu maddeyi çalıştırır (ActionBar __leaves)
          consent.setUserData("ankamon.platforms", "*");      // cihazın işletim sistemine bağlı değil (Platforms.decorate kapatmasın)
          consent.setToolTipText("Cihaz ekranlarını görmek için önce kişisel verilerin korunması (KVKK) bildirimini kendi hesabınızla " +
            "onaylayın: tıklayınca onay bölümü açılır");
          menu.add(consent);
        } else {
          group(ICON.screen, "Ekran" + count, display);
        }
        group(ICON.run, "Komut çalıştır" + count, commands);

        // "Bilgi kartı" burada değil: Cihazlar sayfasındaki "Logları göster"in hemen altında (kullanıcı
        // isteği) — bkz. page.Devices __rowMenu.

        // Kullanıcı/oturum (eski etiketleri "Kullanıcılar", "Oturumlar" — kullanıcı isteği 2026-11-09, 2026-12-03; araç çubuğu
        // düğmesi de bu adla — ui.devices.ActionBar) ▸ Oturum aç ▸ <hesap>, Oturumu kapat, Oturumu kilitle, Oturumları sorgula,
        // Oturum geçmişi, Oturum hareketleri, Parola ayarla…, Kullanıcı ekle…, Kullanıcı sil…, Hesabı kilitle…, Kilitli hesaplar…
        const sessions = sub();
        // Grafik oturumu (X sunucusu) olmayan cihazda (masaüstüsüz sunucu / Lite imaj — oturum yoklaması no_graphics) oturum
        // açma/kapatma/kilitleme/sorgulama anlamsızdır: madde devre dışı, üstte nedeni (kullanıcı isteği 2026-12-13).
        // Hesap işlemleri (parola, ekle, sil, kilitle) grafik oturum istemez, açık kalır.
        const gfx = online.filter(b => b.no_graphics !== true);
        if (online.length && !gfx.length) {
          const note = this.menuButton(ankamon.ui.devices.ActionIcons.svg("deviceDesktopOff", 16),
            "Bu cihazda grafik oturum mevcut değil");
          note.setEnabled(false);
          sessions.add(note);
          sessions.add(new qx.ui.menu.Separator());
        }
        const gfxOnly = button => {
          button.setEnabled(gfx.length > 0);
          return button;
        };
        if (can("devices.login")) {
          sessions.add(gfxOnly(this.menuButton(ICON.sessions, "Oturum aç" + count, null,
            this.__accountMenu(os("Oturum aç", gfx), "açılır", (acc, label) => this.__login(os("Oturum aç", gfx), acc, label, sessionOps)))));
          sessions.add(gfxOnly(this.menuButton(ICON.logout, "Oturumu kapat" + count, () => this.sessionAction("logout", gfx, sessionOps))));
          // Yalnız açık (ve kilitli olmayan) oturumu olan cihazlar (kullanıcı isteği 2026-11-11: oturumsuz cihazda hiçbir
          // şey yapılmasın, "bir şey yapılmadı" iletisi de çıkmasın). Oturum bilgisi gelmeyen çağıranda cihaz uygun sayılır.
          const lockable = gfx.filter(b => (b.session_username === undefined || !!b.session_username) && b.session_locked !== true);
          stateAdd(sessions, ICON.lock, "Oturumu kilitle" + (lockable.length > 1 ? ` (${lockable.length} cihaz)` : ""), lockable,
            list => this.sessionAction("lock", list, sessionOps));
        }
        if (can("screen")) {
          // Ekranlar önizlemesinde sonuç kutucukların sol altında, grid'de iş penceresinde görünür; her
          // iki durumda da Cihazlar grid'inin "Oturum" sütunu güncellenir (bkz. runner whoami dalı).
          sessions.add(gfxOnly(this.menuButton(ICON.sessions, "Oturumları sorgula" + count, () =>
            (sessionOps ? sessionOps.query(gfx) : this.__job({ type: "whoami", device_ids: gfx.map(b => b.id) }, "Oturumları sorgula")))));
        }
        sessionHistory(sessions);
        if (can("logs")) {
          // Oturum hareketleri: Oturumlar ▸ Hareketler bu cihaza süzülmüş açılır (bkz. ui.sessions.Movements).
          subAdd(sessions, ICON.movements, "Oturum hareketleri", () => qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, {
            page: "sessions", movements: { device_id: device.id, device_name: device.label || device.hostname || device.ip }
          }));
        }
        // Parola ayarla…: bir ya da birçok hesaba ortak parola; etapadmin/root ayrı bölümde, kendi
        // parolasıyla ve ayrı yetkiyle (bkz. setPasswords; işi hazır işlem "user-password" yapar).
        if (can("devices.passwords")) {
          subAdd(sessions, ICON.password, "Parola ayarla…" + count, () => this.setPasswords(os("Parola ayarla…", online), user));
        }
        // Kullanıcı sil…: hesap(lar) seçilir, dosyaları silme varsayılan açık (bkz. deleteUsers; işi
        // hazır işlem "user-delete" yapar — Komut çalıştır listesinde de var).
        if (can("devices.users")) {
          // Kullanıcı ekle…: hazır işlem "user-add" (Komut çalıştır listesindeki) seçili açılır — kullanıcı isteği 2026-11-09.
          if (can("actions")) {
            subAdd(sessions, "＋", "Kullanıcı ekle…" + count, () => this.run(online, user, "user-add"));
          }
          subAdd(sessions, ICON.delete, "Kullanıcı sil…" + count, () => this.deleteUsers(os("Kullanıcı sil…", online)));
          // Hesap kilidi (kullanıcı isteği 2026-12-03): parola/PIN/USB/QR ile girişi kapatır, istenirse açık oturumu da; kilitliler
          // görülüp açılır (bkz. ui.devices.AccountLock; işi hazır işlemler user-lock / user-unlock / user-lock-list yapar).
          const AccountLock = ankamon.ui.devices.AccountLock;
          subAdd(sessions, AccountLock.ICON.lock, "Hesabı kilitle…" + count, () => AccountLock.lock(os("Hesabı kilitle…", online), user));
          subAdd(sessions, AccountLock.ICON.locked, "Kilitli hesaplar…" + count, () => AccountLock.openLocked(os("Kilitli hesaplar…", online), user));
        }
        group(ICON.sessions, "Kullanıcı/oturum", sessions);

        // Dosyalar ▸ Dosya yöneticisi, Bilgisayarlar arasında kopyala, Dosyaları dağıt/topla, Yedekle/Geri al (kullanıcı isteği: eski
        // "Yedekle" + "Dosya yöneticisi" tek grupta; Dosya yöneticisi ilk sırada). Bilgisayarı aç/kapat
        // çiftinin hemen üstünde.
        // Yalnız araç çubuğunda (kullanıcı isteği 2026-12-23: Liste, Ekranlar ve Mimari'de cihazın sağ menüsünden Dosyalar kalktı);
        // çubuğun Dosyalar düğmesi menüyü forBar içinde kurar. Bu gruba asılan eklenti maddeleri de öyle (managedDeviceMenuBody).
        const files = sub();
        const inBar = ankamon.ext.Extensions.buildingBar();
        if (inBar && can("filemanager")) {
          // Tek cihazda alt menü: kullanıcı dizinleri + sabit ve harici diskler (kullanıcı isteği 2026-12-28).
          const drives = devices.length === 1 ? this.filemanagerMenu(device) : null;
          files.add(this.menuButton(ICON.filemanager, "Dosya yöneticisi", drives ? null : () => this.filemanager(device), drives));
          // İki panelli gezgin: bu cihazın kullanıcı dizinlerinden başka bir cihaza kopyalama.
          subAdd(files, ICON.copy, "Bilgisayarlar arasında kopyala", () => ankamon.ui.files.CopyWindow.open(device, user));
          // Toplu: bu bilgisayardan seçili cihazlardaki kullanıcıların bir konumuna (varsayılan Masaüstü) ve
          // tersi; tek pencerede "Dağıt" ve "Topla" sekmeleri (bkz. ui.files.BulkWindow). Cihaz seçimi değiştirilebilir.
          subAdd(files, ICON.bulk, "Dosyaları dağıt/topla" + count, () => ankamon.ui.files.BulkWindow.open(os("Dosyaları dağıt/topla", online), user));
        }
        if (inBar && (can("devices.backup") || can("devices.restore") || can("devices.removable_backup"))) {
          files.add(this.menuButton(ICON.backup, "Yedekle/Geri al" + count, () => ankamon.ui.homebackup.Window.open(os("Yedekle/Geri al", online), user)));
        }
        group(ICON.filemanager, "Dosyalar", files);
        // Wi-Fi Monitör artık ankamon-wifi eklentisinde (kullanıcı isteği 2026-11-23): yüklü ve etkinse maddeyi kendisi ekler
        // (Extensions.addDeviceMenu — araç çubuğunda "Wi-Fi" düğmesiyle).
      } else {
        // Kapalı cihazda en olası iş onu açmak: Bilgisayarı aç (WoL) ve güç seçenekleri EN ÜSTTE (kullanıcı
        // isteği). Geçmiş yine anlamlı: "Kullanıcı/oturum" yalnız "Oturum geçmişi" ile, altında.
        power();
        const sessions = sub();
        sessionHistory(sessions);
        group(ICON.sessions, "Kullanıcı/oturum", sessions);
      }
      if (device.online) {
        power();
      }
      return menu.getChildren().length ? menu : null;
    },

    /** Web sitesi aç: ön izlemeli pencere (ui.devices.WebsiteOpenWindow); "Aç" açık oturumlu cihazlarda görev başlatır. */
    openWebsite(devices) {
      ankamon.ui.devices.WebsiteOpenWindow.open(devices,
        url => this.__job({ type: "open_url", url, device_ids: devices.map(b => b.id) }, "Web sitesi aç"));
    },

    /**
     * Kullanıcılar ▸ Kullanıcı sil…: seçili (çevrimiçi) cihazlardaki hesaplar tek listede (çoklu seçimde
     * birleşik; her hesabın kaç cihazda olduğu yazılır), silinecekler işaretlenir. "Tüm dosyaları sil"
     * varsayılan açık (kullanıcı isteği). İşi hazır işlem "user-delete" yapar (bkz. actions/user-delete):
     * hesabı olmayan cihazda o kullanıcı atlanır. Sonrasında hesap listesi önbellekleri düşürülür.
     */
    async deleteUsers(devices) {
      if (!devices.length) {
        ankamon.ui.Dialog.alert("Çevrimiçi cihaz yok.");
        return;
      }
      const esc = qx.bom.String.escape;
      const where = devices.length > 1 ? `${devices.length} cihaz` : esc(devices[0].label || devices[0].hostname || devices[0].ip);
      const win = ankamon.ui.Dialog.window(`Kullanıcı sil — ${devices.length > 1 ? devices.length + " cihaz" : devices[0].label || devices[0].hostname || devices[0].ip}`, 480);
      const status = new qx.ui.basic.Label("Hesaplar yükleniyor…").set({ rich: true, wrap: true, textColor: "app-muted" });
      win.add(status);
      // Listenin üstünde süzme kutusu: ad ya da tam adda geçen metne göre (işaretli olanlar gizlense de seçili kalır).
      const filter = new qx.ui.form.TextField().set({ placeholder: "Süz… (kullanıcı adı ya da tam ad)", liveUpdate: true });
      // Dolu süzgeç kutusu vurgu tonuna boyanır (kullanıcı isteği 2026-11-26, bkz. ui.table.ActiveFilterTint).
      ankamon.ui.table.ActiveFilterTint.attach(filter);
      win.add(filter);
      const list = new qx.ui.container.Composite(new qx.ui.layout.VBox(4));
      // Scroll içeriği kadar büyümez: yükseklik hesaplar gelince satır sayısına göre verilir.
      const scroll = new qx.ui.container.Scroll(list).set({ height: 60 });
      win.add(scroll, { flex: 1 });
      const allFiles = new qx.ui.form.CheckBox("Kullanıcının tüm dosyalarını sil (ev dizini dahil)").set({ value: true });
      win.add(allFiles);
      const del = new qx.ui.form.Button("Sil").set({ enabled: false });
      ankamon.ui.Dialog.buttons(win, [del]);
      win.open();

      // Hesaplar: her cihazdan (önbellekten ya da "accounts" görevinden), ada göre birleştirilir.
      const results = await Promise.allSettled(devices.map(b => this.__accounts(b)));
      const merged = new Map();
      results.forEach(r => (r.status === "fulfilled" ? r.value : []).forEach(acc => {
        const hit = merged.get(acc.name) || { acc, n: 0 };
        hit.n++;
        merged.set(acc.name, hit);
      }));
      const failed = results.filter(r => r.status === "rejected").length;
      const boxes = [];
      const update = () => del.setEnabled(boxes.some(b => b.getValue()));
      // Cihazın yönetici hesabı listelenmez (sunucu da reddeder — bkz. JobsApi::UNDELETABLE_USERS).
      [...merged.values()].filter(({ acc }) => !["etapadmin", "root"].includes(acc.name)).forEach(({ acc, n }) => {
        const label = (acc.full_name && acc.full_name !== acc.name ? `${esc(acc.full_name)} (${esc(acc.name)})` : esc(acc.name)) +
          (devices.length > 1 ? ` <span style="opacity:.7">— ${n}/${devices.length} cihazda</span>` : "");
        const box = new qx.ui.form.CheckBox(label).set({ model: acc.name, rich: true });
        box.addListener("changeValue", update);
        box.setUserData("search", `${acc.name} ${acc.full_name || ""}`.toLocaleLowerCase("tr"));
        boxes.push(box);
        list.add(box);
      });
      const rootHeight = (qx.core.Init.getApplication().getRoot().getBounds() || { height: 800 }).height;
      // Daha uzun liste (kullanıcı isteği): en az ~12 satırlık yer, ekrana sığdığı kadar.
      // Pencerenin geri kalanı (başlık, durum, süzme kutusu, dosya seçeneği, düğmeler) ~330 px.
      scroll.setHeight(Math.max(Math.min(300, rootHeight - 330), Math.min(boxes.length * 24 + 8, rootHeight - 330)));
      filter.addListener("changeValue", () => {
        const q = (filter.getValue() || "").trim().toLocaleLowerCase("tr");
        boxes.forEach(b => b.setVisibility(!q || b.getUserData("search").includes(q) ? "visible" : "excluded"));
      });
      qx.ui.core.queue.Manager.flush(); // yeni yükseklik uygulanmadan center() eski boyuta göre ortalar
      win.center();
      status.setValue(boxes.length
        ? "Silinecek kullanıcıları işaretleyin." + (failed ? ` <span style="color:#c42b1c">${failed} cihazın hesapları okunamadı.</span>` : "")
        : "Silinebilecek kullanıcı hesabı bulunamadı" + (failed ? " (hesaplar okunamadı)." : "."));

      del.addListener("execute", async () => {
        const names = boxes.filter(b => b.getValue()).map(b => b.getModel());
        const files = allFiles.getValue();
        const shown = names.map(n => "• " + esc(n)).join("<br>");
        const ok = await ankamon.ui.Dialog.confirm(
          `<b>${where}</b> üzerinde ${names.length} kullanıcı <b>kalıcı olarak</b> silinsin mi?<br><br>${shown}<br><br>` +
          (files
            ? "Ev dizinleri ve sistemin başka yerlerindeki tüm dosyaları da <b>silinecek</b>; geri alınamaz."
            : "Yalnız hesaplar silinecek; dosyaları cihazda kalacak.") +
          "<br>Açık oturumları ve çalışan programları önce kapatılır.", "Sil");
        if (!ok) {
          return;
        }
        win.close();
        devices.forEach(b => delete this.__accountsCache[b.id]);
        this.__job({
          type: "action", action: "user-delete", device_ids: devices.map(b => b.id),
          values: { KULLANICILAR: names.join(", "), DOSYALAR: files ? "tum" : "koru" }
        }, `Kullanıcı sil — ${names.join(", ")}`);
      });
    },

    /**
     * Kullanıcılar ▸ Parola ayarla…: seçili (çevrimiçi) cihazlardaki hesaplar tek listede (bkz. deleteUsers);
     * işaretlenen hesaplara ortak bir parola verilir. Cihazın yönetici hesapları (root; seçimde Pardus ETAP varsa etapadmin) bu
     * listede YOKTUR — gözden kaçıp öğrenci hesaplarıyla aynı parolayı almasınlar diye ayrı bir bölümde,
     * varsayılan kapalı, her biri kendi parolasıyla ve kendi yetkisiyle ("devices.passwords.<hesap>")
     * ayarlanır. Her parola iki kutuya yazılır; sonunda onay alınır. Her parola grubu ayrı bir görevdir
     * (hazır işlem "user-password"; parola görev bitince sunucudan silinir, denetim kaydına maskeli yazılır).
     * İkinci sekme: root ve etapadmin parolası yalnız seçilen bilgisayarda (bkz. ui.devices.AdminPasswordPanel).
     */
    async setPasswords(devices, user) {
      if (!devices.length) {
        ankamon.ui.Dialog.alert("Çevrimiçi cihaz yok.");
        return;
      }
      const esc = qx.bom.String.escape;
      const can = feature => user.is_admin || user.features.includes(feature);
      // etapadmin Pardus ETAP'ın yönetici hesabıdır: bölümü yalnız seçimde ETAP cihaz varken (kullanıcı isteği 2026-12-07).
      const etap = this.etapIn(devices);
      const ADMIN = etap ? ["etapadmin", "root"] : ["root"];
      const where = devices.length > 1 ? `${devices.length} cihaz` : esc(devices[0].label || devices[0].hostname || devices[0].ip);
      const win = ankamon.ui.Dialog.window(`Parola ayarla — ${devices.length > 1 ? devices.length + " cihaz" : devices[0].label || devices[0].hostname || devices[0].ip}`, 560);
      // İki sekme: "Kullanıcılar" (toplu) ve yönetici hesapları (tek bilgisayarda, bkz. ui.devices.AdminPasswordPanel).
      const tabs = new qx.ui.tabview.TabView().set({ contentPadding: 0 });
      const pane = new qx.ui.tabview.Page("Kullanıcılar");
      pane.setLayout(new qx.ui.layout.VBox(12));
      pane.setPadding(10);
      tabs.add(pane);
      const ownAccounts = ADMIN.filter(name => can("devices.passwords." + name));
      if (ownAccounts.length) {
        tabs.add(new ankamon.ui.devices.AdminPasswordPanel(devices, ownAccounts));
      }
      win.setContentPadding(6);
      win.add(tabs, { flex: 1 });

      // Çift kutulu parola girişi: iki kutu ve anlık eşleşme notu. check() → hata metni ya da null.
      const pairs = [];
      const pairBox = bootWipe => {
        const box = new qx.ui.container.Composite(new qx.ui.layout.Grid(8, 6));
        box.getLayout().setColumnFlex(1, 1);
        const first = new qx.ui.form.PasswordField().set({ placeholder: "Yeni parola", liveUpdate: true });
        const second = new qx.ui.form.PasswordField().set({ placeholder: "Yeni parola (tekrar)", liveUpdate: true });
        const note = new qx.ui.basic.Label("").set({ rich: true });
        [first, second].forEach(f => f.getContentElement().setAttribute("autocomplete", "new-password"));
        box.add(new qx.ui.basic.Label("Parola:").set({ alignY: "middle" }), { row: 0, column: 0 });
        box.add(first, { row: 0, column: 1 });
        // Rastgele parola düğmesi + Göster (ui.PasswordDice): üretilen parola iki kutuya yazılır ve gösterilir.
        box.add(ankamon.ui.PasswordDice.controls([first, second]), { row: 0, column: 2 });
        box.add(new qx.ui.basic.Label("Tekrar:").set({ alignY: "middle" }), { row: 1, column: 0 });
        box.add(second, { row: 1, column: 1 });
        box.add(note, { row: 2, column: 1, colSpan: 2 });
        if (bootWipe) {
          // Uzun açıklama sarmalı ipucunda (tek satır ekranı boydan boya geçiyordu — kullanıcı bildirimi 2026-11-13).
          const tip = ankamon.ui.ToolTipPolicy.wrapped(this.BOOT_WIPE_HINT);
          box.add(new qx.ui.basic.Label(this.BOOT_WIPE_NOTE).set({ textColor: "app-warn", toolTip: tip, alignY: "middle" }), { row: 1, column: 2 });
          first.setToolTip(tip);
        }
        const pair = {
          box, first, second,
          value: () => first.getValue() || "",
          check() {
            const a = first.getValue() || "";
            const b = second.getValue() || "";
            if (!a) {
              return "Parola boş.";
            }
            if (a.length > 128) {
              return "Parola en çok 128 karakter olabilir.";
            }
            // Sunucu baştaki/sondaki boşlukları kırpar; kullanıcı bilmeden farklı bir parola almasın.
            if (a !== a.trim()) {
              return "Parola boşlukla başlayıp bitemez.";
            }
            if (/[\x00-\x1f\x7f]/.test(a)) {
              return "Parola denetim karakteri içeremez.";
            }
            return a === b ? null : "İki kutudaki parolalar aynı değil.";
          },
          showNote() {
            const err = (first.getValue() || second.getValue()) ? this.check() : null;
            note.setValue(err ? `<span style="color:#c42b1c">${esc(err)}</span>`
              : first.getValue() ? '<span style="color:#2fa84a">✓ Parolalar eşleşiyor</span>' : "");
          }
        };
        [first, second].forEach(f => f.addListener("changeValue", () => {
          pair.showNote();
          update();
        }));
        pairs.push(pair);
        return pair;
      };

      // 1) Kullanıcı hesapları: süzme kutusu + işaretlenebilir liste + ortak parola.
      const status = new qx.ui.basic.Label("Hesaplar yükleniyor…").set({ rich: true, wrap: true, textColor: "app-muted" });
      pane.add(status);
      const filter = new qx.ui.form.TextField().set({ placeholder: "Süz… (kullanıcı adı ya da tam ad)", liveUpdate: true });
      // Dolu süzgeç kutusu vurgu tonuna boyanır (kullanıcı isteği 2026-11-26, bkz. ui.table.ActiveFilterTint).
      ankamon.ui.table.ActiveFilterTint.attach(filter);
      const all = new qx.ui.form.CheckBox("Görünenlerin tümü");
      const top = new qx.ui.container.Composite(new qx.ui.layout.HBox(10).set({ alignY: "middle" }));
      top.add(filter, { flex: 1 });
      top.add(all);
      pane.add(top);
      const list = new qx.ui.container.Composite(new qx.ui.layout.VBox(4));
      const scroll = new qx.ui.container.Scroll(list).set({ height: 60 });
      pane.add(scroll, { flex: 1 });
      const users = pairBox(etap);
      pane.add(users.box);

      // 2) Yönetici hesapları: yalnız yetkisi olanlar; her biri ayrı onay kutusu ve ayrı çift kutulu parola.
      const admins = ADMIN.filter(name => can("devices.passwords." + name)).map(name => {
        const group = new qx.ui.groupbox.GroupBox(name === "root" ? "⚠ Cihaz yönetici hesabı" : "⚠ etapadmin (ikinci yönetici hesabı)")
          .set({ layout: new qx.ui.layout.VBox(6) });
        const box = new qx.ui.form.CheckBox(`<b>${name === "root" ? "Cihaz yönetici hesabının" : name}</b> parolasını da ayarla (ayrı parola)`).set({ rich: true });
        group.add(box);
        if (name === "root") {
          group.add(new qx.ui.basic.Label('<span style="color:#c42b1c">Ankamon cihazlara bu hesapla bağlanır: yeni parola bu cihazlar ' +
            "için kaydedilir, bağlantı onunla sürer. Genel parola (Ayarlar ▸ Cihaz erişimi) değişmez.</span>")
            .set({ rich: true, wrap: true }));
        }
        const pair = pairBox();
        pair.box.setVisibility("excluded");
        group.add(pair.box);
        box.addListener("changeValue", e => {
          pair.box.setVisibility(e.getData() ? "visible" : "excluded");
          update();
          qx.ui.core.queue.Manager.flush(); // pencere uzadı/kısaldı: ekranda kalsın
          win.center();
        });
        pane.add(group);
        return { name, box, pair };
      });

      // Düğme neden kapalı: eksik/hatalı olan her şey düğmelerin üstünde, canlı.
      const problems = new qx.ui.basic.Label("").set({ rich: true, wrap: true });
      pane.add(problems);
      const apply = new qx.ui.form.Button("Parolayı ayarla").set({ enabled: false });
      ankamon.ui.Dialog.buttons(pane, [apply]);
      const boxes = [];
      const chosen = () => boxes.filter(b => b.getValue()).map(b => b.getModel());
      // Bir şey seçildiyse ve seçilen her grubun parolası geçerliyse etkin.
      const errors = () => {
        const out = [];
        const names = chosen();
        if (names.length && users.check()) {
          out.push("Kullanıcılar: " + users.check());
        }
        admins.filter(a => a.box.getValue()).forEach(a => {
          const err = a.pair.check();
          if (err) {
            out.push(`${a.name}: ${err}`);
          } else if (names.length && a.pair.value() === users.value()) {
            // Gözden kaçmaya karşı: yönetici hesabı öğrenci hesaplarıyla aynı parolayı alamaz.
            out.push(`${a.name}: parolası kullanıcı hesaplarınınkiyle aynı olamaz.`);
          }
        });
        if (!names.length && !admins.some(a => a.box.getValue())) {
          out.push("Parolası ayarlanacak bir hesap seçin.");
        }
        return out;
      };
      const update = () => {
        users.box.setEnabled(boxes.some(b => b.getValue()));
        const errs = errors();
        apply.setEnabled(!errs.length);
        problems.setValue(errs.map(e => `<span style="color:#c42b1c">• ${esc(e)}</span>`).join("<br>"));
      };
      win.open();

      const results = await Promise.allSettled(devices.map(b => this.__accounts(b)));
      const merged = new Map();
      results.forEach(r => (r.status === "fulfilled" ? r.value : []).forEach(acc => {
        const hit = merged.get(acc.name) || { acc, n: 0 };
        hit.n++;
        merged.set(acc.name, hit);
      }));
      const failed = results.filter(r => r.status === "rejected").length;
      [...merged.values()].filter(({ acc }) => !ADMIN.includes(acc.name)).forEach(({ acc, n }) => {
        const label = (acc.full_name && acc.full_name !== acc.name ? `${esc(acc.full_name)} (${esc(acc.name)})` : esc(acc.name)) +
          (devices.length > 1 ? ` <span style="opacity:.7">— ${n}/${devices.length} cihazda</span>` : "");
        const box = new qx.ui.form.CheckBox(label).set({ model: acc.name, rich: true });
        box.addListener("changeValue", update);
        box.setUserData("search", `${acc.name} ${acc.full_name || ""}`.toLocaleLowerCase("tr"));
        boxes.push(box);
        list.add(box);
      });
      const visible = () => boxes.filter(b => b.getVisibility() === "visible");
      all.addListener("execute", () => visible().forEach(b => b.setValue(all.getValue())));
      filter.addListener("changeValue", () => {
        const q = (filter.getValue() || "").trim().toLocaleLowerCase("tr");
        boxes.forEach(b => b.setVisibility(!q || b.getUserData("search").includes(q) ? "visible" : "excluded"));
        all.setValue(visible().length > 0 && visible().every(b => b.getValue()));
      });
      // Liste en çok ~13 satır; pencere ekrandan uzun olamaz — yönetici bölümü açılınca küçülen liste olur
      // (Scroll esnek: VBox fazlayı ondan keser).
      const rootHeight = (qx.core.Init.getApplication().getRoot().getBounds() || { height: 800 }).height;
      win.setMaxHeight(rootHeight - 20);
      scroll.set({ minHeight: 96, height: Math.min(boxes.length * 24 + 8, 320) });
      qx.ui.core.queue.Manager.flush();
      win.center();
      status.setValue((boxes.length
        ? "Parolası ayarlanacak kullanıcıları işaretleyin; işaretlenenlerin hepsine aynı parola verilir."
        : "Listelenecek kullanıcı hesabı bulunamadı" + (failed ? " (hesaplar okunamadı)." : ".")) +
        (failed && boxes.length ? ` <span style="color:#c42b1c">${failed} cihazın hesapları okunamadı.</span>` : ""));
      update();

      apply.addListener("execute", async () => {
        const errs = errors();
        if (errs.length) {
          ankamon.ui.Dialog.alert(errs.map(esc).join("<br>"));
          return;
        }
        const names = chosen();
        const picked = admins.filter(a => a.box.getValue());
        const lines = [];
        if (names.length) {
          lines.push(`${names.length} kullanıcı (aynı parola): ` + names.map(esc).join(", "));
        }
        picked.forEach(a => lines.push(`<b style="color:#c42b1c">${a.name === "root" ? "cihaz yönetici hesabı" : a.name}</b> — ayrı parola` +
          (a.name === "root" ? ' <span style="color:#c42b1c">(Ankamon bu cihazlara yeni parolayla bağlanır)</span>' : "")));
        const ok = await ankamon.ui.Dialog.confirm(
          `<b>${where}</b> üzerinde şu hesapların parolası değiştirilsin mi?<br><br>${lines.map(l => "• " + l).join("<br>")}` +
          "<br><br>Açık oturumlar kapanmaz; yeni parola bir sonraki girişte geçerli olur.", "Parolayı ayarla");
        if (!ok) {
          return;
        }
        win.close();
        const job = (accounts, password, caption) => this.__job({
          type: "action", action: "user-password", device_ids: devices.map(b => b.id),
          values: { KULLANICILAR: accounts.join(", "), PAROLA: password }
        }, caption);
        if (names.length) {
          job(names, users.value(), `Parola ayarla — ${names.length > 3 ? names.length + " kullanıcı" : names.join(", ")}`);
        }
        picked.forEach(a => job([a.name], a.pair.value(), `Parola ayarla — ${a.name}`));
      });
    },

    /**
     * Tek pencerede hem hazır işlem kataloğunu hem serbest komutu sunar (eski ayrı "Uzaktan işlemler" /
     * "Toplu komut" birleştirildi). Üstte serbest komut kutusu (işletim sistemi ailesi başına), altında hazır komutlar
     * AÇILIR LİSTESİ (kullanıcı isteği 2026-12-07; açılan katmanda arama + kategori ağacı, renksiz — önce pencerede sürekli
     * açık renkli ağaç); listeden komut seçilince komut kutusu kapanır, seçilen hazır işlemin açıklaması + parametre formu
     * gösterilir. Liste web terminalin Hazır komutlar menüsüyle aynı kaynaktan (ui.devices.ReadyCommandCatalog).
     * @param devices {Array} hedef cihazlar
     * @param user {Map} oturum sahibi — hangi seçeneklerin sunulacağını (actions/shell yetkisi) belirler
     * @param preselect {String?} pencere bu hazır işlem (actions/<id>) seçili açılır — ör. Bakım ▸ Sensörler
     *   uyarısındaki kurulum bağlantıları; işlem listede yoksa (yetki) ilk satır kalır
     *
     * Eklentilerin hazır komutları (ankamon.ext.Extensions.addReadyCommandSource — ör. TiHA adımları) listenin sonunda
     * kendi kategorileriyle; seçilip Çalıştır'a basılınca eklentinin kendi yolu (penceresi/onayı) çalışır. Listenin üstündeki
     * "Sabitle" düğmesi seçili hazır komutu Komut menüsüne sabitler (ui.devices.ReadyCommandPins — kullanıcı
     * isteği 2026-11-23); sabit olanların başında ★.
     */
    async run(devices, user, preselect = null) {
      const ids = devices.map(b => b.id);
      if (!ids.length) {
        ankamon.ui.Dialog.alert("Önce bir ya da daha fazla cihaz işaretleyin.");
        return;
      }
      const canCommand = user.is_admin || user.features.includes("shell");
      // Hazır komut kataloğu: çekirdek işlemleri ("actions" yetkisiyle) + eklentilerin hazır komutları — web terminalin Hazır
      // komutlar menüsüyle TEK kaynak (ui.devices.ReadyCommandCatalog; kullanıcı isteği 2026-12-07: iki liste aynı olsun).
      const Catalog = ankamon.ui.devices.ReadyCommandCatalog;
      let catalog;
      try {
        catalog = await Catalog.load(devices, user);
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      const { actions, extEntries } = catalog;
      const Pins = ankamon.ui.devices.ReadyCommandPins;
      const pinEntry = model => Catalog.pinEntry(model);
      Pins.refreshLabels(user, actions.map(pinEntry).concat(extEntries.map(e => pinEntry({ extEntry: e }))));

      // İşletim sistemine göre (kullanıcı isteği 2026-11-12; platforms/README.md): üstte hedeflerin aile dağılımı; hazır
      // işlemler desteklediği aileleri gösterir, seçili cihazların hiçbirinde betiği olmayan işlem listelenmez; serbest
      // komutta seçimde bulunan her aile için ayrı kutu (Linux/macOS bash, Windows PowerShell) — her cihaza kendi
      // ailesinin komutu gider (worker runner _command_for).
      const P = ankamon.ui.devices.Platforms;
      await P.load().catch(() => {});
      const present = P.counts(devices).map(([f]) => f);
      // Tek cihazda başlıkta cihazın kod adı (kullanıcı isteği 2026-12-22; «1 cihaz» yerine).
      const only = devices.length === 1 ? devices[0] : null;
      const target = only ? (only.label || only.name || only.hostname || only.ip || `#${only.id}`) : `${ids.length} cihaz`;
      const win = ankamon.ui.Dialog.window(`Komut çalıştır — ${target}`, 680);
      // Hedefler: işletim sistemi simgeli minik kutular (kullanıcı isteği 2026-12-29).
      win.add(new ankamon.ui.devices.CommandTargetBed(devices, 680 - 2 * win.getContentPaddingLeft()));
      // Düzen (kullanıcı isteği 2026-12-04): üstte komut yazım kutusu (serbest komut), altında hazır komutlar AĞACI — kategoriler
      // kendi renklerinde klasör, komutlar altlarında aynı renkte. Ağaçtan bir komut seçilince yazım kutusu kapanır (çalışacak olan
      // seçili hazır komuttur); listede seçili komuta yeniden tıklamak seçimi kaldırıp kutuyu açar (ayrı «Seçimi kaldır» düğmesi yok —
      // kullanıcı isteği 2026-12-16). Önce: tek açılır liste, ilk satırı "— Serbest komut —".
      const shells = canCommand ? present.filter(f => P.supports("Hazır / Serbest komut çalıştır", f)) : [];
      const commandArea = {};
      if (shells.length) {
        // Aile başına komut kutusu (yalnız seçimde bulunan ve serbest komutu destekleyen aileler).
        const other = present.filter(f => !shells.includes(f));
        win.add(new qx.ui.basic.Label("<b>Komut yazın</b> — her cihaza kendi işletim sisteminin kutusundaki komut gider; boş bırakılan " +
          "sistemdeki cihazlar atlanır." + (other.length ? ` ${other.map(f => P.label(f)).join(", ")} cihazlarda serbest komut tanımlı değil.` : ""))
          .set({ rich: true, wrap: true }));
        const hint = { linux: "ör. systemctl restart prometheus-node-exporter", windows: "ör. Get-Service | Where-Object Status -eq 'Running'",
          macos: "ör. softwareupdate -l" };
        shells.forEach(f => {
          const fam = P.catalog().families[f] || {};
          const n = P.counts(devices).find(([x]) => x === f)[1];
          win.add(new qx.ui.basic.Label(`<b>${qx.bom.String.escape(P.label(f))}</b> — ${n} cihaz · ${fam.shell === "powershell" ? "PowerShell" : "bash"}`)
            .set({ rich: true, marginTop: 2 }));
          commandArea[f] = new qx.ui.form.TextArea("").set({ font: "app-mono", height: shells.length > 1 ? 70 : 100, placeholder: hint[f] || "",
            showToolTipWhenDisabled: true });
          win.add(commandArea[f]);
        });
      }
      const famText = a => (a.platforms || ["linux"]).map(f => P.label(f)).join(", ");
      // Hazır komutlar AÇILIR LİSTE (kullanıcı isteği 2026-12-07; önce pencerede sürekli açık, renkli ağaç): arama + kategori ağacı
      // ortak bileşende (ui.devices.ReadyCommandPicker — görev yöneticisinin Yeni görev çalıştır penceresi de kullanır). Hedeflerin
      // hiçbirinin desteklemediği komut listede görünmez (kullanıcı isteği 2026-12-01; 2026-12-04 yinelendi) — süzme ve sıra
      // ReadyCommandCatalog.groups'ta (web terminal menüsüyle aynı).
      const picker = new ankamon.ui.devices.ReadyCommandPicker(catalog.groups, user,
        shells.length ? "— Hazır komut seçin (seçilmezse yukarıya yazılan komut çalışır) —" : "— Hazır komut seçin —");
      const listed = picker.getCount() > 0;
      if (!listed && !shells.length) {
        picker.destroy();
        ankamon.ui.Dialog.alert(`Seçili cihazlarda (${qx.bom.String.escape(P.summary(devices))}) çalıştırabileceğiniz komut yok.`);
        win.close();
        return;
      }
      win.addListener("close", () => picker.destroy()); // açılır katmanı köke eklidir
      const current = () => picker.getChoice();

      // Seçili hazır komutu Komut menüsüne (sağ menü Komut çalıştır ▸ ve araç çubuğu Komut düğmesi) sabitle / kaldır.
      const pinBtn = new qx.ui.form.Button("").set({ padding: [2, 8] });
      const listHead = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" })).set({ marginTop: shells.length ? 8 : 0 });
      listHead.add(new qx.ui.basic.Label("<b>Hazır komutlar</b>").set({ rich: true }));
      listHead.add(picker, { flex: 1 });
      listHead.add(pinBtn);
      if (listed) {
        win.add(listHead);
      }
      const syncPin = () => {
        const model = current();
        const pinned = !!model && Pins.isPinned(user, pinEntry(model).key);
        pinBtn.set({
          label: pinned ? "★ Sabitlendi" : "☆ Sabitle", enabled: !!model,
          toolTipText: !model ? "Sabitlemek için listeden bir hazır komut seçin (serbest komut sabitlenemez)."
            : pinned ? "Komut menüsünde sabit — tıklayınca sabitleme kalkar."
              : "Komut menüsüne sabitle: sağ menüde Komut çalıştır ▸ altında ve araç çubuğundaki Komut düğmesinde doğrudan madde olur."
        });
      };
      pinBtn.addListener("execute", () => {
        if (!current()) {
          return;
        }
        Pins.toggle(user, pinEntry(current()));
        picker.refresh();
        syncPin();
      });
      const desc = new qx.ui.basic.Label("").set({ rich: true, wrap: true, textColor: "app-muted" });
      win.add(desc);
      const body = new qx.ui.container.Composite(new qx.ui.layout.VBox());
      win.add(body);

      let form = null;
      const showSel = () => {
        const action = current();
        body.removeAll().forEach(w => w.dispose());
        form = null;
        syncPin();
        // Hazır komut seçiliyken komut kutusu kapalı: çalışacak olan seçili komuttur (kullanıcı isteği 2026-12-04).
        Object.values(commandArea).forEach(area => area.set({ enabled: !action,
          toolTipText: action ? "Listeden bir hazır komut seçili — serbest komut yazmak için listeyi açıp seçili komuta yeniden tıklayın." : null }));
        if (!action) {
          desc.setValue(shells.length && listed ? "Yukarıya bir komut yazın ya da Hazır komutlar listesini açıp bir hazır komut seçin."
            : listed ? "Hazır komutlar listesini açıp bir hazır komut seçin." : "");
          return;
        }
        if (action.extEntry) {
          const entry = action.extEntry;
          const fams = entry.platforms || ["linux"];
          const skipped = devices.filter(b => !fams.includes(P.familyOf(b)));
          desc.setValue(qx.bom.String.escape(entry.hint || "") +
            `<br><span style="opacity:.8">Tanımlı olduğu sistemler: ${qx.bom.String.escape(famText(entry))}` +
            (skipped.length ? ` — <b>${skipped.length} cihaz (${qx.bom.String.escape(P.summary(skipped))}) atlanır</b>` : "") + "</span>" +
            `<br><b>${qx.bom.String.escape(entry.runNote || "Çalıştır, komutun kendi penceresini açar (ayarlar ve onay orada).")}</b>`);
          return;
        }
        const usable = present.filter(f => (action.platforms || ["linux"]).includes(f));
        // os_match (ör. yalnız Pardus ETAP): işletim sistemi adı bilinen ve eşleşmeyen cihazı worker da atlar.
        const skipped = devices.filter(b => !usable.includes(P.familyOf(b)) ||
          (b.os_name && !Catalog.osFits(action, [b])));
        desc.setValue(qx.bom.String.escape(Catalog.description(action, devices)) +
          `<br><span style="opacity:.8">Tanımlı olduğu sistemler: ${qx.bom.String.escape(famText(action))}` +
          (skipped.length ? ` — <b>${skipped.length} cihaz (${qx.bom.String.escape(P.summary(skipped))}) atlanır</b>` : "") + "</span>");
        if (action.ui) {
          // Kendi arayüzü olan hazır komut (ör. Disk editörü): Çalıştır o pencereyi açar.
          desc.setValue(desc.getValue() + `<br><b>${ids.length === 1 ? "Çalıştır, işlemin penceresini açar."
            : "Bu hazır komut tek cihazda çalışır — yalnız bir cihaz işaretleyin."}</b>`);
        } else {
          form = this.actionForm(action, devices, user);
          if (form) {
            body.add(form);
          }
        }
      };
      if (preselect) {
        picker.choose(preselect); // işlem listede yoksa (yetki) seçimsiz açılır
      }
      picker.addListener("changeChoice", showSel);
      showSel();

      // Vazgeç düğmesi yok: pencerenin kendi kapatma (×) düğmesi yeterli (kullanıcı isteği).
      // "Çalıştır" ek onay sormaz: pencere hemen kapanır, görev beklemeden başlar ve canlı çıktı
      // penceresi açılır (bkz. ui.Jobs) — seçim + Çalıştır zaten bilinçli bir onaydır.
      const runBtn = new qx.ui.form.Button("Çalıştır");
      runBtn.addListener("execute", async () => {
        const action = current();
        if (action && action.extEntry) {
          win.close();
          action.extEntry.run(devices, user);
          return;
        }
        if (!action) {
          const commands = {};
          Object.entries(commandArea).forEach(([f, area]) => {
            const text = (area.getValue() || "").trim();
            if (text) {
              commands[f] = text;
            }
          });
          if (!Object.keys(commands).length) {
            ankamon.ui.Dialog.alert(shells.length ? "Çalıştırmak için yukarıya bir komut yazın ya da listeden bir hazır komut seçin."
              : "Çalıştırmak için listeden bir hazır komut seçin.");
            return;
          }
          win.close();
          const now = await this.scheduleOfflineOffer(devices, user, { type: "command", commands }, "Serbest komut");
          if (now.length) {
            this.__job({ type: "command", commands, device_ids: now.map(b => b.id) }, "Komut çıktısı");
          }
          return;
        }
        if (action.ui) {
          if (ids.length !== 1) {
            ankamon.ui.Dialog.alert(`${action.title} tek cihazda çalışır — yalnız bir cihaz işaretleyin.`);
            return;
          }
          win.close();
          this.openActionUi(action, devices[0]);
          return;
        }
        let values = form ? form.values() : {};
        // Kullanıcı adı kutusu boşsa cihazdaki kullanıcılar listelenir, işaretlenenlerle çalışır (kullanıcı isteği 2026-12-10;
        // ui.devices.ReadyCommandAccountPicker). Liste kapatılırsa bu pencere açık kalır.
        const Accounts = ankamon.ui.devices.ReadyCommandAccountPicker;
        if (Accounts.needed(action, values)) {
          runBtn.setEnabled(false);
          values = await Accounts.complete(action, devices, values);
          if (!runBtn.isDisposed()) {
            runBtn.setEnabled(true);
          }
          if (!values) {
            return;
          }
        }
        if (!win.isDisposed()) {
          win.close();
        }
        const now = await this.scheduleOfflineOffer(devices, user, { type: "action", action: action.id, values }, action.title);
        if (now.length) {
          this.__job({ type: "action", action: action.id, device_ids: now.map(b => b.id), values }, `Komut çıktısı — ${action.title}`);
        }
      });
      ankamon.ui.Dialog.buttons(win, [runBtn]);
      win.open();
      if (!(preselect && picker.getChoice())) {
        win.addListenerOnce("appear", () => (shells.length ? commandArea[shells[0]] : picker).focus());
      }
    },

    /**
     * Hazır işlemin parametre formu (parametresi yoksa null) — Komut çalıştır ve web terminalin Hazır komutlar menüsü
     * (ui.ssh.TerminalActions) ortak kullanır.
     * @param action {Map} /api/actions öğesi
     * @param devices {Array?} hedef cihazlar — ETAP'a özgü not (açılışta parola sıfırlama) yalnız seçimde ETAP varsa
     * @param user {Map?} verilirse yetkisi yetmeyen seçenekler (options[].feature) gösterilmez; sunucu ayrıca denetler
     * @return {ankamon.ui.Form|null}
     */
    actionForm(action, devices = [], user = null) {
      const may = o => !o.feature || !user || user.is_admin || (user.features || []).includes(o.feature);
      const bootWipe = this.etapIn(devices);
      if (!action.params.length) {
        return null;
      }
      const form = new ankamon.ui.Form();
      action.params.forEach(p => {
        if (p.type === "select") {
          form.select(p.key, p.label, p.options.filter(may), p.default);   // kendi yetkisini isteyen seçenek (ör. yeniden başlat → power)
        } else if (p.type === "password") {
          // Gizli değer (ör. BIOS parolası): maskeli; tarayıcı kayıtlı oturum parolasını buraya
          // kendiliğinden doldurmasın diye "new-password" (Ankamon parolası BIOS'a yazılmasın).
          const field = form.password(p.key, p.label, null, p.boot_wipe_note && bootWipe ? { note: this.BOOT_WIPE_NOTE, hint: this.BOOT_WIPE_HINT } : null);
          field.getContentElement().setAttribute("autocomplete", "new-password");
        } else {
          // Kullanıcı adları kutusu (action.json "account_picker"): boş bırakılırsa çalıştırırken liste açılır — ipucunda söylenir.
          form.text(p.key, p.label, p.default, p.account_picker ? ankamon.ui.devices.ReadyCommandAccountPicker.PLACEHOLDER : null);
        }
      });
      // Salt okunur, başka alandan üretilen alan: yazıldıkça dolar (bkz. user-add "derive").
      action.params.filter(p => p.derive === "etap_username").forEach(p => {
        const target = form.getField(p.key).set({ readOnly: true, focusable: false });
        const source = form.getField(p.from).set({ liveUpdate: true });
        source.addListener("changeValue", e => target.setValue(this.etapUsername(e.getData())));
      });
      return form;
    },

    /**
     * Hazır işlemi Komut çalıştır penceresi olmadan çalıştırır — Komut menüsüne sabitlenmiş madde (ui.devices.ReadyCommandPins):
     * kendi arayüzü olan işlem (ör. Disk editörü) penceresini açar (tek cihaz); parametresi olan işlem önce parametre
     * penceresini; parametresizse action.json "confirm" verilmişse onay sorulur (menüden tek tıkla yeniden başlat/kapat
     * gibi işler kazara çalışmasın), sonra görev başlar ve canlı çıktı penceresi açılır.
     * @param action {Map} /api/actions öğesi
     * @param preset {Map?} neyin üzerinde çalışacağı belli çağrı (ui.devices.DiskIconMenu — kullanıcı isteği 2026-12-27): {values: {DISK:
     *   "sda"}, label: "Samsung… — /dev/sda", disk}. Parametre penceresi açılmaz; label onay sorusunda ve çıktı penceresinde yazar.
     * @param show {Function?} (görev kimliği sözü) → void: ham çıktı penceresi yerine çağıranın kendi sonuç penceresi (ör. ui.devices.BiosSetupMenu)
     */
    async runReadyAction(action, devices, user, preset = null, show = null) {
      const ids = devices.map(b => b.id);
      if (!ids.length) {
        return;
      }
      const esc = qx.bom.String.escape;
      if (action.ui) {
        if (ids.length !== 1) {
          ankamon.ui.Dialog.alert(`${esc(action.title)} tek cihazda çalışır — yalnız bir cihaz işaretleyin.`);
          return;
        }
        this.openActionUi(action, devices[0], preset);
        return;
      }
      const caption = `Komut çıktısı — ${action.title}` + (preset ? ` — ${preset.label}` : "");
      const form = preset ? null : this.actionForm(action, devices, user);
      const description = ankamon.ui.devices.ReadyCommandCatalog.description(action, devices);
      if (!form) {
        const values = preset ? preset.values : {};
        const where = preset ? `yalnız <b>${esc(preset.label)}</b> için` : ids.length > 1 ? `<b>${ids.length} cihazda</b>` : "seçili cihazda";
        if (action.confirm && !await ankamon.ui.Dialog.confirm(
          `<b>${esc(action.title)}</b> ${where} çalıştırılsın mı?` + (description ? `<br><br>${esc(description)}` : ""), "Çalıştır")) {
          return;
        }
        const now = await this.scheduleOfflineOffer(devices, user, { type: "action", action: action.id, values }, action.title);
        if (now.length) {
          this.__job({ type: "action", action: action.id, device_ids: now.map(b => b.id), values }, caption, show);
        }
        return;
      }
      const win = ankamon.ui.Dialog.window(`${action.title} — ${ids.length} cihaz`, 560);
      win.add(new ankamon.ui.devices.CommandTargetBed(devices, 560 - 2 * win.getContentPaddingLeft()));
      win.add(new qx.ui.basic.Label(esc(description)).set({ rich: true, wrap: true, textColor: "app-muted" }));
      win.add(form);
      const runBtn = new qx.ui.form.Button("Çalıştır");
      runBtn.addListener("execute", async () => {
        // Kullanıcı adı kutusu boşsa önce kullanıcı listesi (bkz. run; ui.devices.ReadyCommandAccountPicker).
        const Accounts = ankamon.ui.devices.ReadyCommandAccountPicker;
        let values = form.values();
        if (Accounts.needed(action, values)) {
          runBtn.setEnabled(false);
          values = await Accounts.complete(action, devices, values);
          if (!runBtn.isDisposed()) {
            runBtn.setEnabled(true);
          }
          if (!values) {
            return;
          }
        }
        if (!win.isDisposed()) {
          win.close();
        }
        const now = await this.scheduleOfflineOffer(devices, user, { type: "action", action: action.id, values }, action.title);
        if (now.length) {
          this.__job({ type: "action", action: action.id, device_ids: now.map(b => b.id), values }, caption, show);
        }
      });
      ankamon.ui.Dialog.buttons(win, [runBtn]);
      win.open();
    },

    /**
     * Kendi arayüzü olan hazır komutu (action.json "ui") tek cihazda açar — ör. "disk-editor" → ui.disk.DiskEditor.
     * @param action {Map} /api/actions öğesi
     * @param device {Map} hedef cihaz
     * @param preset {Map?} bkz. runReadyAction; disk: arayüz açılınca seçilecek disk
     */
    openActionUi(action, device, preset = null) {
      if (action.ui === "disk-editor") {
        ankamon.ui.disk.DiskEditor.open(device, preset && preset.disk);
      } else {
        ankamon.ui.Dialog.alert(`${action.title}: bu sürümde arayüzü yok.`);
      }
    },

    /**
     * «İstemci kur» hazır komutu (kullanıcı isteği 2026-12-22, 2026-12-25 — kur ve güncelle ayrı; ui.devices.ClientLifecycleCommands):
     * seçili cihazlardan henüz yönetilmeyenlere istemciyi kuran client_install işini başlatır (worker executor/client_lifecycle.py;
     * Windows'a Windows hesabıyla, yönetim kanallarından — Windows eklentisi). Yönetilebilen cihaza dokunmaz. Cihaz erişimi'nde
     * parolalı Windows hesabı yoksa sorulur (kullanıcı isteği 2026-12-24, ui.devices.WindowsAccountDialog). Çevrimdışı varlıklar
     * için «çevrimiçi olunca bir kez» zamanlaması önerilir.
     */
    async clientInstall(devices, user) {
      const title = "İstemci kur";
      const ids = (devices || []).map(b => b.id);
      if (!ids.length) {
        ankamon.ui.Dialog.alert("Önce bir ya da daha fazla cihaz işaretleyin.");
        return;
      }
      const account = await ankamon.ui.devices.WindowsAccountDialog.ensure({ device_ids: ids }, title);
      if (!account) {
        return;
      }
      const confirmed = account.asked || await ankamon.ui.Dialog.confirm(
        `<b>${title}</b> ${ids.length > 1 ? `<b>${ids.length} cihazda</b>` : "seçili cihazda"} çalıştırılsın mı?` +
        "<br><br>Henüz yönetilmeyen cihazlara istemci kurulur: Windows'a Windows hesabıyla (dosya paylaşımı, WinRM ya da WMI " +
        "üzerinden), Linux'a uzaktan yönetim servisiyle (cihazın önce onaylanmış olması gerekir). Zaten yönetilebilen cihazlara " +
        "dokunulmaz. Cihaz yönetici hesapları (Ayarlar ▸ Cihaz erişimi) sırayla denenir.", "Çalıştır");
      if (!confirmed) {
        return;
      }
      const job = { type: "client_install" };
      // Çevrim içi ölçüsü ağda canlılık: yönetilmeyen varlıkta «online» (yönetim servisi) hep kapalıdır.
      const now = await this.scheduleOfflineOffer(devices.map(b => Object.assign({}, b, { online: !!(b.alive ?? b.online) })), user, job,
        title);
      if (now.length) {
        this.__job(Object.assign({}, job, account.job, { device_ids: now.map(b => b.id) }), title);
      }
    },

    /**
     * «İstemci güncelle» hazır komutu (kullanıcı isteği 2026-12-25): seçili cihazlarda istemci eski ya da bilinmeyen sürümle
     * kuruluysa güncel istemci ekleme betiğiyle yeniden kuran client_update işini başlatır (bağlantı kopmaz); güncelse ve henüz
     * istemci değilse dokunmaz. Yönetilebilen cihaza Ankamon'un anahtarıyla girilir: hesap sorulmaz.
     */
    async clientUpdate(devices, user) {
      const title = "İstemci güncelle";
      const ids = (devices || []).map(b => b.id);
      if (!ids.length) {
        ankamon.ui.Dialog.alert("Önce bir ya da daha fazla cihaz işaretleyin.");
        return;
      }
      const confirmed = await ankamon.ui.Dialog.confirm(
        `<b>${title}</b> ${ids.length > 1 ? `<b>${ids.length} cihazda</b>` : "seçili cihazda"} çalıştırılsın mı?` +
        "<br><br>Eski sürümle kurulu istemciler güncel istemci ekleme betiğiyle, cihazın başına gidilmeden ve bağlantı kopmadan " +
        "yeniden kurulur; zaten güncel olanlara ve henüz istemci olmayanlara dokunulmaz.", "Çalıştır");
      if (!confirmed) {
        return;
      }
      const job = { type: "client_update" };
      const now = await this.scheduleOfflineOffer(devices, user, job, title);
      if (now.length) {
        this.__job(Object.assign({}, job, { device_ids: now.map(b => b.id) }), title);
      }
    },

    /**
     * Komut çalıştır'da çevrimdışı varlık varsa sorar: «İlk çevrim içi olduklarında komut bir kez kendiliğinden çalışsın mı?»
     * (kullanıcı isteği 2026-12-14). Evet → TEK zamanlanmış görev (POST /api/schedules/when-online; hedef listesi tükenince
     * görev kendiliğinden silinir) eklenir ve şimdi yalnız çevrimiçi olanlarda çalışılır. Pencere kapatılırsa da yalnız çevrimiçi
     * olanlarda çalışılır, hiç yoksa iş başlatılmaz (kullanıcı isteği 2026-12-30: kapatınca boş komut çıktısı penceresi açılıyordu).
     * Zamanlama yetkisi olmayana sorulmaz, komut hepsinde denenir.
     * @param job {Map} jobs gövdesi (device_ids hariç): {type:"action",action,values} | {type:"command",commands}
     * @return {Promise<Array>} komutun ŞİMDİ çalışacağı cihazlar (boşsa iş başlatılmaz)
     */
    async scheduleOfflineOffer(devices, user, job, title) {
      const offline = devices.filter(b => !b.online);
      const canSchedule = user && (user.is_admin || (user.features || []).includes("actions"));
      if (!offline.length || !canSchedule) {
        return devices;
      }
      const esc = qx.bom.String.escape;
      // Ağda açık olup yönetilemeyen cihaz (ör. kurulum ortamıyla açık) listede «Çevrimiçi» görünür: nedeni yanında yazar.
      const reason = b => {
        const why = b.alive && /^Hayır \((.*)\)$/.exec(ankamon.page.Devices.manageableText(b));
        return why ? ` (açık ama yönetilemiyor: ${why[1]})` : "";
      };
      const names = offline.slice(0, 10).map(b => esc((b.label || b.hostname || b.ip || "#" + b.id) + reason(b))).join(", ") +
        (offline.length > 10 ? ` … (+${offline.length - 10})` : "");
      const online = devices.filter(b => b.online);
      const add = await ankamon.ui.Dialog.confirm(
        `<b>Seçilenlerden ${offline.length} varlık ${offline.some(b => b.alive) ? "şu an yönetilemiyor" : "çevrimdışı"}:</b> ${names}<br><br>` +
        "Bu varlıklar ilk kez çevrimiçi olduklarında " +
        "komutun bir kez kendiliğinden çalıştırılması için zamanlanmış görev eklensin mi? Görev tek bir kayıttır; her varlıkta " +
        "çalışınca, hedef listesi tükenince kendiliğinden silinir. Bekleyenler: profil menüsü ▸ Bekleyen görevlerim." +
        (online.length ? `<br><br>Görev eklense de eklenmese de komut şimdi yalnız çevrimiçi ${online.length} varlıkta çalışır.`
          : "<br><br>Kapatırsanız komut hiçbir varlıkta çalışmaz."),
        "Zamanlanmış görev ekle", { cancelLabel: "Kapat", cancelLast: true });
      if (!add) {
        return online;
      }
      try {
        await ankamon.io.Api.post("/schedules/when-online", {
          name: `${title} — ${offline.length} varlık (çevrimiçi olunca)`.slice(0, 120),
          job, device_ids: offline.map(b => b.id)
        });
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        // 409: bu varlıklar için aynı görev zaten bekliyor (SchedulesApi::refuseDuplicate). Her hatada komut şimdi yalnız çevrimiçi olanlarda çalışır.
        return online;
      }
      ankamon.ui.CommandBadge.show("Çevrimiçi olunca çalışacak görev eklendi", { sub: `${offline.length} varlık` });
      return online;
    },

    /** Görevi kuyruğa yazar ve canlı çıktı penceresini (ya da verilen sonuç penceresini: show) İSTEK SÜRERKEN açar (beklemeden). */
    __job(body, caption, show = null) {
      const Setup = ankamon.ui.devices.SensorSetupNotice;
      const open = show || (job => ankamon.ui.Jobs.show(job, caption));
      open(ankamon.io.Api.post("/jobs", body).then(res => {
        if (body.type === "action" && body.action === Setup.ACTION) {
          qx.event.message.Bus.dispatchByName(Setup.STARTED, null);
        }
        return res.id;
      }));
    },

    // "Oturum aç" hesap listesi, cihaz başına (tarayıcı tarafı; sunucu da 24 sa önbellekler —
    // bkz. worker executor/accounts.py). Her sağ tıkta yeni bir görev kaydı açılmasın diye.
    __accountsCache: {},
    ACCOUNTS_TTL_MS: 24 * 3600 * 1000,

    /**
     * Sağ menünün hesap alt menüsü ("Oturum aç"): cihazdaki hesaplar (çoklu seçimde İLK
     * cihazdan alınır), birine tıklanınca onPick(hesap, etiket) çağrılır — işlem seçili TÜM cihazlara
     * uygulanır. Liste alt menü ilk kez açılınca yüklenir (menü açılışını SSH beklemesiyle geciktirmemek için).
     * @param verb {String} çoklu seçim bilgi satırı için ("açılır")
     */
    __accountMenu(devices, verb, onPick) {
      const sub = new qx.ui.menu.Menu();
      const info = text => sub.add(new qx.ui.menu.Button(text).set({ enabled: false }));
      if (!devices.length) {
        info("Çevrimiçi cihaz yok");
        return sub;
      }
      info("Hesaplar yükleniyor…");
      let loaded = false;
      sub.addListener("appear", async () => {
        if (loaded) {
          return;
        }
        loaded = true;
        let list;
        try {
          list = await this.__accounts(devices[0]);
        } catch (e) {
          sub.removeAll().forEach(w => w.dispose());
          info("Hesaplar alınamadı: " + (e.message || e));
          loaded = false; // bir sonraki açılışta yeniden denensin
          return;
        }
        sub.removeAll().forEach(w => w.dispose());
        if (!list.length) {
          info("Cihazda kullanıcı hesabı yok");
          return;
        }
        if (devices.length > 1) {
          info(`Liste: ${devices[0].label || devices[0].hostname || devices[0].ip} · ${devices.length} cihazda ${verb}`);
        }
        list.forEach(acc => {
          const label = acc.full_name && acc.full_name !== acc.name ? `${acc.full_name} (${acc.name})` : acc.name;
          // Kilitli hesap (Kullanıcı/oturum ▸ Hesabı kilitle… — worker accounts "locked") oturum açamaz: işaretli ve devre dışı.
          const btn = new qx.ui.menu.Button(acc.locked ? `🔒 ${label} — kilitli` : label);
          if (acc.locked) {
            btn.set({ enabled: false, showToolTipWhenDisabled: true,
              toolTipText: "Hesap kilitli: oturum açamaz. Kilidi Kullanıcı/oturum ▸ Kilitli hesaplar… ile açılır." });
          }
          btn.addListener("execute", () => onPick(acc, label));
          sub.add(btn);
        });
      });
      return sub;
    },

    /**
     * Hesap listesi: tarayıcı önbelleği → yoksa "accounts" görevi (sonucunu bekler). refresh: iki önbelleği de (tarayıcı ve
     * sunucunun 24 saatlik önbelleği) atlayıp cihazdan yeniden okur — Cihaz ayrıntıları ▸ ETAP hesapları ▸ Yenile.
     */
    async __accounts(device, refresh = false) {
      const hit = this.__accountsCache[device.id];
      if (!refresh && hit && Date.now() - hit.at < this.ACCOUNTS_TTL_MS) {
        return hit.list;
      }
      const body = { type: "accounts", device_ids: [device.id] };
      if (refresh) {
        body.refresh = true;
      }
      const jobId = (await ankamon.io.Api.post("/jobs", body)).id;
      for (let i = 0; i < 60; i++) {
        const res = await ankamon.io.Api.get(`/jobs/${jobId}`);
        const t = ((res.job && res.job.targets) || [])[0];
        if (t && !["queued", "running"].includes(t.status)) {
          if (t.status !== "ok") {
            throw new Error(t.output || "cihaza bağlanılamadı");
          }
          const list = JSON.parse(t.output || "[]");
          this.__accountsCache[device.id] = { at: Date.now(), list };
          return list;
        }
        await new Promise(r => setTimeout(r, 500));
      }
      throw new Error("zaman aşımı");
    },

    /** Cihazın hesap listesi (önbellekli — bkz. __accounts; refresh: önbelleksiz); Yedekle/Geri al penceresi de kullanır. */
    accountsOf(device, refresh = false) {
      return this.__accounts(device, refresh);
    },

    /** Cihazların hesap listesi önbelleğini düşürür (hesap eklenip silinince). */
    forgetAccounts(devices) {
      devices.forEach(b => delete this.__accountsCache[b.id]);
    },

    async __login(devices, acc, label, sessionOps) {
      const esc = qx.bom.String.escape;
      const where = devices.length > 1 ? `<b>${devices.length} cihazda</b>` : `<b>${esc(devices[0].label || devices[0].hostname || devices[0].ip)}</b> cihazında`;
      const P = ankamon.ui.devices.Platforms;
      const windows = devices.filter(b => P.familyOf(b) === "windows");
      const switches = "Cihazda açık bir oturum varsa <b>kullanıcı değiştirilir</b>: mevcut oturum kapanmaz, programları arka planda " +
        "çalışmaya devam eder.";
      // Seçilenlerin hepsi Windows ise onay sorulmaz, doğrudan parola istenir (kullanıcı isteği 2026-12-25): parola penceresinde
      // «Vazgeç» zaten var; onayın söylediği not oraya yazılır. Parola istenmeyen (Linux) cihaz varsa onay sorulur.
      const direct = windows.length === devices.length;
      if (!direct && !await ankamon.ui.Dialog.confirm(
        `${where} <b>${esc(label)}</b> hesabıyla oturum açılsın mı?<br><br>${switches}`, "Oturum aç")) {
        return;
      }
      // Windows: hesabın parolası Ankamon'da tutulmaz — her oturum açışta sorulur, yalnız o görev boyunca kullanılır
      // (kullanıcı isteği 2026-12-13). Seçimde Windows cihaz yoksa parola istenmez.
      let password = "";
      if (windows.length) {
        password = await ankamon.ui.Dialog.promptPassword(
          (direct ? `${where} <b>${esc(label)}</b> hesabıyla oturum açmak için hesabın Windows parolasını girin`
            : `<b>${esc(label)}</b> hesabının Windows parolası`) +
          (windows.length > 1 ? ` (${windows.length} Windows cihazda aynı parola denenir)` : "") +
          `:<br><small>${direct ? switches + " " : ""}Parola kaydedilmez; yalnız bu oturum açma işi boyunca kullanılır.</small>`,
          "Oturum aç", "Parola");
        if (!password) {
          return;
        }
      }
      if (sessionOps) {
        sessionOps.login(devices, acc, password);
      } else {
        const body = { type: "login", username: acc.name, device_ids: devices.map(b => b.id) };
        if (password) {
          body.password = password;
        }
        this.__job(body, `Oturum aç — ${label}`);
      }
    },

    /**
     * "Oturumu kapat" / "Oturumu kilitle" (bkz. worker executor/accounts.py logout/lock). Kilitlemede
     * oturum ve süreçleri açık kalır, cihaz giriş ekranına (greeter) geçer.
     * @param type {String} "logout" | "lock"
     * @param sessionOps {Map?} Ekranlar önizlemesinden: iş penceresi açmadan kutucuklarda gösterilir
     * @param username {String?} belirli kullanıcının oturumu (Oturumlar grid'i); yoksa cihazdaki etkin oturum
     */
    async sessionAction(type, devices, sessionOps = null, username = null) {
      if (!devices.length) {
        return;
      }
      const esc = qx.bom.String.escape;
      const lock = type === "lock";
      const title = lock ? "Oturumu kilitle" : "Oturumu kapat";
      const owner = username ? `<b>${esc(username)}</b> kullanıcısının oturumu` : "açık oturum";
      const where = devices.length > 1 ? `<b>${devices.length} cihazdaki</b> açık oturumlar` : `<b>${esc(devices[0].label || devices[0].hostname || devices[0].ip)}</b> cihazındaki ${owner}`;
      const ok = await ankamon.ui.Dialog.confirm(lock
        ? `${where} kilitlensin mi?<br><br>Oturum kapanmaz, açık programlar çalışmaya devam eder; cihaz giriş ekranına geçer ve kilidi açmak için kullanıcının parolası gerekir.`
        : `${where} kapatılsın mı?<br><br>Kaydedilmemiş işler kaybolur; cihaz giriş ekranına döner.`, title);
      if (!ok) {
        return;
      }
      if (sessionOps) {
        sessionOps[type](devices);
      } else {
        const body = { type, device_ids: devices.map(b => b.id) };
        if (username) {
          body.username = username;
        }
        this.__job(body, username ? `${title} — ${username}` : title);
      }
    }
  }
});
