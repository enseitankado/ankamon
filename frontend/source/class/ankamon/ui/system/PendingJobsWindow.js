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
 * Profil menüsü ▸ "Bekleyen görevlerim": kullanıcının bıraktığı, varlıklar ilk kez çevrim içi olunca bir kez çalışacak görevler
 * (DeviceOps.scheduleOfflineOffer; GET/DELETE /api/schedules/mine). Zamanlanmış görevler sekmesini görme yetkisi olmayan kullanıcı
 * bıraktığı görevi buradan görür ve iptal eder (yetki denetimi 2026-12-24: önceden ne görebiliyor ne de silebiliyordu).
 */
qx.Class.define("ankamon.ui.system.PendingJobsWindow", {
  type: "static",

  statics: {
    open() {
      const win = ankamon.ui.Dialog.window("Bekleyen görevlerim", 620, { maximizable: true }).set({ height: 420 });
      win.add(new qx.ui.basic.Label("Bu görevler, varlıklar ilk kez çevrim içi olduğunda bir kez çalışır; hepsinde çalışınca kendiliğinden silinir.")
        .set({ rich: true, wrap: true, textColor: "app-muted" }));
      const list = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
      const scroll = new qx.ui.container.Scroll();
      scroll.add(list);
      win.add(scroll, { flex: 1 });
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [close]);
      win.open();
      this.__load(list);
    },

    async __load(list) {
      let rows;
      try {
        rows = (await ankamon.io.Api.get("/schedules/mine")).schedules;
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      if (list.isDisposed()) {
        return;
      }
      list.removeAll().forEach(child => child.destroy());
      if (!rows.length) {
        list.add(new qx.ui.basic.Label("Bekleyen göreviniz yok.").set({ textColor: "app-muted" }));
        return;
      }
      rows.forEach(row => list.add(this.__row(row, list)));
    },

    __row(row, list) {
      const esc = qx.bom.String.escape;
      const line = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      const names = String(row.waiting_names || "");
      line.add(new qx.ui.basic.Label(`<b>${esc(row.name)}</b><br><small>${ankamon.util.Format.dateTime(row.created_at * 1000)} · ` +
        `${row.waiting} varlık bekleniyor${names ? ": " + esc(names.length > 160 ? names.slice(0, 160) + "…" : names) : ""}` +
        `${row.enabled ? "" : " · durdurulmuş"}</small>`).set({ rich: true, wrap: true }), { flex: 1 });
      const remove = new qx.ui.form.Button(`${ankamon.ui.Shell.ICON.delete} İptal et`).set({ allowGrowY: false });
      remove.addListener("execute", async () => {
        if (!(await ankamon.ui.Dialog.confirm(`<b>${esc(row.name)}</b> iptal edilsin mi? Bekleyen varlıklarda çalışmaz.`, "İptal et",
          { cancelLabel: "Vazgeç" }))) {
          return;
        }
        try {
          await ankamon.io.Api.del("/schedules/mine/" + row.id);
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        }
        this.__load(list);
      });
      line.add(remove);
      return line;
    }
  }
});
