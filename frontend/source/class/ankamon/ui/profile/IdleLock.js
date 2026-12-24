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
 * Oturum kilidi denetleyicisi (kullanıcı isteği 2026-11-27): «Oturumu kilitle», ekran zaman aşımı sayacı ve kilit ekranı.
 *
 *  - Boşta sayacı: son fare/klavye/dokunma etkinliğinden (io.UserActivity) kullanıcının seçtiği süre (/auth/me idle_lock_minutes,
 *    0 = kapalı; Profil ▸ Güvenlik) geçince POST /auth/lock {reason: "idle"} ve kilit ekranı. Sunucu aynı ölçütü kendisi de
 *    uygular (Core\SessionLock, süre + 60 sn) — sayaç durdurulsa da oturum sunucuda kilitlenir.
 *  - Kullanıcı etkinken 30 sn'de bir hafif bir yoklama (GET /auth/lock) gider: sayfa hiçbir istek atmasa bile sunucu kullanıcının
 *    çalıştığını bilsin (her istek etkinlik yaşını başlıkla taşır).
 *  - Sunucudan 423 gelirse (başka sekmede kilitlendi, sunucu zaman aşımı) io.Api LOCKED yayınlar → kilit ekranı.
 *  - Sayfa yenilenince kilit sürer: /auth/me 423 döner, Application.__start kilit ekranını açılış kipinde gösterir (bootLocked).
 */
qx.Class.define("ankamon.ui.profile.IdleLock", {
  type: "static",

  statics: {
    CHECK_MS: 5000,
    HEARTBEAT_MS: 30000,
    __minutes: 0,
    __timer: null,
    __lastBeat: 0,
    __screen: null,
    __installed: false,
    __running: false,
    __onClosed: null,
    __onUnlocked: null,

    /** Application.main: 423 bildirimini dinler, etkinlik izlemeyi kurar. @param onClosed {Function} oturum kapandı (veri {revoked,message}|null) */
    install(onClosed) {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      this.__onClosed = onClosed;
      ankamon.io.UserActivity.install();
      qx.event.message.Bus.subscribe(ankamon.io.Api.LOCKED, msg => {
        if (this.__running || this.__onUnlocked) {
          this.show(msg.getData());
        }
      });
    },

    /** Arayüz kuruldu: sayacı başlatır. @param user {Map} /auth/me */
    start(user) {
      this.__minutes = Number(user && user.idle_lock_minutes) || 0;
      this.__running = true;
      this.__lastBeat = Date.now();
      if (!this.__timer) {
        this.__timer = new qx.event.Timer(this.CHECK_MS);
        this.__timer.addListener("interval", this.__tick, this);
      }
      this.__timer.start();
    },

    /** Giriş ekranına dönüldü: sayaç durur, kilit ekranı kalkar. */
    stop() {
      this.__running = false;
      this.__onUnlocked = null;
      if (this.__timer) {
        this.__timer.stop();
      }
      if (this.__screen) {
        this.__screen.dismiss();
      }
    },

    /** Profil penceresinde süre değişti (dakika; 0 = kapalı). */
    setMinutes(minutes) {
      this.__minutes = Number(minutes) || 0;
    },

    getMinutes() {
      return this.__minutes;
    },

    isLocked() {
      return !!(this.__screen && this.__screen.getLayoutParent());
    },

    /** Kilitliyken pencerelerin sahibi kilit ekranıdır (ESC arkadaki pencereleri kapatmasın — ui.WindowEscClose); değilse null. */
    windowRoot() {
      return this.isLocked() ? this.__screen.getDesktop() : null;
    },

    /** Kullanıcı menüsü ▸ Oturumu kilitle / boşta sayacı. @param reason {String} manual | idle */
    async lock(reason) {
      if (this.isLocked()) {
        return;
      }
      let info = null;
      try {
        await ankamon.io.Api.post("/auth/lock", { reason: reason || "manual" });
        info = await ankamon.io.Api.get("/auth/lock");
      } catch (e) {
        if (e.status === 401) {
          this.__closed(e.revoked ? { revoked: true, message: e.message } : null);
          return;
        }
        // Ağ hatası: ekran yine kilitlenir; sunucu kilidi sayaç/zaman aşımıyla gelir.
      }
      this.show(info || { reason: reason || "manual" });
    },

    /** Kilit ekranını gösterir (sunucunun kilit bilgisiyle). */
    show(info) {
      if (!this.__screen) {
        this.__screen = new ankamon.ui.profile.LockScreen();
        this.__screen.addListener("unlocked", () => {
          this.__restoreWindows();
          const after = this.__onUnlocked;
          this.__onUnlocked = null;
          if (after) {
            after();
          }
        });
        this.__screen.addListener("closed", e => this.__closed(e.getData()));
      }
      this.__hideWindows();
      this.__screen.open(info);
    },

    /** Kilitlenirken gizlenen pencereler; kilit açılınca geri gelir (bkz. __hideWindows). */
    __hiddenWindows: null,

    /**
     * Kilitlenince açık pencereler gizlenir (kullanıcı isteği 2026-12-24): kilit ekranının üstünde kalan (en öne alınmış,
     * modal) pencereler kilidi delmesin; kilit açılınca aynı yerlerinde yeniden görünür. Oturum kilit ekranından kapanırsa
     * giriş ekranı onları kapatır (Application.__showLogin).
     */
    __hideWindows() {
      const root = qx.core.Init.getApplication().getRoot();
      const shown = root.getChildren().filter(w => w instanceof qx.ui.window.Window && w.isVisible());
      shown.forEach(w => w.hide());
      this.__hiddenWindows = (this.__hiddenWindows || []).concat(shown);
    },

    __restoreWindows() {
      const list = this.__hiddenWindows || [];
      this.__hiddenWindows = null;
      list.filter(w => !w.isDisposed() && w.getLayoutParent()).forEach(w => w.show());
    },

    /**
     * Sayfa kilitli oturumla açıldı (/auth/me 423): arayüz kurulmadan kilit ekranı; kilit açılınca onUnlocked (arayüzü kurar).
     */
    bootLocked(info, onUnlocked) {
      this.__onUnlocked = onUnlocked;
      this.show(info);
    },

    __closed(notice) {
      this.stop();
      if (this.__onClosed) {
        this.__onClosed(notice);
      }
    },

    __tick() {
      if (!this.__running || this.isLocked()) {
        return;
      }
      const age = ankamon.io.UserActivity.age();
      if (this.__minutes > 0 && age >= this.__minutes * 60000) {
        this.lock("idle");
        return;
      }
      if (age < this.HEARTBEAT_MS && Date.now() - this.__lastBeat >= this.HEARTBEAT_MS) {
        this.__lastBeat = Date.now();
        ankamon.io.Api.get("/auth/lock").then(state => {
          if (state && state.locked) {
            this.show(state);
          }
        }).catch(() => null);
      }
    }
  }
});
