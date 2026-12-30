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
 * «Başlatma» sütunu (kullanıcı isteği 2026-12-30): cihazın BIOS'unda ayarlı açılış sırası. Varlıklar, grup grid'leri, Cihaz ayrıntıları ve
 * Ağdan kurulum ▸ Bilgisayar ekle aynı metni buradan alır; kaynak satırın boot_settings alanıdır (backend Core\DeviceBootSettings).
 * Hücrede yalnız cihazdan teyit edilmiş değer yazar; ayarlanıp geri okunamayan değer ipucunda «teyit edilmedi» diye görünür.
 */
qx.Class.define("ankamon.ui.network.BootSettings", {
  type: "static",

  statics: {
    ORDER: { disk: "Önce disk", usb: "Önce USB", network: "Önce ağ (PXE)", disk_network: "Disk, sonra ağ", disk_only: "Yalnız disk",
      cd: "Önce CD/DVD", other: "Başka sıra" },
    DEVICE: { disk: "Disk", usb: "USB", network: "Ağ (PXE)", cd: "CD/DVD", other: "Diğer" },
    SETTING: { boot_order: "Açılış sırası", wol: "Ağdan uyandırma (Wake on LAN)", timed_power_on: "Saatle açılma" },
    DAYS: ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"],

    /** Grid sütunu; değeri text(device), ipucu cellHint(device). */
    column() {
      return { id: "boot_order", label: "Başlatma", width: 125, choices: true,
        hint: "Cihazın açılırken önce nereye baktığı: disk, USB ya da ağ. BIOS'tan okununca ya da ayarlanıp geri okununca yazılır" };
    },

    /** Hücre: teyit edilmiş açılış sırası; hiç okunmadıysa boş. */
    text(device) {
      const order = ((device && device.boot_settings) || {}).boot_order;
      return order ? this.ORDER[order.value] || order.value : "";
    },

    /** Ayarın değeri, okunur biçimde. */
    __value(setting, value) {
      if (setting === "boot_order") {
        return this.ORDER[value] || String(value);
      }
      if (setting === "wol") {
        return value ? "açık" : "kapalı";
      }
      if (!value || !value.on) {
        return "kapalı";
      }
      const days = value.days || [];
      const names = days.length === 7 ? "her gün" : days.join() === "1,2,3,4,5" ? "hafta içi" : days.join() === "6,7" ? "hafta sonu"
        : days.map(d => this.DAYS[d - 1]).filter(Boolean).join(", ");
      return [value.time, names].filter(Boolean).join(", ") + (value.armed === false ? " (alarm şu an kurulu değil)" : "");
    },

    /** "12 dk. 3 sn. önce — «BIOS açılış sırasını oku», görev #42" */
    __origin(entry) {
      return [ankamon.util.Format.whenText((entry.at || 0) * 1000),
        [entry.source ? `«${entry.source}»` : "", entry.job ? `görev #${entry.job}` : ""].filter(Boolean).join(", ")].filter(Boolean).join(" — ");
    },

    /** Hücre ipucu: açılış sırasının tamamı, bilinen öteki başlatma ayarları ve teyit bekleyenler; bilgi yoksa "". */
    cellHint(device) {
      const s = (device && device.boot_settings) || {};
      const lines = [];
      ["boot_order", "wol", "timed_power_on"].forEach(key => {
        const entry = s[key];
        if (entry) {
          const devices = key === "boot_order" ? (entry.devices || []).map(d => this.DEVICE[d] || d).join(" → ") : "";
          lines.push(`${this.SETTING[key]}: ${this.__value(key, entry.value)}`, ...(devices ? [`   Sıra: ${devices}`] : []),
            `   Teyit: ${this.__origin(entry)}`);
        }
      });
      Object.keys(s.pending || {}).filter(key => this.SETTING[key]).forEach(key => {
        const entry = s.pending[key];
        lines.push(`${this.SETTING[key]}: «${this.__value(key, entry.value)}» ayarlanmak istendi, cihazdan teyit edilmedi`,
          `   ${this.__origin(entry)}`);
      });
      return lines.join("\n");
    },

    /** Cihaz ayrıntıları ▸ Genel ▸ Bilgiler satırı; hiç okunmadıysa "" (satır gösterilmez). */
    infoText(device) {
      const s = (device && device.boot_settings) || {};
      return ["boot_order", "wol", "timed_power_on"].filter(key => s[key])
        .map(key => (key === "boot_order" ? "" : (key === "wol" ? "ağdan uyandırma " : "saatle açılma ")) + this.__value(key, s[key].value)).join(" · ");
    }
  }
});
