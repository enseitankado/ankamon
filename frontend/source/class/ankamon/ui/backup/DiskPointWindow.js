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
 * Harici diskte yedekleme noktası penceresi (kullanıcı isteği 2026-12-30): klasör, neler gönderilir, kaç gün saklanır. Yeni nokta yazılıp geri
 * okunarak denenmeden kaydedilmez. Klasör sonradan değişmez (eski kopyalar orada kalırdı); değiştirmek için nokta kaldırılıp yeniden kurulur.
 */
qx.Class.define("ankamon.ui.backup.DiskPointWindow", {
  type: "static",

  statics: {
    DAYS: 30,

    /** @param data {Map} GET /backups/disks @param row {Map} {disk?, point?} @param done {Function} */
    open(data, row, done) {
      if (!row.point && data.phrase !== "var") {   // kilitsiz kopya gönderilmez: önce parola
        ankamon.ui.backup.PhraseWindow.open(false, () => this.__form(data, row, done));
        return;
      }
      this.__form(data, row, done);
    },

    __form(data, { disk, point }, done) {
      const T = ankamon.ui.backup.Text;
      const D = ankamon.ui.Dialog;
      const F = ankamon.util.Format;
      const name = disk ? ankamon.ui.backup.DiskTab.title(disk) : point.name;
      const win = D.window(point ? "Yedekleme noktasını düzenle" : "Yedekleme noktası oluştur", 620);
      win.add(T.label(`<b>${T.esc(name)}</b>` + (point ? ` ▸ ${T.esc(point.folder)}` : "")));
      let folder = null;
      if (!point) {
        const line = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
        folder = new qx.ui.form.TextField(ankamon.ui.backup.FolderBrowser.FOLDER);
        folder.setToolTip(ankamon.ui.ToolTipPolicy.wrapped("Yoksa oluşturulur. İçindeki dosyaları elle silmeyin ya da yeniden adlandırmayın."));
        const browse = T.button("Gözat…", "folder", "Diskteki klasörleri gezip seçin.");
        browse.addListener("execute", () => ankamon.ui.backup.FolderBrowser.open({ tur: "disk", adres: disk.kimlik, ad: name }, { account: () => {}, pick: v => folder.setValue(v.klasor) }));
        line.add(new qx.ui.basic.Label("Klasör:"));
        line.add(folder, { flex: 1 });
        line.add(browse);
        win.add(line);
      }

      win.add(T.label("<b>Neler gönderilsin?</b>"));
      const list = new qx.ui.container.Composite(new qx.ui.layout.VBox(8));
      const boxes = data.contents.map(c => {
        const size = c.adet ? F.bytes(c.boyut) : "şu an boş";
        const box = new qx.ui.form.CheckBox(`${c.ad} <span style="opacity:.7">(${size})</span>`).set({ value: point ? point.contents.includes(c.anahtar) : !c.istege_bagli });
        box.getChildControl("label").setRich(true);
        const cell = new qx.ui.container.Composite(new qx.ui.layout.VBox(1));
        cell.add(box);
        cell.add(T.label(T.esc(c.aciklama), { textColor: "app-muted", marginLeft: 24 }));
        list.add(cell);
        box.addListener("changeValue", () => sync());
        return { box, content: c };
      });
      // Kaydırma kutusunun kendi yüksekliği olmaz: içerik kadar, en çok 330 px.
      win.add(new qx.ui.container.Scroll(list).set({ height: Math.min(330, data.contents.length * 58 + 8), minHeight: 120 }), { flex: 1 });

      const keep = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      const days = new qx.ui.form.Spinner(3, point ? point.keep_days : this.DAYS, 3650).set({ width: 76 });
      keep.add(new qx.ui.basic.Label("Diskte saklanan: son"));
      keep.add(days);
      keep.add(new qx.ui.basic.Label("gün"));
      win.add(keep);
      win.add(T.label("Ankamon'dan silinen bir dosya diskte bu kadar gün daha durur.", { textColor: "app-muted" }));
      const paused = point ? new qx.ui.form.CheckBox("Göndermeyi durdur").set({ value: point.paused, toolTip: ankamon.ui.ToolTipPolicy.wrapped("Diskteki yedekler yerinde kalır; yenisi gönderilmez.") }) : null;
      if (paused) {
        win.add(paused);
      }
      const room = T.label("");
      win.add(room);
      const status = T.errorLine();
      win.add(status);

      const save = T.button(point ? "Kaydet" : "Dene ve oluştur", "check", point ? null : "Diske bir deneme dosyası yazıp geri okur; başarırsa kaydeder ve göndermeye başlar.");
      const cancel = T.button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      const remove = point ? T.button("Noktayı kaldır…", "trash") : null;
      const buttons = [remove, cancel, save].filter(Boolean);
      const sync = () => {
        const picked = boxes.filter(b => b.box.getValue());
        const need = picked.reduce((sum, b) => sum + b.content.boyut, 0);
        const free = disk && disk.bos;
        const tight = !point && free && need > free * 0.9;
        const fat = disk && disk.bicim === "FAT32" && picked.length ? " FAT32 biçimli disk 4 GB'tan büyük dosya alamaz." : "";
        room.set({ textColor: tight ? "app-warn" : "app-muted",
          value: `Seçilenler şu an ${F.bytes(need)}${free ? `, diskte ${F.bytes(free)} boş` : ""}.${tight ? " Yer yetmeyebilir." : ""}${fat}` });
        save.setEnabled(picked.length > 0);
      };
      sync();
      save.addListener("execute", async () => {
        const body = { contents: boxes.filter(b => b.box.getValue()).map(b => b.content.anahtar), days: days.getValue() };
        const ok = await T.busy(buttons, status, point ? "Kaydediliyor…" : "Disk açılıyor, deneme dosyası yazılıp geri okunuyor…", () => (point
          ? ankamon.io.Api.put(`/backups/disks/${point.id}`, Object.assign(body, { paused: paused.getValue() }))
          : ankamon.io.Api.post("/backups/disks", Object.assign(body, { disk: disk.kimlik, folder: folder.getValue() || "" }))));
        if (ok === undefined) {
          return;
        }
        win.close();
        ankamon.ui.Toast.show(point ? "Kaydedildi." : "Yedekleme noktası oluşturuldu. İlk gönderim başladı; disk takılı kaldıkça kendiliğinden sürer.", { ms: point ? 4000 : 12000 });
        done();
      });
      if (remove) {
        remove.addListener("execute", () => this.__remove(point, name, () => {
          win.close();
          done();
        }));
      }
      D.buttons(win, buttons);
      ankamon.ui.WindowEnterSave.attach(win, save);
      win.open();
    },

    /** Noktayı kaldırma: diskteki kopyalar kalabilir ya da silinebilir. */
    __remove(point, name, done) {
      const T = ankamon.ui.backup.Text;
      const D = ankamon.ui.Dialog;
      const win = D.window("Noktayı kaldır", 480);
      win.add(T.label(`<b>${T.esc(name)}</b> diskine artık yedek gönderilmeyecek.`));
      const wipe = new qx.ui.form.CheckBox("Diskteki yedekler de silinsin (geri alınamaz)");
      win.add(wipe);
      const form = new ankamon.ui.Form();
      const password = form.password("password", "ankamon parolanız");
      win.add(form.set({ visibility: "excluded" }));
      wipe.addListener("changeValue", e => form.setVisibility(e.getData() ? "visible" : "excluded"));
      const status = T.errorLine();
      win.add(status);
      const go = T.button("Kaldır", "trash");
      const cancel = T.button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      go.addListener("execute", async () => {
        if (await T.busy([go, cancel], status, wipe.getValue() ? "Diskteki yedekler siliniyor…" : "Kaldırılıyor…",
          () => ankamon.io.Api.del(`/backups/disks/${point.id}`, { wipe: wipe.getValue(), password: password.getValue() || "" })) !== undefined) {
          win.close();
          done();
        }
      });
      D.buttons(win, [cancel, go]);
      win.open();
    }
  }
});
