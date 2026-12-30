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
 * Varlık silme (kullanıcı isteği 2026-12-30): Varlıklar'ın ve varlık gruplarının «Sil» maddesi, onayı ve ilerleme penceresi.
 *
 * Kayıtlar tek istekte hemen silinir (POST /assets/removals — cihaz kaydı ile ağ envanteri birlikte) ve liste o anda tazelenir;
 * log ve sensör geçmişini worker arka planda temizler (asset_purge.py), pencere cihaz başına ne yapıldığını ve silinen satır
 * sayılarını gösterir. Pencere kapatılırsa iş sürer, bitince balonla bildirilir.
 *
 * Yetki satır başınadır: cihaz kaydında devices.manage, öteki varlıkta network.manage; kullanıcı kendi eklediği varlığı
 * (sunucunun `own` alanı) bu yetkiler olmadan da siler.
 */
qx.Class.define("ankamon.ui.network.AssetRemovalWindow", {
  type: "static",

  statics: {
    LABEL: "Sil",
    POLL_MS: 700,
    BACKGROUND_POLL_MS: 3000,
    /** Temizlik bu süre başlamadıysa pencere bunu söyler (worker kapalı ya da başka iş sürüyor). */
    WAIT_NOTE_MS: 15000,
    /** Kayıtların silinmesi çubuğun bu payıdır; kalanı geçmişin temizliği. */
    RECORD_SHARE: 0.1,
    NAMES_SHOWN: 12,

    __can(user, feature) {
      return !!user && (!!user.is_admin || (user.features || []).includes(feature));
    },

    /** Kullanıcı bu satırı silebilir mi (sunucu yine denetler). Satır Varlıklar'dan ya da grup sayfasından olabilir. */
    allowed(row, user) {
      return !!row.own || (!row.read_only && this.__can(user, this.__managed(row) ? "devices.manage" : "network.manage"));
    },

    /** Satır Ankamon'un yönettiği cihaz kaydı mı (Varlıklar satırında bağlı kayıt device_id'dedir). */
    __managed(row) {
      return this.__isAsset(row) ? row.device_id !== null : !row.passive;
    },

    /** Ağ envanteri satırı mı (Varlıklar); değilse cihaz satırı (grup sayfaları — kaydı olmayan üyenin kimliği eksidir). */
    __isAsset(row) {
      return row.network_id !== undefined;
    },

    __target(rows) {
      const body = { device_ids: [], asset_ids: [] };
      rows.forEach(r => {
        if (this.__isAsset(r)) {
          body.asset_ids.push(r.id);
        } else if (r.id < 0) {
          body.asset_ids.push(-r.id);
        } else {
          body.device_ids.push(r.id);
        }
      });
      return body;
    },

    /** Listede görünen ad. («name» adı qooxdoo sınıf nesnesinde doludur; aynı adlı statik üye ezilir.) */
    nameOf(row) {
      return row.label || row.device_name || row.known_alias || row.hostname || row.ip || row.mac || "#" + Math.abs(row.id);
    },

    /**
     * Grup sayfasında «Gruptan çıkar»ın yerini alır mı (kullanıcı isteği 2026-12-30): erişimi gruplarla sınırlı kullanıcı kendi
     * eklediği varlığı gruptan çıkarınca varlık ona görünmez olur ama Ankamon'da kalırdı. Bütün tesise yetkili kullanıcıda
     * «Sil» zaten menüdedir, «Gruptan çıkar» da kalır.
     */
    replacesLeave(rows, user) {
      return !!user && !user.is_admin && !!user.restricted && rows.length > 0 && rows.every(r => r.own);
    },

    /** Sağ menü ve araç çubuğu maddesi; satırların hepsi silinemiyorsa null. */
    menuButton(rows, user, onDone, groups) {
      if (!rows.length || !rows.every(r => this.allowed(r, user))) {
        return null;
      }
      const button = ankamon.ui.DeviceOps.menuButton(ankamon.ui.Shell.ICON.delete,
        this.LABEL + (rows.length > 1 ? ` (${rows.length} cihaz)` : ""), () => this.run(rows, onDone, groups));
      button.setToolTipText("Varlığı bütün listelerden ve gruplardan, log ve sensör geçmişiyle birlikte siler.");
      return button;
    },

    /**
     * Onay → silme → ilerleme penceresi.
     * @param rows {Array} silinecek satırlar
     * @param onDone {Function?} kayıtlar silinince (sayfa listesini tazeler)
     * @param groups {Array?} varlık grupları ({name, members}): silineceği gruplar onayda yazılır
     */
    async run(rows, onDone, groups) {
      const esc = v => qx.bom.String.escape(String(v ?? ""));
      const ids = new Set(rows.map(r => r.id));
      const hit = (groups || []).filter(g => g.members.some(id => ids.has(id))).map(g => esc(g.name));
      const more = rows.length > this.NAMES_SHOWN ? ` ve ${rows.length - this.NAMES_SHOWN} varlık daha` : "";
      const what = rows.length === 1 ? `<b>${esc(this.nameOf(rows[0]))}</b> silinsin mi?`
        : `Seçili <b>${rows.length}</b> varlık silinsin mi?<br>${rows.slice(0, this.NAMES_SHOWN).map(r => esc(this.nameOf(r))).join(", ")}${more}`;
      const sure = await ankamon.ui.Dialog.confirm(what +
        (hit.length ? `<br><br>Şu gruplardan da düşer: ${hit.join(", ")}` : "") +
        "<br><br>Kaydı, logları ve sensör geçmişi kalıcı olarak silinir. Şu an ağdaysa ağdan ayrılana dek yeniden listelenmez." +
        (rows.some(r => this.__managed(r))
          ? "<br>Bilgisayardaki Ankamon bileşenleri kalır; onları da kaldırmak için «İstemciyi kaldır…»ı kullanın." : ""), this.LABEL);
      if (!sure) {
        return;
      }
      const view = this.__open(rows);
      let result;
      try {
        result = await ankamon.io.Api.post("/assets/removals", this.__target(rows));
      } catch (e) {
        view.fail(e.message || String(e));
        return;
      }
      if (onDone) {
        onDone();
      }
      view.records(result);
      if (result.batch) {
        this.__follow(result, view);
      } else {
        view.finish(result, []);
      }
    },

    /** Temizliği bitene dek izler; pencere kapandıysa seyrek bakar ve sonucu balonla bildirir. */
    async __follow(result, view) {
      const started = Date.now();
      let missed = 0;
      for (;;) {
        let state = null;
        try {
          state = await ankamon.io.Api.get("/assets/removals", { batch: result.batch });
          missed = 0;
        } catch (e) {
          if (++missed > 20) {
            view.fail("Temizliğin ilerlemesi okunamadı; iş sunucuda sürüyor.");
            return;
          }
        }
        if (state) {
          if (!state.open) {
            view.finish(result, state.items);
            return;
          }
          view.progress(state.items, Date.now() - started > this.WAIT_NOTE_MS);
        }
        await new Promise(done => setTimeout(done, view.closed() ? this.BACKGROUND_POLL_MS : this.POLL_MS));
      }
    },

    __open(rows) {
      const win = ankamon.ui.Dialog.window("Varlık silme", 620, { maximizable: true });
      const bar = new ankamon.ui.StepProgressBar().set({ height: 14 });
      const pct = new qx.ui.basic.Label("%0").set({ minWidth: 42, textAlign: "right", font: "bold" });
      bar.addListener("change", e => pct.setValue("%" + Math.floor(e.getData())));
      const line = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      line.add(bar, { flex: 1 });
      line.add(pct);
      win.add(line);
      const stage = new qx.ui.basic.Label("").set({ rich: true, wrap: true });
      win.add(stage);

      const model = new qx.ui.table.model.Simple();
      model.setColumns(["Varlık", "Durum", "Silinen log", "Silinen ölçüm"], ["name", "state", "logs", "metrics"]);
      const table = new qx.ui.table.Table(model, { tableColumnModel: obj => new qx.ui.table.columnmodel.Resize(obj) }).set({
        height: Math.min(360, 62 + rows.length * 26), minHeight: 90, statusBarVisible: false, columnVisibilityButtonVisible: false });
      const sizes = table.getTableColumnModel().getBehavior();
      [["2*", 120], ["3*", 160], [100, 80], [110, 80]].forEach(([width, min], col) => {
        sizes.setWidth(col, width);
        sizes.setMinWidth(col, min);
      });
      [2, 3].forEach(col => table.getTableColumnModel().setDataCellRenderer(col, new qx.ui.table.cellrenderer.Number()));
      win.add(table, { flex: 1 });

      const close = new qx.ui.form.Button("Arka planda sürdür");
      close.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [close]);
      let closed = false;
      win.addListener("close", () => {
        closed = true;
      });

      const count = n => Number(n || 0).toLocaleString("tr-TR");
      const share = this.RECORD_SHARE;
      const items = new Map();
      const draw = () => model.setData([...items.values()].map(i => [i.name, i.state, i.logs ?? null, i.metrics ?? null]));
      rows.forEach(r => items.set(r, { name: this.nameOf(r), state: "Kaydı siliniyor…" }));
      stage.setValue(rows.length > 1 ? `<b>${rows.length} varlığın kaydı siliniyor…</b>` : "<b>Kaydı siliniyor…</b>");
      draw();
      bar.track(0, share * ankamon.ui.StepProgressBar.CREEP);
      win.open();

      const apply = (state, finished) => state.forEach(p => {
        const item = items.get(p.key);
        if (!item) {
          return;
        }
        item.logs = Number(p.logs_deleted);
        item.metrics = Number(p.metrics_deleted);
        item.state = p.state === "done" ? "Silindi" + (p.note ? ` — ${p.note}` : "")
          : p.state === "failed" ? "Kaydı silindi; geçmişi temizlenemedi: " + p.error
            : p.steps_total > 0 ? `${p.step} (${p.steps_done}/${p.steps_total})` : finished ? "Silindi" : "Kaydı silindi; geçmişi sırada";
      });

      return {
        closed: () => closed,
        /** Kayıtlar silindi: satırlar sunucunun bildirdiği hedeflerdir (iki kartı ayrı satır olan cihaz teke iner). */
        records(result) {
          items.clear();
          result.items.forEach(i => items.set(i.key, { name: i.name, state: i.ok ? "Silindi" : "Silinmedi — " + i.reason }));
          if (!closed) {
            draw();
            bar.track(share, share);
          }
        },
        progress(state, late) {
          apply(state, false);
          if (closed) {
            return;
          }
          const first = state.find(p => p.steps_total > 0);
          const ratio = first ? first.steps_done / first.steps_total : 0;
          bar.track(share + (1 - share) * ratio, share + (1 - share) * (first ? (first.steps_done + 1) / first.steps_total : 0.05));
          stage.setValue("<b>Kayıtlar silindi, listeden kalktı.</b> " + (first ? `${first.step}…`
            : late ? "Geçmiş temizliği sırada; sunucu uygun olunca başlar." : "Log ve sensör geçmişi temizlenecek…"));
          draw();
        },
        finish(result, state) {
          apply(state, true);
          const refused = result.items.filter(i => !i.ok).length;
          const failed = state.filter(p => p.state === "failed").length;
          const logs = state.reduce((n, p) => n + Number(p.logs_deleted), 0);
          const metrics = state.reduce((n, p) => n + Number(p.metrics_deleted), 0);
          const gone = !result.items.length ? "Seçili varlıklar artık kayıtlı değil."
            : result.removed ? `${count(result.removed)} varlık silindi` + (state.length ? ` — ${count(logs)} log, ${count(metrics)} ölçüm temizlendi.` : ".")
              : "Hiçbir varlık silinmedi.";
          const text = gone + (refused ? ` ${refused} varlık silinemedi.` : "") + (failed ? ` ${failed} cihazın geçmişi temizlenemedi.` : "");
          if (closed) {
            ankamon.ui.Toast.show(text, { kind: refused || failed ? "warn" : "ok" });
            return;
          }
          bar.track(1, 1);
          stage.set({ value: `<b>${text}</b>`, textColor: refused || failed ? ankamon.theme.SemanticColor.status("warn") : null });
          close.setLabel("Kapat");
          draw();
        },
        fail(message) {
          if (closed) {
            ankamon.ui.Dialog.alert(qx.bom.String.escape(message), "Varlık silme");
            return;
          }
          items.forEach(i => {
            i.state = i.state.startsWith("Kaydı siliniyor") ? "Silinmedi" : i.state;
          });
          stage.set({ value: `<b>${qx.bom.String.escape(message)}</b>`, textColor: ankamon.theme.SemanticColor.status("bad") });
          close.setLabel("Kapat");
          draw();
        }
      };
    }
  }
});
