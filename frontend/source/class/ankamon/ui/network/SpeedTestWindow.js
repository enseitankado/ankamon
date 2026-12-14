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
 * Ağlar ▸ Hız testi (kullanıcı isteği 2026-12-14): sunucunun bütün arabirimlerinin L2 bağlantı hızı ile internet gecikme /
 * indirme / yükleme hızı tek tabloda. Ölçüm arka planda sürer (bkz. backend SpeedTestApi, worker speedtest.py); pencere durumu
 * 1,5 sn'de bir yoklar, açılışta son sonucu gösterir. Pencere kapanınca ölçüm durmaz, yalnız yoklama biter.
 */
qx.Class.define("ankamon.ui.network.SpeedTestWindow", {
  type: "static",

  statics: {
    KIND: { wired: "Kablolu", wireless: "Kablosuz", virtual: "Sanal" },

    /** 94,3 Mb/s · 1,2 Gb/s; boş değer "—". */
    rate(mbps) {
      if (mbps === null || mbps === undefined) {
        return "—";
      }
      const fmt = n => n.toFixed(n >= 100 ? 0 : 1).replace(".", ",");
      return mbps >= 1000 ? `${fmt(mbps / 1000)} Gb/s` : `${fmt(mbps)} Mb/s`;
    },

    /** Bağlantı (L2) sütunu: hız + dupleks ("1,0 Gb/s · tam"); bağlantı yoksa "Bağlı değil". */
    link(r) {
      if (!r.carrier) {
        return r.up ? "Bağlı değil" : "Kapalı";
      }
      const duplex = r.duplex === "full" ? " · tam" : (r.duplex === "half" ? " · yarım" : "");
      return r.link_mbps ? this.rate(r.link_mbps) + duplex : "Hız bilinmiyor";
    },

    row(r) {
      const best = Math.max(r.down_mbps || 0, r.up_mbps || 0);
      // Kullanım: internet hızının bağlantı hızına oranı — düşükse darboğaz kartın değil, yukarı hattın ya da filtrenin.
      const use = r.link_mbps && best ? `%${Math.min(100, Math.round(100 * best / r.link_mbps))}` : "—";
      return [r.name + (r.ip ? ` (${r.ip})` : ""), this.KIND[r.kind] || r.kind, this.link(r),
        r.ping_ms === null || r.ping_ms === undefined ? "—" : `${String(r.ping_ms).replace(".", ",")} ms`,
        this.rate(r.down_mbps), this.rate(r.up_mbps), use, r.error ? "✗ " + r.error : "✓ Tamam"];
    },

    show() {
      const win = ankamon.ui.Dialog.window("Hız testi", 1040);
      const intro = new qx.ui.basic.Label(
        "Sunucunun her ağ arabirimi için, o arabirimden internete çıkış hızı ölçülür (arabirim sırayla, her biri ~15 sn). " +
        "Bağlantı sütunu kartın kablo/Wi-Fi hızıdır; Kullanım, ölçülen hızın ona oranıdır.").set({ rich: true, wrap: true, textColor: "app-muted" });
      win.add(intro);

      const model = new qx.ui.table.model.Simple();
      model.setColumns(["Arabirim", "Tür", "Bağlantı (L2)", "Gecikme", "İndirme", "Yükleme", "Kullanım", "Durum"]);
      const table = new qx.ui.table.Table(model).set({ height: 220, statusBarVisible: false, columnVisibilityButtonVisible: false });
      [170, 75, 120, 75, 95, 95, 70, 320].forEach((width, col) => table.getTableColumnModel().setColumnWidth(col, width));
      win.add(table, { flex: 1 });

      const status = new qx.ui.basic.Label("").set({ rich: true, wrap: true });
      win.add(status);

      const start = new qx.ui.form.Button("Testi başlat");
      const close = new qx.ui.form.Button("Kapat");
      let timer = null;
      let busy = false;

      const render = state => {
        model.setData((state.results || []).map(r => this.row(r)));
        const running = state.state === "running";
        start.setEnabled(!running);
        start.setLabel(state.state === "none" ? "Testi başlat" : "Yeniden ölç");
        if (running) {
          const doneCount = (state.results || []).length;
          status.setValue(`<b>Ölçülüyor</b> — ${qx.bom.String.escape(state.current || "")}: ${qx.bom.String.escape(state.phase || "")} ` +
            `(${Math.min(doneCount + 1, state.total)}/${state.total})`);
        } else if (state.state === "done") {
          const when = new Date((state.finished || state.started) * 1000).toLocaleString("tr-TR");
          status.setValue(state.interrupted ? "Ölçüm yarıda kesildi (süreç durdu); yukarıda yalnız tamamlananlar var."
            : `Son ölçüm: ${when}. Ölçüm sunucudan yapılır; okuldaki filtre ve hat tüm arabirimleri paylaşılan ortak hatta sınırlayabilir.`);
        } else {
          status.setValue("Henüz ölçüm yapılmadı. «Testi başlat» ile bütün arabirimler ölçülür.");
        }
        return running;
      };

      const poll = async () => {
        if (busy || win.isDisposed()) {
          return;
        }
        busy = true;
        try {
          const state = await ankamon.io.Api.get("/network/speedtest");
          if (!win.isDisposed() && !render(state) && timer) {
            window.clearInterval(timer);
            timer = null;
          }
        } catch (e) {
          status.setValue("Durum okunamadı: " + qx.bom.String.escape(e.message || String(e)));
        }
        busy = false;
      };
      const watch = () => {
        if (!timer) {
          timer = window.setInterval(poll, 1500);
        }
        poll();
      };

      start.addListener("execute", async () => {
        start.setEnabled(false);
        try {
          await ankamon.io.Api.post("/network/speedtest", {});
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        }
        watch();
      });
      close.addListener("execute", () => win.close());
      win.addListener("close", () => {
        if (timer) {
          window.clearInterval(timer);
          timer = null;
        }
      });
      ankamon.ui.Dialog.buttons(win, [start, close]);
      win.open();
      watch();
    }
  }
});
