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
 * Windows yönetici hesabı ve Samba erişimi bölümleri tek listede. Her satır: işletim sistemi (Linux, macOS, Windows, tüm
 * sistemler), servis (uzaktan yönetim ya da Samba dosya paylaşımı), kullanıcı adı ve parola; birden çok hesap girilebilir.
 * Liste sırası önceliktir: bağlantılarda her işletim sistemi ve servis için en üstteki hesap kullanılır (backend
 * Core\DeviceAdminAccounts eski üç ayarı bundan yazar); onaylı cihazlar otomatik istemci yapılırken sonrakiler de sırayla
 * denenir (worker executor/client_lifecycle.py). Görünen metinde «SSH» ve «root» geçmez (ui-text-terminology).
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
    W_TEXT: 120,
    W_ACTIONS: 76,
    // macOS ayrı seçenek (kullanıcı isteği 2026-12-25); eski «Linux / macOS» hesapları "linux" olarak kayıtlı kalır ve macOS
    // cihazlarda da denenir (backend Core\DeviceAdminAccounts, worker device_admin_accounts.for_family).
    OS: [["linux", "Linux"], ["macos", "macOS"], ["windows", "Windows"], ["all", "Tüm sistemler"]],
    // Yeni hesap satırında işletim sistemine göre hazır gelen kullanıcı adı (kullanıcı isteği 2026-12-25): metin seçili gelir,
    // tek tuşla değiştirilir. macOS'ta root kapalı gelir; kurulumda açılan yönetici hesabının yaygın adı «admin».
    DEFAULT_USER: { linux: "root", macos: "admin", windows: "Administrator", all: "" },
    // Açıklama metni (kullanıcı isteği 2026-12-24).
    // Servis türü seçimi ve Samba türü kaldırıldı (kullanıcı isteği 2026-12-24): her hesap uzaktan yönetim hesabıdır; dosya
    // paylaşımı (SMB) taramasında birincil Windows hesabı kullanılır.
    HINT: "Ankamon sizin tarafınızdan onay verilen cihazlara bu hesaplarla bağlanarak uzaktan işlemleri gerçekleştirir; Windows " +
      "hesabı dosya paylaşımlarına erişirken de kullanılır. <b>Sıra önceliktir</b> (sırayı değiştirebilirsiniz): " +
      "her işletim sistemi için en üstteki hesap kullanılır. Ankamon'un anahtarını almış cihazlarda parola " +
      "kullanılmaz; parola yalnızca sizin seçtiğiniz/onayladığınız cihazlara gönderilir. Windows'un yerleşik yönetici hesabı " +
      "(Administrator) çoğu zaman kapalı gelir; cihazlarınızda açık değilse etkinleştirin ve parolasını ayarlayın."
  },

  /** @param accounts {Array} settings.admin_accounts: [{id, os, user, password_set}] @param readOnly {Boolean?} yalnız görme yetkisi */
  construct(accounts, readOnly) {
    super(new qx.ui.layout.VBox(6));
    this.__readOnly = !!readOnly;
    this.__rows = [];
    const C = ankamon.ui.devices.DeviceAdminAccountsEditor;
    const head = new qx.ui.container.Composite(this.__rowLayout());
    for (const [text, width, flex] of [["İşletim sistemi", C.W_OS, 0], ["Kullanıcı adı", C.W_TEXT, 1],
      ["Parola", C.W_TEXT, 1]]) {
      head.add(new qx.ui.basic.Label(text).set({ textColor: "app-muted", width, minWidth: width, allowGrowX: !!flex }),
        flex ? { flex } : undefined);
    }
    head.add(new qx.ui.core.Spacer(C.W_ACTIONS));
    this.add(head);
    this.__list = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
    this.add(this.__list);
    this.__add = new qx.ui.form.Button("＋ Hesap ekle").set({ allowGrowX: false });
    this.__add.addListener("execute", () => this.__addRow({ os: "linux", user: null }, true));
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

    /** Kaydet'e giden liste: [{id, os, service: "ssh", user, password}] — boş parola kayıtlı olanı korur. */
    values() {
      return this.__rows.map(r => ({
        id: r.id || "",
        os: r.os.getModelSelection().getItem(0),
        service: "ssh",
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
      // Yeni satır (user null): kullanıcı adı işletim sistemine göre hazır gelir ve sistem değiştikçe, kullanıcı elle
      // değiştirmediyse, yenisininkiyle değişir (kullanıcı isteği 2026-12-25). Kayıtlı satırda kullanıcı adına dokunulmaz.
      const fresh = a.user === null || a.user === undefined;
      row.auto = fresh ? (C.DEFAULT_USER[row.os.getModelSelection().getItem(0)] || "") : null;
      row.user = new qx.ui.form.TextField(fresh ? row.auto : (a.user || "")).set({ width: C.W_TEXT, minWidth: C.W_TEXT,
        placeholder: "kullanıcı adı" });
      if (fresh) {
        row.os.addListener("changeSelection", () => {
          const current = row.user.getValue() || "";
          if (row.auto === null || (current !== "" && current !== row.auto)) {
            row.auto = null;   // kullanıcı kendi adını yazdı: artık hazır ad yazılmaz
            return;
          }
          row.auto = C.DEFAULT_USER[row.os.getModelSelection().getItem(0)] || "";
          row.user.setValue(row.auto);
          this.__focusUser(row);
        });
      }
      row.password = new qx.ui.form.PasswordField().set({ liveUpdate: true,
        width: C.W_TEXT, minWidth: C.W_TEXT, placeholder: a.password_set ? "kayıtlı — değiştirmek için yazın" : "henüz girilmedi"
      });
      // Parolayı göster (kullanıcı isteği 2026-12-25): yalnız parola yazılırken (kutu doluyken) görünür; kayıttan sonra sayfa
      // yeniden kurulur, kutu boş ve gizli gelir (sunucu parolayı geri vermez).
      row.reveal = new qx.ui.form.ToggleButton(ankamon.ui.IconSet.svg("eye", 14)).set({ rich: true, padding: [2, 5],
        focusable: false, visibility: "hidden", toolTipText: "Yazdığınız parolayı göster" });
      row.reveal.addListener("changeValue", e => {
        const on = !!e.getData();
        ankamon.ui.PasswordDice.reveal([row.password], on);
        row.reveal.setLabel(ankamon.ui.IconSet.svg(on ? "eyeOff" : "eye", 14));
        row.reveal.setToolTipText(on ? "Parolayı gizle" : "Yazdığınız parolayı göster");
      });
      row.password.addListener("changeValue", e => {
        const filled = !!e.getData();
        row.reveal.setVisibility(filled ? "visible" : "hidden");
        if (!filled) {
          row.reveal.setValue(false);
        }
      });
      row.pass = new qx.ui.container.Composite(new qx.ui.layout.HBox(4).set({ alignY: "middle" })).set({
        width: C.W_TEXT, minWidth: C.W_TEXT });
      row.pass.add(row.password, { flex: 1 });
      row.pass.add(row.reveal);
      row.up = new qx.ui.form.Button("↑").set({ padding: [2, 8], focusable: false, toolTipText: "Önceliği artır (yukarı taşı)" });
      row.up.addListener("execute", () => this.__move(row, -1));
      const remove = new qx.ui.form.Button("✕").set({ padding: [2, 8], focusable: false, toolTipText: "Hesabı listeden çıkar" });
      remove.addListener("execute", () => this.__remove(row));
      row.box.add(row.os);
      row.box.add(row.user, { flex: 1 });
      row.box.add(row.pass, { flex: 1 });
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
        this.__focusUser(row);
      }
    },

    /** Kullanıcı adı kutusuna odaklanır, metni seçer: hazır gelen ad tek tuşla değiştirilir (kullanıcı isteği 2026-12-25). */
    __focusUser(row) {
      qx.event.Timer.once(() => {
        if (!row.user.isDisposed()) {
          row.user.focus();
          row.user.selectAllText();
        }
      }, this, 0);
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
