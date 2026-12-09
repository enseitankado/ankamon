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
 * Ayarlar ▸ Kuruluş ▸ Mesai saatleri (kullanıcı isteği 2026-12-09): tesisin açılış ve kapanış saati — "Tanımlı değil",
 * "Her gün aynı" ya da "Hafta içi ve hafta sonu ayrı" (hafta sonu "Kapalı" da olabilir). Değer organization.work_hours'a yazılır:
 * null | {mode: "same"|"split", weekday: {open, close}, weekend: {open, close}|null} — doğrulama sunucuda (Core\FacilityWorkHours),
 * burada yalnız anlık süre gösterimi ve kayıttan önce validate(). Açık kalan cihaz anomalisi (worker anomaly/after_hours) bu
 * saatlerin dışında çevrim içi görülen varlıkları bulur; mesai saatleri tanımsızken o denetim çalışmaz.
 */
qx.Class.define("ankamon.ui.FacilityWorkHoursEditor", {
  extend: qx.ui.container.Composite,

  /** @param value {Map|null} kayıtlı organization.work_hours */
  construct(value) {
    super(new qx.ui.layout.VBox(8));
    const S = ankamon.ui.FacilityWorkHoursEditor;
    value = value && value.weekday ? value : null;

    const top = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    top.add(new qx.ui.basic.Label("Mesai saatleri:").set({ alignY: "middle" }));
    this.__mode = new qx.ui.form.SelectBox().set({ width: 260, allowGrowX: false });
    S.MODES.forEach(([key, label]) => {
      const item = new qx.ui.form.ListItem(label, null, key);
      this.__mode.add(item);
      if (key === (value ? value.mode : "none")) {
        this.__mode.setSelection([item]);
      }
    });
    top.add(this.__mode);
    this.add(top);

    const grid = new qx.ui.layout.Grid(8, 6);
    [0, 4, 5].forEach(col => grid.setColumnAlign(col, "left", "middle"));
    this.__grid = new qx.ui.container.Composite(grid);
    ["Açılış", "Kapanış"].forEach((h, i) =>
      this.__grid.add(new qx.ui.basic.Label(h).set({ font: "bold" }), { row: 0, column: i * 2 + 1 }));
    this.__weekdayLabel = new qx.ui.basic.Label("").set({ minWidth: 150 });
    this.__weekday = this.__row(1, this.__weekdayLabel, value ? value.weekday : S.DEFAULT_WEEKDAY);
    this.__weekendLabel = new qx.ui.basic.Label("Hafta sonu (Cmt–Paz)");
    const weekend = value && value.mode === "split" && value.weekend;
    this.__weekend = this.__row(2, this.__weekendLabel, weekend || S.DEFAULT_WEEKEND);
    this.__weekendClosed = new qx.ui.form.CheckBox("Kapalı").set({
      value: !weekend,
      toolTipText: "İşaretliyse hafta sonu bütün gün mesai dışıdır: o günlerde açık görülen cihazlar «açık kalmış» sayılır."
    });
    this.__weekendClosed.addListener("changeValue", () => this.__sync());
    this.__grid.add(this.__weekendClosed, { row: 2, column: 5 });
    this.add(this.__grid);

    this.__mode.addListener("changeSelection", () => this.__sync());
    this.__sync();
  },

  statics: {
    MODES: [["none", "Tanımlı değil"], ["same", "Her gün aynı"], ["split", "Hafta içi ve hafta sonu ayrı"]],
    DEFAULT_WEEKDAY: { open: "08:00", close: "17:00" },
    DEFAULT_WEEKEND: { open: "09:00", close: "13:00" },

    /** 510 → "8 saat 30 dk" */
    span(minutes) {
      const h = Math.floor(minutes / 60);
      const m = minutes % 60;
      return [h ? `${h} saat` : "", m ? `${m} dk` : ""].filter(Boolean).join(" ");
    }
  },

  members: {
    __mode: null,
    __grid: null,
    __weekdayLabel: null,
    __weekendLabel: null,
    __weekday: null,
    __weekend: null,
    __weekendClosed: null,

    /** @return {Map|null} sunucuya gönderilecek değer (null = tanımsız). */
    getValue() {
      const mode = this.__mode.getSelection()[0].getModel();
      if (mode === "none") {
        return null;
      }
      const span = r => ({ open: (r.open.getValue() || "").trim(), close: (r.close.getValue() || "").trim() });
      return {
        mode,
        weekday: span(this.__weekday),
        weekend: mode === "split" && !this.__weekendClosed.getValue() ? span(this.__weekend) : null
      };
    },

    /** Kayıttan önce denetim: hata metni ya da null (sunucu ayrıca doğrular). */
    validate() {
      const value = this.getValue();
      if (!value) {
        return null;
      }
      const M = ankamon.ui.LessonTimesEditor.minutes;
      const check = (s, label) => {
        const a = M(s.open);
        const b = M(s.close);
        if (a === null || b === null) {
          return `${label}: açılış ve kapanış saatini SS:DD biçiminde girin (ör. 08:30).`;
        }
        return a < b ? null : `${label}: açılış saati kapanıştan önce olmalı.`;
      };
      return check(value.weekday, value.mode === "same" ? "Mesai saatleri" : "Hafta içi mesai saatleri") ||
        (value.weekend ? check(value.weekend, "Hafta sonu mesai saatleri") : null);
    },

    __row(row, label, span) {
      const field = v => new qx.ui.form.TextField(v || "").set({ width: 70, placeholder: "SS:DD" });
      const r = { open: field(span.open), close: field(span.close), length: new qx.ui.basic.Label("").set({ textColor: "app-muted", minWidth: 110 }) };
      const update = () => {
        const M = ankamon.ui.LessonTimesEditor.minutes;
        const a = M(r.open.getValue());
        const b = M(r.close.getValue());
        r.length.setValue(a === null || b === null ? "" : b > a ? ankamon.ui.FacilityWorkHoursEditor.span(b - a) : "kapanış açılıştan önce");
        r.length.setTextColor(a !== null && b !== null && b <= a ? "#d9534f" : "app-muted");
      };
      r.open.addListener("input", update);
      r.close.addListener("input", update);
      update();
      this.__grid.add(label, { row, column: 0 });
      this.__grid.add(r.open, { row, column: 1 });
      this.__grid.add(new qx.ui.basic.Label("–").set({ alignY: "middle" }), { row, column: 2 });
      this.__grid.add(r.close, { row, column: 3 });
      this.__grid.add(r.length, { row, column: 4 });
      r.update = update;
      return r;
    },

    /** Seçime göre satırlar: tanımsızda hiçbiri, "Her gün aynı"da tek satır, ayrıda hafta sonu satırı da. */
    __sync() {
      const mode = this.__mode.getSelection()[0].getModel();
      this.__grid.setVisibility(mode === "none" ? "excluded" : "visible");
      this.__weekdayLabel.setValue(mode === "same" ? "Her gün" : "Hafta içi (Pzt–Cum)");
      const split = mode === "split" ? "visible" : "excluded";
      [this.__weekendLabel, this.__weekend.open, this.__weekend.close, this.__weekend.length, this.__weekendClosed]
        .forEach(w => w.setVisibility(split));
      // "–" ayracı da (ızgarada 2. sütun) hafta sonu satırında gizlenir.
      this.__grid.getChildren().filter(w => w.getLayoutProperties().row === 2 && w.getLayoutProperties().column === 2)
        .forEach(w => w.setVisibility(split));
      const closed = this.__weekendClosed.getValue();
      [this.__weekend.open, this.__weekend.close].forEach(f => f.setEnabled(!closed));
      if (closed) {
        this.__weekend.length.setValue("");
      } else {
        this.__weekend.update();
      }
    }
  }
});
