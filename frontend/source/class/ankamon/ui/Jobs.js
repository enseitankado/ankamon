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
 * Canlı görev çıktısı penceresi (Komut çalıştır…; Kapat, Uyandır gibi penceresiz komutlarda bildirimdeki «Çıktı» açar —
 * bkz. DeviceOps.toastJob).
 *
 * Görev başlar başlamaz açılır ve /api/jobs/{id}/events'i kısa aralıkla artımlı okur: her cihaz için
 * "bağlanılıyor → bağlandı → çıktı satırları → çıkış kodu" akışı oluştukça görünür (bkz.
 * worker/ankamon/runner). Birden fazla cihaz varsa solda cihaz listesi (durum simgesiyle) + "Tümü"
 * vardır; seçilen cihazın ayrıntısı sağdadır. Tek cihazda liste gizlenir.
 *
 * Komut/hazır işlemde cihazlar PARALEL, kaynak yetmezse grup grup çalışır (bkz. runner/__main__.py):
 * liste duruma göre gruplanır ve renklenir — önce çalışanlar (mavi, dönen halka: ui.JobSpinner), sonra sırada bekleyenler
 * (gri ⏳), en sonda bitenler (yeşil ✓ / kırmızı ✕ / turuncu ⚠). Üst satırda durum sayıları, adların sağında
 * çıkış kodu yazmaz (kullanıcı isteği 2026-11-30). "Tümü"
 * görünümünde her satır [cihaz] önekli; bir cihaz bitmeden araya başkası girebildiğinden boş satırlı
 * ayraç yalnız önceki cihaz bitmişse konur (sıralı görevlerde eskisi gibi cihaz cihaz okunur).
 */
