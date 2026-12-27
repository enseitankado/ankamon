/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Menü satırlarını canlı sürükleyerek sıralama (kullanıcı isteği 2026-12-20): satır (açıksa altındakilerle birlikte) imleci
 * izler, kardeşleri sürüklerken yer açar; bırakınca sıra kalıcı olur. Esc vazgeçer. Dokunmatikte uzun basınca başlar, kısa
 * kaydırma menüyü kaydırır. Yerleşik ağaç (ui.Shell), kart menü (ui.TazeNav) ve grid'in
 * sütun seçicisi (ui.table.ColumnMenuSorter) aynı nesneyi kullanır.
 *
 * Sürüklerken belge yapısı değişmez, parçalar yalnız CSS transform ile kayar; sıra bırakınca host.commit'te değişir.
 */
qx.Class.define("ankamon.ui.NavSorter", {
  extend: qx.core.Object,

  /**
   * @param host {Map}
   *   scroller() → kaydırılan DOM öğesi; itemAt(target) → o DOM öğesindeki seçenek ya da null (sürüklenemez);
   *   siblings(item) → ekrandaki kardeşler, sırayla (item dahil); block(item) → seçeneğin satırı ve alt ağacı (DOM öğeleri);
   *   commit(item, target, after) → item, target'ın önüne/arkasına (dönünce ekran yeni sırada çizilmiş olmalı);
   *   done() → sürükleme bitti ya da vazgeçildi
   */
  construct(host) {
    super();
    this.__host = host;
    this.__onDown = e => this.__down(e);
    if (!document.getElementById("ankamon-nav-sorter-css")) {
      const style = document.createElement("style");
      style.id = "ankamon-nav-sorter-css";
      style.textContent = ".ank-nav-sorting *{cursor:grabbing!important}" +
        ".ank-nav-drag{z-index:1000!important;border-radius:8px;backdrop-filter:blur(8px);opacity:.96}" +
        ".ank-nav-drag:not(.on){background:rgba(127,127,127,.2)!important}";
      document.head.appendChild(style);
    }
  },

  destruct() {
    this.cancel();
    if (this.__el) {
      this.__el.removeEventListener("pointerdown", this.__onDown, true);
    }
  },

  statics: {
    /** Sürükleme eşiği (px), dokunmatikte uzun basma süresi ve yerleşme canlandırması (ms). */
    THRESHOLD: 6,
    HOLD_MS: 350,
    SETTLE_MS: 130
  },

  members: {
    __host: null,
    __el: null,
    __onDown: null,
    __drag: null,
    __endedAt: -1000,

    /** Dinlenecek DOM öğesi (satırların ortak kapsayıcısı). */
    attach(el) {
      this.__el = el;
      el.addEventListener("pointerdown", this.__onDown, true);
    },

    /** Satır şu an sürükleniyor ya da yerine oturuyor. */
    isActive() {
      return !!(this.__drag && this.__drag.blocks);
    },

    /** Az önce sürüklendi: bırakmanın ürettiği tıklama seçim sayılmamalı. */
    justDragged() {
      return this.isActive() || performance.now() - this.__endedAt < 60;
    },

    /** Sürüklemeyi sıra değiştirmeden bitirir (menü yeniden kurulacaksa). */
    cancel() {
      if (this.__drag) {
        this.__finish(false);
      }
    },

    __down(e) {
      if (e.button !== 0 || !e.isPrimary || this.__drag) {
        return;
      }
      const item = this.__host.itemAt(e.target);
      if (!item || this.__host.siblings(item).length < 2) {
        return;
      }
      const d = this.__drag = { item, id: e.pointerId, target: e.target, x: e.clientX, y: e.clientY, py: e.clientY, ready: e.pointerType !== "touch", off: [] };
      const on = (type, fn, options = true) => {
        document.addEventListener(type, fn, options);
        d.off.push(() => document.removeEventListener(type, fn, options));
      };
      if (!d.ready) {
        d.timer = setTimeout(() => { d.ready = true; }, this.constructor.HOLD_MS);
        // Uzun basıldıktan sonra tarayıcı kaydırmayı başlatmasın (pasif dinleyici engelleyemez).
        on("touchmove", ev => d.ready && ev.cancelable && ev.preventDefault(), { capture: true, passive: false });
      }
      on("pointermove", ev => ev.pointerId === d.id && this.__move(ev));
      on("pointerup", ev => ev.pointerId === d.id && this.__up());
      on("pointercancel", ev => ev.pointerId === d.id && this.__finish(false));
      on("contextmenu", ev => {
        if (d.blocks) {
          ev.preventDefault();
          ev.stopPropagation();
        } else {
          this.__finish(false); // uzun basma sağ menüyü açtı
        }
      });
      on("keydown", ev => {
        if (ev.key === "Escape" && d.blocks) {
          ev.preventDefault();
          ev.stopPropagation();
          this.__settle(false);
        }
      });
    },

    __move(e) {
      const d = this.__drag;
      if (d.settling) {
        return;
      }
      d.py = e.clientY;
      if (!d.blocks) {
        const far = Math.hypot(e.clientX - d.x, e.clientY - d.y);
        if (!d.ready) {
          if (far > 10) {
            this.__finish(false); // kısa dokunuş: kaydırma
          }
          return;
        }
        if (far < this.constructor.THRESHOLD || !this.__start()) {
          return;
        }
      }
      this.__layout();
    },

    /** Kardeşlerin yerlerini ölçer ve sürüklemeyi başlatır. @return {Boolean} */
    __start() {
      const d = this.__drag;
      const blocks = this.__host.siblings(d.item).map(item => {
        const els = this.__host.block(item).filter(el => el && el.getBoundingClientRect().height > 0);
        const rects = els.map(el => el.getBoundingClientRect());
        return { item, els, top: Math.min(...rects.map(r => r.top)), bottom: Math.max(...rects.map(r => r.bottom)) };
      }).filter(b => b.els.length);
      d.from = d.index = blocks.findIndex(b => b.item === d.item);
      if (d.from < 0 || blocks.length < 2) {
        this.__finish(false);
        return false;
      }
      d.blocks = blocks;
      const own = blocks[d.from];
      const next = blocks[d.from + 1];
      d.room = next ? next.top - own.top : own.bottom - blocks[d.from - 1].bottom;
      d.scroller = this.__host.scroller();
      d.scroll = d.scroller.scrollTop;
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      blocks.forEach(b => b.els.forEach(el => {
        el.style.transition = b === own || calm ? "none" : "transform .16s ease";
      }));
      own.els.forEach(el => el.classList.add("ank-nav-drag"));
      document.documentElement.classList.add("ank-nav-sorting");
      try {
        d.target.setPointerCapture(d.id); // sayfa iframe'inin (Mimari, Grafana) üstünde de izlensin
      } catch (e) {
        // öğe ayrılmış: belge dinleyicileri yeter
      }
      const tick = () => {
        if (this.__drag !== d || d.settling) {
          return;
        }
        this.__autoScroll();
        d.frame = requestAnimationFrame(tick);
      };
      d.frame = requestAnimationFrame(tick);
      return true;
    },

    /** İmleç menünün üst/alt kenarındayken menü kayar. */
    __autoScroll() {
      const d = this.__drag;
      const r = d.scroller.getBoundingClientRect();
      const edge = 28;
      const step = d.py < r.top + edge ? d.py - r.top - edge : d.py > r.bottom - edge ? d.py - r.bottom + edge : 0;
      if (step) {
        const before = d.scroller.scrollTop;
        d.scroller.scrollTop = before + Math.max(-12, Math.min(12, step / 3));
        if (d.scroller.scrollTop !== before) {
          this.__layout();
        }
      }
    },

    /** Sürüklenen parça imleçte, kardeşleri açılan yere göre. */
    __layout() {
      const d = this.__drag;
      const { blocks, from } = d;
      const own = blocks[from];
      const last = blocks[blocks.length - 1];
      const dy = Math.max(blocks[0].top - own.top, Math.min(last.bottom - own.bottom, d.py - d.y + d.scroller.scrollTop - d.scroll));
      let index = from;
      blocks.forEach((b, i) => {
        const middle = (b.top + b.bottom) / 2;
        if (i < from && own.top + dy < middle) {
          index = Math.min(index, i);
        } else if (i > from && own.bottom + dy > middle) {
          index = i;
        }
      });
      d.index = index;
      this.__shift(own, dy);
      blocks.forEach((b, i) => {
        if (i !== from) {
          this.__shift(b, i >= index && i < from ? d.room : i > from && i <= index ? -d.room : 0);
        }
      });
    },

    __shift(block, dy) {
      block.els.forEach(el => { el.style.transform = dy ? `translateY(${Math.round(dy)}px)` : ""; });
    },

    __up() {
      if (this.isActive()) {
        this.__settle(true);
      } else {
        this.__finish(false);
      }
    },

    /** Bırakıldı (keep) ya da vazgeçildi: parça yerine oturur, sonra sıra işlenir. */
    __settle(keep) {
      const d = this.__drag;
      if (d.settling) {
        return;
      }
      d.settling = true;
      const { blocks, from } = d;
      if (!keep) {
        d.index = from;
        blocks.forEach(b => this.__shift(b, 0));
      }
      const own = blocks[from];
      const to = blocks[d.index];
      own.els.forEach(el => { el.style.transition = `transform ${this.constructor.SETTLE_MS}ms ease`; });
      this.__shift(own, d.index < from ? to.top - own.top : to.bottom - own.bottom);
      d.timer = setTimeout(() => this.__finish(keep), this.constructor.SETTLE_MS);
      // Bırakmanın ürettiği tıklama satırı açmasın (Esc'te düğme henüz basılıdır: bırakılana dek).
      const swallow = e => {
        e.preventDefault();
        e.stopPropagation();
      };
      const release = () => setTimeout(() => window.removeEventListener("click", swallow, true), 50);
      window.addEventListener("click", swallow, true);
      if (keep) {
        release();
      } else {
        window.addEventListener("pointerup", release, { capture: true, once: true });
      }
    },

    __finish(keep) {
      const d = this.__drag;
      this.__drag = null;
      clearTimeout(d.timer);
      cancelAnimationFrame(d.frame);
      d.off.forEach(off => off());
      if (!d.blocks) {
        return;
      }
      this.__endedAt = performance.now();
      const target = d.blocks[d.index].item;
      if (keep && d.index !== d.from && !d.item.isDisposed() && !target.isDisposed()) {
        this.__host.commit(d.item, target, d.index > d.from);
      }
      d.blocks.forEach(b => b.els.forEach(el => {
        el.style.transition = "";
        el.style.transform = "";
        el.classList.remove("ank-nav-drag");
      }));
      document.documentElement.classList.remove("ank-nav-sorting");
      this.__host.done();
    }
  }
});
