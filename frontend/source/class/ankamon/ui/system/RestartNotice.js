/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
 * Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com> — https://github.com/enseitankado/ankamon
 * Bu dosya AGPL-3.0-or-later ile lisanslıdır (bkz. LICENSE).
 */

/**
 * «Ankamon birazdan yeniden başlayacak» uyarısı (kullanıcı isteği 2026-12-12): eklenti ekleme/silme ya da güncelleme imajı
 * yeniden derleyip konteyneri yeniden başlatırken, işlemi başlatan DIŞINDAKİ bağlı kullanıcılara gösterilir. Alt çubuk
 * /system/stats'ın "restart_notice" alanını (bkz. backend Core\UpdateControl::restartNotice) her saniye take()'e verir:
 * {in: yeniden başlamaya kalan sn}. Süre dolunca sunucu kapanır; sunucu geri gelince sayfa yeniden yüklenir (yeni arayüz sürümü).
 */
qx.Class.define("ankamon.ui.system.RestartNotice", {
  type: "static",

  statics: {
    /** Sunucu kapanmadan geçen bekleme üst sınırı (sn): kapanma hiç görülmezse de yeniden bağlanma denenir. */
    DOWN_WAIT_MS: 60000,

    __win: null,
    __label: null,
    __timer: null,
    __left: null,
    __at: 0,
    __expired: false,
    __sawDown: false,
    __expiredAt: 0,
    __busy: false,

    /** @param n {Map|null} {in} */
    take(n) {
      if (!n) {
        return;
      }
      this.__left = n.in;
      this.__at = Date.now();
      if (!this.__win) {
        this.__open();
      }
    },

    /** Planlı yeniden başlatma penceresi açık mı (bağlantı kopması ayrıca bildirilmez — bkz. io.Connection). */
    isOpen() {
      return !!this.__win;
    },

    __open() {
      const D = ankamon.ui.Dialog;
      const win = D.window("Ankamon yeniden başlayacak", 400);
      win.set({ modal: true, showMinimize: false, showClose: false, allowClose: false });
      this.__label = new qx.ui.basic.Label("").set({ rich: true, wrap: true, allowGrowX: true });
      win.add(this.__label);
      this.__win = win;
      this.__expired = false;
      this.__sawDown = false;
      this.__timer = new qx.event.Timer(500);
      this.__timer.addListener("interval", () => this.__tick());
      this.__timer.start();
      this.__render();
      win.open();
    },

    __remaining() {
      return Math.max(0, this.__left - (Date.now() - this.__at) / 1000);
    },

    async __tick() {
      if (this.__remaining() > 0) {
        this.__render();
        return;
      }
      if (!this.__expired) {
        this.__expired = true;
        this.__expiredAt = Date.now();
      }
      this.__render();
      // Sunucu kapanmasını, sonra yeniden açılmasını bekler: açılınca sayfa yeni sürümle yeniden yüklenir.
      if (this.__busy) {
        return;
      }
      this.__busy = true;
      try {
        let up = false;
        try {
          const r = await fetch("/api/system/stats", { cache: "no-store", credentials: "same-origin" });
          up = r.status < 500 && r.status !== 0;
        } catch (e) {
          up = false;
        }
        if (!up) {
          this.__sawDown = true;
        } else if (this.__sawDown || Date.now() - this.__expiredAt > this.DOWN_WAIT_MS) {
          ankamon.ui.desktop.Mode.reload();
        }
      } finally {
        this.__busy = false;
      }
    },

    __render() {
      if (!this.__label) {
        return;
      }
      const left = Math.ceil(this.__remaining());
      const head = this.__expired
        ? '<div style="font-size:15px"><b>Ankamon yeniden başlıyor…</b></div>'
        : `<div style="font-size:15px"><b>Ankamon ${left} sn içinde yeniden başlayacak.</b></div>`;
      this.__label.setValue(
        head +
        '<div style="margin-top:8px;opacity:.85">Bir yönetici eklenti değişikliği/güncelleme uyguluyor. ' +
        "Yarım kalan işlemlerinizi tamamlayın; sunucu açılınca bu sayfa kendiliğinden yeniden bağlanır " +
        "(birkaç dakika sürebilir).</div>"
      );
    }
  }
});
