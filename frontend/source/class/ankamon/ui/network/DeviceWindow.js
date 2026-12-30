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
 * Cihaz ayrıntıları penceresi (kullanıcı isteği 2026-11-09): Ağ ▸ Varlıklar'da satıra çift tıklama / sağ menü
 * "Cihaz ayrıntıları" / "Düzenle" ve Ağ ▸ Akıllı Tahtalar'daki "Düzenle" (eski "Cihazı düzenle" penceresinin
 * yerini aldı — bkz. ui.DeviceOps.editDevice). Düzenle kipinde açılır, alttaki düğme "Kaydet".
 *
 * Sekmeler:
 *  - Genel: ağ envanteri ve cihaz kaydının düzenlenebilir alanları (takma ad, konum, bilgisayar adı, tür, marka/model, sensör verisi
 *    toplansın, sensör portu, işletim sistemi, not — tek hizalı liste; network.manage / devices.manage) + donanım dışındaki bilgiler
 *    (salt okunur, seçilip kopyalanabilir)
 *  - Donanım: donanımla ilgili bilgiler (marka, model, işlemci, çekirdek, RAM, disk, BIOS, seri no, ağ kartları, başarım skoru);
 *    «Güncelle» çevrim içi cihazdan canlı okur (hazır işlem hardware-scan), değişen satırlar pencere kapanana dek renklidir
 *  - Eklentilerin cihaz bölümleri (ankamon.ext.Extensions.addDeviceDetailsSection — ör. ETAP hesapları) Genel'in altındadır
 *  - Portlar: açık portlar/servisler ve ağ paylaşımları (varsa; sekmenin eski adı «Portlar ve paylaşımlar»)
 *  - Eklenti sekmeleri (ankamon.ext.Extensions.addAssetDetailsTab — ör. Demirbaş eklentisinin "Demirbaş" sekmesi)
 * Kaydet yalnız değişen kaydı (cihaz ve/veya cihaz) yazar.
 */
