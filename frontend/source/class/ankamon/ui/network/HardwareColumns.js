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
 * Varlıklar grid'inin donanım sütunları (kullanıcı isteği 2026-12-15): Marka, Donanım modeli, Seri no, Disk, İşlemci, RAM,
 * Donanım alındı ve donanımın bütün ayrıntıları. Hepsi başta gizlidir (sütun menüsünden açılır) ve Cihaz ayrıntıları ▸ Cihaz
 * ile aynı veriden beslenir: Ankamon'un cihaza uzaktan yönetim bağlantısıyla (SSH) topladığı bilgi (worker executor/hwfacts.py,
 * devices.facts). Toplama; cihaz ilk tanınırken, tanılamada ve «Bilgi kartı» işinde yapılır, en çok bir saat önceki değer
 * yeniden kullanılır. Sunucu yalnızca HW_KEYS (backend NetworkApi) anahtarlarını gönderir: hesap listesi, ağ adresi gibi
 * değişken/kişisel bilgiler gelmez. Cihaza bağlı olmayan ya da hiç toplanmamış varlıkta hücreler boştur.
 */
qx.Class.define("ankamon.ui.network.HardwareColumns", {
  type: "static",

  statics: {
    /** [anahtar, ad, biçim] — biçim: "bayt" | "mhz" | "mbps" | "yuzde" | "ssd" | düz. Marka/model/seri/işlemci özet sütunlarında. */
    FIELDS: [
      ["product", "Ürün"], ["serial", "Seri no"], ["motherboard_model", "Anakart"], ["bios_version", "BIOS sürümü"],
      ["cpu_model", "İşlemci"], ["cpu_cores", "Çekirdek (iş parçacığı)"], ["cpu_phys_cores", "Fiziksel çekirdek"],
      ["cpu_max_mhz", "İşlemci en yüksek hız", "mhz"], ["arch", "Mimari"],
      ["mem_installed_bytes", "Takılı bellek (RAM)", "bayt"], ["mem_total_bytes", "Kullanılabilir bellek", "bayt"],
      ["mem_type", "Bellek türü"], ["mem_speed", "Bellek hızı"], ["mem_timing", "Bellek zamanlaması (SPD)"], ["mem_modules", "Bellek modülü sayısı"],
      ["disk_model", "Disk modeli"], ["disk_total_bytes", "Disk kapasitesi", "bayt"], ["disk_rotational", "Disk türü", "ssd"],
      ["smart_health", "Disk sağlığı (SMART)"], ["smart_life_left_pct", "Disk kalan ömür", "yuzde"],
      ["gpu", "Ekran kartı"], ["gpu_shared_bytes", "Ekran kartı belleği", "bayt"], ["screens", "Ekranlar"],
      ["touch", "Dokunmatik"], ["eth_chip", "Kablolu ağ kartı"], ["eth_speed_mbps", "Kablolu bağlantı hızı", "mbps"],
      ["eth_max_mbps", "Kablolu kartın en yüksek hızı", "mbps"],
      ["wifi_driver", "Kablosuz sürücüsü"], ["os_name", "İşletim sistemi"], ["kernel_version", "Çekirdek sürümü"]
    ],

    /** Özet sütunlarının karşıladığı anahtarlar: ayrıntı sütunu olarak yinelenmez. */
    SUMMARY_KEYS: ["product", "serial", "cpu_model"],

    SOURCE: "Ankamon'un cihaza uzaktan yönetim bağlantısıyla (SSH) topladığı donanım bilgisi: cihaz ilk tanınırken, tanılamada ve " +
      "«Bilgi kartı» işinde okunur (en çok bir saat önceki değer kullanılır). Cihaza bağlı olmayan ya da bilgisi hiç toplanmamış " +
      "varlıkta boştur.",

    /** 256060514304 → "256 GB" (ondalık, disk üreticileri gibi). */
    bytes(value) {
      const n = Number(value);
      if (!Number.isFinite(n) || n <= 0) {
        return "";
      }
      const gb = n / 1e9;
      return gb >= 1000 ? `${(gb / 1000).toLocaleString("tr-TR", { maximumFractionDigits: 1 })} TB`
        : `${gb >= 10 ? Math.round(gb) : gb.toLocaleString("tr-TR", { maximumFractionDigits: 1 })} GB`;
    },

    /** Bellek GiB olarak (8589934592 → "8 GB"). */
    memory(value) {
      const n = Number(value);
      if (!Number.isFinite(n) || n <= 0) {
        return "";
      }
      const gib = n / 1073741824;
      return `${gib >= 10 ? Math.round(gib) : gib.toLocaleString("tr-TR", { maximumFractionDigits: 1 })} GB`;
    },

    /** Tek alanın okunur değeri ("" = yok). */
    value(hw, key, format) {
      const v = hw ? hw[key] : null;
      if (v === null || v === undefined || v === "") {
        return "";
      }
      switch (format) {
        case "bayt":
          return key.startsWith("mem_") || key === "gpu_shared_bytes" ? this.memory(v) : this.bytes(v);
        case "mhz":
          return `${v} MHz`;
        case "mbps":
          return `${v} Mbit/sn`;
        case "yuzde":
          return `%${v}`;
        case "ssd":
          return Number(v) === 0 ? "SSD" : "HDD (dönen)";
        default:
          return String(v);
      }
    },

    /** "VESTEL 14MB37C1" → ["VESTEL", "14MB37C1"] (ilk kelime marka, kalanı model). */
    productParts(hw) {
      const product = String((hw && hw.product) || "").trim();
      const i = product.search(/\s/);
      return i < 0 ? [product, ""] : [product.slice(0, i), product.slice(i).trim()];
    },

    /**
     * Disk sütunu (kullanıcı isteği 2026-12-15): cihaza takılı fiziksel disklerin üretici kapasitesi — "500 GB" (worker
     * executor/hwphys; USB/çıkarılabilir diskler sayılmaz). İşletim sisteminin gördüğü eski toplamdan (disk_total_bytes) beslenmez.
     */
    disk(hw) {
      return this.bytes(hw && hw.phys_disk_bytes);
    },

    /** Disk hücresinin ipucu: tür (SSD/HDD/NVMe), model, disk sayısı. */
    diskHint(hw) {
      if (!hw || !hw.phys_disk_bytes) {
        return null;
      }
      const parts = [hw.phys_disk_kind, hw.phys_disk_model].filter(Boolean);
      const count = Number(hw.phys_disk_count) > 1 ? ` (${hw.phys_disk_count} disk toplamı)` : "";
      return (parts.length ? parts.join(" — ") : "Disk") + count + ". Üreticinin yazdığı kapasite; cihaz ilk yönetilebilir olduğunda okundu.";
    },

    /** İşlemci sütunu: markalama simgeleri atılmış model adı. */
    cpu(hw) {
      return hw && hw.cpu_model ? String(hw.cpu_model).replace(/\s+with Radeon.*$/i, "").replace(/\(R\)|\(TM\)|\(tm\)/g, "").trim() : "";
    },

    /**
     * RAM sütunu (kullanıcı isteği 2026-12-15): cihaza takılı fiziksel bellek miktarı — "8 GB" (modüllerin toplamı); teknoloji
     * ve hız hücre ipucunda. İşletim sisteminin gördüğü eski miktardan (mem_total/mem_installed) beslenmez.
     */
    ram(hw) {
      return this.memory(hw && hw.phys_ram_bytes);
    },

    /** RAM hücresinin ipucu: "DDR3 1600 MHz, 2 modül". */
    ramHint(hw) {
      if (!hw || !hw.phys_ram_bytes) {
        return null;
      }
      const tech = [hw.phys_ram_type, hw.phys_ram_speed ? `${hw.phys_ram_speed} MHz` : ""].filter(Boolean).join(" ");
      const modules = Number(hw.phys_ram_modules) > 0 ? `${hw.phys_ram_modules} modül` : "";
      if (hw.phys_ram_estimated) {
        return "Bellek modüllerinin ayrıntısı (tür, hız) okunamadı; miktar işletim sisteminin gördüğünden takılı boyuta yuvarlanarak tahmin edildi.";
      }
      return [tech, modules].filter(Boolean).join(", ") || "Bellek türü ve hızı okunamadı.";
    },

    /**
     * Grid'e eklenen sütun tanımları (hepsi başta gizli). Sırası cells() ile aynıdır; sütunlar grid'in SONUNA eklenir
     * (servis/paylaşım alt satırları sabit sütun sırası kullanır).
     */
    columns() {
      const src = this.SOURCE;
      const cols = [
        { id: "hw_brand", label: "Marka", width: 90,
          hint: "Cihazın üreticisi (ör. VESTEL): donanım bilgisindeki ürün adının ilk kelimesi. «Marka (MAC)» ağ kartının üreticisidir, bu değil. " + src },
        { id: "hw_model", label: "Donanım modeli", width: 130,
          hint: "Cihazın modeli (ör. 14MB37C1): donanım bilgisindeki ürün adının geri kalanı. «Model» sütunu elle yazılan ya da taramada bulunan değeri gösterir. " + src },
        { id: "hw_serial", label: "Seri no", width: 130, hint: "Fabrikanın verdiği seri numarası (BIOS'tan okunur). " + src },
        { id: "hw_disk", label: "Disk", width: 90, hint: "Cihaza takılı diskin üretici kapasitesi (tür ve model hücrenin ipucunda). Cihaz ilk " +
            "yönetilebilir olduğunda işletim sistemine göre okunur; USB bellek gibi çıkarılabilir diskler sayılmaz." },
        { id: "hw_cpu", label: "İşlemci", width: 190, hint: "İşlemci modeli. " + src },
        { id: "hw_ram", label: "RAM", width: 80, hint: "Cihaza takılı fiziksel bellek (RAM) miktarı; teknolojisi ve hızı (ör. DDR3 1600 MHz) hücrenin " +
            "ipucunda. Cihaz ilk yönetilebilir olduğunda işletim sistemine göre okunur." },
        { id: "hw_at", label: "Donanım alındı", width: 125, hint: "Donanım bilgisinin cihazdan en son alındığı an. " + src }
      ];
      this.FIELDS.filter(f => !this.SUMMARY_KEYS.includes(f[0])).forEach(f => {
        cols.push({ id: "hw_" + f[0], label: f[1], width: 130, hint: `${f[1]}. ${src}` });
      });
      cols.forEach(c => {
        c.hidden = true;
        c.cellHint = c.hint; // hücre ipucu da aynı açıklama (başlık ipucuyla bir)
      });
      return cols;
    },

    /** Bir varlığın bu sütunlardaki hücreleri (columns() sırasıyla). */
    cells(device) {
      const hw = device.hw || {};
      const [brand, model] = this.productParts(hw);
      const at = device.hw_at ? ankamon.util.Format.ago(device.hw_at) : "";
      const cells = [brand, model, hw.serial ? String(hw.serial) : "", this.disk(hw), this.cpu(hw), this.ram(hw), at];
      this.FIELDS.filter(f => !this.SUMMARY_KEYS.includes(f[0])).forEach(f => cells.push(this.value(hw, f[0], f[2])));
      return cells;
    },

    /** Sayıya ya da zamana göre sıralanan sütunlar için (aygıt) → anahtar işlevi; yoksa null (metin sırası). */
    sortKey(columnId) {
      switch (columnId) {
        case "hw_disk": case "hw_disk_total_bytes":
          return d => (columnId === "hw_disk" ? Number((d.hw || {}).phys_disk_bytes) : Number((d.hw || {}).disk_total_bytes)) || 0;
        case "hw_ram": case "hw_mem_installed_bytes":
          return d => (columnId === "hw_ram" ? Number((d.hw || {}).phys_ram_bytes) : Number((d.hw || {}).mem_installed_bytes || (d.hw || {}).mem_total_bytes)) || 0;
        case "hw_at":
          return d => d.hw_at || 0;
        default:
          return null;
      }
    }
  }
});
