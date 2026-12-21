/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
 * Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com> — https://github.com/enseitankado/ankamon
 * Bu dosya AGPL-3.0-or-later ile lisanslıdır (bkz. LICENSE).
 */

/**
 * Sistem ▸ Eklentiler sekmesinin gövdesi (kullanıcı isteği 2026-12-12: «profesyonel, grid yapısında sunum»): yüklü eklentiler
 * (GET /extensions) eşit boyutlu kartlardan oluşan bir ızgarada listelenir; her kartta ad, sürüm, etkinlik durumu, lisans (tür +
 * kimlik), yüklenme tarihi, boyut ve parçalar bulunur. Kart düğmeleri: «Ayarlar» (ayar şeması ya da eklentinin ek sekmeleri varsa
 * ayrı pencerede şema-güdümlü form — ankamon.ui.Form — ve ankamon.ext.Extensions.addSettingsTab sekmeleri) ve «Kaldır».
 * Üst çubuktaki «Eklenti yükle…» .zip seçtirir, sunucuda doğrulatır (POST /extensions/stage), özetini onaylatır ve kurar.
 * Kaldırma/kurma imajı yeniden derletip konteyneri yeniden başlatır: kapatılamaz ilerleme penceresi adımları gösterir
 * (ui.system.ExtensionOperation); öteki bağlı kullanıcılar yeniden başlamadan hemen önce uyarılır (ui.system.RestartNotice).
 * Ayar formunda «Etkin» değişip kaydedilince eklentinin ön yüz sınıfı pakette varsa sayfa yenilenir (eklenti menü ve sekmelerini
 * yalnız açılışta kurar); uzun ayar etiketi alt satıra iner, metin kutusu daralmaz (kullanıcı isteği 2026-12-18).
 * Çekirdek hiçbir eklentiyi adıyla bilmez; her şey sunucudan ve kancalardan gelir.
 * Yetki: "system.extensions" görür, "system.extensions.manage" kaydeder/kurar/siler (sunucu da 403 döner).
 */
