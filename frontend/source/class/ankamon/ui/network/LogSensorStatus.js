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
 * Cihaz ayrıntıları penceresinin üstündeki «Log» ve «Sensör verisi» satırları (kullanıcı isteği 2026-12-09): varlıktan log ve
 * sensör verisi alınıyor mu, alınmıyorsa neden — dolayısıyla cihaz bu işlevler için yapılandırılmış mı. Durum sunucuda
 * hesaplanır (backend Core\DeviceLogSensorStatus; GET /api/devices/{id}?feeds=1 → device.feeds); Genel bakış ▸ Öneriler'deki
 * «log gelmiyor» önerisi aynı ölçütü kullanır. Cihaz kaydı olmayan varlıkta yalnız ağ envanterinin son log zamanı (IP'ye göre)
 * bilinir; sensör verisi yalnız Ankamon'un yönettiği cihazdan toplanır. İpucu, kurulum için Komut çalıştır'daki iki hazır
 * komutu söyler (Log sunucusunu ayarla, Metrik izlemeyi kur).
 */
qx.Class.define("ankamon.ui.network.LogSensorStatus", {
  type: "static",

  statics: {
    /**
     * Durum renkleri (rozet arka planı, beyaz yazıyla okunur): alınıyor yeşil, alınmıyor turuncu (Genel bakış ▸ Öneriler'deki
     * uyarı tonu), değerlendirilemiyor gri. Açık ve koyu temada aynı (kullanıcı isteği 2026-12-13: kurumsal görünüm).
     */
    COLORS: { ok: "#2e7d32", warn: "#b86e00", muted: "#6b7280" },

    /**
     * Durumdan kurulum yapılabilen satırlar (kullanıcı isteği 2026-12-13): satırın sağındaki düğme ilgili hazır komutu bu
     * cihazda çalıştırır (onay/parametre penceresi hazır komutun kendisinindir). when: düğmenin görüneceği durumlar.
     */
    FIXES: {
      log: { action: "syslog-target", label: "Log iletimini kur", when: ["silent", "offline"] },
      sensors: { action: "node-exporter", label: "Sensör izlemeyi kur", when: ["silent"] }
    },

    /** Durum rozeti, kurulum ve kapatma düğmelerinin ortak yüksekliği (px). */
    CHIP_HEIGHT: 24,

    /** Cihaz kaydı olmayan varlıkta «log geliyor» penceresi (sunucudaki DeviceLogSensorStatus::WINDOW ile aynı, 24 saat). */
    WINDOW_SECONDS: 24 * 3600,

    /** Ankamon'un kendi satırı (Varlıklar'da sunucu) — durum satırı gösterilmez. */
    isServer(asset) {
      return !!(asset && (asset.source === "self" || asset.host_iface));
    },

    /** Satırların ortak ipucu: kurulum için hazır komutlar. */
    hint(asset, device) {
      const feeds = device && device.feeds;
      const parts = [];
      if (!device) {
        parts.push("Bu varlığın Ankamon'da cihaz kaydı yok; hazır komutlar yalnız Ankamon'un yönettiği cihazlarda çalışır. " +
          "Bilgisayar ya da akıllı tahta ise önce Ankamon'a katın (Genel bakış ▸ Öneriler ▸ «Kurulum komutunu al»).");
      }
      parts.push("Kurmak için cihazı işaretleyip Komut çalıştır ▸ Hazır komutlar listesindeki şu hazır komutları " +
        "çalıştırabilirsiniz: Loglar ▸ «Log sunucusunu ayarla» cihazın loglarını Ankamon'un adına (514. port) gönderir; " +
        "Sensörler ▸ «Metrik izlemeyi kur» sıcaklık, fan, disk gibi sensörlerin verisini Ankamon'a açar. İkisini de kurulu " +
        "cihazda yeniden çalıştırmak güvenlidir.");
      if (feeds && (feeds.log.state === "unsupported" || feeds.sensors.state === "unsupported")) {
        parts.push(`${feeds.family_label} cihazlarda bu hazır komutlar henüz yok.`);
      }
      parts.push("Durum son 24 saate göre: bu sürede verisi gelen cihaz yapılandırılmış sayılır.");
      return parts.join("\n");
    },

    /** Pencerede gösterilecek son log zamanı (epoch sn): durum hesabının bulduğu; bilinmiyorsa null (eski alan kullanılır). */
    lastLog(device) {
      const log = device && device.feeds && device.feeds.log;
      return log ? (log.at || log.last_at || 0) : null;
    },

    /** @return {Array} [{label, color, state, text}] — iki satır (Log, Sensör verisi); durum bilinmiyorsa boş. */
    lines(asset, device) {
      const F = ankamon.util.Format;
      const C = this.COLORS;
      const when = s => `${F.ago(s)} (${F.dateTime(s * 1000)})`;
      // key/code: satırın türü ve sunucudaki durum kodu (FIXES düğmesi buna bakar).
      const row = (key, label, code, [color, state, text]) => ({ key, label, code, color, state, text });
      if (device) {
        const feeds = device.feeds;
        if (!feeds) {
          return [];
        }
        const log = feeds.log;
        const older = log.last_at ? ` Son log: ${when(log.last_at)}.` : " Son 30 günde bu cihazdan log gelmedi.";
        const logState = {
          ok: [C.ok, "Alınıyor", `son log ${F.ago(log.at)}` + (log.via === "ip" ? " (cihazın IP adresinden eşlendi)" : "") +
            ". Cihaz loglarını Ankamon'a gönderecek şekilde yapılandırılmış."],
          silent: [C.warn, "Alınmıyor", "cihaz açık ve yönetilebilir ama son 24 saatte hiç log göndermedi: log iletimi " +
            "yapılandırılmamış ya da cihaz Ankamon'a ulaşamıyor." + older],
          starting: [C.muted, "Henüz gelmedi", "cihaz yeni açıldı; log iletimi yapılandırılmışsa loglar birkaç dakika içinde gelir." + older],
          offline: [C.muted, "Son 24 saatte gelmedi", "cihaz bu sürede kapalı ya da yönetilemiyor olabilir; yapılandırması şu an " +
            "denetlenemiyor." + older],
          unsupported: [C.muted, "Alınmıyor", `${feeds.family_label} cihazlarda log iletimi henüz desteklenmiyor.`]
        }[log.state];
        const sensors = feeds.sensors;
        const sensorState = {
          ok: [C.ok, "Alınıyor", `son veri ${F.ago(sensors.at)}. Cihazda metrik izleme kurulu ve çalışıyor.`],
          silent: [C.warn, "Alınmıyor", "cihaz yönetilebilir ama metrik izleme kurulu değil ya da çalışmıyor."],
          starting: [C.muted, "Henüz gelmedi", "metrik izleme yanıt veriyor; veri birkaç dakika içinde gelir."],
          disabled: [C.muted, "Toplanmıyor", "bu cihaz için «Sensör verisi toplansın» kapalı (Cihaz sekmesi)."],
          offline: [C.muted, "Son 24 saatte gelmedi", "cihaz bu sürede kapalı ya da yönetilemiyor olabilir."],
          unsupported: [C.muted, "Alınmıyor", `${feeds.family_label} cihazlarda sensör verisi toplama henüz desteklenmiyor.`]
        }[sensors.state];
        return [logState && row("log", "Log", log.state, logState),
          sensorState && row("sensors", "Sensör verisi", sensors.state, sensorState)].filter(Boolean);
      }
      if (!asset) {
        return [];
      }
      const at = asset.last_log_at;
      const fresh = at && Date.now() / 1000 - at < this.WINDOW_SECONDS;
      return [
        row("log", "Log", fresh ? "ok" : "none", fresh ? [C.ok, "Alınıyor", `son log ${F.ago(at)} (varlığın IP adresinden).`]
          : [C.muted, "Alınmıyor", at ? `son 24 saatte log gelmedi. Son log: ${when(at)}.` : "bu varlıktan log gelmedi."]),
        row("sensors", "Sensör verisi", "none", [C.muted, "Alınmıyor", "sensör verisi yalnız Ankamon'un yönettiği cihazlardan " +
          "toplanır; bu varlığın cihaz kaydı yok."])
      ];
    },

    /**
     * Pencereye konan bileşen (Ankamon'un kendi satırında ya da durum bilinmiyorsa null); satırların düz metni plain'e eklenir
     * («Tümünü kopyala»).
     */
    widget(asset, device, plain, user = null) {
      if (this.isServer(asset)) {
        return null;
      }
      const lines = this.lines(asset, device);
      if (!lines.length) {
        return null;
      }
      const esc = qx.bom.String.escape;
      const hint = this.hint(asset, device);
      // Kurulum düğmesi yalnız cihaz kaydı olan varlıkta ve «Hazır komutlar» yetkisi olan kullanıcıya (hazır komutun kendi yetkisi).
      const canFix = !!(device && device.id && user && (user.is_admin || (user.features || []).includes("actions")));
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(4)).set({ padding: [0, 0, 8, 0] });
      let shown = 0;
      lines.forEach(l => {
        const hideKey = this.__hideKey(asset, device, l.key);
        plain.push(`${l.label}: ${l.state} — ${l.text}`);
        if (this.__hidden(hideKey)) {
          return;
        }
        // Kart (kullanıcı isteği 2026-12-13): üst satırda ad, durum rozeti, rozetle AYNI yükseklikte kurulum düğmesi ve sağda
        // kapatma düğmesi; altta açıklama. Sol kenarda durum rengi.
        const card = new qx.ui.container.Composite(new qx.ui.layout.VBox(4)).set({
          padding: [6, 8, 6, 10], backgroundColor: "surface", toolTipText: hint,
          decorator: new qx.ui.decoration.Decorator().set({ widthLeft: 4, colorLeft: l.color, radius: 3 })
        });
        const head = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
        head.add(new qx.ui.basic.Label(`<b>${esc(l.label)}</b>`).set({ rich: true, alignY: "middle" }));
        head.add(new qx.ui.basic.Atom(l.state).set({
          center: true, height: this.CHIP_HEIGHT, minHeight: this.CHIP_HEIGHT, maxHeight: this.CHIP_HEIGHT, allowGrowY: false,
          alignY: "middle", padding: [0, 10], backgroundColor: l.color, textColor: "#ffffff",
          decorator: new qx.ui.decoration.Decorator().set({ radius: this.CHIP_HEIGHT / 2 })
        }));
        const fix = this.FIXES[l.key];
        if (canFix && fix && fix.when.includes(l.code)) {
          const button = new qx.ui.form.Button(fix.label).set({
            height: this.CHIP_HEIGHT, minHeight: this.CHIP_HEIGHT, maxHeight: this.CHIP_HEIGHT, allowGrowY: false,
            alignY: "middle", padding: [0, 10],
            toolTipText: "Bu cihazda Komut çalıştır ▸ Hazır komutlar'daki ilgili komutu çalıştırır (onay istenir)." });
          button.addListener("execute", () => this.__fix(fix, device, user));
          head.add(button);
        }
        head.add(new qx.ui.core.Spacer(), { flex: 1 });
        const close = new qx.ui.form.Button("×").set({
          height: this.CHIP_HEIGHT, minHeight: this.CHIP_HEIGHT, maxHeight: this.CHIP_HEIGHT, allowGrowY: false, alignY: "middle",
          padding: [0, 8], toolTipText: "Bu kutuyu kapat; bu varlık/cihaz için bir daha gösterilmez." });
        close.addListener("execute", () => {
          this.__hide(hideKey);
          box.remove(card);
          card.destroy();
        });
        head.add(close);
        card.add(head);
        card.add(new qx.ui.basic.Label(esc(l.text)).set({ rich: true, wrap: true, selectable: true, allowGrowX: true, textColor: "app-muted" }));
        box.add(card);
        shown++;
      });
      return shown ? box : null;
    },

    /** Kapatma anahtarı: varlık/cihaz ve kutu türü (log | sensors) bazında. */
    __hideKey(asset, device, kind) {
      const id = (device && device.id) ? "d" + device.id : (asset && (asset.mac || asset.ip)) ? "a" + (asset.mac || asset.ip) : "x";
      return `ankamon.feedbox.hidden.${kind}.${id}`;
    },

    __hidden(key) {
      try {
        return localStorage.getItem(key) === "1";
      } catch (e) {
        return false;
      }
    },

    __hide(key) {
      try {
        localStorage.setItem(key, "1");
      } catch (e) {
        // localStorage erişilemiyor (gizli pencere vb.): kutu bu oturumda kapanır, sonra yine görünür.
      }
    },

    /** Kurulum düğmesi: hazır komutu bulup bu cihazda çalıştırır (parametre/onay penceresini DeviceOps açar). */
    async __fix(fix, device, user) {
      try {
        const action = ((await ankamon.io.Api.get("/actions")).actions || []).find(a => a.id === fix.action);
        if (!action) {
          ankamon.ui.Dialog.alert(`Hazır komut bulunamadı (${qx.bom.String.escape(fix.action)}).`);
          return;
        }
        ankamon.ui.DeviceOps.runReadyAction(action, [device], user);
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    }
  }
});
