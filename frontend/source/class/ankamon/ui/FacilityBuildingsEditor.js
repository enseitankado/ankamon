/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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
 * Ayarlar ▸ Kuruluş ▸ Tesis Envanteri kodu: tesisteki bağımsız binalar (kullanıcı isteği 2026-11-27). Bina sayısı
 * kadar satır: bina numarası (1..N — kodun 4. parçası), kod adı (ör. "A Blok"), görünür ad (ör. "Ana bina") ve binanın
 * tam kodu ("55.11.165.1"). Tam kod il/ilçe/tesis kutularından yazılırken güncellenir. Sayı azaltılıp yeniden artırılırsa
 * daha önce yazılmış adlar geri gelir (kaydedilene dek). Değer organization.buildings'e yazılır:
 * [{no, code, name}] — doğrulama sunucuda (SettingsApi), PHP okuyucusu Core\FacilityInventoryCode::buildings().
 */
qx.Class.define("ankamon.ui.FacilityBuildingsEditor", {
  extend: qx.ui.container.Composite,

  /**
   * @param buildings {Array} [{no, code, name}]
   * @param codeFields {Array} il, ilçe, tesis kodu TextField'ları (sırayla)
   */
  construct(buildings, codeFields) {
    super(new qx.ui.layout.VBox(8));
    const S = ankamon.ui.FacilityBuildingsEditor;
    this.__codeFields = codeFields;
    this.__drafts = (Array.isArray(buildings) ? buildings : []).map(b => ({ code: b.code || "", name: b.name || "" }));

    const top = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    top.add(new qx.ui.basic.Label("Bağımsız bina sayısı").set({ alignY: "middle" }));
    this.__count = new qx.ui.form.Spinner(0, this.__drafts.length, S.MAX).set({ width: 70 });
    top.add(this.__count);
    this.add(top);

    const grid = new qx.ui.layout.Grid(8, 6);
    grid.setColumnFlex(1, 1);
    grid.setColumnFlex(2, 2);
    [0, 3].forEach(col => grid.setColumnAlign(col, "left", "middle"));
    this.__grid = new qx.ui.container.Composite(grid);
    this.add(this.__grid);

    this.__count.addListener("changeValue", () => this.__build());
    codeFields.forEach(field => {
      field.setLiveUpdate(true);
      field.addListener("changeValue", () => this.__showCodes());
    });
    this.__build();
  },

  statics: {
    /** Sunucudaki sınırlarla aynı (SettingsApi::buildingsInput). */
    MAX: 50,
    CODE_MAX: 40,
    NAME_MAX: 80
  },

  members: {
    __codeFields: null,
    __drafts: null,
    __count: null,
    __grid: null,
    __rows: null,

    /** il.ilçe.tesis öneki; parçalardan biri boşsa null. */
    __prefix() {
      const parts = this.__codeFields.map(f => (f.getValue() || "").trim());
      return parts.every(Boolean) ? parts.join(".") : null;
    },

    __keepDrafts() {
      (this.__rows || []).forEach((row, i) => {
        this.__drafts[i] = { code: row.code.getValue() || "", name: row.name.getValue() || "" };
      });
    },

    __build() {
      const S = ankamon.ui.FacilityBuildingsEditor;
      this.__keepDrafts();
      this.__grid.removeAll().forEach(w => w.dispose());
      const n = Math.max(0, Math.min(S.MAX, this.__count.getValue() || 0));
      this.__rows = [];
      if (n === 0) {
        this.__grid.exclude();
        return;
      }
      this.__grid.show();
      ["Bina no", "Kod adı", "Görünür ad", "Binanın tam kodu"].forEach((text, col) =>
        this.__grid.add(new qx.ui.basic.Label(text).set({ textColor: "app-muted" }), { row: 0, column: col }));
      for (let i = 0; i < n; i++) {
        const draft = this.__drafts[i] || { code: "", name: "" };
        const row = {
          code: new qx.ui.form.TextField(draft.code).set({ maxLength: S.CODE_MAX, placeholder: "ör. A Blok", minWidth: 110 }),
          name: new qx.ui.form.TextField(draft.name).set({ maxLength: S.NAME_MAX, placeholder: "ör. Ana bina", minWidth: 160 }),
          full: new qx.ui.basic.Label("").set({ rich: true, minWidth: 130 })
        };
        this.__grid.add(new qx.ui.basic.Label(`${i + 1}. bina`), { row: i + 1, column: 0 });
        this.__grid.add(row.code, { row: i + 1, column: 1 });
        this.__grid.add(row.name, { row: i + 1, column: 2 });
        this.__grid.add(row.full, { row: i + 1, column: 3 });
        this.__rows.push(row);
      }
      this.__showCodes();
    },

    __showCodes() {
      const prefix = this.__prefix();
      (this.__rows || []).forEach((row, i) => {
        if (prefix) {
          row.full.setValue(`<b>${qx.bom.String.escape(prefix)}.${i + 1}</b>`);
          row.full.resetToolTipText();
        } else {
          row.full.setValue(`<span style="opacity:.6">il.ilçe.tesis.${i + 1}</span>`);
          row.full.setToolTipText("İl, ilçe ve tesis kodları girilince binanın tam kodu burada görünür.");
        }
      });
    },

    /** @return {Array} [{no, code, name}] — bina sayısı kadar, no 1..N */
    getValue() {
      return (this.__rows || []).map((row, i) => ({
        no: i + 1, code: (row.code.getValue() || "").trim(), name: (row.name.getValue() || "").trim()
      }));
    }
  }
});
