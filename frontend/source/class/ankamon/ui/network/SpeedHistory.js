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
 * Hız testi ▸ Geçmiş sekmesi (kullanıcı isteği 2026-12-15): önceki ölçümlerin dikey sütun grafikleriyle karşılaştırması. Aynı
 * zaman ekseninde alt alta üç panel: üstte indirme, ortada yükleme (Mb/s), en altta gecikme (ms); her panelin kendi ölçeği var,
 * sütunlar dikey hizalı olduğundan aynı ölçümün üç değeri bir arada da okunur. Eskiden yeniye soldan sağa; çok ölçüm varsa alan
 * yatay kayar (en yeni görünür kalır). Ölçülemeyen (kapalı/bağlantısız/IP'siz) arabirimler gösterilmez.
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
      const H = Math.max(240, (bounds ? bounds.height : 300) - 6);
      const axisW = 46, groupW = 46, bar = 24, panelGap = 14;
      const multi = new Set(groups.map(g => g.r.name)).size > 1;   // tek arabirimse ad yazılmaz
      const bottom = multi ? 40 : 28;
      const panelH = (H - bottom - 2 * panelGap) / 3;
      const width = Math.max((bounds ? bounds.width : 600) - 4, axisW + groups.length * groupW + 10);
      const nice = maxV => {
        const mag = Math.pow(10, Math.floor(Math.log10(Math.max(maxV, 1))));
        return [1, 2, 5, 10].map(m => m * mag).find(v => v >= maxV) || 10 * mag;
      };
      const tick = v => v >= 1000 ? `${Math.round(v / 100) / 10}G` : (v >= 10 || v === 0 ? String(Math.round(v)) : String(v).replace(".", ","));
      const panels = [
        { title: "İndirme · Mb/s", color: C.down, value: r => r.down_mbps, text: v => S.speedParts(v).text + (v >= 1000 ? "G" : "") },
        { title: "Yükleme · Mb/s", color: C.up, value: r => r.up_mbps, text: v => S.speedParts(v).text + (v >= 1000 ? "G" : "") },
        { title: "Gecikme · ms", color: C.ping, value: r => r.ping_ms, text: v => String(Math.round(v)) }
      ];
      let svg = "";
      panels.forEach((p, k) => {
        const top = k * (panelH + panelGap) + 14;   // 14: panel başlığı + değer etiketleri payı
        const h = panelH - 14;
        const vals = groups.map(g => p.value(g.r)).filter(v => v !== null && v !== undefined);
        const yTop = nice(Math.max(1, ...vals));
        const y = v => top + h - h * Math.min(v, yTop) / yTop;
        svg += `<text x="${axisW}" y="${top - 4}" font-size="11" font-weight="600" fill="${p.color}">${p.title}</text>`;
        [0, yTop / 2, yTop].forEach((v, i) => {
          const yy = y(v).toFixed(1);
          svg += `<line x1="${axisW}" x2="${width}" y1="${yy}" y2="${yy}" stroke="currentColor" stroke-opacity="${i ? .12 : .35}"/>` +
            `<text x="${axisW - 6}" y="${(+yy + 4).toFixed(1)}" text-anchor="end" font-size="10.5" fill="currentColor" opacity=".6">${tick(v)}</text>`;
        });
        groups.forEach((g, i) => {
          const v = p.value(g.r);
          if (v === null || v === undefined) {
            return;
          }
          const x = axisW + 10 + i * groupW, yy = y(v);
          svg += `<rect x="${x}" y="${yy.toFixed(1)}" width="${bar}" height="${Math.max(0.5, top + h - yy).toFixed(1)}" rx="2" fill="${p.color}"/>` +
            `<text x="${x + bar / 2}" y="${(yy - 3).toFixed(1)}" text-anchor="middle" font-size="9.5" fill="currentColor" opacity=".8">${p.text(v)}</text>`;
        });
      });
      // Zaman ekseni (bir kez, en altta) + her ölçümün üç paneli kapsayan ipucu alanı
      const base = H - bottom;
      groups.forEach((g, i) => {
        const r = g.r, cx = axisW + 10 + i * groupW + bar / 2;
        const when = new Date((g.h.finished || g.h.started) * 1000);
        const date = when.toLocaleDateString("tr-TR", { day: "2-digit", month: "2-digit" });
        const time = when.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
        const prev = i ? new Date((groups[i - 1].h.finished || groups[i - 1].h.started) * 1000).toLocaleDateString("tr-TR", { day: "2-digit", month: "2-digit" }) : "";
        const name = this.__label(r.name);
        const sp = v => `${S.speedParts(v).text} ${S.speedParts(v).unit}`;
        const tip = `${date} ${time} · ${name}: ↓ ${sp(r.down_mbps)}, ↑ ${sp(r.up_mbps)}, gecikme ` +
          `${r.ping_ms === null || r.ping_ms === undefined ? "—" : Math.round(r.ping_ms) + " ms"}${r.error ? " · " + r.error : ""}`;
        svg += `<g><title>${esc(tip)}</title><rect x="${cx - groupW / 2}" y="0" width="${groupW}" height="${H}" fill="transparent"/>` +
          `<text x="${cx}" y="${base + 13}" text-anchor="middle" font-size="10.5" fill="currentColor" opacity=".75">${time}</text>` +
          (date !== prev ? `<text x="${cx}" y="${base + 25}" text-anchor="middle" font-size="9.5" fill="currentColor" opacity=".55">${date}</text>` : "") +
          (multi ? `<text x="${cx}" y="${base + 37}" text-anchor="middle" font-size="9.5" fill="currentColor" opacity=".6">${esc(name.length > 8 ? name.slice(0, 7) + "…" : name)}</text>` : "") +
          "</g>";
      });
      this.setHtml(`<svg width="${width}" height="${H}" viewBox="0 0 ${width} ${H}" style="display:block">${svg}</svg>`);
      qx.event.Timer.once(() => this.__scrollEnd(), this, 0);
    }
  }
});
