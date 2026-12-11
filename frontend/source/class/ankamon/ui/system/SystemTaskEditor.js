/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Sistem görevinin (veritabanı bakımı, rutin yedek — backend Core\SystemTasks) zamanlaması: açık mı, hangi aralıkla ya da
 * her gün saat kaçta. Yalnız sistem sahibi kaydedebilir (kullanıcı isteği 2026-12-11).
 */
qx.Class.define("ankamon.ui.system.SystemTaskEditor", {
  extend: qx.core.Object,
  type: "static",

  statics: {
    /**
     * @param task {Map} /api/schedules system_tasks satırı
     * @param onSaved {Function}
     */
    open(task, onSaved) {
      const readOnly = !task.editable;
      const esc = qx.bom.String.escape;
      const win = ankamon.ui.Dialog.window(`Sistem görevi — ${task.name}${readOnly ? " (yalnız görüntüleme)" : ""}`, 480);
      win.set({ contentPadding: 10 });
      win.getLayout().setSpacing(8);
      win.add(new qx.ui.basic.Label(esc(task.detail)).set({ rich: true, wrap: true, textColor: "app-muted" }));
      const enabled = new qx.ui.form.CheckBox("Etkin").set({ value: !!task.enabled, enabled: !readOnly });
      win.add(enabled);
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      let every = null;
      let unit = null;
      let time = null;
      if (task.time_of_day) {
        row.add(new qx.ui.basic.Label("Her gün saat"));
        time = new qx.ui.form.TextField(task.time_of_day).set({ width: 70, placeholder: "SS:DD", enabled: !readOnly });
        row.add(time);
      } else {
        const m = task.every_minutes || 60;
        const current = m % 1440 === 0 ? 1440 : m % 60 === 0 ? 60 : 1;
        row.add(new qx.ui.basic.Label("Her"));
        every = new qx.ui.form.TextField(String(m / current)).set({ width: 70, filter: /[0-9]/, enabled: !readOnly });
        row.add(every);
        unit = new qx.ui.form.SelectBox().set({ width: 90, enabled: !readOnly });
        [["dakika", 1], ["saat", 60], ["gün", 1440]].forEach(entry => {
          const item = new qx.ui.form.ListItem(entry[0], null, entry[1]);
          unit.add(item);
          if (entry[1] === current) {
            unit.setSelection([item]);
          }
        });
        row.add(unit);
      }
      win.add(row);
      if (task.kind === "backup") {
        win.add(new qx.ui.basic.Label("Saklanacak yedek sayısı Sistem ▸ Yedekler'den ayarlanır; buradaki zaman oradakiyle aynıdır.")
          .set({ rich: true, wrap: true, textColor: "app-muted", font: "small" }));
      }
      const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignX: "right" }));
      const cancel = new qx.ui.form.Button(readOnly ? "Kapat" : "Vazgeç");
      cancel.addListener("execute", () => win.close());
      bar.add(cancel);
      if (!readOnly) {
        const save = new qx.ui.form.Button("Kaydet");
        save.addListener("execute", async () => {
          const body = { key: task.key, enabled: enabled.getValue() };
          if (time) {
            body.time_of_day = (time.getValue() || "").trim();
          } else {
            const minutes = parseInt(every.getValue(), 10) * unit.getSelection()[0].getModel();
            // Değişmeyen aralık gönderilmez (yalnız açıp kapatmak aralık sınırlarına takılmasın).
            if (minutes !== task.every_minutes) {
              body.every_minutes = minutes || 0;
            }
          }
          save.setEnabled(false);
          try {
            await ankamon.io.Api.put("/schedules/system", body);
            win.close();
            onSaved();
          } catch (e) {
            save.setEnabled(true);
            ankamon.ui.Dialog.error(e);
          }
        });
        bar.add(save);
      }
      win.add(bar);
      win.open();
    }
  }
});
