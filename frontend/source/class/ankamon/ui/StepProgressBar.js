/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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
 * Ara adımları yansıtan, yumuşak (animasyonlu) ilerleme çubuğu — Sağlık ▸ Denetle ▸ ② Tara ve SSH denetim raporu
 * (kullanıcı isteği 2026-11-26: çubuk yalnız biten cihaz sayısıyla kaba kaba ilerliyordu).
 *
 * Worker süren her cihazın o anki adımını job_targets.progress'e yazar ({i, n, text, kind?} — göç 066, bkz.
 * worker/ankamon/executor/target_steps.py); measure() toplamı cihaz × adım olarak hesaplar:
 *   - biten cihaz 1, sıradaki 0, süren cihaz i/n (tamamlanan adımlar) — "gerçek" değer (base);
 *   - süren cihazın tavanı (i + CREEP)/n — o adımın sonuna varmadan durur (ceil).
 * track(base, ceil) çubuğu requestAnimationFrame ile gerçeğe hızla kaydırır (sıçramaz); gerçeğe varınca adım uzun
 * sürerken tavana doğru gittikçe yavaşlayarak süzülür (canlılık), tavanı asla geçmez ve hiçbir zaman geri gitmez.
 * Hareket azaltma tercihinde (prefers-reduced-motion) süzülme yok, değer doğrudan yazılır.
 */
