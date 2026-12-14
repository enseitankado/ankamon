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

/**
 * Ağlar ▸ Hız testi (kullanıcı isteği 2026-12-14, görsel yenileme 2026-12-15). Üstte iki sekme: «Ölçüm» — sunucunun her arabiriminin
 * internet gecikme / indirme / yükleme hızı, canlı kadranlarla (bkz. SpeedDash); «Geçmiş» — önceki ölçümler (backend
 * SpeedTestApi::history). Altta varlıkların ağ etkinliği, Varlıklar tablosundaki «Ağ etkinliği» değeriyle sıralı (bkz. NetActivity).
 * Pencere kaymaz; uzun liste yalnız grafik alanında kayar.
 *
 * Ölçüm arka planda sürer (worker speedtest.py); sürerken durum 0,4 sn'de bir yoklanır, açılışta son sonuç gösterilir. Pencere
 * kapanınca ölçüm durmaz, yalnız yoklama biter. Ağ etkinliği pencere açık kaldıkça (sekme görünürken) 5 sn'de bir tazelenir.
 */
qx.Class.define("ankamon.ui.network.SpeedTestWindow", {
  type: "static",

  statics: {
    POLL_RUNNING_MS: 400,
    ACTIVITY_MS: 5000,
    START_GRACE_MS: 8000,   // «Testi başlat»tan sonra sunucunun «çalışıyor» durumunu yazmasını bekleme üst süresi

    show() {
      const W = ankamon.ui.network.SpeedTestWindow, S = ankamon.ui.network.SpeedDash;
      const win = ankamon.ui.Dialog.window("Hız testi", 820, { maximizable: true });
      win.set({ contentPadding: [8, 10, 10, 10] });
      win.getLayout().setSpacing(6);
      const root = qx.core.Init.getApplication().getRoot().getBounds();
      win.setHeight(Math.max(480, Math.min(660, (root ? root.height : 760) - 60)));

      let selected = null;
      let lastState = { state: "none", results: [] };
      const dash = new S(name => {
        selected = name;
        dash.update(lastState, selected);
      });

      // Sekmeler: Ölçüm | Geçmiş
      const tabs = new qx.ui.tabview.TabView().set({ contentPadding: [6, 4, 4, 4] });
      const measurePage = new qx.ui.tabview.Page("Ölçüm").set({ layout: new qx.ui.layout.Grow() });
      measurePage.add(dash);
      const historyPage = new qx.ui.tabview.Page("Geçmiş").set({ layout: new qx.ui.layout.Grow() });
      const histModel = new qx.ui.table.model.Simple();
      histModel.setColumns(["Tarih", "Arabirim", "Gecikme", "İndirme", "Yükleme", "Durum"]);
      const histTable = new qx.ui.table.Table(histModel).set({ statusBarVisible: false, columnVisibilityButtonVisible: false, rowHeight: 22 });
      [130, 200, 70, 85, 85, 180].forEach((w, c) => histTable.getTableColumnModel().setColumnWidth(c, w));
      historyPage.add(histTable);
      tabs.add(measurePage);
      tabs.add(historyPage);
      win.add(tabs);

      // Ağ etkinliği başlığı + kısa açıklama + grafik (yalnız grafik kayar)
      const title = new qx.ui.basic.Label("").set({ font: "bold", alignY: "middle" });
      const count = new qx.ui.basic.Label("").set({ textColor: "app-muted", alignY: "middle" });
      const more = new qx.ui.form.Button("+10").set({ toolTipText: "Sıralamada sonraki 10 varlığı da göster", padding: [1, 8] });
      const fewer = new qx.ui.form.Button("İlk 10").set({ padding: [1, 8] });
      const head = new qx.ui.container.Composite(new qx.ui.layout.HBox(6));
      head.add(title, { flex: 1 });
      head.add(count);
      head.add(more);
      head.add(fewer);
      win.add(head);
      win.add(new qx.ui.basic.Label(
        "Çubuk, Varlıklar'daki «Ağ etkinliği» değeridir (0–100): sunucunun son ~30 sn'de o cihazdan gördüğü trafiğin en yoğun cihaza oranı. " +
        "Cihazların birbirine göre ne kadar hareketli olduğunu gösterir; internet hızı ya da cihazın toplam trafiği değildir.")
        .set({ rich: true, wrap: true, textColor: "app-muted", font: "small" }));
      const activity = new ankamon.ui.network.NetActivity();
      win.add(activity, { flex: 1 });

      const syncCount = () => {
        const shown = Math.min(activity.getLimit(), activity.total());
        title.setValue(`Ağ etkinliği — en yüksek ${shown || 10} varlık`);
        count.setValue(`${activity.measured()} ölçülen / ${activity.total()} çevrim içi`);
        more.setEnabled(activity.total() > activity.getLimit());
        fewer.setEnabled(activity.getLimit() > 10);
      };
      activity.addListener("changeCount", syncCount);
      more.addListener("execute", () => activity.setLimit(activity.getLimit() + 10));
      fewer.addListener("execute", () => activity.setLimit(10));
      syncCount();

      // Arabirimlerin görünen adları: Ağlar ▸ Yeniden adlandır ile verilen ağ adı (ağın arabirimleri o adı alır).
      let names = {};
      ankamon.io.Api.get("/network").then(res => {
        names = {};
        (res.networks || []).forEach(n => (n.ifaces || []).forEach(i => {
          if (n.name && !names[i]) {
            names[i] = n.name;
          }
        }));
        if (!win.isDisposed()) {
          dash.setNames(names);
          loadHistory();
        }
      }).catch(() => null);

      const fmtRate = v => {
        const p = S.speedParts(v);
        return v === null || v === undefined ? "—" : `${p.text} ${p.unit}`;
      };
      const loadHistory = async () => {
        try {
          const res = await ankamon.io.Api.get("/network/speedtest/history");
          if (win.isDisposed()) {
            return;
          }
          const rows = [];
          (res.history || []).forEach(h => {
            const when = new Date((h.finished || h.started) * 1000).toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" });
            (h.results || []).forEach(r => rows.push([when, dash.label(r.name) + (r.ip ? ` · ${r.ip}` : ""),
              r.ping_ms === null || r.ping_ms === undefined ? "—" : `${Math.round(r.ping_ms)} ms`,
              fmtRate(r.down_mbps), fmtRate(r.up_mbps), r.error ? "✗ " + r.error : (h.interrupted ? "Yarıda kesildi" : "✓ Tamam")]));
          });
          histModel.setData(rows);
          historyPage.setLabel(`Geçmiş (${(res.history || []).length})`);
        } catch (e) {
          // geçmiş okunamadı: sekme boş kalır
        }
      };
      tabs.addListener("changeSelection", e => {
        if (e.getData()[0] === historyPage) {
          loadHistory();
        }
      });

      const start = new qx.ui.form.Button("Testi başlat");
      const close = new qx.ui.form.Button("Kapat");
      let timer = null;
      let busy = false;
      let expectUntil = 0;   // bu ana dek «çalışıyor» durumu beklenir (başlat tıklandı, sunucu henüz yazmadı)
      let wasRunning = false;

      const render = state => {
        lastState = state;
        const running = state.state === "running";
        if (running) {
          expectUntil = 0;
        }
        if (wasRunning && !running) {
          loadHistory();   // biten ölçüm geçmişe eklendi
        }
        wasRunning = running;
        const waiting = !running && Date.now() < expectUntil;
        dash.update(state, selected);
        start.setEnabled(!running && !waiting);
        start.setLabel(running ? "Ölçülüyor…" : (state.state === "none" ? "Testi başlat" : "Yeniden ölç"));
        return running || waiting;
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
          // Geçici bir okuma hatası ölçümü ve yoklamayı bozmasın; sonraki turda yeniden denenir.
        }
        busy = false;
      };
      const watch = () => {
        if (!timer) {
          timer = window.setInterval(poll, W.POLL_RUNNING_MS);
        }
        poll();
      };

      start.addListener("execute", async () => {
        start.setEnabled(false);
        selected = null;
        tabs.setSelection([measurePage]);
        expectUntil = Date.now() + W.START_GRACE_MS;
        try {
          await ankamon.io.Api.post("/network/speedtest", {});
        } catch (e) {
          // Zaten sürüyorsa (başka sekme/kullanıcı başlatmış) hata değil: sürmekte olan ölçüme bağlanılır.
          if (!/zaten/i.test(String(e && e.message || e))) {
            expectUntil = 0;
            ankamon.ui.Dialog.error(e);
          }
        }
        watch();
      });

      // Ağ etkinliği: Varlıklar tablosuyla aynı kaynak (GET /network/devices, bütün ağlar). Sekme arka plandayken yoklanmaz.
      let activityBusy = false;
      const refreshActivity = async () => {
        if (activityBusy || win.isDisposed() || document.hidden) {
          return;
        }
        activityBusy = true;
        try {
          const data = await ankamon.io.Api.get("/network/devices", { network: 0 });
          if (!win.isDisposed()) {
            activity.setDevices(data.devices || []);
          }
        } catch (e) {
          if (!win.isDisposed()) {
            activity.setError("Ağ etkinliği okunamadı: " + (e && e.message || e));
          }
        }
        activityBusy = false;
      };
      const activityTimer = window.setInterval(refreshActivity, W.ACTIVITY_MS);
      const onVisible = () => {
        if (!document.hidden) {
          refreshActivity();
        }
      };
      document.addEventListener("visibilitychange", onVisible);

      close.addListener("execute", () => win.close());
      win.addListener("close", () => {
        window.clearInterval(activityTimer);
        document.removeEventListener("visibilitychange", onVisible);
        if (timer) {
          window.clearInterval(timer);
          timer = null;
        }
      });
      ankamon.ui.Dialog.buttons(win, [start, close]);
      win.open();
      dash.update(lastState, selected);
      watch();
      refreshActivity();
    }
  }
});
