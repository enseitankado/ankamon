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
 * Sunucuyla bağlantının durumu (kullanıcı isteği 2026-12-24). Bağlantı kopunca hiçbir belirti yoktu; kendini yenileyen sayfalar da her
 * turda yeni bir hata penceresi açıyordu. Artık tek bir kalıcı bildirim çıkar («Sunucuya ulaşılamıyor», Yeniden dene), sunucu
 * dönünce kalkar ve açık sayfa kendini tazeler.
 *
 * Durumu tarayıcının "çevrimdışı" bilgisi değil isteklerin sonucu belirler (io.Api her istekte report çağırır). Bağlantı hatası:
 * yanıt hiç gelmedi ya da öndeki vekil arka uca ulaşamadı (502/503, uygulamanın kendi JSON yanıtı olmadan). Uygulamanın verdiği
 * hatalar (ör. bir istemciye ulaşılamadı) ve tek bir isteğin zaman aşımı (504) bağlantı sorunu sayılmaz.
 */
qx.Class.define("ankamon.io.Connection", {
  type: "static",

  statics: {
    /** Bağlantı geri geldi: açık sayfa tazelenir (bkz. ui.Shell). */
    RESTORED: "ankamon.connection.restored",
    /** Bu süreden kısa kesinti (ms) bildirilmez: istekler zaten yeniden denenir. */
    GRACE_MS: 2500,
    PROBE_MS: 5000,

    __since: 0,
    __notice: null,
    __timer: null,
    __probing: false,

    /** @return {Boolean} şu an sunucuya ulaşılamıyor ve bildirimi ekranda */
    isLost() {
      return !!this.__notice;
    },

    /** Yanıt bağlantı sorunu mu. @param response {Response|null} @param data {Object|null} JSON gövdesi */
    isFailure(response, data) {
      return !response || ([502, 503].includes(response.status) && (!data || !!data.upstream));
    },

    /** Her isteğin sonucu (yeniden denemeler dahil) buraya bildirilir. */
    report(failed) {
      if (!failed) {
        this.__restore();
      } else if (!this.__since) {
        this.__since = Date.now();
        this.__later(this.GRACE_MS);
      }
    },

    __later(ms) {
      clearTimeout(this.__timer);
      this.__timer = setTimeout(() => this.probe(), ms);
    },

    /** Sunucu yanıt veriyor mu diye bakar; hemen (Yeniden dene) ya da süresi gelince. */
    async probe() {
      if (this.__probing) {
        return;
      }
      this.__probing = true;
      let up = false;
      const abort = new AbortController();
      const limit = setTimeout(() => abort.abort(), this.PROBE_MS);
      const headers = { "X-Requested-With": "ankamon" };
      ankamon.io.UserActivity.decorate(headers); // yoklama kullanıcı etkinliği sayılmasın (ekran zaman aşımı)
      try {
        const response = await fetch("/api/system/stats", { cache: "no-store", credentials: "same-origin", signal: abort.signal, headers });
        up = ![502, 503, 504].includes(response.status);
      } catch (e) {
        // ulaşılamadı
      } finally {
        clearTimeout(limit);
        this.__probing = false;
      }
      if (up) {
        this.__restore();
      } else if (this.__since) {
        this.__later(this.PROBE_MS);
        this.__show(await ankamon.ui.backup.RestoreProgress.isReplacing());
      }
    },

    /** @param restoring {Boolean} Ankamon bir yedeğe dönüyor (nedeni bu; ilerleme penceresi açık olan sekmede ayrıca söylenmez) */
    __show(restoring) {
      if (this.__since && !this.__notice && !ankamon.ui.system.RestartNotice.isOpen() && !ankamon.ui.backup.RestoreProgress.isOpen()) {
        this.__notice = ankamon.ui.Toast.show(restoring ? "Ankamon bir yedeğe dönüyor. Birkaç dakika içinde açılır; o zaman yeniden giriş yapın."
          : "Sunucuya ulaşılamıyor. Bağlantı gelince sayfa kendiliğinden yenilenir; ekrandaki bilgiler eski olabilir.",
          { kind: "warn", sticky: true, action: { label: "Yeniden dene", run: () => this.__retry() } });
      }
    },

    /** Düğmeye basıldı: sonucu gelene dek düğme meşgul görünür. */
    async __retry() {
      const button = this.__notice.querySelector(".act");
      button.disabled = true;
      button.textContent = "Deneniyor…";
      await Promise.all([this.probe(), new Promise(resolve => setTimeout(resolve, 400))]);
      button.disabled = false;
      button.textContent = "Yeniden dene";
    },

    __restore() {
      if (!this.__since) {
        return;
      }
      this.__since = 0;
      clearTimeout(this.__timer);
      const notice = this.__notice;
      this.__notice = null;
      if (notice) {
        ankamon.ui.Toast.hideToast(notice);
        ankamon.ui.Toast.show("Bağlantı yeniden kuruldu.");
        qx.event.message.Bus.dispatchByName(this.RESTORED);
      }
    }
  }
});
