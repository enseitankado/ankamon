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
 * Kopya yerinden al (kullanıcı isteği 2026-12-29): başka yerdeki kopyaları listeler ve seçileni bu bilgisayara getirir. Kopya yeri kayıtlıysa
 * hemen listelenir; yeni bilgisayarda adres, hesap ve kurtarma parolası sorulur.
 */
qx.Class.define("ankamon.ui.backup.SourceWindow", {
  type: "static",

  statics: {
    /** @param page {ankamon.page.Base} @param restore {Map} @param fetched {Function} (damga, parola) */
    open(page, restore, fetched) {
      const T = ankamon.ui.backup.Text;
      const D = ankamon.ui.Dialog;
      const known = !!restore.hedef && (restore.parola || {}).durum === "var";
      const win = D.window("Kopya yerinden al", 600);
      const intro = T.label(known ? `<b>${T.esc(restore.hedef.yer)}</b>` : "Eski Ankamon'un yedek kopyalarının durduğu yeri ve kurtarma parolasını yazın.");
      win.add(intro);
      const target = known ? null : new ankamon.ui.backup.TargetForm(null);
      if (!known) {
        win.add(target);
      }
      const secret = known ? null : target.password("phrase", "Kurtarma parolası", "Kopyalandığında geçerli olan parola (kurtarma kartında yazar).");
      const table = page._createTable([
        { id: "at", label: "Yedek", width: 150 },
        { id: "contents", label: "İçindekiler" },
        { id: "size", label: "Boyut", width: 90 },
        { id: "version", label: "Ankamon sürümü", width: 120 }
      ]).set({ height: 210, visibility: known ? "visible" : "excluded" });
      win.add(table, { flex: 1 });
      const status = T.errorLine();
      win.add(status);
      const list = T.button("Listele", "search").set({ visibility: known ? "excluded" : "visible" });
      const take = T.button("Getir", "download", "Seçili kopyayı bu bilgisayara getirir ve denetler; hemen geri dönülmez.").set({ enabled: false, visibility: known ? "visible" : "excluded" });
      const cancel = T.button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      let gone = false;
      win.addListener("close", () => {
        gone = true;
      });
      let found = [];
      const source = () => (known ? {} : { target: target.values(), phrase: secret.getValue() || "" });
      const chosen = () => {
        let row = null;
        table.getSelectionModel().iterateSelection(i => {
          row = row || found[table.getTableModel().getValue(0, i)];
        });
        return row;
      };
      table.getSelectionModel().addListener("changeSelection", () => take.setEnabled(!!chosen()));

      const browse = async () => {
        const res = await T.busy([list, take], status, "Kopyalar listeleniyor…", () => ankamon.io.Api.post("/restore/browse", source()), false);
        if (res === undefined || gone) {
          return;
        }
        found = res.noktalar;
        table.getTableModel().setData(found.map((n, i) => [i, T.stamp(n.damga), T.contents(n.satirlar), ankamon.util.Format.bytes(n.boyut), n.surum || ""]));
        [table, take].forEach(w => w.show());
        intro.setValue(`<b>${T.esc(res.yer)}</b>` + (res.daha_yeni_vardi ? `<br><span style="color:${ankamon.theme.SemanticColor.status("warn")}">` +
          `Buraya daha yeni bir kopya (${T.stamp(res.daha_yeni_vardi)}) gönderilmişti; şu an listede yok.</span>` : "") +
          (res.kilitli ? `<br>${res.kilitli} kopya başka bir parolayla kilitli; listelenmedi.` : ""));
        if (!found.length) {
          status.set({ textColor: "app-muted", value: "Bu klasörde yedek kopyası yok.", visibility: "visible" });
        } else {
          table.getSelectionModel().setSelectionInterval(0, 0);
        }
      };
      list.addListener("execute", browse);
      take.addListener("execute", async () => {
        const row = chosen();
        const from = source();
        const ok = await T.busy([list, take], status, "Getiriliyor…", async () => {
          await ankamon.io.Api.post("/restore/fetch", Object.assign({ set: row.set, stamp: row.damga }, from));
          await this.wait(row.damga, percent => !gone && status.set({ textColor: "app-muted", value: `${ankamon.ui.JobSpinner.html()} Getiriliyor… %${percent}`, visibility: "visible" }), () => gone);
          return true;
        }, false);   // getirme sürerken pencere kapatılabilir; gelen yedek listede görünür
        if (ok && !gone) {
          win.close();
          fetched(row.damga, from.phrase || null);
        }
      });
      D.buttons(win, [cancel, list, take]);
      if (!known) {
        ankamon.ui.WindowEnterSave.attach(win, list);
        win.setUserData("escDirty", () => {
          const v = target.values();
          return !gone && !!(v.adres || v.kullanici || v.parola || secret.getValue());
        });
      }
      win.open();
      if (known) {
        browse();
      }
    },

    /** Getirmenin bitmesini bekler; hatada Error. @param stopped {Function} true → beklemeyi bırak */
    async wait(stamp, progress, stopped) {
      for (let first = true; !stopped(); first = false) {
        await new Promise(resolve => setTimeout(resolve, first ? 700 : 2000));
        const g = (await ankamon.io.Api.get("/backups")).restore.getirme || {};
        if (g.damga === stamp && g.hata) {
          throw new Error(g.hata);
        }
        if (g.damga === stamp && g.tamam) {
          return;
        }
        progress(g.damga === stamp ? g.yuzde || 0 : 0);
      }
    }
  }
});
