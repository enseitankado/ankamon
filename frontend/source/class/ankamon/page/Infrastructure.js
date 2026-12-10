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
 * Sistem ▸ Altyapı (kullanıcı isteği 2026-12-03): Ankamon konteynerinin altyapısı tek menü
 * seçeneğinde sekmeli — Servisler, Veritabanı, Yapılandırma, Yazılımlar. Eskiden Servisler/Veritabanı/Yapılandırma
 * Sistem sayfasının sekmeleri (ağaçta alt seçenek), Yazılımlar ayrı sayfaydı; sekmeler ağaçta alt seçenek DEĞİL,
 * yalnız sayfanın sekme çubuğunda. Her sekme bir ui.system.Tab'dır (görününce kendini yükler); "Yenile" yok —
 * sayfa açılınca/ağaçta yeniden tıklanınca görünen sekme yüklenir (bkz. page.System).
 * Sekme başına yetki (kullanıcı isteği 2026-12-10; önceden yalnız yönetici): infra.services (Yönetir: infra.services.manage
 * — başlat/durdur), infra.database, infra.config, infra.software (salt görüntüleme); yalnız yetkili sekmeler kurulur.
 */
qx.Class.define("ankamon.page.Infrastructure", {
  extend: ankamon.page.Base,

  construct(user) {
    super(user, "Altyapı");
    this.__tabs = new qx.ui.tabview.TabView();
    // Sınıflar TAM adlarıyla yazılır: qx derleyicisi bağımlılığı yalnız tam addan görür. Takma adla (const S =
    // ankamon.ui.system; S.Services) yazılınca dört sekme sınıfı da derlenmiş pakete girmedi, Altyapı sekmesiz açıldı ve
    // temanın sekme çubuğu boş seçimde hata verdi (2026-12-10).
    [[ankamon.ui.system.Services, "infra.services"], [ankamon.ui.system.Database, "infra.database"],
      [ankamon.ui.system.Config, "infra.config"], [ankamon.ui.system.Software, "infra.software"]]
      .filter(([Tab, feature]) => Tab && this._can(feature))
      .forEach(([Tab]) => this.__tabs.add(new Tab(this)));
    this._rememberTab(this.__tabs, "infra"); // son seçili sekme (bkz. Base._rememberTab)
    this.add(this.__tabs, { flex: 1 });
  },

  members: {
    __tabs: null,

    /**
     * Shell OPEN_PAGE: {tab: "database"|"services"|"config"|"software"} ya da sekme etiketi → o sekme (Genel bakış
     * "Veritabanı" kartı; eski {page: "system", tab: …} / {page: "software"} bağlantıları Shell.__openPage'de buraya yönlenir).
     */
    openWith(opts) {
      const S = ankamon.ui.system;
      const Tab = { database: S.Database, services: S.Services, config: S.Config, software: S.Software }[opts.tab];
      const tab = Tab ? this.__tabs.getChildren().find(t => t instanceof Tab)
        : this.__tabs.getChildren().find(t => t.getLabel() === opts.tab);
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
