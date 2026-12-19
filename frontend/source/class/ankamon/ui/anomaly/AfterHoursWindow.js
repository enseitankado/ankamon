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
 * Açık kalan cihaz anomalisinin yapılandırması (kullanıcı isteği 2026-12-09) — Sağlık ▸ Yardım ▸ Denetim türleri ▸ Açık kalan
 * cihaz ▸ "Yapılandır…" ve Sistem ▸ Ayarlar ▸ Kuruluş ▸ Mesai saatleri'ndeki düğmeden açılır; yetki Denetim türleri'nin
 * «Yönetir»i (GET/PUT /api/after-hours-watch 'anomalies.kinds.manage', bütün tesis kapsamı — bkz. backend AfterHoursWatchApi).
 *
 *  - Mesai saatleri burada düzenlenmez, Ayarlar ▸ Kuruluş'tadır; tanımsızsa pencere bunu söyler (denetim çalışmaz).
 *  - "Denetim etkin" + varlık listesi: başlangıçta BÜTÜN varlıklar işaretli (Ağ ▸ Varlıklar; Ankamon sunucusu listelenmez);
 *    kullanıcı istemediklerinin işaretini kaldırır. Saklanan şey işareti kaldırılanlardır (dışlama listesi, MAC): sonradan
 *    eklenen varlık kendiliğinden denetlenir.
 *  - Bildirim: tür bildirim kuralı ister (Sağlık ▸ Bildirimler); kural yoksa pencere söyler ve hazır kural açar.
 * Grid: sütun süzgeçleri + hazır değer listeleri (Base.filterTable), Yazdır/Dışa aktar (GridExport kendiliğinden), başlıktaki
 * onay kutusu ve "Görünenleri…" düğmeleri süzülmüş satırlara uygulanır. ESC'de kaydedilmemiş değişiklik varsa onay (escDirty).
 */
