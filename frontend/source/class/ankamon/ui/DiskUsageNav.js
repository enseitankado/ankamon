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
 * Disk kullanımı sayfasının sol listesi (kullanıcı isteği 2026-12-29): eklentilerle birlikte on dörde varan sekme üstte iki satıra
 * taşıyordu. Veri türleri artık burada, kapladıkları alanla ve büyükten küçüğe durur; satır seçilince sağda o türün kayıtları açılır.
 * Üstte diskin doluluğu her zaman görünür. Boyutlar Özet'in tamponundan gelir (ui.DiskUsageSummary); eskiyse arkada yenilenir.
 */
qx.Class.define("ankamon.ui.DiskUsageNav", {
  extend: qx.ui.container.Composite,

  /**
   * @param specs {Array} ui.DiskUsage.specs()
   * @param onSelect {Function} mode → void ("summary" ya da spec.mode)
   */
  construct(specs, onSelect) {
    super(new qx.ui.layout.VBox(8));
    this.set({ width: ankamon.ui.DiskUsageNav.WIDTH, allowGrowX: false, padding: [6, 0, 8, 6] });
    this.__specs = specs;
    this.__meter = new qx.ui.basic.Label("").set({ rich: true, allowGrowX: true, width: ankamon.ui.DiskUsageNav.WIDTH - 12 });
    this.add(this.__meter);
    this.__list = new qx.ui.form.List().set({ allowGrowY: true, height: 200, scrollbarX: "off" });
    this.__list.setUserData("key", "disk-turleri");
    this.add(this.__list, { flex: 1 });
    this.__items = new Map();
    [{ mode: "summary", label: "Özet" }].concat(specs).forEach(spec => {
      const item = new qx.ui.form.ListItem("", null, spec.mode).set({ rich: true, padding: [5, 8], toolTipText: null });
      item.getChildControl("label").set({ allowGrowX: true, width: ankamon.ui.DiskUsageNav.WIDTH - 44 });
      item.setUserData("text", spec.label);
      this.__items.set(spec.mode, item);
      this.__list.add(item);
    });
    this.__list.addListener("changeSelection", e => {
      const item = e.getData()[0];
      if (item && !this.__silent) {
        onSelect(item.getModel());
      }
    });
    this.__render(ankamon.ui.DiskUsageSummary.cached());
    this.addListener("appear", () => this.refresh());
    qx.event.message.Bus.subscribe(ankamon.ui.DiskUsageSummary.UPDATED, this.__onUpdated, this);
    ankamon.theme.SemanticColor.onThemeChange(this, () => this.__render(ankamon.ui.DiskUsageSummary.cached()));
  },

  destruct() {
    qx.event.message.Bus.unsubscribe(ankamon.ui.DiskUsageSummary.UPDATED, this.__onUpdated, this);
  },

  statics: {
    WIDTH: 268
  },

  members: {
    __specs: null,
    __meter: null,
    __list: null,
    __items: null,
    __silent: false,

    /** Açık veri türü sayfanın içinden değişince (Özet dilimi, Genel bakış bağlantısı) listede de seçilir. */
    select(mode) {
      const item = this.__items.get(mode);
      if (item && this.__list.getSelection()[0] !== item) {
        this.__silent = true;
        this.__list.setSelection([item]);
        this.__silent = false;
      }
    },

    /** Tampon yoksa ya da eskiyse boyutlar arkada yeniden hesaplanır (yavaş: her tür ayrı sorgu). */
    refresh() {
      const S = ankamon.ui.DiskUsageSummary;
      const cached = S.cached();
      if (!cached || Date.now() - cached.at > S.CACHE_MS) {
        S.compute(this.__specs).catch(() => {}); // sonuç UPDATED iletisiyle gelir; türlerin tek tek hatası satırında «—»
      }
    },

    __onUpdated(e) {
      if (!this.isDisposed()) {
        this.__render(e.getData());
      }
    },

    __render(res) {
      const F = ankamon.util.Format;
      const S = ankamon.theme.SemanticColor;
      const esc = qx.bom.String.escape;
      const byMode = new Map(((res && res.items) || []).map(it => [it.mode, it]));
      const max = Math.max(1, ...[...byMode.values()].map(it => it.bytes || 0));
      const order = this.__specs.slice().sort((a, b) => ((byMode.get(b.mode) || {}).bytes || 0) - ((byMode.get(a.mode) || {}).bytes || 0));
      const track = S.resolve("border");
      this.__items.forEach((item, mode) => {
        const it = byMode.get(mode);
        const text = esc(item.getUserData("text"));
        if (mode === "summary") {
          item.setLabel(`<b>${text}</b>`);
          return;
        }
        const size = it ? (it.bytes === null ? "—" : F.bytes(it.bytes)) : "…";
        const width = it && it.bytes ? Math.max(1, Math.round(it.bytes / max * 100)) : 0;
        item.setLabel(`<div style="display:flex;gap:8px;line-height:17px"><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${text}</span>` +
          `<span style="opacity:.75;white-space:nowrap;font-variant-numeric:tabular-nums">${size}</span></div>` +
          `<div style="height:3px;border-radius:2px;margin-top:3px;background:${track}"><div style="height:3px;border-radius:2px;width:${width}%;` +
          `background:${it ? it.color : track}"></div></div>`);
        item.setToolTipText(it && it.error ? "Boyutu okunamadı: " + it.error : null);
      });
      // Büyükten küçüğe; seçim korunur (öğe listeden çıkıp girince seçim düşer).
      const selected = this.__list.getSelection()[0];
      this.__silent = true;
      order.forEach((spec, i) => {
        const item = this.__items.get(spec.mode);
        if (this.__list.indexOf(item) !== i + 1) {
          this.__list.remove(item);
          this.__list.addAt(item, i + 1);
        }
      });
      if (selected && this.__list.getSelection()[0] !== selected) {
        this.__list.setSelection([selected]);
      }
      this.__silent = false;
      this.__meter.setValue(this.__meterHtml(res));
    },

    /** Diskin doluluğu: Ankamon'un verisi, diskteki öteki dosyalar, boş alan. */
    __meterHtml(res) {
      const F = ankamon.util.Format;
      const S = ankamon.theme.SemanticColor;
      const disk = res && res.disk;
      if (!disk || !disk.total || disk.free == null) {
        return '<span style="opacity:.75">Disk doluluğu hesaplanıyor…</span>';
      }
      const ours = Math.min(res.items.reduce((sum, it) => sum + (it.bytes || 0), 0), disk.total - disk.free);
      const pct = n => (n / disk.total * 100).toFixed(1);
      const full = 1 - disk.free / disk.total;
      const color = S.status(full >= 0.9 ? "bad" : full >= 0.8 ? "warn" : "info");
      return `<div style="font-weight:600">${F.bytes(disk.free)} boş` +
        `<span style="font-weight:400;opacity:.75"> / ${F.bytes(disk.total)}</span></div>` +
        `<div style="display:flex;height:8px;border-radius:4px;overflow:hidden;margin:5px 0;background:${S.resolve("border")}">` +
        `<div style="width:${pct(ours)}%;background:${color}"></div><div style="width:${pct(disk.total - disk.free - ours)}%;background:${color};opacity:.4"></div></div>` +
        `<div style="font-size:11px;line-height:15px;opacity:.75">Kayıtlar ${F.bytes(ours)}, diskteki öteki dosyalar ${F.bytes(disk.total - disk.free - ours)}</div>`;
    }
  }
});
