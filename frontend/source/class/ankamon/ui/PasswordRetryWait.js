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
 * Hatalı parola sonrası bekleme süresinin arayüz tarafı (kullanıcı isteği 2026-12-07): giriş ekranı (ui.Login) ve kilit ekranı
 * (ui.profile.LockScreen) sunucunun bildirdiği bekleme süresini (yanıtta retry_after — bkz. backend Core\PasswordRetryBackoff)
 * saniye saniye geri sayar; süre bitene kadar parola gönderilmez ve kullanıcı ne kadar beklemesi gerektiğini görür. Asıl sınır
 * sunucudadır: süre dolmadan gelen deneme parolası denetlenmeden 429 ile reddedilir.
 *
 * Giriş ekranında süre kullanıcı adıyla birlikte tarayıcıda da saklanır (sayfa yenilense de geri sayım sürer).
 */
qx.Class.define("ankamon.ui.PasswordRetryWait", {
  extend: qx.core.Object,

  /**
   * @param onTick {Function} her saniye (ve başlarken) kalan saniyeyle çağrılır
   * @param onDone {Function} süre dolunca çağrılır
   */
  construct(onTick, onDone) {
    super();
    this.__onTick = onTick;
    this.__onDone = onDone;
    this.__timer = new qx.event.Timer(1000);
    this.__timer.addListener("interval", this.__tick, this);
  },

  destruct() {
    this._disposeObjects("__timer");
  },

  statics: {
    /** Giriş ekranının sakladığı bekleme: {user, until (ms)}. */
    STORE_KEY: "ankamon.passwordRetryWait",

    /** Hata yanıtındaki bekleme (sn) ya da 0. */
    seconds(error) {
      const s = error && error.data && Number(error.data.retry_after);
      return s > 0 ? Math.ceil(s) : 0;
    },

    /** Okunur süre: "0:07", "1:20", "30:00". */
    clock(seconds) {
      const s = Math.max(0, Math.ceil(seconds));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    },

    /** Saklanan beklemenin kalan saniyesi (o kullanıcı adı için; yoksa 0). */
    stored(user) {
      try {
        const v = JSON.parse(localStorage.getItem(this.STORE_KEY) || "null");
        if (v && v.user === String(user || "").trim().toLowerCase() && v.until > Date.now()) {
          return Math.ceil((v.until - Date.now()) / 1000);
        }
      } catch (e) {
        // localStorage yok ya da bozuk — yok say
      }
      return 0;
    },

    /** Beklemeyi saklar (giriş ekranı). */
    store(user, seconds) {
      try {
        localStorage.setItem(this.STORE_KEY, JSON.stringify({ user: String(user || "").trim().toLowerCase(),
          until: Date.now() + seconds * 1000 }));
      } catch (e) {
        // saklanamadı — geri sayım yine sürer
      }
    },

    /** Saklanan beklemeyi siler (başarılı giriş). */
    forget() {
      try {
        localStorage.removeItem(this.STORE_KEY);
      } catch (e) {
        // önemsiz
      }
    }
  },

  members: {
    __onTick: null,
    __onDone: null,
    __timer: null,
    __until: 0,

    /** Geri sayımı başlatır (sürmekteyse yeni süreyle). @param seconds {Number} */
    start(seconds) {
      this.__until = Date.now() + Math.max(0, seconds) * 1000;
      this.__timer.restart();
      this.__tick();
    },

    /** Geri sayımı durdurur (olay yayınlamaz). */
    stop() {
      this.__until = 0;
      this.__timer.stop();
    },

    /** Bekleme sürüyor mu? */
    isWaiting() {
      return this.__until > Date.now();
    },

    /** Kalan saniye. */
    remaining() {
      return Math.max(0, Math.ceil((this.__until - Date.now()) / 1000));
    },

    __tick() {
      const left = this.remaining();
      if (left <= 0) {
        this.stop();
        this.__onDone();
        return;
      }
      this.__onTick(left);
    }
  }
});
