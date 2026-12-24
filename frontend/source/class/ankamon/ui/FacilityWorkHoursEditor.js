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
 * Kurum çalışma saatleri (kullanıcı isteği 2026-12-09; Sistem ▸ Ayarlar ▸ Kuruluş ve ankamon'un Profil penceresi):
 * tesisin açılış ve kapanış saati — "Tanımlı değil",
 * "Her gün aynı" ya da "Hafta içi ve hafta sonu ayrı" (hafta sonu "Kapalı" da olabilir). Değer organization.work_hours'a yazılır:
 * null | {mode: "same"|"split", weekday: {open, close}, weekend: {open, close}|null} — doğrulama sunucuda (Core\FacilityWorkHours),
 * burada yalnız anlık süre gösterimi ve kayıttan önce validate(). Açık kalan cihaz anomalisi (worker anomaly/after_hours) bu
 * saatlerin dışında çevrim içi görülen varlıkları bulur; mesai saatleri tanımsızken o denetim çalışmaz.
 * İki yerdeki düzenleyici ui.OrganizationForm gibi eşitlenir: sync() / isChanged().
 */
qx.Class.define("ankamon.ui.FacilityWorkHoursEditor", {
  extend: qx.ui.container.Composite,

  /** @param value {Map|null} kayıtlı organization.work_hours */
  construct(value) {
    super(new qx.ui.layout.VBox(8));
    const S = ankamon.ui.FacilityWorkHoursEditor;
    const top = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    top.add(new qx.ui.basic.Label("Kurum çalışma saatleri:").set({ alignY: "middle" }));
    this.__mode = new qx.ui.form.SelectBox().set({ width: 260, allowGrowX: false });
    S.MODES.forEach(([key, label]) => {
      this.__mode.add(new qx.ui.form.ListItem(label, null, key));
    });
    top.add(this.__mode);
    this.add(top);

    const grid = new qx.ui.layout.Grid(8, 6);
    [0, 4, 5].forEach(col => grid.setColumnAlign(col, "left", "middle"));
    this.__grid = new qx.ui.container.Composite(grid);
    ["Açılış", "Kapanış"].forEach((h, i) =>
      this.__grid.add(new qx.ui.basic.Label(h).set({ font: "bold" }), { row: 0, column: i * 2 + 1 }));
    this.__weekdayLabel = new qx.ui.basic.Label("").set({ minWidth: 150 });
    this.__weekday = this.__row(1, this.__weekdayLabel);
    this.__weekendLabel = new qx.ui.basic.Label("Hafta sonu (Cmt–Paz)");
    this.__weekend = this.__row(2, this.__weekendLabel);
    this.__weekendClosed = new qx.ui.form.CheckBox("Kapalı").set({
      toolTipText: "İşaretliyse hafta sonu bütün gün mesai dışıdır: o günlerde açık görülen cihazlar «açık kalmış» sayılır."
    });
    this.__weekendClosed.addListener("changeValue", () => this.__sync());
    this.__grid.add(this.__weekendClosed, { row: 2, column: 5 });
    this.add(this.__grid);

    this.__mode.addListener("changeSelection", () => this.__sync());
    this.setValue(value);
  },

  statics: {
    HINT: "Tesisin açılış ve kapanış saati: her gün aynı ya da hafta içi (Pzt–Cum) ve hafta sonu (Cmt–Paz) ayrı; hafta sonu kapalı " +
      "da olabilir. <b>Açık kalan cihaz</b> denetimi bu saatlerin dışında açık görülen cihazları bulur ve toplu bildirim gönderir; " +
      "çalışma saatleri girilmeden çalışmaz.",
    MODES: [["none", "Tanımlı değil"], ["same", "Her gün aynı"], ["split", "Hafta içi ve hafta sonu ayrı"]],
    DEFAULT_WEEKDAY: { open: "08:00", close: "17:00" },
    DEFAULT_WEEKEND: { open: "09:00", close: "13:00" },

    /** 510 → "8 saat 30 dk" */
    span(minutes) {
      const h = Math.floor(minutes / 60);
      const m = minutes % 60;
      return [h ? `${h} saat` : "", m ? `${m} dk` : ""].filter(Boolean).join(" ");
    },

    /**
     * Mesai saatlerini ayrı pencerede açar (kullanıcı isteği 2026-12-24 — ilk kullanan: antivirüs tarama penceresinin «Mesai
     * saatleri…» düğmesi; ETAP'ın ders saatleri penceresinin karşılığı). Kuruluş yönetme yetkisi olan değiştirip kaydeder; yalnız
     * görme yetkisi olan saatleri değiştiremez. Kayıt Ayarlar ▸ Kuruluş'la aynı yoldan (OrganizationForm.save: yalnız work_hours
     * gönderilir, öteki kuruluş alanları korunur) ve açık Ayarlar sayfası kendini eşitler.
     * @param user {Map} oturum kullanıcısı (features / is_admin) @return {qx.ui.window.Window}
     */
    openWindow(user) {
      const S = ankamon.ui.FacilityWorkHoursEditor;
      const can = f => !!user && (!!user.is_admin || (user.features || []).includes(f));
      const manage = can("settings.organization.manage");
      const win = ankamon.ui.Dialog.window("Mesai saatleri", 620);
      win.set({ layout: new qx.ui.layout.VBox(10), contentPadding: 14 });
      win.add(new qx.ui.basic.Label(S.HINT + (manage ? "" : "<br><i>Mesai saatlerini değiştirme yetkiniz yok; yalnız görüntülenir.</i>"))
        .set({ rich: true, wrap: true, textColor: "app-muted" }));
      const editor = new S(null);
      editor.setEnabled(false);   // kayıtlı değer gelene dek
      win.add(editor);
      const note = new qx.ui.basic.Label("Mesai saatleri alınıyor…").set({ rich: true, wrap: true, textColor: "app-muted" });
      win.add(note);
      const say = (text, error) => {
        if (!note.isDisposed()) {
          note.set({ value: text, textColor: error ? "error" : "app-muted" });
          note.show();
        }
      };
      const buttons = [];
      let save = null;
      if (manage) {
        save = new qx.ui.form.Button("Kaydet").set({ enabled: false });
        save.addListener("execute", async () => {
          const error = editor.validate();
          if (error) {
            say(qx.bom.String.escape(error), true);
            return;
          }
          save.setEnabled(false);
          try {
            const organization = await ankamon.ui.OrganizationForm.save({ work_hours: editor.getValue() });
            if (!editor.isDisposed()) {
              editor.setValue(organization.work_hours || null);
            }
            say("Kaydedildi.");
          } catch (e) {
            say(qx.bom.String.escape(e.message || String(e)), true);
          } finally {
            if (!save.isDisposed()) {
              save.setEnabled(true);
            }
          }
        });
        buttons.push(save);
      }
      const close = new qx.ui.form.Button(manage ? "Kapat" : "Tamam");
      close.addListener("execute", () => win.close());
      buttons.push(close);
      ankamon.ui.Dialog.buttons(win, buttons);
      // Başka yerde (Ayarlar ▸ Kuruluş, Profil) kaydedilen değer burada da görünür; burada yazılmış ama kaydedilmemişse dokunulmaz.
      const onChanged = msg => !editor.isDisposed() && editor.sync((msg.getData() || {}).work_hours || null);
      qx.event.message.Bus.subscribe(ankamon.ui.OrganizationForm.CHANGED, onChanged);
      win.addListener("close", () => qx.event.message.Bus.unsubscribe(ankamon.ui.OrganizationForm.CHANGED, onChanged));
      ankamon.io.Api.get("/settings").then(settings => {
        if (editor.isDisposed()) {
          return;
        }
        editor.setValue(((settings && settings.organization) || {}).work_hours || null);
        editor.setEnabled(manage);
        if (save) {
          save.setEnabled(true);
        }
        note.setValue("");
        note.exclude();
      }).catch(e => say("Mesai saatleri alınamadı: " + qx.bom.String.escape(e.message || String(e)), true));
      win.open();
      win.center();
      return win;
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
    __saved: null,

    /** Kayıtlı değeri gösterir. @param value {Map|null} organization.work_hours */
    setValue(value) {
      const S = ankamon.ui.FacilityWorkHoursEditor;
      value = value && value.weekday ? value : null;
      const weekend = value && value.mode === "split" && value.weekend;
      const fill = (row, span) => {
        row.open.setValue(span.open);
        row.close.setValue(span.close);
        row.update();
      };
      fill(this.__weekday, value ? value.weekday : S.DEFAULT_WEEKDAY);
      fill(this.__weekend, weekend || S.DEFAULT_WEEKEND);
      this.__weekendClosed.setValue(!weekend);
      this.__mode.setSelection([this.__mode.getChildren().find(i => i.getModel() === (value ? value.mode : "none"))]);
      this.__sync();
      this.__saved = JSON.stringify(this.getValue());
    },

    /** Kayıtlı değerden farklı mı (yazıldı, kaydedilmedi)? */
    isChanged() {
      return JSON.stringify(this.getValue()) !== this.__saved;
    },

    /** Başka yerde kaydedilen değeri alır; burada kaydedilmemiş değişiklik varsa dokunmaz. */
    sync(value) {
      if (!this.isChanged()) {
        this.setValue(value);
      }
    },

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
      const M = ankamon.util.ClockMinutes.minutes;
      const check = (s, label) => {
        const a = M(s.open);
        const b = M(s.close);
        if (a === null || b === null) {
          return `${label}: açılış ve kapanış saatini SS:DD biçiminde girin (ör. 08:30).`;
        }
        return a < b ? null : `${label}: açılış saati kapanıştan önce olmalı.`;
      };
      return check(value.weekday, value.mode === "same" ? "Çalışma saatleri" : "Hafta içi çalışma saatleri") ||
        (value.weekend ? check(value.weekend, "Hafta sonu mesai saatleri") : null);
    },

    __row(row, label) {
      const field = () => new qx.ui.form.TextField("").set({ width: 70, placeholder: "SS:DD" });
      const r = { open: field(), close: field(), length: new qx.ui.basic.Label("").set({ textColor: "app-muted", minWidth: 110 }) };
      const update = () => {
        const M = ankamon.util.ClockMinutes.minutes;
        const a = M(r.open.getValue());
        const b = M(r.close.getValue());
        r.length.setValue(a === null || b === null ? "" : b > a ? ankamon.ui.FacilityWorkHoursEditor.span(b - a) : "kapanış açılıştan önce");
        r.length.setTextColor(a !== null && b !== null && b <= a ? "#d9534f" : "app-muted");
      };
      r.open.addListener("input", update);
      r.close.addListener("input", update);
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
