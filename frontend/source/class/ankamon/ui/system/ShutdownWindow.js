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
 * Profil menüsü ▸ "Ankamon sunucusunu kapat" (kullanıcı isteği 2026-12-17): Sistem ▸ Kapat sekmesi kaldırıldı, işlev
 * buraya taşındı. İçerik (önizleme, seçenekler, onay akışı) ui.system.Shutdown ile aynı — o sınıf ui.system.Tab'ı
 * (qx.ui.tabview.Page) genişletir ama TabView'a bağımlı değildir, burada sahte bir "sayfa" nesnesiyle ({_can}) düz bir
 * pencerede açılır. Yetki: Shutdown.js ile aynı (system.shutdown görür, system.shutdown.manage başlatır).
 */
qx.Class.define("ankamon.ui.system.ShutdownWindow", {
  type: "static",

  statics: {
    __open: false,

    /** @param user {Map} /auth/me (is_admin, features) */
    open(user) {
      if (this.__open) {
        return;
      }
      this.__open = true;
      const win = ankamon.ui.Dialog.window("Ankamon sunucusunu kapat", 640, { maximizable: true }).set({ height: 620 });
      win.addListenerOnce("close", () => { this.__open = false; });
      const fakePage = { _can: f => user.is_admin || (user.features || []).includes(f) };
      const content = new ankamon.ui.system.Shutdown(fakePage);
      win.add(content, { flex: 1 });
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [close]);
      win.open();
      content.load();
    }
  }
});
