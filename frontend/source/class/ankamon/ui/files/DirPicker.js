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
 * Küçük dizin gezgini (kullanıcı isteği 2026-12-24 — ilk kullanan: antivirüs «Dizin tara»): cihazın kök dosya sisteminden
 * («/»; Windows'ta sürücüler) başlar, çift tıkla / Enter ile dizine girilir, «Yukarı» ile çıkılır; «Ekle» seçili dizinin
 * (seçim yoksa bulunulan dizinin) yolunu "pick" olayıyla verir — yolu kullanan pencere kendi listesine ekler. Liste
 * gelirken «Liste alınıyor…» yazar. Yalnız alt dizin adları okunur (dosya yok): dosya servisi /dirs ucu (Api.dirs).
 *
 * Birden çok cihaz verilirse (aynı işletim sistemi ailesinden) gezinilen cihaz seçilebilir — varsayılan ilk çevrim içi
 * cihaz; seçilen yol çağıranın bütün cihazlarına uygulanır (yol bir cihazda yoksa o cihazın işi bildirir).
 * Yollar: Linux'ta tam yol (/home/ogretmen), Windows'ta C:\Users\ogretmen biçimi (servisin sanal yolu /C:/… çevrilir).
 */
qx.Class.define("ankamon.ui.files.DirPicker", {
  extend: qx.ui.container.Composite,

  events: {
    /** Eklenecek yol (String; Windows'ta C:\…). */
    pick: "qx.event.type.Data"
  },

  /**
   * @param devices {Array} [{id, label|hostname|ip, online, os_family}] — aynı aileden
   * @param opts {Map?} {height: liste yüksekliği, start: başlangıç sanal yolu (varsayılan "/"), arrow: true → «Ekle» gezginin altında
   *   durmaz, yalnız sağa ok taşıyan düğme olur; çağıran onu gezginle kendi listesi arasına koyar (getAddButton — kullanıcı isteği 2026-12-27)}
   */
  construct(devices, opts = {}) {
    super(new qx.ui.layout.VBox(4));
    this.__devices = devices || [];
    this.__family = ((this.__devices[0] || {}).os_family || (this.__devices[0] || {}).family || "linux") === "windows" ? "windows" : "linux";
    this.__path = opts.start || "/";
    this.__seq = 0;
    const name = d => d.label || d.hostname || d.ip || "#" + d.id;

    if (this.__devices.length > 1) {
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
      row.add(new qx.ui.basic.Label("Gezilen cihaz:").set({ textColor: "app-muted" }));
      const box = this.__deviceBox = new qx.ui.form.SelectBox().set({ allowGrowX: true,
        toolTipText: "Dizinler bu cihazda gezilir; seçtiğiniz yol işlemdeki bütün cihazlara uygulanır." });
      const first = this.__devices.find(d => d.online) || this.__devices[0];
      this.__devices.forEach(d => {
        const item = new qx.ui.form.ListItem(name(d) + (d.online === false ? " (çevrim dışı)" : ""), null, d.id);
        box.add(item);
        if (d === first) {
          box.setSelection([item]);
        }
      });
      box.addListener("changeSelection", () => this.__started && this.__load(this.__path));
      row.add(box, { flex: 1 });
      this.add(row);
    }

    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(4).set({ alignY: "middle" }));
    const small = (label, tip) => new qx.ui.form.Button(label).set({ padding: [1, 6], allowGrowY: false, focusable: false, toolTipText: tip });
    this.__up = small("↑", "Bir üst dizin");
    this.__up.addListener("execute", () => this.__load(this.__parent(this.__path)));
    bar.add(this.__up);
    this.__where = new qx.ui.basic.Label("").set({ font: "app-mono", alignY: "middle", allowGrowX: true, allowShrinkX: true,
      selectable: true });
    bar.add(this.__where, { flex: 1 });
    const refresh = small("⟳", "Listeyi yenile");
    refresh.addListener("execute", () => this.__load(this.__path));
    bar.add(refresh);
    this.add(bar);

    this.__list = new qx.ui.form.List().set({ height: opts.height || 150, selectionMode: "single" });
    this.__list.addListener("dblclick", () => this.__enterSelected());
    this.__list.addListener("keypress", e => {
      if (e.getKeyIdentifier() === "Enter") {
        this.__enterSelected();
      } else if (e.getKeyIdentifier() === "Backspace") {
        this.__load(this.__parent(this.__path));
      }
    });
    this.__list.addListener("changeSelection", () => this.__syncAdd());
    this.add(this.__list, { flex: 1 });

    const foot = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
    this.__status = new qx.ui.basic.Label("").set({ textColor: "app-muted", font: "small", rich: true, allowShrinkX: true });
    foot.add(this.__status, { flex: 1 });
    this.__arrow = !!opts.arrow;
    this.__add = new qx.ui.form.Button(this.__arrow ? ankamon.ui.IconSet.svg("arrowRight", 18) : "Ekle").set({ allowGrowY: false,
      rich: this.__arrow, padding: this.__arrow ? [6, 8] : [2, 10] });
    this.__add.addListener("execute", () => this.__pickSelected());
    if (!this.__arrow) {
      foot.add(this.__add);
    }
    this.add(foot);
    this.__syncAdd();
  },

  members: {
    __devices: null,
    __family: null,
    __deviceBox: null,
    __path: null,
    __seq: 0,
    __started: false,
    __loading: false,
    __up: null,
    __where: null,
    __list: null,
    __status: null,
    __add: null,
    __arrow: false,

    /** Listeyi ilk kez getirir (pencere açılır açılmaz ya da gezgin ilk göründüğünde çağrılır). */
    start() {
      if (!this.__started) {
        this.__started = true;
        this.__load(this.__path);
      }
    },

    /** Sağa ok düğmesi (opts.arrow): seçili (seçim yoksa bulunulan) dizini ekler; yerini çağıran belirler. @return {qx.ui.form.Button} */
    getAddButton() {
      return this.__add;
    },

    /** @return {String} işletim sistemi ailesi (linux | windows) */
    getFamily() {
      return this.__family;
    },

    __deviceId() {
      if (this.__deviceBox) {
        const sel = this.__deviceBox.getSelection()[0];
        return sel ? sel.getModel() : null;
      }
      return (this.__devices[0] || {}).id;
    },

    __parent(path) {
      if (!path || path === "/") {
        return "/";
      }
      const cut = path.replace(/\/+$/, "").lastIndexOf("/");
      return cut <= 0 ? "/" : path.slice(0, cut);
    },

    __child(name) {
      return (this.__path === "/" ? "" : this.__path.replace(/\/+$/, "")) + "/" + name;
    },

    /** Sanal yol → kullanıcının göreceği / taramaya gidecek yol. */
    __display(path) {
      if (this.__family !== "windows") {
        return path;
      }
      if (path === "/") {
        return "";
      }
      if (path === "/home" || path.startsWith("/home/")) {
        return "C:\\Users" + path.slice(5).replace(/\//g, "\\");
      }
      const p = path.replace(/^\/+/, "").replace(/\//g, "\\");
      return /^[A-Za-z]:$/.test(p) ? p + "\\" : p;
    },

    async __load(path) {
      const seq = ++this.__seq;
      const id = this.__deviceId();
      this.__loading = true;
      this.__list.removeAll();
      const wait = new qx.ui.form.ListItem("Liste alınıyor…").set({ enabled: false, textColor: "app-muted" });
      this.__list.add(wait);
      this.__where.setValue(this.__display(path) || "Bu bilgisayar (sürücüler)");
      this.__status.setValue("");
      this.__up.setEnabled(false);
      this.__syncAdd();
      let res;
      try {
        res = await ankamon.ui.files.Api.dirs(id, path);
      } catch (e) {
        if (seq !== this.__seq || this.isDisposed()) {
          return;
        }
        this.__loading = false;
        this.__list.removeAll();
        const msg = String((e && e.message) || e);
        this.__list.add(new qx.ui.form.ListItem("Liste alınamadı").set({ enabled: false, textColor: "error" }));
        this.__status.setValue(qx.bom.String.escape(msg) + (path !== "/" ? "" : " — yolu elle de yazabilirsiniz."));
        this.__up.setEnabled(path !== "/");
        this.__syncAdd();
        return;
      }
      if (seq !== this.__seq || this.isDisposed()) {
        return; // daha yeni bir istek var (hızlı gezinme / cihaz değişti)
      }
      this.__loading = false;
      this.__path = res.path || path;
      if (this.__family === "windows" && res.real && res.real !== "/") {
        this.__where.setValue(res.real.replace(/\//g, "\\"));
      } else {
        this.__where.setValue(this.__display(this.__path) || "Bu bilgisayar (sürücüler)");
      }
      this.__list.removeAll();
      const icon = ankamon.ui.IconSet.svg("folder", 14, "display:inline-block;vertical-align:-2px;margin-right:5px;opacity:.75");
      (res.dirs || []).forEach(n => {
        const item = new qx.ui.form.ListItem(icon + qx.bom.String.escape(n), null, n).set({ rich: true });
        this.__list.add(item);
      });
      if (!(res.dirs || []).length) {
        this.__list.add(new qx.ui.form.ListItem("(alt dizin yok)").set({ enabled: false, textColor: "app-muted" }));
      }
      this.__status.setValue(res.truncated ? `İlk ${res.dirs.length} dizin gösteriliyor.` : "");
      this.__up.setEnabled(this.__path !== "/");
      this.__syncAdd();
    },

    __selectedName() {
      const sel = this.__list.getSelection()[0];
      return sel && sel.getEnabled() ? sel.getModel() : null;
    },

    __enterSelected() {
      const n = this.__selectedName();
      if (n && !this.__loading) {
        this.__load(this.__child(n));
      }
    },

    __syncAdd() {
      const n = this.__selectedName();
      const atRoot = this.__path === "/";
      // Windows'ta kök sürücü listesidir: yalnız bir sürücü seçiliyken eklenir.
      const ok = !this.__loading && (!!n || !(atRoot && this.__family === "windows"));
      this.__add.setEnabled(ok);
      const what = n ? "Seçili dizini ekle" : "Bu dizini ekle";
      const path = ok ? this.__display(n ? this.__child(n) : this.__path) : "";
      if (this.__arrow) {
        this.__add.setToolTipText(what + (path ? ": " + path : ""));
      } else {
        this.__add.setLabel(what);
        this.__add.setToolTipText(path ? "Yol: " + path : null);
      }
    },

    __pickSelected() {
      const n = this.__selectedName();
      const path = this.__display(n ? this.__child(n) : this.__path);
      if (path) {
        this.fireDataEvent("pick", path);
      }
    }
  }
});
