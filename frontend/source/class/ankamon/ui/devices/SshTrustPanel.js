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
 * "SSH güveni" (kullanıcı isteği 2026-11-30; backend Api/SshTrustApi, göç 072): üstte onay bekleyen cihazlar, altta cihazların
 * bağlanma yöntemi (Onaysız / Parola / Anahtar), MAC adresi ve SSH kimliği. Yalnız yönetici.
 *
 * 2026-12-07 (kullanıcı isteği): ayrı pencere değil, Sistem ▸ Ayarlar ▸ «Cihaz güveni» (eski adı «SSH güveni») sekmesidir (page.Settings bu paneli
 * kurar). Başka yerden açmak için show(ids) — sekmeyi açar, verilen cihazları Cihazlar tablosunda seçer. İşlemden sonra
 * tablo hemen yeniden okunur ve FOLLOW_MS boyunca saniyede bir izlenir: worker'ın sonradan yaptığı değişiklikler (kimlik
 * sabitleme, anahtara geçiş) beklemeden görünür; sunucu da işlemde worker'ı uyandırır (SshTrustApi::wakeWorker). Kuyruktan
 * geçen işlerde (Anahtara geçir, kimlik yenileme, root parolası) iş bitene dek satırın Not hücresinde dönen halka durur.
 */
