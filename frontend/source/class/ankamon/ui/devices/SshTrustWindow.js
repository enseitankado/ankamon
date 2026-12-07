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
 * "SSH güveni" penceresi (kullanıcı isteği 2026-11-30; backend Api/SshTrustApi, göç 072): üstte onay bekleyen cihazlar, altta
 * cihazların bağlanma yöntemi (Onaysız / Parola / Anahtar) ve SSH kimliği. Yalnız yönetici.
 */
qx.Class.define("ankamon.ui.devices.SshTrustWindow", {
  extend: qx.core.Object,

  statics: {
    __instance: null,
    AUTH: { none: "Onaysız", password: "Parola", key: "Anahtar" },

    /**
     * @param ids {Array?} Cihazlar tablosunda seçili gelecek cihazlar. Öneriler ▸ «… SSH anahtarını kabul etmiyor» bunu
     *   kullanır: yönetici «Parolaya izin ver»e doğrudan basabilir (kullanıcı isteği 2026-12-07).
     */
    open(ids) {
      const W = ankamon.ui.devices.SshTrustWindow;
      if (!W.__instance || W.__instance.isDisposed()) {
        W.__instance = new W();
      }
      if (ids && ids.length) {
        W.__instance.__selectDevices(ids);
      }
      W.__instance.__win.open();
      W.__instance.__win.setActive(true);
    }
  },

  construct() {
    super();
    const bounds = qx.core.Init.getApplication().getRoot().getBounds() || { width: 1100, height: 700 };
    const win = this.__win = ankamon.ui.Dialog.window("SSH güveni", Math.min(1060, bounds.width - 40), { maximizable: true });
    win.set({ contentPadding: 10, height: Math.min(700, bounds.height - 40) });

    const button = (bar, label, tip, fn) => {
      const b = new qx.ui.form.Button(label).set({ toolTipText: tip, enabled: false });
      b.addListener("execute", fn);
      bar.add(b);
      return b;
    };
    const bar = () => new qx.ui.container.Composite(new qx.ui.layout.Flow(6, 6));

    win.add(new qx.ui.basic.Label("<b>Onay bekleyen cihazlar</b>").set({ rich: true }));
    const top = bar();
    this.__approve = button(top, "Onayla", "Seçili cihazlar Ankamon'a eklenir ve SSH kimlikleri sabitlenir", () => this.__decide("approve"));
    this.__reject = button(top, "Reddet", "Seçili cihazlara bağlanılmaz; aynı cihaz yeniden sorulmaz", () => this.__decide("reject"));
    win.add(top);
    this.__reqTable = this.__grid(["id", "Cihaz", "IP adresi", "MAC adresi", "Nereden", "Kayıtlı cihaz", "SSH kimliği", "İşletim sistemi"],
      [0, 150, 115, 135, 130, 170, 230, 160], 170);
    win.add(this.__reqTable);

    win.add(new qx.ui.basic.Label("<b>Cihazlar</b>").set({ rich: true, marginTop: 4 }));
    const mid = bar();
    this.__devButtons = [
      button(mid, "Anahtara geçir", "Ankamon'un anahtarını kurar ve sınar; tutarsa cihaza bir daha parola gönderilmez. Erişilebilen " +
        "cihazlarda kendiliğinden de yapılır.", () => this.__job("ssh_key_install", "Anahtara geçir")),
      button(mid, "Kimliği onayla", "Cihazın şimdi gösterdiği yeni SSH kimliği sabitlenir (ör. imajı yenilendi)", () => this.__op("accept_identity",
        "Seçili cihazların YENİ SSH kimliği kabul edilsin mi? Cihazın imajını siz yenilemediyseniz onaylamayın: yerine başka bir cihaz geçmiş olabilir.")),
      button(mid, "Parolaya izin ver", "Cihaza (yalnız sabitlenmiş kimliğine) parolayla bağlanılır; sonra kendiliğinden anahtara geçer. İmajı yenilenen " +
        "ya da ilk kez eklenen cihaz için.", () => this.__op("allow_password", "Seçili cihazlara ortak SSH parolasıyla bağlanılsın mı?")),
      button(mid, "Bağlantıyı engelle", "Ankamon seçili cihazlara SSH ile bağlanmaz", () => this.__op("block", "Seçili cihazlara SSH ile bağlanılmasın mı?")),
      button(mid, "Cihaza özel root parolası ver", "Anahtara geçmiş cihazlarda root'a rastgele, cihaza özel parola verir (şifreli saklanır)",
        () => this.__job("ssh_root_rotate", "Cihaza özel root parolası",
          "Seçili cihazlarda root parolası değişecek; eski ortak parola bu cihazlarda geçmez olur. Devam edilsin mi?")),
      button(mid, "SSH kimliğini yenile", "Aynı imajdan çıkan cihazlarda kimlik kopyadır; cihaza özel yenisi üretilir",
        () => this.__job("ssh_hostkey_renew", "SSH kimliğini yenile", "Seçili cihazların SSH kimliği yeniden üretilsin mi?"))
    ];
    this.__reveal = button(mid, "Root parolasını göster", "Tek cihaz seçin (gösterim denetim kaydına yazılır)", () => this.__showPassword());
    win.add(mid);
    this.__devTable = this.__grid(["id", "Cihaz", "IP adresi", "Bağlanma", "Kimlik durumu", "SSH kimliği", "Root parolası", "Not"],
      [0, 170, 115, 85, 150, 230, 110, 200], 220);
    win.add(this.__devTable, { flex: 1 });

    const copy = new qx.ui.form.Button("Açık anahtarı kopyala").set({
      toolTipText: "Kurulum imajındaki /root/.ssh/authorized_keys'e eklenirse yeni cihazlar parolasız yönetilir"
    });
    copy.addListener("execute", () => this.__data && ankamon.util.Clipboard.copy(this.__data.public_key));
    const save = new qx.ui.form.Button("Kurtarma kopyası…").set({
      toolTipText: "SSH anahtarının parolayla şifreli kopyası alınır ve dosya yedeğine girer"
    });
    save.addListener("execute", () => this.__recovery("ssh_key_recovery", "Kurtarma kopyası al",
      "Kurtarma parolası (en az 12 karakter). Ankamon bu parolayı saklamaz; kaybederseniz kopya açılamaz."));
    const restore = new qx.ui.form.Button("Anahtarı geri yükle…").set({ toolTipText: "Yedekten gelen şifreli kopyadan" });
    restore.addListener("execute", async () => {
      if (await ankamon.ui.Dialog.confirm("Şu anki SSH anahtarının yerine kurtarma kopyasındaki yüklensin mi?", "Geri yükle")) {
        this.__recovery("ssh_key_restore", "Geri yükle", "Kurtarma parolası");
      }
    });
    this.__recoveryLabel = new qx.ui.basic.Label("").set({ rich: true, alignY: "middle", textColor: "app-muted" });
    const close = new qx.ui.form.Button("Kapat");
    close.addListener("execute", () => win.close());
    ankamon.ui.Dialog.buttons(win, [this.__recoveryLabel, copy, save, restore, close]);

    this.__timer = new qx.event.Timer(5000);
    this.__timer.addListener("interval", () => this.__load());
    this.__timer.start();
    win.addListener("close", () => this.dispose());
    this.__load();
  },

  destruct() {
    this.__timer.stop();
    this.__timer.dispose();
    ankamon.ui.devices.SshTrustWindow.__instance = null;
  },

  members: {
    __win: null, __timer: null, __data: null, __sig: null, __want: null,
    __reqTable: null, __devTable: null, __approve: null, __reject: null, __devButtons: null, __reveal: null, __recoveryLabel: null,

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

    /** Cihazlar tablosunda verilen cihazları seçer; veri henüz gelmediyse ilk yüklemede (__load) seçilir. */
    __selectDevices(ids) {
      this.__want = new Set(ids);
      if (this.__data) {
        this.__applyWanted();
      }
    },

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
      const dev = this.__ids(this.__devTable);
      this.__approve.setEnabled(req);
      this.__reject.setEnabled(req);
      this.__devButtons.forEach(b => b.setEnabled(dev.length > 0));
      const one = dev.length === 1 && this.__data && this.__data.devices.find(d => d.id === dev[0]);
      this.__reveal.setEnabled(!!(one && one.has_secret));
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
      const F = ankamon.util.Format;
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
      fill(this.__reqTable, res.requests.map(r => [r.id, r.hostname || r.ip || "", r.ip || "", r.macs.join(", "),
        r.source === "enroll" ? `Katılım komutu (${r.code})` : (r.key_ok ? "Ağda görüldü, anahtar var" : "Ağda görüldü"),
        r.device_id ? `${r.device_name || "#" + r.device_id} (${r.device_ip || "IP yok"})` : "Yeni cihaz", r.fingerprint, r.os]));
      fill(this.__devTable, res.devices.map(d => [d.id, d.name || "#" + d.id, d.ip || "",
        ankamon.ui.devices.SshTrustWindow.AUTH[d.auth],
        d.auth === "none" ? "—" : d.pending_fingerprint ? "Değişti — onay bekliyor" : !d.fingerprint ? "Henüz görülmedi"
          : d.renew_due ? "Yenilenecek (ilk onay)" : d.twins > 0 ? `Kopya (${d.twins} cihazla aynı)` : "Sabit",
        d.pending_fingerprint ? `${d.pending_fingerprint} (yeni)` : d.fingerprint,
        d.root_rotated_at ? "Cihaza özel" : d.has_secret ? "Belirsiz" : "", d.key_error || ""]));
      if (this.__want) {
        this.__applyWanted();
      }
      this.__recoveryLabel.setValue(res.recovery_at ? `Kurtarma kopyası: ${F.dateTime(res.recovery_at * 1000)}`
        : "<span style=\"color:#c62828\">Anahtarın kurtarma kopyası yok</span>");
      this.__update();
    },

    async __decide(what) {
      const ids = this.__ids(this.__reqTable);
      const names = this.__data.requests.filter(r => ids.includes(r.id)).map(r =>
        `• ${qx.bom.String.escape(r.hostname || r.ip || "")} (${qx.bom.String.escape(r.ip || "")}) ${r.fingerprint}`).join("<br>");
      if (what === "approve" && !await ankamon.ui.Dialog.confirm("Bu cihazlar Ankamon'a eklensin mi? Ad, IP ve MAC'i tanıdığınızdan emin olun.<br><br>" +
        names, "Onayla")) {
        return;
      }
      try {
        for (const id of ids) {
          await ankamon.io.Api.post(`/ssh-trust/requests/${id}/${what}`, {});
        }
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
      this.__load();
    },

    async __op(op, question) {
      const ids = this.__ids(this.__devTable);
      if (!await ankamon.ui.Dialog.confirm(`${question} (${ids.length} cihaz)`, "Evet")) {
        return;
      }
      try {
        await ankamon.io.Api.post("/ssh-trust/devices", { op, ids });
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
      this.__load();
    },

    async __job(type, caption, question) {
      const ids = this.__ids(this.__devTable);
      if (question && !await ankamon.ui.Dialog.confirm(`${question} (${ids.length} cihaz)`, "Devam et")) {
        return;
      }
      ankamon.ui.Jobs.show(ankamon.io.Api.post("/jobs", { type, device_ids: ids }).then(r => r.id), caption, { onDone: () => this.__load() });
    },

    async __showPassword() {
      try {
        const res = await ankamon.io.Api.post(`/ssh-trust/devices/${this.__ids(this.__devTable)[0]}/reveal`, {});
        ankamon.ui.Dialog.alert(`<code style="font-size:16px;user-select:text">${qx.bom.String.escape(res.password)}</code>`, "Root parolası");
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
        ankamon.ui.Jobs.show(ankamon.io.Api.post("/jobs", { type, passphrase: phrase }).then(r => r.id), caption, { onDone: () => this.__load() });
      });
      const cancel = new qx.ui.form.Button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [ok, cancel]);
      win.open();
      first.focus();
    }
  }
});
