/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Çift tık koruması (masaüstü modu): simgeye, Başlat'a, görev düğmesine ya da pencerenin —, ▢, ✕ düğmelerine alışkanlıkla çift tıklayanın
 * ikinci tıkı yeni açılan pencerenin (ya da kapanınca altta kalanın) içine düşmesin: tahta satırı seçiliyor, ikinci pencere de kapanıyordu.
 *
 * Koruma yere bağlıdır: arm() çağrılınca son basılan noktanın NEAR px çevresine MS boyunca gelen basış yutulur; başka yere yapılan tık
 * hemen çalışır. Klavyeyle çalıştırılan işte devreye girmez.
 */
qx.Class.define("ankamon.ui.desktop.Shield", {
  type: "static",

  statics: {
    MS: 600,
    NEAR: 8,

    __installed: false,
    __last: null,
    __until: 0,
    /** Son basış yutuldu: aynı basışın kalan olayları (pointerup, click, dblclick) da yutulur. */
    __eat: false,

    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const onEvent = e => {
        if (e.type === "pointerdown") {
          const now = Date.now();
          this.__eat = e.button === 0 && now < this.__until && !!this.__last &&
            Math.abs(e.clientX - this.__last.x) <= this.NEAR && Math.abs(e.clientY - this.__last.y) <= this.NEAR;
          if (this.__eat) {
            this.__until = Math.max(this.__until, now + 350); // üçüncü tık da
          } else {
            this.__last = { x: e.clientX, y: e.clientY, at: now };
          }
        }
        // detail 0: klavyeyle üretilen tık
        if (this.__eat && !(e.type === "click" && e.detail === 0)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      };
      ["pointerdown", "mousedown", "touchstart", "pointerup", "mouseup", "touchend", "click", "dblclick"].forEach(type =>
        window.addEventListener(type, onEvent, { capture: true, passive: false }));
    },

    /** Az önceki basış bir işi başlattı: aynı noktaya hemen gelecek ikinci basış yutulur. */
    arm() {
      if (this.__last && Date.now() - this.__last.at < 1500) {
        this.__until = Date.now() + this.MS;
      }
    }
  }
});
