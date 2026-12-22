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
 * Ayarlar ▸ Cihaz erişimi ▸ Cihaz yönetici hesapları (kullanıcı isteği 2026-12-21): eskiden ayrı olan Linux yönetici hesabı,
 * Windows yönetici hesabı ve Samba erişimi bölümleri tek listede. Her satır: işletim sistemi (Linux / macOS, Windows, tüm
 * sistemler), servis (uzaktan yönetim ya da Samba dosya paylaşımı), kullanıcı adı ve parola; birden çok hesap girilebilir.
 * Liste sırası önceliktir: bağlantılarda her işletim sistemi ve servis için en üstteki hesap kullanılır (backend
 * Core\DeviceAdminAccounts eski üç ayarı bundan yazar); onaylı cihazlar otomatik istemci yapılırken sonrakiler de sırayla
 * denenir (worker executor/auto_client_enroll.py). Görünen metinde «SSH» ve «root» geçmez (ui-text-terminology).
 *
 * Parolalar sunucudan gelmez (yalnız password_set): boş bırakılan parola kutusu kayıtlı parolayı korur.
 */
qx.Class.define("ankamon.ui.devices.DeviceAdminAccountsEditor", {
  extend: qx.ui.container.Composite,

  statics: {
    MAX: 30,
    // Sütun genişlikleri: başlık satırı ve hesap satırları aynı temel genişliklerle kurulur, esneyen iki sütun (kullanıcı adı,
    // parola) ikisinde de aynı paylaşılır — başlıklar kutuların tam üstünde kalır.
    W_OS: 150,
    W_SERVICE: 215,
    W_TEXT: 120,
    W_ACTIONS: 76,
    OS: [["linux", "Linux / macOS"], ["windows", "Windows"], ["all", "Tüm sistemler"]],
    SERVICES: [["ssh", "Uzaktan yönetim"], ["samba", "Samba (dosya paylaşımı)"]],
    HINT: "Ankamon cihazlara bu hesaplarla bağlanarak uzaktan işlemleri, toplu komutları ve web terminali çalıştırır; Samba " +
      "hesapları cihazlardaki dosya paylaşımlarına erişirken kullanılır. Hesap, cihazda tam yetkili yönetici hesabı olmalıdır. " +
      "<b>Sıra önceliktir:</b> her işletim sistemi ve servis için en üstteki hesap kullanılır; onaylı cihazlar otomatik istemci " +
      "yapılırken sonraki hesaplar da sırayla denenir. Ankamon'un anahtarını almış cihazlarda parola kullanılmaz; parola yalnız " +
      "onayladığınız ve kimliği kaydedilmiş cihazlara gönderilir. Windows'un yerleşik yönetici hesabı (Administrator) çoğu zaman " +
      "kapalı gelir; cihazlarınızda açık değilse yönetici yetkili başka bir hesap yazın. Uzaktan yönetim hesabının parolası " +
      "tanımlanmadan ağda bulunan cihazlar onaya sunulmaz."
  },

  /** @param accounts {Array} settings.admin_accounts: [{id, os, service, user, password_set}] @param readOnly {Boolean?} yalnız görme yetkisi */
  construct(accounts, readOnly) {
    super(new qx.ui.layout.VBox(6));
    this.__readOnly = !!readOnly;
    this.__rows = [];
    const C = ankamon.ui.devices.DeviceAdminAccountsEditor;
    const head = new qx.ui.container.Composite(this.__rowLayout());
    for (const [text, width, flex] of [["İşletim sistemi", C.W_OS, 0], ["Servis", C.W_SERVICE, 0], ["Kullanıcı adı", C.W_TEXT, 1],
      ["Parola", C.W_TEXT, 1]]) {
      head.add(new qx.ui.basic.Label(text).set({ textColor: "app-muted", width, minWidth: width, allowGrowX: !!flex }),
        flex ? { flex } : undefined);
    }
    head.add(new qx.ui.core.Spacer(C.W_ACTIONS));
    this.add(head);
    this.__list = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
    this.add(this.__list);
    this.__add = new qx.ui.form.Button("＋ Hesap ekle").set({ allowGrowX: false });
    this.__add.addListener("execute", () => this.__addRow({ os: "linux", service: "ssh", user: "" }, true));
    this.add(this.__add);
    for (const a of accounts || []) {
      this.__addRow(a, false);
    }
    this.__sync();
    if (readOnly) {
      this.setEnabled(false);
    }
  },

  members: {
    __readOnly: false,
    __rows: null,
    __list: null,
    __add: null,

    /** Kaydet'e giden liste: [{id, os, service, user, password}] — boş parola kayıtlı olanı korur. */
    values() {
      return this.__rows.map(r => ({
        id: r.id || "",
        os: r.os.getModelSelection().getItem(0),
        service: r.service.getModelSelection().getItem(0),
        user: (r.user.getValue() || "").trim(),
        password: r.password.getValue() || ""
      }));
    },

    __rowLayout() {
      return new qx.ui.layout.HBox(8).set({ alignY: "middle" });
    },

    __select(options, value, width) {
      const box = new qx.ui.form.SelectBox().set({ width });
      for (const [model, label] of options) {
        box.add(new qx.ui.form.ListItem(label, null, model));
      }
      box.setModelSelection([options.some(o => o[0] === value) ? value : options[0][0]]);
      return box;
    },

    __addRow(a, focus) {
      if (this.__rows.length >= ankamon.ui.devices.DeviceAdminAccountsEditor.MAX) {
        return;
      }
      const row = { id: a.id || "", box: new qx.ui.container.Composite(this.__rowLayout()) };
      const C = ankamon.ui.devices.DeviceAdminAccountsEditor;
      row.os = this.__select(C.OS, a.os, C.W_OS);
      row.os.setToolTipText("Hesabın kullanılacağı cihazların işletim sistemi");
      row.service = this.__select(C.SERVICES, a.service, C.W_SERVICE);
      row.service.setToolTipText("Uzaktan yönetim: komutlar, terminal, istemci ekleme. Samba: dosya paylaşımları.");
      row.user = new qx.ui.form.TextField(a.user || "").set({ width: C.W_TEXT, minWidth: C.W_TEXT, placeholder: "kullanıcı adı" });
      row.password = new qx.ui.form.PasswordField().set({
        width: C.W_TEXT, minWidth: C.W_TEXT, placeholder: a.password_set ? "kayıtlı — değiştirmek için yazın" : "henüz girilmedi"
      });
      row.up = new qx.ui.form.Button("↑").set({ padding: [2, 8], focusable: false, toolTipText: "Önceliği artır (yukarı taşı)" });
      row.up.addListener("execute", () => this.__move(row, -1));
      const remove = new qx.ui.form.Button("✕").set({ padding: [2, 8], focusable: false, toolTipText: "Hesabı listeden çıkar" });
      remove.addListener("execute", () => this.__remove(row));
      row.box.add(row.os);
      row.box.add(row.service);
      row.box.add(row.user, { flex: 1 });
      row.box.add(row.password, { flex: 1 });
      const actions = new qx.ui.container.Composite(new qx.ui.layout.HBox(4).set({ alignY: "middle" })).set({
        width: C.W_ACTIONS, minWidth: C.W_ACTIONS, maxWidth: C.W_ACTIONS
      });
      actions.add(row.up);
      actions.add(remove);
      row.box.add(actions);
      this.__rows.push(row);
      this.__list.add(row.box);
      this.__sync();
      if (focus) {
        row.user.focus();
      }
    },

    __move(row, by) {
      const i = this.__rows.indexOf(row);
      const j = i + by;
      if (i < 0 || j < 0 || j >= this.__rows.length) {
        return;
      }
      this.__rows.splice(i, 1);
      this.__rows.splice(j, 0, row);
      this.__list.remove(row.box);
      this.__list.addAt(row.box, j);
      this.__sync();
    },

    __remove(row) {
      const i = this.__rows.indexOf(row);
      if (i < 0) {
        return;
      }
      this.__rows.splice(i, 1);
      this.__list.remove(row.box);
      row.box.destroy();
      this.__sync();
    },

    __sync() {
      this.__rows.forEach((r, i) => r.up.setEnabled(!this.__readOnly && i > 0));
      this.__add.setEnabled(!this.__readOnly && this.__rows.length < ankamon.ui.devices.DeviceAdminAccountsEditor.MAX);
    }
  },

  destruct() {
    this.__rows = null;
  }
});
