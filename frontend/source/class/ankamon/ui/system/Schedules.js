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
 * Sistem → Zamanlanmış görevler — iki bölüm (iç sekmeler): Görevler / Sonuçlar (kullanıcı isteği 2026-11-13; bkz.
 * ui.system.UserSchedules, ScheduleEditor — /api/schedules). Eski «Sistem işleri» bölümü (veritabanı bakımı, rutin yedek)
 * 2026-12-11'de Görevler'in varsayılan sistem görevlerine dönüştü (backend Core\SystemTasks, SystemTaskEditor).
 */
qx.Class.define("ankamon.ui.system.Schedules", {
  extend: ankamon.ui.system.Tab,

  construct(page) {
    super(page, "Zamanlanmış görevler");
    // Bölümler iç sekmelerde (kullanıcı isteği 2026-11-23); seçim tarayıcı sekmesinde hatırlanır.
    this.__user = new ankamon.ui.system.UserSchedules(page);
    this.__views = new qx.ui.tabview.TabView().set({ contentPadding: [6, 0, 0, 0] });
    [["tasks", "Görevler", this.__user.tasks], ["results", "Sonuçlar", this.__user.results]].forEach(([key, label, widget]) => {
      const tab = new qx.ui.tabview.Page(label).set({ layout: new qx.ui.layout.Grow() });
      tab.setUserData("key", key);
      tab.add(widget);
      this.__views.add(tab);
    });
    let saved = "tasks";
    try {
      saved = sessionStorage.getItem(ankamon.ui.system.Schedules.VIEW_KEY) || "tasks";
    } catch (e) {
      // sessionStorage yok: Görevler
    }
    const pages = this.__views.getChildren();
    this.__views.setSelection([pages.find(t => t.getUserData("key") === saved) || pages[0]]);
    this.__views.addListener("changeSelection", e => {
      const key = e.getData()[0].getUserData("key");
      try {
        sessionStorage.setItem(ankamon.ui.system.Schedules.VIEW_KEY, key);
      } catch (err) {
        // yok sayılır
      }
      this.load();
    });
    this.add(this.__views, { flex: 1 });
  },

  members: {
    __user: null,
    __views: null,

    async _load() {
      return this.__user.load();
    }
  },

  statics: {
    /** sessionStorage: son seçili bölüm (Görevler / Sonuçlar). */
    VIEW_KEY: "ankamon.system.schedules.view"
  }
});
