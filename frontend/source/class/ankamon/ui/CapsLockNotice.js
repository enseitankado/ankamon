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
 * KALICI KURAL (kullanıcı isteği 2026-12-20): parola yazılan HER kutuda Caps Lock açıksa uyarı gösterilir — giriş ekranı, kilit
 * ekranı, istemcide oturum açma, cihaz/yönetici/profil parolaları, eklentilerin gizli alanları ve sonradan eklenecekler dahil.
 *
 * Kutulara tek tek bağlanmaz: belge düzeyinde dinler, odaklanan öğe parola kutusuysa (type="password" ya da ui.PasswordSavePolicy'nin
 * CSS ile maskelediği metin kutusu) uyarıyı kutunun altında gösterir. Yeni özellikte yapılacak bir şey yoktur: qx PasswordField,
 * ham <input type="password"> ve aynı kökenli iframe'lerdeki kutular (yüklenen her iframe'e kendiliğinden bağlanır) kapsanır.
 * Yalnız arayüzün dışında, kendi başına açılan bir HTML sayfasına parola kutusu konursa o sayfaya ayrıca eklenmelidir
 * (örnek: backend Api\EnrollApi::textForm, destek eklentisinin sablon.blade.php'si).
 *
 * Tarayıcı Caps Lock durumunu yalnız klavye/fare olaylarında bildirir; son olaydaki durum saklanır ki kutuya tıklanır tıklanmaz,
 * tek harf yazılmadan uyarı çıksın. Application.main → install() bir kez.
 */
qx.Class.define("ankamon.ui.CapsLockNotice", {
  type: "static",

  statics: {
    TEXT: "⇪ Caps Lock açık: harfler büyük yazılıyor",

    __on: false,
    __field: null,
    __bubble: null,
    __timer: null,
    __seen: null,

    install() {
      if (!this.__seen) {
        this.__seen = new WeakSet();
        this.__attach(document);
      }
    },

    /** Belgeyi ve içindeki (şimdiki, sonradan yüklenecek) aynı kökenli iframe'leri dinler. */
    __attach(doc) {
      if (!doc || this.__seen.has(doc)) {
        return;
      }
      this.__seen.add(doc);
      const track = e => this.__track(e);
      ["keydown", "keyup", "pointerdown", "pointermove"].forEach(type => doc.addEventListener(type, track, { capture: true, passive: true }));
      doc.addEventListener("focusin", e => this.__focus(this.__target(e)), true);
      doc.addEventListener("focusout", () => this.__focus(null), true);
      // "load" kabarcıklanmaz ama yakalama aşamasında görülür: hangi bileşen açarsa açsın her iframe buradan geçer.
      doc.addEventListener("load", e => this.__attachFrame(e.target), true);
      Array.from(doc.querySelectorAll("iframe")).forEach(frame => this.__attachFrame(frame));
      if (this.__isPassword(doc.activeElement)) {
        this.__focus(doc.activeElement);
      }
    },

    __attachFrame(el) {
      if (el && el.tagName === "IFRAME") {
        try {
          this.__attach(el.contentDocument);
        } catch (e) {
          // başka kökenin sayfası: erişilemez
        }
      }
    },

    __target(e) {
      return e.composedPath ? e.composedPath()[0] : e.target;
    },

    __isPassword(el) {
      if (!el || el.tagName !== "INPUT" || el.readOnly || el.disabled) {
        return false;
      }
      if (el.type === "password") {
        return true;
      }
      const mask = el.ownerDocument.defaultView.getComputedStyle(el).getPropertyValue("-webkit-text-security");
      return !!mask && mask !== "none";
    },

    __track(e) {
      if (typeof e.getModifierState !== "function") {
        return;
      }
      const on = e.getModifierState("CapsLock");
      if (on !== this.__on) {
        this.__on = on;
        this.__sync();
      }
    },

    __focus(el) {
      this.__field = this.__isPassword(el) ? el : null;
      this.__sync();
    },

    __sync() {
      const show = this.__on && !!this.__field;
      if (!show) {
        clearInterval(this.__timer);
        this.__timer = null;
        if (this.__bubble) {
          this.__bubble.remove();
          this.__bubble = null;
        }
        return;
      }
      if (this.__bubble && this.__bubble.ownerDocument !== this.__field.ownerDocument) {
        this.__bubble.remove();
        this.__bubble = null;
      }
      if (!this.__bubble) {
        this.__bubble = this.__create(this.__field.ownerDocument);
      }
      this.__place();
      if (!this.__timer) {
        // Kutu odaktayken pencere taşınabilir, içerik kayabilir ya da kutu kaldırılabilir (odak olayı gelmeden).
        this.__timer = setInterval(() => this.__place(), 150);
      }
    },

    __create(doc) {
      const el = doc.createElement("div");
      el.className = "ankamon-capslock";
      el.setAttribute("role", "status");
      el.textContent = this.TEXT;
      // Renkler bilerek temadan bağımsız: açık ve koyu temaların hepsinde okunur bir uyarı. Tıklamayı kutunun altındakine bırakır.
      Object.assign(el.style, {
        position: "fixed", inset: "auto", margin: "0", padding: "3px 8px", border: "1px solid #b45309", borderRadius: "5px",
        background: "#fef3c7", color: "#78350f", font: "600 12px/1.35 system-ui, 'Segoe UI', sans-serif", whiteSpace: "nowrap",
        boxShadow: "0 2px 8px rgba(0,0,0,.25)", pointerEvents: "none", overflow: "visible", zIndex: "2147483647"
      });
      doc.body.appendChild(el);
      // Üst katman: tam ekran öğenin ve <dialog>'un da üzerinde kalır; desteklemeyen tarayıcıda z-index yeter.
      if (typeof el.showPopover === "function") {
        el.setAttribute("popover", "manual");
        el.showPopover();
      }
      return el;
    },

    __place() {
      const field = this.__field;
      const rect = field && field.isConnected ? field.getBoundingClientRect() : null;
      if (!rect || (!rect.width && !rect.height)) {
        this.__focus(null);
        return;
      }
      const win = field.ownerDocument.defaultView;
      const box = this.__bubble.getBoundingClientRect();
      const below = rect.bottom + 4;
      const top = below + box.height > win.innerHeight ? rect.top - box.height - 4 : below;
      const left = Math.max(4, Math.min(rect.left, win.innerWidth - box.width - 4));
      this.__bubble.style.top = `${Math.round(top)}px`;
      this.__bubble.style.left = `${Math.round(left)}px`;
    }
  }
});