qx.Class.define("ankamon.ui.Jobs", {
  type: "static",

  statics: {
    POLL_MS: 700,

    // skipped: işlevin hedefin işletim sisteminde uygulaması yok (bkz. platforms/README.md) — hata değil, atlandı.
    STATUS_ICON: { queued: "⏳", running: "▶", ok: "✓", failed: "✕", unreachable: "⚠", skipped: "⤼" },
    // Listede durum rengi ve grup sırası (çalışan → sırada → biten).
    STATUS_COLOR: { queued: "#888", running: "#1a73e8", ok: "#2e7d32", failed: "#c5221f", unreachable: "#e37400", skipped: "#7a6f9b" },
    STATUS_RANK: { running: 0, queued: 1 },

    // İndirme kuyruğunda iki otomatik indirme arası en az bu kadar beklenir: tarayıcılar art arda hızlı
    // gelen indirmeleri "çoklu indirme" saldırısı sayıp engelleyebiliyor (kullanıcı bildirdi).
    DOWNLOAD_GAP_MS: 3000,

    /** Hesap yedeğinin dosyası (show'un opts.downloads'ı). */
    BACKUP_URL: (jobId, name) => `/api/home-backups/${jobId}?file=${encodeURIComponent(name)}`,

    /**
     * @param jobOrPromise {Integer|Promise<Integer>} görev kimliği ya da onu döndüren istek (pencere
     *   istek sürerken açılır — "kuyruğa alınıyor" görünür)
     * @param caption {String?} pencere başlığı
     * @param opts {Map?} {progress: true} — toplam ilerleme çubuğu (worker'ın "progress" olayları, bkz.
     *   onDone: Function(res) — görev bitince BİR KEZ çağrılır (res: /api/jobs/{id} yanıtı; ör. ardışık görev zinciri).
     *   worker/ankamon/executor/backup.py); {downloads: url(jobId, name)} — "file" olaylarındaki dosyalar
     *   indirme listesine eklenir ve DOWNLOAD_GAP_MS aralıklarla sırayla otomatik indirilir;
     *   {intro: "metin"} — çıktı kutusunun EN BAŞINDA (her görünümde, cihaz seçiminden bağımsız) duran
     *   sabit açıklama, ör. Uyandır'da "cihaz açılmazsa neden" bilgisi (bkz. DeviceOps.WOL_INTRO).
     */
    async show(jobOrPromise, caption, opts = {}) {
      const root = qx.core.Init.getApplication().getRoot();
      const bounds = root.getBounds() || { width: 1100, height: 700 };
      const win = new qx.ui.window.Window(caption || "Komut çıktısı").set({
        contentPadding: 10,
        layout: new qx.ui.layout.VBox(8),
        width: Math.min(1000, bounds.width - 40),
        height: Math.min(620, bounds.height - 40)
      });
      win.addListenerOnce("appear", () => opts.restored || win.center());
      ankamon.ui.desktop.Mode.isDesktop() && win.setUserData("ankamon.windowKind", "Komut çıktısı"); // görev çubuğunda tek düğmede toplanır

      const status = new qx.ui.basic.Label("Görev kuyruğa alınıyor…").set({ rich: true });
      win.add(status);
      let bar = null;
      let barLabel = null;
      if (opts.progress) {
        const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
        bar = new qx.ui.indicator.ProgressBar(0, 100).set({ height: 16 });
        barLabel = new qx.ui.basic.Label("Toplam: %0").set({ minWidth: 90 });
        row.add(bar, { flex: 1 });
        row.add(barLabel);
        win.add(row);
      }
      // Süren cihazın anlık adımı (worker job_targets.progress: adım sırası, yüzde, geçen süre): çıktı satırı üretmeyen uzun adımda
      // pencere donmuş görünmesin (kullanıcı isteği 2026-12-27). Adım bildirmeyen görevlerde satır hiç görünmez.
      const stepRow = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" })).set({ visibility: "excluded" });
      const stepBar = new ankamon.ui.StepProgressBar().set({ height: 14, width: 180, allowGrowX: false });
      const stepLabel = new qx.ui.basic.Label("");
      stepRow.add(stepBar);
      stepRow.add(stepLabel, { flex: 1 });
      win.add(stepRow);
      let downloads = null;
      if (opts.downloads) {
        downloads = new qx.ui.basic.Label("").set({ rich: true, selectable: true, visibility: "excluded" });
        win.add(downloads);
      }

      const split = new qx.ui.splitpane.Pane("horizontal");
      const list = new qx.ui.form.List().set({ width: 240 });
      // opts.intro görev kuyruğa alınırken de (çıktı gelmeden) görünsün.
      // Satırlar sarılmaz (kullanıcı isteği 2026-11-30): uzun komut çıktıları/tablolar bozulmasın diye yatay kaydırma
      // çubuğuyla kayar (wrap:false → native textarea'da yatay scrollbar).
      const log = new qx.ui.form.TextArea(opts.intro || "").set({ readOnly: true, font: "app-mono", wrap: false });
      split.add(list, 0);
      split.add(log, 1);
      win.add(split, { flex: 1 });
      root.add(win);
      win.open();

      let stop = false;
      win.addListener("close", () => {
        stop = true;
        win.destroy();
      });

      let jobId;
      try {
        jobId = await jobOrPromise;
      } catch (e) {
        status.setValue("Görev başlatılamadı: " + qx.bom.String.escape(e.message || String(e)));
        return win;
      }
      if (!win.isDisposed()) {
        win.setUserData("ankamon.restore", Object.assign({ t: "job", id: jobId, caption: win.getCaption(), at: Date.now() },
          opts.downloads ? { files: 1 } : {})); // bkz. ui.desktop.Session
      }

      const icon = ankamon.ui.Jobs.STATUS_ICON;
      const F = ankamon.util.Format;
      const lines = new Map();   // device_id (null = genel) → [satır]
      const items = new Map();   // device_id → ListItem
      const all = new qx.ui.form.ListItem("Tümü");
      all.setUserData("device", "all");
      list.add(all);
      let selected = "all";
      let after = 0;
      let names = new Map();
      let lastAllDevice; // "Tümü" görünümünde en son eklenen cihaz — aralara boş satır koymak için
      let doneNotified = false; // opts.onDone yalnız bir kez
      const finished = new Set();  // bitiş satırı ("ok"/"fail" olayı) gelmiş cihazlar — ayraç kararı için
      const percent = new Map();   // device_id → son "progress" yüzdesi
      const files = [];            // [{device, name, size, note, url, auto, started}]
      const queue = [];            // otomatik indirilecekler (sırayla, aralıklı)
      let pumping = false;
      const renderDownloads = () => {
        const esc = qx.bom.String.escape;
        downloads.setVisibility(files.length ? "visible" : "excluded");
        downloads.setValue(`<b>İndirilecek yedekler</b> (${opts.restored ? "indirmek için" : "otomatik başlamazsa"} adına tıklayın):<br>` + files.map(f =>
          `${f.started ? "⬇" : f.auto && !opts.restored ? "⏳" : "▫"} <a href="${esc(f.url)}" download="${esc(f.name)}">${esc(f.name)}</a> ` +
          `(${F.bytes(f.size)}) — ${esc(f.device)}` + (f.note ? ` <i>· ${esc(f.note)}</i>` : "")).join("<br>"));
      };
      const pump = () => {
        if (pumping || stop) {
          return;
        }
        const f = queue.shift();
        if (!f) {
          return;
        }
        pumping = true;
        const a = document.createElement("a");
        a.href = f.url;
        a.download = f.name;
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        a.remove();
        f.started = true;
        renderDownloads();
        qx.event.Timer.once(() => {
          pumping = false;
          pump();
        }, this, ankamon.ui.Jobs.DOWNLOAD_GAP_MS);
      };

      const time = t => {
        const d = new Date(t);
        return d.toLocaleTimeString("tr-TR", { hour12: false });
      };
      const fmt = (ev, prefix) => {
        const mark = ev.kind === "err" ? "! " : ev.kind === "info" ? "» " : ev.kind === "ok" ? "✓ " : ev.kind === "fail" ? "✕ " : "  ";
        return `${time(ev.t)} ${prefix}${mark}${ev.text}`;
      };
      const render = () => {
        let text;
        if (selected === "all") {
          text = (lines.get("all") || []).join("\n");
        } else {
          text = (lines.get(selected) || []).join("\n");
        }
        if (opts.intro) {
          text = opts.intro + "\n" + "─".repeat(60) + "\n" + text;
        }
        log.setValue(text);
        if (opts.intro) {
          return; // açıklama en üstte okunabilsin: sona kaydırılmaz (bu görevlerin çıktısı zaten kısa)
        }
        // Sona kaydır (yeni satırlar görünsün).
        const el = log.getContentElement().getDomElement();
        if (el) {
          el.scrollTop = el.scrollHeight;
        } else {
          qx.event.Timer.once(() => {
            const e2 = log.getContentElement().getDomElement();
            if (e2) {
              e2.scrollTop = e2.scrollHeight;
            }
          }, this, 50);
        }
      };
      list.addListener("changeSelection", e => {
        const item = e.getData()[0];
        selected = item ? item.getUserData("device") : "all";
        render();
      });

      const renderStep = targets => {
        const withStep = targets.filter(t => t.status === "running" && t.progress && t.progress.text);
        const t = withStep.find(x => x.device_id === selected) || withStep[0];
        stepRow.setVisibility(t ? "visible" : "excluded");
        if (!t) {
          return;
        }
        // Çubuk yalnız adım sayısı biliniyorsa; seçilen cihaz değişince baştan başlar.
        const p = t.progress;
        const counted = p.n > 1;
        stepBar.setVisibility(counted ? "visible" : "excluded");
        if (counted) {
          const m = ankamon.ui.StepProgressBar.measure([t]);
          stepBar.track(m.base, m.ceil, t.device_id);
        }
        const others = withStep.length > 1 && selected === "all" ? ` · +${withStep.length - 1} cihaz` : "";
        stepLabel.setValue((targets.length > 1 ? t.device + " — " : "") + (counted ? `Adım ${Math.min(p.i + 1, p.n)}/${p.n}: ` : "") + p.text + others);
      };

      const tick = async () => {
        if (stop) {
          return;
        }
        let res;
        try {
          res = await ankamon.io.Api.get(`/jobs/${jobId}/events`, { after });
        } catch (e) {
          status.setValue("Çıktı alınamadı: " + qx.bom.String.escape(e.message || String(e)));
          qx.event.Timer.once(tick, this, 3000);
          return;
        }
        if (stop) {
          return;
        }
        names = new Map(res.targets.map(t => [t.device_id, t.device]));
        // Cihaz listesi + durum simgeleri.
        res.targets.forEach(t => {
          let item = items.get(t.device_id);
          if (!item) {
            item = new qx.ui.form.ListItem("");
            item.setUserData("device", t.device_id);
            items.set(t.device_id, item);
            list.add(item);
          }
          const pct = t.status === "running" && percent.has(t.device_id) ? ` — %${percent.get(t.device_id)}` : "";
          const color = ankamon.ui.Jobs.STATUS_COLOR[t.status] || "inherit";
          item.setRich(true);
          const mark = t.status === "running" ? ankamon.ui.JobSpinner.html() : (icon[t.status] || "•");
          item.setLabel(`<span style="color:${color}${t.status === "running" ? ";font-weight:600" : ""}">` +
            `${mark} ${qx.bom.String.escape(t.device)}${pct}</span>`);
        });
        // Grup sırası: çalışanlar üstte, sonra sıradakiler, en altta bitenler (her grupta ad sırası).
        const rank = st => ankamon.ui.Jobs.STATUS_RANK[st] ?? 2;
        const order = res.targets.slice().sort((a, b) => rank(a.status) - rank(b.status) || a.device.localeCompare(b.device, "tr"));
        order.forEach((t, i) => {
          const item = items.get(t.device_id);
          if (list.indexOf(item) !== i + 1) {
            list.addAt(item, i + 1); // 0: "Tümü"
          }
        });
        // Tek cihazda liste gereksiz: doğrudan o cihazın ayrıntısı gösterilir.
        const single = res.targets.length <= 1;
        list.setVisibility(single ? "excluded" : "visible");
        if (single && res.targets.length === 1 && selected === "all") {
          selected = res.targets[0].device_id;
        }

        let changed = false;
        res.events.forEach(ev => {
          after = Math.max(after, ev.id);
          const key = ev.device_id === null ? null : ev.device_id;
          const name = key === null ? "Görev" : (names.get(key) || "#" + key);
          // Makine satırı ("##ETİKET {json}", runner "data" türü — ör. Windows eklentisinin adım bildirimleri): eklentinin
          // kendi izleme penceresi okur, ham çıktıda gösterilmez.
          if (ev.kind === "data") {
            return;
          }
          // Makine olayları (yedekleme): metin olarak gösterilmez, çubuğu/indirme listesini besler.
          if (ev.kind === "progress" || ev.kind === "file") {
            let data = null;
            try {
              data = JSON.parse(ev.text);
            } catch (e) {
              return;
            }
            if (ev.kind === "progress") {
              percent.set(key, data.pct || 0);
            } else if (downloads) {
              // auto:false (ör. ev yedeğinin .tar.gz'si — Windows kopyası .zip otomatik iner) yalnız listelenir.
              const f = {
                device: name, name: data.name, size: data.size, note: data.note || "",
                url: opts.downloads(jobId, data.name), auto: data.auto !== false, started: false
              };
              files.push(f);
              if (f.auto && !opts.restored) { // yeniden açılan pencere dosyaları ikinci kez indirmez
                queue.push(f);
              }
              renderDownloads();
              pump();
            }
            return;
          }
          if (!lines.has("all")) {
            lines.set("all", []);
          }
          if (key !== null && lastAllDevice !== undefined && key !== lastAllDevice && finished.has(lastAllDevice)) {
            lines.get("all").push(""); // önceki cihaz bitti, sıradakine geçildi: ayraç boş satır
          }
          if (key !== null && (ev.kind === "ok" || ev.kind === "fail")) {
            finished.add(key); // cihazın son satırı (bkz. runner stream.run: "Bitti"/"Bağlanılamadı")
          }
          if (key !== null) {
            lastAllDevice = key;
          }
          lines.get("all").push(fmt(ev, `[${name}] `));
          if (key !== null) {
            if (!lines.has(key)) {
              lines.set(key, []);
            }
            lines.get(key).push(fmt(ev, ""));
          }
          changed = true;
        });
        if (changed) {
          render();
        }

        renderStep(res.targets);
        const done = res.targets.filter(t => !["queued", "running"].includes(t.status)).length;
        const running = res.job.status === "queued" || res.job.status === "running";
        ankamon.ui.desktop.TaskBar.progress(win, {
          done, total: res.targets.length, over: !running, seen: (win.getUserData("ankamon.progress") || {}).seen || (opts.restored && !running),
          failed: res.targets.filter(t => ["failed", "unreachable", "skipped"].includes(t.status)).length
        });
        if (bar && res.targets.length) {
          // Toplam: biten cihaz %100, çalışan cihaz kendi yüzdesiyle, bekleyen %0 — eşit ağırlıklı.
          const sum = res.targets.reduce((acc, t) =>
            acc + (["queued", "running"].includes(t.status) ? (percent.get(t.device_id) || 0) : 100), 0);
          const total = running ? Math.floor(sum / res.targets.length) : 100;
          bar.setValue(total);
          barLabel.setValue(`Toplam: %${total}`);
        }
        const title = qx.bom.String.escape(res.job.title || "");
        status.setValue(running
          ? `<b>${title}</b> — ${F.jobStatus(res.job.status)}: ${done}/${res.targets.length} cihaz bitti`
          : `<b>${title}</b> — ${F.jobStatus(res.job.status)}. ${qx.bom.String.escape(res.job.summary || "")}`);
        if (!running && opts.onDone && !doneNotified) {
          doneNotified = true;
          opts.onDone(res);
        }
        // Görev bittikten sonra da son olaylar gelsin diye bir tur daha okunur.
        if (running || res.events.length) {
          qx.event.Timer.once(tick, this, ankamon.ui.Jobs.POLL_MS);
        }
      };
      tick();
      return win;
    }
  }
});
