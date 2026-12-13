/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 * SPDX-FileCopyrightText: 2026 Özgür Koca
 */

/**
 * Başarım skoru (kullanıcı isteği 2026-12-13): cihazın işlemci başarımı, 7-Zip benchmark'ı (3 tur, bütün çekirdek/iş parçacığı)
 * ile ölçülür; sıkıştırma ve açma ortalamalarının geometrik ortalaması MIPS cinsinden skordur. Her cihazda aynı 7-Zip sürümü
 * (Ankamon'un önbelleği) ve aynı ayarlarla ölçüldüğünden cihazlar karşılaştırılabilir. Ölçüm hazır komut «Başarım skorunu ölç»tür
 * (actions/benchmark; onay sorar — ölçüm sırasında cihazın bütün gücü kullanılır); sonuç worker'da devices.perf_* alanlarına
 * yazılır (göç 107). Bu sınıf Varlıklar ve grup grid'lerinin başta gizli «Başarım» sütununu ve Cihaz ayrıntıları ▸ Genel ▸
 * Bilgiler'deki «Başarım skoru» satırını besler.
 */
qx.Class.define("ankamon.ui.network.PerfScore", {
  type: "static",

  statics: {
    COLUMN_HINT: "Başarım skoru: 7-Zip benchmark'ı (3 tur, bütün çekirdekler) — sıkıştırma ve açma ortalamalarının geometrik " +
      "ortalaması, MIPS. Yüksek olan hızlıdır; cihazlar birbiriyle karşılaştırılabilir. Ölçmek için Komut çalıştır ▸ Sistem ▸ " +
      "«Başarım skorunu ölç» ya da Cihaz ayrıntıları ▸ Genel.",

    /** Boş (ölçülmemiş) hücre ve satırların yönlendirmesi. */
    EMPTY_HINT: "Başarım ölç hazır komutunu çalıştırarak CPU başarım değeri olan MIPS ortalamasını hesaplatabilirsiniz " +
      "(Komut çalıştır ▸ Sistem ▸ «Başarım skorunu ölç»).",

    /** Dolu skorun kısa açıklaması. */
    HOW: "7-Zip benchmark'ı, 3 tur; sıkıştırma ve açma MIPS değerlerinin geometrik ortalaması",

    /** Grid hücre ipucu eki: boşsa yönlendirme, doluysa nasıl hesaplandığı. */
    cellHint(value) {
      return value ? "Nasıl hesaplandı: " + this.HOW + "." : this.EMPTY_HINT;
    },

    /** Grid hücresi: binlik ayraçlı skor ("13.409"); ölçülmemişse boş. */
    text(device) {
      return device && device.perf_score ? Number(device.perf_score).toLocaleString("tr-TR") : "";
    },

    /** Grid sıralaması için hücre metninden sayı (boş = 0). */
    sortValue(cell) {
      return parseInt(String(cell || "").replace(/\D/g, ""), 10) || 0;
    },

    /** Cihaz ayrıntıları ▸ Genel ▸ Bilgiler satırının değeri. */
    infoText(device) {
      const F = ankamon.util.Format;
      if (!device.device_id && !device.perf_score) {
        return "— (yalnız Ankamon'un yönettiği cihazlarda ölçülür)";
      }
      if (!device.perf_score) {
        return "ölçülmedi — " + this.EMPTY_HINT;
      }
      const d = device.perf_detail || {};
      const n = v => Number(v).toLocaleString("tr-TR");
      const parts = [];
      if (d.compress && d.decompress) {
        parts.push(`sıkıştırma ${n(d.compress)} · açma ${n(d.decompress)}`);
      }
      if (d.threads) {
        parts.push(`${d.threads} iş parçacığı`);
      }
      if (d.version) {
        parts.push(`7-Zip ${d.version}`);
      }
      return `${n(device.perf_score)} MIPS`;
    },

    /**
     * Başarım skoru satırının ipucu (kullanıcı isteği 2026-12-13): değer satırda yalnız «13.409 MIPS»; ayrıntı ve ölçüm
     * yöntemi satırın üzerine gelince görünür. Ölçülmemişse boş.
     */
    infoHint(device) {
      const F = ankamon.util.Format;
      if (!device.perf_score) {
        return "";
      }
      const d = device.perf_detail || {};
      const n = v => Number(v).toLocaleString("tr-TR");
      const parts = [];
      if (d.compress && d.decompress) {
        parts.push(`sıkıştırma ${n(d.compress)} · açma ${n(d.decompress)}`);
      }
      if (d.threads) {
        parts.push(`${d.threads} iş parçacığı`);
      }
      if (d.version) {
        parts.push(`7-Zip ${d.version}`);
      }
      return (parts.length ? `(${parts.join(", ")})` : "") + (device.perf_at ? ` — ölçüm: ${F.ago(device.perf_at)}` : "") +
        ` (${this.HOW})`;
    },

    /**
     * Hazır komutu «Başarım skorunu ölç»ü bu cihazda çalıştırır; onay sorusunu ve görev penceresini DeviceOps açar.
     * @param device {Map} cihaz ({id} yeter) @param user {Map} oturum sahibi
     */
    async measure(device, user) {
      try {
        const action = ((await ankamon.io.Api.get("/actions")).actions || []).find(a => a.id === "benchmark");
        if (!action) {
          ankamon.ui.Dialog.alert("«Başarım skorunu ölç» hazır komutu bulunamadı.");
          return;
        }
        ankamon.ui.DeviceOps.runReadyAction(action, [device], user);
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    }
  }
});
