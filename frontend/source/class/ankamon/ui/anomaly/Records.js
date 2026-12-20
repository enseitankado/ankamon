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
 * Sağlık ▸ Rapor (eski adı "Geçmiş" — kullanıcı isteği 2026-12-20; kullanıcı isteği 2026-11-10: eski "Geçmiş" ve "Özet" sekmeleri tek sekmede). Sürekli izlemenin
 * seçili dönemdeki kayıtları iki bölmede:
 *   - üstte cihaz × bulgu ÖZETİ (ui.anomaly.Summary — sayı, toplam/en uzun süre, son başlangıç, şu an sürüyor mu),
 *   - altta tek tek KAYITLAR (ui.anomaly.History — başlangıç, bitiş, süre, ayrıntı).
 * Özette bir satır seçilince alt tablo o cihazın o bulgusuna süzülür; seçim kalkınca bütün kayıtlar. Bölmelerin
 * düzeni Durum sekmesiyle aynı (kalın ayırıcı, eşit iç boşluk — bkz. ui.health.Status SPLITTER/PANE_GAP).
 * Sekme kimliği "Geçmiş" (eski sol menü yaprağı ve hatırlanan sekme); eski "summary" buraya yönlenir (page.Anomalies OLD_TABS).
 */
qx.Class.define("ankamon.ui.anomaly.Records", {
  extend: qx.ui.tabview.Page,

  /**
   * @param page {ankamon.page.Anomalies}
   * @param periodRow {qx.ui.core.Widget} "Rapor dönemi" seçicisi (sayfanın ortak seçicisi)
   */
  construct(page, periodRow) {
    super("Rapor");
    this.setUserData("key", "Geçmiş");
    this.setLayout(new qx.ui.layout.VBox(8));
    this.setPadding(8);
    // Grafikli rapor (kullanıcı isteği 2026-12-20): süzülen bulgular ekranda incelenir, yazdırılır, PDF indirilir.
    this.__report = new qx.ui.form.Button("Rapor oluştur…").set({ enabled: false,
      toolTipText: "Süzgece uyan bulguların grafikli raporu: ekranda inceleyin, yazdırın ya da PDF olarak indirin" });
    this.__report.addListener("execute", () => this.__openReport());
    periodRow.add(new qx.ui.core.Spacer(), { flex: 1 });
    periodRow.add(this.__report);
    this.add(periodRow);

    const Status = ankamon.ui.health.Status;
    const split = new qx.ui.splitpane.Pane("vertical");
    split.getChildControl("splitter").set({ height: Status.SPLITTER, minHeight: Status.SPLITTER, maxHeight: Status.SPLITTER });
    this.add(split, { flex: 1 });

    this.__summary = new ankamon.ui.anomaly.Summary(page, (device, kind) => this.__history.filterDeviceKind(device, kind));
    this.__summary.setPaddingBottom(Status.PANE_GAP);
    split.add(this.__summary, 1);
    this.__history = new ankamon.ui.anomaly.History(page);
    this.__history.setPaddingTop(Status.PANE_GAP);
    split.add(this.__history, 1);
    // Sekmeye her girişte bütün sütun süzgeçleri temiz (kullanıcı isteği 2026-11-30): önceki girişte yazılan ya da özetten
    // satır seçmenin bıraktığı Cihaz/Bulgu süzgeci kalmaz.
    this.addListener("appear", () => this.__clearFilters());
  },

  members: {
    __summary: null,
    __history: null,

    __report: null,
    __data: null,

    /** @param anomalies {Array} dönemin kayıtları @param from {Number} dönem başı (epoch sn) @param period {String?} dönem adı */
    setData(anomalies, from, period) {
      this.__data = { anomalies, from, to: Math.floor(Date.now() / 1000), period: period || "Dönem" };
      this.__report.setEnabled(true);
      this.__history.setData(anomalies);
      this.__summary.setData(anomalies, from);
    },

    /** Rapor özetteki süzgece uyan bütün kayıtları kapsar; özette satır seçiliyse yalnız o satırın kayıtları da seçilebilir. */
    __openReport() {
      const keys = this.__summary.shownKeys();
      const scopes = [{ label: "Süzülen bütün bulgular", filter: this.__summary.filterText(),
        rows: this.__data.anomalies.filter(a => keys.has(a.host + "\u0000" + a.kind)) }];
      const picked = this.__history.getShown();
      if (picked) {
        scopes.push({ label: "Seçili satırın kayıtları", filter: this.__history.filterText(), rows: picked });
      }
      ankamon.ui.anomaly.ReportWindow.open(Object.assign({ scopes }, this.__data));
    },

    /** İki tablonun bütün süzgeçlerini ve özetteki seçimi temizler. */
    __clearFilters() {
      this.__summary.clearFilters();
      this.__history.clearFilters();
    }
  }
});
