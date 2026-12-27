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
 * Kullanıcılar (Sistem altında), iki sekme (kullanıcı isteği):
 *  - "Hesaplar" (yönetici): hesaplar ve hangi özellikleri kullanabilecekleri. Kullanıcı ekleyebilir yetkisi (users.create,
 *    kullanıcı isteği 2026-12-07) olan kullanıcı da görür: yalnız kendi eklediği hesaplar listelenir, yalnız «Ekle» vardır ve
 *    yeni hesaba yalnız kendi yetkilerinden / varlık erişiminden verebilir (sunucu da denetler — Api\UsersApi).
 *  - "Oturumlar" ('logins' yetkisi): Ankamon oturum geçmişi — bkz. ui.users.LoginSessions.
 * Sayfa 'logins' yetkisi olan yönetici olmayan kullanıcıya da açıktır (yalnız Oturumlar sekmesiyle; bkz. Shell.PAGES).
 */
qx.Class.define("ankamon.page.Users", {
  extend: ankamon.page.Base,

  construct(user) {
    // Başlık yok: sekme adları yeterli (bkz. page.Sessions).
    super(user, null);
    this._actions.exclude();
    this.__tabs = new qx.ui.tabview.TabView();

    if (user.is_admin || this._can("users.create")) {
      // "Hesaplar" (kullanıcı isteği; eski adı "Kullanıcılar" — kimlik "users" kalır, kayıtlı sekme tercihi bozulmasın).
      const tab = new qx.ui.tabview.Page("Hesaplar").set({ layout: new qx.ui.layout.VBox(8), padding: 8 });
      tab.setUserData("key", "users");
      // Simgeli araç çubuğu (kullanıcı isteği 2026-12-23).
      const bar = ankamon.ui.network.AssetToolbar.bar([
        { icon: "plus", label: "Ekle", tip: "Yeni hesap ekle", handler: () => this.__edit(null) }].concat(user.is_admin ? [
        { icon: "edit", label: "Düzenle", tip: "Seçili hesabı düzenle (satıra çift tıklamak da aynı)",
          handler: () => this.__withSelected(target => this.__edit(target)) },
        { icon: "trash", label: "Sil", tip: this.self(arguments).DELETE_TIP, handler: () => this.__withSelected(target => this.__delete(target)) }] : [], [
        null, { icon: "refresh", label: "Yenile", tip: "Listeyi yeniden oku", handler: () => this.__loadUsers() }]));
      if (!user.is_admin) {
        bar.addControl(new qx.ui.basic.Label("Yalnız sizin eklediğiniz hesaplar listelenir; düzenleme ve silme yöneticidedir."));
      }
      tab.add(bar);
      this.__createUsersTable();
      tab.add(this.__table, { flex: 1 });
      if (user.is_admin) {
        this.__deleteButton = bar.getUserData("tools")[2];
        this.__deleteButton.setShowToolTipWhenDisabled(true);
        this.__table.getSelectionModel().addListener("changeSelection", this.__syncDelete, this);
        this.__table.getTableModel().addListener("dataChanged", this.__syncDelete, this);
      }
      this.__tabs.add(tab);
    }
    if (this._can("logins")) {
      this.__logins = new ankamon.ui.users.LoginSessions(this);
      this.__tabs.add(this.__logins);
    }
    this._rememberTab(this.__tabs, "users"); // son seçili sekme (bkz. Base._rememberTab)
    this.__tabs.addListener("changeSelection", () => this.refresh());
    this.add(this.__tabs, { flex: 1 });
  },

  statics: {
    /** Sistem sahibi hesap (backend Core\Auth::ADMIN_USERNAME): silinemez, devre dışı bırakılamaz (kullanıcı isteği 2026-12-27). */
    OWNER: "ankamon",
    DELETE_TIP: "Seçili hesabı sil"
  },

  members: {
    __deleteButton: null,
    __tabs: null,
    __logins: null,
    __table: null,
    __users: null,
    __features: null,
    __groups: null,
    __limits: null,

    /** Yalnız görünen sekmenin verisi okunur. */
    async _refresh() {
      const tab = this.__tabs.getSelection()[0];
      if (tab && tab === this.__logins) {
        await this.__logins.load();
      } else if (this.__table) {
        await this.__loadUsers();
      }
    },

    __createUsersTable() {
      this.__table = this._createTable([
        { id: "username", label: "Kullanıcı adı", width: 160 },
        { id: "full_name", label: "Ad soyad", width: 200 },
        { id: "role", label: "Rol", width: 100, choices: true },
        { id: "active", label: "Durum", width: 90, choices: true },
        { id: "assets", label: "Varlık erişimi", width: 200 },
        { id: "features", label: "Yetkiler" },
        { id: "creator", label: "Ekleyen", width: 110, choices: true },
        { id: "login", label: "Son giriş", width: 130 }
      ], { prefsKey: "users.columns", filterable: true });
      // Satıra çift tıklama = Düzenle (Cihazlar'daki gibi).
      this.__table.addListener("cellDbltap", e => {
        if (!this._user.is_admin) {
          return; // ekleyici var olan hesabı düzenleyemez
        }
        const row = e.getRow();
        const target = row === null ? null : this.__users && this.__users.get(this.__table.getTableModel().getValue(0, row));
        if (target) {
          this.__edit(target);
        }
      });
    },

    async __loadUsers() {
      const [users, features, groups] = await Promise.all([
        ankamon.io.Api.get("/users"),
        this.__features ? { features: this.__features } : ankamon.io.Api.get("/features"),
        this._can("network") ? ankamon.io.Api.get("/network/groups").catch(() => ({ groups: [] })) : { groups: [] }
      ]);
      this.__features = features.features;
      this.__groups = groups.groups || [];
      this.__limits = users.limits || null;
      const groupNames = new Map(this.__groups.map(g => [g.id, g.name]));
      const labels = new Map(this.__features.map(feature => [feature.key, feature.label]));
      this.__users = new Map(users.users.map(user => [user.id, user]));
      this.__table.getTableModel().setData(users.users.map(user => [
        user.id, user.username, user.full_name,
        user.is_admin ? "Yönetici" : "Kullanıcı",
        user.is_active ? "Etkin" : "Kapalı",
        ankamon.ui.users.AssetGroupAccess.summary(user, groupNames),
        user.is_admin ? "Tümü" : user.features.map(key => labels.get(key) || key).join(", "),
        user.created_by || "",
        ankamon.util.Format.ago(user.last_login_at)
      ]));
    },

    /** «Sil», sistem sahibi hesap seçiliyken kapalıdır; nedeni ipucunda. */
    __syncDelete() {
      const U = ankamon.page.Users;
      const ids = this._selectedIds(this.__table);
      const target = ids.length === 1 && this.__users ? this.__users.get(ids[0]) : null;
      const owner = !!target && target.username === U.OWNER;
      this.__deleteButton.set({ enabled: !owner,
        toolTipText: owner ? `${U.OWNER} hesabı sistemin sahibidir: silinemez ve devre dışı bırakılamaz` : U.DELETE_TIP });
    },

    __withSelected(handler) {
      const ids = this._selectedIds(this.__table);
      if (ids.length !== 1) {
        ankamon.ui.Dialog.alert("Önce listeden bir kullanıcı seçin.");
        return;
      }
      handler(this.__users.get(ids[0]));
    },

    __edit(target) {
      const isNew = !target;
      // Yeni kullanıcının varsayılan yetkileri (kullanıcı isteği): açma/kapatma/yeniden başlatma ve ekran
      // yansıtma işaretli; Sensörler (metrics) işaretsiz. Loglar sayfasının iki sekmesi de (2026-12-10: sekme başına yetki).
      // "network": cihazlara Varlıklar listesinden ulaşılır, o olmadan yeni kullanıcı boş sayfa görüyordu (yetki denetimi 2026-12-24).
      target = target || { is_active: true, features: ["dashboard", "devices", "network", "logs", "logs.system", "logs.command", "power", "cast"] };
      // Yönetici olmayan ekleyici (users.create): katalog kendi yetkileriyle sınırlı, varsayılanlar da onlardan.
      const limits = isNew && !this._user.is_admin ? this.__limits : null;
      const catalog = limits ? this.__features.filter(f => limits.features.includes(f.key)) : this.__features;
      if (limits) {
        target.features = target.features.filter(key => limits.features.includes(key));
      }
      // Geniş: özellik etiketleri uzun (bkz. backend/config/features.php); liste aşağıda boyuna göre büyür.
      const rootBounds = qx.core.Init.getApplication().getRoot().getBounds() || { width: 1280, height: 800 };
      const win = ankamon.ui.Dialog.window(isNew ? "Kullanıcı ekle" : "Kullanıcıyı düzenle: " + target.username,
        Math.min(900, rootBounds.width - 40));
      const form = new ankamon.ui.Form();
      if (isNew) {
        form.text("username", "Kullanıcı adı");
      }
      form.text("full_name", "Ad soyad", target.full_name);
      form.password("password", "Parola", isNew ? "en az 8 karakter" : "değiştirmek için yazın");
      win.add(form);

      // ankamon hesabı her şeye yetkilidir; silinemez ve kapatılamaz (sunucu da reddeder — Api\UsersApi).
      if (target.is_admin) {
        win.add(new qx.ui.basic.Label("Bu hesap sistemin sahibidir: bütün yetkileri açıktır, silinemez ve devre dışı bırakılamaz.").set({
          rich: true, wrap: true, textColor: "app-muted" }));
      }
      let picker = null;
      let active = null;
      let assets = null;
      if (!target.is_admin) {
        active = new qx.ui.form.CheckBox("Hesap etkin").set({ value: target.is_active });
        win.add(active);
        // Varlık grubu yetkileri (kullanıcı isteği 2026-11-26): hangi varlık gruplarında hangi düzeyde yetkili.
        assets = new ankamon.ui.users.AssetGroupAccess(target, this.__groups || [], limits);
        win.add(assets);
        // Hazır roller + konu gruplarına ayrılmış, katlanır yetki listesi; bağımlılıklar (feature.parent) orada
        // korunur — bkz. ui.users.FeatureRolePicker (kullanıcı isteği 2026-11-23).
        picker = new ankamon.ui.users.FeatureRolePicker(catalog, target.features);
        win.add(picker.getRoleBar());
        win.add(new qx.ui.basic.Label("Kullanabileceği özellikler").set({ font: "bold" }));
        if (limits) {
          win.add(new qx.ui.basic.Label("Listede yalnız sizin yetkileriniz var: yeni kullanıcıya kendinizde olmayan yetki, yönetici " +
            "yetkisi ya da kullanıcı ekleme yetkisi verilemez.").set({ textColor: "app-muted", rich: true }));
        }
        win.add(picker.getFilterBar()); // arama + yalnız seçililer + tümünü aç (kullanıcı isteği 2026-12-20)
        const list = picker.getList();
        // Bütün gruplar katlı gelir (kullanıcı isteği 2026-12-03: "kullanılabilir özellikler listesi her zaman folded
        // gelsin"); grup açılınca liste kaydırılır. Liste alanı katlı listenin boyu kadar, en az 240 px (bir grup açılınca
        // birkaç satır sığsın) ve ekrana sığacak kadar; pencere boyutlandırılınca alan da büyür (flex). Scroll
        // kendiliğinden içeriği kadar büyümediğinden ölçüm pencere göründükten sonra yapılır.
        picker.collapseAllGroups();
        const scroll = new qx.ui.container.Scroll(list).set({ height: 240 });
        win.addListenerOnce("appear", () => qx.event.Timer.once(() => {
          const listHeight = (list.getBounds() || {}).height || 0;
          const winHeight = (win.getBounds() || {}).height || 0;
          const rest = winHeight - ((scroll.getBounds() || {}).height || 0); // form + düğmeler + çerçeve
          scroll.setHeight(Math.max(160, Math.min(Math.max(listHeight + 4, 240), rootBounds.height - 24 - rest)));
          qx.ui.core.queue.Manager.flush();
          win.center();
        }, this, 0));
        win.addListener("close", () => picker.dispose());
        win.add(scroll, { flex: 1 });
      }

      const cancel = new qx.ui.form.Button("Vazgeç");
      const save = new qx.ui.form.Button("Kaydet");
      cancel.addListener("execute", () => win.close());
      save.addListener("execute", async () => {
        const values = form.values();
        if (!target.is_admin) {
          values.is_active = active.getValue();
          values.features = picker.getSelected();
          Object.assign(values, assets.getValues());
        }
        try {
          if (isNew) {
            await ankamon.io.Api.post("/users", values);
          } else {
            await ankamon.io.Api.patch("/users/" + target.id, values);
          }
          win.close();
          this.refresh();
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        }
      });
      ankamon.ui.Dialog.buttons(win, [cancel, save]);
      // ESC'de onay (bkz. ui.WindowEscClose): rol/grup düğmeleri yetkileri toplu değiştirdiğinden yalnız dokunulan
      // alanlara bakan varsayılan denetim yetmez — form, "Hesap etkin" ve yetki seçimi açılıştakiyle karşılaştırılır.
      const snapshot = () => JSON.stringify([form.values(), active && active.getValue(), picker && picker.getSelected(),
        assets && assets.getValues()]);
      const initial = snapshot();
      win.setUserData("escDirty", () => (picker && picker.isDisposed() ? false : snapshot() !== initial));
      win.open();
    },

    async __delete(target) {
      const sure = await ankamon.ui.Dialog.confirm(`<b>${qx.bom.String.escape(target.username)}</b> hesabı silinsin mi?`, "Sil");
      if (sure) {
        await ankamon.io.Api.del("/users/" + target.id).catch(e => ankamon.ui.Dialog.error(e));
        this.refresh();
      }
    }
  }
});
