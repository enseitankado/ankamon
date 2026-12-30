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
 * Harici diskteki yedekler (kullanıcı isteği 2026-12-30): dönülebilecek yedek noktaları ve öteki dosyalar. Nokta bu bilgisayara getirilip
 * Geri dön'ün onayına düşer; öteki dosyaların Ankamon'da olmayanları geri konur. Diskten silmek parola ister.
 */
qx.Class.define("ankamon.ui.backup.DiskInventoryWindow", {
  type: "static",

  statics: {
    /** @param page {ankamon.page.Backups} @param point {Map} */
    open(page, point) {
      const T = ankamon.ui.backup.Text;
      const D = ankamon.ui.Dialog;
      const F = ankamon.util.Format;
      const win = D.window("Diskteki yedekler", 780, { maximizable: true });
      const intro = T.label(`<b>${T.esc(point.name)}</b> ▸ ${T.esc(point.folder)}`);
      win.add(intro);
      const table = page._createTable([
        { id: "name", label: "Yedek" },
        { id: "kind", label: "Tür", width: 125, choices: true },
        { id: "count", label: "Dosya", width: 65 },
        { id: "size", label: "Boyut", width: 90 },
        { id: "at", label: "En yenisi", width: 135 }
      ], { prefsKey: "backups.disk.columns" }).set({ height: 300 });
      win.add(table, { flex: 1 });
      const status = T.errorLine();
      win.add(status);
      let rows = [];
      let gone = false;
      win.addListener("close", () => {
        gone = true;
      });
      const back = T.button("Geri dön…", "undo", "Seçili yedeği bu bilgisayara getirir ve denetler; geri dönmeden önce ne döneceği sorulur.");
      const put = T.button("Geri koy…", "download", "Ankamon'da olmayan dosyaları diskten geri koyar; var olanlara dokunmaz.");
      const drop = T.button("Sil…", "trash", "Seçileni diskten siler.");
      const close = T.button("Kapat");
      close.addListener("execute", () => win.close());
      const actions = [back, put, drop];
      const chosen = () => {
        let row = null;
        table.getSelectionModel().iterateSelection(i => {
          row = row || rows[table.getTableModel().getValue(0, i)];
        });
        return row;
      };
      const sync = () => {
        const row = chosen();
        back.setEnabled(!!row && !!row.stamp);
        put.setEnabled(!!row && !!row.key && row.puttable && row.count > 0);
        drop.setEnabled(!!row);
      };
      table.getSelectionModel().addListener("changeSelection", sync);
      sync();

      const show = data => {
        rows = data.noktalar.map(n => ({ stamp: n.damga, set: data.set, name: `Yedek noktası ${T.stamp(n.damga)}`, kind: "Geri dönülebilir", count: "", size: n.boyut, at: T.stamp(n.damga) }))
          .concat(data.icerik.map(c => ({ key: c.anahtar, name: c.ad, kind: "Dosyalar", count: c.adet, size: c.boyut, at: c.son ? T.date(c.son) : "—", puttable: c.geri_konur })));
        table.getTableModel().setData(rows.map((r, i) => [i, r.name, r.kind, r.count, F.bytes(r.size), r.at]));
        intro.setValue(`<b>${T.esc(data.yer)}</b>` + (data.kilitli ? `<br>${data.kilitli} klasör önceki kurtarma parolasıyla kilitli; Geri dön ▸ «Kopya yerinden al»da o parolayla açılır.` : ""));
        if (!rows.length) {
          status.set({ textColor: "app-muted", value: "Bu diskte henüz yedek yok.", visibility: "visible" });
        }
        sync();
      };
      const work = async (message, run) => {
        const result = await T.busy(actions, status, message, run, false);
        if (!gone) {
          sync();
        }
        return gone ? undefined : result;
      };

      back.addListener("execute", async () => {
        const row = chosen();
        const target = { tur: "disk", adres: point.disk_id, klasor: point.folder };
        const ok = await work("Getiriliyor…", async () => {
          await ankamon.io.Api.post("/restore/fetch", { set: row.set, stamp: row.stamp, target });
          await ankamon.ui.backup.SourceWindow.wait(row.stamp,
            percent => !gone && status.set({ textColor: "app-muted", value: `${ankamon.ui.JobSpinner.html()} Getiriliyor… %${percent}`, visibility: "visible" }), () => gone);
          return true;
        });
        if (ok) {
          win.close();
          page.restoreFetched_(row.stamp);
        }
      });
      put.addListener("execute", async () => {
        const row = chosen();
        if (!await D.confirm(`<b>${T.esc(row.name)}</b>: bu bilgisayarda olmayan dosyalar diskten geri konacak. Var olanlar değişmez.`, "Geri koy")) {
          return;
        }
        const r = await work("Dosyalar geri konuyor…", () => ankamon.io.Api.post(`/backups/disks/${point.id}/put-back`, { content: row.key }));
        if (r) {
          status.set({ textColor: "app-ok", visibility: "visible", value: r.adet ? `${r.adet} dosya geri kondu (${F.bytes(r.boyut)}).` : "Eksik dosya yok; hepsi zaten bu bilgisayarda." });
        }
      });
      drop.addListener("execute", () => {
        const row = chosen();
        this.__password(`<b>${T.esc(row.name)}</b> (${F.bytes(row.size)}) diskten silinecek. Bu işlem geri alınamaz.`, async password => {
          const data = await ankamon.io.Api.del(`/backups/disks/${point.id}/inventory`, Object.assign({ password }, row.stamp ? { stamp: row.stamp } : { content: row.key }));
          if (!gone) {
            show(data);
          }
        });
      });
      D.buttons(win, [back, put, drop, close]);
      win.open();
      work("Disk okunuyor…", () => ankamon.io.Api.get(`/backups/disks/${point.id}/inventory`)).then(data => data && show(data));
    },

    __password(text, run) {
      const T = ankamon.ui.backup.Text;
      const D = ankamon.ui.Dialog;
      const win = D.window("Diskten sil", 460);
      win.add(T.label(text));
      const form = new ankamon.ui.Form();
      const password = form.password("password", "ankamon parolanız");
      win.add(form);
      const status = T.errorLine();
      win.add(status);
      const go = T.button("Sil", "trash");
      const cancel = T.button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      go.addListener("execute", async () => {
        if (await T.busy([go, cancel], status, "Siliniyor…", () => run(password.getValue() || "").then(() => true)) !== undefined) {
          win.close();
        }
      });
      D.buttons(win, [cancel, go]);
      ankamon.ui.WindowEnterSave.attach(win, go);
      ankamon.ui.WindowFocus.first(win, password).open();
    }
  }
});
