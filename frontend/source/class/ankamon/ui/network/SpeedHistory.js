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
 * Hız testi ▸ Geçmiş sekmesi (kullanıcı isteği 2026-12-15): önceki ölçümlerin dikey sütun grafiğiyle karşılaştırması. Her ölçülen
 * arabirim için bir grup: indirme ve yükleme sütunu (Mb/s, ortak eksen), altında gecikme, tarih ve arabirim adı. Eskiden yeniye
 * soldan sağa; çok ölçüm varsa alan yatay kayar (en yeni görünür kalır). Ölçülemeyen (kapalı/bağlantısız/IP'siz) arabirimler yok.
 */
qx.Class.define("ankamon.ui.network.SpeedHistory", {
  extend: qx.ui.embed.Html,

  construct() {
    this.base(arguments, "");
    this.set({ overflowX: "auto", overflowY: "hidden", textColor: "text-primary-on-surface" });
    this.addListener("resize", () => this.__render());
    this.addListener("appear", () => this.__scrollEnd());
  },

  members: {
    __history: null,
    __label: null,

    /** @param history {Array} SpeedTestApi::history (en yeni başta) @param label {Function?} arabirim → görünen ad */
    setHistory(history, label) {
      this.__history = history || [];
      this.__label = label || (n => n);
      this.__render();
    },

    __scrollEnd() {
      const el = this.getContentElement().getDomElement();
      if (el) {
        el.scrollLeft = el.scrollWidth;
      }
    },

    __render() {
      if (!this.__history) {
        return;
      }
      const S = ankamon.ui.network.SpeedDash, C = S.COLORS, esc = qx.bom.String.escape;
      const groups = [];
      this.__history.slice().reverse().forEach(h => {
        (h.results || []).filter(r => !S.skipped(r) && (r.down_mbps !== null || r.up_mbps !== null || r.ping_ms !== null))
          .forEach(r => groups.push({ h, r }));
      });
      if (!groups.length) {
        this.setHtml('<div style="padding:30px 10px;text-align:center;opacity:.7">Henüz kayıtlı ölçüm yok. Biten her hız testi burada sütun olarak eklenir.</div>');
        return;
      }
      const bounds = this.getBounds();
      const H = Math.max(150, (bounds ? bounds.height : 260) - 30);   // lejant satırı üstte ~20 px
      const top = 22, axisW = 44, groupW = 62, bar = 18;
      const multi = new Set(groups.map(g => g.r.name)).size > 1;   // tek arabirimse ad yazılmaz
      const bottom = multi ? 52 : 40;
      const plotH = H - top - bottom;
      const width = Math.max((bounds ? bounds.width : 600) - 4, axisW + groups.length * groupW + 10);
      const maxV = Math.max(1, ...groups.map(g => Math.max(g.r.down_mbps || 0, g.r.up_mbps || 0)));
      // «Yuvarlak» eksen üst sınırı: 1, 2, 5 × 10^n
      const mag = Math.pow(10, Math.floor(Math.log10(maxV)));
      const yTop = [1, 2, 5, 10].map(m => m * mag).find(v => v >= maxV);
      const y = v => top + plotH - plotH * Math.min(v, yTop) / yTop;
      const num = v => S.speedParts(v).text + (v >= 1000 ? "G" : "");
      const tick = v => yTop >= 10 ? String(Math.round(v >= 1000 ? v / 1000 : v)) + (v >= 1000 ? "G" : "") : num(v);
      let svg = "";
      for (let i = 0; i <= 4; i++) {
        const v = yTop * i / 4, yy = y(v).toFixed(1);
        svg += `<line x1="${axisW}" x2="${width}" y1="${yy}" y2="${yy}" stroke="currentColor" stroke-opacity="${i ? .12 : .35}"/>` +
          `<text x="${axisW - 6}" y="${(+yy + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="currentColor" opacity=".6">${tick(v)}</text>`;
      }
      svg += `<text x="4" y="12" font-size="11" fill="currentColor" opacity=".6">Mb/s</text>`;
      groups.forEach((g, i) => {
        const x0 = axisW + 8 + i * groupW, r = g.r;
        const when = new Date((g.h.finished || g.h.started) * 1000);
        const date = when.toLocaleDateString("tr-TR", { day: "2-digit", month: "2-digit" });
        const prev = i ? new Date((groups[i - 1].h.finished || groups[i - 1].h.started) * 1000).toLocaleDateString("tr-TR", { day: "2-digit", month: "2-digit" }) : "";
        const time = when.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
        const name = this.__label(r.name);
        const tip = `${date} ${time} · ${name}: ↓ ${S.speedParts(r.down_mbps).text} ${S.speedParts(r.down_mbps).unit}, ↑ ${S.speedParts(r.up_mbps).text} ${S.speedParts(r.up_mbps).unit}, ` +
          `gecikme ${r.ping_ms === null || r.ping_ms === undefined ? "—" : Math.round(r.ping_ms) + " ms"}${r.error ? " · " + r.error : ""}`;
        svg += `<g><title>${esc(tip)}</title><rect x="${x0 - 4}" y="${top}" width="${groupW - 4}" height="${plotH + bottom - 4}" fill="transparent"/>`;
        [[r.down_mbps, C.down, 0], [r.up_mbps, C.up, bar + 3]].forEach(([v, color, dx]) => {
          if (v === null || v === undefined) {
            return;
          }
          const yy = y(v);
          svg += `<rect x="${x0 + dx}" y="${yy.toFixed(1)}" width="${bar}" height="${(top + plotH - yy).toFixed(1)}" rx="2" fill="${color}"/>` +
            `<text x="${x0 + dx + bar / 2}" y="${(yy - 4).toFixed(1)}" text-anchor="middle" font-size="10" fill="currentColor" opacity=".8">${num(v)}</text>`;
        });
        const cx = x0 + bar + 1.5;
        svg += `<text x="${cx}" y="${top + plotH + 13}" text-anchor="middle" font-size="10.5" fill="${C.ping}">${r.ping_ms === null || r.ping_ms === undefined ? "—" : Math.round(r.ping_ms) + " ms"}</text>` +
          `<text x="${cx}" y="${top + plotH + 25}" text-anchor="middle" font-size="10.5" fill="currentColor" opacity=".75">${time}` +
          `${date !== prev ? `<tspan font-size="9.5" opacity=".75"> ${date}</tspan>` : ""}</text>` +
          (multi ? `<text x="${cx}" y="${top + plotH + 37}" text-anchor="middle" font-size="10" fill="currentColor" opacity=".6">${esc(name.length > 10 ? name.slice(0, 9) + "…" : name)}</text>` : "") +
          "</g>";
      });
      const legend = `<div style="display:flex;gap:14px;font-size:12px;opacity:.85;padding:0 0 2px ${axisW}px;position:sticky;left:0">` +
        `<span><i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${C.down};margin-right:5px"></i>İndirme</span>` +
        `<span><i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${C.up};margin-right:5px"></i>Yükleme</span>` +
        `<span style="color:${C.ping}">Gecikme (ms, sütun altında)</span></div>`;
      this.setHtml(`${legend}<svg width="${width}" height="${H}" viewBox="0 0 ${width} ${H}" style="display:block">${svg}</svg>`);
      qx.event.Timer.once(() => this.__scrollEnd(), this, 0);
    }
  }
});
