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
 * Sağlık ▸ Bildirimler'in kural penceresi (yeni / düzenle): hangi cihazlar, hangi sorunlar, ne zaman ve nasıl. Üç bölüm yukarıdan
 * aşağı okunur; «Tüm cihazlar» ve «Tüm türler» seçiliyken listeler kapalıdır (kullanıcı isteği 2026-12-29: düzenli görünüm).
 */
qx.Class.define("ankamon.ui.anomaly.NotifyRuleWindow", {
  type: "static",

  statics: {
    /**
     * @param o {Map} rule (düzenlenen; yenide null), preset ({name, kinds} hazır değerler), data (GET /ntfy), devices,
     *   compare(opts) mesaj biçimi karşılaştırması, saved() kaydedilince
     */
    open(o) {
      const N = ankamon.ui.anomaly.Notifications;
      const { rule, preset, data } = o;
      const win = ankamon.ui.Dialog.window(rule ? `Kural: ${rule.name}` : "Yeni bildirim kuralı", 880);
      win.getLayout().setSpacing(12);

      const name = new qx.ui.form.TextField(rule ? rule.name : (preset && preset.name) || "").set({ placeholder: "ör. Kesinti ve sıcaklık" });
      const enabled = new qx.ui.form.CheckBox("Kural açık").set({ value: rule ? rule.enabled : true, alignY: "middle" });
      const top = new qx.ui.container.Composite(new qx.ui.layout.HBox(10).set({ alignY: "middle" }));
      top.add(this.__label("Kural adı"));
      top.add(name, { flex: 1 });
      top.add(enabled);
      win.add(top);

      // "Tüm cihazlar": kimlik listesi değil bayrak (all_devices, göç 065) — sonradan eklenen cihazlar da kapsanır.
      const devices = this.__chooser("Hangi cihazlar", "Tüm cihazlar", "Sonradan eklenen cihazlar da kendiliğinden kapsanır.",
        rule ? !!rule.all_devices : true);
      devices.list.setItems((o.devices || []).map(b => ({
        value: b.id, label: b.label || b.hostname || b.ip || "#" + b.id, checked: !!rule && rule.device_ids.includes(b.id)
      })), "Kayıtlı bilgisayar yok.");
      // Boş tür listesi "tümü" demektir (sunucu ve worker böyle okur).
      const chosenKinds = (rule || preset || {}).kinds || [];
      const kinds = this.__chooser("Hangi sorunlar", "Tüm türler", "Sonradan eklenen türler de kendiliğinden kapsanır.", !chosenKinds.length);
      // Hazır kuralda (preset) seçili tür listenin başında görünsün.
      const presetKinds = (preset && preset.kinds) || [];
      kinds.list.setItems(Object.entries(data.kinds).sort((a, b) => presetKinds.includes(b[0]) - presetKinds.includes(a[0]))
        .map(([key, k]) => ({ value: key, label: k.label, checked: chosenKinds.includes(key) })), "Tür yok.");
      const lists = new qx.ui.container.Composite(new qx.ui.layout.HBox(12)).set({ height: 330 });
      lists.add(devices.box, { flex: 1 });
      lists.add(kinds.box, { flex: 1 });
      win.add(lists, { flex: 1 });

      // Ne zaman ve nasıl.
      const when = this.__section("Ne zaman");
      const mode = new ankamon.ui.SegmentBar(Object.entries(N.MODES).map(([key, [label]]) => ({ key, label })));
      const modeRow = new qx.ui.container.Composite(new qx.ui.layout.HBox(12).set({ alignY: "middle" }));
      modeRow.add(mode);
      const hint = new qx.ui.basic.Label("").set({ rich: true, wrap: true, textColor: "app-muted", allowGrowX: true, alignY: "middle", minHeight: 34 });
      modeRow.add(hint, { flex: 1 });
      when.add(modeRow);
      const interval = new qx.ui.form.SelectBox().set({ width: 250 });
      const intervalLabel = this.__label("");
      const max = new qx.ui.form.Spinner(1, rule ? rule.max_per_hour : 20, 600).set({ width: 80,
        toolTipText: "Bu kuralın bir saatte gönderebileceği en çok bildirim; toplu bir arızada telefonu boğmaz." });
      const style = new qx.ui.form.SelectBox().set({ width: 110,
        toolTipText: "Basit: cihaz, ne zaman, ölçüm ve tek satır öneri. Ayrıntılı: ayrıca ne demek olduğu, bakılacak yer ve kural adı." });
      Object.entries(N.STYLES).forEach(([key, label]) => style.add(new qx.ui.form.ListItem(label, null, key)));
      this.__pick(style, rule ? rule.style : "simple");
      // Seçim listesinin yanında karşılaştırma (kullanıcı isteği 2026-12-23): bu kuralın gönderebileceği bütün mesajların
      // basit ve ayrıntılı örnekleri yan yana. Pencereden biçim seçilebilir.
      const compare = new qx.ui.form.Button("Farkı gör…").set({
        toolTipText: "Bu kuralın gönderebileceği her mesajın Basit ve Ayrıntılı örneğini yan yana gösterir; ikisi arasında seçim yapabilirsiniz."
      });
      compare.addListener("execute", () => o.compare({
        style: style.getSelection()[0].getModel(), mode: mode.getSelected(), kinds: kinds.all() ? [] : kinds.list.getChecked(),
        ruleName: (name.getValue() || "").trim() || "Yeni kural", pick: key => this.__pick(style, key)
      }));
      const options = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      options.add(intervalLabel);
      options.add(interval);
      options.add(this.__label("Saatte en çok").set({ marginLeft: 14 }));
      options.add(max);
      options.add(this.__label("Mesaj biçimi").set({ marginLeft: 14 }));
      options.add(style);
      options.add(compare);
      when.add(options);
      win.add(when);

      const setMode = (key, keep) => {
        mode.select(key);
        hint.setValue(qx.bom.String.escape(N.MODES[key][1]));
        intervalLabel.setValue(N.MODES[key][2]);
        interval.removeAll().forEach(i => i.dispose());
        data.intervals[key].forEach(n => interval.add(new qx.ui.form.ListItem(N.intervalText(key, n), null, n)));
        // Varsayılan: canlıda tekrar sınırı "aynı bilgisayar + tür, 1 günde 1" (kullanıcı isteği 2026-11-26), özette 3 saatte bir.
        this.__pick(interval, keep) || this.__pick(interval, N.DEFAULT_INTERVAL[key]);
      };
      setMode(rule ? rule.mode : "live", rule ? rule.interval_minutes : null);
      mode.addListener("pick", e => e.getData() !== mode.getSelected() && setMode(e.getData(), null));

      const cancel = new qx.ui.form.Button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      const ok = new qx.ui.form.Button("Kaydet");
      ok.addListener("execute", async () => {
        const body = {
          name: name.getValue() || "", mode: mode.getSelected(), interval_minutes: interval.getSelection()[0].getModel(),
          max_per_hour: max.getValue(), enabled: enabled.getValue(), style: style.getSelection()[0].getModel(), all_devices: devices.all(),
          device_ids: devices.all() ? [] : devices.list.getChecked(), kinds: kinds.all() ? [] : kinds.list.getChecked()
        };
        if (!body.all_devices && !body.device_ids.length) {
          ankamon.ui.Dialog.alert("En az bir cihaz seçin ya da <b>Tüm cihazlar</b>ı işaretleyin.");
          return;
        }
        if (!kinds.all() && !body.kinds.length) {
          ankamon.ui.Dialog.alert("En az bir sorun türü seçin ya da <b>Tüm türler</b>i işaretleyin.");
          return;
        }
        try {
          await (rule ? ankamon.io.Api.put(`/ntfy/rules/${rule.id}`, body) : ankamon.io.Api.post("/ntfy/rules", body));
          win.close();
          o.saved();
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        }
      });
      ankamon.ui.Dialog.buttons(win, [cancel, ok]);
      ankamon.ui.WindowFocus.first(win, name).open();
      return win;
    },

    __label(text) {
      return new qx.ui.basic.Label(text).set({ alignY: "middle", textColor: "text" });
    },

    /** Seçim kutusunda modeli key olan öğeyi seçer. @return {Boolean} bulundu mu */
    __pick(box, key) {
      const item = box.getSelectables(true).find(i => i.getModel() === key);
      if (item) {
        box.setSelection([item]);
      }
      return !!item;
    },

    __section(title) {
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(8)).set({ padding: [10, 14, 12, 14], backgroundColor: "surface",
        decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 10 }) });
      box.add(new qx.ui.basic.Label(title).set({ font: "bold", textColor: "text" }));
      return box;
    },

    /** «Tümü / Seçtiklerim (n)» ve altında liste. @return {Map} {box, list, all()} */
    __chooser(title, allLabel, allNote, all) {
      const box = this.__section(title);
      const every = new qx.ui.form.RadioButton(allLabel);
      const some = new qx.ui.form.RadioButton("Seçtiklerim");
      new qx.ui.form.RadioGroup(every, some).setSelection([all ? every : some]);
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(18).set({ alignY: "middle" }));
      row.add(every);
      row.add(some);
      box.add(row);
      box.add(new qx.ui.basic.Label(allNote).set({ textColor: "app-muted", rich: true, wrap: true, allowGrowX: true }));
      const list = new ankamon.ui.homebackup.CheckColumn();
      box.add(list, { flex: 1 });
      const sync = () => {
        const n = list.getChecked().length;
        list.setEnabled(some.getValue());
        some.setLabel("Seçtiklerim" + (some.getValue() ? ` (${n})` : ""));
      };
      every.addListener("changeValue", sync);
      list.addListener("changeChecked", sync);
      sync();
      return { box, list, all: () => every.getValue() };
    }
  }
});
