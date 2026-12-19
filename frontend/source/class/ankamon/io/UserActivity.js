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
 * Kullanıcının son fare/klavye/dokunma etkinliği (kullanıcı isteği 2026-11-27 — ekran zaman aşımı). io.Api her isteğe bu
 * etkinliğin yaşını X-Ankamon-Input-Age başlığıyla (ms) koyar: sunucu (Core\SessionLock) son KULLANICI eylemini buna göre
 * ilerletir; kullanıcı dokunmadıkça arka plan yoklamaları eski yaşı taşıdığından süreyi uzatmaz. Arayüzün boşta sayacı
 * (ui.profile.IdleLock) da buradan okur.
 */
qx.Class.define("ankamon.io.UserActivity", {
  type: "static",

  statics: {
    HEADER: "X-Ankamon-Input-Age",
    /** Son etkinlik anı, aynı tarayıcının sekmeleri arasında ortak (oturum çerezi de ortak). */
    KEY: "ankamon.lastActivity",
    __last: Date.now(),
    __saved: 0,
    __installed: false,

    /** Belge düzeyinde dinleyicileri bir kez kurar (yakalama aşaması: bileşenler olayı durdursa da görülür). */
    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      this.__hook(document);
      // Çerçeve içindeki etkinlik (web terminal, ekran izleme, dosya yöneticisi — aynı köken) üst belgeye ulaşmaz: terminalde
      // yazan kullanıcının oturumu kilitlenmesin diye aynı kökenli çerçevelerin belgeleri de 5 sn'de bir taranıp bağlanır.
      setInterval(() => {
        document.querySelectorAll("iframe").forEach(frame => {
          try {
            const doc = frame.contentDocument;
            if (doc) {
              this.__hook(doc);
            }
          } catch (e) {
            // başka kökenli çerçeve: erişilemez, sayılmaz
          }
        });
      }, 5000);
    },

    /** Belgeye etkinlik dinleyicileri (bir kez). mousemove sık gelir: yalnız zaman damgası yazılır (ucuz). */
    __hook(doc) {
      if (doc.__ankamonUserActivity) {
        return;
      }
      doc.__ankamonUserActivity = true;
      ["pointerdown", "keydown", "wheel", "touchstart", "mousemove"].forEach(type =>
        doc.addEventListener(type, () => {
          // Görünmeyen sekmedeki olaylar sayılmaz.
          if (!document.hidden) {
            this.touch();
          }
        }, { capture: true, passive: true }));
    },

    /** Etkinlik oldu (ör. kilit açıldı). */
    touch() {
      this.__last = Date.now();
      // mousemove sık gelir: depoya saniyede en çok bir kez yazılır.
      if (this.__last - this.__saved >= 1000) {
        this.__saved = this.__last;
        try {
          localStorage.setItem(this.KEY, String(this.__last));
        } catch (e) {
          // depo kapalı/dolu: sekme kendi sayacıyla sürer
        }
      }
    },

    /**
     * Son etkinliğin yaşı (ms) — BÜTÜN sekmelerdeki en yeni etkinliğe göre: yalnız bu sekmeye bakılınca arkada duran sekme,
     * kullanıcı öndekinde çalışırken ortak oturumu «boşta» diye kilitliyordu (kullanıcı bildirimi 2026-12-20).
     */
    age() {
      const now = Date.now();
      let shared = 0;
      try {
        shared = Number(localStorage.getItem(this.KEY)) || 0;
      } catch (e) {
        shared = 0;
      }
      return Math.max(0, now - Math.max(this.__last, Math.min(shared, now)));
    },

    /** io.Api: isteğe yaş başlığı. Dinleyiciler kurulmadıysa (giriş ekranı) başlık eklenmez. */
    decorate(headers) {
      if (this.__installed) {
        headers[this.HEADER] = String(Math.round(this.age()));
      }
    }
  }
});
