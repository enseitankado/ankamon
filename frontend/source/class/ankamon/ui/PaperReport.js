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
 * Kâğıda çizilen raporların ortak penceresi ve çizim yardımcıları (Zaman çizelgesi raporu, Kullanımlar raporu).
 *
 * Her kâğıt sayfası TEK bir SVG'dir; ön izleme, yazdırma, PDF (pdfmake — ui.table.GridExport.loadPdfMake) ve resim çıktısı aynı SVG'leri
 * kullandığından birebir aynı görünür. Raporun kendisi yalnız seçenek denetimlerini ve sayfaların SVG'sini verir (bkz. open).
 */
qx.Class.define("ankamon.ui.PaperReport", {
  type: "static",

  statics: {
    INK: "#1f2933",
    MUTED: "#5f6b7a",
    GRID: "#e3e7ec",
    /** Kâğıt boyutları (mm): [en, boy, ad, pdfmake boyutu, yön]. */
    PAPERS: {
      a4l: [297, 210, "A4 yatay", "A4", "landscape"], a4p: [210, 297, "A4 dikey", "A4", "portrait"],
      a3l: [420, 297, "A3 yatay", "A3", "landscape"], a3p: [297, 420, "A3 dikey", "A3", "portrait"]
    },
    MARGIN_MM: 10,
    PX_PER_MM: 96 / 25.4,

    /**
     * Rapor penceresi: solda seçenekler, sağda ön izleme, altta Yazdır… / PDF indir / Diğer biçimler.
     * @param o {Map} {caption, paper: varsayılan kâğıt (PAPERS), title: varsayılan başlık, notePlaceholder?,
     *   controls: [String (alt başlık) | qx.ui.core.Widget] — değişince ön izleme yenilenir (changeValue / changeSelection / "redraw"),
     *   settings() → {Map} rapora özgü seçenekler, pages(s) → {String[]|Promise} sayfaların SVG'si (boyutu size(s)), info(svgs, s) → {String},
     *   exports: [[ad, işlev(s)]]? «Diğer biçimler» menüsüne eklenen (tablo) çıktılar}
     *   s: settings() + {title, note, paper}
     * @return {qx.ui.window.Window}
     */
    open(o) {
      const root = qx.core.Init.getApplication().getRoot().getBounds() || { width: 1280, height: 800 };
      const D = ankamon.ui.Dialog;
      const win = D.window(o.caption, Math.min(1240, root.width - 30), { maximizable: true });
      win.set({ height: Math.min(900, root.height - 30), contentPadding: 10, resizable: true });
      win.setLayout(new qx.ui.layout.VBox(8));

      const body = new qx.ui.container.Composite(new qx.ui.layout.HBox(10));
      const side = new qx.ui.container.Composite(new qx.ui.layout.VBox(6)).set({ paddingRight: 6 });
      const label = t => new qx.ui.basic.Label(t).set({ font: "bold", marginTop: 6 });
      const title = new qx.ui.form.TextField(o.title).set({ liveUpdate: true });
      const note = new qx.ui.form.TextArea("").set({ placeholder: o.notePlaceholder || "Rapora eklenecek açıklama (isteğe bağlı)", height: 56, liveUpdate: true });
      const paper = new qx.ui.form.SelectBox();
      Object.entries(this.PAPERS).forEach(([id, p]) => paper.add(new qx.ui.form.ListItem(p[2], null, id)));
      paper.setSelection([paper.getSelectables(true).find(i => i.getModel() === o.paper)]);
      side.add(label("Başlık"));
      side.add(title);
      side.add(note);
      side.add(label("Kâğıt"));
      side.add(paper);
      const controls = o.controls.map(c => typeof c === "string" ? label(c) : c);
      controls.forEach(c => side.add(c));
      const info = new qx.ui.basic.Label("").set({ rich: true, textColor: "app-muted", marginTop: 10, wrap: true });
      side.add(info);
      // Seçenekler pencereden uzunsa kendi içinde kayar.
      const scroll = new qx.ui.container.Scroll().set({ width: 272, minWidth: 272, scrollbarX: "off" });
      scroll.add(side);
      body.add(scroll);

      const frame = new qx.ui.embed.Html("").set({ allowGrowX: true, allowGrowY: true, minHeight: 200 });
      frame.setHtml(`<iframe title="${this.esc(o.caption)}" style="width:100%;height:100%;border:0;background:#e8eaed"></iframe>`);
      body.add(frame, { flex: 1 });
      win.add(body, { flex: 1 });

      const iframe = () => {
        const el = frame.getContentElement().getDomElement();
        return el ? el.querySelector("iframe") : null;
      };
      const settings = () => Object.assign({ title: title.getValue() || o.title, note: note.getValue() || "", paper: paper.getSelection()[0].getModel() }, o.settings());
      let svgs = [];
      let timer = null;
      let seq = 0;
      const draw = async () => {
        timer = null;
        const node = iframe();
        if (!node) {
          frame.addListenerOnce("appear", () => qx.event.Timer.once(draw, null, 0));
          return;
        }
        const turn = ++seq;
        const s = settings();
        let list;
        try {
          list = await o.pages(s);
        } catch (e) {
          turn === seq && !win.isDisposed() && info.setValue("Rapor hazırlanamadı: " + this.esc(e && e.message ? e.message : e));
          return;
        }
        if (turn !== seq || win.isDisposed()) {
          return; // bu arada seçenek değişti: yenisi çizilecek
        }
        svgs = list;
        const doc = () => (node.contentWindow && node.contentWindow.document.scrollingElement) || null;
        const top = doc() ? doc().scrollTop : 0;
        node.onload = () => {
          node.onload = null;
          if (doc()) {
            doc().scrollTop = top;
          }
        };
        node.srcdoc = this.html(svgs, s);
        info.setValue(o.info(svgs, s));
      };
      const redraw = () => {
        timer && clearTimeout(timer);
        timer = setTimeout(draw, 150);
      };
      title.addListener("changeValue", redraw);
      note.addListener("changeValue", redraw);
      [paper].concat(o.controls.filter(c => typeof c !== "string")).forEach(c => ["changeValue", "changeSelection", "redraw"].forEach(name => {
        if (qx.Class.supportsEvent(c.constructor, name)) {
          c.addListener(name, redraw);
        }
      }));

      const fileName = (s, ext) => ankamon.ui.table.GridExport.fileName({ title: s.title, at: new Date() }, ext);
      /** Süren iş boyunca düğme pasif; hata pencereyle söylenir. */
      const busy = async (button, work) => {
        const text = button.getLabel();
        button.set({ enabled: false, label: "Hazırlanıyor…" });
        try {
          const s = settings();
          await work(s, await o.pages(s));
        } catch (e) {
          D.alert("Çıktı oluşturulamadı: " + (e && e.message ? e.message : e));
        } finally {
          button.isDisposed() || button.set({ enabled: true, label: text });
        }
      };
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      const print = new qx.ui.form.Button("Yazdır…");
      print.addListener("execute", () => {
        const node = iframe();
        if (node && node.contentWindow) {
          node.contentWindow.focus();
          node.contentWindow.print();
        }
      });
      const pdf = new qx.ui.form.Button("PDF indir");
      pdf.addListener("execute", () => busy(pdf, async (s, list) => {
        const pdfMake = await ankamon.ui.table.GridExport.loadPdfMake();
        await pdfMake.createPdf(this.pdfDoc(list, s)).download(fileName(s, "pdf"));
      }));
      const more = new qx.ui.form.MenuButton("Diğer biçimler");
      const menu = new qx.ui.menu.Menu();
      const item = (text, tip, run) => {
        const b = new qx.ui.menu.Button(text).set({ toolTipText: tip || null });
        b.addListener("execute", run);
        menu.add(b);
      };
      item("Resim (.png)", "Her sayfa ayrı resim: mesajla göndermek ya da panoya asmak için", () => busy(more, async (s, list) => {
        for (let i = 0; i < list.length; i++) {
          this.save(await this.png(list[i], 2), fileName(s, list.length > 1 ? `${i + 1}.png` : "png"));
          await new Promise(done => setTimeout(done, 250)); // tarayıcı art arda inen dosyaları birleştirip atmasın
        }
      }));
      item("Çizim (.svg)", "Her sayfa ayrı dosya; büyütünce bozulmaz", () => busy(more, async (s, list) => {
        for (let i = 0; i < list.length; i++) {
          this.save(new Blob([list[i]], { type: "image/svg+xml" }), fileName(s, list.length > 1 ? `${i + 1}.svg` : "svg"));
          await new Promise(done => setTimeout(done, 250));
        }
      }));
      item("Web sayfası (.html)", "Ön izlemedeki sayfalar tek dosyada; her tarayıcıda açılır", () => busy(more, (s, list) =>
        this.save(new Blob([this.html(list, s)], { type: "text/html;charset=utf-8" }), fileName(s, "html"))));
      if (o.exports && o.exports.length) {
        menu.add(new qx.ui.menu.Separator());
        o.exports.forEach(([text, run]) => item(text, null, () => busy(more, run)));
      }
      more.setMenu(menu);
      D.buttons(win, [close, more, pdf, print]);
      win.addListener("close", () => timer && clearTimeout(timer));
      win.open();
      qx.event.Timer.once(draw, null, 0);
      return win;
    },

    // ---- çizim

    /** Sayfanın kenar boşlukları içinde kalan boyutu (px). @return {Number[]} [en, boy] */
    size(s) {
      const P = this.PAPERS[s.paper] || this.PAPERS.a4l;
      return [P[0], P[1]].map(mm => Math.round((mm - 2 * this.MARGIN_MM) * this.PX_PER_MM));
    },

    /** Sayfa içeriklerini numaralı, tam boy SVG'lere sarar. */
    wrapPages(list, s) {
      const [W, H] = this.size(s);
      return list.map((svg, n) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${svg}` +
        this.text(W / 2, H - 3, `${n + 1} / ${list.length}`, { size: 8.5, anchor: "middle" }) +
        this.text(W, H - 3, "Ankamon", { size: 8, anchor: "end" }) + "</svg>");
    },

    esc(v) {
      return String(v === null || v === undefined ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    },

    /** SVG metni. @param o {Map?} {anchor, color, size, bold} */
    text(x, y, text, o = {}) {
      return `<text x="${(+x).toFixed(1)}" y="${(+y).toFixed(1)}" font-family="Roboto, sans-serif" font-size="${o.size || 9}"` +
        `${o.bold ? ' font-weight="bold"' : ""} fill="${o.color || this.MUTED}" text-anchor="${o.anchor || "start"}">${this.esc(text)}</text>`;
    },

    /** Metnin yaklaşık genişliği (px; Roboto ortalaması). */
    width(text, size) {
      return String(text).length * size * 0.56;
    },

    /** Sığmayan metni «…» ile kısaltır. */
    fit(text, size, room) {
      const s = String(text);
      const max = Math.floor(room / (size * 0.56));
      if (max <= 0) {
        return "";
      }
      return s.length > max ? s.slice(0, Math.max(1, max - 1)) + "…" : s;
    },

    rect(x, y, w, h, fill, extra = "") {
      return `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${Math.max(0, w).toFixed(2)}" height="${h.toFixed(2)}" fill="${fill}"${extra}/>`;
    },

    /** Açıklama metnini satırlara böler (yaklaşık genişlikle). */
    wrap(text, size, width) {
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

    // ---- çıktılar

    html(svgs, s) {
      const P = this.PAPERS[s.paper] || this.PAPERS.a4l;
      const W = Math.round(P[0] * this.PX_PER_MM);
      return `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>${this.esc(s.title)}</title><style>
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
    },

    /** Sayfanın resmi (beyaz zeminli, kenar boşluklu). @return {Promise} Blob */
    png(svg, scale) {
      return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
        const img = new Image();
        img.onerror = () => {
          URL.revokeObjectURL(url);
          reject(new Error("resim çizilemedi"));
        };
        img.onload = () => {
          const pad = Math.round(this.MARGIN_MM * this.PX_PER_MM * scale);
          const canvas = document.createElement("canvas");
          canvas.width = img.width * scale + 2 * pad;
          canvas.height = img.height * scale + 2 * pad;
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, pad, pad, img.width * scale, img.height * scale);
          URL.revokeObjectURL(url);
          canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error("resim çizilemedi"))), "image/png");
        };
        img.src = url;
      });
    },

    save(blob, name) {
      ankamon.ui.table.GridExport.save(blob, name);
    }
  }
});
