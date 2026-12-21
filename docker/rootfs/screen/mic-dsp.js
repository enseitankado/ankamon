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

/*
 * Mikrofon penceresinin ses işleme zinciri (bkz. mic.html). Gelen ham ses (tek kanal, Float32, -1…1) parça parça işlenir; aynı
 * zincir kayıttaki seçime de uygulanır. AudioWorklet yalnız https'te var, Ankamon yerel ağda http ile de açılır: işlemler bu
 * yüzden tarayıcının ses motorunda değil burada yapılır. Sıra: giriş kazancı → kesme filtreleri → şebeke uğultusu → gürültü
 * azaltma → gürültü kapısı → ekolayzır → sıkıştırıcı → çıkış kazancı → sınırlayıcı.
 */
(function (root) {
  "use strict";
  const db = v => Math.pow(10, v / 20);
  const EQ_BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const EQ_PRESETS = {
    "Düz": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    "Konuşma netliği": [-12, -9, -4, -2, 0, 2, 5, 5, 2, -2],
    "Uzaktaki konuşma": [-18, -12, -6, 0, 3, 6, 9, 8, 3, -4],
    "Telefon": [-18, -18, -12, -2, 3, 4, 4, 0, -14, -18],
    "Sıcak ses": [0, 2, 4, 3, 1, 0, -1, -1, 0, 0],
    "Bas güçlendirme": [8, 7, 5, 2, 0, 0, 0, 0, 0, 0],
    "Tiz güçlendirme": [0, 0, 0, 0, 0, 1, 3, 5, 7, 8],
    "Uğultu azaltma": [-18, -15, -9, -3, 0, 0, 0, 0, 0, 0]
  };
  const DEFAULTS = {
    inGain: 0, hp: false, hpFreq: 100, lp: false, lpFreq: 8000, hum: false,
    nr: false, nrAmount: 12, gate: false, gateDb: -50, gateRelease: 200,
    eq: true, eqGains: EQ_BANDS.map(() => 0),
    comp: false, compDb: -24, compRatio: 4, compMakeup: 6, outGain: 0, limit: true
  };

  /** İkinci derece süzgeç (RBJ katsayıları). */
  class Biquad {
    constructor() { this.x1 = this.x2 = this.y1 = this.y2 = 0; this.set("off"); }
    set(type, f, q, gain, rate) {
      let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
      if (type !== "off") {
        const w = 2 * Math.PI * Math.min(f, rate * 0.49) / rate, c = Math.cos(w), al = Math.sin(w) / (2 * q);
        if (type === "hp") { b0 = b2 = (1 + c) / 2; b1 = -(1 + c); }
        if (type === "lp") { b0 = b2 = (1 - c) / 2; b1 = 1 - c; }
        if (type === "notch") { b0 = b2 = 1; b1 = -2 * c; }
        a0 = 1 + al; a1 = -2 * c; a2 = 1 - al;
        if (type === "peak") {
          const A = Math.pow(10, gain / 40);
          b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a2 = 1 - al / A;
        }
      }
      this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
      return this;
    }
    run(s) {
      const { b0, b1, b2, a1, a2 } = this;
      let { x1, x2, y1, y2 } = this;
      for (let i = 0; i < s.length; i++) {
        const x = s[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = x; y2 = y1; y1 = y; s[i] = y;
      }
      this.x1 = x1; this.x2 = x2;
      this.y1 = Math.abs(y1) < 1e-20 ? 0 : y1; this.y2 = Math.abs(y2) < 1e-20 ? 0 : y2;
    }
    /** f frekansındaki kazanç (dB) — ekolayzır eğrisi için. */
    gainAt(f, rate) {
      const w = 2 * Math.PI * f / rate, c = Math.cos(w), s = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
      const nr = this.b0 + this.b1 * c + this.b2 * c2, ni = this.b1 * s + this.b2 * s2;
      const dr = 1 + this.a1 * c + this.a2 * c2, di = this.a1 * s + this.a2 * s2;
      return 10 * Math.log10(Math.max(1e-12, (nr * nr + ni * ni) / (dr * dr + di * di)));
    }
  }

  /** Yerinde karmaşık FFT (n ikinin kuvveti). */
  class FFT {
    constructor(n) {
      this.n = n;
      this.cos = new Float64Array(n / 2); this.sin = new Float64Array(n / 2); this.rev = new Uint32Array(n);
      for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos(2 * Math.PI * i / n); this.sin[i] = Math.sin(2 * Math.PI * i / n); }
      const bits = Math.log2(n);
      for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); this.rev[i] = r; }
    }
    run(re, im, inverse) {
      const n = this.n;
      for (let i = 0; i < n; i++) {
        const j = this.rev[i];
        if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
      }
      for (let size = 2; size <= n; size *= 2) {
        const half = size / 2, step = n / size;
        for (let i = 0; i < n; i += size) {
          for (let k = 0; k < half; k++) {
            const wr = this.cos[k * step], wi = inverse ? this.sin[k * step] : -this.sin[k * step];
            const a = i + k, b = a + half, tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
            re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          }
        }
      }
      if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
    }
  }

  /** Güç tayfı (dB, 0 = tam ölçek sinüs): Hann pencereli n örnek → n/2 değer. */
  class Spectrum {
    constructor(n) {
      this.n = n; this.fft = new FFT(n); this.re = new Float64Array(n); this.im = new Float64Array(n); this.out = new Float32Array(n / 2);
      this.win = Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n));
    }
    run(at) {
      for (let i = 0; i < this.n; i++) { this.re[i] = at(i) * this.win[i]; this.im[i] = 0; }
      this.fft.run(this.re, this.im);
      for (let i = 0; i < this.out.length; i++) this.out[i] = 20 * Math.log10(Math.hypot(this.re[i], this.im[i]) * 4 / this.n + 1e-9);
      return this.out;
    }
  }

  /** Tayf çıkarımıyla gürültü azaltma: önce yalnız gürültüden profil öğrenilir, sonra profile yakın bantlar kısılır. */
  class NoiseReducer {
    constructor() {
      this.N = 1024; this.H = 256;
      this.fft = new FFT(this.N);
      this.win = Float64Array.from({ length: this.N }, (_, i) => Math.sin(Math.PI * (i + 0.5) / this.N));
      this.profile = null; this.learn = null;
      this.reset();
    }
    reset() {
      this.inBuf = new Float64Array(this.N); this.outBuf = new Float64Array(this.N); this.pos = 0;
      this.gain = new Float64Array(this.N / 2 + 1).fill(1);
      this.re = new Float64Array(this.N); this.im = new Float64Array(this.N);
      this.ready = new Float64Array(this.H);
    }
    /** Bundan sonraki `seconds` saniye gürültü sayılır; bitince done() çağrılır. */
    startLearn(seconds, rate, done) {
      this.learn = { sum: new Float64Array(this.N / 2 + 1), count: 0, need: Math.max(4, Math.round(seconds * rate / this.H)), done };
    }
    frame(amount) {
      const { N, H, re, im, win } = this, half = N / 2;
      for (let i = 0; i < N; i++) { re[i] = this.inBuf[i] * win[i]; im[i] = 0; }
      this.fft.run(re, im);
      if (this.learn) {
        const L = this.learn;
        for (let k = 0; k <= half; k++) L.sum[k] += Math.hypot(re[k], im[k]);
        if (++L.count >= L.need) {
          this.profile = L.sum.map(v => v / L.count);
          this.learn = null;
          if (L.done) L.done();
        }
      }
      if (amount > 0 && this.profile) {
        const floor = db(-amount);
        for (let k = 0; k <= half; k++) {
          const m = Math.hypot(re[k], im[k]), g = Math.max(floor, 1 - 2.2 * this.profile[k] / (m + 1e-12));
          this.gain[k] = g > this.gain[k] ? g * 0.7 + this.gain[k] * 0.3 : g * 0.25 + this.gain[k] * 0.75;   // çınlamayı yumuşatır
        }
        for (let k = 0; k <= half; k++) {
          const g = (this.gain[Math.max(0, k - 1)] + this.gain[k] * 2 + this.gain[Math.min(half, k + 1)]) / 4;
          re[k] *= g; im[k] *= g;
          if (k && k < half) { re[N - k] *= g; im[N - k] *= g; }
        }
      }
      this.fft.run(re, im, true);
      for (let i = 0; i < N; i++) this.outBuf[i] += re[i] * win[i] / 2;      // sin² pencere, %75 örtüşme: toplam 2
      this.ready.set(this.outBuf.subarray(0, H));
      this.outBuf.copyWithin(0, H); this.outBuf.fill(0, N - H);
      this.inBuf.copyWithin(0, H);
    }
    /** Gecikme N örnek (≈21 ms). apply kapalıyken yalnız öğrenir, ses değişmeden geçer. */
    run(s, amount, apply) {
      if (!apply && !this.learn) return;
      for (let i = 0; i < s.length; i++) {
        this.inBuf[this.N - this.H + this.pos] = s[i];
        if (apply) s[i] = this.ready[this.pos];
        if (++this.pos === this.H) { this.pos = 0; this.frame(apply ? amount : 0); }
      }
    }
  }

  class Chain {
    constructor(rate, settings) {
      this.rate = rate;
      this.hp = [new Biquad(), new Biquad()]; this.lp = [new Biquad(), new Biquad()];
      this.hum = [50, 100, 150, 200].map(() => new Biquad());
      this.eq = EQ_BANDS.map(() => new Biquad());
      this.nr = new NoiseReducer();
      this.env = 0; this.gateGain = 1; this.hold = 0; this.compDbNow = 0; this.limGain = 1;
      this.reduction = 0; this.gateOpen = true;
      this.set(settings || {});
    }
    set(patch) {
      const s = this.s = Object.assign({}, DEFAULTS, this.s, patch), r = this.rate;
      this.hp.forEach((f, i) => f.set("hp", s.hpFreq, [0.541, 1.307][i], 0, r));
      this.lp.forEach((f, i) => f.set("lp", s.lpFreq, [0.541, 1.307][i], 0, r));
      this.hum.forEach((f, i) => f.set("notch", 50 * (i + 1), 12 * (i + 1), 0, r));
      this.eq.forEach((f, i) => f.set(s.eqGains[i] ? "peak" : "off", EQ_BANDS[i], 1.41, s.eqGains[i], r));
      return this;
    }
    /** Kesme filtreleri ve ekolayzırın f'deki toplam etkisi (dB). */
    responseAt(f) {
      const s = this.s, sum = l => l.reduce((t, b) => t + b.gainAt(f, this.rate), 0);
      return (s.hp ? sum(this.hp) : 0) + (s.lp ? sum(this.lp) : 0) + (s.hum ? sum(this.hum) : 0) + (s.eq ? sum(this.eq) : 0);
    }
    /** Parçayı yerinde işler. */
    run(x) {
      const s = this.s, rate = this.rate, n = x.length;
      const scale = g => { if (g !== 1) for (let i = 0; i < n; i++) x[i] *= g; };
      scale(db(s.inGain));
      if (s.hp) this.hp.forEach(f => f.run(x));
      if (s.lp) this.lp.forEach(f => f.run(x));
      if (s.hum) this.hum.forEach(f => f.run(x));
      this.nr.run(x, s.nrAmount, s.nr && !!this.nr.profile);
      if (s.gate) {
        const open = db(s.gateDb), close = db(s.gateDb - 4), fall = Math.exp(-1 / (0.02 * rate));
        const up = 1 - Math.exp(-1 / (0.003 * rate)), down = 1 - Math.exp(-1 / (Math.max(10, s.gateRelease) / 3000 * rate));
        for (let i = 0; i < n; i++) {
          this.env = Math.max(Math.abs(x[i]), this.env * fall);
          if (this.env > open) this.hold = 0.12 * rate; else if (this.env < close && this.hold > 0) this.hold--;
          const target = this.hold > 0 ? 1 : 0;
          this.gateGain += (target - this.gateGain) * (target ? up : down);
          x[i] *= this.gateGain;
        }
        this.gateOpen = this.hold > 0;
      } else { this.gateOpen = true; }
      if (s.eq) this.eq.forEach((f, i) => { if (s.eqGains[i]) f.run(x); });
      this.reduction = 0;
      if (s.comp) {
        const at = 1 - Math.exp(-1 / (0.005 * rate)), rel = 1 - Math.exp(-1 / (0.15 * rate)), slope = 1 - 1 / s.compRatio, mk = db(s.compMakeup);
        for (let i = 0; i < n; i++) {
          const over = 20 * Math.log10(Math.abs(x[i]) + 1e-9) - s.compDb, want = over > 0 ? over * slope : 0;
          this.compDbNow += (want - this.compDbNow) * (want > this.compDbNow ? at : rel);
          if (this.compDbNow > this.reduction) this.reduction = this.compDbNow;
          x[i] *= Math.exp(-this.compDbNow * 0.11512925464970229) * mk;
        }
      }
      scale(db(s.outGain));
      if (s.limit) {
        const rel = 1 - Math.exp(-1 / (0.08 * rate)), top = 0.891;      // −1 dBFS
        for (let i = 0; i < n; i++) {
          const need = Math.abs(x[i]) > top ? top / Math.abs(x[i]) : 1;
          this.limGain = need < this.limGain ? need : Math.min(need, this.limGain + (1 - this.limGain) * rel);
          x[i] *= this.limGain;
        }
      } else {
        for (let i = 0; i < n; i++) x[i] = Math.max(-1, Math.min(1, x[i]));
      }
      return x;
    }
  }

  /** 16 bit PCM WAV dosyası. */
  function wav(pcm, rate) {
    const v = new DataView(new ArrayBuffer(44));
    const text = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
    text(0, "RIFF"); v.setUint32(4, 36 + pcm.length * 2, true); text(8, "WAVEfmt "); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, "data"); v.setUint32(40, pcm.length * 2, true);
    return [v.buffer, pcm];
  }

  const api = { EQ_BANDS, EQ_PRESETS, DEFAULTS, Biquad, FFT, Spectrum, NoiseReducer, Chain, wav, db };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.MicDsp = api;
})(typeof self !== "undefined" ? self : globalThis);
