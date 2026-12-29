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
 * Sağlık ▸ Rapor ▸ «Rapor oluştur…» (kullanıcı isteği 2026-12-20): grid'de süzülen bulguların grafikli raporu. Ekranda
 * incelenir (pencere büyütülebilir), yazdırılır ya da PDF olarak indirilir. Üçü de aynı modelden (__model) çizilir:
 *   - özet sayılar, gün/ay başına başlayan bulgu, günün saatlerine dağılım, en çok görülen bulgular ve cihazlar (SVG),
 *   - cihaz × bulgu özeti ve kayıtların tablosu.
 * Ekran ve yazdırma: kendi sayfasında (iframe) HTML — kâğıt gibi hep açık zemin, uygulama temasından bağımsız. PDF: pdfmake
 * (ui.table.GridExport.loadPdfMake), grafikler vektör. Grafikler tek seri olduğundan tek renk taşır; değerler çubuğun
 * ucunda yazılıdır.
 */
qx.Class.define("ankamon.ui.anomaly.ReportWindow", {
  type: "static",

  statics: {
    INK: "#1f2933",
    MUTED: "#5f6b7a",
    GRID: "#e3e7ec",
    BAR: "#257de0",
    /** Tabloya en çok bu kadar kayıt yazılır (fazlası raporda söylenir; grafik ve özetler hepsinden). */
    MAX_ROWS: 1000,
    TOP: 10,

    /**
     * @param data {Map} {scopes: [{label, rows: kayıtlar, filter: süzgeç açıklaması}], from, to: dönem (epoch sn; from 0 = tümü),
     *   period: dönem adı}
     */
    open(data) {
      const root = qx.core.Init.getApplication().getRoot().getBounds() || { width: 1280, height: 800 };
      const D = ankamon.ui.Dialog;
      const win = D.window("Sağlık raporu", Math.min(1000, root.width - 40), { maximizable: true });
      win.set({ height: Math.min(860, root.height - 40), contentPadding: 10, resizable: true });
      let model = this.__model(data, data.scopes[0]);
      const frame = new qx.ui.embed.Html("").set({ allowGrowX: true, allowGrowY: true, minHeight: 200 });
      const show = () => {
        frame.setHtml('<iframe title="Sağlık raporu" style="width:100%;height:100%;border:0;background:#fff"></iframe>');
        const draw = () => {
          const node = this.__frame(frame);
          if (node) {
            node.srcdoc = this.__html(model);
          }
        };
        if (this.__frame(frame)) {
          draw();
        } else {
          frame.addListenerOnce("appear", () => qx.event.Timer.once(draw, null, 0));
        }
      };
      if (data.scopes.length > 1) {
        const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
        row.add(new qx.ui.basic.Label("Rapora girenler:"));
        const pick = new qx.ui.form.SelectBox().set({ minWidth: 320 });
        data.scopes.forEach(s => pick.add(new qx.ui.form.ListItem(`${s.label} (${s.rows.length} kayıt)`, null, s)));
        pick.addListener("changeSelection", e => {
          model = this.__model(data, e.getData()[0].getModel());
          show();
        });
        row.add(pick);
        win.add(row);
      }
      win.add(frame, { flex: 1 });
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
          const pdfMake = await ankamon.ui.table.GridExport.loadPdfMake();
          await pdfMake.createPdf(this.__pdfDoc(model)).download(
            ankamon.ui.table.GridExport.fileName({ title: "Sağlık raporu", at: model.at }, "pdf"));
        } catch (e) {
          D.alert("PDF oluşturulamadı: " + (e && e.message ? e.message : e));
        } finally {
          if (!pdf.isDisposed()) {
            pdf.set({ enabled: true, label: "PDF indir" });
          }
        }
      });
      D.buttons(win, [close, print, pdf]);
      show();
      win.open();
      return win;
    },

    __frame(widget) {
      const el = widget.getContentElement().getDomElement();
      return el ? el.querySelector("iframe") : null;
    },

    // ---- model

    __model(data, scope) {
      const F = ankamon.util.Format;
      const at = new Date();
      const now = data.to;
      const rows = scope.rows.slice().sort((a, b) => b.started_at - a.started_at);
      // «Tümü» döneminde eksen ilk kayıttan başlar; dönemden önce başlayıp süren kayıt dönem içi süresiyle sayılır.
      const first = rows.length ? rows[rows.length - 1].started_at : now;
      const from = data.from || first;
      const within = a => Math.max(0, Math.min(a.ended_at || now, now) - Math.max(a.started_at, from));
      const count = key => {
        const m = new Map();
        rows.forEach(a => m.set(a[key], (m.get(a[key]) || 0) + 1));
        return [...m].map(([label, value]) => ({ label: String(label || "—"), value })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, "tr"));
      };
      const kinds = count("kindLabel");
      const devices = count("device");
      const groups = new Map();
      rows.forEach(a => {
        const key = a.host + "\u0000" + a.kind;
        const g = groups.get(key) || { device: a.device, kind: a.kindLabel, count: 0, total: 0, last: 0, open: false };
        g.count++;
        g.total += within(a);
        g.last = Math.max(g.last, a.started_at);
        g.open = g.open || !a.ended_at;
        groups.set(key, g);
      });
      // byDevice: cihaz adına göre (Rapor ▸ «Kullanıcı davranışları» — ekrandaki sırayla aynı).
      const summary = [...groups.values()].sort((a, b) =>
        (scope.byDevice ? String(a.device).localeCompare(String(b.device), "tr", { numeric: true }) : 0) || b.total - a.total);
      const hours = Array.from({ length: 24 }, (_, h) => ({ label: String(h).padStart(2, "0"), value: 0 }));
      rows.forEach(a => hours[new Date(a.started_at * 1000).getHours()].value++);
      const time = this.__timeline(rows, from, now);
      return {
        at, rows, kinds, devices, hours, time, summary, filter: scope.filter || "", scope: scope.label,
        period: `${data.period}: ${F.dateTime(from * 1000)} – ${F.dateTime(now * 1000)}`,
        tiles: [
          ["Kayıt", rows.length], ["Etkilenen cihaz", devices.length], ["Bulgu türü", kinds.length],
          ["Şu an süren", rows.filter(a => !a.ended_at).length], ["Toplam süre", F.span(rows.reduce((s, a) => s + within(a), 0))]
        ]
      };
    },

    /** Başlayan bulgular: 2 güne dek saat, 92 güne dek gün, daha uzunda ay başına (boş dilimler 0 ile). */
    __timeline(rows, from, to) {
      const days = (to - from) / 86400;
      const unit = days <= 2 ? "saat" : days <= 92 ? "gün" : "ay";
      const p2 = n => String(n).padStart(2, "0");
      const cut = d => (unit === "saat" ? new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours())
        : unit === "gün" ? new Date(d.getFullYear(), d.getMonth(), d.getDate()) : new Date(d.getFullYear(), d.getMonth(), 1));
      const next = d => (unit === "saat" ? new Date(d.getTime() + 3600000)
        : unit === "gün" ? new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1) : new Date(d.getFullYear(), d.getMonth() + 1, 1));
      const label = d => (unit === "saat" ? `${p2(d.getDate())}.${p2(d.getMonth() + 1)} ${p2(d.getHours())}:00`
        : unit === "gün" ? `${p2(d.getDate())}.${p2(d.getMonth() + 1)}` : `${p2(d.getMonth() + 1)}.${d.getFullYear()}`);
      const bins = [];
      const index = new Map();
      for (let d = cut(new Date(from * 1000)); d.getTime() <= to * 1000 && bins.length < 600; d = next(d)) {
        index.set(d.getTime(), bins.length);
        bins.push({ label: label(d), value: 0 });
      }
      let before = 0;
      rows.forEach(a => {
        const i = a.started_at < from ? undefined : index.get(cut(new Date(a.started_at * 1000)).getTime());
        if (i === undefined) {
          before++;
        } else {
          bins[i].value++;
        }
      });
      return { unit, bins, before };
    },

    // ---- grafikler (SVG; hem HTML'de hem pdfmake'te çizilir: yalnız temel öğeler ve öznitelikler)

    __esc(v) {
      return String(v === null || v === undefined ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    },

    __text(x, y, text, anchor = "start", color = null, size = 10) {
      return `<text x="${x}" y="${y}" font-family="Roboto, sans-serif" font-size="${size}" fill="${color || this.MUTED}" text-anchor="${anchor}">${this.__esc(text)}</text>`;
    },

    /** Dik çubuklar (zaman ve saat dağılımı): sıfırdan başlar, üç yatay kılavuz, eksende seyrek etiket. */
    __columns(bins, width, height) {
      const left = 34;
      const bottom = 20;
      const top = 10;
      const plotW = width - left - 6;
      const plotH = height - top - bottom;
      const max = Math.max(1, ...bins.map(b => b.value));
      const raw = max / 3;
      const pow = Math.pow(10, Math.floor(Math.log10(raw)));
      const step = Math.max(1, [1, 2, 5, 10].map(m => m * pow).find(s => s >= raw));
      const ceil = Math.ceil(max / step) * step;
      const y = v => top + plotH - plotH * v / ceil;
      let out = "";
      for (let v = 0; v <= ceil; v += step) {
        out += `<line x1="${left}" y1="${y(v).toFixed(1)}" x2="${width - 6}" y2="${y(v).toFixed(1)}" stroke="${this.GRID}" stroke-width="1"/>`
          + this.__text(left - 6, (y(v) + 3.5).toFixed(1), v, "end");
      }
      const slot = plotW / bins.length;
      const barW = Math.max(1, Math.min(24, slot - Math.min(2, slot * 0.25)));
      const every = Math.max(1, Math.ceil(bins.length / Math.floor(plotW / (String(bins[0].label).length * 5.5 + 14))));
      bins.forEach((b, i) => {
        const x = left + slot * i + (slot - barW) / 2;
        if (b.value) {
          const h = plotH * b.value / ceil;
          const r = Math.min(3, barW / 2, h);
          const t = top + plotH - h;
          const base = top + plotH;
          out += `<path d="M${x.toFixed(2)} ${base} L${x.toFixed(2)} ${(t + r).toFixed(2)} Q${x.toFixed(2)} ${t.toFixed(2)} ${(x + r).toFixed(2)} ${t.toFixed(2)} `
            + `L${(x + barW - r).toFixed(2)} ${t.toFixed(2)} Q${(x + barW).toFixed(2)} ${t.toFixed(2)} ${(x + barW).toFixed(2)} ${(t + r).toFixed(2)} L${(x + barW).toFixed(2)} ${base} Z" fill="${this.BAR}"/>`;
        }
        // Fare hedefi çubuktan büyük: bütün dilim (ipucu yalnız ekranda; PDF'te görünmez).
        out += `<rect x="${(left + slot * i).toFixed(2)}" y="${top}" width="${slot.toFixed(2)}" height="${plotH}" fill="#ffffff" fill-opacity="0"><title>${this.__esc(b.label)}: ${b.value} kayıt</title></rect>`;
        if (i % every === 0) {
          out += this.__text((left + slot * (i + 0.5)).toFixed(1), height - 5, b.label, "middle");
        }
      });
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${out}</svg>`;
    },

    /** Yatay çubuklar (en çok görülenler): ad solda, değer çubuğun ucunda; ilk TOP satır, kalanı «Diğer». */
    __bars(items, width) {
      const shown = items.slice(0, this.TOP);
      const rest = items.slice(this.TOP);
      if (rest.length) {
        shown.push({ label: `Diğer (${rest.length})`, value: rest.reduce((s, i) => s + i.value, 0), other: true });
      }
      const rowH = 20;
      const left = Math.round(width * 0.42);
      const plotW = width - left - 40;
      const max = Math.max(1, ...shown.map(i => i.value));
      const chars = Math.floor((left - 10) / 5.6);
      let out = "";
      shown.forEach((item, i) => {
        const y = i * rowH;
        const w = Math.max(2, plotW * item.value / max);
        const label = item.label.length > chars ? item.label.slice(0, chars - 1) + "…" : item.label;
        out += this.__text(left - 8, y + 14, label, "end", this.INK)
          + `<path d="M${left} ${y + 4} L${(left + w - 2).toFixed(1)} ${y + 4} Q${(left + w).toFixed(1)} ${y + 4} ${(left + w).toFixed(1)} ${y + 6} `
          + `L${(left + w).toFixed(1)} ${y + 14} Q${(left + w).toFixed(1)} ${y + 16} ${(left + w - 2).toFixed(1)} ${y + 16} L${left} ${y + 16} Z" fill="${item.other ? "#9aa5b1" : this.BAR}"/>`
          + this.__text((left + w + 6).toFixed(1), y + 14, item.value, "start", this.INK)
          + `<rect x="0" y="${y}" width="${width}" height="${rowH}" fill="#ffffff" fill-opacity="0"><title>${this.__esc(item.label)}: ${item.value} kayıt</title></rect>`;
      });
      const height = Math.max(rowH, shown.length * rowH);
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${out}</svg>`;
    },

    /** [başlık, svg, not] — sırası: zaman (tam genişlik), bulgular, cihazlar, saatler. */
    __charts(m, full, half) {
      return {
        time: [`Başlayan bulgular (${m.time.unit} başına)`, this.__columns(m.time.bins, full, 170),
          m.time.before ? `${m.time.before} kayıt dönemden önce başlamış, grafikte yok.` : ""],
        kinds: ["En çok görülen bulgular", this.__bars(m.kinds, half), ""],
        devices: ["En çok bulgu görülen cihazlar", this.__bars(m.devices, half), ""],
        hours: ["Başlama saati (günün saatlerine dağılım)", this.__columns(m.hours, full, 130), ""]
      };
    },

    __tables(m) {
      const F = ankamon.util.Format;
      return {
        summary: { title: "Cihaz ve bulgu özeti", head: ["Cihaz", "Bulgu", "Sayı", "Toplam süre", "Son başlangıç", "Şu an"],
          rows: m.summary.slice(0, this.MAX_ROWS).map(g => [g.device, g.kind, g.count, F.span(g.total), F.dateTime(g.last * 1000), g.open ? "Sürüyor" : "—"]),
          more: Math.max(0, m.summary.length - this.MAX_ROWS) },
        records: { title: "Kayıtlar", head: ["Cihaz", "Bulgu", "Başlangıç", "Bitiş", "Süre", "Ayrıntı"],
          rows: m.rows.slice(0, this.MAX_ROWS).map(a => [a.device, a.kindLabel, F.dateTime(a.started_at * 1000),
            a.ended_at ? F.dateTime(a.ended_at * 1000) : "Sürüyor", F.span((a.ended_at || m.at.getTime() / 1000) - a.started_at), a.text]),
          more: Math.max(0, m.rows.length - this.MAX_ROWS) }
      };
    },

    __info(m) {
      return [m.period, m.filter ? `Süzgeç: ${m.filter}` : "Süzgeç yok", `Oluşturma: ${m.at.toLocaleString("tr-TR")}`];
    },

    // ---- ekran / yazdırma

    __html(m) {
      const e = this.__esc;
      const c = this.__charts(m, 900, 440);
      const fig = ([title, svg, note], cls = "") =>
        `<figure class="${cls}"><figcaption>${e(title)}</figcaption>${svg}${note ? `<p class="note">${e(note)}</p>` : ""}</figure>`;
      const table = t => `<h2>${e(t.title)}</h2><table><thead><tr>${t.head.map(h => `<th>${e(h)}</th>`).join("")}</tr></thead><tbody>`
        + t.rows.map(r => `<tr>${r.map(v => `<td>${e(v)}</td>`).join("")}</tr>`).join("") + "</tbody></table>"
        + (t.more ? `<p class="note">İlk ${this.MAX_ROWS} satır yazıldı; ${t.more} satır daha var (grafikler hepsini sayar).</p>` : "");
      const t = this.__tables(m);
      return `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>Ankamon — Sağlık raporu</title><style>
