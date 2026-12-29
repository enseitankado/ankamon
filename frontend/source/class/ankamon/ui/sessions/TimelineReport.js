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
 * Her kâğıt sayfası TEK bir SVG olarak çizilir (başlık, renk açıklaması, zaman ekseni, satırlar, sayfa numarası); ön izleme, yazdırma
 * ve PDF (pdfmake — ui.table.GridExport.loadPdfMake) aynı SVG'leri kullanır, üçü birebir aynı görünür. Satırlar sayfaya sığdığı kadar
 * bölünür, her sayfa eksenini yeniden çizer. Seçenekler (kâğıt, gece saatleri, çubuk yazıları, ağ durumu barı, kapalı gölgesi, satır
 * özeti) değişince ön izleme hemen yenilenir.
 *
 * Satır özeti: görünen aralıkta oturum sayısı ve süresi, düzgün kapanmayan, ağda çevrim içi süre ve oranı (bilinen süreye göre).
 */
qx.Class.define("ankamon.ui.sessions.TimelineReport", {
  type: "static",

  statics: {
    INK: "#1f2933",
    MUTED: "#5f6b7a",
    GRID: "#e3e7ec",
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
    /** Kâğıt boyutları (mm) ve kenar boşluğu. */
    PAPERS: { a4l: [297, 210, "A4 yatay", "A4", "landscape"], a4p: [210, 297, "A4 dikey", "A4", "portrait"],
      a3l: [420, 297, "A3 yatay", "A3", "landscape"] },
    MARGIN_MM: 10,
    PX_PER_MM: 96 / 25.4,

    /**
     * @param data {Map} {from, to: epoch sn, rows: [{key, label, bars: [{start, end, state, label}], presence: [{start, end, on}]|null,
     *   off: [{start, end}]}], byDevice, rowHeader, filter: süzgeç açıklaması, nightsHidden, states: {durum: açıklama}}
     */
    open(data) {
      const root = qx.core.Init.getApplication().getRoot().getBounds() || { width: 1280, height: 800 };
      const D = ankamon.ui.Dialog;
      const win = D.window("Zaman çizelgesi raporu", Math.min(1240, root.width - 30), { maximizable: true });
      win.set({ height: Math.min(900, root.height - 30), contentPadding: 10, resizable: true });
      win.setLayout(new qx.ui.layout.VBox(8));

      const body = new qx.ui.container.Composite(new qx.ui.layout.HBox(10));
      const side = new qx.ui.container.Composite(new qx.ui.layout.VBox(6)).set({ width: 250, allowGrowX: false });
      const label = t => new qx.ui.basic.Label(t).set({ font: "bold", marginTop: 6 });
      const title = new qx.ui.form.TextField("Oturum zaman çizelgesi").set({ liveUpdate: true });
      const note = new qx.ui.form.TextArea("").set({ placeholder: "Rapora eklenecek açıklama (isteğe bağlı)", height: 56, liveUpdate: true });
      const paper = new qx.ui.form.SelectBox();
      Object.entries(this.PAPERS).forEach(([id, p]) => paper.add(new qx.ui.form.ListItem(p[2], null, id)));
      const check = (text, value, enabled = true) => new qx.ui.form.CheckBox(text).set({ value: value && enabled, enabled });
      const opt = {
        nights: check(`Gece saatlerini gizle (${ankamon.ui.sessions.Timeline.nightHoursText()})`, !!data.nightsHidden),
        labels: check("Çubuklara ad yaz", true),
        presence: check("Ağ durumu barı (çevrim içi / dışı)", true, !!data.byDevice),
        off: check("Cihaz kapalı gölgesi", true, !!data.byDevice),
        legend: check("Renk açıklaması", true),
        table: check("Satır özeti tablosu", true)
      };
      side.add(label("Başlık"));
      side.add(title);
      side.add(note);
      side.add(label("Kâğıt"));
      side.add(paper);
      side.add(label("İçerik"));
      Object.values(opt).forEach(c => side.add(c));
      const pages = new qx.ui.basic.Label("").set({ rich: true, textColor: "app-muted", marginTop: 10, wrap: true });
      side.add(pages);
      body.add(side);

      const frame = new qx.ui.embed.Html("").set({ allowGrowX: true, allowGrowY: true, minHeight: 200 });
      frame.setHtml('<iframe title="Zaman çizelgesi raporu" style="width:100%;height:100%;border:0;background:#e8eaed"></iframe>');
      body.add(frame, { flex: 1 });
      win.add(body, { flex: 1 });

      const settings = () => ({
        title: title.getValue() || "Oturum zaman çizelgesi",
        note: note.getValue() || "",
        paper: paper.getSelection()[0].getModel(),
        nights: opt.nights.getValue(),
        labels: opt.labels.getValue(),
        presence: opt.presence.getValue(),
        off: opt.off.getValue(),
        legend: opt.legend.getValue(),
        table: opt.table.getValue()
      });
      let svgs = [];
      let timer = null;
      const draw = () => {
        timer = null;
        const node = this.__frame(frame);
        if (!node) {
          frame.addListenerOnce("appear", () => qx.event.Timer.once(draw, null, 0));
          return;
        }
        const s = settings();
        svgs = this.pages(data, s);
        const scroll = node.contentWindow && node.contentWindow.document.scrollingElement ? node.contentWindow.document.scrollingElement.scrollTop : 0;
        node.onload = () => {
          node.onload = null;
          if (node.contentWindow && node.contentWindow.document.scrollingElement) {
            node.contentWindow.document.scrollingElement.scrollTop = scroll;
          }
        };
        node.srcdoc = this.html(svgs, s);
        pages.setValue(`${svgs.length} sayfa · ${data.rows.length} satır`);
      };
      const redraw = () => {
        if (timer) {
          clearTimeout(timer);
        }
        timer = setTimeout(draw, 150);
      };
      title.addListener("changeValue", redraw);
      note.addListener("changeValue", redraw);
      paper.addListener("changeSelection", redraw);
      Object.values(opt).forEach(c => c.addListener("changeValue", redraw));

      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      const print = new qx.ui.form.Button("Yazdır…");
      print.addListener("execute", () => {
        const node = this.__frame(frame);
        if (node && node.contentWindow) {
          node.contentWindow.focus();
          node.contentWindow.print();
        }
      });
      const pdf = new qx.ui.form.Button("PDF indir");
      pdf.addListener("execute", async () => {
        pdf.set({ enabled: false, label: "Hazırlanıyor…" });
        try {
          const s = settings();
          const pdfMake = await ankamon.ui.table.GridExport.loadPdfMake();
          await pdfMake.createPdf(this.pdfDoc(this.pages(data, s), s)).download(
            ankamon.ui.table.GridExport.fileName({ title: s.title, at: new Date() }, "pdf"));
        } catch (e) {
          D.alert("PDF oluşturulamadı: " + (e && e.message ? e.message : e));
        } finally {
          if (!pdf.isDisposed()) {
            pdf.set({ enabled: true, label: "PDF indir" });
          }
        }
      });
      D.buttons(win, [close, print, pdf]);
      win.addListener("close", () => timer && clearTimeout(timer));
      win.open();
      qx.event.Timer.once(draw, null, 0);
      return win;
    },

    __frame(widget) {
      const el = widget.getContentElement().getDomElement();
      return el ? el.querySelector("iframe") : null;
    },

    __esc(v) {
      return String(v === null || v === undefined ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    },

    /** SVG metni. @param o {Map?} {anchor, color, size, bold} */
    __text(x, y, text, o = {}) {
      return `<text x="${(+x).toFixed(1)}" y="${(+y).toFixed(1)}" font-family="Roboto, sans-serif" font-size="${o.size || 9}"` +
        `${o.bold ? ' font-weight="bold"' : ""} fill="${o.color || this.MUTED}" text-anchor="${o.anchor || "start"}">${this.__esc(text)}</text>`;
    },

    /** Metnin yaklaşık genişliği (px; Roboto ortalaması) ve sığmayanı «…» ile kısaltma. */
    __width(text, size) {
      return String(text).length * size * 0.56;
    },

    __fit(text, size, room) {
      const s = String(text);
      const max = Math.floor(room / (size * 0.56));
      if (max <= 0) {
        return "";
      }
      return s.length > max ? s.slice(0, Math.max(1, max - 1)) + "…" : s;
    },

    __rect(x, y, w, h, fill, extra = "") {
      return `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${Math.max(0, w).toFixed(2)}" height="${h.toFixed(2)}" fill="${fill}"${extra}/>`;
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
      const P = this.PAPERS[s.paper] || this.PAPERS.a4l;
      const W = Math.round((P[0] - 2 * this.MARGIN_MM) * this.PX_PER_MM);
      const Hh = Math.round((P[1] - 2 * this.MARGIN_MM) * this.PX_PER_MM);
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
      const labelW = Math.min(Math.round(W * 0.28), Math.max(90, 12 + Math.max(0, ...data.rows.map(r => this.__width(r.label, 9.5)))));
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
      const noteLines = s.note ? this.__wrap(s.note, 10, W).slice(0, 4) : [];
      const head = first => {
        let out = "";
        let y = 0;
        if (first) {
          out += this.__text(0, 18, s.title, { size: 17, bold: true, color: this.INK });
          y = 24;
          info.forEach(line => {
            y += 13;
            out += this.__text(0, y, line, { size: 10 });
          });
          noteLines.forEach(line => {
            y += 13;
            out += this.__text(0, y, line, { size: 10, color: this.INK });
          });
          y += 8;
        } else {
          out += this.__text(0, 13, s.title, { size: 11, bold: true, color: this.INK }) + this.__text(W, 13, period, { size: 9, anchor: "end" });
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
          out += `<line x1="${px.toFixed(2)}" y1="${top + axisH - 6}" x2="${px.toFixed(2)}" y2="${bottom}" stroke="${this.GRID}" stroke-width="0.6"/>`;
        });
        let lastEnd = -Infinity;
        tk.minor.forEach(m => {
          const px = x(m.t);
          const w = this.__width(m.label, 8.5);
          if (px - w / 2 > lastEnd + 4 && px + w / 2 < plotX + plotW + 2) {
            out += this.__text(px, top + axisH - 9, m.label, { size: 8.5, anchor: "middle" });
            lastEnd = px + w / 2;
          }
        });
        let lastMajor = -Infinity;
        tk.major.forEach(m => {
          const px = x(m.t);
          out += `<line x1="${px.toFixed(2)}" y1="${top}" x2="${px.toFixed(2)}" y2="${bottom}" stroke="#80868b" stroke-width="1"/>`;
          if (px > lastMajor + 4) {
            out += this.__text(px + 3, top + 9, m.label, { size: 9, bold: true, color: this.INK });
            lastMajor = px + 3 + this.__width(m.label, 9) + 6;
          }
        });
        out += `<line x1="${plotX}" y1="${top + axisH - 0.5}" x2="${plotX + plotW}" y2="${top + axisH - 0.5}" stroke="#9aa5b1" stroke-width="1"/>`;
        out += this.__text(4, top + axisH - 9, data.rowHeader, { size: 9.5, bold: true, color: this.INK });
        return out;
      };

      const row = (r, y, odd) => {
        let out = odd ? this.__rect(0, y, W, rowH, "#1f2933", ' fill-opacity="0.035"') : "";
        if (s.off) {
          r.off.forEach(o => {
            const a = x(o.start);
            const b = x(o.end);
            if (b > a) {
              out += this.__rect(a, y, b - a, rowH, "#5f6368", ' fill-opacity="0.13"');
            }
          });
        }
        const barY = 3 * k();
        const barH = 12 * k();
        out += this.__text(4, y + barY + barH / 2 + 3.5, this.__fit(r.label, 9.5, labelW - 10), { size: 9.5, color: this.INK });
        r.bars.forEach(b => {
          if (b.end < from || b.start > to) {
            return;
          }
          const a = x(b.start);
          const w = Math.max(1.2, x(b.end) - a);
          const c = this.COLORS[b.state] || this.COLORS.web;
          out += `<rect x="${a.toFixed(2)}" y="${(y + barY).toFixed(2)}" width="${w.toFixed(2)}" height="${barH.toFixed(2)}" rx="2" fill="${c[0]}" stroke="${c[1]}" stroke-width="0.8"/>`;
          if (s.labels && w > 18) {
            const t = this.__fit(b.label, 8, w - 6);
            if (t && t !== "…") {
              out += this.__text(a + 3, y + barY + barH / 2 + 3, t, { size: 8, color: c[2] });
            }
          }
        });
        if (presence && r.presence) {
          r.presence.forEach(p => {
            const a = x(p.start);
            const b = x(p.end);
            if (b > a) {
              out += this.__rect(a, y + barY + barH + 3 * k(), b - a, 4, p.on === null ? this.PR_BLIND : p.on ? this.PR_ON : this.PR_OFF);
            }
          });
        }
        out += `<line x1="0" y1="${y + rowH - 0.25}" x2="${W}" y2="${y + rowH - 0.25}" stroke="${this.GRID}" stroke-width="0.5"/>`;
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
          svg += this.__text(plotX, top + axisH + 16, "Bu aralıkta süzgece uyan satır yok.", { size: 10 });
        }
        out.push(svg);
        i += per;
      } while (i < data.rows.length);

      if (s.table && data.rows.length) {
        out.push(...this.__tablePages(data, s, W, Hh, from, to));
      }
      return out.map((svg, n) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Hh}" viewBox="0 0 ${W} ${Hh}">${svg}` +
        this.__text(W / 2, Hh - 3, `${n + 1} / ${out.length}`, { size: 8.5, anchor: "middle" }) +
        this.__text(W, Hh - 3, "Ankamon", { size: 8, anchor: "end" }) + "</svg>");
    },

    /** Açıklama metnini satırlara böler (yaklaşık genişlikle). */
    __wrap(text, size, width) {
      const max = Math.max(10, Math.floor(width / (size * 0.56)));
      const lines = [];
      String(text).split(/\n/).forEach(par => {
        let line = "";
        par.split(/\s+/).forEach(word => {
          if ((line + " " + word).trim().length > max) {
            if (line) {
              lines.push(line);
            }
            line = word;
          } else {
            line = (line + " " + word).trim();
          }
        });
        lines.push(line);
      });
      return lines;
    },

    /** Renk açıklaması (yalnız raporda bulunan durumlar), satır satır sığdırılarak. @return {Map} {svg, bottom} */
    __legend(data, s, W, top) {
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
        const w = 18 + this.__width(it.text, 9) + 14;
        if (x + w > W && x > 0) {
          x = 0;
          y += 14;
        }
        if (it.kind === "line") {
          svg += this.__rect(x, y - 5, 12, 4, it.c[0]);
        } else {
          svg += `<rect x="${x}" y="${y - 8}" width="12" height="10" rx="2" fill="${it.c[0]}" stroke="${it.c[1]}" stroke-width="0.8"/>`;
        }
        svg += this.__text(x + 16, y + 1, it.text, { size: 9, color: this.INK });
        x += w;
      });
      return { svg, bottom: items.length ? y + 4 : top };
    },

    /** Satır özeti tablosu sayfaları. */
    __tablePages(data, s, W, Hh, from, to) {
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
        let svg = o.fill ? this.__rect(0, y, W, rowH, o.fill) : "";
        cells.forEach((c, k) => {
          const right = k > 0;
          const tx = right ? xs[k] + widths[k] * W - 6 : 6;
          svg += this.__text(tx, y + 12, this.__fit(c, 9, widths[k] * W - 12), { size: 9, color: this.INK, bold: o.bold, anchor: right ? "end" : "start" });
        });
        return svg + `<line x1="0" y1="${y + rowH - 0.25}" x2="${W}" y2="${y + rowH - 0.25}" stroke="${this.GRID}" stroke-width="0.5"/>`;
      };
      const all = rows.concat([total]);
      while (i < all.length) {
        let svg = this.__text(0, 16, `${s.title} — satır özeti`, { size: 13, bold: true, color: this.INK });
        svg += this.__text(0, 30, `${F.dateTime(from * 1000)} – ${F.dateTime(to * 1000)} · oturum ve çevrim içi süreleri yalnız bu aralık içinde sayılır`, { size: 9 });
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
    },

    // ---- ön izleme / yazdırma / PDF

    html(svgs, s) {
      const P = this.PAPERS[s.paper] || this.PAPERS.a4l;
      const W = Math.round(P[0] * this.PX_PER_MM);
      return `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>${this.__esc(s.title)}</title><style>
:root{color-scheme:light}
body{margin:0;padding:16px 0;background:#e8eaed;font-family:Roboto,"Segoe UI",system-ui,sans-serif}
.page{box-sizing:border-box;width:${W}px;max-width:calc(100% - 32px);margin:0 auto 16px;padding:${(this.MARGIN_MM / P[0] * 100).toFixed(3)}%;
  background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.25)}
.page svg{display:block;width:100%;height:auto}
@page{size:${P[3]} ${P[4]};margin:${this.MARGIN_MM}mm}
@media print{body{padding:0;background:#fff}.page{width:auto;max-width:none;margin:0;padding:0;box-shadow:none;break-after:page;
  print-color-adjust:exact;-webkit-print-color-adjust:exact}.page:last-child{break-after:auto}}
</style></head><body>${svgs.map(svg => `<div class="page">${svg}</div>`).join("")}</body></html>`;
    },

    pdfDoc(svgs, s) {
      const P = this.PAPERS[s.paper] || this.PAPERS.a4l;
      const pt = 72 / 25.4;
      const margin = this.MARGIN_MM * pt;
      return {
        pageSize: P[3], pageOrientation: P[4], pageMargins: [margin, margin, margin, margin],
        info: { title: "Ankamon — " + s.title, creator: "Ankamon" },
        defaultStyle: { font: "Roboto" },
        content: svgs.map((svg, i) => ({ svg, width: (P[0] - 2 * this.MARGIN_MM) * pt - 1, pageBreak: i ? "before" : undefined }))
      };
    }
  }
});
