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
 * Oturumlar ▸ Zaman çizelgesi ▸ «Rapor…» (kullanıcı isteği 2026-12-21): görünen aralığın çizelgesi ön izlemeli, yazdırılabilir rapor
 * olarak. Satırlar ekrandaki sırayla (sürükleyip dizilen sıra) ve süzgeçlerle gelir (bkz. ui.sessions.Users.__openReport).
 *
 * Pencere, yazdırma, PDF ve resim çıktısı ortaktır (ui.PaperReport); burada sayfaların SVG'si çizilir (başlık, renk açıklaması, zaman
 * ekseni, satırlar). Satırlar sayfaya sığdığı kadar
 * bölünür, her sayfa eksenini yeniden çizer. Seçenekler (kâğıt, gece saatleri, çubuk yazıları, ağ durumu barı, kapalı gölgesi, satır
 * özeti) değişince ön izleme hemen yenilenir.
 *
 * Satır özeti: görünen aralıkta oturum sayısı ve süresi, düzgün kapanmayan, ağda çevrim içi süre ve oranı (bilinen süreye göre).
 */
qx.Class.define("ankamon.ui.sessions.TimelineReport", {
  type: "static",

  statics: {
    /** Çubuk renkleri [dolgu, kenar/yazı] — ui.sessions.Timeline.CSS "tm-s-<durum>" ile aynı. */
    COLORS: {
      ok: ["#ceead6", "#34a853", "#0d652d"],
      open: ["#d2e3fc", "#1a73e8", "#174ea6"],
      locked: ["#e9defc", "#8430ce", "#5e1d99"],
      offline: ["#fad2cf", "#d93025", "#a50e0e"],
      superseded: ["#feefc3", "#f29900", "#8a4d00"],
      web: ["#e8eaed", "#80868b", "#3c4043"]
    },
    PR_ON: "#34a853",
    PR_OFF: "#ee675c",
    PR_BLIND: "#b8bec6",
    OFF_FILL: "#eceff1",
    /**
     * @param data {Map} {from, to: epoch sn, rows: [{key, label, bars: [{start, end, state, label}], presence: [{start, end, on}]|null,
     *   off: [{start, end}]}], byDevice, rowHeader, filter: süzgeç açıklaması, nightsHidden, states: {durum: açıklama}}
     */
    open(data) {
      const check = (text, value, enabled = true) => new qx.ui.form.CheckBox(text).set({ value: value && enabled, enabled });
      const opt = {
        nights: check(`Gece saatlerini gizle (${ankamon.ui.sessions.Timeline.nightHoursText()})`, !!data.nightsHidden),
        labels: check("Çubuklara ad yaz", true),
        presence: check("Ağ durumu barı (çevrim içi / dışı)", true, !!data.byDevice),
        off: check("Cihaz kapalı gölgesi", true, !!data.byDevice),
        legend: check("Renk açıklaması", true),
        table: check("Satır özeti tablosu", true)
      };
      return ankamon.ui.PaperReport.open({
        caption: "Zaman çizelgesi raporu",
        title: "Oturum zaman çizelgesi",
        paper: "a4l",
        controls: ["İçerik"].concat(Object.values(opt)),
        settings: () => Object.fromEntries(Object.entries(opt).map(([key, box]) => [key, box.getValue()])),
        pages: s => this.pages(data, s),
        info: svgs => `${svgs.length} sayfa · ${data.rows.length} satır`
      });
    },

    /**
     * Zaman → eksen konumu. Gece saatleri gizliyse (ui.sessions.Timeline.NIGHT_HOURS) her günün o aralığı eksenden çıkar.
     * @return {Map} {f: t → görünen saniye (from'dan), total, hidden: t → Boolean}
     */
    mapper(from, to, nights) {
      if (!nights) {
        return { f: t => Math.min(Math.max(t, from), to) - from, total: Math.max(1, to - from), hidden: () => false };
      }
      const H = ankamon.ui.sessions.Timeline.NIGHT_HOURS;
      const d0 = new Date(from * 1000);
      d0.setHours(0, 0, 0, 0);
      d0.setDate(d0.getDate() - 1);
      const base = d0.getTime() / 1000;
      const a = H.from * 3600;
      const b = H.to * 3600;
      const wrap = a > b;
      const perDay = wrap ? b + 86400 - a : b - a;
      const inDay = w => (wrap ? Math.min(w, b) + Math.max(0, w - a) : Math.max(0, Math.min(w, b) - a));
      const split = t => {
        const i = Math.floor((t - base) / 86400);
        return [i, t - base - i * 86400];
      };
      const hiddenUpTo = t => {
        const [i, w] = split(t);
        return i * perDay + inDay(w);
      };
      const shown = t => t - base - hiddenUpTo(t);
      const start = shown(from);
      const f = t => shown(Math.min(Math.max(t, from), to)) - start;
      const hidden = t => {
        const w = split(t)[1];
        return wrap ? w < b || w >= a : w >= a && w < b;
      };
      return { f, total: Math.max(1, f(to)), hidden };
    },

    /** Eksen işaretleri: {minor: [{t, label}], major: [{t, label}]} — etiketler en az ~70 px aralıklı. */
    ticks(from, to, mp, plotW, nights) {
      const H = ankamon.ui.sessions.Timeline.NIGHT_HOURS;
      const p2 = n => String(n).padStart(2, "0");
      const minStep = mp.total / Math.max(1, plotW) * 70;
      const steps = [300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800, 604800];
      const step = steps.find(s => s >= minStep) || 2592000;
      const minor = [];
      const major = [];
      const day = new Date(from * 1000);
      day.setHours(0, 0, 0, 0);
      const dayLabel = d => d.toLocaleDateString("tr-TR", { weekday: "short", day: "2-digit", month: "2-digit", year: step >= 86400 ? "numeric" : undefined });
      for (let n = 0; day.getTime() / 1000 <= to && n < 4000; n++, day.setDate(day.getDate() + 1)) {
        const t0 = day.getTime() / 1000;
        if (step < 86400) {
          const first = nights ? t0 + H.to * 3600 : t0;
          if (first >= from && first <= to) {
            major.push({ t: first, label: dayLabel(day) });
          }
          for (let k = 0; k < 86400; k += step) {
            const t = t0 + k;
            if (t >= from && t <= to && !mp.hidden(t)) {
              const d = new Date(t * 1000);
              minor.push({ t, label: `${p2(d.getHours())}:${p2(d.getMinutes())}` });
            }
          }
        } else {
          const every = Math.round(step / 86400);
          const index = Math.round(t0 / 86400);
          const shownAt = nights ? t0 + H.to * 3600 : t0;
          if (shownAt >= from && shownAt <= to && (every >= 30 ? day.getDate() === 1 : index % every === 0)) {
            minor.push({ t: shownAt, label: every >= 30 ? day.toLocaleDateString("tr-TR", { month: "short" })
              : `${p2(day.getDate())}.${p2(day.getMonth() + 1)}` });
          }
          if (day.getDate() === 1 && shownAt >= from && shownAt <= to) {
            major.push({ t: shownAt, label: day.toLocaleDateString("tr-TR", { month: "long", year: "numeric" }) });
          }
        }
      }
      return { minor, major, step };
    },

    /** Satırın görünen aralıktaki özeti. */
    stats(row, from, to) {
      const clip = i => Math.max(0, Math.min(i.end, to) - Math.max(i.start, from));
      const bars = row.bars.filter(b => clip(b) > 0 || (b.start >= from && b.start <= to));
      const s = { count: bars.length, total: bars.reduce((a, b) => a + clip(b), 0),
        bad: bars.filter(b => b.state === "offline" || b.state === "superseded").length, on: null, known: 0 };
      if (row.presence) {
        s.on = 0;
        row.presence.forEach(p => {
          const c = p.on === null ? 0 : clip(p);   // null: ağ taranmıyordu, orana girmez
          s.known += c;
          s.on += p.on ? c : 0;
        });
      }
      return s;
    },

    // ---- sayfalar

    /**
     * Raporun sayfaları (her biri tam sayfa SVG). @param s {Map} seçenekler (bkz. open: settings)
     * @return {Array} SVG metinleri
     */
    pages(data, s) {
      const F = ankamon.util.Format;
      const P = ankamon.ui.PaperReport;
      const [W, Hh] = P.size(s);
      const from = data.from;
      const to = Math.min(data.to, Math.max(data.from + 60, Date.now() / 1000 + 60));
      const mp = this.mapper(from, to, s.nights);
      const presence = s.presence && data.byDevice;
      const baseH = presence ? 22 : 18;
      // Satırı az raporda satırlar sayfayı doldurana dek (en çok 1,6 kat) kalınlaşır; çok satırlıda sayfa başına daha çok satır.
      let rowH = baseH;
      const scaleTo = room => {
        rowH = Math.max(baseH, Math.min(Math.round(baseH * 1.6), Math.floor(room / Math.max(1, data.rows.length))));
      };
      const k = () => rowH / baseH;
      const labelW = Math.min(Math.round(W * 0.28), Math.max(90, 12 + Math.max(0, ...data.rows.map(r => P.width(r.label, 9.5)))));
      const plotX = labelW;
      const plotW = W - labelW - 4;
      const x = t => plotX + mp.f(t) / mp.total * plotW;
      const tk = this.ticks(from, to, mp, plotW, s.nights);
      const footerH = 16;
      const axisH = 30;
      const at = new Date();
      const period = `${F.dateTime(from * 1000)} – ${F.dateTime(to * 1000)}` + (s.nights ? ` · gece saatleri (${ankamon.ui.sessions.Timeline.nightHoursText()}) gizli` : "");
      const info = [period, data.filter ? `Süzgeç: ${data.filter}` : "Süzgeç yok", `Oluşturma: ${at.toLocaleString("tr-TR")}`];

      // Başlık bloğu (ilk sayfa geniş, sonrakiler tek satır) ve renk açıklaması.
      const noteLines = s.note ? P.wrap(s.note, 10, W).slice(0, 4) : [];
      const head = first => {
        let out = "";
        let y = 0;
        if (first) {
          out += P.text(0, 18, s.title, { size: 17, bold: true, color: P.INK });
          y = 24;
          info.forEach(line => {
            y += 13;
            out += P.text(0, y, line, { size: 10 });
          });
          noteLines.forEach(line => {
            y += 13;
            out += P.text(0, y, line, { size: 10, color: P.INK });
          });
          y += 8;
        } else {
          out += P.text(0, 13, s.title, { size: 11, bold: true, color: P.INK }) + P.text(W, 13, period, { size: 9, anchor: "end" });
          y = 20;
        }
        if (s.legend) {
          const legend = this.__legend(data, s, W, y);
          out += legend.svg;
          y = legend.bottom + 6;
        }
        return { svg: out, height: y };
      };

      // Zaman ekseni ve kılavuz çizgileri (satır alanının boyunca).
      const axis = (top, bottom) => {
        let out = "";
        tk.minor.forEach(m => {
          const px = x(m.t);
          out += `<line x1="${px.toFixed(2)}" y1="${top + axisH - 6}" x2="${px.toFixed(2)}" y2="${bottom}" stroke="${P.GRID}" stroke-width="0.6"/>`;
        });
        let lastEnd = -Infinity;
        tk.minor.forEach(m => {
          const px = x(m.t);
          const w = P.width(m.label, 8.5);
          if (px - w / 2 > lastEnd + 4 && px + w / 2 < plotX + plotW + 2) {
            out += P.text(px, top + axisH - 9, m.label, { size: 8.5, anchor: "middle" });
            lastEnd = px + w / 2;
          }
        });
        let lastMajor = -Infinity;
        tk.major.forEach(m => {
          const px = x(m.t);
          out += `<line x1="${px.toFixed(2)}" y1="${top}" x2="${px.toFixed(2)}" y2="${bottom}" stroke="#80868b" stroke-width="1"/>`;
          if (px > lastMajor + 4) {
            out += P.text(px + 3, top + 9, m.label, { size: 9, bold: true, color: P.INK });
            lastMajor = px + 3 + P.width(m.label, 9) + 6;
          }
        });
        out += `<line x1="${plotX}" y1="${top + axisH - 0.5}" x2="${plotX + plotW}" y2="${top + axisH - 0.5}" stroke="#9aa5b1" stroke-width="1"/>`;
        out += P.text(4, top + axisH - 9, data.rowHeader, { size: 9.5, bold: true, color: P.INK });
        return out;
      };

      const row = (r, y, odd) => {
        let out = odd ? P.rect(0, y, W, rowH, "#1f2933", ' fill-opacity="0.035"') : "";
        if (s.off) {
          r.off.forEach(o => {
            const a = x(o.start);
            const b = x(o.end);
            if (b > a) {
              out += P.rect(a, y, b - a, rowH, "#5f6368", ' fill-opacity="0.13"');
            }
          });
        }
        const barY = 3 * k();
        const barH = 12 * k();
        out += P.text(4, y + barY + barH / 2 + 3.5, P.fit(r.label, 9.5, labelW - 10), { size: 9.5, color: P.INK });
        r.bars.forEach(b => {
          if (b.end < from || b.start > to) {
            return;
          }
          const a = x(b.start);
          const w = Math.max(1.2, x(b.end) - a);
          const c = this.COLORS[b.state] || this.COLORS.web;
          out += `<rect x="${a.toFixed(2)}" y="${(y + barY).toFixed(2)}" width="${w.toFixed(2)}" height="${barH.toFixed(2)}" rx="2" fill="${c[0]}" stroke="${c[1]}" stroke-width="0.8"/>`;
          if (s.labels && w > 18) {
            const t = P.fit(b.label, 8, w - 6);
            if (t && t !== "…") {
              out += P.text(a + 3, y + barY + barH / 2 + 3, t, { size: 8, color: c[2] });
            }
          }
        });
        if (presence && r.presence) {
          r.presence.forEach(p => {
            const a = x(p.start);
            const b = x(p.end);
            if (b > a) {
              out += P.rect(a, y + barY + barH + 3 * k(), b - a, 4, p.on === null ? this.PR_BLIND : p.on ? this.PR_ON : this.PR_OFF);
            }
          });
        }
        out += `<line x1="0" y1="${y + rowH - 0.25}" x2="${W}" y2="${y + rowH - 0.25}" stroke="${P.GRID}" stroke-width="0.5"/>`;
        return out;
      };

      // Sayfalara bölme.
      const out = [];
      let i = 0;
      do {
        const h = head(out.length === 0);
        const top = h.height;
        const room = Math.max(baseH, Hh - top - axisH - footerH);
        if (!out.length) {
          scaleTo(room);
        }
        const per = Math.max(1, Math.floor(room / rowH));
        const chunk = data.rows.slice(i, i + per);
        // Kılavuz çizgileri satırların altında kalır (satır zeminleri yarı saydam).
        let svg = h.svg + axis(top, top + axisH + chunk.length * rowH);
        chunk.forEach((r, k) => {
          svg += row(r, top + axisH + k * rowH, (i + k) % 2 === 1);
        });
        if (!data.rows.length) {
          svg += P.text(plotX, top + axisH + 16, "Bu aralıkta süzgece uyan satır yok.", { size: 10 });
        }
        out.push(svg);
        i += per;
      } while (i < data.rows.length);

      if (s.table && data.rows.length) {
        out.push(...this.__tablePages(data, s, W, Hh, from, to));
      }
      return P.wrapPages(out, s);
    },

    /** Renk açıklaması (yalnız raporda bulunan durumlar), satır satır sığdırılarak. @return {Map} {svg, bottom} */
    __legend(data, s, W, top) {
      const P = ankamon.ui.PaperReport;
      const used = new Set();
      data.rows.forEach(r => r.bars.forEach(b => used.add(b.state)));
      const items = Object.keys(this.COLORS).filter(k => used.has(k)).map(k => ({ kind: "bar", c: this.COLORS[k], text: data.states[k] || k }));
      if (s.off && data.byDevice && data.rows.some(r => r.off.length)) {
        items.push({ kind: "fill", c: [this.OFF_FILL, "#c4c9cf"], text: "Cihaz kapalı (loglardan)" });
      }
      if (s.presence && data.byDevice) {
        items.push({ kind: "line", c: [this.PR_ON], text: "Alt bar: ağda çevrim içi" }, { kind: "line", c: [this.PR_OFF], text: "Alt bar: ağda çevrim dışı" });
        if (data.rows.some(r => (r.presence || []).some(p => p.on === null))) {
          items.push({ kind: "line", c: [this.PR_BLIND], text: "Alt bar: bilinmiyor (ağ taranmıyordu)" });
        }
      }
      let x = 0;
      let y = top + 10;
      let svg = "";
      items.forEach(it => {
        const w = 18 + P.width(it.text, 9) + 14;
        if (x + w > W && x > 0) {
          x = 0;
          y += 14;
        }
        if (it.kind === "line") {
          svg += P.rect(x, y - 5, 12, 4, it.c[0]);
        } else {
          svg += `<rect x="${x}" y="${y - 8}" width="12" height="10" rx="2" fill="${it.c[0]}" stroke="${it.c[1]}" stroke-width="0.8"/>`;
        }
        svg += P.text(x + 16, y + 1, it.text, { size: 9, color: P.INK });
        x += w;
      });
      return { svg, bottom: items.length ? y + 4 : top };
    },

    /** Satır özeti tablosu sayfaları. */
    __tablePages(data, s, W, Hh, from, to) {
      const P = ankamon.ui.PaperReport;
      const F = ankamon.util.Format;
      const presence = s.presence && data.byDevice;
      const head = [data.rowHeader, "Oturum", "Oturum süresi", "Düzgün kapanmayan"].concat(presence ? ["Ağda çevrim içi", "Çevrim içi oranı"] : []);
      const widths = presence ? [0.34, 0.09, 0.16, 0.13, 0.16, 0.12] : [0.46, 0.12, 0.24, 0.18];
      const sum = { count: 0, total: 0, bad: 0, on: 0, known: 0 };
      const rows = data.rows.map(r => {
        const st = this.stats(r, from, to);
        sum.count += st.count;
        sum.total += st.total;
        sum.bad += st.bad;
        sum.on += st.on || 0;
        sum.known += st.known;
        const cells = [r.label, st.count, F.span(st.total), st.bad || "—"];
        if (presence) {
          cells.push(st.on === null || !st.known ? "—" : F.span(st.on), st.known ? `%${Math.round(st.on / st.known * 100)}` : "—");
        }
        return cells;
      });
      const total = ["Toplam", sum.count, F.span(sum.total), sum.bad || "—"];
      if (presence) {
        total.push(sum.known ? F.span(sum.on) : "—", sum.known ? `%${Math.round(sum.on / sum.known * 100)}` : "—");
      }
      const rowH = 17;
      const out = [];
      let i = 0;
      const xs = [];
      widths.reduce((acc, w) => {
        xs.push(acc);
        return acc + w * W;
      }, 0);
      const line = (cells, y, o = {}) => {
        let svg = o.fill ? P.rect(0, y, W, rowH, o.fill) : "";
        cells.forEach((c, k) => {
          const right = k > 0;
          const tx = right ? xs[k] + widths[k] * W - 6 : 6;
          svg += P.text(tx, y + 12, P.fit(c, 9, widths[k] * W - 12), { size: 9, color: P.INK, bold: o.bold, anchor: right ? "end" : "start" });
        });
        return svg + `<line x1="0" y1="${y + rowH - 0.25}" x2="${W}" y2="${y + rowH - 0.25}" stroke="${P.GRID}" stroke-width="0.5"/>`;
      };
      const all = rows.concat([total]);
      while (i < all.length) {
        let svg = P.text(0, 16, `${s.title} — satır özeti`, { size: 13, bold: true, color: P.INK });
        svg += P.text(0, 30, `${F.dateTime(from * 1000)} – ${F.dateTime(to * 1000)} · oturum ve çevrim içi süreleri yalnız bu aralık içinde sayılır`, { size: 9 });
        let y = 40;
        svg += line(head, y, { fill: "#eef1f4", bold: true });
        y += rowH;
        const per = Math.max(1, Math.floor((Hh - y - 18) / rowH));
        all.slice(i, i + per).forEach((cells, k) => {
          const isTotal = i + k === all.length - 1;
          svg += line(cells, y, { bold: isTotal, fill: isTotal ? "#eef1f4" : null });
          y += rowH;
        });
        out.push(svg);
        i += per;
      }
      return out;
    }
  }
});
