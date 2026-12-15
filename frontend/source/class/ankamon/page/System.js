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
 * Sistem: Ankamon konteynerinin kendisini izleme ve bakım — genel durum, zamanlanmış görevler,
 * eklentiler. Her sekme ayrı bir ui.system.* sınıfıdır; backend: ServicesApi, SystemInfoApi (/api/system/*).
 * Sekme başına yetki (kullanıcı isteği 2026-12-10; önceden yalnız yönetici): Genel "system.overview", Zamanlanmış görevler
 * "system.schedules", Eklentiler "system.extensions", Kapat "system.shutdown" (Yönetir: aynı ad + ".manage"); yalnız
 * yetkili sekmeler kurulur (bkz. ui.Shell PAGES system).
 * Servisler, Veritabanı ve Yapılandırma 2026-12-03'ten beri Sistem ▸ Altyapı'nın sekmeleri (bkz. page.Infrastructure).
 */
qx.Class.define("ankamon.page.System", {
  extend: ankamon.page.Base,

  construct(user) {
    super(user, "Sistem");
    // "Yenile" düğmesi yok (kullanıcı isteği): sayfa her açıldığında (ya da ağaçta yeniden tıklanınca)
    // görünen sekme yüklenir — bkz. page.Base.activate, ui.Shell.__addRetap; sekme geçişinde de (ui.system.Tab).
    this.__tabs = new qx.ui.tabview.TabView();
    if (this._can("system.overview")) {
      this.__tabs.add(new ankamon.ui.system.Overview(this));
    }
    // Güncelle (kullanıcı isteği 2026-12-12): Ankamon ve eklentilerin yeni sürümü, elle güncelleme (Genel'in hemen yanında).
    if (this._can("system.update")) {
      this.__tabs.add(new ankamon.ui.system.Update(this));
    }
    if (this._can("system.schedules")) {
      this.__tabs.add(new ankamon.ui.system.Schedules(this));
    }
    // Eklentiler (ext/<ad>; Ayarlar'dan taşındı — kullanıcı isteği 2026-11-23): yüklü eklentiler, etkinleştirme ve ayar
    // şemalarının formu (ui.ExtensionsSettings görününce kendini yükler, kendi "Kaydet"i vardır).
    if (this._can("system.extensions")) {
      const ext = new qx.ui.tabview.Page("Eklentiler").set({ layout: new qx.ui.layout.VBox(), padding: 8 });
      ext.add(new ankamon.ui.ExtensionsSettings(user), { flex: 1 });
      ext.load = () => null; // _refresh seçili sekmenin load'unu çağırır
      this.__tabs.add(ext);
    }
    // Kapat (kullanıcı isteği 2026-12-09): Ankamon'u bakım için kontrollü kapatma — en sonda.
    if (this._can("system.shutdown")) {
      this.__tabs.add(new ankamon.ui.system.Shutdown(this));
    }
    // Sunucu kabuğu (kullanıcı isteği 2026-12-15): ana makineye SSH — yalnız sistem sahibi ankamon (sunucu da aynısını zorlar).
    if (user.username === "ankamon") {
      this.__tabs.add(new ankamon.ui.system.HostShell(this));
    }
    this._rememberTab(this.__tabs, "system"); // son seçili sekme (bkz. Base._rememberTab)
    this.add(this.__tabs, { flex: 1 });
  },

  members: {
    __tabs: null,

    /** Shell OPEN_PAGE: {tab: <sekme etiketi>} → o sekmeyi seçer (altyapı sekmeleri Shell.__openPage'de Altyapı'ya yönlenir). */
    openWith(opts) {
      const tab = this.__tabs.getChildren().find(t => t.getLabel() === opts.tab);
      if (tab) {
        this.__tabs.setSelection([tab]); // sekme görününce kendini yükler (ui.system.Tab "appear")
      }
    },

    /** Sayfa her açıldığında: yalnız görünen sekme yeniden yüklenir (diğerleri açılınca). */
    async _refresh() {
      const tab = this.__tabs.getSelection()[0];
      if (tab) {
        await tab.load();
      }
    }
  }
});
