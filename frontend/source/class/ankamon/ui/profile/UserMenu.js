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
 * Üst başlıktaki kullanıcı adı: tıklanınca menü (kullanıcı isteği 2026-11-27) — Profil… (ui.profile.ProfileWindow),
 * Oturumu kilitle (ui.profile.IdleLock), Çıkış. Başlıktaki ayrı «Çıkış» düğmesi de yerinde kalır.
 */
qx.Class.define("ankamon.ui.profile.UserMenu", {
  extend: qx.ui.form.MenuButton,

  /** @param user {Map} /auth/me (Shell'in kullanıcı nesnesi; profil değişiklikleri buna da yazılır) */
  construct(user) {
    super();
    this.__user = user;
    // Kompakt (kullanıcı isteği 2026-12-12): küçük yazı, dar yatay dolgu — üst çubuktaki öteki düğmelerle aynı.
    this.set({ rich: true, font: "small", paddingLeft: 9, paddingRight: 9, toolTipText: "Profil, Ankamon'u kapat/güncelle, oturumu kilitle, çıkış" });
    this.__render();

    const menu = new qx.ui.menu.Menu();
    // Menü satırları sıkı: küçük yazı, az dikey dolgu (kullanıcı isteği 2026-12-12).
    const item = label => new qx.ui.menu.Button(label).set({ font: "small", paddingTop: 2, paddingBottom: 2 });
    const profile = item("Profil…");
    profile.addListener("execute", () => ankamon.ui.profile.ProfileWindow.open(this.__user, () => this.__render()));
    menu.add(profile);
    const lock = item("Oturumu kilitle");
    lock.addListener("execute", () => ankamon.ui.profile.IdleLock.lock("manual"));
    menu.add(lock);
    // Ankamon'u güncelle (kullanıcı isteği 2026-12-12): Sistem ▸ Genel'e gider (sürümler; güncelleme için ayrı sekme yok);
    // yetkisi olmayana gösterilmez.
    const can = f => this.__user.is_admin || (this.__user.features || []).includes(f);
    const go = tab => () => qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, { page: "system", tab });
    if (can("actions")) {
      const pending = item("Bekleyen görevlerim");
      pending.addListener("execute", () => ankamon.ui.system.PendingJobsWindow.open());
      menu.add(pending);
    }
    const actions = [];
    // Ankamon sunucusunu kapat (kullanıcı isteği 2026-12-17): Sistem ▸ Kapat sekmesi kaldırıldı, işlev doğrudan buraya
    // taşındı — bir sayfaya gitmez, önizleme/onay akışını (ui.system.Shutdown) içeren bir pencere açar.
    if (can("system.shutdown")) {
      actions.push(["Ankamon sunucusunu kapat", () => ankamon.ui.system.ShutdownWindow.open(this.__user)]);
    }
    if (can("system.update")) {
      actions.push(["Ankamon'u güncelle", go(can("system.overview") ? "Genel" : "Güncelle")]);
    }
    if (actions.length) {
      menu.addSeparator();
      actions.forEach(([text, handler]) => {
        const b = item(text);
        b.addListener("execute", handler);
        menu.add(b);
      });
    }
    // Komut istemi (ana makine kabuğu): yalnız sistem sahibi ankamon'a; sekme değil, pencere açar (kullanıcı isteği 2026-12-17).
    if (this.__user.username === "ankamon") {
      const hs = item("Komut istemi");
      hs.addListener("execute", () => ankamon.ui.DeviceOps.hostShell());
      menu.addSeparator();
      menu.add(hs);
    }
    // Eklentilerin maddeleri (ankamon.ext.Extensions.addUserMenuItem).
    const extras = ankamon.ext.Extensions.userMenuItems(this.__user);
    if (extras.length) {
      menu.addSeparator();
      extras.forEach(spec => {
        const b = item(spec.label);
        b.addListener("execute", () => spec.run(this.__user));
        menu.add(b);
      });
    }
    // Görünüm modu (ui.desktop.Mode): masaüstünde herkese dönüş; Standart'ta yalnız masaüstünü kullanmış olana geçiş.
    const M = ankamon.ui.desktop.Mode;
    if (M.isDesktop() || (this.__user.ui_prefs || {})[M.USED_KEY]) {
      menu.addSeparator();
      const mode = item(M.isDesktop() ? "Standart görünüme geç…" : "Masaüstü görünümüne geç");
      mode.addListener("execute", () => M.isDesktop()
        ? M.change(this.__user, "standard", null, "Geri dönmek için: adınıza tıklayın ▸ Masaüstü görünümüne geç.") : M.change(this.__user, "desktop"));
      menu.add(mode);
    }
    menu.addSeparator();
    const logout = item("Çıkış");
    logout.addListener("execute", async () => {
      if (M.isDesktop() && !await M.confirmLeave("Ankamon'dan çıkılsın mı?", "Çık")) {
        return;
      }
      qx.event.message.Bus.dispatchByName(ankamon.ui.desktop.Session.FLUSH);
      await ankamon.io.Api.post("/auth/logout").catch(() => null);
      qx.event.message.Bus.dispatchByName(ankamon.io.Api.UNAUTHORIZED);
    });
    menu.add(logout);
    this.setMenu(menu);
  },

  members: {
    __user: null,

    /** Düğme yazısı: ad soyad (yoksa kullanıcı adı) + aşağı ok. */
    __render() {
      const name = this.__user.full_name || this.__user.username;
      this.setLabel(`${qx.bom.String.escape(name)} <span style="opacity:.7">▾</span>`);
    }
  }
});
