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
 * Ekranlar kutucuğunun alt barındaki «Sensör izleme kurulu değil» yazısına basınca açılan bilgi penceresi (kullanıcı isteği 2026-12-30):
 * cihazda ne eksik, kurulunca ne görünecek, kurulum ne yapıyor. «Kur…» var olan Komut çalıştır penceresini «Metrik izlemeyi kur» hazır
 * komutu seçili açar (ui.DeviceOps.run); hazır komut yetkisi olmayana kimin kurabileceği yazılır, kurulumu olmayan işletim sisteminde
 * düğme çıkmaz. Yazının hangi cihazda çıktığını sunucu söyler (DevicesApi sensor_setup — Core\DeviceLogSensorStatus::sensorSetup).
 */
qx.Class.define("ankamon.ui.devices.SensorSetupNotice", {
  type: "static",

  statics: {
    /** «Metrik izlemeyi kur» (actions/node-exporter; Windows betiği ext/windows'ta). */
    ACTION: "node-exporter",

    /** Kurulum başlatıldı: Ekranlar'da «Sensörler» açılır, ölçümler gelince görünsün (kullanıcı isteği 2026-12-31; page.Devices). */
    STARTED: "ankamon.sensorSetupStarted",

    /** Kurulumun o işletim sisteminde yaptığı iş. */
    WHAT: {
      linux: "Ölçüm servisi ve donanım sensörlerinin sürücüleri cihazın kendi paket deposundan kurulur; cihazın bu depoya erişebilmesi gerekir. " +
        "Servis cihaz açılınca kendiliğinden başlar.",
      windows: "Ankamon'un sensör sunucusu ve donanım sensörlerini okuyan imzalı sürücü Ankamon'dan kurulur, internet gerekmez. " +
        "Ölçümler yalnız yerel ağdan okunabilir; sunucu bilgisayar açılınca kendiliğinden başlar."
    },

    /** Cihaz başına tek pencere; açıksa öne gelir. @param device {Map} DevicesApi satırı */
    open(device, user) {
      return ankamon.ui.SingleWindow.open("sensor-setup:" + device.id, () => this.__create(device, user));
    },

    __create(device, user) {
      const esc = qx.bom.String.escape;
      const P = ankamon.ui.devices.Platforms;
      const family = P.familyOf(device);
      const supported = device.sensor_setup !== "unsupported";
      const allowed = !!user && (user.is_admin || (user.features || []).includes("actions"));
      const win = ankamon.ui.Dialog.window("Sensör izleme kurulu değil — " + (device.label || device.hostname || device.ip || "#" + device.id), 480);
      const text = html => win.add(new qx.ui.basic.Label(html).set({ rich: true, wrap: true, selectable: true }));

      text("<b>Ne eksik?</b><br>Bu cihazda işlemciyi, belleği ve donanım sensörlerini ölçüp Ankamon'a sunan ölçüm servisi yok. " +
        "Bu yüzden önizlemenin alt barında ve grafiklerde ölçüm görünmüyor.");
      if (supported) {
        text("<b>Kurulunca ne görünür?</b><br>İşlemci kullanımı ve sıcaklığı, bellek kullanımı, disk sıcaklığı, fan devri, anakart (BIOS) pilinin " +
          "gerilimi; dizüstünde pilin doluluğu. Donanımın bildirmediği değer boş kalır.");
        text("<b>Kurulum ne yapar?</b><br>" + (this.WHAT[family] || "Cihaza ölçüm servisini kurar.") +
          " İlk ölçümler kurulum biter bitmez önizlemenin altında görünür. «Metrik izlemeyi kaldır» hazır komutuyla geri alınır.");
        if (!allowed) {
          text("<b>Kim kurabilir?</b><br>Yönetici ya da hazır komut çalıştırma yetkisi olan bir kullanıcı; sizde bu yetki yok. Bu cihazda " +
            "«Metrik izlemeyi kur» hazır komutunun çalıştırılmasını isteyin.");
        }
      } else {
        text(`<b>Neden buradan kurulamıyor?</b><br>${esc(P.label(family))} işletim sistemi için sensör izleme kurulumu tanımlı değil.`);
      }

      const close = new qx.ui.form.Button(supported && allowed ? "Vazgeç" : "Kapat");
      close.addListener("execute", () => win.close());
      if (supported && allowed) {
        const install = new qx.ui.form.Button("Kur…").set({ toolTipText: "Komut çalıştır penceresini «Metrik izlemeyi kur» seçili açar" });
        install.addListener("execute", () => {
          win.close();
          ankamon.ui.DeviceOps.run([device], user, this.ACTION);
        });
        ankamon.ui.Dialog.buttons(win, [close, install]);
        ankamon.ui.WindowFocus.first(win, install);
      } else {
        ankamon.ui.Dialog.buttons(win, [close]);
        ankamon.ui.WindowFocus.first(win, close);
      }
      win.open();
      return win;
    }
  }
});
