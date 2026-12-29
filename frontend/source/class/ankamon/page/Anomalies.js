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
 * Sağlık (sol menüde; eski "Bakım ▸ Bakım" sorun tespiti raporu ile "Anomaliler" tek bölümde): cihazların donanım,
 * yazılım ve ağ sorunlarını önden görmek, aksiyon gereken durumları bulmak. Sayfa kimliği "anomalies" kalır (yetki,
 * nav_order, hatırlanan sekme kayıtları).
 *
 * Bulgular iki yoldan gelir; kullanıcı her bulguda hangisinden geldiğini görür (bkz. ui.health.Status):
 *   - Sürekli izleme (yetki "anomalies"): cihaza bağlanmadan, loglardan/ölçümlerden birkaç dakikada bir (worker/ankamon/anomaly).
 *   - SSH denetimi (yetki "diagnose"): Ankamon cihaza SSH ile girip ölçer; haftalık otomatik ya da Denetle sekmesinden elle
 *     (worker/ankamon/executor/diagnose.py).
 *
 * Sekme başına yetki (kullanıcı isteği 2026-12-10): her sekme kendi yetkisiyle kurulur (Durum anomalies.status, Denetle
 * anomalies.reports — tarama başlatmak anomalies.reports.manage, Geçmiş anomalies.history, Bildirimler anomalies.notify —
 * düzenleme anomalies.notify.manage, Yardım ▸ Denetim türleri anomalies.kinds — ayarlar anomalies.kinds.manage) ve ancak
 * gösterdiği bulgu yolunun yetkisiyle birlikte (anomalies / diagnose). Yalnız Görür yetkisi olan kullanıcıda değiştirme
 * düğmeleri kapalıdır; sunucu da 403 döner.
 *
 * Sekmeler (bu sırayla; her biri yalnız kendi yetkisiyle):
 *  - "Durum" (ui.health.Status): her cihazın şu anki sağlığı, iki yolun bulguları tek tabloda (GET /api/device-health).
 *  - "Denetle" (ui.anomaly.Scan; kimlik "reports"): eski "Denetle" ve "Tara" sekmeleri tek sekmede (kullanıcı isteği
 *    2026-11-12) — cihazları ve denetimleri seçip o an tarama (anlık yoklama + tam SSH denetimi), altta sonuçlar: SSH
 *    denetim raporları (gömülü page.Diagnose — rapor seçici) ve anlık yoklama tablosu.
 *    Durum'un hemen sağında.
 *  - Eklentilerin sekmeleri (ankamon.ext.Extensions.addPageTab "anomalies" — ör. bir eklentinin tarama sekmesi), before
 *    verilmişse o sekmeden önce, yoksa Yardım'dan önce.
 *  - "Geçmiş" (ui.anomaly.Records): sürekli izleme kayıtları, seçili dönem — üstte cihaz × bulgu özeti, altta kayıtlar
 *    (eski "Geçmiş" ve "Özet" sekmeleri birleşti — kullanıcı isteği 2026-11-10). "Rapor dönemi" seçicisi sekmenin içinde.
 *  - "Bildirimler" (ui.anomaly.Notifications).
 *  - "Yardım": iç sekmeler "Kılavuz" (page.MaintenanceHelp) ve "Denetim türleri" (ui.health.Catalog — eski ayrı
 *    "Denetimler" sekmesi; satıra çift tık: ayrıntı ve yöneticiye ayarlar penceresi, bkz. ui.health.CheckTypeWindow).
 * Kayıtlar cihaz silinse ya da logları silinse de kalır (bkz. 033_anomalies.sql).
 */
