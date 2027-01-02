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
 * Oturumlar ▸ Kullanımlar ▸ «Rapor…» (kullanıcı isteği 2027-01-02: «grafikler olası tüm ihtiyaçları karşılayacak şekilde yazıcı raporu
 * olarak alınabilmeli, doğrudan yazdırma, pdf ve diğer seçenekler»).
 *
 * Dört sıralamadan istenenler (kullanıcılar / bilgisayarlar × kullanım / teneffüs), istenen dönemlerle ya da başka bir tarih aralığıyla
 * tek raporda toplanır. Her sıralama ve dönem bir karttır (ui.sessions.UsageRankingCards'ın kâğıt karşılığı): kürsü, çubuk grafik ve
 * dip not; istenirse ardından bütün sayılarıyla ayrıntı tablosu. Kartlar sayfada sütun sütun akar, sığmayan liste sonraki sütunda sürer.
 * Pencere, yazdırma, PDF ve resim ortaktır (ui.PaperReport); Excel, CSV ve öteki tablo biçimleri aynı veriden (table()) çıkar.
 *
 * Rapor verisini kendisi ister (ekrandaki kartlar yalnız ilk 10'u taşır); aynı istek pencere açıkken yinelenmez.
 */
qx.Class.define("ankamon.ui.sessions.UsageReport", {
  type: "static",

  statics: {
    BAR: "#3b82c4",
    LEAD: "#e0a800",
    PANEL: "#f6f8fa",
    EDGE: "#d5dbe1",
    COLUMN_MIN: 330,
    GAP: 16,

    /** [kimlik, ad, ölçü, by]. */
    RANKINGS: [
      ["usage.users", "Kullanıcılar: kullanım süresi", "usage", "users"],
      ["usage.devices", "Bilgisayarlar: kullanım süresi", "usage", "devices"],
      ["break.users", "Kullanıcılar: teneffüsler", "break", "users"],
      ["break.devices", "Bilgisayarlar: teneffüsler", "break", "devices"]
    ],
    PERIODS: [["day", "Bugün"], ["week", "Bu hafta"], ["month", "Bu ay"], ["term", "Bu dönem"], ["year", "Eğitim-öğretim yılı"]],
    LENGTHS: [["3", "İlk 3"], ["10", "İlk 10"], ["20", "İlk 20"], ["50", "İlk 50"], ["1000", "Hepsi"]],
    SIZES: [["1", "Normal"], ["1.3", "Büyük (pano için)"], ["0.8", "Küçük"], ["fit", "Tek sayfaya sığdır"]],

    /**
     * @param o {Map} ekrandaki görünüm: {by, measure, sort, withExcluded, breaks: teneffüs sıralamaları var mı,
     *   devices: kapsamdaki cihaz kimlikleri ("1,2"; null: hepsi), scope: kapsamın adı}
     */
    open(o) {
      const check = (text, value, tip) => new qx.ui.form.CheckBox(text).set({ value: !!value, toolTipText: tip || null });
      const select = (list, value) => {
        const box = new qx.ui.form.SelectBox();
        list.forEach(([key, text]) => {
          const item = new qx.ui.form.ListItem(text, null, key);
          box.add(item);
          key === value && box.setSelection([item]);
        });
        return box;
      };
      const chosen = box => box.getSelection()[0].getModel();
      const rankings = this.RANKINGS.filter(r => o.breaks || r[2] !== "break")
        .map(r => ({ r, box: check(r[1], r[2] === o.measure && r[3] === o.by) }));
      const sort = select(ankamon.ui.sessions.UsageRankings.BREAK_SORTS, o.sort).set({
        toolTipText: "Teneffüs sıralamalarının ölçütü", visibility: o.measure === "break" ? "visible" : "excluded"
      });
      rankings.filter(x => x.r[2] === "break").forEach(x => x.box.addListener("changeValue", () =>
        sort.setVisibility(rankings.some(y => y.r[2] === "break" && y.box.getValue()) ? "visible" : "excluded")));
      const periods = this.PERIODS.map(([key, text]) => ({ key, box: check(text, true) }));
      const custom = check("Başka tarih aralığı", false, "İki tarih arasındaki (ikisi de dahil) kullanım");
      const now = new Date();
      const date = value => new qx.ui.form.DateField().set({
        value, dateFormat: new qx.util.format.DateFormat("dd.MM.yyyy"), visibility: "excluded", marginLeft: 20
      });
      const from = date(new Date(now.getFullYear(), now.getMonth() - 1, 1));
      const to = date(new Date(now.getFullYear(), now.getMonth(), 0));
      custom.addListener("changeValue", e => [from, to].forEach(d => d.setVisibility(e.getData() ? "visible" : "excluded")));
      const length = select(this.LENGTHS, "10");
      const size = select(this.SIZES, "1");
      const opt = {
        podium: check("Kürsü (ilk üç)", true),
        bars: check("Çubuk grafik", true),
        table: check("Ayrıntı tablosu", false, "Gün, oturum ve cihaz sayısı, günlük ortalama gibi bütün sayılar"),
        excluded: check("Sıralama dışı bırakılanlar da", o.withExcluded),
        initials: check("Kullanıcı adlarını kısalt (A. Y.)", false, "Panoya asılacak ya da dağıtılacak raporda adlar açık yazılmaz"),
        newPage: check("Her sıralama yeni sayfadan", false),
        gray: check("Siyah beyaz", false, "Renksiz yazıcıda ayırt edilebilen gri tonlar")
      };
      const cache = new Map();
      const sections = s => this.__load(s, o, cache);
      const exportAs = format => async s => ankamon.ui.table.GridExport.downloadData(this.table(await sections(s), s), format);
      return ankamon.ui.PaperReport.open({
        caption: "Kullanımlar raporu",
        title: "Cihaz kullanım sıralaması",
        paper: "a4p",
        controls: ["Sıralamalar"].concat(rankings.map(x => x.box), [sort, "Dönemler"], periods.map(x => x.box), [custom, from, to,
          "Liste uzunluğu", length, "İçerik", opt.podium, opt.bars, opt.table, opt.excluded, opt.initials,
          "Yerleşim", size, opt.newPage, opt.gray]),
        settings: () => Object.assign({
          rankings: rankings.filter(x => x.box.getValue()).map(x => x.r),
          sort: chosen(sort),
          periods: periods.filter(x => x.box.getValue()).map(x => x.key),
          from: custom.getValue() ? from.getValue() : null,
          to: custom.getValue() ? to.getValue() : null,
          length: Number(chosen(length)),
          size: chosen(size)
        }, Object.fromEntries(Object.entries(opt).map(([key, box]) => [key, box.getValue()]))),
        pages: async s => this.pages(await sections(s), s, o),
        info: (svgs, s) => `${svgs.length} sayfa` + (s.rankings.length ? "" : "<br>En az bir sıralama seçin.") +
          (s.periods.length || s.from ? "" : "<br>En az bir dönem seçin.") +
          (s.size === "fit" && svgs.length > 1 ? "<br>Seçilenler okunur boyda tek sayfaya sığmıyor: listeyi kısaltın, dönem azaltın ya da A3 seçin." : ""),
        exports: ankamon.ui.table.GridExport.FORMATS.filter(f => !["pdf", "html"].includes(f[0])).map(([id, text]) => [text, exportAs(id)])
          .concat([["Tabloyu panoya kopyala", async s => ankamon.ui.table.GridExport.copyData(this.table(await sections(s), s))]])
      });
    },

    // ---- veri

    /**
     * Seçilen sıralama ve dönemler, rapordaki sırayla. @return {Promise} [{kind: "usage"|"break", devices, name, sort, period, rows, org}]
     */
    async __load(s, o, cache) {
      const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const get = (kind, by, range) => {
        const q = Object.assign({ by, limit: s.length }, kind === "break" ? { sort: s.sort } : {}, s.excluded ? { with_excluded: 1 } : {},
          o.devices === null ? {} : { devices: o.devices }, range || {});
        const url = `/${kind === "break" ? "break-league" : "session-league"}?` + new URLSearchParams(q).toString();
        if (!cache.has(url)) {
          const wait = ankamon.io.Api.get(url);
          cache.set(url, wait);
          wait.catch(() => cache.delete(url)); // hata saklanmaz: yeniden denenir
        }
        return cache.get(url);
      };
      let range = null;
      if (s.from && s.to) {
        const [a, b] = s.from <= s.to ? [s.from, s.to] : [s.to, s.from];
        range = { from: ymd(a), to: ymd(b) };
      }
      const out = [];
      for (const [, name, kind, by] of s.rankings) {
        const add = (data, keep) => (data.periods || []).filter(keep).forEach(period => out.push({
          kind, by, devices: by === "devices", name, sort: s.sort, period, org: data.organization || "",
          rows: (period.leaders || []).map((r, i) => this.__row(r, i, kind, by === "devices", s))
        }));
        if (s.periods.length) {
          add(await get(kind, by), p => s.periods.includes(p.key));
        }
        if (range) {
          add(await get(kind, by, range), () => true);
        }
      }
      return out;
    },

    /** API satırı → raporun satırı. */
    __row(r, i, kind, devices, s) {
      const person = name => (s.initials ? this.initials(name) : name || "");
      const value = kind === "usage" || s.sort === "total" ? r.seconds : s.sort === "session" ? r.session_seconds : r.idle_seconds;
      return {
        rank: i + 1,
        name: devices ? r.device || r.host : person(r.full_name || r.username),
        id: devices ? (r.device !== r.host ? r.host : "") : s.initials ? "" : r.full_name ? r.username : "",
        value, seconds: r.seconds, session: r.session_seconds || 0, idle: r.idle_seconds || 0,
        share: r.break_seconds ? r.seconds / r.break_seconds : null,
        days: r.days, sessions: r.sessions === undefined ? null : r.sessions, others: devices ? (r.users === undefined ? null : r.users) : r.devices,
        most: devices ? person(r.top_user) : r.device || "",
        excluded: !!r.excluded
      };
    },

    /** «Ayşe Yılmaz» → «A. Y.»; tek sözcüklü hesap adı → «a…». */
    initials(name) {
      const words = String(name || "").trim().split(/\s+/).filter(Boolean);
      if (!words.length) {
        return "";
      }
      const first = w => Array.from(w)[0];
      return words.length === 1 ? first(words[0]) + "…" : words.map(w => first(w).toLocaleUpperCase("tr") + ".").join(" ");
    },

    /** Dosya ve pano çıktısının tablosu (bkz. ui.table.GridExport.downloadData): bütün bölümler alt alta, boş sütunlar atılır. */
    table(sections, s) {
      const minutes = sec => String(Math.round(sec / 60));
      const columns = ["Sıralama", "Dönem", "Tarih aralığı", "Sıra", "Ad", "Hesap / bilgisayar adı", "Süre", "Süre (dk)", "Oturum açıkken (dk)",
        "Oturum kapalıyken (dk)", "Teneffüs payı (%)", "Gün", "Oturum sayısı", "Cihaz sayısı", "Kullanıcı sayısı", "En çok kullandığı cihaz",
        "En çok kullanan", "Sıralama dışı"];
      const rows = sections.flatMap(sec => sec.rows.map(r => {
        const isBreak = sec.kind === "break";
        const n = v => (v === null || v === undefined ? "" : String(v));
        return [sec.name, sec.period.label || sec.period.title, this.__range(sec.period), String(r.rank), r.name, r.id,
          ankamon.util.Format.duration(r.value), minutes(r.value), isBreak ? minutes(r.session) : "", isBreak ? minutes(r.idle) : "",
          r.share === null ? "" : String(Math.round(r.share * 100)), n(r.days), n(r.sessions), sec.devices ? "" : n(r.others),
          sec.devices ? n(r.others) : "", sec.devices ? "" : r.most, sec.devices ? r.most : "", r.excluded ? "evet" : ""];
      }));
      const keep = columns.map((c, i) => i < 8 || rows.some(r => r[i] !== ""));
      const pick = list => list.filter((v, i) => keep[i]);
      return { title: s.title, at: new Date(), columns: pick(columns), rows: rows.map(pick), sort: "" };
    },

    /** Dönemin tarihleri, "2 Kas 2026 – 8 Kas 2026" (API'de `to` hariçtir). */
    __range(p) {
      const day = (ymd, shift) => {
        const [y, m, d] = ymd.split("-").map(Number);
        return new Date(y, m - 1, d + shift).toLocaleDateString("tr-TR", { day: "numeric", month: "short", year: "numeric" });
      };
      const [a, b] = [day(p.from, 0), day(p.to, -1)];
      return a === b || p.from === p.to ? a : `${a} – ${b}`;
    },

    // ---- sayfalar

    /** @return {String[]} sayfaların SVG'si */
    pages(sections, s, o) {
      if (s.size !== "fit") {
        return ankamon.ui.PaperReport.wrapPages(this.__layout(sections, s, o, Number(s.size)), s);
      }
      // Tek sayfa: sığan en büyük ölçek, o ölçekte de en az sütun (kartlar geniş kalsın). En küçük ölçekte de sığmıyorsa sayfalar sürer.
      const most = Math.max(1, sections.length);
      const at = step => {
        const k = 1.2 - step * 0.05;
        let least = null;
        for (let cols = 1; cols <= Math.min(most, 6) && !(least && least.length <= 1); cols++) {
          const list = this.__layout(sections, s, o, k, cols);
          least = !least || list.length < least.length ? list : least;
        }
        return least;
      };
      let low = 0;
      let high = 12; // en küçük ölçek 0,6: altı kâğıtta okunmaz
      let best = at(high);
      while (best.length <= 1 && low < high) {
        const mid = Math.floor((low + high) / 2);
        const list = at(mid);
        if (list.length <= 1) {
          best = list;
          high = mid;
        } else {
          low = mid + 1;
        }
      }
      return ankamon.ui.PaperReport.wrapPages(best, s);
    },

    /** Sayfa içerikleri; k: büyütme (düzen küçük/büyük kâğıtta kurulup ölçeklenir); fitCols: «tek sayfaya sığdır»da denenen sütun sayısı. */
    __layout(sections, s, o, k, fitCols) {
      const P = ankamon.ui.PaperReport;
      const [fullW, fullH] = P.size(s);
      const W = fullW / k;
      const bottom = (fullH - 16) / k;
      const G = this.GAP;
      const pages = [];
      let top = 0;
      let low = 0; // sayfadaki en uzun sütunun altı
      const newPage = () => {
        low = 0;
        const first = !pages.length;
        const head = this.__pageHead(first, sections, s, o, W);
        pages.push(head.svg);
        top = head.height;
      };
      const put = svg => {
        pages[pages.length - 1] += svg;
      };
      newPage();
      if (!sections.length) {
        put(P.text(0, top + 16, "Gösterilecek sıralama seçilmedi.", { size: 10 }));
      }

      // Kartlar: sütun sütun akar. Bir kartın başlığı, ilk satırları olmadan sütun sonunda kalmaz; uzun liste «(devam)» başlığıyla sürer.
      if ((s.bars || s.podium) && sections.length) {
        const fits = Math.floor((W + G) / ((fitCols ? 0.8 : 1) * this.COLUMN_MIN + G));
        const cols = Math.max(1, Math.min(fits, fitCols || 99, s.newPage ? Math.max(1, s.periods.length + (s.from ? 1 : 0)) : sections.length));
        const colW = (W - (cols - 1) * G) / cols;
        let col = 0;
        let y = top;
        const nextColumn = () => {
          col++;
          if (col >= cols) {
            newPage();
            col = 0;
          }
          y = top;
        };
        sections.forEach((sec, n) => {
          if (s.newPage && n && sections[n - 1].name !== sec.name) {
            newPage();
            col = 0;
            y = top;
          }
          const units = this.__card(sec, s, colW - 24);
          const lead = units.slice(0, units.findIndex(u => u.row) + 3).reduce((a, u) => a + u.h, 0) || units.reduce((a, u) => a + u.h, 0);
          const room = () => bottom - y - 20;
          const whole = units.reduce((a, u) => a + u.h, 0);
          // Bir sütuna sığacak kart bölünmez; sığmayacak kadar uzunsa başlığıyla birkaç satırının yeri yoksa sonraki sütundan başlar.
          if (y > top && (whole <= bottom - top - 20 ? whole > room() : lead > room())) {
            nextColumn();
          }
          let i = 0;
          while (i < units.length) {
            const x = col * (colW + G);
            const part = [];
            let h = 0;
            if (i) {
              const again = this.__cardHead(sec, colW - 24, true);
              part.push(again);
              h += again.h;
            }
            while (i < units.length && (h + units[i].h <= room() || part.length === (i ? 1 : 0))) {
              h += units[i].h;
              part.push(units[i++]);
            }
            put(`<rect x="${(x + 0.5).toFixed(1)}" y="${(y + 0.5).toFixed(1)}" width="${(colW - 1).toFixed(1)}" height="${(h + 19).toFixed(1)}" rx="8" ` +
              `fill="${this.__tone(this.PANEL, s)}" stroke="${this.__tone(this.EDGE, s)}" stroke-width="1"/>`);
            let at = y + 10;
            part.forEach(u => {
              put(`<g transform="translate(${(x + 12).toFixed(1)} ${at.toFixed(1)})">${u.svg}</g>`);
              at += u.h;
            });
            y += h + 20 + G;
            low = Math.max(low, y);
            if (i < units.length) {
              nextColumn();
            }
          }
        });
      }

      // Ayrıntı tabloları: tam genişlikte, kartların ardından yeni sayfadan.
      if (s.table && sections.length) {
        // «Tek sayfaya sığdır»da tablolar kartların altına gelir.
        if ((s.bars || s.podium) && !fitCols) {
          newPage();
        }
        let y = fitCols ? Math.max(top, low) : top;
        sections.forEach((sec, n) => {
          const t = this.__detail(sec, W, s);
          if (n && (y + t.headH + t.rowH * Math.min(3, t.rows.length) > bottom || (s.newPage && sections[n - 1].name !== sec.name))) {
            newPage();
            y = top;
          }
          let i = 0;
          do {
            put(`<g transform="translate(0 ${y.toFixed(1)})">${t.head(i > 0)}</g>`);
            y += t.headH;
            while (i < t.rows.length && y + t.rowH <= bottom) {
              put(`<g transform="translate(0 ${y.toFixed(1)})">${t.rows[i++]}</g>`);
              y += t.rowH;
            }
            if (i < t.rows.length) {
              newPage();
              y = top;
            }
          } while (i < t.rows.length);
          y += 22;
        });
      }
      return k === 1 ? pages : pages.map(svg => `<g transform="scale(${k.toFixed(3)})">${svg}</g>`);
    },

    __pageHead(first, sections, s, o, W) {
      const P = ankamon.ui.PaperReport;
      if (!first) {
        return { svg: P.text(0, 12, s.title, { size: 11, bold: true, color: P.INK }), height: 22 };
      }
      const org = sections.length ? sections[0].org : "";
      let svg = "";
      let y = 0;
      if (org) {
        y += 12;
        svg += P.text(0, y, org, { size: 11, color: P.INK });
      }
      y += 20;
      svg += P.text(0, y, s.title, { size: 17, bold: true, color: P.INK });
      const line = (text, color) => {
        y += 14;
        svg += P.text(0, y, text, { size: 10, color });
      };
      line(`Kapsam: ${o.scope} · Oluşturma: ${new Date().toLocaleString("tr-TR", { dateStyle: "long", timeStyle: "short" })}`);
      s.note && P.wrap(s.note, 10, W).slice(0, 5).forEach(text => line(text, P.INK));
      if ((s.bars || s.podium) && s.rankings.some(r => r[2] === "break")) {
        const C = ankamon.ui.sessions.UsageRankingCards.BREAK_COLORS;
        y += 15;
        svg += P.rect(0, y - 8, 10, 9, this.__tone(C.session, s)) + P.text(14, y, "Teneffüste oturum açıkken", { size: 9 }) +
          P.rect(150, y - 8, 10, 9, this.__tone(C.idle, s)) + P.text(164, y, "Teneffüste oturum kapalıyken (giriş ekranı)", { size: 9 });
      }
      return { svg, height: y + 12 };
    },

    /** Siyah beyazda rengin gri karşılığı. */
    __tone(color, s) {
      if (!s.gray) {
        return color;
      }
      const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
      const v = Math.round(0.3 * r + 0.59 * g + 0.11 * b).toString(16).padStart(2, "0");
      return `#${v}${v}${v}`;
    },

    __cardHead(sec, w, again) {
      const P = ankamon.ui.PaperReport;
      const p = sec.period;
      const sub = [p.label, this.__range(p)].filter(Boolean).join(" · ");
      return again ? { h: 20, svg: P.text(0, 10, P.fit(`${p.title} (devam)`, 10, w), { size: 10, bold: true, color: P.INK }) }
        : { h: 42, svg: P.text(0, 12, P.fit(p.title, 13, w), { size: 13, bold: true, color: P.INK }) + P.text(0, 24, P.fit(sub, 9, w), { size: 9 }) +
          P.text(0, 35, P.fit(sec.name, 9, w), { size: 9 }) };
    },

    /** Kartın alt alta parçaları: [{h, svg, row?}] (sayfa bölünmesi parçaların arasından olur). */
    __card(sec, s, w) {
      const P = ankamon.ui.PaperReport;
      const F = ankamon.util.Format;
      const Cards = ankamon.ui.sessions.UsageRankingCards;
      const C = Cards.BREAK_COLORS;
      const isBreak = sec.kind === "break";
      const rows = sec.rows;
      const out = [this.__cardHead(sec, w, false)];
      if (!rows.length) {
        out.push({ h: 20, svg: P.text(0, 12, isBreak ? "Bu dönemde teneffüste süre yok." : "Bu dönemde oturum yok.", { size: 10 }) });
        return out;
      }
      const medal = i => this.__tone(Cards.MEDALS[i], s);
      if (s.podium) {
        const step = w / 3;
        const heights = [48, 34, 24];
        let svg = "";
        [1, 0, 2].forEach((i, at) => {
          const r = rows[i];
          if (!r) {
            return;
          }
          const x = at * step + 3;
          const bw = step - 6;
          const y = 90 - heights[i];
          const mid = x + bw / 2;
          if (i === 0) {
            svg += `<path d="M${mid - 9} 12 l0 -9 l4.5 4 l4.5 -6 l4.5 6 l4.5 -4 l0 9 z" fill="${medal(0)}"/>`;
          }
          svg += P.text(mid, y - 15, P.fit(r.name, 10, step - 2), { size: 10, bold: true, color: P.INK, anchor: "middle" }) +
            P.text(mid, y - 4, F.duration(r.value), { size: 9, anchor: "middle" }) +
            `<path d="M${x} 90 V${y + 5} q0 -5 5 -5 H${x + bw - 5} q5 0 5 5 V90 z" fill="${medal(i)}"/>` +
            P.text(mid, y + 17, String(i + 1), { size: 14, bold: true, color: "#ffffff", anchor: "middle" });
        });
        out.push({ h: 98, svg });
      }
      if (s.bars) {
        const scale = Math.max(1, ...rows.map(r => r.seconds));
        const timeW = Math.max(...rows.map(r => P.width(F.duration(r.value), 9.5))) + 4;
        const subs = rows.map(r => (r.excluded ? "sıralama dışı · " : "") + (isBreak
          ? `${r.days} gün` + (r.share === null ? r.most ? ` · ${r.most}` : "" : ` · ${w < 300 ? "pay" : "teneffüs payı"} %${Math.round(r.share * 100)}`)
          : r.most));
        const nameW = Math.min(w * 0.44, Math.max(70, ...rows.map((r, i) => Math.max(P.width(r.name, 10), P.width(subs[i], 8)) + 6)));
        const barX = 22 + nameW + 4;
        const barW = Math.max(20, w - barX - timeW - 6);
        rows.forEach((r, i) => {
          const seg = (from, sec_, color) => P.rect(barX + from / scale * barW, 6, sec_ / scale * barW, 9, this.__tone(color, s));
          out.push({
            h: 25, row: true, svg: (r.excluded ? '<g opacity="0.55">' : "<g>") +
              `<circle cx="9" cy="11" r="8" fill="${i < 3 ? medal(i) : this.__tone("#dfe4e9", s)}"/>` +
              P.text(9, 14.3, String(r.rank), { size: r.rank > 99 ? 7 : 9, bold: true, color: i < 3 ? "#ffffff" : P.INK, anchor: "middle" }) +
              P.text(22, 11, P.fit(r.name, 10, nameW), { size: 10, bold: i === 0, color: P.INK }) + P.text(22, 21, P.fit(subs[i], 8, nameW), { size: 8 }) +
              P.rect(barX, 6, barW, 9, this.__tone("#e4e8ec", s)) +
              (isBreak ? seg(0, r.session, C.session) + seg(r.session, r.idle, C.idle) : seg(0, r.seconds, i === 0 ? this.LEAD : this.BAR)) +
              P.text(w, 14, F.duration(r.value), { size: 9.5, color: P.INK, anchor: "end", bold: i === 0 }) + "</g>"
          });
        });
      }
      const p = sec.period;
      const foot = [`${p.participants} ${sec.devices ? "bilgisayar" : "kullanıcı"}`, `toplam ${F.duration(p.total_seconds)}`,
        isBreak ? `oturum açık ${F.duration(p.total_session_seconds)}, kapalı ${F.duration(p.total_seconds - p.total_session_seconds)}` : "",
        isBreak && !sec.devices && p.unassigned_idle_seconds ? `kimseye yazılamayan ${F.duration(p.unassigned_idle_seconds)}` : "",
        p.participants > rows.length ? `ilk ${rows.length} gösteriliyor` : "",
        p.excluded_count ? `${p.excluded_count} sıralama dışı ${s.excluded ? "dahil" : "sayılmadı"}` : ""].filter(Boolean).join(" · ");
      const lines = P.wrap(foot, 8.5, w);
      out.push({ h: 8 + lines.length * 11, svg: lines.map((t, i) => P.text(0, 13 + i * 11, t, { size: 8.5 })).join("") });
      return out;
    },

    /** Ayrıntı tablosu: {headH, rowH, head(devam mı) → svg, rows: [svg]}. */
    __detail(sec, W, s) {
      const P = ankamon.ui.PaperReport;
      const F = ankamon.util.Format;
      const isBreak = sec.kind === "break";
      const total = sec.period.total_seconds || 0;
      const num = v => (v === null || v === undefined ? "—" : String(v));
      // [başlık, genişlik payı, değer, sola dayalı mı]
      const cols = [
        ["#", 0.05, r => String(r.rank)],
        [sec.devices ? "Bilgisayar" : "Kullanıcı", 0.22, r => r.name + (r.excluded ? " (sıralama dışı)" : ""), true],
        ...(sec.rows.some(r => r.id) ? [[sec.devices ? "Bilgisayar adı" : "Hesap", 0.15, r => r.id, true]] : []),
        [isBreak ? "Teneffüste" : "Süre", 0.13, r => F.duration(r.seconds)],
        ...(isBreak ? [["Oturum açık", 0.12, r => F.duration(r.session)], ["Oturum kapalı", 0.12, r => F.duration(r.idle)]]
          : [["Pay", 0.06, r => (total ? `%${(r.seconds / total * 100).toFixed(1).replace(".", ",")}` : "—")]]),
        ...(isBreak && sec.devices ? [["Teneffüs payı", 0.1, r => (r.share === null ? "—" : `%${Math.round(r.share * 100)}`)]] : []),
        ["Gün", 0.06, r => num(r.days)],
        ["Günlük ort.", 0.11, r => (r.days ? F.duration(r.seconds / r.days) : "—")],
        ...(isBreak ? [] : [["Oturum", 0.07, r => num(r.sessions)]]),
        ...(isBreak && sec.devices ? [] : [[sec.devices ? "Kullanıcı" : "Cihaz", 0.07, r => num(r.others)],
          [sec.devices ? "En çok kullanan" : "En çok kullandığı", 0.17, r => r.most, true]])
      ];
      const sum = cols.reduce((a, c) => a + c[1], 0);
      let acc = 0;
      const place = cols.map(c => {
        const x = acc / sum * W;
        acc += c[1];
        return [x, c[1] / sum * W];
      });
      const rowH = 17;
      const line = (cells, bold) => cells.map((text, i) => {
        const [x, w] = place[i];
        const left = cols[i][3];
        return P.text(left ? x + 5 : x + w - 5, 12, P.fit(text, 8.8, w - 8), { size: 8.8, bold, color: P.INK, anchor: left ? "start" : "end" });
      }).join("");
      const p = sec.period;
      const caption = `${sec.name} — ${p.label || p.title}`;
      return {
        rowH, headH: 46,
        head: again => P.text(0, 12, P.fit(caption + (again ? " (devam)" : ""), 12, W), { size: 12, bold: true, color: P.INK }) +
          P.text(0, 24, P.fit(`${this.__range(p)} · ${p.participants} ${sec.devices ? "bilgisayar" : "kullanıcı"} · toplam ${F.duration(total)}`, 9, W), { size: 9 }) +
          `<g transform="translate(0 29)">${P.rect(0, 0, W, rowH, this.__tone("#e7ecf1", s))}${line(cols.map(c => c[0]), true)}</g>`,
        rows: sec.rows.length ? sec.rows.map((r, i) => (i % 2 ? P.rect(0, 0, W, rowH, this.__tone("#f6f8fa", s)) : "") + line(cols.map(c => c[2](r))) +
          `<line x1="0" y1="${rowH}" x2="${W.toFixed(1)}" y2="${rowH}" stroke="${P.GRID}" stroke-width="0.5"/>`)
          : [P.text(5, 12, "Bu dönemde kayıt yok.", { size: 9 })]
      };
    }
  }
});
