/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Masaüstü modunda hangi pencereye gerçekten bakılabiliyor (bakılmayan pencere sunucuyu yormaz — sunucu Raspberry Pi olabilir).
 *
 * qx'in isSeeable()'ı yalnız gizli bileşeni ayıklar; üstüne başka pencereler gelmiş pencere ona göre hâlâ görünürdür. Burada pencerenin
 * alanından seçilen noktalar üstteki pencerelerle karşılaştırılır; hiçbir noktası açıkta değilse «örtülü»dür. Sayfalar yenilenme hızını
 * rate() ile sorar (page.Base._autoRefresh); örtü kalkınca UNCOVERED yayılır, geciken yenileme hemen yapılır. Standart modda her sayfa
 * her zaman 1'dir (davranış değişmez).
 */
qx.Class.define("ankamon.ui.desktop.Cover", {
  type: "static",

  statics: {
    /** Örtülü bir pencere yeniden görünür oldu (ileti veriyolu; yük: pencere). */
    UNCOVERED: "ankamon.desktop.uncovered",
    /** Pencerelerin sırası, yeri ya da görünürlüğü değişti ve örtü yeniden hesaplandı. */
    CHANGED: "ankamon.desktop.coverChanged",
    /** Görünen ama öndeki olmayan pencerenin sayfası bu kadar kat seyrek yenilenir. */
    BACKGROUND_RATE: 3,
    /** Pencerenin alanında denenen nokta ızgarası (kenarlardan içeride). */
    GRID: 6,

    __timer: null,
    __covered: new Set(),

    /** Bileşeni taşıyan pencere (yoksa null). */
    windowOf(widget) {
      for (let w = widget; w; w = w.getLayoutParent()) {
        if (w instanceof qx.ui.window.Window) {
          return w;
        }
      }
      return null;
    },

    /** @return {Integer} yenilenme sıklığı böleni: 0 bakılmıyor, 1 olağan, 3 görünüyor ama önde değil */
    rate(widget) {
      if (!ankamon.ui.desktop.Mode.isDesktop()) {
        return 1;
      }
      const win = this.windowOf(widget);
      if (!win) {
        return 1;
      }
      return !win.isVisible() || this.__covered.has(win) ? 0 : win.isActive() ? 1 : this.BACKGROUND_RATE;
    },

    isCovered(win) {
      return this.__covered.has(win);
    },

    /** Bileşen öndeki pencerede mi (Standart modda ve penceresizken evet). */
    isFront(widget) {
      const win = ankamon.ui.desktop.Mode.isDesktop() ? this.windowOf(widget) : null;
      return !win || win.isActive();
    },

    /** Pencerelerden biri değişti: hesap kısa süre sonra bir kez yapılır (sürükleme, toplu işlem). */
    schedule() {
      clearTimeout(this.__timer);
      this.__timer = setTimeout(() => this.__compute(), 150);
    },

    reset() {
      clearTimeout(this.__timer);
      this.__covered = new Set();
    },

    __compute() {
      if (!ankamon.ui.desktop.Mode.isDesktop()) {
        return;
      }
      const wins = ankamon.ui.winfleet.WinFleetTracker.list().filter(w => w.isVisible() && w.getBounds());
      const rects = wins.map(w => {
        const b = w.getBounds();
        return { w, z: w.getZIndex() || 0, l: b.left, t: b.top, r: b.left + b.width, b: b.top + b.height };
      }).sort((x, y) => x.z - y.z);
      const area = ankamon.ui.winfleet.WinFleetTracker.workArea();
      const now = new Set();
      rects.forEach((rect, i) => {
        const above = rects.slice(i + 1);
        if (above.length && this.__hidden(rect, above, area)) {
          now.add(rect.w);
        }
      });
      const freed = [...this.__covered].filter(w => !now.has(w) && !w.isDisposed() && w.isVisible());
      this.__covered.forEach(w => !now.has(w) && !w.isDisposed() && w.getContentElement().removeClass("ankd-covered"));
      now.forEach(w => w.getContentElement().addClass("ankd-covered"));
      this.__covered = now;
      freed.forEach(w => qx.event.message.Bus.dispatchByName(this.UNCOVERED, w));
      qx.event.message.Bus.dispatchByName(this.CHANGED);
    },

    __hidden(rect, above, area) {
      const n = this.GRID;
      const l = Math.max(rect.l, area.left);
      const t = Math.max(rect.t, area.top);
      const w = Math.min(rect.r, area.left + area.width) - l;
      const h = Math.min(rect.b, area.top + area.height) - t;
      if (w <= 0 || h <= 0) {
        return true;
      }
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < n; k++) {
          const x = l + 8 + (w - 16) * i / (n - 1);
          const y = t + 8 + (h - 16) * k / (n - 1);
          if (!above.some(o => x >= o.l && x <= o.r && y >= o.t && y <= o.b)) {
            return false;
          }
        }
      }
      return true;
    }
  }
});
