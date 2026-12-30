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
 * «Yeni sürüm yayında» uyarısı (kullanıcı isteği 2026-12-19): Ankamon tek sayfalık bir uygulamadır, program dosyaları sayfa
 * açılırken bir kez yüklenir; canlıya yeni sürüm alınsa da açık sayfa yenilenene kadar eski kodla çalışır. Alt çubuk
 * /system/stats'ın "ui_version" alanını her saniye take()'e verir; sayfanın kendi sürümü açılış sayfasındaki
 * <meta name="ankamon-arayuz"> etiketidir (ikisini de Dockerfile yazar). Farklıysa sağ altta, çalışmayı engellemeyen bir
 * pencere açılır. Sayfa kendiliğinden yenilenmez: yarım kalan iş kaybolmasın, ne zaman yenileneceğine kullanıcı karar verir.
 * «Sonra» (ya da pencereyi kapatmak) uyarıyı SNOOZE_MS kadar erteler; bu arada daha yeni bir sürüm gelirse hemen çıkar.
 */
qx.Class.define("ankamon.ui.system.UpdateNotice", {
  type: "static",

  statics: {
    SNOOZE_MS: 30 * 60 * 1000,

    __win: null,
    __shown: null,
    __snoozed: null,
    __until: 0,

    /** Sayfanın yüklendiği arayüz sürümü; etiket yoksa (kaynaktan çalıştırma) null, uyarı verilmez. */
    pageVersion() {
      const meta = document.querySelector('meta[name="ankamon-arayuz"]');
      return (meta && meta.getAttribute("content")) || null;
    },

    /** @param version {String|null} sunucudaki arayüz sürümü (bilinmiyorsa null) */
    take(version) {
      const own = this.pageVersion();
      if (!version || !own) {
        return;
      }
      if (version === own) {   // eski sürüme dönüldü: sayfa yine güncel
        if (this.__win) {
          this.__win.close();
        }
        this.__snoozed = null;
        return;
      }
      if (this.__win) {
        this.__shown = version;
        return;
      }
      if (this.__snoozed === version && Date.now() < this.__until) {
        return;
      }
      this.__open(version);
    },

    __open(version) {
      const D = ankamon.ui.Dialog;
      const win = D.window("Yeni sürüm yayında", 360);
      win.set({ modal: false, showMinimize: false, resizable: false });
      win.add(new qx.ui.basic.Label(
        "Ankamon güncellendi. Bu sayfa hâlâ eski sürümle çalışıyor; yenilikleri görmek için yenileyin." +
        '<div style="margin-top:6px;opacity:.8">Kaydetmediğiniz değişiklikler varsa önce kaydedin.</div>'
      ).set({ rich: true, wrap: true, allowGrowX: true }));
      const later = new qx.ui.form.Button("Sonra");
      later.setToolTipText("30 dakika sonra yeniden hatırlatılır");
      later.addListener("execute", () => win.close());
      const reload = new qx.ui.form.Button("Şimdi yenile");
      reload.addListener("execute", () => ankamon.ui.desktop.Mode.reload());
      D.buttons(win, [later, reload]);
      win.addListener("close", () => {
        this.__snoozed = this.__shown;
        this.__until = Date.now() + this.SNOOZE_MS;
        this.__win = null;
      });
      // Dialog.window pencereyi ortalar; bu uyarı işi bölmesin diye sağ altta, alt çubuğun üstünde durur.
      win.addListenerOnce("appear", () => {
        const root = qx.core.Init.getApplication().getRoot().getBounds();
        const size = win.getBounds() || win.getSizeHint();
        if (root && size) {
          win.moveTo(Math.max(0, root.width - size.width - 16), Math.max(0, root.height - size.height - 44));
        }
      });
      this.__win = win;
      this.__shown = version;
      win.open();
    }
  }
});
