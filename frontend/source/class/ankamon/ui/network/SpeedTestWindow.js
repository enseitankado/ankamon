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
 * Ağlar ▸ Hız testi (kullanıcı isteği 2026-12-14, görsel yenileme 2026-12-15). İki sekme:
 *  - «Ölçüm»: sunucunun her arabiriminin internet gecikme / indirme / yükleme hızı, canlı kadranlarla (bkz. SpeedDash; arabirimler
 *    gecikme kadranının solunda) ve altında ağ etkinliği — Varlıklar'daki «Ağ etkinliği» değerinin ölçüm süresince ortalaması
 *    (bkz. NetActivity). Pencere büyüdükçe artan yükseklik ağ etkinliği listesine gider; yalnız o liste kayar.
 *  - «Geçmiş»: önceki ölçümlerin dikey sütun grafiği (bkz. SpeedHistory, backend SpeedTestApi::history).
 *
 * Ölçüm arka planda sürer (worker speedtest.py); sürerken durum 0,4 sn'de bir, ağ etkinliği 3 sn'de bir yoklanır. Ölçüm yokken
 * ağ etkinliği yoklanmaz (son ölçümün kayıtlı sonucu gösterilir). Pencere kapanınca ölçüm durmaz, yalnız yoklama biter.
 */
