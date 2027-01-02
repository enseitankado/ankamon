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
 * "Dosyaları dağıt/topla" (sağ menü → Dosyalar): iki sekmeli pencere — "Dağıt" (bu bilgisayardan
 * cihazlara) ve "Topla" (cihazlardan bu bilgisayara). Her sekme kendi cihaz/kullanıcı/konum seçimini ve
 * işini taşır (bkz. ui.files.BulkPanel); iki sekmede aynı anda birer iş yürüyebilir.
 */
qx.Class.define("ankamon.ui.files.BulkWindow", {
  extend: qx.ui.window.Window,

  statics: {
    /**
     * @param devices {Array} sağ menünün uygulandığı cihazlar (çoklu seçim) — iki sekmede de işaretli gelir
     * @param user {Map} oturum sahibi
     */
    async open(devices, user) {
      const P = ankamon.ui.devices.Platforms;
      const name = b => b.label || b.hostname || b.ip || "#" + b.id;
      // Linux ve Windows cihazlar aynı listede (işlev ikisinde de var); uygulaması olmayan sistemler (ör. macOS) gösterilmez.
      const rows = list => P.only("Dosyaları dağıt/topla", list.filter(b => b.online))
        .map(b => ({ id: b.id, name: name(b), family: P.familyOf(b) }));
      await P.load().catch(() => {});
      let all = rows(devices);
      try {
        // all=1: türü ne olursa olsun bütün cihaz kayıtları (yoksa yalnız tahtalar gelir, seçilmemiş Windows bilgisayarlar eksik kalırdı);
        // yönetim onayı olmayanlar elenir, dosya aktarılamaz.
        const res = await ankamon.io.Api.get("/devices?all=1");
        const online = rows(res.devices.filter(b => !b.asset_only && b.ssh_auth !== "none"));
        all = online.concat(all.filter(b => !online.some(o => o.id === b.id)));
      } catch (e) {
        // Cihaz listesi okunamadı (ör. "devices" yetkisi yok): yalnız seçili cihazlar sunulur.
      }
      all.sort((a, b) => a.name.localeCompare(b.name, "tr", { numeric: true }));
      const win = new ankamon.ui.files.BulkWindow(all, devices.filter(b => b.online).map(b => b.id), user);
      qx.core.Init.getApplication().getRoot().add(win);
      win.open();
    }
  },

  construct(devices, selected, user) {
    super("Dosyaları dağıt/topla");
    const root = qx.core.Init.getApplication().getRoot();
    const bounds = root.getBounds() || { width: 1280, height: 760 };
    this.set({
      layout: new qx.ui.layout.Grow(),
      contentPadding: 10,
      width: Math.min(1180, bounds.width - 30),
      height: Math.min(920, bounds.height - 30)
    });
    const tabs = new qx.ui.tabview.TabView().set({ contentPadding: [10, 0, 0, 0] });
    const ICON = ankamon.ui.Shell.ICON;
    this.__panels = [["distribute", ICON.distribute + " Dağıt"], ["collect", ICON.collect + " Topla"]].map(([mode, label]) => {
      const page = new qx.ui.tabview.Page(label).set({ layout: new qx.ui.layout.Grow() });
      const panel = new ankamon.ui.files.BulkPanel(mode, devices, selected, user);
      panel.addListener("closeRequest", () => this.close());
      page.add(panel);
      tabs.add(page);
      return panel;
    });
    this.add(tabs);

    this.addListenerOnce("appear", () => this.center());
    this.addListener("beforeClose", this.__beforeClose, this);
    this.addListener("close", () => {
      this.__panels.forEach(p => p.shutdown());
      qx.event.Timer.once(() => this.destroy(), null, 0);
    });
  },

  members: {
    __panels: null,
    __forceClose: false,

    async __beforeClose(e) {
      const running = this.__panels.filter(p => p.isRunning());
      if (this.__forceClose || !running.length) {
        return;
      }
      e.preventDefault();
      const ok = await ankamon.ui.Dialog.confirm("İşlem sürüyor. İptal edilip pencere kapatılsın mı?", "İptal et ve kapat");
      if (ok) {
        await Promise.all(running.map(p => p.cancelJob()));
        this.__forceClose = true;
        this.close();
      }
    }
  }
});
