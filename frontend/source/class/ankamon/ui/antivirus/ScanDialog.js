/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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
 * Antivirüs taraması başlatma, kaynak kademesi ve ayar pencereleri (Sağlık ▸ Antivirüs, cihaz sağ menüsü ve araç çubuğu;
 * kullanıcı isteği 2026-12-01). Kademe adları ve durumlar tek yerde: LEVELS, STATUS.
 */
qx.Class.define("ankamon.ui.antivirus.ScanDialog", {
  type: "static",

  statics: {
    LEVELS: { 1: "Çok düşük", 2: "Düşük", 3: "Orta", 4: "Yüksek", 5: "Çok yüksek" },
    LEVEL_HINTS: { 1: "çeyrek çekirdek", 2: "yarım çekirdek", 3: "bir çekirdek", 4: "iki çekirdek", 5: "dört çekirdeğe kadar" },
    STATUS: { queued: "Sırada", running: "Sürüyor", paused: "Duraklatıldı", device_off: "Cihaz kapandı", partial: "Yarım",
      done: "Bitti", error: "Hata", cancelled: "İptal edildi" },
    ENGINES: { auto: "Seçilecek", central: "Merkezde", local: "Cihazda", defender: "Defender" },
    KINDS: { dir: "Dizin", full: "Tam", reference: "Referans" },

    levelBox(value) {
      const box = new qx.ui.form.SelectBox();
      Object.entries(this.LEVELS).forEach(([k, label]) => {
        const item = new qx.ui.form.ListItem(`${label} (${this.LEVEL_HINTS[k]})`, null, Number(k));
        box.add(item);
        if (Number(k) === value) {
          box.setSelection([item]);
        }
      });
      return box;
    },

    /**
     * @param devices {Array} [{id, label|hostname|ip}] @param opts {Map?} {path, onStarted}
     */
    open(devices, opts = {}) {
      const esc = qx.bom.String.escape;
      const name = d => d.label || d.hostname || d.ip || "#" + d.id;
      const win = ankamon.ui.Dialog.window("Antivirüs taraması — " + (devices.length > 1 ? devices.length + " cihaz" : name(devices[0])), 560);
      const dir = new qx.ui.form.RadioButton("Dizin tara");
      const full = new qx.ui.form.RadioButton("Cihazın tamamını tara");
      new qx.ui.form.RadioGroup(dir, full);
      win.add(dir);
      const paths = new qx.ui.form.TextArea(opts.path || "/home").set({ height: 70, marginLeft: 22, font: "app-mono",
        toolTipText: "Her satıra bir dizin (tam yol). Windows'ta ör. C:\\Users" });
      win.add(paths);
      win.add(full);
      const warning = new qx.ui.basic.Label(
        "Tam tarama uzun sürebilir (ölçümde yaklaşık 2 saat) ve cihazın kaynaklarını kullanır: yerel taramada yaklaşık 1–1,2 GB " +
        "bellek gerekir, kademe belleği azaltmaz. Önce kullanıcı dosyaları ve takılı diskler, en son sistem dosyaları taranır. " +
        "Cihaz kapanırsa açılınca kaldığı yerden sürer.").set({ rich: true, wrap: true, textColor: "app-warn", marginLeft: 22 });
      win.add(warning);
      const form = new ankamon.ui.Form();
      const level = form.addField("level", "Kaynak kullanımı", this.levelBox(2));
      form.select("engine", "Tarama yeri", [
        { value: "auto", label: "Kendiliğinden (küçük dizin merkezde, tam tarama cihazda)" },
        { value: "central", label: "Merkezde — dosyalar Ankamon'a akar, cihaza kurulum yok" },
        { value: "local", label: "Cihazda — motor ve imzalar cihaza dağıtılır" }], "auto");
      const off = form.check("off_lesson", "Yalnız ders dışı saatlerde", false);
      win.add(form);
      win.add(new qx.ui.basic.Label("Ders saatinde ya da cihazda oturum açıkken kaynak kullanımı seçiminizden bağımsız olarak «Çok düşük»e " +
        "iner ve listede nedeni yazar. Windows cihazlarda Microsoft Defender kullanılır. Bulgular yalnız bildirilir, dosyaya dokunulmaz.")
        .set({ rich: true, wrap: true, textColor: "app-muted", font: "small" }));
      const sync = () => {
        paths.setVisibility(dir.getValue() ? "visible" : "excluded");
        warning.setVisibility(full.getValue() ? "visible" : "excluded");
      };
      dir.addListener("changeValue", sync);
      (opts.full ? full : dir).setValue(true);
      sync();
      const start = new qx.ui.form.Button("Taramayı başlat");
      start.addListener("execute", async () => {
        const v = form.values();
        const body = { device_ids: devices.map(d => d.id), kind: full.getValue() ? "full" : "dir", engine: v.engine,
          level: level.getSelection()[0].getModel(), off_lesson: !!off.getValue(),
          paths: (paths.getValue() || "").split("\n").map(p => p.trim()).filter(Boolean) };
        if (body.kind === "full" && !(await ankamon.ui.Dialog.confirm(
          `<b>${devices.length > 1 ? devices.length + " cihazın" : esc(name(devices[0])) + " cihazının"} tamamı</b> taranacak. ` +
          "Bu uzun sürebilir ve cihazın kaynaklarını kullanır. Başlatılsın mı?", "Başlat"))) {
          return;
        }
        start.setEnabled(false);
        try {
          const res = await ankamon.io.Api.post("/antivirus/scans", body);
          win.close();
          if (res.busy_devices && res.busy_devices.length) {
            ankamon.ui.Dialog.alert(`${res.ids.length} tarama sıraya alındı; ${res.busy_devices.length} cihazda bitmemiş tarama olduğundan atlandı.`);
          }
          if (opts.onStarted) {
            opts.onStarted(res);
          } else {
            qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, { page: "anomalies", tab: "antivirus" });
          }
        } catch (e) {
          start.setEnabled(true);
          ankamon.ui.Dialog.error(e);
        }
      });
      const cancel = new qx.ui.form.Button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [cancel, start]);
      win.open();
      return win;
    },

    /** Süren taramanın kaynak kademesi. */
    changeLevel(scans, onDone) {
      const win = ankamon.ui.Dialog.window("Kaynak kullanımı", 420);
      const box = this.levelBox(scans[0].level);
      win.add(box);
      win.add(new qx.ui.basic.Label("Hemen uygulanır. Ders saatinde ya da açık oturumda «Çok düşük» kalır.").set({ rich: true, wrap: true, textColor: "app-muted" }));
      const ok = new qx.ui.form.Button("Uygula");
      ok.addListener("execute", async () => {
        try {
          for (const s of scans) {
            await ankamon.io.Api.post(`/antivirus/scans/${s.id}/control`, { op: "level", level: box.getSelection()[0].getModel() });
          }
          win.close();
          onDone();
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        }
      });
      ankamon.ui.Dialog.buttons(win, [ok]);
      win.open();
    },

    /** Antivirüs ayarları (yalnız yönetici). */
    async settings(current, onDone) {
      let devices;
      try {
        devices = (await ankamon.io.Api.get("/devices")).devices;
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      const win = ankamon.ui.Dialog.window("Antivirüs ayarları", 560);
      const form = new ankamon.ui.Form();
      const num = (key, label, min, max, hint) => form.addField(key, label, new qx.ui.form.Spinner(min, current[key], max).set({ toolTipText: hint }));
      num("max_parallel", "Aynı anda taranan cihaz", 1, 20, "Sınırı aşan taramalar sırada bekler");
      num("central_max_mb", "Merkezde en çok (MB)", 10, 5000, "Dizin bundan büyükse tarama cihazda yapılır");
      num("central_max_files", "Merkezde en çok dosya", 100, 100000, "Dizinde bundan çok dosya varsa tarama cihazda yapılır");
      num("min_free_mb", "Yerel için boş bellek (MB)", 1300, 8000, "Cihazda bundan az boş bellek varsa yerel tarama başlamaz, merkezde yapılır");
      num("clean_days", "Kararın geçerliliği (gün)", 1, 60, "Eski imzayla «zararlı bulunmadı» denen sistem dosyası bu kadar gün «yeniden taranacak» olarak geçerli sayılır");
      num("sig_warn_days", "İmza uyarısı (gün)", 1, 30, "İmzalar bundan eskiyse uyarılır");
      num("retention_days", "Kayıt saklama (gün)", 7, 1825, "Tarama kayıtları ve dosya yolları bu süre sonunda silinir");
      form.check("scan_windows_parts", "Bağlı Windows bölümlerini tara", current.scan_windows_parts);
      form.select("reference_device_id", "Referans cihaz", [{ value: 0, label: "(yok)" }].concat(devices.map(d => ({ value: d.id, label: d.label || d.hostname || d.ip }))),
        current.reference_device_id || 0);
      num("reference_mb_per_day", "Referans günlük sınır (MB)", 100, 50000, "Referans taramasının bir seferde aktaracağı en çok veri");
      win.add(form);
      win.add(new qx.ui.basic.Label("Referans cihaz seçilirse Ankamon onun sistem dosyalarını günde bir kez (ders dışında) kendi motoruyla tarar; öteki " +
        "cihazların tam taraması aynı dosyaları yeniden taramaz. Yeni imza çıkınca yalnız referans cihazdaki kopya yeniden taranır.")
        .set({ rich: true, wrap: true, textColor: "app-muted", font: "small" }));
      const save = new qx.ui.form.Button("Kaydet");
      save.addListener("execute", async () => {
        try {
          await ankamon.io.Api.put("/antivirus/settings", form.values());
          win.close();
          onDone();
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        }
      });
      ankamon.ui.Dialog.buttons(win, [save]);
      win.open();
    }
  }
});
