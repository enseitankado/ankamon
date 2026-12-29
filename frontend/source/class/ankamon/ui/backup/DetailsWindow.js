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
 * Yedekler ▸ Ayrıntılar (kullanıcı isteği 2026-12-29: karışık seçenekler tıklanınca açılır): her yedek türünün planı ve son sonucu, tek tek
 * «Şimdi al»; altında Ankamon'un veriyi tuttuğu her yer ve hangi yedeğe girdiği (backend Core\DataStores).
 */
qx.Class.define("ankamon.ui.backup.DetailsWindow", {
  extend: qx.core.Object,

  statics: {
    /** Tür → arayüz bilgisi; sıra tablodaki sıradır. "pre" yalnız bilgi (install.sh --update alır). */
    KINDS: [
      { key: "config", label: "Yapılandırma", scope: "Veritabanı (loglar ve sensör verisi hariç) + Grafana" },
      { key: "full", label: "Tam yedek", scope: "Bütün veritabanı (loglar ve sensör verisi dahil), panolar ve dosya depoları birlikte; alınınca denetlenir" },
      { key: "files", label: "Dosya depoları", scope: "Dosyalar: sertifikalar, dosya yöneticisi, araçlar, ekran görüntüleri…" },
      { key: "home", label: "Ev dizini yedekleri", scope: "Cihazlardan alınan ev dizini yedekleri (Yedekle/Geri al) — yalnız saklama süresi" },
      { key: "pre", label: "Güncelleme öncesi", scope: "Ankamon güncellenmeden hemen önce kendiliğinden alınan yedek" }
    ],
    STORE_BACKUP: { config: "Yapılandırma", full: "Tam", files: "Dosya" },
    __open: null,

    /** @param page {ankamon.page.Backups} */
    open(page) {
      if (!this.__open) {
        this.__open = new ankamon.ui.backup.DetailsWindow(page);
      }
    },

    /** Sayfa yenilenince açık pencere de yenilenir. */
    show_(data) {
      if (this.__open) {
        this.__open.show_(data);
      }
    }
  },

  construct(page) {
    super();
    this.__page = page;
    const D = ankamon.ui.Dialog;
    const T = ankamon.ui.backup.Text;
    const win = this.__win = D.window("Yedekler — ayrıntılar", 1080);
    win.add(T.label("<b>Yedek planı</b>" + (page.canManage() ? " — değiştirmek için çift tıklayın" : "")));
    const table = this.__table = page._createTable([
      { id: "label", label: "Yedek", width: 150 },
      { id: "on", label: "Durum", width: 70 },
      { id: "plan", label: "Ne zaman", width: 200 },
      { id: "keep", label: "Saklanan", width: 100 },
      { id: "files", label: "Diskte", width: 140 },
      { id: "last", label: "Son yedek", width: 215 },
      { id: "result", label: "Son sonuç", cellHint: (row, value) => value || null }
    ], { prefsKey: "backups.kinds.columns" }).set({ height: 176 });
    // Süren yedekte dönen halka (bkz. ui.table.JobStateRenderer).
    table.getTableColumnModel().setDataCellRenderer(table.getTableModel().getColumnIndexById("result"), new ankamon.ui.table.JobStateRenderer(["… alınıyor"]));
    table.addListener("cellDbltap", () => this.__edit(this.__selectedKind()));
    table.getSelectionModel().addListener("changeSelection", () => this.__updateButtons());
    win.add(table);
    this.__scope = T.label("", { textColor: "app-muted" });
    win.add(this.__scope);
    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8));
    this.__editBtn = T.button("Düzenle…", "edit");
    this.__editBtn.addListener("execute", () => this.__edit(this.__selectedKind()));
    this.__runBtn = T.button("Yalnız bunu al", "archive", "Yalnız seçili yedeği alır. Geri dönmek için «Şimdi yedekle» yeterlidir.");
    this.__runBtn.addListener("execute", () => this.__run(this.__selectedKind()));
    bar.add(this.__editBtn);
    bar.add(this.__runBtn);
    win.add(bar);
    win.add(T.label("<b>Veriler nerede duruyor?</b> — her yer ve hangi yedeğe girdiği"));
    this.__stores = page._createTable([
      { id: "store", label: "Depo", width: 190 },
      { id: "location", label: "Konum", width: 230 },
      { id: "backups", label: "Yedekte", width: 170, choices: true },
      { id: "note", label: "Açıklama" }
    ], { prefsKey: "backups.stores.columns", filterable: true }).set({ height: 220 });
    win.add(this.__stores, { flex: 1 });
    const close = T.button("Kapat");
    close.addListener("execute", () => win.close());
    D.buttons(win, [close]);
    win.addListener("close", () => {
      this.constructor.__open = null;
    });
    ankamon.ui.WindowFocus.first(win, close).open();
    if (page.getData_()) {
      this.show_(page.getData_());
    }
  },

  members: {
    __page: null,
    __win: null,
    __table: null,
    __stores: null,
    __scope: null,
    __editBtn: null,
    __runBtn: null,
    __data: null,

    /** @param data {Map} GET /api/backups */
    show_(data) {
      this.__data = data;
      const T = ankamon.ui.backup.Text;
      const F = ankamon.util.Format;
      const p = data.policy;
      const st = data.status || {};
      const files = data.files || {};
      const fileText = k => {
        const f = files[k];
        return f && f.count ? `${f.count} ${k === "home" ? "görev" : "dosya"}, ${F.bytes(f.bytes)}` : "—";
      };
      const resultText = k => {
        if (st.running === k) {
          return "… alınıyor";
        }
        const r = st[k];
        return !r || !r.at ? (k === "pre" || k === "home" ? "—" : "henüz çalışmadı") : (r.ok ? "✓ " : "✗ ") + (r.message || "");
      };
      const together = p.files.enabled && p.full.enabled;
      const plan = {
        config: [p.config.enabled, `${p.config.every_hours} saatte bir`, `son ${p.config.keep} yedek`],
        full: [p.full.enabled, `her gün ${p.full.at}`, `son ${p.full.keep} gün`],
        files: together ? [true, `tam yedekle birlikte (${p.full.at})`, `son ${p.full.keep} gün`] : [p.files.enabled, `her gün ${p.files.at}`, `son ${p.files.keep} yedek`],
        home: [true, "saatte bir temizlik", `${p.home.keep_hours} saat`],
        pre: [true, "her güncellemede", "son 3 yedek"]
      };
      // Yalnız oluşan yedeğin zamanı: başarısız deneme «Son sonuç»ta görünür, «Son yedek» sayılmaz.
      const kind = this.__selectedKind();
      const kinds = this.constructor.KINDS;
      this.__table.getTableModel().setData(kinds.map(k => [k.key, k.label, plan[k.key][0] ? "Açık" : "Kapalı", plan[k.key][1], plan[k.key][2],
        fileText(k.key), T.dateAgo((files[k.key] && files[k.key].newest) || 0), resultText(k.key)]));
      if (kind) {
        const row = kinds.findIndex(k => k.key === kind);
        this.__table.getSelectionModel().setSelectionInterval(row, row);
      }
      const names = { config: "Yapılandırma", full: "Tam", files: "Dosya" };
      this.__stores.getTableModel().setData(data.stores.map((s, i) => [
        i, s.store, s.location, s.backups.length ? s.backups.map(b => names[b] || b).join(" + ") : "Yedek dışı", s.note
      ]));
      this.__updateButtons();
    },

    __label(key) {
      const kind = this.constructor.KINDS.find(k => k.key === key);
      return kind ? kind.label : key;
    },

    __selectedKind() {
      let kind = null;
      this.__table.getSelectionModel().iterateSelection(r => {
        kind = kind || this.__table.getTableModel().getValue(0, r);
      });
      return kind;
    },

    __updateButtons() {
      const kind = this.__selectedKind();
      const item = this.constructor.KINDS.find(k => k.key === kind);
      this.__scope.setValue(item ? qx.bom.String.escape(item.scope) : "");
      const usable = this.__page.canManage() && !!kind && kind !== "pre";
      this.__editBtn.setEnabled(usable);
      this.__runBtn.setEnabled(usable && kind !== "home" && !((this.__data || {}).status || {}).running);
    },

    async __run(kind) {
      try {
        await ankamon.io.Api.post("/backups/run", { kind });
        ankamon.ui.Toast.show(`${this.__label(kind)} yedeği birkaç saniye içinde başlar.`, { kind: "info" });
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    /** Bir türün plan penceresi (yalnız o türün alanları); kaydedince bütün plan gönderilir. */
    __edit(kind) {
      if (!this.__page.canManage() || !kind || kind === "pre" || !this.__data) {
        return;
      }
      const D = ankamon.ui.Dialog;
      const p = this.__data.policy[kind];
      const def = this.__data.defaults[kind];
      const lim = this.__data.limits[kind] || {};
      const win = D.window(`Yedek planı — ${this.__label(kind)}`, 460);
      win.add(new qx.ui.basic.Label(qx.bom.String.escape(this.constructor.KINDS.find(k => k.key === kind).scope)).set({
        rich: true, wrap: true, textColor: "app-muted"
      }));
      const form = new ankamon.ui.Form();
      const spin = (key, label, value, [min, max]) => form.addField(key, label, new qx.ui.form.Spinner(min, value, max));
      if ("enabled" in p) {
        form.check("enabled", "Otomatik yedek açık", p.enabled);
      }
      if ("every_hours" in p) {
        spin("every_hours", "Kaç saatte bir", p.every_hours, lim.every_hours);
      }
      if ("at" in p) {
        form.text("at", "Her gün saat (SS:DD)", p.at, "03:30");
        if (kind === "files" && this.__data.policy.full.enabled) {
          win.add(new qx.ui.basic.Label("Tam yedek açıkken dosyalar onunla birlikte alınır; buradaki saat ve sayı yalnız tam yedek kapalıyken geçerlidir.")
            .set({ rich: true, wrap: true }));
        }
      }
      if ("keep" in p) {
        spin("keep", kind === "full" ? "Kaç gün saklansın" : "Saklanacak yedek sayısı", p.keep, lim.keep);
      }
      if ("keep_hours" in p) {
        spin("keep_hours", "Saklama süresi (saat)", p.keep_hours, lim.keep_hours);
      }
      win.add(form);
      win.add(new qx.ui.basic.Label("Kurulum varsayılanı: " + qx.bom.String.escape(Object.entries(def)
        .map(([k, v]) => `${{ enabled: "açık", every_hours: "saat aralığı", at: "saat", keep: kind === "full" ? "gün" : "adet", keep_hours: "saat" }[k] || k}: ${v === true ? "evet" : v === false ? "hayır" : v}`)
        .join(", "))).set({ rich: true, wrap: true, textColor: "app-muted" }));
      const save = new qx.ui.form.Button("Kaydet");
      const cancel = new qx.ui.form.Button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      save.addListener("execute", async () => {
        const values = form.values();
        if ("at" in values && !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(values.at)) {
          D.alert("Saat SS:DD biçiminde olmalı (ör. 03:30).", "Geçersiz saat");
          return;
        }
        try {
          await ankamon.io.Api.put("/backups/policy", { [kind]: values });
          win.close();
          this.__page.refresh();
        } catch (e) {
          D.error(e);
        }
      });
      D.buttons(win, [save, cancel]);
      win.open();
    }
  }
});
