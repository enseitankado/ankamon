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
 * Profil penceresi (kullanıcı isteği 2026-11-27; kullanıcı menüsü ▸ Profil…): kullanıcının kendi hesabıyla ilgili her şey —
 *  - Hesap: kullanıcı adı (benzersiz; değiştirmek mevcut parolayı ister; sistem sahibi ankamon'un adı sabittir) ve ad soyad,
 *  - Parola: mevcut parola + yeni parola (POST /auth/password; öteki oturumlar kapanır),
 *  - Güvenlik: ekran zaman aşımı (varsayılan etkin, 15 dk; sunucu da uygular — Core\SessionLock),
 *  - Görünüm: tema (Ayarlar ▸ Görünüm ile aynı tercih; Ayarlar yetkisi olmayan kullanıcı da buradan seçer),
 *  - Oturum geçmişi: kendi Ankamon oturumları (giriş/çıkış, süre, çıkış nedeni, kilit sayısı, IP, tarayıcı).
 * Backend: ProfileApi (/auth/profile…).
 * open(user, onChange, {tab: "password", onClose}) doğrudan Parola sekmesiyle açar (kullanıcı isteği 2026-12-09: kurulumdaki
 * rastgele parolayı değiştirme — ui.profile.InitialPasswordNotice, Genel bakış ▸ Öneriler). Parola değişince
 * PASSWORD_CHANGED yayımlanır (Genel bakış önerileri tazeler) ve user.password_initial false olur.
 */
qx.Class.define("ankamon.ui.profile.ProfileWindow", {
  type: "static",

  statics: {
    __win: null,
    __tabs: null,
    __pages: null,

    /** Bus iletisi: kullanıcı kendi parolasını değiştirdi (veri yok). */
    PASSWORD_CHANGED: "ankamon.ui.profile.ProfileWindow.passwordChanged",

    /** STATUS (ui.users.LoginSessions) dışındaki kendi durumları. */
    STATUS_EXTRA: {
      open: "Açık"
    },

    /**
     * @param user {Map} /auth/me nesnesi (değişiklikler buna da yazılır) @param onChange {Function?} ad değişince
     * @param opts {Map?} {tab: "password" — o sekmeyle açılır, onClose: Function — pencere kapanınca}
     */
    async open(user, onChange, opts = {}) {
      if (this.__win && !this.__win.isDisposed()) {
        this.__win.open();
        this.__win.setActive(true);
        this.__selectTab(opts.tab);
        if (opts.onClose) {
          this.__win.addListenerOnce("close", opts.onClose);
        }
        return;
      }
      let profile;
      try {
        profile = await ankamon.io.Api.get("/auth/profile");
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        if (opts.onClose) {
          opts.onClose();
        }
        return;
      }
      const root = qx.core.Init.getApplication().getRoot().getBounds() || { width: 1280, height: 800 };
      const win = ankamon.ui.Dialog.window(`Profil: ${profile.full_name || profile.username}`, Math.min(820, root.width - 40));
      win.set({ height: Math.min(560, root.height - 60) });
      this.__win = win;
      win.addListener("close", () => {
        this.__win = null;
        this.__tabs = null;
        this.__pages = null;
      });
      if (opts.onClose) {
        win.addListenerOnce("close", opts.onClose);
      }
      const tabs = new qx.ui.tabview.TabView();
      const password = this.__passwordPage(user);
      this.__tabs = tabs;
      this.__pages = { password };
      tabs.add(this.__accountPage(profile, user, win, onChange));
      tabs.add(password);
      tabs.add(this.__securityPage(profile, user));
      tabs.add(this.__appearancePage(user));
      tabs.add(this.__sessionsPage());
      win.add(tabs, { flex: 1 });
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [close]);
      // Sekme pencere yerleştikten sonra seçilir: tema TabView'ı (ville MTabView) yerleşmemiş sekme düğmesinin konumunu okur.
      // Dinleyici open()'dan ÖNCE eklenir: Window.open() odaklanırken kuyruğu eşzamanlı boşaltır, "appear" open() içinde
      // tetiklenir — sonra eklenen dinleyici hiç çalışmıyordu (pencere Hesap sekmesinde açılıyordu; sınamada bulundu).
      if (opts.tab) {
        win.addListenerOnce("appear", () => qx.event.Timer.once(() => this.__selectTab(opts.tab), this, 0));
      }
      win.open();
    },

    /** Açık pencerede sekme seç ("password"); öyle sekme yoksa bir şey yapmaz. */
    __selectTab(tab) {
      const page = tab && this.__pages && this.__pages[tab];
      if (page && this.__tabs && !this.__tabs.isDisposed()) {
        this.__tabs.setSelection([page]);
        const focus = page.getUserData("ankamon.focus");
        if (focus) {
          focus.focus();
        }
      }
    },

    __page(label) {
      const page = new qx.ui.tabview.Page(label);
      page.setLayout(new qx.ui.layout.VBox(10));
      page.setPadding(12);
      return page;
    },

    /** İki sütunlu form ızgarası; @return {Function} (etiket, alan) satır ekler */
    __grid(page) {
      const grid = new qx.ui.container.Composite(new qx.ui.layout.Grid(10, 8).setColumnFlex(1, 1).setColumnAlign(0, "left", "middle"));
      page.add(grid);
      let row = 0;
      return (label, field) => {
        grid.add(new qx.ui.basic.Label(label), { row, column: 0 });
        grid.add(field, { row, column: 1 });
        row++;
      };
    },

    __note(text) {
      return new qx.ui.basic.Label(text).set({ rich: true, wrap: true, textColor: "app-muted" });
    },

    __accountPage(profile, user, win, onChange) {
      const page = this.__page("Hesap");
      const add = this.__grid(page);
      const username = new qx.ui.form.TextField(profile.username).set({ maxLength: 32, enabled: !!profile.can_rename });
      const fullName = new qx.ui.form.TextField(profile.full_name || "").set({ maxLength: 120 });
      const current = new qx.ui.form.PasswordField().set({ placeholder: "Yalnız kullanıcı adı değişirse gerekli",
        enabled: !!profile.can_rename });
      add("Kullanıcı adı", username);
      add("Ad soyad", fullName);
      add("Mevcut parola", current);
      page.add(this.__note(profile.can_rename
        ? "Kullanıcı adı 3-32 karakter: küçük harf, rakam, nokta, tire. Başka bir hesapta kullanılan ad seçilemez; değiştirince yeni " +
          "adınızla giriş yaparsınız (geçmiş kayıtlarda eski ad kalır)."
        : qx.bom.String.escape(profile.rename_note || "Bu hesabın adı değiştirilemez.")));
      const save = new qx.ui.form.Button("Kaydet").set({ allowGrowX: false });
      save.addListener("execute", async () => {
        const body = { full_name: (fullName.getValue() || "").trim() };
        const newName = (username.getValue() || "").trim().toLowerCase();
        if (profile.can_rename && newName !== profile.username) {
          if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(newName)) {
            ankamon.ui.Dialog.alert("Kullanıcı adı 3-32 karakter olmalı; küçük harf, rakam, nokta, tire içerebilir.");
            return;
          }
          if (!current.getValue()) {
            ankamon.ui.Dialog.alert("Kullanıcı adını değiştirmek için mevcut parolanızı girin.");
            return;
          }
          body.username = newName;
          body.current_password = current.getValue();
        }
        try {
          await ankamon.io.Api.patch("/auth/profile", body);
        } catch (e) {
          ankamon.ui.Dialog.error(e);
          return;
        }
        current.setValue("");
        profile.full_name = user.full_name = body.full_name;
        if (body.username) {
          profile.username = user.username = body.username;
        }
        win.setCaption(`Profil: ${profile.full_name || profile.username}`);
        if (onChange) {
          onChange();
        }
        ankamon.ui.Dialog.alert(body.username ? `Kaydedildi. Bundan sonra <b>${qx.bom.String.escape(body.username)}</b> adıyla giriş yapın.`
          : "Kaydedildi.");
      });
      page.add(save);
      return page;
    },

    __passwordPage(user) {
      const page = this.__page("Parola");
      const add = this.__grid(page);
      const current = new qx.ui.form.PasswordField();
      const next = new qx.ui.form.PasswordField();
      const again = new qx.ui.form.PasswordField();
      add("Mevcut parola", current);
      add("Yeni parola", next);
      add("Yeni parola (tekrar)", again);
      page.setUserData("ankamon.focus", current);
      if (user && user.password_initial) {
        page.add(this.__note("Bu hesabın parolası hâlâ kurulumda atanan rastgele parola (kurulum çıktısında ve sunucudaki .env " +
          "dosyasında yazılı). «Mevcut parola»ya onu yazın, ardından yalnız sizin bildiğiniz yeni bir parola belirleyin."));
      }
      page.add(this.__note("Yeni parola en az 8 karakter olmalı. Değiştirince bu oturum açık kalır, başka tarayıcılardaki oturumlarınız kapanır."));
      const save = new qx.ui.form.Button("Parolayı değiştir").set({ allowGrowX: false });
      save.addListener("execute", async () => {
        if ((next.getValue() || "").length < 8) {
          ankamon.ui.Dialog.alert("Yeni parola en az 8 karakter olmalı.");
          return;
        }
        if (next.getValue() !== again.getValue()) {
          ankamon.ui.Dialog.alert("Yeni parola iki alanda aynı değil.");
          return;
        }
        try {
          await ankamon.io.Api.post("/auth/password", { current: current.getValue() || "", new: next.getValue() });
        } catch (e) {
          ankamon.ui.Dialog.error(e);
          return;
        }
        [current, next, again].forEach(f => f.setValue(""));
        if (user) {
          user.password_initial = false;
        }
        qx.event.message.Bus.dispatchByName(ankamon.ui.profile.ProfileWindow.PASSWORD_CHANGED, null);
        ankamon.ui.Dialog.alert("Parolanız değiştirildi.");
      });
      page.add(save);
      return page;
    },

    __securityPage(profile, user) {
      const page = this.__page("Güvenlik");
      const minutes = Number(profile.idle_lock_minutes) || 0;
      const enabled = new qx.ui.form.CheckBox("Ekran zaman aşımı etkin").set({ value: minutes > 0 });
      page.add(enabled);
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      row.add(new qx.ui.basic.Label("Arayüz"));
      const spinner = new qx.ui.form.Spinner(1, minutes > 0 ? minutes : 15, profile.idle_max_minutes || 720).set({ width: 80 });
      row.add(spinner);
      row.add(new qx.ui.basic.Label("dakika kullanılmazsa (fare, klavye, dokunma yoksa) oturum kilitlensin"));
      page.add(row);
      enabled.bind("value", spinner, "enabled");
      page.add(this.__note(
        "Kilitlenince arayüz parola isteyen kilit ekranıyla örtülür; sayfa yenilense de kilit kalkmaz. Kilitliyken bu oturumla " +
        "hiçbir işlem yapılamaz: açık ekran izleme, terminal ve görev yöneticisi bağlantıları kesilir. Kilit ekranında " +
        "<b>5</b> kez hatalı parola girilirse oturum kapanır. Süre sunucuda da sayılır (arka plandaki otomatik yenilemeler " +
        "etkinlik sayılmaz). Kullanıcı menüsünden ▸ <b>Oturumu kilitle</b> ile istediğiniz an kilitleyebilirsiniz."));
      const save = new qx.ui.form.Button("Kaydet").set({ allowGrowX: false });
      save.addListener("execute", async () => {
        const value = enabled.getValue() ? spinner.getValue() : 0;
        try {
          await ankamon.io.Api.patch("/auth/profile", { idle_lock_minutes: value });
        } catch (e) {
          ankamon.ui.Dialog.error(e);
          return;
        }
        profile.idle_lock_minutes = user.idle_lock_minutes = value;
        ankamon.ui.profile.IdleLock.setMinutes(value);
        ankamon.ui.Dialog.alert(value ? `Ekran zaman aşımı: ${value} dakika.` : "Ekran zaman aşımı kapatıldı.");
      });
      page.add(save);
      return page;
    },

    __appearancePage(user) {
      const page = this.__page("Görünüm");
      const registry = ankamon.theme.Registry;
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      row.add(new qx.ui.basic.Label("Tema"));
      const box = new qx.ui.form.SelectBox().set({ width: 260 });
      Object.keys(registry.THEMES).forEach(key => {
        const item = new qx.ui.form.ListItem(registry.THEMES[key].label, null, key);
        box.add(item);
        if (key === (user.theme || registry.DEFAULT)) {
          box.setSelection([item]);
        }
      });
      row.add(box);
      page.add(row);
      page.add(this.__note("Tema hesabınızda saklanır ve seçilince uygulanır (sayfa yeniden yüklenir; açık pencereler kapanır)."));
      box.addListener("changeSelection", async e => {
        const item = e.getData()[0];
        if (!item || item.getModel() === user.theme) {
          return;
        }
        box.setEnabled(false);
        try {
          await ankamon.io.Api.put("/auth/theme", { theme: item.getModel() });
        } catch (err) {
          box.setEnabled(true);
          ankamon.ui.Dialog.error(err);
          return;
        }
        // Canlı tema değişiminde tablo başlıkları eski renkte kalıyor (bkz. page.Settings __addThemeSection): yeniden yükle.
        window.location.reload();
      });
      return page;
    },

    __sessionsPage() {
      const page = this.__page("Oturum geçmişi");
      const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      const refresh = new qx.ui.form.Button("Yenile");
      bar.add(refresh);
      bar.add(new qx.ui.basic.Label("Dönem:"));
      const days = new qx.ui.form.SelectBox().set({ width: 140 });
      [[7, "Son 7 gün"], [30, "Son 30 gün"], [90, "Son 90 gün"], [365, "Son 1 yıl"]].forEach(([d, label]) => {
        const item = new qx.ui.form.ListItem(label, null, d);
        days.add(item);
        if (d === 30) {
          days.setSelection([item]);
        }
      });
      bar.add(days);
      page.add(bar);
      const model = new qx.ui.table.model.Simple();
      model.setColumns(["Giriş", "Çıkış", "Süre", "Durum / çıkış nedeni", "Kilit", "IP adresi", "Tarayıcı", "İşlem"]);
      const table = new qx.ui.table.Table(model, {
        tableColumnModel: obj => new qx.ui.table.columnmodel.Resize(obj)
      }).set({ statusBarVisible: false });
      ankamon.page.Base.filterTable(table);
      const behavior = table.getTableColumnModel().getBehavior();
      [140, 140, 100, "1*", 50, 110, 150, 55].forEach((w, i) => behavior.setWidth(i, w));
      page.add(table, { flex: 1 });
      const count = new qx.ui.basic.Label("").set({ textColor: "app-muted" });
      page.add(count);
      const load = async () => {
        let res;
        try {
          res = await ankamon.io.Api.get("/auth/profile/sessions", { days: days.getSelection()[0].getModel() });
        } catch (e) {
          count.setValue("Oturum geçmişi okunamadı: " + (e.message || String(e)));
          return;
        }
        const F = ankamon.util.Format;
        const LS = ankamon.ui.users.LoginSessions;
        const now = Date.now();
        model.setData(res.sessions.map(s => {
          const live = s.status === "open" || s.status === "locked";
          const end = live ? now : (s.ended_ts || s.last_seen_ts || s.started_ts);
          const exact = s.status === "logout" || s.status === "replaced" || s.status === "lock_failed";
          const status = this.STATUS_EXTRA[s.status] || LS.STATUS[s.status] || s.status;
          return [
            F.dateTime(s.started_ts),
            live ? "—" : (exact ? "" : "≈ ") + F.dateTime(end),
            F.duration(Math.max(0, end - s.started_ts) / 1000) + (live ? " (sürüyor)" : ""),
            status + (s.current ? " · bu oturum" : ""),
            Number(s.lock_count) || 0,
            s.ip || "", LS.browser(s.user_agent), Number(s.actions) || 0
          ];
        }));
        count.setValue(`${res.sessions.length} oturum. Kendiliğinden biten oturumlarda çıkış zamanı son etkinliktir (≈); ` +
          "«Kilit»: oturumun kaç kez kilitlendiği.");
      };
      refresh.addListener("execute", load);
      days.addListener("changeSelection", load);
      page.addListenerOnce("appear", load);
      return page;
    }
  }
});