qx.Class.define("ankamon.ui.StepProgressBar", {
  extend: qx.ui.indicator.ProgressBar,

  construct() {
    super(0, 1);
    this.__shown = 0;
    this.__base = 0;
    this.__ceil = 0;
    this.__key = null;
    this.__raf = null;
    this.addListener("disappear", () => this.__stop());
  },

  statics: {
    /** Süren adımda tavanın adım içindeki payı (adımın sonuna değmesin). */
    CREEP: 0.85,
    /** Adım bildirmeyen süren hedefin tavanı (eski worker / henüz bağlanmamış). */
    UNKNOWN_CEIL: 0.35,
    /** Gerçeğe yetişme ve tavana süzülme zaman sabitleri (sn). */
    CATCH_UP_S: 0.35,
    CREEP_S: 7,

    /**
     * @param targets {Array} görev hedefleri ({status, progress?})
     * @return {Object} {base, ceil} (0..1), done, total, running (süren hedefler)
     */
    measure(targets) {
      const S = ankamon.ui.StepProgressBar;
      let base = 0;
      let ceil = 0;
      let done = 0;
      const running = [];
      (targets || []).forEach(t => {
        if (t.status === "queued") {
          return;
        }
        if (t.status !== "running") {
          base += 1;
          ceil += 1;
          done++;
          return;
        }
        running.push(t);
        const p = t.progress;
        if (p && p.n > 0) {
          const i = Math.max(0, Math.min(p.i, p.n - 1));
          base += i / p.n;
          ceil += (i + S.CREEP) / p.n;
        } else {
          ceil += S.UNKNOWN_CEIL;
        }
      });
      const total = Math.max(1, (targets || []).length);
      return { base: base / total, ceil: ceil / total, done, total: (targets || []).length, running };
    },

    /**
     * Birden çok görevin ortak ilerlemesi (ör. ② Tara: önce Tam SSH denetimi, ardından anlık yoklama — runner görevleri
     * sırayla çalıştırır). Her hedef `weight` kadar sayılır (uzun süren görevin cihazı daha ağır).
     * @param parts {Array} [{targets, weight}]
     * @return {Object} {base, ceil} (0..1)
     */
    combine(parts) {
      const S = ankamon.ui.StepProgressBar;
      let base = 0;
      let ceil = 0;
      let total = 0;
      parts.forEach(({ targets, weight }) => {
        const n = (targets || []).length * (weight || 1);
        const m = S.measure(targets);
        base += m.base * n;
        ceil += m.ceil * n;
        total += n;
      });
      return total ? { base: base / total, ceil: ceil / total } : { base: 0, ceil: 0 };
    },

    /**
     * Süren adımın metni: "Arge 2 — Çekirdek günlüğü taranıyor (6/11)"; birden çok cihaz sürüyorsa "· +2 cihaz".
     * @param running {Array} measure().running
     * @param kindLabel {Function?} anomali türü → ad (adım "kind" taşıyorsa)
     * @return {String} düz metin (boş: bilinen adım yok)
     */
    stepText(running, kindLabel) {
      const withStep = (running || []).filter(t => t.progress && t.progress.n > 0);
      if (!withStep.length) {
        return "";
      }
      const t = withStep[0];
      const p = t.progress;
      let text = p.text || "";
      if (p.kind) {
        text = ((kindLabel && kindLabel(p.kind)) || p.kind) + " yoklanıyor";
      }
      let s = `${t.device || ""} — ${text} (${Math.min(p.i + 1, p.n)}/${p.n})`;
      if (running.length > 1) {
        s += ` · +${running.length - 1} cihaz`;
      }
      return s;
    }
  },

  members: {
    __shown: 0,
    __base: 0,
    __ceil: 0,
    __key: null,
    __raf: null,
    __last: 0,

    /**
     * Yeni gerçek değer ve tavan (0..1). key değişirse (başka görev) çubuk sıfırdan başlar.
     * @param base {Number} gerçek ilerleme
     * @param ceil {Number} süzülme tavanı (≥ base)
     * @param key {var?} görev kimliği
     */
    track(base, ceil, key) {
      if (key !== undefined && key !== this.__key) {
        this.__key = key;
        this.__shown = 0;
        this.__base = 0;
        this.__ceil = 0;
      }
      // Hiçbir zaman geri gitmez: yeni değerler eskisinden küçükse eskisi kalır.
      this.__base = Math.max(this.__base, Math.min(1, base));
      this.__ceil = Math.max(this.__ceil, this.__base, Math.min(1, ceil));
      if (this.__reducedMotion()) {
        this.__shown = Math.max(this.__shown, this.__base);
        this.__paint();
        return;
      }
      this.__start();
    },

    __reducedMotion() {
      return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    },

    __start() {
      if (this.__raf !== null) {
        return;
      }
      this.__last = performance.now();
      const tick = now => {
        this.__raf = null;
        if (this.isDisposed()) {
          return;
        }
        const dt = Math.min(0.25, Math.max(0, (now - this.__last) / 1000));
        this.__last = now;
        const S = ankamon.ui.StepProgressBar;
        let shown = this.__shown;
        if (shown < this.__base) {
          // Gerçeğe yetiş: üstel yaklaşım + en az küçük bir hız (sonsuza dek sürünmesin).
          shown += Math.max((this.__base - shown) * (1 - Math.exp(-dt / S.CATCH_UP_S)), dt * 0.05);
          shown = Math.min(shown, this.__base);
        } else if (shown < this.__ceil) {
          // Süzül: tavana gittikçe yavaşlayarak yaklaşır, asla değmez.
          shown += (this.__ceil - shown) * (1 - Math.exp(-dt / S.CREEP_S));
        }
        this.__shown = Math.max(this.__shown, shown);
        this.__paint();
        if (this.__base - this.__shown > 1e-4 || this.__ceil - this.__shown > 1e-3) {
          this.__raf = window.requestAnimationFrame(tick);
        }
      };
      this.__raf = window.requestAnimationFrame(tick);
    },

    __stop() {
      if (this.__raf !== null) {
        window.cancelAnimationFrame(this.__raf);
        this.__raf = null;
      }
    },

    __paint() {
      this.set({ maximum: 1, value: this.__shown });
    },

    // overridden: üst sınıf yüzdeyi tamsayıya yuvarlar (160 px'lik çubukta 1,6 px'lik basamaklar) — kesirli yüzde.
    _changeProgress(value) {
      const bar = this.getChildControl("progress");
      const to = Math.round(Math.max(0, Math.min(1, value)) * 10000) / 100;
      const from = parseFloat(bar.getLayoutProperties().width);
      bar.setLayoutProperties({ width: to + "%" });
      if (to !== from) {
        this.fireDataEvent("change", to, from);
      }
      if (to === 100) {
        this.fireEvent("complete");
      }
    }
  },

  destruct() {
    this.__stop();
  }
});