qx.Class.define("ankamon.page.Anomalies", {
  extend: ankamon.page.Base,

  construct(user) {
    super(user, null);
    const watch = this._can("anomalies");
    const ssh = this._can("diagnose");
    // Bulgu yolu (hangi bulgular) + sekme yetkisi (hangi sekmeler) — bkz. sınıf notu.
    const health = watch || ssh;

    // "Yenile" düğmesi yok (kullanıcı isteği 2026-11-13): sayfa her açıldığında ve ağaçta yeniden tıklanınca yenilenir.

    this.__tabs = new qx.ui.tabview.TabView();
    // Yalnız bir eklenti sekmesinin yetkisi olan kullanıcıda Durum/Denetle kurulmaz.
    if (health && this._can("anomalies.status")) {
      this.__status = new ankamon.ui.health.Status(this);
      this.__tabs.add(this.__status);
    }
    // Denetle = eski Denetle (SSH denetim raporları) + eski Tara tek sekmede; raporlar sekmenin ③ bölümüne gömülür.
    const reports = health && this._can("anomalies.reports");
    if (reports && ssh) {
      this.__reportsPage = new ankamon.page.Diagnose(user);
    }
    if (reports) {
      this.__scan = new ankamon.ui.anomaly.Scan(this, this.__reportsPage);
      this.__tabs.add(this.__scan);
    }
    if (this.__reportsPage && this.__reportsPage.bindTabButton) {
      this.__reportsPage.bindTabButton(this.__scan.getButton());
    }
    if (watch && this._can("anomalies.history")) {
      this.__history = new ankamon.ui.anomaly.Records(this, this.__periodRow());
      this.__tabs.add(this.__history);
    }
    if (watch && this._can("anomalies.notify")) {
      this.__notifications = new ankamon.ui.anomaly.Notifications(this);
      this.__tabs.add(this.__notifications);
    }
    // Yardım: kılavuz + Denetim türleri (iç sekmeler). Sekme seçilince kılavuz sayfası activate() edilir (userData page).
    this.__help = new qx.ui.tabview.Page("Yardım").set({ layout: new qx.ui.layout.Grow(), padding: 8 });
    this.__help.setUserData("key", "help");
    this.__helpTabs = new qx.ui.tabview.TabView();
    const guidePage = new ankamon.page.MaintenanceHelp(user);
    const guide = new qx.ui.tabview.Page("Kılavuz").set({ layout: new qx.ui.layout.Grow(), padding: 4 });
    guide.add(guidePage);
    this.__helpTabs.add(guide);
    if (health && this._can("anomalies.kinds")) {
      this.__catalog = new ankamon.ui.health.Catalog(this);
      this.__helpTabs.add(this.__catalog);
    }
    this.__help.setUserData("page", guidePage);
    this.__help.add(this.__helpTabs);
    this.__tabs.add(this.__help);
    this.__addExtensionTabs();
    this._rememberTab(this.__tabs, "anomalies");
    // Gömülü sayfalar (Denetle, Yardım) kendi verilerini sekmeye geçilince tazeler.
    this.__tabs.addListener("changeSelection", e => {
      const hosted = e.getData()[0] && e.getData()[0].getUserData("page");
      if (hosted) {
        hosted.activate();
      }
    });
    this.add(this.__tabs, { flex: 1 });

    this.__timer = this._autoRefresh(ankamon.page.Anomalies.REFRESH_MS);
  },

  statics: {
    REFRESH_MS: 30000,
    /** [gün (0 = tümü), etiket] */
    PERIODS: [[1, "Son 24 saat"], [7, "Son 7 gün"], [30, "Son 30 gün"], [90, "Son 90 gün"], [365, "Son 1 yıl"], [0, "Tümü"]],
    /** Eski sekme kimlikleri (sol menü, hatırlanan sekme, bağlantılar) → yenisi. */
    OLD_TABS: { "Anlık": "status", "diagnose": "reports", "catalog": "help", "summary": "Geçmiş", "Tarama": "reports" },

    /**
     * Kayıt, cihazın başındaki kişinin davranışından mı doğdu? Türün user_behavior alanına bakar (backend AnomaliesApi KINDS,
     * eklentilerde anomaly_kinds.json — yeni türlerde de işaretlenir). Toplu elektrik kesintisinin parçası olan güç kaybı
     * sayılmaz: fişi kimse çekmemiştir.
     * @return {Function} kayıt → {Boolean}
     */
    behaviorTest(data) {
      const outages = data.anomalies.filter(a => a.kind === "power_outage_area")
        .map(a => ({ at: a.started_at, ids: new Set(((a.detail || {}).devices || []).map(d => d.id)) }));
      return a => !!(data.kinds[a.kind] || {}).user_behavior &&
        !(/^power_loss/.test(a.kind) && outages.some(o => o.ids.has(a.device_id) && Math.abs(o.at - a.started_at) <= 900));
    },

    /** Kaydın ayrıntı metni (türe göre). */
    describe(a) {
      const d = a.detail || {};
      if (a.kind === "no_login") {
        const after = d.reason === "logout"
          ? `Son oturum${d.user ? " (" + d.user + ")" : ""} kapandıktan sonra açık kaldı`
          : "Açılıştan beri oturum açılmadı";
        return after;
      }
      if (a.kind === "ntp_unsynced") {
        const parts = [];
        if (d.unsynced) {
          parts.push("Saat NTP ile eşitlenmemiş");
        }
        if (d.offset_max_s !== null && d.offset_max_s !== undefined && Math.abs(d.offset_max_s) > 1) {
          parts.push(`sunucuya göre en çok ${Math.round(Math.abs(d.offset_max_s))} sn sapma`);
        }
        return parts.join("; ") || "Saat eşitlenmemiş";
      }
      // Eklenti kuralları ayrıntı metnini kendileri verir (detail.text — bkz. worker anomaly eklenti kancası).
      return d.text || "";
    }
  },

  destruct() {
    if (this.__timer) {
      this.__timer.stop();
      this.__timer.dispose();
    }
  },

  members: {
    __timer: null,
    __tabs: null,
    __status: null,
    __history: null,
    __reportsPage: null,
    __scan: null,
    __catalog: null,
    __helpTabs: null,
    __days: 30,
    __periodBoxes: null,
    __notifications: null,
    __help: null,

    /** "Rapor dönemi" satırı (Geçmiş ve Özet'in tepesinde); bütün seçiciler aynı değeri gösterir. */
    __periodRow() {
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      row.add(new qx.ui.basic.Label("Rapor dönemi:"));
      const box = new qx.ui.form.SelectBox().set({ width: 140, toolTipText: "Rapor bu dönemi gösterir; Durum her zaman şu anı." });
      ankamon.page.Anomalies.PERIODS.forEach(([days, label]) => {
        const item = new qx.ui.form.ListItem(label, null, days);
        box.add(item);
        if (days === this.__days) {
          box.setSelection([item]);
        }
      });
      box.addListener("changeSelection", e => {
        const item = e.getData()[0];
        if (!item || item.getModel() === this.__days) {
          return;
        }
        this.__days = item.getModel();
        // Öteki sekmenin seçicisi de aynı döneme geçsin.
        (this.__periodBoxes || []).forEach(other => {
          const same = other.getChildren().find(it => it.getModel() === this.__days);
          if (other !== box && same) {
            other.setSelection([same]);
          }
        });
        this.refresh();
      });
      (this.__periodBoxes = this.__periodBoxes || []).push(box);
      row.add(box);
      return row;
    },

    /**
     * Eklentilerin sekmeleri (ankamon.ext.Extensions.addPageTab "anomalies"): yetkili kullanıcıda kurulur, before verilen
     * sekmeden (key ya da etiket) önce, yoksa Yardım'dan önce durur. Sekme kendi verisini kendi tazeler; eklentinin hatası
     * sayfayı bozmaz.
     */
    __addExtensionTabs() {
      ankamon.ext.Extensions.pageTabs("anomalies").forEach(spec => {
        if (spec.feature && !this._can(spec.feature)) {
          return;
        }
        let tab;
        try {
          tab = spec.create(this);
        } catch (e) {
          qx.log.Logger.error(this, `Eklenti sekmesi kurulamadı: ${spec.key}: ${e}`);
          return;
        }
        if (!(tab instanceof qx.ui.tabview.Page)) {
          return;
        }
        if (!tab.getUserData("key")) {
          tab.setUserData("key", spec.key);
        }
        const pages = this.__tabs.getChildren();
        const key = p => p.getUserData("key") || p.getLabel();
        let at = spec.before ? pages.findIndex(p => key(p) === spec.before || p.getLabel() === spec.before) : -1;
        if (at < 0) {
          at = pages.indexOf(this.__help);
        }
        if (at < 0) {
          this.__tabs.add(tab);
        } else {
          this.__tabs.addAt(tab, at);
        }
      });
    },

    async _refresh() {
      // Durum ve Denetim türleri /device-health'ten, Geçmiş ve Denetle'nin süren bulguları /anomalies'ten (sekme yetkisine göre).
      const wantRecords = this.__history || (this.__scan && this._can("anomalies"));
      if (!this.__status && !this.__catalog && !wantRecords) {
        return;
      }
      const tasks = [this.__status || this.__catalog ? ankamon.io.Api.get("/device-health") : null];
      if (wantRecords) {
        const days = this.__days;
        const to = Math.floor(Date.now() / 1000);
        const from = days ? to - days * 86400 : 0;
        tasks.push(ankamon.io.Api.get("/anomalies", { from, to }).then(data => ({ data, from })));
      }
      const [health, anomalies] = await Promise.all(tasks);
      if (this.isDisposed()) {
        return;
      }
      if (health && this.__status) {
        this.__status.setData(health);
      }
      if (health && this.__catalog) {
        this.__catalog.setData(health);
      }
      if (anomalies) {
        const { data, from } = anomalies;
        const byUser = ankamon.page.Anomalies.behaviorTest(data);
        const rows = data.anomalies.map(a => Object.assign(a, {
          userBehavior: byUser(a),
          kindLabel: (data.kinds[a.kind] || {}).label || a.kind,
          source: (data.kinds[a.kind] || {}).source || "",
          kindDesc: (data.kinds[a.kind] || {}).description || "",
          text: ankamon.page.Anomalies.describe(a)
        }));
        if (this.__history) {
          this.__history.setKinds(data.kinds);
          this.__history.setData(rows, from, (ankamon.page.Anomalies.PERIODS.find(p => p[0] === this.__days) || [])[1]);
        }
        // Denetle ▸ ③ Sonuçlar: süren sürekli izleme bulguları da birleşik grid'de (kaynağı loglar/ölçümler).
        if (this.__scan) {
          this.__scan.setActive(rows);
          this.__scan.setKinds(data.kinds, data.last_scan_job);
        }
      } else if (this.__scan) {
        this.__scan.setKinds({}, null);
      }
      // Açık gömülü sayfa (rapor/yardım) da tazelensin.
      const hosted = this.__tabs.getSelection()[0] && this.__tabs.getSelection()[0].getUserData("page");
      if (hosted) {
        hosted.refresh();
      }
    },

    /** Bkz. ui.Shell OPEN_PAGE: {tab} o sekmeyi seçer; eski kimlikler (Anlık, diagnose) yenisine çevrilir. */
    openWith(opts) {
      const key = opts && (ankamon.page.Anomalies.OLD_TABS[opts.tab] || opts.tab);
      if (key) {
        this.selectTab(key);
      }
      if (opts && opts.tab === "catalog" && this.__catalog) {
        this.__helpTabs.setSelection([this.__catalog]);
      }
      // Genel bakış ▸ Öneriler "Yeni bildirim kuralı…": Bildirimler sekmesinde hazır doldurulmuş kural penceresi.
      if (opts && opts.newRule && this.__notifications) {
        this.__notifications.openNewRule(opts.newRule);
      }
    },

    /** Denetle sekmesinde SSH denetim raporlarını gösterir (eski bağlantılar için). */
    showReports() {
      if (this.__reportsPage) {
        this.__tabs.setSelection([this.__scan]);
        this.__scan.showReport();
      }
    }
  }
});
