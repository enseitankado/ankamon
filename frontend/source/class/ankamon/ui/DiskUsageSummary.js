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
 * Disk kullanımı sayfasının (bkz. page.DiskUsage) "Özet" sekmesi: her veri sekmesinin diskte
 * kapladığı alan bir daire grafikte (dilim = sekme) ve yanındaki listede. Dilime ya da liste
 * satırına tıklamak o sekmeyi açar. Boyutlar her sekmenin kendi uç noktasının toplamıdır
 * (spec.size(), bkz. ui.DiskUsage); sekme her göründüğünde tazelenir.
 *
 * Toplamları hesaplamak yavaş (her veri türünün uç noktası ayrı sorgu): sonuç tamponlanır (CACHE_MS; tarayıcıda
 * localStorage'da da — sayfa yeniden yüklenince Genel bakış hemen gösterir, eskiyse arkada yeniler). Genel bakış'taki
 * küçük grafik aynı tamponu ve çizimi kullanır (bkz. statics cached/html, page.Dashboard).
 */
qx.Class.define("ankamon.ui.DiskUsageSummary", {
  extend: qx.ui.tabview.Page,

  /**
   * @param specs {Array} ui.DiskUsage.specs() — sekmelerle aynı sırada
   * @param onSelect {Function} mode => o sekmeyi seç
   */
  construct(specs, onSelect) {
    super("Özet");
    this.__specs = specs;
    this.setLayout(new qx.ui.layout.VBox(8));
    this.setPadding(8);

    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    const refresh = new qx.ui.form.Button("Tazele");
    refresh.addListener("execute", () => this.load());
    bar.add(refresh);
    this.__status = new qx.ui.basic.Label("").set({ textColor: "app-muted", rich: true });
    bar.add(this.__status, { flex: 1 });
    this.add(bar);
    this.add(new qx.ui.basic.Label("Ankamon'un diskte tuttuğu verilerin türlere göre dağılımı. Disk dolmaya başlarsa en çok yer kaplayan türe tıklayıp eski kayıtlarını silebilirsiniz.")
      .set({ rich: true, wrap: true, allowGrowX: true }));

    this.__html = new qx.ui.embed.Html("").set({ overflowY: "auto" });
    this.add(this.__html, { flex: 1 });
    // Dilim/satır tıklaması: Html içeriği her çizimde yeniden yazıldığından olay kapsayıcıya bağlanır.
    this.__html.addListenerOnce("appear", () => {
      this.__html.getContentElement().getDomElement().addEventListener("click", e => {
        const hit = e.target.closest && e.target.closest("[data-mode]");
        if (hit) {
          onSelect(hit.getAttribute("data-mode"));
        }
      });
    });
    this.addListener("appear", () => this.load());
    // Başka sekmede "Kalıcı olarak sil" bitince (bkz. ui.DiskUsageTab) gösterge kendiliğinden yeniden hesaplanır;
    // Özet o an görünmüyorsa açılınca (appear) zaten taze hesaplar.
    qx.event.message.Bus.subscribe(ankamon.ui.DiskUsageSummary.CHANGED, () => {
      if (this.isSeeable()) {
        this.load();
      }
    }, this);
  },

  destruct() {
    qx.event.message.Bus.unsubscribe(ankamon.ui.DiskUsageSummary.CHANGED, null, this);
  },

  statics: {
    // Tür sırasıyla dilim renkleri (açık ve koyu temada okunur, birbirinden ayrışan tonlar; eklentilerle 14 tür).
    COLORS: ["#1f77b4", "#ff7f0e", "#9467bd", "#2ca02c", "#8c564b", "#d62728", "#17becf", "#bcbd22",
      "#e377c2", "#7f7f7f", "#393b79", "#b5651d", "#637939", "#ad494a"],
    /** Tampon ömrü: bundan eskiyse Genel bakış arkada yeniden hesaplatır. */
    CACHE_MS: 15 * 60 * 1000,
    /** Bus mesajı: veri silindi, boyutlar değişti (bkz. invalidate). */
    CHANGED: "ankamon.diskUsageChanged",
    /** Bus mesajı: boyutlar yeniden hesaplandı, veri compute() sonucu (sol liste tazelenir — ui.DiskUsageNav). */
    UPDATED: "ankamon.diskUsageUpdated",
    __STORE: "ankamon.diskusage.summary",
    __cache: null,
    __pending: null,
    __generation: 0,

    /**
     * Kalıcı silmeden sonra: tampon ve sürmekte olan (silmeden ÖNCE başlamış) hesap geçersiz; Özet ve Genel bakış
     * yeniden hesaplar. CHANGED mesajını da yayar.
     */
    invalidate() {
      const S = ankamon.ui.DiskUsageSummary;
      S.__generation++;
      S.__cache = null;
      S.__pending = null;
      try {
        localStorage.removeItem(S.__STORE);
      } catch (e) {
        // depolama kapalı: yalnız bellekteki tampon vardı
      }
      qx.event.message.Bus.dispatchByName(S.CHANGED, {});
    },

    /** Bütün veri türlerinin boyutları (yavaş). Sonuç tampona yazılır. @return {Promise<Map>} {items, disk, at} */
    compute(specs) {
      const S = ankamon.ui.DiskUsageSummary;
      if (S.__pending) {
        return S.__pending;
      }
      const generation = S.__generation;
      const pending = S.__pending = (async () => {
        try {
          // Biri hata verirse diğerleri yine gösterilir (dilimi olmaz, listede "—").
          const results = await Promise.all(specs.map(spec => spec.size().catch(e => ({ error: e }))));
          const items = specs.map((spec, i) => ({
            mode: spec.mode, label: spec.label, color: S.COLORS[i % S.COLORS.length],
            bytes: results[i].error ? null : results[i].bytes, error: results[i].error ? String(results[i].error.message || results[i].error) : null
          }));
          const disk = (results.find(r => r.disk) || {}).disk || null;
          const res = { items, disk, at: Date.now() };
          if (generation !== S.__generation) {
            return res; // arada silme oldu: bu (eski) sonuç tampona yazılmaz
          }
          S.__cache = res;
          try {
            localStorage.setItem(S.__STORE, JSON.stringify(S.__cache));
          } catch (e) {
            // depolama dolu/kapalı: yalnız bellekte tampon
          }
          qx.event.message.Bus.dispatchByName(S.UPDATED, res);
          return S.__cache;
        } finally {
          if (S.__pending === pending) {
            S.__pending = null;
          }
        }
      })();
      return pending;
    },

    /** Tampondaki son sonuç (bellek, yoksa localStorage) — eski olabilir (at'e bakın); yoksa null. */
    cached() {
      const S = ankamon.ui.DiskUsageSummary;
      if (!S.__cache) {
        try {
          S.__cache = JSON.parse(localStorage.getItem(S.__STORE) || "null");
        } catch (e) {
          S.__cache = null;
        }
      }
      return S.__cache;
    },

    /**
     * Daire grafik + liste HTML'i. @param opts {Map?} {radius: 120, font: 14, hint: true}
     * Dilim ve satırlarda data-mode var (tıklama kapsayıcıda ele alınır).
     */
    html(items, disk, opts = {}) {
      const F = ankamon.util.Format;
      const esc = qx.bom.String.escape;
      const total = items.reduce((sum, it) => sum + (it.bytes || 0), 0);
      const R = opts.radius || 120, C = R + 10;
      const font = opts.font || 14;
      const pad = opts.radius && opts.radius < 100 ? "2px 6px" : "5px 8px";
      let svg;
      const shown = items.filter(it => it.bytes > 0);
      if (!total) {
        svg = `<circle cx="${C}" cy="${C}" r="${R}" fill="none" stroke="currentColor" stroke-opacity=".25" stroke-width="2"/>` +
          `<text x="${C}" y="${C}" text-anchor="middle" dominant-baseline="middle" fill="currentColor" opacity=".6">Veri yok</text>`;
      } else if (shown.length === 1) {
        const it = shown[0];
        svg = `<circle data-mode="${it.mode}" cx="${C}" cy="${C}" r="${R}" fill="${it.color}" style="cursor:pointer">` +
          `<title>${esc(it.label)}: ${F.bytes(it.bytes)} (%100)</title></circle>`;
      } else {
        let angle = -Math.PI / 2; // saat 12'den, saat yönünde
        svg = shown.map(it => {
          const share = it.bytes / total;
          const a0 = angle, a1 = angle + share * 2 * Math.PI;
          angle = a1;
          const p = a => `${(C + R * Math.cos(a)).toFixed(2)} ${(C + R * Math.sin(a)).toFixed(2)}`;
          const large = a1 - a0 > Math.PI ? 1 : 0;
          return `<path data-mode="${it.mode}" class="slice" d="M ${C} ${C} L ${p(a0)} A ${R} ${R} 0 ${large} 1 ${p(a1)} Z" ` +
            `fill="${it.color}" stroke="#fff" stroke-width="1.5" style="cursor:pointer">` +
            `<title>${esc(it.label)}: ${F.bytes(it.bytes)} (%${(share * 100).toFixed(1)})</title></path>`;
        }).join("");
      }
      const pct = it => it.bytes == null || !total ? "" : "%" + (it.bytes / total * 100).toFixed(1);
      const rows = items.map(it =>
        `<tr data-mode="${it.mode}" style="cursor:pointer" title="${esc(it.label)}: ${it.error ? "okunamadı" : F.bytes(it.bytes)} — tıklayınca kayıtları açılır">` +
        `<td style="padding:${pad}"><span style="display:inline-block;width:12px;height:12px;border-radius:3px;` +
        `background:${it.color};vertical-align:middle;margin-right:8px"></span>${esc(it.label)}</td>` +
        `<td style="padding:${pad};text-align:right;white-space:nowrap">${it.error ? "—" : F.bytes(it.bytes)}</td>` +
        `<td style="padding:${pad};text-align:right;opacity:.7">${pct(it)}</td></tr>`).join("");
      const diskRow = disk && disk.total != null && disk.free != null
        ? `<tr style="opacity:.75"><td style="padding:${pad}" colspan="3">Disk: toplam ${F.bytes(disk.total)}, boş ${F.bytes(disk.free)}</td></tr>` : "";
      return `<style>.tm-du .slice:hover{opacity:.8}.tm-du tr[data-mode]:hover{background:rgba(127,127,127,.15)}</style>` +
        `<div class="tm-du" style="display:flex;flex-wrap:wrap;gap:${R < 100 ? 16 : 32}px;align-items:center;padding:${R < 100 ? 4 : 12}px">` +
        `<svg width="${2 * C}" height="${2 * C}" viewBox="0 0 ${2 * C} ${2 * C}" role="img" aria-label="Disk kullanımı dağılımı">${svg}</svg>` +
        `<table style="border-collapse:collapse;font-size:${font}px;min-width:${R < 100 ? 220 : 300}px">` +
        `<tr style="opacity:.7"><th style="text-align:left;padding:${pad}">Veri</th><th style="text-align:right;padding:${pad}">Boyut</th>` +
        `<th style="text-align:right;padding:${pad}">Pay</th></tr>${rows}` +
        `<tr style="border-top:1px solid rgba(127,127,127,.4);font-weight:600"><td style="padding:${pad}">Toplam</td>` +
        `<td style="padding:${pad};text-align:right">${F.bytes(total)}</td><td></td></tr>${diskRow}</table></div>`;
    }
  },

  members: {
    __specs: null,
    __status: null,
    __html: null,
    __loading: false,

    async load() {
      if (this.__loading) {
        return;
      }
      this.__loading = true;
      this.__status.setValue("Yükleniyor…");
      try {
        const res = await ankamon.ui.DiskUsageSummary.compute(this.__specs);
        this.__html.setHtml(ankamon.ui.DiskUsageSummary.html(res.items, res.disk));
        const F = ankamon.util.Format;
        const total = res.items.reduce((sum, it) => sum + (it.bytes || 0), 0);
        this.__status.setValue(`Kayıtlar toplam ${F.bytes(total)} · bir dilime ya da satıra tıklayınca kayıtları açılır`);
      } catch (e) {
        this.__status.setValue("");
        ankamon.ui.Dialog.error(e);
      } finally {
        this.__loading = false;
      }
    }
  }
});
