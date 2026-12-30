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
 *  - Hesap: ad soyad, kullanıcı adı (benzersiz; sistem sahibi ankamon'un adı sabittir) ve parola (POST /auth/password; öteki
 *    oturumlar kapanır). Tek form, tek Kaydet (kullanıcı isteği 2026-12-20); ad ya da parola değişirken mevcut parola istenir,
 *  - Güvenlik: ekran zaman aşımı (varsayılan etkin, 15 dk; sunucu da uygular — Core\SessionLock),
 *  - Görünüm: tema (Ayarlar ▸ Görünüm ile aynı tercih; Ayarlar yetkisi olmayan kullanıcı da buradan seçer),
 *  - Kuruluş ve Kurum çalışma saatleri: yalnız ankamon; Sistem ▸ Ayarlar ▸ Kuruluş'taki aynı kutuların iki yönlü kopyası
 *    (kullanıcı isteği 2026-12-20; ui.OrganizationForm, ui.FacilityWorkHoursEditor),
 *  - eklentilerin sekmeleri (ext.Extensions.addProfileTab),
 *  - Oturum geçmişi: kendi Ankamon oturumları (giriş/çıkış, süre, çıkış nedeni, kilit sayısı, IP, tarayıcı).
 * Backend: ProfileApi (/auth/profile…).
 * open(user, onChange, {tab: "password", onClose}) parola kutusu seçili açar (kullanıcı isteği 2026-12-09: kurulumdaki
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
     * @param opts {Map?} {tab: "password" | "organization" | "work_hours" | eklenti sekmesinin anahtarı, onClose: Function — pencere kapanınca}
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
      let settings;
      try {
        [profile, settings] = await Promise.all([ankamon.io.Api.get("/auth/profile"),
          user.username === "ankamon" ? ankamon.io.Api.get("/settings") : null]);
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
      this.__tabs = tabs;
      this.__pages = { password: this.__accountPage(profile, user, win, onChange) };
      tabs.add(this.__pages.password);
      if (settings) {
        this.__addOrganizationPages(tabs, settings.organization || {}, win);
      }
      ankamon.ext.Extensions.profileTabs(user).forEach(spec => {
        const page = this.__pages[spec.key] = this.__page(spec.label);
        page.addListenerOnce("appear", () => page.add(spec.create(user), { flex: 1 }));
        tabs.add(page);
      });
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
      // Sekme başlıkları sığmayınca şeritte kaydırma okları çıkıyordu (kullanıcı isteği 2026-12-21): pencere bütün başlıkların
      // sığacağı genişliğe açılır (ekranı aşmadan).
      win.addListenerOnce("appear", () => qx.event.Timer.once(() => this.__fitTabs(win, tabs), this, 0));
      win.open();
    },

    /**
     * Pencereyi sekme şeridinin bütün başlıkları sığacak genişliğe açar; daraltmaz. Şerit (SlideBar) sığmayan başlıkları
     * oklarla kaydırır; başlıkların istediği genişlik içeriğin (content) boyut ipucudur, eldeki genişlik şeridin kendisidir.
     */
    __fitTabs(win, tabs) {
      if (win.isDisposed() || tabs.isDisposed()) {
        return;
      }
      qx.ui.core.queue.Manager.flush();
      const bar = tabs.getChildControl("bar");
      const content = bar.getChildControl("content");
      const have = bar.getBounds();
      const need = content.getSizeHint();
      const own = win.getBounds();
      if (!have || !need || !own) {
        return;
      }
      const overflow = need.width - have.width;
      if (overflow <= 0) {
        return;
      }
      const width = Math.min(qx.bom.Viewport.getWidth() - 24, own.width + overflow + 8);
      if (width > own.width) {
        win.setWidth(width);
        qx.event.Timer.once(() => !win.isDisposed() && win.center(), this, 0);
      }
    },

    /** Açık pencerede sekme seç (bkz. open opts.tab); öyle sekme yoksa bir şey yapmaz. */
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
      const password = (placeholder, autocomplete) => {
        const field = new qx.ui.form.PasswordField().set({ placeholder });
        field.getContentElement().setAttribute("autocomplete", autocomplete);
        return field;
      };
      const next = password("Değiştirmeyecekseniz boş bırakın", "new-password");
      const again = password("Yeni parolayı yeniden yazın", "new-password");
      const current = password(profile.can_rename ? "Kullanıcı adı ya da parola değişirken gerekli" : "Parola değişirken gerekli", "current-password");
      add("Ad soyad", fullName);
      add("Kullanıcı adı", username);
      add("Mevcut parola", current);
      add("Yeni parola", next);
      add("Yeni parola (tekrar)", again);
      page.setUserData("ankamon.focus", current);
      const initial = user.password_initial ? this.__note("Bu hesabın parolası hâlâ kurulumda atanan rastgele parola (kurulum " +
        "çıktısında ve sunucudaki .env dosyasında yazılı). «Mevcut parola»ya onu yazın, ardından yalnız sizin bildiğiniz yeni bir " +
        "parola belirleyin.") : null;
      if (initial) {
        page.add(initial);
      }
      page.add(this.__note((profile.can_rename
        ? "Kullanıcı adı 3-32 karakter: küçük harf, rakam, nokta, tire; başka bir hesapta kullanılan ad seçilemez (geçmiş kayıtlarda " +
          "eski ad kalır)."
        : qx.bom.String.escape(profile.rename_note || "Bu hesabın adı değiştirilemez.")) +
        " Yeni parola en az 8 karakter olmalı; değişince başka tarayıcılardaki oturumlarınız kapanır."));

      const submit = async () => {
        const warn = text => ankamon.ui.Dialog.alert(text);
        const body = { full_name: (fullName.getValue() || "").trim() };
        const newName = (username.getValue() || "").trim().toLowerCase();
        const renamed = profile.can_rename && newName !== profile.username;
        const newPassword = next.getValue() || "";
        const passwordChanged = !!(newPassword || again.getValue());
        if (renamed && !/^[a-z0-9][a-z0-9._-]{2,31}$/.test(newName)) {
          return warn("Kullanıcı adı 3-32 karakter olmalı; küçük harf, rakam, nokta, tire içerebilir.");
        }
        if (passwordChanged && newPassword.length < 8) {
          return warn("Yeni parola en az 8 karakter olmalı.");
        }
        if (passwordChanged && newPassword !== again.getValue()) {
          return warn("Yeni parola iki alanda aynı değil.");
        }
        if ((renamed || passwordChanged) && !current.getValue()) {
          return warn(`${renamed ? "Kullanıcı adını" : "Parolayı"} değiştirmek için mevcut parolanızı girin.`);
        }
        if (renamed) {
          body.username = newName;
          body.current_password = current.getValue();
        }
        await ankamon.io.Api.patch("/auth/profile", body);
        profile.full_name = user.full_name = body.full_name;
        if (renamed) {
          profile.username = user.username = newName;
        }
        win.setCaption(`Profil: ${profile.full_name || profile.username}`);
        if (onChange) {
          onChange();
        }
        if (passwordChanged) {
          await ankamon.io.Api.post("/auth/password", { current: current.getValue(), new: newPassword });
          user.password_initial = false;
          if (initial) {
            initial.exclude();
          }
          qx.event.message.Bus.dispatchByName(ankamon.ui.profile.ProfileWindow.PASSWORD_CHANGED, null);
        }
        [current, next, again].forEach(f => f.setValue(""));
        return warn("Kaydedildi." + (renamed ? ` Bundan sonra <b>${qx.bom.String.escape(newName)}</b> adıyla giriş yapın.` : "") +
          (passwordChanged ? " Parolanız değiştirildi." : ""));
      };
      page.add(this.__saveButton(submit));
      return page;
    },

    /** Kaydet düğmesi: işlem sürerken kapalı, hata penceresini kendisi açar. @param run {Function} async; true dönerse «Kaydedildi ✓» yazar */
    __saveButton(run) {
      const save = new qx.ui.form.Button("Kaydet").set({ allowGrowX: false });
      save.addListener("execute", async () => {
        save.setEnabled(false);
        try {
          if (await run() === true && !save.isDisposed()) {
            save.setLabel("Kaydedildi ✓");
            qx.event.Timer.once(() => !save.isDisposed() && save.setLabel("Kaydet"), null, 1500);
          }
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        } finally {
          if (!save.isDisposed()) {
            save.setEnabled(true);
          }
        }
      });
      return save;
    },

    /** Kuruluş ve Kurum çalışma saatleri sekmeleri; Ayarlar sayfası açıksa iki taraf birbirini izler. */
    __addOrganizationPages(tabs, organization, win) {
      const O = ankamon.ui.OrganizationForm;
      const H = ankamon.ui.FacilityWorkHoursEditor;
      const org = new O(organization);
      const hours = new H(organization.work_hours);
      const add = (key, label, hint, widget, run) => {
        const page = this.__pages[key] = this.__page(label);
        page.add(this.__note(hint));
        page.add(widget);
        page.add(this.__saveButton(run));
        tabs.add(page);
      };
      add("organization", "Kuruluş", O.HINT, org, async () => {
        await O.save(org.changes());
        return true;
      });
      add("work_hours", "Kurum çalışma saatleri", H.HINT, hours, async () => {
        const error = hours.validate();
        if (error) {
          return ankamon.ui.Dialog.alert(qx.bom.String.escape(error));
        }
        const saved = await O.save({ work_hours: hours.getValue() });
        if (!hours.isDisposed()) {
          hours.setValue(saved.work_hours); // sunucunun düzelttiği biçimi göster (8:00 → 08:00)
        }
        return true;
      });
      const follow = msg => {
        org.sync(msg.getData());
        hours.sync(msg.getData().work_hours);
      };
      qx.event.message.Bus.subscribe(O.CHANGED, follow, this);
      win.addListener("close", () => qx.event.message.Bus.unsubscribe(O.CHANGED, follow, this));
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
        ankamon.ui.Toast.saved(value ? `Ekran zaman aşımı kaydedildi: ${value} dakika.` : "Ekran zaman aşımı kapatıldı.");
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
        if (!item || item.getModel() === (user.theme || registry.DEFAULT)) {
          return;
        }
        const base = (ankamon.ui.desktop.Cover.windowOf(box) || box).getUserData("escBase");
        base && base.delete(box); // seçim kutusunun kendisi «kaydedilmemiş form» sayılmasın
        if (ankamon.ui.desktop.Mode.isDesktop() && !await ankamon.ui.desktop.Mode.confirmLeave("Tema değiştirilsin mi? Sayfa yeniden yüklenecek.", "Değiştir")) {
          box.setModelSelection([user.theme || registry.DEFAULT]);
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
        ankamon.ui.desktop.Mode.reload();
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
