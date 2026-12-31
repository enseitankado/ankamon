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
 * Sistem ▸ Yedekler ▸ Kurallar (kullanıcı isteği 2026-12-30; etiket «Ayarlar» iken 2026-12-31 «Kurallar» oldu): hangi yedek ne sıklıkla alınır, kaç günün yedeği saklanır, hangi günler sayılmaz.
 * Kaydedene kadar hiçbir şey değişmez; sayfanın kendiliğinden yenilenmesi yazılanı ezmez. Planı docker/backup/policy.py uygular, sınırlar
 * backend Core\BackupPolicy'dedir.
 */
qx.Class.define("ankamon.ui.backup.SettingsTab", {
  extend: qx.ui.tabview.Page,

  statics: {
    /** Tür → alanları; sunucuya giden plan yalnız bunlardan kurulur. */
    FIELDS: { config: ["enabled", "every_hours", "days"], full: ["enabled", "at", "week", "days"], files: ["enabled", "at", "days"], copy: ["days"], home: ["days"], off: ["skip", "dates"] }
  },

  /** @param page {ankamon.page.Backups} */
  construct(page) {
    super("Kurallar");
    this.setUserData("key", "settings");
    this.__page = page;
    this.set({ layout: new qx.ui.layout.VBox(10), padding: 8 });
    this.__w = {};
    const T = ankamon.ui.backup.Text;
    const body = new qx.ui.container.Composite(new qx.ui.layout.VBox(10)).set({ paddingRight: 6 });
    this.add(new qx.ui.container.Scroll(body), { flex: 1 });
    body.add(this.__plan = T.label("", { textColor: "app-muted" }));

    body.add(this.__kind("full", "archive", "Tam yedek", "Bütün veriler birlikte: kayıtlar, ayarlar, loglar, ölçümler ve dosyalar. Geri dönerken bu kullanılır.", true, [
      this.__line("Hangi günler:", this.__week()),
      this.__line("Saat:", this.__clock("full"), "Bilgisayar o saatte kapalıysa açılınca alınır."),
      this.__keep("full")
    ]));
    this.__filesCard = this.__kind("files", "folder", "Dosyalar", "Tam yedek kapalıyken yalnız dosyalar yedeklenir: sertifikalar, dosya yöneticisi, ekran görüntüleri.", true, [
      this.__line("Saat:", this.__clock("files")),
      this.__keep("files")
    ]);
    body.add(this.__filesCard);
    body.add(this.__kind("config", "settings", "Yapılandırma yedeği", "Gün içinde yalnız kayıtlar ve ayarlar yedeklenir; loglar ve ölçümler girmez. Küçüktür, birkaç saniyede biter.", true, [
      this.__line("Ne sıklıkla:", this.__spin("config.every_hours", 168), "saatte bir"),
      this.__keep("config")
    ]));
    body.add(this.__kind("copy", "server", "Başka yerdeki kopyalar", "Her tam yedeğin kopya yerine de gönderilen kopyası. Yeri Durum sekmesinden seçilir.", false, [this.__keep("copy", "En az 3 gün.")]));
    body.add(this.__kind("home", "home", "Cihazlardan alınan yedekler", "Akıllı tahta ve bilgisayarlardan «Yedekle» ile alınan ev dizinleri.", false, [this.__keep("home", "En çok 90 gün.")]));
    body.add(this.__offCard());

    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    this.__state = T.label("", { alignY: "middle" });
    bar.add(this.__state, { flex: 1 });
    const defaults = this.__defaultsBtn = T.button("Varsayılana dön", "undo", "Ayarları ilk kurulumdaki hâline getirir; eklediğiniz tatiller kalır. «Kaydet»e basana kadar geçerli olmaz.");
    defaults.addListener("execute", () => this.__fill(this.__defaults()));
    const revert = this.__revertBtn = T.button("Vazgeç", null, "Kaydedilmemiş değişiklikleri geri alır.");
    revert.addListener("execute", () => this.__fill(this.__data.policy));
    const save = this.__saveBtn = T.button("Kaydet", "save");
    save.addListener("execute", () => this.__save());
    [defaults, revert, save].forEach(b => bar.add(b));
    this.add(bar);
    this.__sync();
  },

  members: {
    __page: null,
    __data: null,
    __w: null,
    __dates: [],
    __plan: null,
    __filesCard: null,
    __weekend: null,
    __holidays: null,
    __holidayButtons: null,
    __state: null,
    __defaultsBtn: null,
    __revertBtn: null,
    __saveBtn: null,
    __filling: false,

    // ---------------------------------------------------------------- kurulum

    /** Bir yedek türünün kartı. @param toggle {Boolean} açılıp kapatılabilir */
    __kind(key, icon, title, text, toggle, lines) {
      const card = new ankamon.ui.SectionCard({ icon, title, text });
      if (toggle) {
        const on = this.__w[`${key}.enabled`] = card.addToHead(new qx.ui.form.CheckBox("Açık"));
        on.addListener("changeValue", () => this.__sync());
      }
      const box = new qx.ui.container.Composite(new qx.ui.layout.Flow(28, 8).set({ alignY: "middle" })).set({ marginLeft: 50 });
      lines.forEach(line => box.add(line));
      card.add(box);
      card.setUserData("lines", box);
      return card;
    },

    __line(label, widget, after) {
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      row.add(new qx.ui.basic.Label(label));
      row.add(widget);
      if (after) {
        row.add(new qx.ui.basic.Label(after).set({ textColor: "app-muted" }));
      }
      return row;
    },

    __spin(name, max) {
      const spin = this.__w[name] = new qx.ui.form.Spinner(1, 1, max).set({ width: 66 });
      spin.addListener("changeValue", () => this.__sync());
      return spin;
    },

    __keep(key, after) {
      return this.__line("Saklanan: son", this.__spin(`${key}.days`, 365), after ? `gün. ${after}` : "gün");
    },

    __clock(key) {
      const field = this.__w[`${key}.at`] = new qx.ui.form.TextField("").set({ width: 62, placeholder: "SS:DD", liveUpdate: true, maxLength: 5 });
      field.addListener("changeValue", () => this.__sync());
      return field;
    },

    __week() {
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(10).set({ alignY: "middle" }));
      this.__w["full.week"] = ankamon.ui.system.ScheduleEditor.DAYS.map(name => {
        const box = new qx.ui.form.CheckBox(name);
        box.addListener("changeValue", () => this.__sync());
        row.add(box);
        return box;
      });
      return row;
    },

    __offCard() {
      const T = ankamon.ui.backup.Text;
      const card = new ankamon.ui.SectionCard({ icon: "calendar", title: "Kurumun çalışmadığı günler",
        text: "Açıkken «son 3 gün», kurumun çalıştığı son 3 gündür: tatil dönüşünde tatil öncesinin yedekleri yerinde durur." });
      const skip = this.__w["off.skip"] = card.addToHead(new qx.ui.form.CheckBox("Güne sayma"));
      skip.setToolTip(ankamon.ui.ToolTipPolicy.wrapped("Kapalı günlerde de yedek alınır; bu yedekler çalışılan günlerin yerini almaz, ayrıca saklanır (en çok aynı sayıda)."));
      skip.addListener("changeValue", () => this.__sync());
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(8)).set({ marginLeft: 50 });
      const weekend = new qx.ui.container.Composite(new qx.ui.layout.HBox(10).set({ alignY: "middle" }));
      weekend.add(this.__weekend = T.label("", { allowGrowX: false, wrap: false, alignY: "middle" }));
      const hours = T.button("Çalışma saatleri…", null, "Ayarlar ▸ Kuruluş'ta hafta sonunun açık olup olmadığını belirler.");
      hours.addListener("execute", () => qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, { page: "settings", tab: "Kuruluş" }));
      if (this.__page._can("settings.organization")) {
        weekend.add(hours);
      }
      box.add(weekend);
      box.add(T.label("Resmî tatiller (1 Ocak, 23 Nisan, 1 Mayıs, 19 Mayıs, 15 Temmuz, 30 Ağustos, 29 Ekim) kendiliğinden bilinir. Dinî bayramları ve okul tatillerini aşağıya ekleyin."));
      const table = this.__holidays = this.__page._createTable([
        { id: "name", label: "Tatil" },
        { id: "from", label: "İlk gün", width: 130 },
        { id: "to", label: "Son gün", width: 130 },
        { id: "days", label: "Süre", width: 90 }
      ], { prefsKey: "backups.holidays.columns" }).set({ height: 150 });
      table.addListener("cellDbltap", () => this.__editHoliday(this.__selectedHoliday()));
      table.getSelectionModel().addListener("changeSelection", () => this.__sync());
      box.add(table);
      const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8));
      const add = T.button("Tatil ekle…", "plus");
      add.addListener("execute", () => this.__editHoliday(-1));
      const edit = T.button("Düzenle…", "edit");
      edit.addListener("execute", () => this.__editHoliday(this.__selectedHoliday()));
      const drop = T.button("Sil", "trash");
      drop.addListener("execute", () => {
        const i = this.__selectedHoliday();
        if (i >= 0) {
          this.__setDates(this.__dates.filter((d, at) => at !== i));
        }
      });
      this.__holidayButtons = [add, edit, drop];
      this.__holidayButtons.forEach(b => bar.add(b));
      box.add(bar);
      card.add(box);
      card.setUserData("lines", box);
      return card;
    },

    // ---------------------------------------------------------------- tatiller

    __selectedHoliday() {
      let row = -1;
      this.__holidays.getSelectionModel().iterateSelection(i => {
        row = this.__holidays.getTableModel().getValue(0, i);
      });
      return row;
    },

    __setDates(dates) {
      const show = text => text.split("-").reverse().join(".");
      this.__dates = dates.slice().sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
      this.__holidays.getTableModel().setData(this.__dates.map((d, i) => [i, d.name || "Tatil", show(d.from), show(d.to), `${Math.round((Date.parse(d.to) - Date.parse(d.from)) / 86400000) + 1} gün`]));
      this.__holidays.getSelectionModel().resetSelection();
      this.__sync();
    },

    /** @param index {Integer} -1: yeni */
    __editHoliday(index) {
      if (!this.__editable() || !this.__w["off.skip"].getValue()) {
        return;
      }
      const T = ankamon.ui.backup.Text;
      const D = ankamon.ui.Dialog;
      const old = this.__dates[index];
      const win = D.window(old ? "Tatili düzenle" : "Tatil ekle", 380);
      const form = new ankamon.ui.Form();
      const name = form.text("name", "Adı", old && old.name, "ör. Yarıyıl tatili").set({ maxLength: 60 });
      const local = text => {
        const [y, m, d] = text.split("-").map(Number);
        return new Date(y, m - 1, d);
      };
      const field = (key, label, value) => form.addField(key, label, new qx.ui.form.DateField().set({ value, dateFormat: new qx.util.format.DateFormat("dd.MM.yyyy") }));
      const from = field("from", "İlk gün", old ? local(old.from) : new Date());
      const to = field("to", "Son gün", old ? local(old.to) : new Date());
      from.addListener("changeValue", e => {
        if (e.getData() && to.getValue() && to.getValue() < e.getData()) {
          to.setValue(e.getData());
        }
      });
      win.add(form);
      const status = T.errorLine();
      win.add(status);
      const ok = T.button(old ? "Tamam" : "Ekle", "check");
      ok.addListener("execute", () => {
        const iso = d => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : "");
        const item = { from: iso(from.getValue()), to: iso(to.getValue()), name: (name.getValue() || "").trim() };
        if (!item.from || !item.to || item.to < item.from) {
          status.show_("İlk ve son günü seçin; son gün ilk günden önce olamaz.");
          return;
        }
        this.__setDates(old ? this.__dates.map((d, i) => (i === index ? item : d)) : this.__dates.concat(item));
        win.close();
      });
      const cancel = T.button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      D.buttons(win, [cancel, ok]);
      ankamon.ui.WindowEnterSave.attach(win, ok);
      win.open();
    },

    // ---------------------------------------------------------------- değerler

    __editable() {
      return !!this.__data && this.__page.canManage();
    },

    /** Ekrandaki plan. */
    __values() {
      const plan = {};
      Object.entries(this.constructor.FIELDS).forEach(([kind, fields]) => {
        plan[kind] = {};
        fields.forEach(field => {
          const w = this.__w[`${kind}.${field}`];
          plan[kind][field] = field === "dates" ? this.__dates : field === "week" ? w.map((box, i) => (box.getValue() ? i + 1 : 0)).filter(Boolean)
            : field === "at" ? (w.getValue() || "").trim() : w.getValue();
        });
      });
      return plan;
    },

    /** Alan alan karşılaştırılan yazı: sunucudan gelen planın anahtar sırası farklı olabilir. */
    __print(plan) {
      return JSON.stringify(Object.entries(this.constructor.FIELDS).map(([kind, fields]) => fields.map(f => (f === "dates" ? plan[kind][f].map(d => [d.from, d.to, d.name]) : plan[kind][f]))));
    },

    /** Varsayılan plan; elle eklenen tatiller korunur. */
    __defaults() {
      const d = this.__data.defaults;
      return Object.assign({}, d, { off: { skip: d.off.skip, dates: this.__dates } });
    },

    __dirty() {
      return !!this.__data && this.__print(this.__values()) !== this.__print(this.__data.policy);
    },

    __fill(plan) {
      this.__filling = true;
      Object.entries(this.constructor.FIELDS).forEach(([kind, fields]) => fields.forEach(field => {
        const w = this.__w[`${kind}.${field}`];
        const value = plan[kind][field];
        if (field === "week") {
          w.forEach((box, i) => box.setValue(value.includes(i + 1)));
        } else if (field !== "dates") {
          w.setValue(value);
        }
      }));
      this.__setDates(plan.off.dates);
      this.__filling = false;
      this.__sync();
    },

    /** @param data {Map} GET /api/backups */
    show_(data) {
      const keep = this.__data && this.__dirty();   // önceki plana göre: sunucudaki değişse de yazılan ezilmez
      const first = !this.__data;
      const same = !first && this.__print(this.__data.policy) === this.__print(data.policy);
      this.__data = data;
      if (first) {
        Object.entries(data.limits).forEach(([kind, fields]) => Object.entries(fields).forEach(([field, [min, max]]) =>
          this.__w[`${kind}.${field}`].set({ minimum: min, maximum: max })));
      }
      if (!keep && !same) {
        this.__fill(data.policy);
      } else {
        this.__sync();
      }
    },

    /** Etkinlik, özet ve alttaki durum satırı. */
    __sync() {
      if (this.__filling || !this.__saveBtn) {
        return;
      }
      const T = ankamon.ui.backup.Text;
      const data = this.__data;
      const can = this.__editable();
      const v = this.__values();
      const on = { full: v.full.enabled, files: v.files.enabled, config: v.config.enabled, copy: v.full.enabled, home: true, off: v.off.skip };
      Object.entries(this.__w).forEach(([name, w]) => {
        const [kind, field] = name.split(".");
        [].concat(w).forEach(x => x.setEnabled(can && (field === "enabled" || field === "skip" || on[kind])));
      });
      this.__filesCard.setVisibility(v.full.enabled ? "excluded" : "visible");
      const row = this.__selectedHoliday();
      this.__holidays.setEnabled(on.off);
      this.__holidayButtons.forEach((b, i) => b.setEnabled(can && on.off && (i === 0 ? this.__dates.length < 60 : row >= 0)));
      const problem = this.__problem(v);
      const dirty = this.__dirty();
      if (data) {
        this.__plan.setValue(`${data.policy.full.enabled ? `Sıradaki tam yedek: <b>${T.date(data.next)}</b>.` : "Tam yedek kapalı."} Güncellemelerden önce ayrıca kendiliğinden yedek alınır; son 3'ü saklanır.`);
        this.__weekend.setValue(`Hafta sonu: <b>${data.weekend_closed ? "kapalı" : "açık"}</b> (Kuruluş ▸ Çalışma saatleri)`);
      }
      this.__state.set({ textColor: problem ? "error" : dirty ? "app-warn" : "app-muted",
        value: problem || (dirty ? "Kaydedilmemiş değişiklik var." : data && !this.__page.canManage() ? "Değiştirmek için bu ekranda «Yönetir» yetkisi gerekir." : "") });
      this.__defaultsBtn.setEnabled(can && this.__print(v) !== this.__print(this.__defaults()));
      this.__revertBtn.setEnabled(can && dirty);
      this.__saveBtn.setEnabled(can && dirty && !problem);
    },

    __problem(v) {
      const clock = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
      if (!this.__data) {
        return "";
      }
      return !clock.test(v.full.at) || !clock.test(v.files.at) ? "Saati 03:30 gibi yazın." : v.full.enabled && !v.full.week.length ? "Tam yedek için en az bir gün seçin." : "";
    },

    async __save() {
      const D = ankamon.ui.Dialog;
      const plan = this.__values();
      const old = this.__data.policy;
      if (!plan.full.week.length) {   // tam yedek kapalı: günleri eskisi gibi kalsın
        plan.full.week = old.full.week;
      }
      const lost = [["full", "Tam yedek"], ["config", "Yapılandırma yedeği"], ["files", "Dosyalar"], ["copy", "Başka yerdeki kopyalar"], ["home", "Cihazlardan alınan yedekler"]]
        .filter(([kind]) => plan[kind].days < old[kind].days).map(([kind, name]) => `${name}: ${old[kind].days} gün yerine ${plan[kind].days} gün`);
      if (old.off.skip && !plan.off.skip) {
        lost.push("Kurumun çalışmadığı günler de güne sayılacak");
      }
      if (!plan.full.enabled && old.full.enabled) {
        lost.push("<b>Tam yedek kapanıyor</b>: yeni yedek alınmaz, başka yere kopya gönderilmez");
      }
      if (lost.length && !await D.confirm(`Bu değişiklikle daha az yedek kalacak:${ankamon.ui.backup.Text.list(lost)}<br>Fazla yedekler sonraki yedekten sonra silinir ve geri gelmez.`, "Kaydet")) {
        return;
      }
      this.__saveBtn.setEnabled(false);
      try {
        const res = await ankamon.io.Api.put("/backups/policy", plan);
        this.__data = Object.assign({}, this.__data, { policy: res.policy });
        this.__fill(res.policy);
        ankamon.ui.Toast.show("Yedek ayarları kaydedildi.");
        this.__page.refresh();
      } catch (e) {
        this.__sync();
        D.error(e);
      }
    }
  }
});
