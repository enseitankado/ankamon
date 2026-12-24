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

/**
 * Hız testi kadranları (kullanıcı isteği 2026-12-15): internetteki hız ölçüm sitelerinin (Ookla, fast.com) diliyle üç kadran —
 * Gecikme, İndirme, Yükleme — canlı ibre, ölçülen hedef/arabirim bilgisi, ilerleme çubuğu ve adım göstergesi, arabirim sekmeleri.
 *
 * Bir kez kurulan SVG/HTML iskeleti `update(state, selected)` ile yerinde güncellenir (innerHTML yeniden yazılmaz), böylece
 * ibre ve çubuklar CSS geçişiyle akıcı hareket eder. Durum biçimi: worker/ankamon/speedtest.py (state dosyası).
 * Renkler tema bağımsızdır (currentColor + yarı saydam yüzeyler); vurgu renkleri açık ve koyu temada okunur orta tonlardır.
 */
qx.Class.define("ankamon.ui.network.SpeedDash", {
  extend: qx.ui.embed.Html,

  /** @param onSelect {Function?} kullanıcı arabirim sekmesine tıklayınca çağrılır (ad) */
  construct(onSelect) {
    this.base(arguments, ankamon.ui.network.SpeedDash.skeleton());
    this.set({ height: 290, overflowX: "hidden", overflowY: "hidden", textColor: "text-primary-on-surface" });
    this.__onSelect = onSelect || null;
    this.__scaleKey = {};
    this.addListenerOnce("appear", () => {
      const root = this.getContentElement().getDomElement();
      this.__root = root;
      root.addEventListener("click", ev => {
        const chip = ev.target.closest && ev.target.closest("[data-iface]");
        if (chip && this.__onSelect) {
          this.__onSelect(chip.getAttribute("data-iface"));
        }
      });
      if (this.__last) {
        this.update(this.__last.state, this.__last.selected);
      }
    });
  },

  statics: {
    COLORS: { down: "#2f80ed", up: "#8b5cf6", ping: "#f59e0b", ok: "#16a34a", bad: "#dc2626" },
    KIND: { wired: "Kablolu", wireless: "Kablosuz", virtual: "Sanal" },
    // Kadran geometrisi: 270° yay, saat 7:30'dan 4:30'a (SVG açısı: 0° = sağ, saat yönünde artar).
    CX: 110, CY: 108, R: 80, START: 135, SWEEP: 270,
    // Hız ölçekleri: üst sınıra göre kademeli (sol alttaki küçük değerler ayırt edilebilsin diye doğrusal değil, işaretler arası eşit aralık).
    SPEED_SCALES: {
      10: [0, 1, 2, 5, 10], 25: [0, 1, 5, 10, 25], 50: [0, 5, 10, 25, 50], 100: [0, 5, 10, 25, 50, 100],
      250: [0, 10, 25, 50, 100, 250], 500: [0, 10, 25, 50, 100, 250, 500], 1000: [0, 10, 50, 100, 250, 500, 1000],
      2500: [0, 50, 100, 250, 500, 1000, 2500], 10000: [0, 100, 500, 1000, 2500, 5000, 10000]
    },
    PING_SCALES: { 50: [0, 5, 10, 25, 50], 100: [0, 10, 25, 50, 100], 250: [0, 25, 50, 100, 250], 1000: [0, 50, 100, 250, 500, 1000] },

    /** Ölçülemeyen arabirim (kapalı, bağlantısız, IP'siz): listelerde gösterilmez. Eski kayıtlarda bayrak yok, iletiden anlaşılır. */
    skipped(r) {
      return !!(r && (r.skipped || /^(Arabirim kapalı|Bağlantı yok|IPv4 adresi yok)/.test(r.error || "")));
    },

    /** 94,3 · 1,2 (Mb/s ve Gb/s sayı kısmı) — birim ayrı verilir. */
    num(value) {
      return value.toFixed(value >= 100 ? 0 : (value >= 10 ? 1 : 2)).replace(".", ",");
    },

    /** Hız → {text, unit}: "94,3" "Mb/s" / "1,02" "Gb/s". */
    speedParts(mbps) {
      if (mbps === null || mbps === undefined) {
        return { text: "—", unit: "Mb/s" };
      }
      return mbps >= 1000 ? { text: this.num(mbps / 1000), unit: "Gb/s" } : { text: this.num(mbps), unit: "Mb/s" };
    },

    /** Değeri aşan en küçük üst sınır. */
    topFor(scales, value) {
      const tops = Object.keys(scales).map(Number).sort((a, b) => a - b);
      return tops.find(t => t >= value) || tops[tops.length - 1];
    },

    /** Değerin kadran üzerindeki konumu (0..1): işaretler arası doğrusal, işaretler eşit aralıklı. */
    fraction(ticks, value) {
      if (!(value > 0)) {
        return 0;
      }
      for (let i = 0; i < ticks.length - 1; i++) {
        if (value <= ticks[i + 1]) {
          return (i + (value - ticks[i]) / (ticks[i + 1] - ticks[i])) / (ticks.length - 1);
        }
      }
      return 1;
    },

    point(angle, radius) {
      const t = angle * Math.PI / 180;
      return [this.CX + radius * Math.cos(t), this.CY + radius * Math.sin(t)];
    },

    /** Kadran SVG'si: iz + doluluk yayı + işaretler + ibre + orta değer. İd'ler `key` ile ayrışır (update bunları bulur). */
    gaugeSvg(key, color) {
      const S = ankamon.ui.network.SpeedDash;
      const [sx, sy] = S.point(S.START, S.R), [ex, ey] = S.point(S.START + S.SWEEP, S.R);
      const arc = `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${S.R} ${S.R} 0 1 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
      return `<svg viewBox="-14 -2 248 206" class="ank-sd-svg" data-g="${key}">` +
        `<defs><linearGradient id="ank-sd-grad-${key}" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="${color}" stop-opacity=".45"/>` +
        `<stop offset="1" stop-color="${color}"/></linearGradient></defs>` +
        `<path d="${arc}" class="ank-sd-track"/>` +
        `<path d="${arc}" class="ank-sd-fill" data-role="fill" pathLength="100" stroke="url(#ank-sd-grad-${key})"/>` +
        `<g data-role="ticks"></g>` +
        `<g class="ank-sd-needle" data-role="needle"><path d="M ${S.CX - 12} ${S.CY - 3.5} L ${S.CX + S.R - 16} ${S.CY - 0.8} L ${S.CX + S.R - 16} ${S.CY + 0.8} ` +
        `L ${S.CX - 12} ${S.CY + 3.5} Z"/></g>` +
        `<circle cx="${S.CX}" cy="${S.CY}" r="7" class="ank-sd-hub"/><circle cx="${S.CX}" cy="${S.CY}" r="2.6" fill="${color}"/>` +
        `<text x="${S.CX}" y="${S.CY + 62}" text-anchor="middle" class="ank-sd-val" data-role="val">—</text>` +
        `<text x="${S.CX}" y="${S.CY + 80}" text-anchor="middle" class="ank-sd-unit" data-role="unit"></text></svg>`;
    },

    gauge(key, title, color, glyph) {
      return `<div class="ank-sd-gauge" data-card="${key}" style="--c:${color}">` +
        `<div class="ank-sd-gtitle"><span class="ank-sd-glyph">${glyph}</span>${title}</div>` +
        `${this.gaugeSvg(key, color)}<div class="ank-sd-gsub" data-role="sub">&nbsp;</div></div>`;
    },

    /** Başlangıç HTML'i (bir kez yazılır). */
    skeleton() {
      const S = ankamon.ui.network.SpeedDash, C = S.COLORS;
      return `<style>
.ank-sd{font-size:13px;line-height:1.35;padding:2px 2px 0}
.ank-sd *{box-sizing:border-box}
.ank-sd-head{display:flex;gap:12px;align-items:stretch;margin-bottom:10px}
.ank-sd-target{flex:1;min-width:0;border:1px solid rgba(128,128,128,.28);border-radius:8px;padding:9px 12px;background:rgba(128,128,128,.07)}
.ank-sd-target b{font-weight:600}
.ank-sd-muted{opacity:.68}
.ank-sd-trow{display:flex;gap:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ank-sd-trow+.ank-sd-trow{margin-top:3px}
.ank-sd-k{width:92px;flex:none;opacity:.62}
.ank-sd-prog{margin:8px 0 0}
.ank-sd-info{font-size:12px;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ank-sd-ptop{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:5px}
.ank-sd-pbar{height:8px;border-radius:5px;background:rgba(128,128,128,.22);overflow:hidden}
.ank-sd-pbar i{display:block;height:100%;width:0;border-radius:5px;background:linear-gradient(90deg,${C.down},${C.up});transition:width .6s linear}
.ank-sd-pbar.run i{background-size:200% 100%;animation:ank-sd-shine 1.6s linear infinite}
@keyframes ank-sd-shine{from{background-position:0 0}to{background-position:-200% 0}}
.ank-sd-steps{display:flex;gap:6px;margin-top:7px}
.ank-sd-step{flex:1;text-align:center;padding:3px 0;border-radius:12px;font-size:12px;border:1px solid rgba(128,128,128,.28);opacity:.55;transition:opacity .3s,background-color .3s,border-color .3s,color .3s}
.ank-sd-step.act{opacity:1;border-color:var(--c);color:var(--c);font-weight:600;background:rgba(128,128,128,.08)}
.ank-sd-step.done{opacity:1;border-color:transparent;background:var(--c);color:#fff}
.ank-sd-gauges{display:flex;gap:8px;flex:1;min-width:0}
.ank-sd-gauge{flex:1;min-width:0;border:1px solid rgba(128,128,128,.28);border-radius:10px;padding:6px 4px 4px;text-align:center;background:rgba(128,128,128,.05);transition:box-shadow .3s,border-color .3s}
.ank-sd-gauge.act{border-color:var(--c);box-shadow:0 0 0 2px color-mix(in srgb,var(--c) 30%,transparent)}
.ank-sd-gtitle{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;opacity:.85}
.ank-sd-glyph{display:inline-block;width:18px;height:18px;line-height:18px;border-radius:50%;background:var(--c);color:#fff;font-size:11px;margin-right:6px;vertical-align:middle}
.ank-sd-svg{width:100%;max-width:150px;height:auto;display:block;margin:0 auto}
.ank-sd-track{fill:none;stroke:rgba(128,128,128,.25);stroke-width:12;stroke-linecap:round}
.ank-sd-fill{fill:none;stroke-width:12;stroke-linecap:round;stroke-dasharray:100;stroke-dashoffset:100;transition:stroke-dashoffset .5s cubic-bezier(.2,.8,.2,1),opacity .3s}
.ank-sd-needle{fill:currentColor;opacity:.82;transform-origin:110px 108px;transform:rotate(135deg);transition:transform .5s cubic-bezier(.2,.8,.2,1)}
.ank-sd-hub{fill:currentColor;opacity:.9}
.ank-sd-tick{stroke:currentColor;stroke-width:1.2;opacity:.45}
.ank-sd-tlab{font-size:13px;fill:currentColor;opacity:.62}
.ank-sd-val{font-size:34px;font-weight:600;fill:currentColor}
.ank-sd-unit{font-size:13px;fill:currentColor;opacity:.62;letter-spacing:.04em}
.ank-sd-gsub{font-size:12px;min-height:17px;opacity:.78}
.ank-sd-top{display:flex;gap:10px;align-items:stretch}
.ank-sd-chips{display:flex;flex-direction:column;gap:6px;width:150px;flex:none;justify-content:center}
.ank-sd-chip{cursor:pointer;border:1px solid rgba(128,128,128,.3);border-radius:7px;padding:5px 8px;font-size:12px;background:rgba(128,128,128,.05);transition:background-color .2s,border-color .2s,box-shadow .2s;display:flex;align-items:center;gap:6px;white-space:nowrap;overflow:hidden}
.ank-sd-chip span{overflow:hidden;text-overflow:ellipsis}
.ank-sd-dot{width:8px;height:8px;border-radius:50%;flex:none;background:rgba(128,128,128,.5)}
.ank-sd-chip.cur{background:#2f80ed;border-color:#2f80ed;color:#fff;font-weight:600;box-shadow:0 0 0 3px rgba(47,128,237,.28)}
.ank-sd-chip.cur .ank-sd-dot{background:#fff}
.ank-sd-dot.ok{background:#16a34a}.ank-sd-dot.err{background:#dc2626}.ank-sd-dot.cur{background:#2f80ed;animation:ank-sd-blink 1s ease-in-out infinite}
@keyframes ank-sd-blink{50%{opacity:.3}}
@media (prefers-reduced-motion:reduce){.ank-sd-pbar.run i,.ank-sd-dot.cur{animation:none}.ank-sd-step,.ank-sd-chip{transition:none}}
.ank-sd-chip:hover{background:rgba(128,128,128,.14)}
.ank-sd-chip.sel{border-color:${C.down};box-shadow:0 0 0 1px ${C.down} inset;background:rgba(47,128,237,.1)}
.ank-sd-chip b{font-weight:600}
.ank-sd-bad{color:${C.bad}}
.ank-sd-good{color:${C.ok}}
</style>
<div class="ank-sd">
 <div class="ank-sd-top">
 <div class="ank-sd-chips" data-role="chips"></div>
 <div class="ank-sd-gauges">
  ${S.gauge("ping", "Gecikme", C.ping, "◔")}
  ${S.gauge("down", "İndirme", C.down, "↓")}
  ${S.gauge("up", "Yükleme", C.up, "↑")}
 </div>
 </div>
 <div class="ank-sd-prog">
  <div class="ank-sd-ptop"><b data-role="p-text"></b><span data-role="p-pct" class="ank-sd-muted"></span></div>
  <div class="ank-sd-pbar" data-role="p-bar"><i data-role="p-fill"></i></div>
  <div class="ank-sd-info ank-sd-muted" data-role="t-info"></div>
 </div>
</div>`;
    }
  },

  members: {
    __root: null,
    __last: null,
    __onSelect: null,
    __scaleKey: null,
    __names: null,

    /** Arabirim → görünen ad (Ağlar ▸ Yeniden adlandır ile verilen ağ adı); yoksa arabirim adı kullanılır. */
    setNames(map) {
      this.__names = map || {};
      if (this.__last) {
        this.update(this.__last.state, this.__last.selected);
      }
    },

    /** Arabirimin görünen adı: yeniden adlandırılmışsa «Ad (eth0)», değilse «eth0». */
    label(iface) {
      const name = this.__names && this.__names[iface];
      return name && name !== iface ? `${name} (${iface})` : iface;
    },

    q(role, scope) {
      return (scope || this.__root).querySelector(`[data-role="${role}"]`);
    },

    __set(role, text, scope) {
      const el = this.q(role, scope);
      if (el && el.textContent !== text) {
        el.textContent = text;
      }
    },

    __setHtml(role, html, scope) {
      const el = this.q(role, scope);
      if (el && el.__html !== html) {
        el.__html = html;
        el.innerHTML = html;
      }
    },

    /** İşaret çizgileri ve etiketleri (ölçek değişince yeniden çizilir). */
    __drawTicks(card, ticks, fmt) {
      const S = ankamon.ui.network.SpeedDash;
      const html = ticks.map((value, i) => {
        const angle = S.START + S.SWEEP * i / (ticks.length - 1);
        const [x1, y1] = S.point(angle, S.R + 9), [x2, y2] = S.point(angle, S.R + 14), [lx, ly] = S.point(angle, S.R + 25);
        return `<line class="ank-sd-tick" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>` +
          `<text class="ank-sd-tlab" x="${lx.toFixed(1)}" y="${(ly + 3).toFixed(1)}" text-anchor="middle">${fmt(value)}</text>`;
      }).join("");
      this.__setHtml("ticks", html, card);
    },

    /** Kadranı değere ayarlar: ibre + doluluk yayı + orta yazı. value null → boş (ibre sıfırda). */
    __setGauge(key, ticks, value, parts, active, fmtTick) {
      const S = ankamon.ui.network.SpeedDash;
      const card = this.__root.querySelector(`[data-card="${key}"]`);
      const sig = ticks.join(",");
      if (this.__scaleKey[key] !== sig) {
        this.__scaleKey[key] = sig;
        this.__drawTicks(card, ticks, fmtTick);
      }
      const f = value === null || value === undefined ? 0 : S.fraction(ticks, value);
      this.q("needle", card).style.transform = `rotate(${S.START + S.SWEEP * f}deg)`;
      const fill = this.q("fill", card);
      fill.style.strokeDashoffset = String(100 - 100 * f); // pathLength=100: yayın tamamı 100 birim
      fill.style.opacity = f > 0 ? "1" : "0";   // sıfırda yuvarlak uç noktası kalmasın
      this.__set("val", parts.text, card);
      this.__set("unit", parts.unit, card);
      card.classList.toggle("act", !!active);
    },

    /**
     * @param state {Map} /network/speedtest yanıtı
     * @param selected {String?} kullanıcının seçtiği arabirim (ölçüm sürerken yok sayılır: sürekli ölçülen izlenir)
     */
    update(state, selected) {
      this.__last = { state, selected };
      if (!this.__root) {
        return;
      }
      const S = ankamon.ui.network.SpeedDash, C = S.COLORS, esc = qx.bom.String.escape;
      const running = state.state === "running";
      const results = state.results || [];
      const byName = new Map(results.map(r => [r.name, r]));
      const partial = running ? state.partial : null;
      // Arabirimler: ölçülen/ölçülmüş olanlar; hiç ölçüm yoksa (ya da yeni bağlanan varsa) şu an bağlı olanlar (state.available).
      const available = state.available || null;
      const base = (state.interfaces && state.interfaces.length) ? state.interfaces : results.map(r => r.name);
      const names = base.filter(n => byName.has(n) || !available || available.includes(n))
        .concat((available || []).filter(n => !base.includes(n)));

      // Hangi arabirim gösterilir: ölçülen; değilse seçilen; yoksa verisi olan ilk (yoksa ilk).
      const firstGood = results.find(r => !r.error) || results.find(r => !S.skipped(r)) || null;
      const shownName = running && state.current ? state.current : (selected && byName.has(selected) ? selected : (firstGood ? firstGood.name : null));
      const shown = running && partial && partial.name === shownName ? partial : (byName.get(shownName) || null);
      const phase = running && shown && shown === partial ? state.phase : "";

      // İlerleme + tek satır bilgi (hedef ve çıkış arabirimi)
      const t = state.target || {};
      const info = `Hedef: ${t.name || "Cloudflare Speed Test"} (${t.host || "speed.cloudflare.com"}${t.ip ? " · " + t.ip : ""})` +
        (shown ? ` · Çıkış: ${this.label(shown.name)}${shown.ip ? " " + shown.ip : ""}` : "") + " · 4 paralel akış, her yön en çok 8 sn";
      this.__set("t-info", info);
      const bar = this.q("p-bar");
      bar.classList.toggle("run", running);
      let pct = 0, text;
      if (running) {
        const total = Math.max(state.steps_total || 0, 1);
        const sinceStart = state.phase_started && state.phase_seconds ? Math.min(0.95, Math.max(0, ((state.now || Date.now() / 1000) - state.phase_started) / state.phase_seconds)) : 0;
        pct = Math.min(99, Math.round(100 * ((state.step || 0) + sinceStart) / total));
        const idx = Math.min(names.indexOf(state.current) + 1 || results.length + 1, state.total || 1);
        text = state.total ? `Ölçülüyor — arabirim ${idx}/${state.total}${state.current ? " · " + this.label(state.current) : ""} · ${state.phase_label || ""}` : "Ölçüm başlatılıyor…";
      } else if (state.state === "done") {
        pct = 100;
        const when = new Date((state.finished || state.started) * 1000).toLocaleString("tr-TR");
        text = state.interrupted ? "Ölçüm yarıda kesildi (süreç durdu); yalnız tamamlananlar gösteriliyor" : `Ölçüm tamamlandı — ${when}`;
      } else {
        text = "Hazır — «Testi başlat» ile ölçüm başlar";
      }
      this.__set("p-text", text);
      this.__set("p-pct", state.state === "none" ? "" : `%${pct}`);
      this.q("p-fill").style.width = pct + "%";

      // Ölçekler: iki hız kadranı aynı ölçeği paylaşır (karşılaştırılabilir); üst sınır bağlantı hızı ya da ölçülen en yüksek değer.
      const live = running ? state.live : null;
      const pingV = shown ? (phase === "ping" ? (live || shown.ping_ms) : shown.ping_ms) : null;
      const downV = shown ? (phase === "down" ? live : shown.down_mbps) : null;
      const upV = shown ? (phase === "up" ? live : shown.up_mbps) : null;
      const speedTop = S.topFor(S.SPEED_SCALES, Math.max(shown && shown.link_mbps || 0, downV || 0, upV || 0, 10));
      const speedTicks = S.SPEED_SCALES[speedTop];
      const fmtSpeed = v => v >= 1000 ? `${v / 1000}G` : String(v);
      const pingTicks = S.PING_SCALES[S.topFor(S.PING_SCALES, Math.max(pingV || 0, 25))];
      this.__setGauge("ping", pingTicks, pingV, { text: pingV === null || pingV === undefined ? "—" : String(Math.round(pingV)).replace(/^0$/, "<1"), unit: "ms" },
        phase === "ping", String);
      this.__setGauge("down", speedTicks, downV, S.speedParts(downV), phase === "down", fmtSpeed);
      this.__setGauge("up", speedTicks, upV, S.speedParts(upV), phase === "up", fmtSpeed);

      // Alt yazılar
      const link = shown && shown.link_mbps;
      const share = v => link && v ? `Bağlantı hızının %${Math.min(100, Math.round(100 * v / link))}'i` : " ";
      const quality = ms => ms === null || ms === undefined ? " " : ms < 20 ? "Çok iyi" : ms < 50 ? "İyi" : ms < 100 ? "Orta" : "Zayıf";
      const sub = (key, textValue, cls) => {
        const el = this.q("sub", this.__root.querySelector(`[data-card="${key}"]`));
        el.className = "ank-sd-gsub " + (cls || "");
        if (el.textContent !== textValue) {
          el.textContent = textValue;
        }
      };
      sub("ping", phase === "ping" ? "Ölçülüyor…" : quality(pingV), pingV !== null && pingV !== undefined && pingV < 50 ? "ank-sd-good" : "");
      sub("down", phase === "down" ? "Ölçülüyor…" : share(shown && shown.down_mbps));
      sub("up", phase === "up" ? "Ölçülüyor…" : share(shown && shown.up_mbps));
      if (shown && shown.error && phase === "") {
        sub("down", "✗ " + shown.error, "ank-sd-bad");
      }

      // Arabirimler (gecikme kadranının solunda, dikey): yalnız ad + durum noktası; ölçülemeyenler gösterilmez.
      const chips = names.filter(name => !S.skipped(byName.get(name))).map(name => {
        const r = byName.get(name);
        const isCur = running && state.current === name;
        const dot = isCur ? "cur" : (r ? (r.error ? "err" : "ok") : "");
        const tip = r ? (r.error ? r.error : `↓ ${this.__rateText(r.down_mbps)} · ↑ ${this.__rateText(r.up_mbps)} · ${r.ping_ms === null ? "—" : Math.round(r.ping_ms) + " ms"}` +
          (r.ip ? ` · ${r.ip}` : "") + (r.link_mbps ? ` · bağlantı ${this.__rateText(r.link_mbps)}` : "")) : (isCur ? state.phase_label || "Ölçülüyor" : (running ? "Sırada" : "Ölçülmedi"));
        return `<div class="ank-sd-chip${isCur ? " cur" : (name === shownName ? " sel" : "")}" data-iface="${esc(name)}" title="${esc(this.label(name) + " — " + tip)}">` +
          `<i class="ank-sd-dot ${dot}"></i><span>${esc(this.label(name))}</span></div>`;
      }).join("");
      this.__setHtml("chips", chips);
      // İçerik yüksekliğine uy (arabirim sayısına göre sekme satırı uzar).
      const box = this.__root.querySelector(".ank-sd");
      if (box && box.offsetHeight && Math.abs(this.getHeight() - (box.offsetHeight + 6)) > 1) {
        this.setHeight(box.offsetHeight + 6);
      }
    },

    __rateText(mbps) {
      const p = ankamon.ui.network.SpeedDash.speedParts(mbps);
      return `${p.text} ${p.unit}`;
    }
  }
});
