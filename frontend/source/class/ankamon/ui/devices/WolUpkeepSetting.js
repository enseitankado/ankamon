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
 * Ayarlar ▸ Cihaz erişimi ▸ Uzaktan açma (WoL) (kullanıcı isteği 2026-12-30): çevrim içi yönetilebilir cihazlarda ağdan uyandırmayı önce
 * BIOS'ta, sonra işletim sisteminde açık tutan varsayılan zamanlanmış görevin anahtarı. Değer görevin kendi açık/kapalı durumudur
 * (backend Core\WolUpkeep, göç 146); Sistem ▸ Zamanlanmış görevler'den durdurulunca burada da kapalı görünür. Yetkisi "settings.wol".
 */
qx.Class.define("ankamon.ui.devices.WolUpkeepSetting", {
  extend: qx.ui.container.Composite,

  statics: {
    TITLE: "Uzaktan açma (WoL)",

    /** @param status {Map|null} /api/settings wol_upkeep. @return {String} bölümün açıklaması (yineleme aralığı görevden okunur). */
    hint(status) {
      const every = this.__every(status && status.every_minutes);
      return "Kapalı bir bilgisayarı Ankamon'dan açabilmek için gereken ayarı bütün yönetilebilir cihazlarda açar ve açık tutar: önce " +
        "bilgisayarın BIOS'unda, hemen ardından işletim sisteminde. BIOS ayarı Ankamon'dan değiştirilemeyen modellerde yalnız işletim " +
        `sistemi tarafı yapılır. Yeni eklenen cihazda hemen, sonra ${every} çalışır; ayar BIOS'tan kapatılmış ya da bozulmuşsa geri ` +
        "açılır. Kapalı olan ve Ankamon'un yönetemediği cihazlara dokunulmaz.";
    },

    __every(minutes) {
      return !minutes ? "görevin zamanında" : minutes % 1440 === 0 ? `${minutes / 1440} günde bir`
        : minutes % 60 === 0 ? `${minutes / 60} saatte bir` : `${minutes} dakikada bir`;
    }
  },

  /** @param status {Map|null} /api/settings wol_upkeep: {enabled, every_minutes, next_run_at, last_run_at, running, last_summary} */
  construct(status) {
    super(new qx.ui.layout.VBox(6));
    this.__initial = !!(status && status.enabled);
    this.__box = new qx.ui.form.CheckBox("Yönetilebilir cihazlarda uzaktan açmayı kendiliğinden açık tut").set({
      value: this.__initial, enabled: !!status });
    this.add(this.__box);
    this.add(new qx.ui.basic.Label(this.__statusText(status)).set({ rich: true, wrap: true, textColor: "app-muted" }));
  },

  members: {
    __box: null,
    __initial: false,

    /** Kaydet isteğinin alanları: anahtar değişmediyse boş. */
    changes() {
      return this.__box.getValue() === this.__initial ? {} : { wol_upkeep: this.__box.getValue() };
    },

    __statusText(status) {
      if (!status) {
        return "Görev bulunamadı.";
      }
      const at = sec => ankamon.util.Format.dateTime(sec * 1000);
      const parts = [];
      if (status.running) {
        parts.push("Şu an çalışıyor");
      } else if (status.last_run_at) {
        parts.push("Son çalışma: " + at(status.last_run_at) + (status.last_summary ? ` — ${qx.bom.String.escape(status.last_summary)}` : ""));
      } else {
        parts.push("Henüz çalışmadı");
      }
      if (status.enabled && status.next_run_at) {
        parts.push("sonraki: " + at(status.next_run_at));
      }
      return parts.join(" · ") + ". Sonuçlar: Sistem ▸ Zamanlanmış görevler.";
    }
  }
});