:root{color-scheme:light}
body{font:13px/1.45 Roboto,"Segoe UI",system-ui,sans-serif;color:${this.INK};background:#fff;margin:0 auto;padding:20px 24px;max-width:940px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:24px 0 8px}
.info{color:${this.MUTED};margin:0 0 16px;font-size:12px}.note{color:${this.MUTED};font-size:11px;margin:4px 0}
.tiles{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:16px}
.tile{flex:1 1 130px;border:1px solid ${this.GRID};border-radius:8px;padding:8px 12px}
.tile b{display:block;font-size:20px;font-weight:600}.tile span{color:${this.MUTED};font-size:12px}
figure{margin:0 0 18px;break-inside:avoid}figcaption{font-weight:600;margin-bottom:6px}svg{width:100%;height:auto;display:block}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:24px}
@media screen and (max-width:640px){.pair{grid-template-columns:1fr}}
table{border-collapse:collapse;width:100%;font-size:11.5px}th,td{text-align:left;vertical-align:top;padding:4px 6px;border-bottom:1px solid ${this.GRID};overflow-wrap:anywhere}
th{background:#f4f6f8}thead{display:table-header-group}tr{break-inside:avoid}
@page{size:A4;margin:12mm}@media print{body{padding:0;max-width:none;print-color-adjust:exact;-webkit-print-color-adjust:exact}}
</style></head><body><h1>Sağlık raporu</h1><p class="info">${this.__info(m).map(e).join("<br>")}</p>
<div class="tiles">${m.tiles.map(([k, v]) => `<div class="tile"><b>${e(v)}</b><span>${e(k)}</span></div>`).join("")}</div>`
        + (m.rows.length ? fig(c.time) + `<div class="pair">${fig(c.kinds)}${fig(c.devices)}</div>` + fig(c.hours) + table(t.summary) + table(t.records)
          : "<p>Bu süzgece uyan kayıt yok.</p>") + "</body></html>";
    },

    // ---- PDF (pdfmake)

    __pdfDoc(m) {
      const width = 535; // A4 − 30'ar kenar boşluğu
      const half = 260;
      // Aynı grafikler ekran ölçüsünde çizilip kâğıda ölçeklenir (fit).
      const c = this.__charts(m, 760, 400);
      const fig = ([title, svg, note], w) => ({ unbreakable: true, margin: [0, 0, 0, 10], stack: [
        { text: title, bold: true, fontSize: 10, margin: [0, 0, 0, 4] }, { svg, width: w },
        note ? { text: note, fontSize: 7.5, color: this.MUTED } : ""] });
      const table = (t, widths) => [
        { text: t.title, bold: true, fontSize: 12, margin: [0, 10, 0, 4] },
        { fontSize: 7.5, table: { headerRows: 1, widths, body: [t.head.map(h => ({ text: h, bold: true, fillColor: "#f4f6f8" }))]
          .concat(t.rows.map(r => r.map(v => ({ text: String(v === null || v === undefined ? "" : v) })))) },
          layout: { hLineWidth: () => 0.5, vLineWidth: () => 0, hLineColor: () => "#d5dae0", paddingTop: () => 2, paddingBottom: () => 2,
            paddingLeft: () => 3, paddingRight: () => 3 } },
        t.more ? { text: `İlk ${this.MAX_ROWS} satır yazıldı; ${t.more} satır daha var.`, fontSize: 7.5, color: this.MUTED } : ""
      ];
      const t = this.__tables(m);
      const body = !m.rows.length ? [{ text: "Bu süzgece uyan kayıt yok." }] : [
        fig(c.time, width),
        { columns: [fig(c.kinds, half), fig(c.devices, half)], columnGap: 15 },
        fig(c.hours, width),
        ...table(t.summary, ["*", "*", 30, 75, 80, 45]),
        ...table(t.records, [90, 85, 70, 70, 60, "*"])
      ];
      return {
        pageSize: "A4", pageMargins: [30, 30, 30, 36], info: { title: "Ankamon — Sağlık raporu", creator: "Ankamon" },
        defaultStyle: { font: "Roboto", fontSize: 9, color: this.INK },
        footer: (page, pages) => ({ text: `${page} / ${pages}`, alignment: "center", fontSize: 8, color: this.MUTED, margin: [0, 10, 0, 0] }),
        content: [
          { text: "Sağlık raporu", fontSize: 16, bold: true },
          { text: this.__info(m).join("\n"), fontSize: 8, color: this.MUTED, margin: [0, 2, 0, 8] },
          { margin: [0, 0, 0, 10], table: { widths: m.tiles.map(() => "*"), body: [m.tiles.map(([k, v]) => ({
            stack: [{ text: String(v), fontSize: 13, bold: true }, { text: k, fontSize: 8, color: this.MUTED }] }))] },
            layout: { hLineColor: () => "#d5dae0", vLineColor: () => "#d5dae0", hLineWidth: () => 0.5, vLineWidth: () => 0.5 } },
          ...body
        ]
      };
    }
  }
});
