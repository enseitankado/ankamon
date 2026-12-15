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
 *  - Genel: cihazın ağ envanteri kaydının düzenlenebilir alanları (network.manage) + bütün bilgiler (salt okunur,
 *    seçilip kopyalanabilir)
 *  - Cihaz: cihaz Cihazlar'da kayıtlıysa cihaza özel düzenlenebilir alanlar (kablosuz MAC, konum, sensör portu…;
 *    devices.manage). Alanlar ui.DeviceOps.deviceForm'dan gelir — cihaza eklenen yeni alan burada kendiliğinden görünür.
 *    Altında eklentilerin bölümleri (ankamon.ext.Extensions.addDeviceDetailsSection).
 *  - Portlar ve paylaşımlar: açık portlar/servisler ve ağ paylaşımları (varsa)
 *  - Eklenti sekmeleri (ankamon.ext.Extensions.addAssetDetailsTab — ör. Envanter eklentisinin "Envanter" sekmesi)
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
     * @param opts {Map} {asset?: ağ envanteri satırı (NetworkApi devices), device?: cihaz ({id} yeter),
     *   user?: oturum sahibi (yoksa /auth/me), onSaved?: Function}
     */
    async open(opts) {
      let { asset = null, device = null, user = null } = opts;
      try {
        if (!user) {
          user = await ankamon.io.Api.get("/auth/me");
        }
        const can = f => user.is_admin || (user.features || []).includes(f);
        if (!asset && device && device.id && can("network")) {
          asset = (await ankamon.io.Api.get("/network/devices", { device: device.id })).devices[0] || null;
        }
        const deviceId = (device && device.id) || (asset && asset.device_id);
        if (deviceId) {
          // feeds: log ve sensör verisi alınıyor mu (pencerenin üstündeki durum satırları — ui.network.LogSensorStatus).
          device = (await ankamon.io.Api.get("/devices/" + deviceId, { feeds: 1 })).device;
        }
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      this.__show(asset, device, user, opts.onSaved);
    },

    /** Genel ▸ Bilgiler satırlarının ipuçları: { "satır adı": metin } (şimdilik Başarım skoru — kullanıcı isteği 2026-12-13). */
    infoHints(d, device = null) {
      const PerfScore = ankamon.ui.network.PerfScore;
      const hint = PerfScore.infoHint(device ? Object.assign({}, d, {
        perf_score: device.perf_score, perf_at: device.perf_at, perf_detail: device.perf_detail }) : d);
      return hint ? { "Başarım skoru": hint } : {};
    },

    /** Genel sekmesindeki salt okunur bilgiler: [etiket, değer] (Ağ ▸ Varlıklar sütunlarıyla aynı içerik, tam tarihlerle). */
    infoRows(d, device = null) {
      const F = ankamon.util.Format;
      const Ops = ankamon.ui.network.Ops;
      const when = secs => (secs ? `${F.ago(secs)} (${F.dateTime(secs * 1000)})` : "—");
      const discovery = (d.discoveries && d.discoveries.length ? d.discoveries : [d.discovery])
        .map(k => ankamon.page.Network.DISCOVERY[k] || k).filter(Boolean).join(", ");
      return [
        ["Durum", d.online ? "Çevrim içi" : "Çevrim dışı"],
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
     * kutuları formdan kalktı, kopyala düğmeleri buraya indi). Değer boşsa düğme konmaz.
     */
    __htmlTable(title, columns, rows, widths, plain, copy = null, hints = null) {
      const esc = qx.bom.String.escape;
      const icon = ankamon.ui.Shell.ICON.copy;
      const cell = "padding:4px 8px;border-bottom:1px solid rgba(128,128,128,.25);vertical-align:top;overflow-wrap:anywhere;text-align:left";
      const copyButton = value => ` <span data-ankamon-copy="${esc(String(value))}" title="Panoya kopyala" ` +
        'style="cursor:pointer;padding:0 5px;margin-left:4px;border:1px solid rgba(128,128,128,.45);border-radius:3px;' +
        `user-select:none;white-space:nowrap">${icon}</span>`;
      const html = '<table style="border-collapse:collapse;width:100%;font:inherit;table-layout:fixed">' +
        "<colgroup>" + widths.map(w => (typeof w === "number" ? `<col style="width:${w}px">` : "<col>")).join("") + "</colgroup>" +
        (title ? "<tr>" + columns.map(c => `<th style="${cell};font-weight:bold">${esc(c)}</th>`).join("") + "</tr>" : "") +
        rows.map(r => "<tr>" + r.map((v, i) =>
          `<td style="${cell}${!title && i === 0 ? ";opacity:.75" : ""}"${hints && hints[r[0]] ? ` title="${esc(hints[r[0]])}"` : ""}>` +
          `${esc(String(v ?? ""))}` +
          (copy && i === 1 && copy[r[0]] ? copyButton(copy[r[0]]) : "") + "</td>").join("") + "</tr>").join("") +
        "</table>";
      if (title) {
        plain.push("", title, columns.join("\t"));
      }
      rows.forEach(r => plain.push(title ? r.join("\t") : `${r[0]}: ${r[1]}`));
      const label = new qx.ui.basic.Label(html).set({ rich: true, wrap: true, selectable: true, allowGrowX: true });
      if (copy) {
        // Başarıda simge 1,5 sn ✓ olur (ui.Form.addCopyButton ile aynı davranış).
        label.addListener("click", async e => {
          const target = e.getOriginalTarget();
          const span = target && target.closest ? target.closest("[data-ankamon-copy]") : null;
          if (!span) {
            return;
          }
          const value = span.getAttribute("data-ankamon-copy");
          const ok = await ankamon.util.Clipboard.copy(value);
          span.textContent = ok ? "✓" : "✗";
          span.title = ok ? `Kopyalandı: ${value}` : "Kopyalanamadı (tarayıcı izin vermedi)";
          qx.event.Timer.once(() => {
            span.textContent = icon;
            span.title = "Panoya kopyala";
          }, null, 1500);
        });
      }
      return label;
    },

    __page(label) {
      const page = new qx.ui.tabview.Page(label).set({ layout: new qx.ui.layout.VBox(6), padding: 8 });
      return page;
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

      // Genel: düzenlenebilir cihaz alanları + bilgiler.
      let assetForm = null;
      let typeBox = null;
      if (asset) {
        const general = this.__page("Genel");
        const body = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
        if (can("network.manage")) {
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
          assetForm.text("notes", "Not", asset.notes);
          // Takma ad ve konum açıklaması çok hafif öne çıkar (kullanıcı isteği 2026-12-03 — bkz. ui.Form emphasize). Takma ad
          // kutusunun yanındaki kopyala düğmesi kalktı (aynı gün ikinci istek).
          assetForm.emphasize("label");
          assetForm.emphasize("location");
          // Örnek/otomatik değer yazıları ("ör. …", "otomatik: …") soluk ve eğik: girilmiş değer sanılmasın (kullanıcı isteği 2026-12-04).
          assetForm.softPlaceholders();
          body.add(assetForm);
        }
        body.add(new qx.ui.basic.Label("Bilgiler").set({ font: "bold", marginTop: 6 }));
        const rows = this.infoRows(asset, device);
        if (lastLog !== null) {
          rows.forEach(r => {
            if (r[0] === "Son log") {
              r[1] = lastLog ? F.dateTime(lastLog * 1000) : "log gelmedi";
            }
          });
        }
        body.add(this.__htmlTable(null, ["Alan", "Değer"], rows, [170, "1*"], plain,
          { "IP/Maske": asset.ip, "MAC": asset.mac }, this.infoHints(asset, device)));
        general.add(new qx.ui.container.Scroll(body), { flex: 1 });
        tabs.add(general);
      }

      // Cihaz: cihaza özel düzenlenebilir alanlar (deviceForm — tek liste).
      let deviceFields = null;
      if (device) {
        const page = this.__page("Cihaz");
        const body = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
        if (can("devices.manage")) {
          // IP / MAC kutuları yok (kayıtlı cihazda salt okunurdular — kullanıcı isteği 2026-12-03): aşağıdaki Cihaz bilgileri
          // tablosunda kopyala düğmeli satırlar. Genel sekmesi yoksa takma ad / konum burada, aynı hafif vurguyla.
          deviceFields = ankamon.ui.DeviceOps.deviceForm(device, { noLabel: !!assetForm, noLocation: !!assetForm, noAddresses: true });
          const deviceForm = deviceFields.form;
          ["label", "location"].filter(key => deviceForm.getField(key)).forEach(key => deviceForm.emphasize(key));
          body.add(deviceForm);
        }
        const facts = device.facts || {};
        // IP / kablolu MAC satırları yalnız Genel sekmesi yokken (varsa oradaki Bilgiler tablosunda); Wi-Fi MAC her zaman.
        const info = (asset ? [] : [["IP adresi", device.ip || "—"], ["Kablolu MAC", device.mac || "—"]]).concat([
          ["Bilgisayar adı", device.hostname || "—"],
          ["Durum", (device.alive ?? device.online) ? "Çevrim içi" : "Çevrim dışı"],
          // Kararlı ölçü + anlık not (tek kaynak page.Devices.manageableText/manageableNote — kullanıcı isteği 2026-11-24).
          ["Yönetilebilir", ankamon.page.Devices.manageableText(device) + (ankamon.page.Devices.manageableNote(device)
            ? " — " + ankamon.page.Devices.manageableNote(device)
            : device.ssh_login_failing && device.ssh_auth === "password"
              ? (device.admin_password_missing
                ? " — cihaz yönetici parolası tanımlı değil (Sistem ▸ Ayarlar ▸ Cihaz erişimi)"
                : " — yönetim servisi açık ama cihaz yönetici hesabıyla giriş reddediliyor (cihazın parolası farklı; Uzak bağlantı " +
                  "sekmesinden bu cihaza özel bilgi girilebilir)") : "")],
          ["Son log", (lastLog ?? device.last_log_at) ? F.dateTime((lastLog ?? device.last_log_at) * 1000) : "—"],
          ["Model", facts.product || "—"],
          ["İşlemci", facts.cpu_model || "—"],
          ["İşletim sistemi", facts.os_name || "—"],
          ["BIOS", [facts.bios_vendor, facts.bios_version, facts.bios_date].filter(Boolean).join(" ") || "—"],
          ["Seri no", facts.serial || facts.board_serial || "—"],
          // Wi-Fi kartı (kullanıcı isteği 2026-11-11): fabrika MAC'i, modeli, sürücüsü ve desteklediği bantlar
          // (worker executor/hwfacts — WIFI_CHIP/WIFI_BANDS; bantlar bir sonraki donanım toplamasında dolar).
          ["Wi-Fi MAC", device.wifi_mac || facts.wifi_mac || "—"],
          ["Wi-Fi kartı", [facts.wifi_chip, facts.wifi_driver ? `(${facts.wifi_driver} sürücüsü)` : ""].filter(Boolean).join(" ") || "—"],
          ["Wi-Fi bantları", ankamon.ui.network.DeviceWindow.bands(facts)]
        ]);
        body.add(new qx.ui.basic.Label("Cihaz bilgileri").set({ font: "bold", marginTop: 6 }));
        body.add(this.__htmlTable(null, ["Alan", "Değer"], info, [170, "1*"], plain,
          { "IP adresi": device.ip, "Kablolu MAC": device.mac, "Wi-Fi MAC": device.wifi_mac || facts.wifi_mac }));
        // Eklentilerin bölümleri (ankamon.ext.Extensions.addDeviceDetailsSection — ör. ETAP eklentisinin ETAP hesapları, yalnız
        // Pardus ETAP'ta); cihaza uygun olmayan bölüm hiç eklenmez.
        ankamon.ext.Extensions.deviceDetailsSections(device, user, plain).forEach(section => body.add(section));
        page.add(new qx.ui.container.Scroll(body), { flex: 1 });
        tabs.add(page);
      }

      // Uzak bağlantı (kullanıcı isteği 2026-12-01): yönetilebilirliği Hayır olan cihaza özel kullanıcı adı/parola; kayıtlı bilgi varsa
      // da görünür (değiştirme/silme). Ankamon'un kendi satırında yok.
      if (user.is_admin && !(asset && (asset.source === "self" || asset.host_iface)) &&
          (device || (asset && asset.ip)) && (!ankamon.page.Devices.manageableYes(device) || device.ssh_own_password)) {
        const page = this.__page("Uzak bağlantı");
        page.add(new qx.ui.container.Scroll(new ankamon.ui.network.DeviceLoginPanel(device, asset, onSaved)), { flex: 1 });
        tabs.add(page);
      }

      // Portlar ve paylaşımlar (kullanıcı isteği: ayrı sekme).
      if (asset) {
        const count = asset.services.length + (asset.shares ? asset.shares.length : 0);
        const page = this.__page(`Portlar ve paylaşımlar (${count})`);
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
            ? "Açık port ya da ağ paylaşımı bulunmadı." : "Bu cihazın portları henüz taranmadı (Ağ ▸ Varlıklar ▸ Servisleri tara).")
            .set({ textColor: "app-muted", rich: true, wrap: true }));
        }
        page.add(new qx.ui.container.Scroll(body), { flex: 1 });
        tabs.add(page);
      }
      // Eklenti sekmeleri (ör. Envanter: envanter kartı ilişkisi ve tesis envanter konumu — bkz. Extensions.addAssetDetailsTab).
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
      if (feedStatus) {
        win.add(feedStatus);
      }
      win.add(tabs, { flex: 1 });

      const buttons = [];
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
      // Başarım skoru (kullanıcı isteği 2026-12-13): hazır komut «Başarım skorunu ölç» bu cihazda — başlatmadan önce onay sorar
      // (ölçümde cihazın bütün gücü kullanılır). Pencere açık kalır; sonuç görev penceresinde, skor pencere yeniden açılınca görünür.
      if (device && !asset?.host_iface && asset?.source !== "self" && can("actions")) {
        const measure = new qx.ui.form.Button("Başarım ölç").set({
          toolTipText: "7-Zip benchmark'ıyla başarım skorunu ölçer (cihazın bütün gücü birkaç dakika kullanılır; önce onay sorulur)" });
        measure.addListener("execute", () => ankamon.ui.network.PerfScore.measure(device, user));
        buttons.push(measure);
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
              tabs.setSelection([tabs.getChildren().find(p => p.getLabel() === "Cihaz")]);
              return;
            }
          }
          try {
            let label = null;
            let location = null;
            if (assetForm) {
              const values = assetForm.values();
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
            win.close();
            if (onSaved) {
              onSaved();
            }
          } catch (e) {
            ankamon.ui.Dialog.error(e);
          }
        });
        buttons.push(save);
      }
      ankamon.ui.Dialog.buttons(win, buttons);
      win.open();
    }
  }
});
