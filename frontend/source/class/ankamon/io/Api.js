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
 * REST API istemcisi. Oturum çerezle taşınır; her istek X-Requested-With başlığı gönderir
 * (sunucu, çerezli isteklerde siteler arası sahteciliğe karşı bunu arar).
 */
qx.Class.define("ankamon.io.Api", {
  type: "static",

  statics: {
    /** Oturum düştüğünde bu ad ile mesaj yayınlanır; Application giriş ekranına döner. */
    UNAUTHORIZED: "ankamon.unauthorized",
    /** Sunucu oturumun kilitli olduğunu bildirdi (423); veri {locked, username, full_name, reason}. Bkz. ui.profile.IdleLock. */
    LOCKED: "ankamon.locked",
    /** Kilitliyken de gönderilen istekler (kilit durumu, kilitle, kilidi aç, çıkış, istemci ekleme komutu). */
    LOCK_FREE_PATHS: /^\/(auth\/(lock|unlock|logout)|enroll\/login)\b/,
    /**
     * Bu sekmenin arayüzü başka kullanıcıyla kurulmuş: aynı tarayıcının öteki sekmesinde farklı kullanıcıyla giriş yapıldı, çerez
     * artık onun (sunucu 409 user_changed — bkz. Core\Router::rejectSwitchedSessionUser). Veri {username, message}; Application
     * sekmeyi yeniden yükler.
     */
    USER_CHANGED: "ankamon.userChanged",
    __clientLocked: false,
    /** Arayüzün kurulduğu kullanıcının kimliği (Application /auth/me'den sonra verir; giriş ekranında null). */
    __sessionUser: null,
    /** 409 user_changed alındı: sayfa yenilenene dek istek gönderilmez. */
    __sessionUserChanged: false,

    /** Kilit ekranı açıldı/kapandı (ui.profile.IdleLock): açıkken öteki istekler gönderilmez. */
    setClientLocked(locked) {
      this.__clientLocked = !!locked;
    },

    isClientLocked() {
      return this.__clientLocked;
    },

    /**
     * Arayüzün hangi kullanıcıyla kurulduğu (Application.__start /auth/me'den sonra; giriş ekranında null). Her isteğe
     * X-Ankamon-Ui-User başlığıyla gider; çerezin sahibi başkaysa sunucu isteği işlemeden 409 döner.
     */
    setSessionUser(id) {
      this.__sessionUser = id === null || id === undefined ? null : String(id);
      this.__sessionUserChanged = false;
    },

    /** Durum koduna göre, sunucu gövde göndermediğinde kullanılan açıklama. */
    STATUS_TEXT: {
      0: "Sunucuya ulaşılamıyor (ağ bağlantısı yok ya da sunucu kapalı/yeniden başlıyor).",
      500: "Sunucuda beklenmeyen bir hata oluştu (500).",
      502: "API hizmetine bağlanılamadı (502) — sunucu yeni başlıyor ya da yeniden başlıyor olabilir.",
      503: "Hizmet geçici olarak kullanılamıyor (503).",
      504: "Sunucu zamanında yanıt vermedi (504)."
    },

    // Geçici (sunucu başlatılırken tipik) hatalar: okuma (GET) istekleri bu aralıklarla (ms) yeniden denenir.
    RETRY_STATUS: [0, 502, 503, 504],
    RETRY_DELAYS: [1000, 2000, 3000],

    /**
     * Fırlatılan hata (Error): message (kısa açıklama) + status, method, path, time ve details
     * (sunucunun "detail"i, istek, arka uç ve zaman — bkz. ui.Dialog.error).
     */
    request(method, path, body) {
      const promise = this.__request(method, path, body);
      if (method !== "GET") {
        const done = () => this.__writing.delete(promise);
        this.__writing.set(promise, ++this.__writeSeq);
        promise.then(done, done);
      }
      return promise;
    },

    /** Süren değiştiren istekler: söz → sıra numarası (bkz. writeMark, writesSince). */
    __writing: new Map(),
    __writeSeq: 0,

    /** Şu ana dek başlayan değiştiren isteklerin sıra numarası; writesSince'e verilir. */
    writeMark() {
      return this.__writeSeq;
    },

    /** writeMark()'tan beri başlamış ve süren değiştiren istekler (bkz. ui.BusyButton). @return {Promise[]} */
    writesSince(mark) {
      return [...this.__writing].filter(entry => entry[1] > mark).map(entry => entry[0]);
    },

    async __request(method, path, body) {
      if (this.__clientLocked && !this.LOCK_FREE_PATHS.test(path)) {
        // Kilit ekranı açıkken yoklamalar sunucuya hiç gitmez (zaten 423 alırlardı); hata Dialog.error'da gösterilmez.
        throw this.__error(method, path, 423, { locked: true, error: "Oturum kilitli." }, "", 0);
      }
      if (this.__sessionUserChanged) {
        // Başka kullanıcının çereziyle hiçbir istek gitmesin (sayfa yenileniyor); hata Dialog.error'da gösterilmez.
        throw this.__error(method, path, 409, { user_changed: true, error: "Oturum başka bir kullanıcıya geçti." }, "", 0);
      }
      const options = {
        method,
        credentials: "same-origin",
        headers: { "X-Requested-With": "ankamon" }
      };
      if (this.__sessionUser !== null) {
        options.headers["X-Ankamon-Ui-User"] = this.__sessionUser;
      }
      // Eklentiler isteğe ek başlık koyabilir (başlık nesnesini yerinde değiştirir); çekirdek başlığın
      // anlamını bilmez. Kayıtlı işleyici yoksa işlemsizdir. Eklenti yoksa da bu çağrı güvenlidir.
      ankamon.ext.Extensions.handle("api.headers", options.headers, method, path);
      // Son kullanıcı etkinliğinin yaşı: sunucu ekran zaman aşımını buna göre sayar (kullanıcı isteği 2026-11-27, io.UserActivity).
      ankamon.io.UserActivity.decorate(options.headers);
      if (body !== undefined) {
        options.headers["Content-Type"] = "application/json";
        options.body = JSON.stringify(body);
      }

      if (method !== "GET") {
        this.__prefetched.clear(); // veri değişiyor: önceden okunmuş yanıt eskidi
      }

      // Yalnız GET yeniden denenir: değiştiren istekler (POST/PUT/DELETE) iki kez uygulanmasın.
      const delays = method === "GET" ? this.RETRY_DELAYS : [];
      for (let attempt = 0; ; attempt++) {
        let response = null;
        let data = null;
        let text = "";
        try {
          response = await fetch("/api" + path, options);
          text = await response.text();
          try {
            data = text ? JSON.parse(text) : null;
          } catch (e) {
            data = null;
          }
        } catch (e) {
          response = null;
        }
        const offline = ankamon.io.Connection.isFailure(response, data);
        ankamon.io.Connection.report(offline);
        if (response && response.ok) {
          return data;
        }
        const status = response ? response.status : 0;
        if (attempt < delays.length && this.RETRY_STATUS.includes(status)) {
          await new Promise(resolve => setTimeout(resolve, delays[attempt]));
          continue;
        }
        const error = this.__error(method, path, status, data, text, attempt);
        error.offline = offline; // sunucuya ulaşılamadı: süren durumu io.Connection bildirir
        if (status === 401 && !path.startsWith("/auth/")) {
          // Veri: {revoked, message} — yönetici kapattıysa giriş ekranı nedeni gösterir (bkz. Application.__showLogin).
          qx.event.message.Bus.dispatchByName(this.UNAUTHORIZED, error.revoked ? { revoked: true, message: error.message } : null);
        }
        if (error.userChanged && !this.__sessionUserChanged) {
          this.__sessionUserChanged = true;
          qx.event.message.Bus.dispatchByName(this.USER_CHANGED, { username: (data && data.username) || "", message: error.message });
        }
        if (status === 423 && !this.LOCK_FREE_PATHS.test(path)) {
          // Oturum kilitli (menüden, başka sekmede ya da sunucu zaman aşımıyla — kullanıcı isteği 2026-11-27): kilit ekranı.
          qx.event.message.Bus.dispatchByName(this.LOCKED, data || {});
        }
        throw error;
      }
    },

    __error(method, path, status, data, text, retries) {
      const message = (data && data.error) || this.STATUS_TEXT[status] || `Sunucu hatası (${status}).`;
      const error = new Error(message);
      error.status = status;
      error.method = method;
      error.path = path;
      error.time = new Date();
      // 401 + revoked: oturumu bir yönetici kapattı (parola değişti, hesap kapatıldı/silindi) — ileti nedeni söyler.
      error.revoked = !!(data && data.revoked);
      // 423: oturum kilitli; data kilit bilgisi (bkz. Core\SessionLock). Kilit ekranı açılışta bunu kullanır.
      error.locked = status === 423 ? (data || { locked: true }) : null;
      // 409 + user_changed: bu sekmenin kullanıcısı çerezin sahibi değil; Application sekmeyi yeniden yükler (Dialog.error susar).
      error.userChanged = status === 409 && !!(data && data.user_changed);
      error.data = data;
      // 4xx: kullanıcıya yönelik, sunucunun kendi açıklaması yeterli. Diğerlerinde tanı ayrıntısı eklenir.
      if (status === 0 || status >= 500) {
        const lines = [];
        if (data && data.detail) {
          lines.push(data.detail);
        } else if (text && !data) {
          // JSON olmayan gövde (ör. vekilin HTML sayfası): etiketsiz ilk anlamlı metin.
          const plain = text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
          if (plain) {
            lines.push("Sunucu yanıtı: " + plain);
          }
        }
        lines.push(`İstek: ${method} /api${path}`);
        lines.push(`Durum: ${status || "bağlantı yok"}` + (retries ? ` (${retries} kez yeniden denendi)` : ""));
        if (data && data.upstream) {
          lines.push(`Arka uç: ${data.upstream}` + (data.upstream_status ? ` (${data.upstream_status})` : ""));
        }
        lines.push(`Zaman: ${ankamon.util.Format.dateTime(error.time.getTime())}`);
        error.details = lines;
      }
      return error;
    },

    /**
     * Ön yüklenen yanıtın kullanılabileceği süre (ms). Ön yükleme basış ile bırakış arasındaki 80–200 ms'yi kazanmak içindir;
     * önbellek değildir: yanıt bir kez kullanılır, bekleyen de bu süre sonunda sayılmaz.
     */
    PREFETCH_MS: 3000,
    /** adres → {promise, at}: istenmiş, henüz kimsenin almadığı yanıtlar (bkz. prefetch). */
    __prefetched: new Map(),
    /** Süren okuma istekleri: söz → sıra numarası (bkz. mark, pendingBetween). */
    __reading: new Map(),
    __readSeq: 0,

    __url(path, query) {
      const pairs = Object.entries(query || {}).filter(pair => pair[1] !== null && pair[1] !== undefined && pair[1] !== "");
      return path + (pairs.length ? "?" + new URLSearchParams(pairs).toString() : "");
    },

    get(path, query) {
      const url = this.__url(path, query);
      const early = this.__prefetched.get(url);
      this.__prefetched.delete(url);
      // Kullanıcı pencere sürüklerken yanıt bekler: onu ekrana yazan kod sürüklemeyi takıyordu (bkz. ui.DragUpdateHold).
      const promise = ankamon.ui.DragUpdateHold.settle(early && Date.now() - early.at < this.PREFETCH_MS ? early.promise : this.request("GET", url));
      const done = () => this.__reading.delete(promise);
      this.__reading.set(promise, ++this.__readSeq);
      promise.then(done, done);
      return promise;
    },

    /**
     * Birazdan istenecek okumayı şimdiden başlatır (kullanıcı isteği 2026-12-23: menü satırına basılınca, tıklama bitmeden —
     * bkz. ui.TazeNav, ui.Shell.navPrefetch). Aynı adresin ilk get() çağrısı bu yanıtı alır. Hata burada yutulur; get() ile
     * alan onu her zamanki gibi görür.
     */
    prefetch(path, query) {
      const url = this.__url(path, query);
      const early = this.__prefetched.get(url);
      if (this.__clientLocked || (early && Date.now() - early.at < this.PREFETCH_MS)) {
        return;
      }
      const promise = this.request("GET", url);
      promise.catch(() => this.__prefetched.delete(url));
      this.__prefetched.set(url, { promise, at: Date.now() });
    },

    /** Şu ana dek başlayan okumaların sıra numarası; pendingBetween'e verilir. */
    mark() {
      return this.__readSeq;
    },

    /** İki mark() arasında başlayıp hâlâ süren okumaların hepsi bitince çözülür (hatayla bitenler dahil). */
    pendingBetween(from, to) {
      return Promise.allSettled([...this.__reading].filter(entry => entry[1] > from && entry[1] <= to).map(entry => entry[0]));
    },

    post(path, body) {
      return this.request("POST", path, body || {});
    },

    patch(path, body) {
      return this.request("PATCH", path, body);
    },

    put(path, body) {
      return this.request("PUT", path, body);
    },

    /** @param body {Object?} toplu silme gibi durumlarda (ör. /device-sessions) gövdeyle kimlik listesi gönderilir. */
    del(path, body) {
      return this.request("DELETE", path, body);
    }
  }
});
