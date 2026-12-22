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
 * Ekran ▸ Ekran görüntüsü al (kullanıcı isteği 2026-12-10): görev "alındı" deyip bitiyordu, görüntü hiç görünmüyor ve dışa
 * aktarılamıyordu. Artık görev başlar başlamaz izleyici (ui.sessions.ScreenshotViewer) cihaz başına satırla açılır; görüntü
 * geldikçe görünür (indirilir, panoya kopyalanır), alınamayan cihazın nedeni (görevin çıktısı) yazılır. Çoklu seçimde tek
 * pencere. Görüntü kaydı görevin üzerinden okunur (GET /api/jobs/{id}/screenshots — 'logs' yetkisi gerekmez, yalnız görevin
 * sahibi). Görev arka planda sürer: izleyici kapatılsa da görüntüler Oturumlar ▸ Zaman çizelgesi'ne düşer.
 */
qx.Class.define("ankamon.ui.devices.ScreenshotCapture", {
  type: "static",

  statics: {
    POLL_MS: 1000,
    /** Bu süreden sonra izleyici beklemeyi bırakır (görev yine sürer; sonuç Arka plan işlemleri'nde). */
    MAX_WAIT_MS: 10 * 60 * 1000,

    /**
     * @param devices {Array} hedef cihazlar (çevrimiçi) [{id, label|hostname|ip}]
     * @param user {Map?} oturum sahibi ("Sil" düğmesi logs.manage ile)
     * @return {Promise<ankamon.ui.sessions.ScreenshotViewer|null>}
     */
    async run(devices, user) {
      if (!devices || !devices.length || !ankamon.ui.devices.EkranIzlemeKvkk.require(user)) {
        return null;
      }
      const name = b => b.label || b.hostname || b.ip || "#" + b.id;
      const canDelete = !!user && (user.is_admin || (user.features || []).includes("logs.manage"));
      const viewer = new ankamon.ui.sessions.ScreenshotViewer(devices.map(b => ({ key: b.id, name: name(b) })), { canDelete });
      viewer.open();
      let jobId;
      try {
        jobId = (await ankamon.io.Api.post("/jobs", { type: "screenshot", device_ids: devices.map(b => b.id) })).id;
      } catch (e) {
        viewer.close();
        ankamon.ui.Dialog.error(e);
        return null;
      }
      this.__follow(jobId, viewer, devices.length);
      return viewer;
    },

    /** Görevi izleyici kapanana ya da görev bitene dek yoklar; biten cihazın görüntüsünü ya da hatasını izleyiciye verir. */
    async __follow(jobId, viewer, count) {
      const settled = new Set(); // görüntüsü ya da hatası izleyiciye verilmiş cihazlar
      const started = Date.now();
      let errors = 0;
      while (!viewer.isDisposed() && settled.size < count && Date.now() - started < this.MAX_WAIT_MS) {
        let res;
        try {
          res = (await ankamon.io.Api.get(`/jobs/${jobId}`)).job;
          errors = 0;
        } catch (e) {
          if (++errors >= 5) {
            ankamon.ui.Dialog.error(e);
            return;
          }
          await this.__sleep();
          continue;
        }
        const targets = res.targets || [];
        const running = res.status === "queued" || res.status === "running";
        targets.filter(t => !settled.has(t.device_id) && !["queued", "running", "ok"].includes(t.status)).forEach(t => {
          settled.add(t.device_id);
          viewer.setFailed(t.device_id, t.output || ankamon.util.Format.jobStatus(t.status));
        });
        const ok = targets.filter(t => t.status === "ok" && !settled.has(t.device_id));
        if (ok.length) {
          let shots = [];
          try {
            shots = (await ankamon.io.Api.get(`/jobs/${jobId}/screenshots`)).screenshots || [];
          } catch (e) {
            // bir sonraki turda yeniden denenir
          }
          ok.forEach(t => {
            const shot = shots.find(s => s.device_id === t.device_id);
            if (shot) {
              settled.add(t.device_id);
              viewer.setShot(t.device_id, shot);
            } else if (!running) {
              // Görev bitti, cihaz "tamam" dedi ama kayıt eşleşmedi (çok seyrek): görüntü yine Zaman çizelgesi'nde.
              settled.add(t.device_id);
              viewer.setFailed(t.device_id, (t.output || "") + "\nGörüntü kaydı bu pencereye getirilemedi — Oturumlar ▸ Zaman çizelgesi'nde görünür.");
            }
          });
        }
        if (!running && targets.every(t => settled.has(t.device_id))) {
          return;
        }
        await this.__sleep();
      }
    },

    __sleep() {
      return new Promise(resolve => setTimeout(resolve, this.POLL_MS));
    }
  }
});