qx.Class.define("ankamon.ui.devices.SshTrustPanel", {
  extend: qx.ui.container.Composite,

  statics: {
    /** page.Settings'teki sekmenin adı ve anahtarı (ui.Shell PAGES settings.tabs). */
    // Eski adı «SSH güveni» (kullanıcı isteği 2026-12-10: görünen metinde SSH yok); kayıtlı eski sekme tercihi page.Settings'te
    // yenisine eşlenir.
    TAB: "Cihaz güveni",
    AUTH: { none: "Onaysız", password: "Parola", key: "Anahtar" },
    // İşlemden sonra tablonun saniyede bir okunduğu süre; sonra 5 sn'de bir.
    FOLLOW_MS: 60000,
    __wanted: null,

    /**
     * Sistem ▸ Ayarlar ▸ Cihaz güveni sekmesini açar.
     * @param ids {Array?} Cihazlar tablosunda seçili gelecek cihazlar (Öneriler ▸ «… giriş anahtarını kabul etmiyor»: yönetici
     *   «Parolaya izin ver»e doğrudan basabilir — kullanıcı isteği 2026-12-07).
     */
    show(ids) {
      const P = ankamon.ui.devices.SshTrustPanel;
      P.__wanted = ids && ids.length ? ids.slice() : null;
      qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, { page: "settings", tab: P.TAB });
    }
  },

  construct() {
    super(new qx.ui.layout.VBox(6));
    const P = ankamon.ui.devices.SshTrustPanel;
    if (P.__wanted) {
      this.__want = new Set(P.__wanted);
      P.__wanted = null;
    }
    const button = (bar, label, tip, fn) => {
      const b = new qx.ui.form.Button(label).set({ toolTipText: tip, enabled: false });
      b.addListener("execute", fn);
      bar.add(b);
      return b;
    };
    const bar = () => new qx.ui.container.Composite(new qx.ui.layout.Flow(6, 6));

    this.add(new qx.ui.basic.Label("<b>Onay bekleyen cihazlar</b>").set({ rich: true }));
    this.__reqNone = new qx.ui.basic.Label("Onay bekleyen cihaz yok.").set({ textColor: "app-muted" });
    this.add(this.__reqNone);
    const top = this.__reqBar = bar();
    this.__approve = button(top, "Onayla", "Seçili cihazlar Ankamon'a eklenir ve cihaz yönetim kimlikleri sabitlenir", () => this.__decide("approve"));
    this.__reject = button(top, "Reddet", "Seçili cihazlara bağlanılmaz; aynı cihaz yeniden sorulmaz", () => this.__decide("reject"));
    this.add(top);
    // Kullanıcı isteği 2026-12-09: bilgisayar adı ve görülme zamanı ayrı sütun; Cihaz = Varlıklar'daki adı.
    this.__reqTable = this.__grid(["id", "Cihaz", "Bilgisayar adı", "IP adresi", "MAC adresi", "Görülme zamanı", "Nereden",
      "Kayıtlı cihaz", "Cihaz yönetim kimliği", "İşletim sistemi"], [0, 150, 140, 115, 135, 125, 130, 170, 230, 160], 150);
    this.add(this.__reqTable);

    this.add(new qx.ui.basic.Label("<b>Cihazlar</b>").set({ rich: true, marginTop: 4 }));
    const mid = bar();
    // Düğme yalnız seçimde işe yarayacağı bir cihaz varsa açık (ör. Kimliği onayla yalnız kimliği değişmiş cihazda).
    const has = test => devices => devices.some(test);
    this.__devButtons = [
      [button(mid, "Anahtara geçir", "Ankamon'un anahtarını kurar ve sınar; tutarsa cihaza bir daha parola gönderilmez. Erişilebilen " +
        "cihazlarda kendiliğinden de yapılır.", () => this.__job("ssh_key_install", "Anahtara geçir")), has(d => d.auth !== "none")],
      [button(mid, "Kimliği onayla", "Cihazın şimdi gösterdiği yeni cihaz yönetim kimliği sabitlenir (ör. imajı yenilendi). Yalnız kimliği " +
        "değişmiş (Kimlik durumu «Değişti — onay bekliyor») cihaz seçiliyken açılır.", () => this.__op("accept_identity",
        "Seçili cihazların YENİ cihaz yönetim kimliği kabul edilsin mi? Cihazın imajını siz yenilemediyseniz onaylamayın: yerine başka bir cihaz " +
        "geçmiş olabilir.")), has(d => !!d.pending_fingerprint)],
      [button(mid, "Parolaya izin ver", "Cihaza (yalnız sabitlenmiş kimliğine) cihaz yönetici hesabıyla bağlanılır; sonra kendiliğinden " +
        "anahtara geçer. İmajı yenilenen ya da ilk kez eklenen cihaz için.", () => this.__op("allow_password",
        "Seçili cihazlara Sistem ▸ Ayarlar ▸ Cihaz erişimi'ndeki cihaz yönetici hesabıyla bağlanılsın mı?")), has(d => d.auth !== "password")],
      [button(mid, "Bağlantıyı engelle", "Ankamon seçili cihazların yönetim servisine bağlanmaz (bir daha sorulmaz)", () => this.__op("block",
        "Ankamon seçili cihazlara bağlanmasın mı?")), has(d => d.auth !== "none")],
      [button(mid, "Cihaza özel parola ver", "Anahtara geçmiş Linux cihazlarda cihaz yönetici kullanıcısına rastgele, cihaza özel parola " +
        "verir (şifreli saklanır)", () => this.__job("ssh_root_rotate", "Cihaza özel parola",
          "Seçili cihazlarda cihaz yönetici parolası değişecek; eski ortak parola bu cihazlarda geçmez olur. Devam edilsin mi?")),
      has(d => d.auth === "key")],
      [button(mid, "Cihaz yönetim kimliğini yenile", "Aynı imajdan çıkan cihazlarda cihaz yönetim kimliği kopyadır; cihaza özel yenisi üretilir",
        () => this.__job("ssh_hostkey_renew", "Cihaz yönetim kimliğini yenile", "Seçili cihazların cihaz yönetim kimliği yeniden üretilsin mi?")),
      has(d => d.auth !== "none")]
    ];
    this.__reveal = button(mid, "Cihaz yönetici parolasını göster", "Tek cihaz seçin (gösterim denetim kaydına yazılır)",
      () => this.__showPassword());
    this.add(mid);
    // «Root parolası» → «Cihaz yönetici parolası» (kullanıcı isteği 2026-12-09: Windows cihazlar da yönetiliyor).
    this.__devTable = this.__grid(["id", "Cihaz", "IP adresi", "MAC adresi", "Bağlanma", "Kimlik durumu", "Cihaz yönetim kimliği",
      "Cihaz yönetici parolası", "Not"], [0, 170, 115, 135, 85, 150, 230, 150, 220], 220);
    this.__devTable.getTableColumnModel().setDataCellRenderer(8, new qx.ui.table.cellrenderer.Html());
    this.add(this.__devTable, { flex: 1 });

    const copy = new qx.ui.form.Button("Açık anahtarı kopyala").set({
      toolTipText: "Kurulum imajında cihaz yönetici hesabının yetkili anahtarlar dosyasına (/root/.ssh/authorized_keys) eklenirse " +
        "yeni cihazlar parolasız yönetilir"
    });
    copy.addListener("execute", () => this.__data && ankamon.util.Clipboard.copy(this.__data.public_key));
    const save = new qx.ui.form.Button("Kurtarma kopyası…").set({
      toolTipText: "Ankamon'un giriş anahtarının parolayla şifreli kopyası alınır ve dosya yedeğine girer"
    });
    save.addListener("execute", () => this.__recovery("ssh_key_recovery", "Kurtarma kopyası al",
      "Kurtarma parolası (en az 12 karakter). Ankamon bu parolayı saklamaz; kaybederseniz kopya açılamaz."));
    const restore = new qx.ui.form.Button("Anahtarı geri yükle…").set({ toolTipText: "Yedekten gelen şifreli kopyadan" });
    restore.addListener("execute", async () => {
      if (await ankamon.ui.Dialog.confirm("Ankamon'un şu anki giriş anahtarının yerine kurtarma kopyasındaki yüklensin mi?", "Geri yükle")) {
        this.__recovery("ssh_key_restore", "Geri yükle", "Kurtarma parolası");
      }
    });
    this.__recoveryLabel = new qx.ui.basic.Label("").set({ rich: true, alignY: "middle", textColor: "app-muted" });
    const foot = new qx.ui.container.Composite(new qx.ui.layout.HBox(6)).set({ marginTop: 4 });
    foot.add(this.__recoveryLabel, { flex: 1 });
    [copy, save, restore].forEach(b => foot.add(b));
    this.add(foot);

    // Görünürken 5 sn'de bir, işlemden sonra FOLLOW_MS boyunca saniyede bir okunur; görünmezken (başka sekme/sayfa) okunmaz.
    this.__timer = new qx.event.Timer(1000);
    this.__timer.addListener("interval", () => {
      if (this.isSeeable() && (Date.now() < this.__followUntil || ++this.__ticks % 5 === 0)) {
        this.__load();
      }
    });
    this.__timer.start();
    this.addListener("appear", () => this.__load());
    this.__load();
  },

  destruct() {
    this.__timer.stop();
    this.__timer.dispose();
  },

  members: {
    __timer: null, __data: null, __sig: null, __want: null, __ticks: 0, __followUntil: 0, __busy: null,
    __reqTable: null, __reqNone: null, __reqBar: null, __devTable: null, __approve: null, __reject: null, __devButtons: null,
    __reveal: null, __recoveryLabel: null,

    __grid(columns, widths, height) {
      const model = new qx.ui.table.model.Simple();
      ankamon.page.Base.keepSortOnReload(model);
      model.setColumns(columns);
      const table = new qx.ui.table.Table(model).set({ height, statusBarVisible: false, columnVisibilityButtonVisible: false });
      const cm = table.getTableColumnModel();
      cm.setColumnVisible(0, false);
      widths.forEach((w, i) => w && cm.setColumnWidth(i, w));
      table.getSelectionModel().setSelectionMode(qx.ui.table.selection.Model.MULTIPLE_INTERVAL_SELECTION);
      table.getSelectionModel().addListener("changeSelection", () => this.__update());
      ankamon.page.Base.filterTable(table, {
        columns: columns.map((label, i) => ({ id: model.getColumnId(i), label })).slice(1), offset: 1
      });
      return table;
    },

    /** İstenen cihazları (show(ids), az önce onaylanan cihazlar) Cihazlar tablosunda seçer ve ilkini görünür yapar. */
    __applyWanted() {
      const table = this.__devTable;
      const sm = table.getSelectionModel();
      const model = table.getTableModel();
      let first = -1;
      sm.resetSelection();
      for (let i = 0; i < model.getRowCount(); i++) {
        if (this.__want.has(model.getValue(0, i))) {
          sm.addSelectionInterval(i, i);
          first = first < 0 ? i : first;
        }
      }
      this.__want = null;
      if (first >= 0) {
        table.scrollCellVisible(1, first);
      }
    },

    __ids(table) {
      const ids = [];
      const model = table.getTableModel();
      table.getSelectionModel().iterateSelection(row => ids.push(model.getValue(0, row)));
      return ids;
    },

    __update() {
      if (!this.__reveal) {
        return;
      }
      const req = this.__ids(this.__reqTable).length > 0;
      const ids = new Set(this.__ids(this.__devTable));
      const devices = this.__data ? this.__data.devices.filter(d => ids.has(d.id)) : [];
      this.__approve.setEnabled(req);
      this.__reject.setEnabled(req);
      this.__devButtons.forEach(([b, usable]) => b.setEnabled(devices.length > 0 && usable(devices)));
      this.__reveal.setEnabled(devices.length === 1 && !!devices[0].has_secret);
    },

    async __load() {
      let res;
      try {
        res = await ankamon.io.Api.get("/ssh-trust");
      } catch (e) {
        return;
      }
      const sig = JSON.stringify(res);
      if (this.isDisposed() || sig === this.__sig) {
        return;
      }
      this.__sig = sig;
      this.__data = res;
      this.__render();
    },

    __render() {
      const res = this.__data;
      if (!res || this.isDisposed()) {
        return;
      }
      const F = ankamon.util.Format;
      const esc = qx.bom.String.escape;
      // Veri yenilenince satır sırası değişebilir: seçim kimlikle geri kurulur.
      const fill = (table, rows) => {
        const keep = new Set(this.__ids(table));
        const sm = table.getSelectionModel();
        const model = table.getTableModel();
        sm.resetSelection();
        model.setData(rows);
        for (let i = 0; i < model.getRowCount(); i++) {
          if (keep.has(model.getValue(0, i))) {
            sm.addSelectionInterval(i, i);
          }
        }
      };
      const hasRequests = res.requests.length > 0;
      this.__reqNone.setVisibility(hasRequests ? "excluded" : "visible");
      this.__reqBar.setVisibility(hasRequests ? "visible" : "excluded");
      this.__reqTable.setVisibility(hasRequests ? "visible" : "excluded");
      fill(this.__reqTable, res.requests.map(r => [r.id, r.asset_name || r.hostname || r.ip || "", r.hostname || "", r.ip || "",
        r.macs.join(", "), r.seen_at ? F.dateTime(r.seen_at * 1000) : "",
        r.source === "enroll" ? `Katılım komutu (${r.code})` : (r.key_ok ? "Ağ taraması, anahtar var" : "Ağ taraması"),
        r.device_id ? `${r.device_name || "#" + r.device_id} (${r.device_ip || "IP yok"})` : "Yeni cihaz", r.fingerprint, r.os]));
      const busy = this.__busy || new Map();
      fill(this.__devTable, res.devices.map(d => [d.id, d.name || "#" + d.id, d.ip || "",
        [d.mac, d.wifi_mac && d.wifi_mac !== d.mac ? `${d.wifi_mac} (Wi-Fi)` : ""].filter(Boolean).join(", "),
        ankamon.ui.devices.SshTrustPanel.AUTH[d.auth],
        d.auth === "none" ? "—" : d.pending_fingerprint ? "Değişti — onay bekliyor" : !d.fingerprint ? "Henüz görülmedi"
          : d.renew_due ? "Yenilenecek (ilk onay)" : d.twins > 0 ? `Kopya (${d.twins} cihazla aynı)` : "Sabit",
        d.pending_fingerprint ? `${d.pending_fingerprint} (yeni)` : d.fingerprint,
        d.root_rotated_at ? "Cihaza özel" : d.has_secret ? "Belirsiz" : "",
        busy.has(d.id) ? ankamon.ui.JobSpinner.label(`${esc(busy.get(d.id))} sürüyor…`) : esc(d.key_error || "")]));
      if (this.__want) {
        this.__applyWanted();
      }
      this.__recoveryLabel.setValue(res.recovery_at ? `Kurtarma kopyası: ${F.dateTime(res.recovery_at * 1000)}`
        : "<span style=\"color:#c62828\">Anahtarın kurtarma kopyası yok</span>");
      this.__update();
    },

    /** Bir işlem yapıldı: tablo hemen ve FOLLOW_MS boyunca saniyede bir okunur (worker'ın sonraki adımları da görünsün). */
    __changed() {
      if (this.isDisposed()) {
        return;
      }
      this.__followUntil = Date.now() + ankamon.ui.devices.SshTrustPanel.FOLLOW_MS;
      this.__sig = null;
      this.__load();
    },

    async __decide(what) {
      const ids = this.__ids(this.__reqTable);
      const chosen = this.__data.requests.filter(r => ids.includes(r.id));
      const names = chosen.map(r =>
        `• ${qx.bom.String.escape(r.asset_name || r.hostname || r.ip || "")} (${qx.bom.String.escape(r.ip || "")}) ${r.fingerprint}`).join("<br>");
      // Anahtarla girilemeyen cihazda onay = cihaz yönetici hesabıyla bağlanma (kullanıcı isteği 2026-12-09: onay penceresi bunu söyler).
      const byPassword = chosen.filter(r => !r.key_ok);
      const noPassword = byPassword.filter(r => !r.admin_password_set);
      const warn = !byPassword.length ? "" : "<br><br>" + (noPassword.length
        ? `<b>${noPassword.length} cihazın cihaz yönetici parolası tanımlı değil:</b> onaylasanız da Ankamon bu cihazlara bağlanamaz. ` +
          "Önce Sistem ▸ Ayarlar ▸ Cihaz erişimi'nden parolayı tanımlayın."
        : "Ankamon'un anahtarı bu cihazlarda yok. Onaylarsanız Ankamon onlara Sistem ▸ Ayarlar ▸ Cihaz erişimi'ndeki cihaz " +
          "yönetici hesabıyla bağlanmayı dener (parola cihaza gönderilir). Cihazdaki parola farklıysa cihaz yönetilemez; " +
          "yönetmeyeceğiniz cihazı (modem, başkasına ait bilgisayar…) onaylamayın, reddedin.");
      if (what === "approve" && !await ankamon.ui.Dialog.confirm("Bu cihazlar Ankamon'a eklensin mi? Ad, IP ve MAC'i tanıdığınızdan " +
        "emin olun.<br><br>" + names + warn, "Onayla")) {
        return;
      }
      const approved = [];
      try {
        for (const id of ids) {
          const res = await ankamon.io.Api.post(`/ssh-trust/requests/${id}/${what}`, {});
          if (what === "approve" && res && res.id) {
            approved.push(res.id);
          }
        }
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
      if (approved.length) {
        this.__want = new Set(approved); // onaylanan cihazlar Cihazlar tablosunda seçili görünür
      }
      this.__changed();
    },

    async __op(op, question) {
      const ids = this.__ids(this.__devTable);
      if (!await ankamon.ui.Dialog.confirm(`${question} (${ids.length} cihaz)`, "Evet")) {
        return;
      }
      try {
        const res = await ankamon.io.Api.post("/ssh-trust/devices", { op, ids });
        if (res && res.count === 0) {
          ankamon.ui.Dialog.alert(op === "accept_identity"
            ? "Seçili cihazlarda onay bekleyen yeni cihaz yönetim kimliği yok; değişiklik yapılmadı."
            : "Seçili cihazlarda değişecek bir şey yok.");
        }
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
      this.__changed();
    },

    __job(type, caption, question) {
      const ids = this.__ids(this.__devTable);
      const run = () => {
        this.__busy = this.__busy || new Map();
        ids.forEach(id => this.__busy.set(id, caption));
        this.__render();
        const finish = () => {
          if (!this.isDisposed()) {
            ids.forEach(id => this.__busy.get(id) === caption && this.__busy.delete(id));
            this.__changed();
          }
        };
        ankamon.ui.Jobs.show(ankamon.io.Api.post("/jobs", { type, device_ids: ids }).then(r => r.id, e => {
          finish();
          throw e;
        }), caption, { onDone: finish });
      };
      if (!question) {
        run();
        return;
      }
      ankamon.ui.Dialog.confirm(`${question} (${ids.length} cihaz)`, "Devam et").then(ok => ok && run());
    },

    async __showPassword() {
      try {
        const res = await ankamon.io.Api.post(`/ssh-trust/devices/${this.__ids(this.__devTable)[0]}/reveal`, {});
        ankamon.ui.Dialog.alert(`<code style="font-size:16px;user-select:text">${qx.bom.String.escape(res.password)}</code>`, "Cihaz yönetici parolası");
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    /** Parola ekranda görünmesin diye ayrı, küçük bir pencere (Dialog.prompt düz metin kutusudur). */
    __recovery(type, caption, hint) {
      const win = ankamon.ui.Dialog.window(caption, 420);
      win.add(new qx.ui.basic.Label(hint).set({ rich: true, wrap: true }));
      const first = new qx.ui.form.PasswordField();
      win.add(first);
      const second = new qx.ui.form.PasswordField().set({ placeholder: "Yeniden yazın" });
      if (type === "ssh_key_recovery") {
        win.add(second);
      }
      const ok = new qx.ui.form.Button(caption);
      ok.addListener("execute", () => {
        const phrase = first.getValue() || "";
        if (type === "ssh_key_recovery" && phrase !== (second.getValue() || "")) {
          ankamon.ui.Dialog.alert("Parolalar aynı değil.");
          return;
        }
        win.close();
        ankamon.ui.Jobs.show(ankamon.io.Api.post("/jobs", { type, passphrase: phrase }).then(r => r.id), caption,
          { onDone: () => this.__changed() });
      });
      const cancel = new qx.ui.form.Button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [ok, cancel]);
      win.open();
      first.focus();
    }
  }
});