qx.Class.define("ankamon.ui.network.SpeedTestWindow", {
  type: "static",

  statics: {
    POLL_RUNNING_MS: 400,
    ACTIVITY_MS: 3000,
    START_GRACE_MS: 8000,   // «Testi başlat»tan sonra sunucunun «çalışıyor» durumunu yazmasını bekleme üst süresi

    show() {
      const W = ankamon.ui.network.SpeedTestWindow, S = ankamon.ui.network.SpeedDash;
      const win = ankamon.ui.Dialog.window("Hız testi", 820, { maximizable: true });
      win.set({ contentPadding: [8, 10, 10, 10] });
      win.getLayout().setSpacing(6);
      const root = qx.core.Init.getApplication().getRoot().getBounds();
      win.setHeight(Math.max(480, Math.min(640, (root ? root.height : 760) - 60)));

      let selected = null;
      let lastState = { state: "none", results: [] };
      const dash = new S(name => {
        selected = name;
        dash.update(lastState, selected);
      });

      // ---- Ölçüm sekmesi: kadranlar + ağ etkinliği
      const activity = new ankamon.ui.network.NetActivity();
      const title = new qx.ui.basic.Label("Ağ etkinliği").set({ font: "bold", alignY: "middle" });
      const count = new qx.ui.basic.Label("").set({ textColor: "app-muted", alignY: "middle" });
      const more = new qx.ui.form.Button("+10").set({ toolTipText: "Sıralamada sonraki 10 varlığı da göster", padding: [1, 8] });
      const fewer = new qx.ui.form.Button("İlk 10").set({ padding: [1, 8] });
      const head = new qx.ui.container.Composite(new qx.ui.layout.HBox(6));
      head.add(title, { flex: 1 });
      head.add(count);
      head.add(more);
      head.add(fewer);
      const note = new qx.ui.basic.Label("Çubuklar ağ etkinliği değeridir, kullanılan trafiği yansıtmaz. " +
        "Cihazların birbirine göre ağ trafiği açısından ne kadar hareketli olduğunu gösterir.").set({ rich: true, wrap: true, textColor: "app-muted", font: "small" });

      const measurePage = new qx.ui.tabview.Page("Ölçüm").set({ layout: new qx.ui.layout.VBox(4) });
      measurePage.add(dash);
      measurePage.add(head);
      measurePage.add(note);
      measurePage.add(activity, { flex: 1 });

      // ---- Geçmiş sekmesi
      const history = new ankamon.ui.network.SpeedHistory();
      const historyPage = new qx.ui.tabview.Page("Geçmiş").set({ layout: new qx.ui.layout.Grow() });
      historyPage.add(history);

      const tabs = new qx.ui.tabview.TabView().set({ contentPadding: [6, 4, 4, 4] });
      tabs.add(measurePage);
      tabs.add(historyPage);
      win.add(tabs, { flex: 1 });

      let snapshotLabel = "";
      let collecting = false;   // ölçüm sürüyor, ağ etkinliği toplanıyor
      const syncCount = () => {
        const shown = Math.min(activity.getLimit(), activity.total());
        title.setValue(collecting ? "Ağ etkinliği — ölçüm süresince ortalama (toplanıyor)" : `Ağ etkinliği — ${snapshotLabel || "ölçüm süresince ortalama"}`);
        count.setValue(activity.total() ? `${shown} / ${activity.total()} varlık` : "");
        more.setEnabled(activity.total() > activity.getLimit());
        fewer.setEnabled(activity.getLimit() > 10);
      };
      activity.addListener("changeCount", syncCount);
      more.addListener("execute", () => activity.setLimit(activity.getLimit() + 10));
      fewer.addListener("execute", () => activity.setLimit(10));

      // Arabirimlerin görünen adları: Ağlar ▸ Yeniden adlandır ile verilen ağ adı (ağın arabirimleri o adı alır).
      let historyList = [];
      ankamon.io.Api.get("/network").then(res => {
        const names = {};
        (res.networks || []).forEach(n => (n.ifaces || []).forEach(i => {
          if (n.name && !names[i]) {
            names[i] = n.name;
          }
        }));
        if (!win.isDisposed()) {
          dash.setNames(names);
          history.setHistory(historyList, n => dash.label(n));
        }
      }).catch(() => null);

      const loadHistory = async () => {
        try {
          const res = await ankamon.io.Api.get("/network/speedtest/history");
          if (win.isDisposed()) {
            return;
          }
          historyList = res.history || [];
          history.setHistory(historyList, n => dash.label(n));
          historyPage.setLabel(`Geçmiş (${historyList.length})`);
          const last = historyList[0];
          if (last && !collecting) {
            snapshotLabel = "son ölçüm süresince ortalama (" +
              new Date((last.finished || last.started) * 1000).toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" }) + ")";
            activity.setSnapshot(last.activity || null);
            syncCount();
          }
        } catch (e) {
          // geçmiş okunamadı: grafik boş kalır
        }
      };

      // ---- Ağ etkinliği yalnız ölçüm sürerken toplanır (Varlıklar ile aynı kaynak: GET /network/devices)
      let collectStarted = 0;
      let activityTimer = null;
      let activityBusy = false;
      const pullActivity = async () => {
        if (activityBusy || win.isDisposed()) {
          return;
        }
        activityBusy = true;
        try {
          const data = await ankamon.io.Api.get("/network/devices", { network: 0 });
          if (!win.isDisposed()) {
            activity.add(data.devices || []);
          }
        } catch (e) {
          // geçici hata: sonraki turda yeniden denenir
        }
        activityBusy = false;
      };
      const beginCollect = started => {
        collecting = true;
        collectStarted = started;
        activity.begin(started);
        syncCount();
        pullActivity();
        activityTimer = window.setInterval(pullActivity, W.ACTIVITY_MS);
      };
      const endCollect = async () => {
        window.clearInterval(activityTimer);
        activityTimer = null;
        collecting = false;
        await pullActivity();
        const rows = activity.finish();
        syncCount();
        try {
          await ankamon.io.Api.post("/network/speedtest/activity", { started: collectStarted, devices: rows });
        } catch (e) {
          // kayıt yapılamadı: sonuç bu pencerede görünür kalır
        }
        loadHistory();
      };

      const start = new qx.ui.form.Button("Testi başlat");
      const close = new qx.ui.form.Button("Kapat");
      let timer = null;
      let busy = false;
      let expectUntil = 0;   // bu ana dek «çalışıyor» durumu beklenir (başlat tıklandı, sunucu henüz yazmadı)

      const render = state => {
        lastState = state;
        const running = state.state === "running";
        if (running) {
          expectUntil = 0;
          if (!collecting) {
            beginCollect(state.started);
          }
        } else if (collecting) {
          endCollect();
        }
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

      close.addListener("execute", () => win.close());
      win.addListener("close", () => {
        window.clearInterval(activityTimer);
        if (timer) {
          window.clearInterval(timer);
          timer = null;
        }
      });
      ankamon.ui.Dialog.buttons(win, [start, close]);
      win.open();
      dash.update(lastState, selected);
      syncCount();
      loadHistory();
      watch();
    }
  }
});
