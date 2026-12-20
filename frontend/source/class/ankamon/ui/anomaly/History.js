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
 * Sağlık ▸ Geçmiş'in alt bölmesi (bkz. ui.anomaly.Records): sürekli izlemenin seçili dönemle örtüşen tüm kayıtları
 * (sürenler dahil); Kaynak sütunu bulgunun nereden çıkarıldığını yazar (Log / Ölçüm / SSH verisi — bkz. backend
 * AnomaliesApi KINDS source). Excel tarzı sütun süzgeçli (bkz. page.Base _addColumnFilters). Üstteki özette satır
 * seçilince o cihazın o bulgusuna süzülür (filterDeviceKind). Satıra çift tıklama: kaydın bütün alanları (kırpılmadan)
 * kipli pencerede — ui.anomaly.RowDetail (kullanıcı isteği 2026-11-12).
 */
qx.Class.define("ankamon.ui.anomaly.History", {
  extend: qx.ui.container.Composite,

  /** @param page {ankamon.page.Anomalies} */
  construct(page) {
    super(new qx.ui.layout.VBox(4));

    this.__columns = [
      { id: "device", label: "Cihaz", width: 200 },
      { id: "kind", label: "Bulgu", width: 160 },
      // Denetle ▸ ③ Sonuç sütunuyla aynı renkler (kullanıcı isteği 2026-11-23): sürüyor kırmızı, bitti yeşil.
      { id: "state", label: "Durum", width: 90, choices: true },
      { id: "source", label: "Kaynak", width: 90 },
      { id: "started", label: "Başlangıç", width: 150 },
      { id: "ended", label: "Bitiş", width: 150 },
      { id: "duration", label: "Süre", width: 130 },
      { id: "detail", label: "Ayrıntı" }
    ];
    this.__table = page._createTable(this.__columns, { storageKey: "anomalies.history.columns" });
    this.__table.getTableColumnModel().setDataCellRenderer(3, new qx.ui.table.cellrenderer.Html());
    this.__filterFields = page._addColumnFilters(this.__table, this.__columns, this.__apply.bind(this),
      { rows: () => (this.__rows || []).map(r => r.cells) });
    this.__table.addListener("cellDbltap", e => {
      const id = this.__table.getTableModel().getValue(0, e.getRow());
      const row = (this.__rows || []).find(r => r.cells[0] === id);
      if (row) {
        this.__showRow(row);
      }
    });
    this.__table.setToolTipText("Satıra çift tıklayın: kaydın tamamı");
    this.add(this.__table, { flex: 1 });
    this.__count = new qx.ui.basic.Label("").set({ textColor: "app-muted" });
    this.add(this.__count);
  },

  members: {
    __columns: null,
    __table: null,
    __filterFields: null,
    __rows: null,
    __count: null,
    __picked: false,
    __shown: null,

    /** @param anomalies {Array} dönemin kayıtları (page.Anomalies._refresh) */
    setData(anomalies) {
      const F = ankamon.util.Format;
      const now = Date.now() / 1000;
      this.__rows = anomalies.map(a => {
        const seconds = (a.ended_at || now) - a.started_at;
        return {
          seconds,
          anomaly: a,
          cells: [
            a.id, a.device, a.kindLabel, a.ended_at ? "Bitti" : "Sürüyor", a.source || "", F.dateTime(a.started_at * 1000),
            a.ended_at ? F.dateTime(a.ended_at * 1000) : "—",
            F.span(seconds) + (a.ended_at ? "" : " (sürüyor)"),
            a.text
          ]
        };
      });
      this.__apply();
    },

    /** Kaydın bütün alanları kipli pencerede (Ayrıntı grid'de kırpılıyordu). */
    __showRow(row) {
      const a = row.anomaly;
      const c = row.cells;
      ankamon.ui.anomaly.RowDetail.open(`${a.kindLabel} — ${a.device}`, [
        ["Cihaz", c[1]],
        ["Bulgu", c[2]],
        ["Durum", c[3]],
        ["Kaynak", c[4]],
        ["Başlangıç", c[5]],
        ["Bitiş", c[6]],
        ["Süre", c[7]],
        ["Ayrıntı", c[8]],
        ["Bu bulgu nedir?", a.kindDesc]
      ]);
    },

    /** Bütün sütun süzgeçlerini temizler (sekmeye her giriş — bkz. ui.anomaly.Records). */
    clearFilters() {
      this.__picked = false;
      this.__columns.forEach(c => this.__filterFields[c.id].setValue(""));
      this.__apply();
    },

    /** Cihaz ve Bulgu süzgeçlerini doldurur (özette satır seçimi; null: o süzgeç boş). */
    filterDeviceKind(device, kind) {
      this.__picked = !!device;
      this.__filterFields.device.setValue(device || "");
      this.__filterFields.kind.setValue(kind || "");
      this.__apply();
    },

    /** Özette satır seçiliyken alttaki grid'de görünen kayıtlar (rapor için); seçim yoksa null. */
    getShown() {
      return this.__picked ? this.__shown : null;
    },

    /** Etkin süzgeçler okunur metin olarak (bkz. ui.anomaly.Summary filterText). */
    filterText() {
      return this.__columns.map(c => [c.label, (this.__filterFields[c.id].getValue() || "").trim()])
        .filter(pair => pair[1]).map(([label, text]) => `${label}: ${text}`).join(" · ");
    },

    __apply() {
      if (!this.__rows) {
        return;
      }
      const filters = this.__columns
        .map((column, index) => ({ index: index + 1, text: (this.__filterFields[column.id].getValue() || "").toLowerCase().trim() }))
        .filter(f => f.text);
      // Özette satır seçili değilse ayrıntı boştur (kullanıcı isteği 2026-12-20).
      const shown = !this.__picked ? [] : this.__rows.filter(({ cells }) =>
        filters.every(f => ankamon.page.Base.filterMatch(cells[f.index], f.text)));
      this.__shown = shown.map(r => r.anomaly);
      // Süzgeç düz metinle; grid'e Durum renkli (Denetle ▸ ③ Sonuç'taki StatusRenderer.html işaretiyle aynı).
      const S = ankamon.ui.table.StatusRenderer;
      const color = { "Sürüyor": S.colorOf("Çevrim dışı"), "Bitti": S.colorOf("Çevrim içi") };
      this.__table.getTableModel().setData(shown.map(r => {
        const cells = r.cells.slice();
        // Değer sabit metin ("Sürüyor"/"Bitti"): kaçışa gerek yok; kaçış ü→&uuml; yapıp otomatik genişliği şişiriyordu.
        cells[3] = S.html(cells[3], color[cells[3]] || null);
        return cells;
      }));
      const total = shown.reduce((sum, r) => sum + r.seconds, 0);
      this.__count.setValue(!this.__picked ? "Ayrıntı için yukarıdaki listeden bir satır seçin." : `${shown.length} / ${this.__rows.length} kayıt · toplam süre ${ankamon.util.Format.span(total)}`);
    }
  }
});
