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
 * Çekirdeğin «İstemci yaşam döngüsü» hazır komutları (kullanıcı isteği 2026-12-22): «İstemci kur & güncelle» ve «İstemciyi
 * kaldır». Bunlar cihazda run.sh çalıştıran olağan hazır işlemler DEĞİLDİR: kendi kodları yoktur, güncel istemci ekleme /
 * kaldırma akışlarına bağlıdırlar (worker auto_client_enroll / client_unenroll). Bu yüzden eklenti hazır komutlarıyla (extEntry)
 * aynı şekle sahip çekirdek girişler olarak kataloğa girerler (ui.devices.ReadyCommandCatalog.load) — böylece Komut çalıştır
 * penceresinde, web terminalin Hazır komutlar menüsünde ve sabitlemede ötekilerle birlikte görünür ve çalışır. Zamanlama ayrı
 * yoldan: SchedulesApi::TYPES (auto_client_enroll / client_unenroll) — Sistem ▸ Zamanlanmış görevler.
 *
 * Giriş şekli (extEntry): {id, key, label, category, platforms, hint, runNote, run(devices, user), enroll?}.
 * enroll (kullanıcı isteği 2026-12-24): istemci ekleme komutlarının «Ankamon istemcisi ekle» ▸ Seçili cihazlar sekmesinin
 * (ui.devices.EnrollDialog) sorusuz, parametreyle çalıştırdığı tanımı — {via: "ssh"|"admin", platforms, job() → /api/jobs
 * gövdesi (device_ids hariç)}. "ssh": uzaktan yönetim servisi üzerinden (çekirdek); "admin": SSH yokken yönetici hesabıyla
 * (Windows eklentisi). Eklenti hazır komutu da aynı alanı verebilir.
 */
qx.Class.define("ankamon.ui.devices.ClientLifecycleCommands", {
  type: "static",

  statics: {
    CATEGORY: "İstemci",
    // Katılım (istemci ekleme/kaldırma) betiği olan aileler; macOS vb. için katılım yok.
    PLATFORMS: ["linux", "windows"],

    /**
     * Kataloğa eklenecek çekirdek hazır komutlar (kullanıcının yetkisine göre süzülür). ReadyCommandCatalog.load bunları
     * eklentilerin hazır komutlarının ÖNÜNE koyar.
     * @param user {Map} oturum kullanıcısı (features / is_admin)
     * @return {Array} extEntry şeklinde girişler
     */
    entries(user) {
      const can = f => user && (user.is_admin || (user.features || []).includes(f));
      const out = [];
      if (can("devices.enroll")) {
        out.push({
          id: "client-install", key: "core:client-install", label: "İstemci kur & güncelle", category: this.CATEGORY,
          platforms: this.PLATFORMS,
          hint: "Henüz yönetilmeyen cihazları istemci yapar (Windows'a yönetici hesabıyla uzaktan kurar); eski sürümle kurulu istemcileri güncel ekleme " +
            "betiğiyle istemcinin başına gitmeden, bağlantı kopmadan yeniden kurar; zaten güncel olanlara dokunmaz. " +
            "İstemci ekleme betiğini çalıştırır — kendi kodu yoktur.",
          runNote: "Çalıştır, istemci kurulumunu/güncellemesini başlatır (canlı çıktı penceresi açılır).",
          run: (devices, u) => ankamon.ui.DeviceOps.clientInstallUpdate(devices, u || user),
          // «Ankamon istemcisi ekle» ▸ Seçili cihazlar bu komutu parametreyle çalıştırır (kullanıcı isteği 2026-12-24; bkz.
          // ui.devices.EnrollDialog __addSelected): via "ssh" — uzaktan yönetim servisi (SSH) üzerinden, hesaplar sırayla.
          enroll: { via: "ssh", platforms: this.PLATFORMS, job: () => ({ type: "auto_client_enroll" }) }
        });
      }
      if (can("devices.unenroll")) {
        out.push({
          id: "client-unenroll", key: "core:client-unenroll", label: "İstemciyi kaldır", category: this.CATEGORY,
          platforms: this.PLATFORMS,
          hint: "İstemciyi Ankamon'dan sıfır iz bırakarak çıkarır: seçilen Ankamon izleri (ekran izleme, log, sensör, bağlantı " +
            "anahtarı, yönetim servisi…) cihazdan kaldırılır, cihaz kaydı ve cihaza özel parolası silinir. Varlık standart ağ " +
            "varlığı olarak kalır.",
          runNote: "Çalıştır, İstemciyi kaldır penceresini açar (kaldırılacak maddeler ve onay orada).",
          run: (devices, u) => ankamon.ui.network.ClientUnenrollWindow.open(devices, u || user)
        });
      }
      return out;
    }
  }
});