qx.Class.define("ankamon.ui.anomaly.AfterHoursWindow", {
  type: "static",

  statics: {
    KIND: "after_hours_on",

    /** Grid sütunları (gizli MAC kimliği ve işaret sütunundan sonra). */
    COLUMNS: [
      { id: "name", label: "Takma ad / Ad", width: 220 },
      { id: "ip", label: "IP", width: 120 },
      { id: "mac", label: "MAC", width: 140 },
      { id: "type", label: "Varlık türü", width: 150 },
      { id: "vendor", label: "Marka (MAC)", width: 160 },
      { id: "network", label: "Ağ", width: 140 },
      { id: "location", label: "Fiziksel konum", width: 140 },
      { id: "state", label: "Durum", width: 100 },
      { id: "seen", label: "Son görülme", width: 140 },
      { id: "open", label: "Açık kalan kaydı", width: 150 }
    ],

    /**
     * @param onSaved {Function?} kayıttan sonra, sunucunun döndürdüğü durumla ({active, text})
     * @return {Promise<qx.ui.window.Window|null>}
     */
    async open(onSaved) {
      const C = ankamon.ui.anomaly.AfterHoursWindow;
      const esc = s => qx.bom.String.escape(String(s ?? ""));
      let data;
      try {
        data = await ankamon.io.Api.get("/after-hours-watch");
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return null;
      }
      const L = data.limits || {};
      const win = ankamon.ui.Dialog.window("Açık kalan cihaz — yapılandırma", 1040, { maximizable: true });
      win.set({ height: Math.min(700, qx.bom.Viewport.getHeight() - 40) });

      // ① Mesai saatleri (Ayarlar ▸ Kuruluş) — tanımsızsa denetim çalışmaz.
      const hoursRow = new qx.ui.container.Composite(new qx.ui.layout.HBox(10).set({ alignY: "middle" }));
      const hoursText = data.work_hours
        ? `<b>Çalışma saatleri:</b> ${esc(data.work_hours_text)} <span style="opacity:.7">(Sistem ▸ Ayarlar ▸ Kuruluş'ta değiştirilir)</span>`
        : "<b style=\"color:#c5221f\">Çalışma saatleri tanımlı değil.</b> Bu denetim çalışma saatleri girilmeden çalışmaz: önce " +
          "Sistem ▸ Ayarlar ▸ Kuruluş'ta tesisin açılış ve kapanış saatlerini girin. Varlık seçimini şimdiden kaydedebilirsiniz.";
      hoursRow.add(new qx.ui.basic.Label(hoursText).set({ rich: true, wrap: true, allowGrowX: true }), { flex: 1 });
      const toSettings = new qx.ui.form.Button(data.work_hours ? "Çalışma saatlerini değiştir" : "Çalışma saatlerini gir").set({ allowGrowX: false });
      toSettings.addListener("execute", () => {
        win.close();
        qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, { page: "settings", tab: "Kuruluş" });
      });
      hoursRow.add(toSettings);
      win.add(hoursRow);

      // ② Etkinlik ve nasıl çalıştığı.
      const enabled = new qx.ui.form.CheckBox("Denetim etkin").set({ value: !!data.enabled, font: "bold" });
      win.add(enabled);
      win.add(new qx.ui.basic.Label(
        `Mesai dışında (kapanıştan <b>${L.grace_min || 30} dk</b> sonra başlayarak — kapanma işlemleri için pay) aşağıda işaretli bir ` +
        "varlık ağ taramasında görülürse, log gönderirse ya da yönetilen cihazsa Ankamon yoklamasına yanıt verirse <b>açık kalmış</b> " +
        `sayılır ve Sağlık ▸ Rapor'a kayıt düşer; ${L.fresh_min || 15} dk hiçbir yoldan görülmezse ya da mesai başlayınca kayıt kapanır. ` +
        `<b>Bildirim topludur:</b> açık kalan cihazların sayısı ve adları tek bildirimde; aynı gün en çok <b>${L.max_per_day || 3}</b> ` +
        `bildirim (ilki denetim başladıktan ${L.settle_min || 10} dk sonra — her açık cihaz bir kez görülsün diye —, sonrakiler en az ` +
        `${L.remind_hours || 2} saat arayla ve cihazlar hâlâ açıksa). Gün tesisin ` +
        "açılış saatinde başlar: akşam kapanıştan ertesi sabah açılışa kadarki süre tek gün sayılır, gece bildirim yağmaz."
      ).set({ rich: true, wrap: true, allowGrowX: true, textColor: "app-muted" }));

      // ③ Bildirim kuralı durumu.
      const notify = data.notify || {};
      if (!notify.topic_set || !notify.live_rules) {
        const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(10).set({ alignY: "middle" }));
        const why = !notify.topic_set
          ? "Bildirimlerin telefona gitmesi için Sağlık ▸ Bildirimler'de ntfy konusu tanımlanmalı ve bu türü kapsayan bir " +
            "«Anomali başlayınca» kuralı olmalı."
          : "Bu türü kapsayan açık bir «Anomali başlayınca» bildirim kuralı yok: kayıtlar tutulur ama bildirim gitmez.";
        row.add(new qx.ui.basic.Label(`<b style="color:#e37400">Bildirim:</b> ${why}`).set({ rich: true, wrap: true, allowGrowX: true }), { flex: 1 });
        const addRule = new qx.ui.form.Button("Bildirim kuralı ekle…").set({ allowGrowX: false });
        addRule.addListener("execute", () => {
          win.close();
          qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, {
            page: "anomalies", tab: "notifications", newRule: { name: "Açık kalan cihaz", kinds: [C.KIND] }
          });
        });
        row.add(addRule);
        win.add(row);
      }

      // ④ Varlıklar: işaretli = denetlenir.
      const tools = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      const count = new qx.ui.basic.Label("").set({ alignY: "middle", rich: true });
      const checkShown = new qx.ui.form.Button("Görünenleri denetle").set({
        toolTipText: "Süzgeçlerle şu an listede görünen bütün varlıkları işaretler (denetime alır)."
      });
      const uncheckShown = new qx.ui.form.Button("Görünenleri çıkar").set({
        toolTipText: "Süzgeçlerle şu an listede görünen bütün varlıkların işaretini kaldırır (denetim dışı bırakır). " +
          "Örneğin Varlık türü süzgecinde ağ cihazlarını, kameraları seçip hepsini birden çıkarabilirsiniz."
      });
      tools.add(count, { flex: 1 });
      tools.add(checkShown);
      tools.add(uncheckShown);
      win.add(new qx.ui.basic.Label(
        "Sürekli açık kalması gereken varlıkların (ağ cihazı, kablosuz erişim noktası, kamera, sunucu…) işaretini kaldırın: " +
        "Varlık türü süzgecinden seçip <b>Görünenleri çıkar</b> ile topluca çıkarılabilir."
      ).set({ rich: true, wrap: true, allowGrowX: true, textColor: "app-muted" }));
      win.add(tools);

      const model = new qx.ui.table.model.Simple();
      ankamon.page.Base.keepSortOnReload(model);
      model.setColumns(["mac", ""].concat(C.COLUMNS.map(c => c.label)), ["key", "__checked"].concat(C.COLUMNS.map(c => c.id)));
      const table = new qx.ui.table.Table(model, {
        tableColumnModel: obj => new qx.ui.table.columnmodel.Resize(obj)
      }).set({ statusBarVisible: false, rowHeight: 28, columnVisibilityButtonVisible: true });
      table.setUserData("exportTitle", "Açık kalan cihaz — denetlenen varlıklar");
      const columnModel = table.getTableColumnModel();
      columnModel.setColumnVisible(0, false);
      columnModel.setDataCellRenderer(1, new ankamon.ui.table.CheckRenderer());
      const header = new ankamon.ui.table.CheckHeaderRenderer(on => setShown(on));
      columnModel.setHeaderCellRenderer(1, header);
      model.setColumnSortable(1, false);
      const behavior = columnModel.getBehavior();
      behavior.setWidth(1, 32);
      C.COLUMNS.forEach((c, i) => behavior.setWidth(i + 2, c.width || "1*"));

      const F = ankamon.util.Format;
      const rows = (data.assets || []).map(a => {
        const seen = Math.max(a.last_seen_at || 0, a.last_log_at || 0);
        return [a.mac, !!a.in_scope, a.name || a.mac, a.ip || "", a.mac.toUpperCase(), a.type || "", a.vendor || "", a.network || "",
          a.location || "", a.online ? "Çevrim içi" : "Çevrim dışı", seen ? F.dateTime(seen * 1000) : "",
          a.open_since ? F.dateTime(a.open_since * 1000) : ""];
      });
      const initial = new Set(rows.filter(r => !r[1]).map(r => r[0]));
      const initialEnabled = enabled.getValue();
      const excluded = () => rows.filter(r => !r[1]).map(r => r[0]);
      const syncCount = () => {
        const shown = model.getRowCount();
        let shownChecked = 0;
        for (let i = 0; i < shown; i++) {
          shownChecked += model.getValue(1, i) ? 1 : 0;
        }
        header.sync(shownChecked, shown);
        const inScope = rows.filter(r => r[1]).length;
        count.setValue(`<b>${inScope}</b> / ${rows.length} varlık denetleniyor` +
          (shown !== rows.length ? ` · listede ${shown} görünüyor` : "") + " — işareti kaldırılan varlık denetlenmez");
      };
      const setShown = on => {
        for (let i = 0; i < model.getRowCount(); i++) {
          if (!!model.getValue(1, i) !== on) {
            model.setValue(1, i, on);   // satır dizisi süzgeçli modelle ortak: rows da güncellenir
          }
        }
        syncCount();
      };
      checkShown.addListener("execute", () => setShown(true));
      uncheckShown.addListener("execute", () => setShown(false));
      table.addListener("cellTap", e => {
        const row = e.getRow();
        if (e.getColumn() === 1 && row !== null && row !== undefined && row >= 0) {
          model.setValue(1, row, !model.getValue(1, row));
          syncCount();
        }
      });
      table.addListener("cellDbltap", e => {
        const row = e.getRow();
        if (e.getColumn() !== 1 && row !== null && row !== undefined && row >= 0) {
          model.setValue(1, row, !model.getValue(1, row));
          syncCount();
        }
      });
      table.setToolTipText("İşaret kutusuna tıklayın ya da satıra çift tıklayın: varlığı denetime al / denetim dışı bırak.");
      ankamon.page.Base.filterTable(table, { offset: 2, columns: C.COLUMNS.map(c => ({ id: c.id, label: c.label })),
        choicesFor: ["type", "state", "network"] });
      // Süzgeç değişince (model yeniden yazılır) sayaç ve başlık kutusu da; toplu işaretlemede tek kez.
      let syncPending = false;
      model.addListener("dataChanged", () => {
        if (!syncPending) {
          syncPending = true;
          qx.event.Timer.once(() => {
            syncPending = false;
            if (!table.isDisposed()) {
              syncCount();
            }
          }, null, 0);
        }
      });
      model.setData(rows);
      syncCount();
      win.add(table, { flex: 1 });

      if (data.status && data.status.text) {
        win.add(new qx.ui.basic.Label(`Durum: ${esc(data.status.text)}`).set({ rich: true, wrap: true, textColor: "app-muted" }));
      }

      // ESC: işaretler ya da "Denetim etkin" açılıştaki hâlinden farklıysa onay (bkz. ui.WindowEscClose).
      const changed = () => enabled.getValue() !== initialEnabled ||
        excluded().length !== initial.size || excluded().some(mac => !initial.has(mac));
      win.setUserData("escDirty", changed);
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      const save = new qx.ui.form.Button("Kaydet");
      save.addListener("execute", async () => {
        save.setEnabled(false);
        let res;
        try {
          res = await ankamon.io.Api.put("/after-hours-watch", { enabled: enabled.getValue(), excluded_macs: excluded() });
        } catch (e) {
          save.setEnabled(true);
          ankamon.ui.Dialog.error(e);
          return;
        }
        win.setUserData("escDirty", () => false);
        win.close();
        if (onSaved) {
          onSaved(res.status || null);
        }
      });
      ankamon.ui.Dialog.buttons(win, [save, close]);
      win.open();
      return win;
    }
  }
});
