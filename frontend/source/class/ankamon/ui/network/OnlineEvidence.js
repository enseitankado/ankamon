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
 * Cihaz ayrıntıları ▸ Genel ▸ Bilgiler ▸ Durum satırı (kullanıcı isteği 2026-12-29): «Çevrim içi» bilgisinin ne zaman ve hangi
 * yolla elde edildiği parantezde yazar; ipucunda bütün yolların son zamanı (ağ taraması, yönetim bağlantısı, sensör verisi, son log)
 * ve durumun değiştiği an görünür. Yollar DevicesApi `alive` ölçütündekilerle aynıdır; yenisi eklenirse sources() da genişler.
 */
qx.Class.define("ankamon.ui.network.OnlineEvidence", {
  type: "static",

  statics: {
    /** @return {Boolean} cihaz kaydı varsa onun ölçüsü (alive), yoksa ağ taramasınınki */
    online(asset, device) {
      return !!(device ? (device.alive ?? device.online) : asset && asset.online);
    },

    /**
     * Durumun yolları: [{key, label, at: epoch sn|null, proves: şu an «çevrim içi» dedirtiyor mu}].
     * Log yalnız öteki yolların hiçbiri «açık» demiyorken kanıttır: cihaz kapalıyken birikip sonradan gelen log da olabilir.
     * @param asset {Map?} Varlıklar satırı @param device {Map?} cihaz kaydı @param lastLog {Integer?} LogSensorStatus.lastLog
     */
    sources(asset, device, lastLog = null) {
      const scanAt = Math.max(asset?.last_seen_at || 0, device?.net_seen_at || 0) || null;
      const scan = { key: "scan", label: "Ağ taraması", at: scanAt, proves: device ? !!device.net_online : !!asset?.online };
      const rows = [scan];
      if (device) {
        // devices.last_seen_at: yönetim servisi ya da sensör okuma kapısı yanıt verdi (worker tasks/device_status).
        const service = device.ssh_ok || !device.exporter_ok;
        rows.push({ key: "probe", label: service ? "Yönetim bağlantısı" : "Sensör okuma bağlantısı", at: device.last_seen_at || null, proves: !!device.online });
      }
      const logAt = lastLog || device?.last_log_at || asset?.last_log_at || null;
      rows.push({ key: "log", label: "Log gönderimi", at: logAt, proves: !!logAt && this.online(asset, device) && !rows.some(r => r.proves) });
      return rows;
    },

    /** «Çevrim içi (ağ taraması, 29.12.2026 11:24:16)» / «Çevrim dışı (son: ağ taraması, 29.12.2026 10:50:45)» */
    text(asset, device, lastLog = null) {
      const online = this.online(asset, device);
      const seen = this.sources(asset, device, lastLog).filter(s => s.at && (online ? s.proves : s.key !== "log")).sort((a, b) => b.at - a.at)[0];
      const label = online ? "Çevrim içi" : "Çevrim dışı";
      if (!seen) {
        return label;
      }
      const how = qx.lang.String.firstLow(seen.label);
      return `${label} (${online ? "" : "son görülme: "}${how}, ${ankamon.util.Format.dateTime(seen.at * 1000)})`;
    },

    /** Satırın ipucu: grid'deki «Son görülme», «Son log» vb. zamanlar tek yerde. */
    hint(asset, device, lastLog = null) {
      const F = ankamon.util.Format;
      const when = at => (at ? `${F.ago(at)} (${F.dateTime(at * 1000)})` : "yok");
      const online = this.online(asset, device);
      const lines = this.sources(asset, device, lastLog).map(s => `${s.label}: ${when(s.at)}`);
      const sensors = asset?.sensors_at || device?.feeds?.sensors?.at;
      if (sensors) {
        lines.push(`Sensör verisi: ${when(sensors)}`);
      }
      if (asset?.state_changed_at) {
        // An, ağ taramasının kendi geçişidir: cihaz taramada görünmezken yönetim bağlantısı «çevrim içi» diyebilir.
        const scan = !!asset.online;
        const label = scan === online ? (online ? "Çevrim içi oldu" : "Çevrim dışı oldu") : scan ? "Ağ taramasında göründü" : "Ağ taramasında görünmez oldu";
        lines.push(`${label}: ${when(asset.state_changed_at)}`);
      }
      if (asset?.first_seen_at) {
        lines.push(`İlk görülme: ${when(asset.first_seen_at)}`);
      }
      return "Cihazın açık olduğunu gösteren son bilgiler:\n" + lines.join("\n") +
        "\n\nParantezde bunlardan en yeni ve geçerli olanı yazar. Pencere açıldığı andaki durumdur.";
    }
  }
});