qx.Class.define("ankamon.ui.ExtensionsSettings", {
  extend: qx.ui.container.Composite,

  /** @param user {Map?} oturumdaki kullanıcı (yetki denetimi için) */
  construct(user) {
    super(new qx.ui.layout.VBox(10));
    this.__user = user || null;

    // Üst çubuk: başlık + özet, sağda Yenile / Eklenti yükle.
    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" })).set({ paddingRight: 8 });
    this.__summary = new qx.ui.basic.Label("").set({ rich: true, textColor: "app-muted", allowGrowX: true });
    const refresh = new qx.ui.form.Button("Yenile").set({ toolTipText: "Listeyi yeniden oku" });
    refresh.addListener("execute", () => this._load());
    this.__upload = new qx.ui.form.Button("Eklenti yükle…").set({ toolTipText: "Bir eklenti .zip dosyası seçip kurar" });
    this.__upload.addListener("execute", () => this.__pickAndInstall());
    // Süzgeç (kullanıcı isteği 2026-12-21: eklenti sayısı artıyor): ad, kod ve açıklamada arar.
    this.__filter = new qx.ui.form.TextField().set({ placeholder: "Eklenti ara…", width: 200, liveUpdate: true });
    this.__filter.addListener("changeValue", () => this.__applyFilter());
    bar.add(this.__summary, { flex: 1 });
    bar.add(this.__filter);
    bar.add(refresh);
    bar.add(this.__upload);
    this.add(bar);

    this.__notice = new qx.ui.basic.Label("").set({ rich: true, wrap: true, visibility: "excluded", allowGrowX: true, padding: [6, 10],
      backgroundColor: "#fff4e5", textColor: "#7a4100",
      decorator: new qx.ui.decoration.Decorator().set({ radius: 6, width: 1, color: "#f0b35b" }) });
    this.add(this.__notice);

    // Kompakt liste (kullanıcı isteği 2026-12-21; önceden 330×236 kart ızgarasıydı): başlık satırı + eklenti başına tek satır,
    // sütunlar COLS ile hizalı; açıklama tek satırda kırpılır, tamamı ipucunda.
    this.add(this.__headerRow());
    this.__grid = new qx.ui.container.Composite(new qx.ui.layout.VBox(0)).set({ paddingRight: 8, paddingBottom: 8 });
    this.add(new qx.ui.container.Scroll(this.__grid), { flex: 1 });
    // Her görünüşte yeniden yüklenir: değerler, etkinlik durumu ve "settings.extensionHidden" kancasının kararı güncel olsun.
    this.addListener("appear", this._load, this);
  },

  statics: {
    /**
     * Bus iletisi: bir eklentinin ayarı kaydedildi; veri {name, values}. Aynı ayarı başka yerde de düzenleyen eklenti (ör. Profil
     * sekmesi) bunu hem dinler hem yayımlar: açık formlar birbirini izler (kullanıcı isteği 2026-12-20).
     */
    CHANGED: "ankamon.ui.ExtensionsSettings.changed",
    /** Satır sütunları: [anahtar, başlık, genişlik] — genişlik null olan (açıklama) kalan yeri doldurur. */
    COLS: [["badge", "", 30], ["name", "Eklenti", 210], ["desc", "Açıklama", null], ["state", "Durum", 64],
      ["license", "Lisans", 196], ["installed", "Yüklenme", 132], ["source", "Kaynak", 110], ["actions", "", 150]],
    MAX_ZIP_BYTES: 16 * 1024 * 1024,
    // Ayar formunda etiket sütununun en geniş hâli: daha uzun etiket alt satıra iner, kutu daralmaz (kullanıcı isteği 2026-12-18:
    // Mimari'nin «Kurum adı (…)» etiketi metin kutusunu çok kısaltıyordu).
    SETTING_LABEL_WIDTH: 220
  },

  members: {
    __user: null,
    __grid: null,
    __summary: null,
    __notice: null,
    __upload: null,
    __filter: null,
    __busy: false,

    __canManage() {
      const u = this.__user;
      return !u || !!u.is_admin || (u.features || []).includes("system.extensions.manage");
    },

    async _load() {
      this.__grid.removeAll().forEach(widget => widget.dispose());
      let res;
      try {
        res = await ankamon.io.Api.get("/extensions");
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      // Ana makine yardımcısı yoksa kullanıcıdan komut istenmez: yetkiliyse Ankamon kendisi kurdurur (bir kez denenir).
      if (!res.helper && res.can_install_helper && this.__canManage() && !this.__helperTried) {
        this.__helperTried = true;
        this.__notice.setValue("Eklenti işlemleri için sunucudaki yardımcı hazırlanıyor…");
        this.__notice.setVisibility("visible");
        try {
          await ankamon.io.Api.post("/system/update/helper", {});
          return this._load();
        } catch (e) {
          // kurulamadı: aşağıdaki açıklama gösterilir
        }
      }
      let extensions = res.extensions || [];
      // Bir eklenti kendi kartını gizleyebilir (kanca "settings.extensionHidden", bkz. ankamon.ext.Extensions).
      extensions = extensions.filter(ext => !ankamon.ext.Extensions.handle("settings.extensionHidden", ext.name));
      const manage = this.__canManage();
      this.__upload.setEnabled(manage && res.helper && !res.operation);
      this.__upload.setToolTipText(!manage ? "Eklenti yükleme: yalnız Görür yetkiniz var."
        : (res.helper ? "Bir eklenti .zip dosyası seçip kurar" : "Ana makine yardımcısı kurulu değil"));
      this.__summary.setValue(`<b>${extensions.length}</b> eklenti yüklü` +
        (extensions.length ? ` · <b>${extensions.filter(e => e.enabled).length}</b> etkin` : ""));
      const notes = [];
      if (!res.helper) {
        notes.push("Eklenti ekleme/silme için gereken sunucu yardımcısı kurulu değil ve kendiliğinden kurulamadı. Lütfen sistem yöneticisine başvurun.");
      } else if (res.operation) {
        notes.push("Şu an bir güncelleme ya da eklenti işlemi sürüyor; bitene dek ekleme/silme kapalıdır.");
      }
      this.__notice.setValue(notes.join("<br>"));
      this.__notice.setVisibility(notes.length ? "visible" : "excluded");
      if (!extensions.length) {
        this.__grid.add(new qx.ui.basic.Label(
          "Yüklü eklenti yok. Sağ üstteki «Eklenti yükle…» ile bir eklenti .zip dosyası kurabilirsiniz."
        ).set({ rich: true, wrap: true, textColor: "app-muted", width: 420 }));
        return;
      }
      extensions.forEach((ext, i) => {
        const row = this.__card(ext, manage && res.helper && !res.operation, i);
        row.setUserData("search", [ext.title, ext.name, ext.summary, ext.description].join(" ").toLocaleLowerCase("tr"));
        this.__grid.add(row);
      });
      this.__applyFilter();
    },

    /** Süzgeç kutusuna göre satırları gösterir/gizler. */
    __applyFilter() {
      const q = (this.__filter.getValue() || "").trim().toLocaleLowerCase("tr");
      this.__grid.getChildren().forEach(row => {
        const text = row.getUserData("search");
        if (text !== null && text !== undefined) {
          row.setVisibility(!q || text.includes(q) ? "visible" : "excluded");
        }
      });
    },

    /** Sütun başlıkları (COLS ile hizalı; satırlarla aynı iç boşluk). */
    __headerRow() {
      const head = new qx.ui.container.Composite(new qx.ui.layout.HBox(10).set({ alignY: "middle" })).set({
        padding: [4, 10], marginRight: 8,
        decorator: new qx.ui.decoration.Decorator().set({ widthBottom: 1, color: "app-border" })
      });
      ankamon.ui.ExtensionsSettings.COLS.forEach(col => {
        const title = col[1], width = col[2];
        const label = new qx.ui.basic.Label(title).set({ font: "bold", textColor: "app-muted" });
        if (width) {
          label.set({ width, minWidth: width, maxWidth: width });
          head.add(label);
        } else {
          label.set({ minWidth: 0, allowShrinkX: true, allowGrowX: true });
          head.add(label, { flex: 1 });
        }
      });
      return head;
    },

    /** Eklenti adından türeyen kimlik rengi (karttaki baş harf rozeti; qooxdoo hsl() bilmez → "#rrggbb"). */
    __color(name) {
      let h = 0;
      for (let i = 0; i < name.length; i++) {
        h = (h * 31 + name.charCodeAt(i)) % 360;
      }
      const s = 0.48;
      const l = 0.45;
      const a = s * Math.min(l, 1 - l);
      const f = n => {
        const k = (n + h / 30) % 12;
        const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
        return Math.round(255 * c).toString(16).padStart(2, "0");
      };
      return "#" + f(0) + f(8) + f(4);
    },

    /** Küçük renkli etiket (rich HTML parçası). */
    __chip(text, kind) {
      const c = {
        ok: ["#1e8e3e", "rgba(30,142,62,.14)"], idle: ["#5f6368", "rgba(128,134,139,.18)"], info: ["#1a73e8", "rgba(26,115,232,.14)"],
        warn: ["#b06000", "rgba(227,116,0,.16)"]
      }[kind] || ["#5f6368", "rgba(128,134,139,.18)"];
      return `<span style="font-size:11px;font-weight:bold;padding:2px 8px;border-radius:9px;color:${c[0]};background:${c[1]}">${qx.bom.String.escape(text)}</span>`;
    },

    /** Tek eklenti satırı (kompakt liste — kullanıcı isteği 2026-12-21): sütunlar COLS genişliğinde, satırlar dönüşümlü zeminli. */
    __card(ext, canChange, index = 0) {
      const S = ankamon.ui.ExtensionsSettings;
      const F = ankamon.util.Format;
      const esc = v => qx.bom.String.escape(String(v == null ? "" : v));
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(10).set({ alignY: "middle" })).set({
        padding: [5, 10], minHeight: 40, allowGrowY: false, backgroundColor: index % 2 ? null : "surface",
        decorator: new qx.ui.decoration.Decorator().set({ widthBottom: 1, color: "app-border" })
      });
      const cell = (key, widget) => {
        const width = S.COLS.find(c => c[0] === key)[2];
        if (width) {
          widget.set({ width, minWidth: width, maxWidth: width, allowShrinkX: false });
          row.add(widget);
        } else {
          widget.set({ minWidth: 0, allowShrinkX: true, allowGrowX: true });
          row.add(widget, { flex: 1 });
        }
      };

      // Rozet: eklentinin extension.json "badge"ı (ör. Antivirüs = AV; kullanıcı isteği 2026-12-12), yoksa ad başharfi.
      const initial = ext.badge || (ext.title || ext.name).trim().charAt(0).toUpperCase();
      const badge = new qx.ui.basic.Atom(initial).set({
        rich: false, center: true, height: 28, allowGrowY: false, alignY: "middle", font: "bold",
        textColor: "#ffffff", backgroundColor: this.__color(ext.name),
        decorator: new qx.ui.decoration.Decorator().set({ radius: 7 })
      });
      badge.getChildControl("label").setTextColor("#ffffff");
      cell("badge", badge);

      const name = new qx.ui.basic.Label(`<b>${esc(ext.title)}</b><br><span style="opacity:.6;font-size:11px">${esc(ext.name)}` +
        (ext.version ? ` · v${esc(ext.version)}` : "") + "</span>").set({ rich: true, toolTipText: ext.title });
      cell("name", name);

      // Kısa açıklama: eklentinin kendi "summary"si, yoksa açıklamanın ilk cümlesi; tek satır, tam metin ipucunda.
      let desc = (ext.summary || "").replace(/\s+/g, " ").trim();
      if (!desc) {
        const full = (ext.description || "").replace(/\s+/g, " ").trim();
        desc = (/^.*?[.!?](?=\s|$)/.exec(full) || [full])[0] || "Açıklama yok.";
      }
      cell("desc", new qx.ui.basic.Label(desc).set({
        rich: false, textColor: "app-muted", alignY: "middle", toolTipText: ext.description || desc
      }));

      cell("state", new qx.ui.basic.Label(this.__chip(ext.enabled ? "Etkin" : "Pasif", ext.enabled ? "ok" : "idle")).set({
        rich: true, alignY: "middle"
      }));

      const kindText = { open: ["Açık kaynak", "info"], commercial: ["Ticari", "warn"], unknown: ["Belirtilmemiş", "idle"] }[ext.license_kind]
        || ["Belirtilmemiş", "idle"];
      // Tek satır (white-space:nowrap): uzun lisans adı kısalır, tamamı ipucunda.
      cell("license", new qx.ui.basic.Label('<span style="white-space:nowrap">' +
        (ext.license ? `${esc(ext.license.length > 12 ? ext.license.slice(0, 11) + "…" : ext.license)} ` : "") +
        this.__chip(kindText[0], kindText[1]) + "</span>").set({ rich: true, alignY: "middle", toolTipText: ext.license || null }));

      cell("installed", new qx.ui.basic.Label(ext.installed_at ? F.dateTime(ext.installed_at) : "—").set({ alignY: "middle" }));

      const src = ext.source === "zip" ? "zip ile" : ext.source === "git" ? "git" : ext.source ? "elle" : "—";
      cell("source", new qx.ui.basic.Label(`<span style="opacity:.7">${esc(src)}${ext.commit ? " · " + esc(ext.commit) : ""}</span>`).set({
        rich: true, alignY: "middle", toolTipText: ext.commit ? `Kaynak: ${src}, sürüm işareti ${ext.commit}` : null
      }));

      // Düğmeler: Ayarlar (ayarı/sekmesi varsa) ve Kaldır.
      const foot = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignX: "right", alignY: "middle" }));
      const tabs = ankamon.ext.Extensions.settingsTabs(ext.name);
      const configurable = (ext.settings && ext.settings.length) || tabs.length;
      if (configurable) {
        const settings = new qx.ui.form.Button("Ayarlar").set({ toolTipText: "Eklentinin ayarlarını aç", padding: [2, 8] });
        settings.addListener("execute", () => this.__openSettings(ext, tabs));
        foot.add(settings);
      }
      const remove = new qx.ui.form.Button("Kaldır").set({
        enabled: canChange, padding: [2, 8],
        toolTipText: canChange ? "Eklentiyi sunucudan tamamen sil" : "Kaldırma kapalı (yetki yok, yardımcı kurulu değil ya da başka bir işlem sürüyor)"
      });
      remove.addListener("execute", () => this.__confirmRemove(ext));
      foot.add(remove);
      cell("actions", foot);
      // Çift tık: ayarlar (varsa).
      if (configurable) {
        row.addListener("dblclick", () => this.__openSettings(ext, tabs));
      }
      return row;
    },

    /** Eklenti ayarları penceresi: açıklama + şema formu (+ eklentinin ek sekmeleri). */
    __openSettings(ext, tabs) {
      const D = ankamon.ui.Dialog;
      const win = D.window(`${ext.title} — Ayarlar`, tabs.length ? 980 : 600, { maximizable: true });
      if (tabs.length) {
        win.set({ height: Math.min(700, qx.core.Init.getApplication().getRoot().getBounds().height - 60), resizable: true });
      }
      const body = new qx.ui.container.Composite(new qx.ui.layout.VBox(8));
      const { save, view, form } = this.__fillBody(body, ext, tabs);
      if (form) {
        const initial = form.values();
        const follow = msg => {
          const { name, values } = msg.getData();
          Object.keys(name === ext.name ? values : {}).forEach(key => {
            const field = form.getField(key);
            const current = form.values()[key];
            // Kullanıcının burada yazıp kaydetmediği değere dokunulmaz (yeni değer, kendi kaydettiği de olabilir).
            if (field instanceof qx.ui.form.AbstractField && (current === initial[key] || current === values[key])) {
              initial[key] = String(values[key]);
              field.setValue(initial[key]);
            }
          });
        };
        qx.event.message.Bus.subscribe(this.constructor.CHANGED, follow, this);
        win.addListener("close", () => qx.event.message.Bus.unsubscribe(this.constructor.CHANGED, follow, this));
      }
      win.add(body, { flex: 1 });
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      // Kaydet, Kapat'ın yanında (kullanıcı isteği 2026-12-12). Sekmeli pencerede yalnız «Ayarlar» sekmesindeyken görünür:
      // öteki sekmelerin kendi içeriği vardır, bu düğme eklentinin ayar formunu kaydeder.
      if (save) {
        if (view) {
          const sync = () => save.setVisibility(view.getSelection()[0] && view.getSelection()[0].getUserData("key") == null
            ? "visible" : "excluded");
          view.addListener("changeSelection", sync);
          sync();
        }
        D.buttons(win, [save, close]);
      } else {
        D.buttons(win, [close]);
      }
      win.open();
    },

    /** Kompakt pencere kabuğu: başlık, gövde widget'ları, düğme etiketleri. @return {Promise<Boolean>} onaylandı mı */
    __compact(caption, widgets, okLabel, danger) {
      return new Promise(resolve => {
        const D = ankamon.ui.Dialog;
        const win = D.window(caption, 400);
        win.set({ contentPadding: [12, 14], showMinimize: false, showMaximize: false, allowMaximize: false });
        win.getLayout().setSpacing(8);
        let answer = false;
        widgets.forEach(w => win.add(w));
        const cancel = new qx.ui.form.Button("Vazgeç");
        const ok = new qx.ui.form.Button(okLabel);
        if (danger) {
          ok.set({ textColor: "#c5221f", font: "bold" });
        }
        cancel.addListener("execute", () => win.close());
        ok.addListener("execute", () => {
          answer = true;
          win.close();
        });
        win.addListener("close", () => resolve(answer));
        D.buttons(win, [cancel, ok]);
        win.open();
      });
    },

    __para(html, muted) {
      return new qx.ui.basic.Label(html).set({ rich: true, wrap: true, allowGrowX: true, textColor: muted ? "app-muted" : null });
    },

    /**
     * Eklenti kapatılmadan/kaldırılmadan önce ona bağlı zamanlanmış görevler (kullanıcı isteği 2026-12-20): hangi eklenti olursa
     * olsun (hazır komutu, görev türü ya da başka işlemin o işletim sistemindeki betiği) çalışmayacak görevler adıyla sayılır.
     * Sorgu başarısız olursa işlem engellenmez, yalnız denetlenemediği yazılır.
     * @param removing {Boolean} kaldırma mı (yoksa kapatma)
     * @return {Promise<qx.ui.core.Widget|null>} uyarı kutusu; bağlı görev yoksa null
     */
    async __scheduleWarning(ext, removing) {
      const esc = qx.bom.String.escape;
      let data;
      try {
        data = await ankamon.io.Api.get("/extensions/schedules", { name: ext.name });
      } catch (e) {
        return this.__para("Bu eklentiye bağlı zamanlanmış görev olup olmadığı denetlenemedi.", true);
      }
      const list = data.schedules || [];
      const hidden = data.hidden || 0;
      if (!list.length && !hidden) {
        return null;
      }
      const items = list.slice(0, 10).map(s => `<li><b>${esc(s.name)}</b>` +
        (s.title && s.title !== s.name ? ` — ${esc(s.title)}` : "") +
        ` <span style="opacity:.7">${[s.builtin ? "sistem görevi" : "", s.enabled ? "" : "durdurulmuş",
          s.partial ? `yalnız ${esc(s.partial)} cihazlarda çalışmaz` : ""].filter(Boolean).map(t => `(${t})`).join(" ")}</span></li>`);
      const more = [list.length > 10 ? `<li>… ve ${list.length - 10} görev daha</li>` : "",
        hidden ? `<li>${hidden} sistem görevi (yalnız sistem sahibi görür)</li>` : ""].join("");
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(4)).set({ padding: [8, 10], decorator: "main" });
      box.add(this.__para(`<b style="color:#c5221f">⚠ Bu eklentiye bağlı ${list.length + hidden} zamanlanmış görev var</b>`));
      box.add(this.__para(`Eklenti ${removing ? "kaldırılınca" : "devre dışı kalınca"} şu görevler çalışmaz:` +
        `<ul style="margin:4px 0 0 18px;padding:0">${items.join("")}${more}</ul>`));
      box.add(this.__para("Görevler silinmez: " + (removing ? "eklenti yeniden kurulursa" : "eklenti yeniden etkinleştirilirse") +
        " kaldıkları yerden sürer. Artık gerekmiyorlarsa Sistem ▸ Zamanlanmış görevler'den durdurabilir ya da silebilirsiniz.", true));
      return box;
    },

    async __confirmRemove(ext) {
      const esc = qx.bom.String.escape;
      const warning = await this.__scheduleWarning(ext, true);
      // Tamamen silme (kullanıcı isteği 2026-12-20): işaretlenirse ayarlar ve veritabanı verileri de gider.
      let withData = false;
      const purge = new qx.ui.form.CheckBox("Ayarlarını ve verilerini de sil (geri alınamaz)");
      purge.addListener("changeValue", e => (withData = e.getData())); // pencere kapanınca kutu yok edilir
      const ok = await this.__compact("Eklentiyi kaldır", [
        this.__para(`<b>${esc(ext.title)}</b> <span style="opacity:.6">(${esc(ext.name)}${ext.version ? " v" + esc(ext.version) : ""})</span> sunucudan silinecek.`),
        this.__para("Eklentinin dosyaları kalıcı olarak silinir. Aşağıdaki kutu işaretlenmezse ayarları ve veritabanı verileri korunur; aynı eklenti yeniden kurulursa geri gelir. " +
          "İmaj yeniden derlenir ve Ankamon yeniden başlar (birkaç dakika sürer); öteki bağlı kullanıcılar önceden uyarılır. " +
          "Bir sorun çıkarsa değişiklik otomatik geri alınır.", true),
        purge,
        ...(warning ? [warning] : [])
      ], warning ? "Yine de kaldır" : "Kaldır", true);
      if (!ok || this.__busy) {
        return;
      }
      this.__busy = true;
      try {
        await ankamon.io.Api.del("/extensions", { name: ext.name, purge: withData });
      } catch (e) {
        this.__busy = false;
        ankamon.ui.Dialog.error(e);
        this._load();
        return;
      }
      await ankamon.ui.system.ExtensionOperation.run("Eklenti kaldırılıyor", `${ext.title} (${ext.name})`);
      this.__busy = false;
      this._load();
    },

    /** .zip seç → sunucuda doğrula → özeti onaylat → kur. */
    async __pickAndInstall() {
      if (this.__busy) {
        return;
      }
      const S = ankamon.ui.ExtensionsSettings;
      const picked = await ankamon.ui.files.BulkIo.pick(false);
      if (!picked.length) {
        return;
      }
      const file = picked[0].file;
      if (!/\.zip$/i.test(file.name)) {
        ankamon.ui.Dialog.alert("Yalnız .zip dosyası yüklenebilir (eklenti dizinini zip'leyin).", "Eklenti yükle");
        return;
      }
      if (file.size > S.MAX_ZIP_BYTES) {
        ankamon.ui.Dialog.alert(`Dosya çok büyük (${ankamon.util.Format.bytes(file.size)}); en çok ${ankamon.util.Format.bytes(S.MAX_ZIP_BYTES)}.`, "Eklenti yükle");
        return;
      }
      this.__busy = true;
      this.__upload.setEnabled(false);
      this.__upload.setLabel("Denetleniyor…");
      let info;
      try {
        const data = await this.__readBase64(file);
        info = await ankamon.io.Api.post("/extensions/stage", { filename: file.name, data });
      } catch (e) {
        this.__busy = false;
        this.__upload.setLabel("Eklenti yükle…");
        this._load();
        ankamon.ui.Dialog.error(e);
        return;
      }
      this.__upload.setLabel("Eklenti yükle…");
      const esc = qx.bom.String.escape;
      const F = ankamon.util.Format;
      const replace = info.exists;
      const ok = await this.__compact(replace ? "Eklentiyi güncelle" : "Eklenti yükle", [
        this.__para(`<div style="font-size:14px"><b>${esc(info.title)}</b></div>` +
          `<div style="opacity:.65">${esc(info.name)}${info.version ? " · v" + esc(info.version) : ""} · ${info.files} dosya · ${esc(F.bytes(info.size))}</div>`),
        this.__para(replace
          ? `Bu eklenti zaten kurulu${info.current_version ? " (v" + esc(info.current_version) + ")" : ""}; yeni dosyalarla <b>değiştirilecek</b>. Ayarları ve verileri korunur.`
          : "Yeni eklenti olarak kurulacak.", true),
        this.__para("İmaj yeniden derlenir ve Ankamon yeniden başlar (birkaç dakika sürer); öteki bağlı kullanıcılar önceden uyarılır. " +
          "Bir sorun çıkarsa değişiklik otomatik geri alınır.", true)
      ], replace ? "Güncelle ve yeniden başlat" : "Kur ve yeniden başlat", false);
      if (!ok) {
        try {
          await ankamon.io.Api.del("/extensions/stage", { name: info.name });
        } catch (e) {
          // hazırlık dizini bir saat sonra zaten temizlenir
        }
        this.__busy = false;
        this._load();
        return;
      }
      try {
        await ankamon.io.Api.post("/extensions/install", { name: info.name });
      } catch (e) {
        this.__busy = false;
        ankamon.ui.Dialog.error(e);
        this._load();
        return;
      }
      await ankamon.ui.system.ExtensionOperation.run(replace ? "Eklenti güncelleniyor" : "Eklenti kuruluyor", `${info.title} (${info.name})`);
      this.__busy = false;
      this._load();
    },

    /** Dosyayı base64 metne çevirir (JSON gövdede taşınır). */
    __readBase64(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
        reader.onerror = () => reject(new Error("Dosya okunamadı."));
        reader.readAsDataURL(file);
      });
    },

    /** Pencere gövdesi: açıklama + form ya da sekmeler. @return {Map} {save: Kaydet düğmesi ya da null, view: sekme görünümü ya da null, form: ayar formu} */
    __fillBody(body, ext, tabs) {
      const esc = v => qx.bom.String.escape(String(v == null ? "" : v));
      if (ext.description) {
        body.add(new qx.ui.basic.Label(esc(ext.description)).set({ rich: true, wrap: true, textColor: "app-muted", maxWidth: 940 }));
      }
      const { pane: settingsPane, save, form } = this.__settingsPane(ext);
      if (!tabs.length) {
        body.add(settingsPane);
        return { save, view: null, form };
      }
      const view = new qx.ui.tabview.TabView().set({ contentPadding: [10, 4, 4, 4] });
      const first = new qx.ui.tabview.Page("Ayarlar");
      first.setLayout(new qx.ui.layout.VBox(8));
      first.add(settingsPane);
      view.add(first);
      tabs.forEach(spec => {
        const page = new qx.ui.tabview.Page(spec.label);
        page.setLayout(new qx.ui.layout.Grow());
        page.setUserData("key", spec.key);
        // İçerik ilk seçilişte kurulur: açılmayan sekme sunucuya istek atmaz.
        page.addListenerOnce("appear", () => {
          try {
            page.add(spec.create());
          } catch (e) {
            page.add(new qx.ui.basic.Label("Sekme kurulamadı: " + esc(e && e.message)).set({ rich: true }));
          }
        });
        view.add(page);
      });
      body.add(view, { flex: 1 });
      return { save, view, form };
    },

    /** Şema formu (şeması yoksa bilgi satırı). @return {Map} {pane, form, save: Kaydet düğmesi — pencerenin düğme sırasına konur — ya da null} */
    __settingsPane(ext) {
      const pane = new qx.ui.container.Composite(new qx.ui.layout.VBox(8)).set({ maxWidth: 560 });
      if (!ext.settings || !ext.settings.length) {
        pane.add(new qx.ui.basic.Label("Bu eklentinin ayarı yok.").set({ textColor: "app-muted" }));
        return { pane, save: null };
      }
      const form = this.__buildForm(ext);
      pane.add(form);
      const u = this.__user;
      if (u && !u.is_admin && !(u.features || []).includes("system.extensions.manage")) {
        form.setEnabled(false);
        pane.add(new qx.ui.basic.Label("Eklentiler: yalnız Görür yetkiniz var — ayarlar değiştirilemez.").set({ textColor: "app-muted" }));
        return { pane, save: null };
      }
      const save = new qx.ui.form.Button("Kaydet");
      save.addListener("execute", async () => {
        save.setEnabled(false);
        let reloading = false;
        try {
          const values = form.values();
          // Kapatılıyorsa bağlı zamanlanmış görevler için uyarı (kullanıcı isteği 2026-12-20).
          const closing = ext.enabled && Object.prototype.hasOwnProperty.call(values || {}, "enabled") && !this.__isOn(values.enabled);
          const warning = closing ? await this.__scheduleWarning(ext, false) : null;
          if (warning && !(await this.__compact("Eklentiyi devre dışı bırak", [
            this.__para(`<b>${qx.bom.String.escape(ext.title)}</b> eklentisi devre dışı bırakılacak.`), warning
          ], "Yine de devre dışı bırak", true))) {
            return; // vazgeçildi: hiçbir ayar kaydedilmedi
          }
          await ankamon.io.Api.put("/extensions/settings", { name: ext.name, values });
          qx.event.message.Bus.dispatchByName(this.constructor.CHANGED, { name: ext.name, values });
          if (this.__frontendStale(ext, values)) {
            // Eklenti açıldı ya da kapandı ve ön yüze katılıyor (sol menü, sekmeler, sağ menü maddeleri…): bunlar yalnız sayfa
            // açılırken kurulur, sayfa yenilenir (kullanıcı isteği 2026-12-18). Yenilenince Sistem ▸ Eklentiler'e dönülür
            // (Shell son açık sayfa ve sekmeyi hatırlar).
            reloading = true;
            save.setLabel("Kaydedildi ✓ — sayfa yenileniyor…");
            qx.event.Timer.once(() => window.location.reload(), null, 700);
            return;
          }
          // Onay penceresi yok (kullanıcı isteği 2026-12-12): düğme kısaca «Kaydedildi ✓» der.
          save.setLabel("Kaydedildi ✓");
          qx.event.Timer.once(() => !save.isDisposed() && save.setLabel("Kaydet"), null, 1500);
          this._load(); // parolaları yeniden maskeleyip saklı değerleri tazeler
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        } finally {
          if (!reloading) {
            save.setEnabled(true);
          }
        }
      });
      return { pane, save, form };
    },

    /** Onay kutusu ayarının değeri (form boolean ya da metin verir) işaretli mi. */
    __isOn(value) {
      return value === true || value === "1" || value === "true";
    },

    /**
     * Kaydedilen değerlerle ön yüz eskidi mi: «enabled» ayarı bu sayfa açılırken yüklenen durumdan (Extensions.enabled) farklı
     * ve eklentinin ön yüz sınıfı (ankamonext.<ad>.Extension) pakette. Eklentiler menü, sekme ve kancalarını yalnız açılışta ve
     * yalnız etkinlerse kurar (Extensions.start); ön yüzü olmayan eklentide yenileme gerekmez.
     */
    __frontendStale(ext, values) {
      if (!values || !Object.prototype.hasOwnProperty.call(values, "enabled")) {
        return false;
      }
      return this.__isOn(values.enabled) !== ankamon.ext.Extensions.enabled(ext.name) && !!qx.Class.getByName(`ankamonext.${ext.name}.Extension`);
    },

    /** Ayar etiketi: SETTING_LABEL_WIDTH'ten uzunsa alt satıra iner (kutu daralmasın); sondaki parantezli açıklama soluk yazılır. */
    __settingLabel(text) {
      const esc = qx.bom.String.escape;
      const m = /^(.*?\S)\s*(\([^()]*\))$/.exec(String(text).trim());
      const html = m ? `${esc(m[1])} <span style="opacity:.65">${esc(m[2])}</span>` : esc(String(text));
      return new qx.ui.basic.Label(html).set({ rich: true, wrap: true, maxWidth: ankamon.ui.ExtensionsSettings.SETTING_LABEL_WIDTH });
    },

    /** Şemadan (ext.settings) alanları olan ankamon.ui.Form. Değerler ext.values'tan yüklenir. */
    __buildForm(ext) {
      const form = new ankamon.ui.Form();
      ext.settings.forEach(param => {
        const key = param.key;
        const label = this.__settingLabel(param.label || key);
        const value = ext.values ? ext.values[key] : undefined;
        const type = param.type || "text";
        if (type === "select") {
          const options = (param.options || []).map(o => ({ value: o.value, label: o.label }));
          form.select(key, label, options, value != null ? value : param.default);
        } else if (type === "checkbox") {
          form.check(key, label, value === true || value === "1" || value === "true");
        } else if (type === "password") {
          const field = new qx.ui.form.PasswordField().set({
            placeholder: value === "***" ? "kayıtlı — değiştirmek için yazın" : (param.placeholder || "")
          });
          if (value === "***") {
            field.setValue("***"); // dokunulmazsa sunucu mevcut parolayı korur
          }
          form.addField(key, label, field);
        } else { // text, number (sayı denetimi sunucuda)
          const field = new qx.ui.form.TextField(value != null ? String(value) : "").set({
            placeholder: param.placeholder || ""
          });
          if (param.core_source && (ext.core_locked || []).includes(key)) {
            // Asıl kaynak çekirdek ayarı ve orada dolu (Extensions::coreLocked): burada değiştirilmez.
            field.set({ readOnly: true, toolTipText: "Ayarlar ▸ Kuruluş'ta kayıtlı (asıl kaynak) — değiştirmek için Ayarlar ▸ Kuruluş'u düzenleyin." });
          } else if (param.core_source) {
            field.setToolTipText("Ayarlar ▸ Kuruluş'ta henüz girilmemiş: burada yazılan değer eklentinin kendi ayarına kaydedilir. " +
              "Kuruluş'a girildiğinde oradaki değer geçerli olur (asıl kaynak Ayarlar ▸ Kuruluş).");
          } else if (param.default_from) {
            // Sunucu boş ayarı çekirdek ayarından doldurur (ExtensionsApi default_from); aynı değer kalırsa izlemeyi sürdürür.
            field.setToolTipText("Ayarlar ▸ Kuruluş'tan otomatik dolar; değiştirmezseniz oradaki değişikliği izler.");
          }
          form.addField(key, label, field);
        }
      });
      return form;
    }
  }
});