qx.Class.define("ankamon.ui.network.DeviceWindow", {
  type: "static",

  statics: {
    /** facts.wifi_bands ("2.4,5") → "2,4 GHz ve 5 GHz". */
    bands(facts) {
      const list = String((facts && facts.wifi_bands) || "").split(",").filter(Boolean).map(b => b.replace(".", ",") + " GHz");
      if (list.length) {
        return list.length > 1 ? list.slice(0, -1).join(", ") + " ve " + list[list.length - 1] : list[0];
      }
      return facts && facts.wifi_chip ? "bilinmiyor (bir sonraki donanım bilgisi toplamasında dolar)" : "—";
    },

    /**
     * Cihaz başına bir pencere (ui.SingleWindow): açıksa öne gelir, küçültülmüşse geri açılır.
     * @param opts {Map} {asset?: ağ envanteri satırı (NetworkApi devices), assetId?: satırı elde olmayan varlığın kimliği (grup
     *   sayfasının pasif satırı), device?: cihaz ({id} yeter),
     *   user?: oturum sahibi (yoksa /auth/me), onSaved?: Function}
     */
    open(opts) {
      const deviceId = (opts.device && opts.device.id) || (opts.asset && opts.asset.device_id);
      const assetId = opts.asset ? opts.asset.id : opts.assetId;
      return ankamon.ui.SingleWindow.open(deviceId ? "device:" + deviceId : assetId ? "asset:" + assetId : null,
        () => this.__open(opts));
    },

    async __open(opts) {
      let { asset = null, device = null, user = null } = opts;
      try {
        if (!user) {
          user = await ankamon.io.Api.get("/auth/me");
        }
        const can = f => user.is_admin || (user.features || []).includes(f);
        if (!asset && device && device.id && can("network")) {
          asset = (await ankamon.io.Api.get("/network/devices", { device: device.id })).devices[0] || null;
        }
        if (!asset && opts.assetId) {
          asset = can("network")
            ? (await ankamon.io.Api.get("/network/devices", { network: 0 })).devices.find(d => d.id === opts.assetId) || null : null;
          if (!asset) {
            ankamon.ui.Dialog.alert(can("network") ? "Bu varlık artık listede yok (silinmiş olabilir)."
              : "Bu varlık Ankamon istemcisi değil; ayrıntılarını görmek için «Varlıklar» yetkisi gerekir.", "Cihaz ayrıntıları");
            return null;
          }
        }
        const deviceId = (device && device.id) || (asset && asset.device_id);
        if (deviceId && can("devices")) {   // yalnız «Ağ» yetkisi olan, varlığın envanter bilgisini görür
          // feeds: log ve sensör verisi alınıyor mu (pencerenin üstündeki durum satırları — ui.network.LogSensorStatus).
          device = (await ankamon.io.Api.get("/devices/" + deviceId, { feeds: 1 })).device;
        }
      } catch (e) {
        if (!opts.quiet) { // saklanan düzen açılırken (ui.desktop.Session) silinmiş cihaz sessizce atlanır
          ankamon.ui.Dialog.error(e);
        }
        return null;
      }
      const win = this.__show(asset, device, user, opts.onSaved);
      if (device && device.id) {
        win.setUserData("ankamon.restore", { t: "device", id: device.id });
      }
      return win;
    },

    /** Genel ▸ Bilgiler satırlarından Donanım sekmesine giden (donanımla ilgili) olanların adları (kullanıcı isteği 2026-12-15). */
    HARDWARE_ROWS: ["Marka (MAC)", "Model", "Başarım skoru"],

    /**
     * Cihaz kaydının bilgi satırları, iki gruba ayrılmış: {general, hardware} (eski Cihaz ▸ Cihaz bilgileri). Ağ envanteri kaydı
     * (asset) da varsa onda zaten olan satırlar (bilgisayar adı, durum, son log) yinelenmez.
     */
    deviceInfoRows(device, asset, lastLog) {
      const F = ankamon.util.Format;
      const HW = ankamon.ui.network.HardwareColumns;
      const facts = device.facts || {};
      const general = [];
      if (!asset) {
        general.push(["IP adresi", device.ip || "—"], ["Kablolu MAC", device.mac || "—"], ["Bilgisayar adı", device.hostname || "—"],
          ["Durum", ankamon.ui.network.OnlineEvidence.text(null, device, lastLog)]);
      }
      // Kararlı ölçü + anlık not (tek kaynak page.Devices.manageableText/manageableNote — kullanıcı isteği 2026-11-24).
      general.push(["Yönetilebilir", ankamon.page.Devices.manageableText(device) + (ankamon.page.Devices.manageableNote(device)
        ? " — " + ankamon.page.Devices.manageableNote(device)
        : device.ssh_slow ? " — cihaz açık ama oturum bilgisini süresinde veremiyor (çok yavaş ya da çok meşgul)"
        : device.ssh_login_failing && device.ssh_auth === "password"
          ? (device.admin_password_missing
            ? " — cihaz yönetici parolası tanımlı değil (Sistem ▸ Ayarlar ▸ Cihaz erişimi)"
            : " — yönetim servisi açık ama cihaz yönetici hesabıyla giriş reddediliyor (cihazın parolası farklı; Uzak bağlantı " +
              "sekmesinden bu cihaza özel bilgi girilebilir)") : "")]);
      // Cihazı Ankamon istemcisi yapan kurulum betiğinin sürümü (kullanıcı isteği 2026-12-27; gridlerdeki sütunla tek kaynak).
      general.push(["İstemci sürümü", ankamon.page.Devices.enrollVersionInfo(device)]);
      if (!asset) {
        general.push(["Son log", (lastLog ?? device.last_log_at) ? F.dateTime((lastLog ?? device.last_log_at) * 1000) : "—"]);
      }
      general.push([asset ? "İşletim sistemi (cihazdan)" : "İşletim sistemi", facts.os_name || "—"]);
      // Fiziksel disk ve RAM (worker executor/hwphys; cihaz ilk yönetilebilir olduğunda okunur — kullanıcı isteği 2026-12-15).
      const disk = HW.bytes(facts.phys_disk_bytes);
      const ramTech = [facts.phys_ram_type, facts.phys_ram_speed ? `${facts.phys_ram_speed} MHz` : ""].filter(Boolean).join(" ");
      const hardware = [
        ["Donanım modeli", facts.product || "—"],
        ["İşlemci", facts.cpu_model || "—"],
        ["Fiziksel çekirdek", facts.cpu_phys_cores
          ? `${facts.cpu_phys_cores}` + (facts.cpu_cores ? ` (${facts.cpu_cores} iş parçacığı)` : "") : "—"],
        ["RAM", facts.phys_ram_bytes ? HW.memory(facts.phys_ram_bytes) + (ramTech ? ` ${ramTech}` : "") +
          (facts.phys_ram_modules ? ` (${facts.phys_ram_modules} modül)` : "") + (facts.phys_ram_estimated ? " — tahmini" : "") : "—"],
        ["Disk", disk ? [disk, facts.phys_disk_kind, facts.phys_disk_model].filter(Boolean).join(" ") : "—"],
        ["BIOS", [facts.bios_vendor, facts.bios_version, facts.bios_date].filter(Boolean).join(" ") || "—"],
        ["Seri no", facts.serial || facts.board_serial || "—"],
        ["Kablolu ağ kartı", facts.eth_chip || "—"],
        ["Kablolu ağ hızı", [facts.eth_max_mbps ? `en yüksek ${HW.value(facts, "eth_max_mbps", "mbps")}` : "",
          facts.eth_speed_mbps ? `bağlantı ${HW.value(facts, "eth_speed_mbps", "mbps")}` : ""].filter(Boolean).join(", ") || "—"],
        // Wi-Fi kartı (kullanıcı isteği 2026-11-11): fabrika MAC'i, modeli, sürücüsü ve desteklediği bantlar
        // (worker executor/hwfacts — WIFI_CHIP/WIFI_BANDS; bantlar bir sonraki donanım toplamasında dolar).
        ["Wi-Fi MAC", device.wifi_mac || facts.wifi_mac || "—"],
        ["Wi-Fi kartı", [facts.wifi_chip, facts.wifi_driver ? `(${facts.wifi_driver} sürücüsü)` : ""].filter(Boolean).join(" ") || "—"],
        ["Wi-Fi bantları", this.bands(facts)]
      ];
      return { general, hardware };
    },

    /** Genel ▸ Bilgiler satırlarının ipuçları: { "satır adı": metin } (şimdilik Başarım skoru — kullanıcı isteği 2026-12-13). */
    infoHints(d, device = null) {
      const PerfScore = ankamon.ui.network.PerfScore;
      const hint = PerfScore.infoHint(device ? Object.assign({}, d, {
        perf_score: device.perf_score, perf_at: device.perf_at, perf_detail: device.perf_detail }) : d);
      const boot = ankamon.ui.network.BootSettings.cellHint(d);
      return Object.assign(hint ? { "Başarım skoru": hint } : {}, boot ? { "Başlatma": boot } : {},
        ankamon.ui.network.Ops.visibleOnly(d) ? { "Erişim": ankamon.ui.network.Ops.VISIBLE_ONLY_TIP } : {});
    },

    /** Genel sekmesindeki salt okunur bilgiler: [etiket, değer] (Ağ ▸ Varlıklar sütunlarıyla aynı içerik, tam tarihlerle). */
    infoRows(d, device = null, lastLog = null) {
      const F = ankamon.util.Format;
      const Ops = ankamon.ui.network.Ops;
      const when = secs => (secs ? `${F.ago(secs)} (${F.dateTime(secs * 1000)})` : "—");
      const discovery = (d.discoveries && d.discoveries.length ? d.discoveries : [d.discovery])
        .map(k => ankamon.page.Network.DISCOVERY[k] || k).filter(Boolean).join(", ");
      return [
        ["Durum", ankamon.ui.network.OnlineEvidence.text(d, device, lastLog)],
        // Erişim (kullanıcı isteği 2026-12-25): kendiliğinden belirlenir, Durum ve Yönetilebilir'den ayrı.
        ["Erişim", (Ops.accessText(d) || "—") + (d.ip_reach_at ? ` (son yoklama: ${F.ago(d.ip_reach_at)})` : "")],
        // Cihaz kaydı okunamadıysa (yalnız «Ağ» yetkisi) istemci sürümü varlık satırından; okunduysa deviceInfoRows yazar.
        ...(!device && d.device_id ? [["İstemci sürümü", ankamon.page.Devices.enrollVersionInfo(d, true)]] : []),
        ["Takma ad / Ad", Ops.deviceName(d)],
        ["IP/Maske", d.ip_mask || d.ip || "—"],
        ["MAC", Ops.macText(d.mac, d.host_iface) || "—"],
        ["Marka (MAC)", d.vendor || "—"],
        ["Varlık türü", d.device_type || "—"],
        ["Model", d.model || "—"],
        ["Bilgisayar adı", d.hostname || "—"],
        [ankamon.ui.network.PhysicalLocation.LABEL, d.location || "—"],
        ["İşletim sistemi", d.os_guess ? d.os_guess + (d.os_guess_at ? ` (tespit: ${F.dateTime(d.os_guess_at * 1000)})` : "") : "—"],
        // Başarım skoru (kullanıcı isteği 2026-12-13): 7-Zip benchmark, MIPS; ayrıntı cihaz kaydındadır (device.perf_detail).
        ["Başarım skoru", ankamon.ui.network.PerfScore.infoText(device ? Object.assign({}, d, {
          perf_score: device.perf_score, perf_at: device.perf_at, perf_detail: device.perf_detail }) : d)],
        // Başlatma (kullanıcı isteği 2026-12-30): grid'deki sütunla aynı değer; BIOS ayarları hiç okunmadıysa satır yok.
        ...(ankamon.ui.network.BootSettings.infoText(d) ? [["Başlatma", ankamon.ui.network.BootSettings.infoText(d)]] : []),
        ["Açık port", d.services_scanned_at ? String(d.services.length) : "taranmadı"],
        ["Ağ", d.network || "—"],
        ["Ağ arabirimi", d.iface || "—"],
        ["İlk görülme", when(d.first_seen_at)],
        ["Son görülme", d.online ? "şimdi (çevrim içi)" : when(d.last_seen_at)],
        ["Son log", d.last_log_at ? F.dateTime(d.last_log_at * 1000) : "log gelmedi"],
        ["Keşif", discovery || "—"],
        // Eklentilerin satırları (ankamon.ext.Extensions.addAssetInfoRows — ör. ETAP eklentisinin Tahta sınıfı).
        ...ankamon.ext.Extensions.assetInfoRows(d),
        ["Cihaz kaydı", d.device_name ? `${d.device_name} (cihaz olarak kayıtlı)` : "yok"],
        ["Not", d.notes || "—"]
      ].map(([k, v]) => [k, String(v ?? "").replace(/<[^>]+>/g, "").trim() || "—"]);
    },

    /**
     * Seçilebilir HTML tablo (qx tablo hücreleri fareyle seçilemiyordu); plain'e düz metin karşılığı eklenir. copy: { "satır
     * adı": değer } — o satırın değer hücresine simgeli "panoya kopyala" düğmesi (kullanıcı isteği 2026-12-03: IP ve MAC
     * kutuları formdan kalktı, kopyala düğmeleri buraya indi). Değer boşsa düğme konmaz. actions: { "satır adı": { icon,
     * title, run } } — o satırın değer hücresine özel bir eylem düğmesi (kullanıcı isteği 2026-12-17: «Başarım skoru» boşken
     * ölçmeyi buradan tetikler, pencerenin altındaki ayrı «Başarım ölç» düğmesi kalktı).
     */
    __htmlTable(title, columns, rows, widths, plain, copy = null, hints = null, changed = null, actions = null) {
      const esc = qx.bom.String.escape;
      const icon = ankamon.ui.Shell.ICON.copy;
      const cell = "padding:4px 8px;border-bottom:1px solid rgba(128,128,128,.25);vertical-align:top;overflow-wrap:anywhere;text-align:left";
      const copyButton = value => ` <span data-ankamon-copy="${esc(String(value))}" title="Panoya kopyala" ` +
        'style="cursor:pointer;padding:0 5px;margin-left:4px;border:1px solid rgba(128,128,128,.45);border-radius:3px;' +
        `user-select:none;white-space:nowrap">${icon}</span>`;
      const actionButton = (key, a) => ` <span data-ankamon-run="${esc(key)}" title="${esc(a.title)}" ` +
        'style="cursor:pointer;padding:0 5px;margin-left:4px;border:1px solid rgba(128,128,128,.45);border-radius:3px;' +
        `user-select:none;white-space:nowrap">${a.icon}</span>`;
      const html = '<table style="border-collapse:collapse;width:100%;font:inherit;table-layout:fixed">' +
        "<colgroup>" + widths.map(w => (typeof w === "number" ? `<col style="width:${w}px">` : "<col>")).join("") + "</colgroup>" +
        (title ? "<tr>" + columns.map(c => `<th style="${cell};font-weight:bold">${esc(c)}</th>`).join("") + "</tr>" : "") +
        rows.map(r => "<tr>" + r.map((v, i) =>
          `<td style="${cell}${!title && i === 0 ? ";opacity:.75" : ""}${changed && changed.has(r[0]) ? ";background:rgba(255,170,0,.3)" : ""}"${hints && hints[r[0]] ? ` title="${esc(hints[r[0]])}"` : ""}>` +
          `${esc(String(v ?? ""))}` +
          (copy && i === 1 && copy[r[0]] ? copyButton(copy[r[0]]) : "") +
          (actions && i === 1 && actions[r[0]] ? actionButton(r[0], actions[r[0]]) : "") + "</td>").join("") + "</tr>").join("") +
        "</table>";
      if (title) {
        plain.push("", title, columns.join("\t"));
      }
      rows.forEach(r => plain.push(title ? r.join("\t") : `${r[0]}: ${r[1]}`));
      const label = new qx.ui.basic.Label(html).set({ rich: true, wrap: true, selectable: true, allowGrowX: true });
      if (copy || actions) {
        // Başarıda simge 1,5 sn ✓ olur (ui.Form.addCopyButton ile aynı davranış).
        label.addListener("click", async e => {
          const target = e.getOriginalTarget();
          const copySpan = target && target.closest ? target.closest("[data-ankamon-copy]") : null;
          if (copySpan) {
            const value = copySpan.getAttribute("data-ankamon-copy");
            const ok = await ankamon.util.Clipboard.copy(value);
            copySpan.textContent = ok ? "✓" : "✗";
            copySpan.title = ok ? `Kopyalandı: ${value}` : "Kopyalanamadı (tarayıcı izin vermedi)";
            qx.event.Timer.once(() => {
              copySpan.textContent = icon;
              copySpan.title = "Panoya kopyala";
            }, null, 1500);
            return;
          }
          const runSpan = actions && target && target.closest ? target.closest("[data-ankamon-run]") : null;
          if (runSpan) {
            const key = runSpan.getAttribute("data-ankamon-run");
            if (actions[key]) {
              actions[key].run();
            }
          }
        });
      }
      return label;
    },

    __page(label) {
      const page = new qx.ui.tabview.Page(label).set({ layout: new qx.ui.layout.VBox(6), padding: 8 });
      return page;
    },

    /**
     * Donanım sekmesinin tablosu ve «Güncelle» düğmesi (kullanıcı isteği 2026-12-16): çevrim içi cihazdan «Donanım
     * değişikliklerini tara» hazır işlemiyle canlı okur; tablo ve (onSaved ile) Varlıklar grid'i tazelenir. Değeri değişen
     * satırlar pencere kapatılana dek renkli kalır.
     */
    __hardwarePanel({ win, asset, device, rows, plain, copy, hints, onSaved }) {
      const panel = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
      const online = !!(device.alive ?? device.online);
      const button = new qx.ui.form.Button("Güncelle").set({ enabled: online,
        toolTipText: online ? "Donanım bilgisini cihazdan şimdi okur" : null });
      // Devre dışı düğme ipucu göstermez; çevrim dışı nedeni yanında yazar.
      const note = new qx.ui.basic.Label(online ? "" : "Cihaz çevrim dışı").set({ textColor: "app-muted", alignY: "middle" });
      const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8));
      bar.add(button);
      bar.add(note);
      panel.add(bar);
      const changed = new Set();
      let current = rows;
      let lines = [];
      let table = null;
      const start = plain.length;
      const draw = () => {
        const fresh = [];
        const next = this.__htmlTable(null, ["Alan", "Değer"], current, [170, "1*"], fresh, copy, hints, changed);
        plain.splice(start, lines.length, ...fresh); // «Tümünü kopyala» metni güncel kalsın
        lines = fresh;
        if (table) {
          panel.remove(table);
          table.dispose();
        }
        table = next;
        panel.add(table);
      };
      draw();
      button.addListener("execute", async () => {
        button.set({ label: "Güncelleniyor…", enabled: false });
        note.setValue("");
        try {
          const { id } = await ankamon.io.Api.post("/jobs", { type: "action", action: "hardware-scan", device_ids: [device.id], values: {} });
          let job = null;
          do {
            await new Promise(resolve => setTimeout(resolve, 1500));
            job = (await ankamon.io.Api.get("/jobs/" + id)).job;
          } while (["queued", "running"].includes(job.status) && !win.isDisposed() && win.isVisible());
          const target = job.targets[0] || {};
          const fresh = (await ankamon.io.Api.get("/devices/" + device.id, { feeds: 1 })).device;
          if (onSaved) {
            onSaved();
          }
          if (win.isDisposed()) {
            return;
          }
          const before = new Map(current);
          const values = new Map(this.deviceInfoRows(fresh, asset, null).hardware);
          // Ağ envanterinden gelen satırlar (Marka (MAC), Model, Başarım skoru) cihaz okumasıyla değişmez.
          current = current.map(([key, value]) => [key, values.has(key) ? values.get(key) : value]);
          current.forEach(([key, value]) => {
            if (before.get(key) !== value) {
              changed.add(key);
            }
          });
          copy["Wi-Fi MAC"] = fresh.wifi_mac || (fresh.facts || {}).wifi_mac;
          draw();
          note.setValue(target.status === "ok" ? "Güncellendi" : "Okunamadı: " + String(target.output || job.summary || "").slice(-160));
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        }
        if (!button.isDisposed()) {
          button.set({ label: "Güncelle", enabled: true });
        }
      });
      // Düğme kendi genişliğinde kalsın.
      button.setAllowGrowX(false);
      return panel;
    },

    __show(asset, device, user, onSaved) {
      const can = f => user.is_admin || (user.features || []).includes(f);
      const Ops = ankamon.ui.network.Ops;
      // Cihaza bağlı cihazda başlık da grid'deki cihaz adı (tek takma ad — Genel ▸ Takma ad ile aynı).
      const name = (device && device.label) || (asset ? (Ops.deviceName(asset) || asset.ip || asset.mac) : (device.hostname || device.ip || device.mac));
      const root = qx.core.Init.getApplication().getRoot().getBounds() || { width: 1280, height: 800 };
      const win = ankamon.ui.Dialog.window("Cihaz ayrıntıları — " + name, Math.min(760, root.width - 40), { maximizable: true });
      win.set({ height: Math.min(760, root.height - 40) });
      const tabs = new qx.ui.tabview.TabView().set({ contentPadding: 0 });
      const plain = [];
      // Log ve sensör verisi alınıyor mu — cihaz bu işlevler için yapılandırılmış mı (kullanıcı isteği 2026-12-09): sekmelerin
      // üstünde, her sekmede görünür (yalnız verisi ALINMAYAN satırlar — 2026-12-15); ipucu kurulum için hazır komutları söyler. «Son log» satırları da aynı ölçütten (eski
      // alan, ağdaki tarama araçlarının 514. porta yolladığı bozuk satırları da sayabiliyordu).
      const LogSensorStatus = ankamon.ui.network.LogSensorStatus;
      const feedStatus = LogSensorStatus.widget(asset, device, plain, user);
      const lastLog = LogSensorStatus.lastLog(device);
      const F = ankamon.util.Format;

      // Bilgi satırları iki gruba ayrılır (kullanıcı isteği 2026-12-15): donanımla ilgili olanlar «Donanım» sekmesinde, diğerleri
      // Genel ▸ Bilgiler'de. Cihaz kaydındaki bilgiler (eski Cihaz ▸ Cihaz bilgileri) de aynı iki gruba dağılır.
      const rows = asset ? this.infoRows(asset, device, lastLog) : [];
      if (lastLog !== null) {
        rows.forEach(r => {
          if (r[0] === "Son log") {
            r[1] = lastLog ? F.dateTime(lastLog * 1000) : "log gelmedi";
          }
        });
      }
      const deviceRows = device ? this.deviceInfoRows(device, asset, lastLog) : { general: [], hardware: [] };
      const general = rows.filter(r => !this.HARDWARE_ROWS.includes(r[0])).concat(deviceRows.general);
      const hardware = rows.filter(r => this.HARDWARE_ROWS.includes(r[0])).concat(deviceRows.hardware);
      const hints = asset ? this.infoHints(asset, device) : {};
      hints["Durum"] = ankamon.ui.network.OnlineEvidence.hint(asset, device, lastLog);
      const versionHint = device ? ankamon.page.Devices.enrollVersionHint(device)
        : asset && asset.device_id ? ankamon.page.Devices.enrollVersionHint(asset, true) : null;
      if (versionHint) {
        hints["İstemci sürümü"] = versionHint;
      }
      const copy = {};
      if (asset) {
        Object.assign(copy, { "IP/Maske": asset.ip, "MAC": asset.mac });
      } else if (device) {
        Object.assign(copy, { "IP adresi": device.ip, "Kablolu MAC": device.mac });
      }
      if (device) {
        copy["Wi-Fi MAC"] = device.wifi_mac || (device.facts || {}).wifi_mac;
      }
      // Başarım skoru boşsa satırdaki düğmeyle ölçülebilir (kullanıcı isteği 2026-12-17): pencerenin altındaki ayrı «Başarım
      // ölç» düğmesi bununla kalktı. Koşul eski düğmeyle aynı: yalnız Ankamon'un yönettiği, kendi arabirim cihazı olmayan cihazlarda.
      const actions = {};
      if (device && !device.perf_score && !asset?.host_iface && asset?.source !== "self" && can("actions")) {
        actions["Başarım skoru"] = {
          icon: ankamon.ui.Shell.ICON.measure,
          title: "7-Zip benchmark'ıyla başarım skorunu ölçer (cihazın bütün gücü birkaç dakika kullanılır; önce onay sorulur)",
          run: () => ankamon.ui.network.PerfScore.measure(device, user)
        };
      }

      // Genel: düzenlenebilir alanlar (ağ envanteri kaydı + cihaz kaydı — tek hizalı liste) + bilgiler.
      let assetForm = null;
      let typeBox = null;
      let deviceFields = null;
      if (asset || device) {
        const page = this.__page("Genel");
        const body = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
        if (asset && can("network.manage")) {
          assetForm = new ankamon.ui.Form();
          // Tek takma ad (kullanıcı bildirimi 2026-11-10: pencerede düzenlenen ad Akıllı Tahtalar grid'ine yansımıyordu — Genel'deki
          // ağ envanteri adı, Cihaz'daki cihaz kaydı adıydı). Cihaza bağlı cihazda değer grid'deki cihaz adıdır; kaydedince
          // ikisine de yazılır (Varlıklar ve Akıllı Tahtalar aynı adı gösterir).
          assetForm.text("label", "Takma ad", device ? (device.label || asset.label) : asset.label, "ör. Müdür odası yazıcısı")
            .setToolTipText(device ? "Varlıklar'da ve cihaz listesinde aynı ad (ikisine de kaydedilir)" : null);
          // IP ve MAC kutusu yok (kullanıcı isteği 2026-12-03): salt okunurdular ve aşağıdaki Bilgiler tablosunda zaten var;
          // panoya kopyala düğmeleri de oradaki satırlarda (bkz. __htmlTable copy).
          // Fiziksel konum (kullanıcı isteği 2026-11-13): Tesis Envanteri kodu il.ilçe.tesis.bina.kat.salon ya da serbest metin;
          // daha önce girilmiş konumlar hazır listeden seçilir. Cihaza bağlı varlıkta tek değer (sunucuda iki kayıt eşlenir — göç 054).
          // Takma adın hemen altında, Bilgisayar adı ondan sonra (kullanıcı isteği 2026-12-04: iki kutunun yeri değişti).
          assetForm.addField("location", ankamon.ui.network.PhysicalLocation.LABEL,
            ankamon.ui.network.PhysicalLocation.field(device ? (device.location || asset.location) : asset.location));
          assetForm.text("hostname", "Bilgisayar adı", asset.hostname);
          typeBox = new qx.ui.form.ComboBox().set({ value: asset.device_type_manual || "",
            placeholder: asset.type_auto ? `otomatik: ${asset.type_auto}` : "otomatik" });
          Ops.TYPES.forEach(t => typeBox.add(new qx.ui.form.ListItem(t)));
          typeBox.setToolTipText("Boş bırakılırsa ağ taramasının tahmini kullanılır. Türe göre otomatik üyeliği açık varlık grupları (ör. " +
            "akıllı tahtalar grubu) bu türdeki varlıkları kendiliğinden alır.");
          assetForm.addField("device_type", "Varlık türü", typeBox);
          assetForm.text("model", "Marka / model", asset.model_manual, asset.model_auto ? `otomatik: ${asset.model_auto}` : "ör. HP LaserJet M402dn");
        }
        // Cihaz kaydının alanları (eski Cihaz sekmesi): Sensör verisi toplansın, Sensör portu, İşletim sistemi, Not — Genel'de,
        // ağ envanteri alanlarının altında aynı hizada (kullanıcı isteği 2026-12-15). Not tek: cihaz kaydındaki ve ağ envanterindeki
        // not aynı kutudan ikisine de yazılır; kayıtlı cihaz yoksa ağ envanteri notu gösterilir.
        if (device && can("devices.manage")) {
          // IP / MAC kutuları yok (kayıtlı cihazda salt okunurdular — kullanıcı isteği 2026-12-03): bilgi tablosunda kopyala düğmeli satırlar.
          deviceFields = ankamon.ui.DeviceOps.deviceForm(device, { noLabel: !!assetForm, noLocation: !!assetForm, noAddresses: true,
            form: assetForm || undefined });
          const deviceForm = deviceFields.form;
          if (assetForm) {
            // Tek Not kutusu: cihaz kaydındaki, yoksa ağ envanterindeki not.
            deviceForm.getField("notes").setValue(device.notes || asset.notes || "");
          } else {
            ["label", "location"].filter(key => deviceForm.getField(key)).forEach(key => deviceForm.emphasize(key));
            body.add(deviceForm);
          }
        } else if (assetForm) {
          assetForm.text("notes", "Not", asset.notes);
        }
        if (assetForm) {
          // Takma ad ve konum açıklaması çok hafif öne çıkar (kullanıcı isteği 2026-12-03 — bkz. ui.Form emphasize). Takma ad
          // kutusunun yanındaki kopyala düğmesi kalktı (aynı gün ikinci istek).
          assetForm.emphasize("label");
          assetForm.emphasize("location");
          // Örnek/otomatik değer yazıları ("ör. …", "otomatik: …") soluk ve eğik: girilmiş değer sanılmasın (kullanıcı isteği 2026-12-04).
          assetForm.softPlaceholders();
          body.add(assetForm);
        }
        body.add(new qx.ui.basic.Label("Bilgiler").set({ font: "bold", marginTop: 6 }));
        body.add(this.__htmlTable(null, ["Alan", "Değer"], general, [170, "1*"], plain, copy, hints, null, actions));
        // Eklentilerin cihaz bölümleri (ör. ETAP hesapları, yalnız Pardus ETAP'ta); cihaza uygun olmayan bölüm hiç eklenmez.
        if (device) {
          ankamon.ext.Extensions.deviceDetailsSections(device, user, plain).forEach(section => body.add(section));
        }
        page.add(new qx.ui.container.Scroll(body), { flex: 1 });
        tabs.add(page);
      }

      // Donanım: donanımla ilgili bilgiler (Genel ▸ Bilgiler ve eski Cihaz ▸ Cihaz bilgileri'nden taşındı — kullanıcı isteği 2026-12-15).
      if (hardware.length) {
        const page = this.__page("Donanım");
        const body = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
        if (device && can("actions") && !(asset && (asset.source === "self" || asset.host_iface))) {
          body.add(this.__hardwarePanel({ win, asset, device, rows: hardware, plain, copy, hints, onSaved }));
        } else {
          body.add(this.__htmlTable(null, ["Alan", "Değer"], hardware, [170, "1*"], plain, copy, hints));
        }
        page.add(new qx.ui.container.Scroll(body), { flex: 1 });
        tabs.add(page);
      }

      // Uzak bağlantı (kullanıcı isteği 2026-12-01): yönetilebilirliği Hayır olan cihaza özel kullanıcı adı/parola; kayıtlı bilgi varsa
      // da görünür (değiştirme/silme). Ankamon'un kendi satırında ve yalnız görünür (IP ile ulaşılamayan) varlıkta yok.
      if (user.is_admin && !(asset && (asset.source === "self" || asset.host_iface)) &&
          (device || (asset && Ops.canReach(asset))) && (!ankamon.page.Devices.manageableYes(device) || device.ssh_own_password)) {
        const page = this.__page("Uzak bağlantı");
        page.add(new qx.ui.container.Scroll(new ankamon.ui.network.DeviceLoginPanel(device, asset, onSaved)), { flex: 1 });
        tabs.add(page);
      }

      // Portlar: açık portlar ve ağ paylaşımları (kullanıcı isteği: ayrı sekme; etiketi «Portlar ve paylaşımlar»dı → «Portlar»,
      // kullanıcı isteği 2026-12-21).
      if (asset) {
        const count = asset.services.length + (asset.shares ? asset.shares.length : 0);
        const page = this.__page(`Portlar (${count})`);
        const body = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
        if (asset.services.length) {
          body.add(new qx.ui.basic.Label(`Açık portlar / servisler (${asset.services.length})`).set({ font: "bold" }));
          body.add(this.__htmlTable(`Açık portlar / servisler (${asset.services.length})`, ["Port", "Servis", "Ürün / sürüm", "Ek bilgi"],
            asset.services.map(s => [`${s.port}/${s.proto}`, s.service || "", [s.product, s.version].filter(Boolean).join(" "), s.extra || ""]),
            [90, 130, 200, "1*"], plain));
        }
        if (asset.shares && asset.shares.length) {
          body.add(new qx.ui.basic.Label(`Ağ paylaşımları (${asset.shares.length})`).set({ font: "bold", marginTop: 8 }));
          body.add(this.__htmlTable(`Ağ paylaşımları (${asset.shares.length})`, ["Tür", "Paylaşım", "Açıklama"],
            asset.shares.map(sh => [sh.stype === "printer" ? "🖨 yazıcı" : "📁 klasör", sh.path || sh.name, sh.comment || ""]),
            [100, 240, "1*"], plain));
        }
        if (!count) {
          body.add(new qx.ui.basic.Label(asset.services_scanned_at
            ? "Açık port ya da ağ paylaşımı bulunmadı."
            : Ops.visibleOnly(asset) ? Ops.VISIBLE_ONLY_TIP : "Bu cihazın portları henüz taranmadı (Ağ ▸ Varlıklar ▸ Servisleri tara).")
            .set({ textColor: "app-muted", rich: true, wrap: true }));
        }
        page.add(new qx.ui.container.Scroll(body), { flex: 1 });
        tabs.add(page);
      }
      // Açık/kapalı tarihçesi (kullanıcı isteği 2026-12-25): yalnız görünür varlıklar dahil bütün Varlıklar satırlarında.
      if (asset && asset.mac && can("network")) {
        const page = this.__page("Açık/kapalı");
        page.add(new ankamon.ui.network.PresenceHistory(asset), { flex: 1 });
        tabs.add(page);
      }
      // Eklenti sekmeleri (ör. Demirbaş: demirbaş kartı ilişkisi ve tesis envanter konumu — bkz. Extensions.addAssetDetailsTab).
      ankamon.ext.Extensions.assetDetailsTabs().forEach(spec => {
        try {
          const content = spec.create({ asset, device, user, win });
          if (content) {
            const page = this.__page(spec.label);
            page.add(content, { flex: 1 });
            tabs.add(page);
          }
        } catch (e) {
          qx.log.Logger.error(this, `Eklenti sekmesi kurulamadı (${spec.key}): ${e}`);
        }
      });
      if (!asset) {
        win.add(new qx.ui.basic.Label("Bu cihaz ağ taramasında henüz görülmedi; yalnız cihaz kaydı gösteriliyor.")
          .set({ textColor: "app-muted", rich: true, wrap: true, padding: [0, 0, 4, 0] }));
      }
      // Kapalı cihaz (kullanıcı isteği 2026-12-28): bilgilerin son okunan hâli olduğu yazılır, altta «Bilgisayarı aç» durur.
      const off = device ? !(device.alive ?? device.online) : !!asset && !asset.online;
      if (off) {
        win.add(new qx.ui.basic.Label("Cihaz şu an kapalı ya da ağda değil: son okunan bilgiler gösteriliyor." +
          (asset && asset.last_seen_at ? ` Son görülme: ${F.ago(asset.last_seen_at)}.` : ""))
          .set({ textColor: "app-muted", rich: true, wrap: true, padding: [0, 0, 4, 0] }));
      }
      if (feedStatus) {
        win.add(feedStatus);
      }
      win.add(tabs, { flex: 1 });

      const buttons = [];
      // Grid her durumda güncel kalır (kullanıcı isteği 2026-12-16): pencerede «Kaydet» dışında yapılan değişiklikler (eklenti
      // sekmesi — ör. Demirbaş kartı takma adı da yazar) için pencere kapanırken de tazelenir. «Kaydet» kendisi tazeler (saved).
      let saved = false;
      if (onSaved) {
        win.addListenerOnce("close", () => saved || onSaved());
      }
      // İstemci olmayan varlıkta kaydının kimliğiyle (record_id) — kullanıcı bildirimi 2026-12-29.
      const wakeTarget = device || (asset && asset.record_id ? Object.assign({}, asset, { id: asset.record_id }) : null);
      if (off && wakeTarget && wakeTarget.mac && can("power")) {
        const wake = new qx.ui.form.Button("Bilgisayarı aç (WoL)").set({
          toolTipText: "Bilgisayarı ağdan uyandırır; sonuç sağ alttaki bildirimde görünür" });
        wake.addListener("execute", () => ankamon.ui.DeviceOps.wol([wakeTarget], user));
        buttons.push(wake);
      }
      // Loglar (kullanıcı isteği 2026-11-11: Cihazlar/Varlıklar sağ menüsünden buraya taşındı): Loglar sayfasını bu
      // cihaza süzülmüş açar (bkz. ui.Shell.OPEN_LOGS).
      if (device && can("logs.system")) {
        const logs = new qx.ui.form.Button("Loglar").set({ toolTipText: "Loglar sayfasını bu bilgisayarın loglarına süzülmüş açar" });
        logs.addListener("execute", () => {
          qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_LOGS, device.id);
          win.close();
        });
        buttons.push(logs);
      }
      const copyAll = new qx.ui.form.Button("Tümünü kopyala").set({ toolTipText: "Tüm ayrıntıları düz metin olarak panoya kopyalar" });
      copyAll.addListener("execute", () => ankamon.util.Clipboard.copy(`Cihaz ayrıntıları — ${name}\n` + plain.join("\n")));
      buttons.push(copyAll);
      const editable = assetForm || deviceFields;
      const cancel = new qx.ui.form.Button(editable ? "Vazgeç" : "Kapat");
      cancel.addListener("execute", () => win.close());
      buttons.push(cancel);
      if (editable) {
        const save = new qx.ui.form.Button("Kaydet");
        save.addListener("execute", async () => {
          let deviceValues = null;
          if (deviceFields) {
            deviceValues = deviceFields.read();
            if (!deviceValues) {
              tabs.setSelection([tabs.getChildren().find(p => p.getLabel() === "Genel")]);
              return;
            }
          }
          save.setEnabled(false); // Enter'a art arda basınca iki kez yazılmasın
          try {
            let label = null;
            let location = null;
            if (assetForm) {
              const values = assetForm.values();
              // Form, cihaz kaydının alanlarını da taşır (Sensör portu…): ağ envanteri kaydına yalnız kendi alanları + ortak Not gider.
              ["monitor_enabled", "exporter_port", "os_family"].forEach(key => delete values[key]);
              values.device_type = (typeBox.getValue() || "").trim();
              label = values.label;
              location = values.location;
              await ankamon.io.Api.patch("/network/devices/" + asset.id, values);
            }
            if (deviceValues) {
              if (label !== null) {
                deviceValues.label = label; // tek takma ad: cihaz kaydına da
              }
              if (location !== null) {
                deviceValues.location = location; // tek fiziksel konum
              }
              // Varlık türü "Akıllı tahta" → cihaz kaydı da cihaz sayılır (eski "Bu bir akıllı tahtadır" işaretinin yerine;
              // MAC'i bilinen tahta öneklerine uymayan cihazın IP'si loglarından güncellensin — worker tasks/devices_from_logs).
              if (typeBox && (typeBox.getValue() || "").trim() === "Akıllı tahta") {
                deviceValues.smart_board = true;
              }
              await ankamon.io.Api.patch("/devices/" + device.id, deviceValues);
            }
            ankamon.ui.network.PhysicalLocation.invalidate(); // hazır değer listesi yeni konumu da göstersin
            saved = true;
            win.close();
            if (onSaved) {
              onSaved();
            }
          } catch (e) {
            ankamon.ui.Dialog.error(e);
          } finally {
            if (!save.isDisposed()) {
              save.setEnabled(true);
            }
          }
        });
        buttons.push(save);
        // Enter = Kaydet (kullanıcı isteği 2026-12-26); öteki sekmelerin alanları bu düğmeyle kaydedilmez, onlarda çalışmaz.
        ankamon.ui.WindowEnterSave.attach(win, save, { fields: tabs.getChildren().find(p => p.getLabel() === "Genel") });
      }
      ankamon.ui.Dialog.buttons(win, buttons);
      win.open();
      return win;
    }
  }
});
