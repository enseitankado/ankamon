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
 * Harici diskin dosyaları (kullanıcı isteği 2026-12-30): klasörler ve boyutları, en büyük en üstte. Yalnız bakmak içindir; diskteki kişisel
 * dosyalara dokunulmaz.
 */
qx.Class.define("ankamon.ui.backup.DiskFilesWindow", {
  extend: qx.core.Object,

  statics: {
    /** @param page {ankamon.page.Backups} @param disk {Map} @param folder {String?} yedekleme noktasının klasörü */
    open(page, disk, folder) {
      return new ankamon.ui.backup.DiskFilesWindow(page, disk, folder);
    }
  },

  construct(page, disk, folder) {
    super();
    this.__disk = disk;
    this.__own = folder || "";
    const T = ankamon.ui.backup.Text;
    const D = ankamon.ui.Dialog;
    const win = this.__win = D.window("Diskteki dosyalar", 680, { maximizable: true });
    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    this.__up = T.button("Yukarı", "arrowUp", "Bir üst klasör");
    this.__up.addListener("execute", () => this.__load(this.__path.split("/").slice(0, -1).join("/")));
    bar.add(this.__up);
    this.__where = T.label("", { alignY: "middle", selectable: true });
    bar.add(this.__where, { flex: 1 });
    if (folder) {
      const own = T.button("Ankamon klasörü", "archive", "Yedeklerin durduğu klasör");
      own.addListener("execute", () => this.__load(this.__own));
      bar.add(own);
    }
    win.add(bar);
    this.__table = page._createTable([
      { id: "name", label: "Ad" },
      { id: "size", label: "Boyut", width: 110 },
      { id: "share", label: "Diskteki payı", width: 110 },
      { id: "at", label: "Değişme", width: 150 }
    ], { prefsKey: "backups.diskfiles.columns" }).set({ height: 360 });
    this.__table.addListener("cellDbltap", () => this.__enter());
    this.__table.addListener("keypress", e => {
      if (e.getKeyIdentifier() === "Enter") {
        this.__enter();
      } else if (e.getKeyIdentifier() === "Backspace" && this.__path) {
        this.__up.execute();
      }
    });
    win.add(this.__table, { flex: 1 });
    this.__note = T.label("", { textColor: "app-muted" });
    win.add(this.__note);
    const close = T.button("Kapat");
    close.addListener("execute", () => win.close());
    D.buttons(win, [close]);
    win.addListener("close", () => {
      this.__gone = true;
    });
    win.open();
    this.__load("");
  },

  members: {
    __win: null,
    __disk: null,
    __own: "",
    __up: null,
    __where: null,
    __table: null,
    __note: null,
    __path: "",
    __items: [],
    __gone: false,
    __seq: 0,

    async __load(path) {
      const T = ankamon.ui.backup.Text;
      const F = ankamon.util.Format;
      const seq = ++this.__seq;
      this.__note.set({ textColor: "app-muted", value: `${ankamon.ui.JobSpinner.html()} Klasör okunuyor, boyutlar hesaplanıyor…` });
      this.__up.setEnabled(false);
      let data;
      try {
        data = await ankamon.io.Api.get(`/backups/disks/files?${new URLSearchParams({ disk: this.__disk.kimlik, path })}`);
      } catch (e) {
        if (!this.__gone && seq === this.__seq) {
          this.__note.set({ textColor: "error", value: T.esc(e.message) });
          this.__up.setEnabled(!!this.__path);
        }
        return;
      }
      if (this.__gone || seq !== this.__seq) {
        return;
      }
      this.__path = data.yol;
      this.__items = data.ogeler.sort((a, b) => (b.boyut || 0) - (a.boyut || 0));
      this.__where.setValue(`<b>${T.esc(ankamon.ui.backup.DiskTab.title(this.__disk))}</b>${data.yol ? ` ▸ ${T.esc(data.yol.split("/").join(" ▸ "))}` : ""}`);
      this.__table.getSelectionModel().resetSelection();
      this.__table.getTableModel().setData(this.__items.map((o, i) => [i, (o.klasor ? "📁 " : "") + o.ad,
        o.boyut === null ? "?" : (o.tam ? "" : "> ") + F.bytes(o.boyut), o.boyut === null ? "" : `%${(o.boyut * 100 / data.toplam).toLocaleString("tr-TR", { maximumFractionDigits: 1 })}`, T.date(o.zaman)]));
      this.__up.setEnabled(!!data.yol);
      const partial = this.__items.some(o => !o.tam);
      this.__note.setValue(`${this.__items.length ? `${this.__items.length} öğe` : "Klasör boş"} · disk ${F.bytes(data.toplam)}, ${F.bytes(data.bos)} boş` +
        (data.fazla ? " · çok fazla öğe var, hepsi gösterilmiyor" : "") + (partial ? "<br>«>» ya da «?» yazan klasörler çok büyük; boyutu tam hesaplanmadı." : ""));
    },

    __enter() {
      const row = this.__table.getFocusedRow();
      const item = row === null ? null : this.__items[this.__table.getTableModel().getValue(0, row)];
      if (item && item.klasor) {
        this.__load(this.__path ? `${this.__path}/${item.ad}` : item.ad);
      }
    }
  }
});
