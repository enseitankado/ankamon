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
 * Ağlar ▸ Hız testi (kullanıcı isteği 2026-12-14, görsel yenileme 2026-12-15): sunucunun bütün arabirimlerinin internet gecikme /
 * indirme / yükleme hızı, hız ölçüm sitelerindeki gibi canlı kadranlarla (bkz. SpeedDash); altında varlıkların ağ etkinliği
 * (bkz. NetActivity — Varlıklar tablosundaki D/U Mbit/sn verisi). Ölçüm arka planda sürer (backend SpeedTestApi, worker speedtest.py);
 * ölçüm sürerken durum 0,6 sn'de bir yoklanır, açılışta son sonuç gösterilir. Pencere kapanınca ölçüm durmaz, yalnız yoklama biter.
 * Ağ etkinliği grafiği pencere açık kaldıkça (sekme görünürken) canlı tazelenir.
 */
qx.Class.define("ankamon.ui.network.SpeedTestWindow", {
  type: "static",

  statics: {
    POLL_RUNNING_MS: 600,
    ACTIVITY_MS: 5000,
    DEVICES_MS: 60000,
    START_GRACE_MS: 8000,   // «Testi başlat»tan sonra sunucunun «çalışıyor» durumunu yazmasını bekleme üst süresi

    show() {
      const W = ankamon.ui.network.SpeedTestWindow;
      const win = ankamon.ui.Dialog.window("Hız testi", 1060, { maximizable: true });
      const root = qx.core.Init.getApplication().getRoot().getBounds();
      win.setHeight(Math.max(520, Math.min(920, (root ? root.height : 900) - 40)));

      let selected = null;
      let lastState = { state: "none", results: [] };
      const dash = new ankamon.ui.network.SpeedDash(name => {
        selected = name;
        dash.update(lastState, selected);
      });
      const activity = new ankamon.ui.network.NetActivity();

      const title = new qx.ui.basic.Label("").set({ rich: true, font: "bold" });
      const count = new qx.ui.basic.Label("").set({ textColor: "app-muted", alignY: "middle" });
      const more = new qx.ui.form.Button("Daha fazla göster (+10)");
      const fewer = new qx.ui.form.Button("İlk 10");
      const head = new qx.ui.container.Composite(new qx.ui.layout.HBox(8));
      head.add(title, { flex: 1 });
      head.add(count);
      head.add(more);
      head.add(fewer);

      const body = new qx.ui.container.Composite(new qx.ui.layout.VBox(10));
      body.add(dash);
      body.add(head);
      body.add(activity);
      const scroll = new qx.ui.container.Scroll();
      scroll.add(body);
      win.add(scroll, { flex: 1 });

      const syncCount = () => {
        const shown = Math.min(activity.getLimit(), activity.total());
        title.setValue(`Ağ etkinliği — en yüksek ${shown || 10} varlık`);
        count.setValue(`${shown} / ${activity.total()} varlık`);
        more.setEnabled(activity.total() > activity.getLimit());
        fewer.setEnabled(activity.getLimit() > 10);
        more.setToolTipText("Sıralamada sonraki 10 varlığı da göster");
      };
      activity.addListener("changeCount", syncCount);
      more.addListener("execute", () => activity.setLimit(activity.getLimit() + 10));
      fewer.addListener("execute", () => activity.setLimit(10));
      syncCount();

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

      // Ağ etkinliği: Varlıklar tablosuyla aynı kaynaklar; cihaz adları seyrek, ölçümler 5 sn'de bir. Sekme arka plandayken yoklanmaz.
      let devicesAt = 0;
      let activityBusy = false;
      const refreshActivity = async () => {
        if (activityBusy || win.isDisposed() || document.hidden) {
          return;
        }
        activityBusy = true;
        try {
          if (Date.now() - devicesAt > W.DEVICES_MS) {
            const devices = await ankamon.io.Api.get("/devices?all=1");
            devicesAt = Date.now();
            if (!win.isDisposed()) {
              activity.setDevices(devices.devices || []);
            }
          }
          const metrics = await ankamon.io.Api.get("/metrics/latest");
          if (!win.isDisposed()) {
            activity.setMetrics(metrics.latest || {});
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
