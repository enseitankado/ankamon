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
 * Sunucuda sayfalanan grid (Oturumlar ▸ Oturumlar, Hareketler, Sohbet geçmişi — backend Core\SessionGridQuery): yalnız
 * görünen sayfa yüklenir; sütun süzgeçleri, hazır değer listeleri ve başlıkla sıralama sunucuda uygulanır.
 * Sayfa boyutu ve sıralama kullanıcı başına saklanır (ui_prefs["<anahtar>.pageSize" / "<anahtar>.sort"]).
 * Yazdır / Dışa aktar / Panoya kopyala süzgece uyan BÜTÜN satırları alır (bkz. ui.table.GridExport "ankamon.gridExport.all").
 *
 * pager widget'ı tablonun altına eklenir; load() görünen sayfayı getirir, reset() ilk sayfaya döner.
 */
qx.Class.define("ankamon.ui.table.ServerGrid", {
  extend: qx.core.Object,

  /**
   * @param opts {Map} {page: page.Base, owner: görünür olunca yüklenen widget, table, columns, url,
   *   params: () => Map (sekmeye özgü sorgu parametreleri), cells: (satır) => tablo satırı,
   *   sort: {id, asc} varsayılan sıralama, noun: "oturum", onData: (yanıt, satırlar) => void}
   */
  construct(opts) {
    super();
    this.__opts = opts;
    const user = opts.page._user;
    const key = opts.table.getUserData("prefsKey");
    this.__key = key;
    this.__user = user;
    const prefs = user.ui_prefs || (user.ui_prefs = {});
    const S = ankamon.ui.table.ServerGrid;
    this.__size = S.PAGE_SIZES.includes(prefs[key + ".pageSize"]) ? prefs[key + ".pageSize"] : S.DEFAULT_SIZE;
    this.__page = 0;
    this.__total = 0;

    // Sütun tanımında choices: true olan sütunlarda hazır liste sunucudan gelir; ötekilerde çıkmaz.
    opts.columns.forEach(column => (column.choices = !!column.choices));
    this.__fields = opts.page._addColumnFilters(opts.table, opts.columns, () => this.reset(), {
      rows: () => [],
      choiceSource: async id => (await ankamon.io.Api.get(this.__url({ facet: id }))).values
    });

    const saved = prefs[key + ".sort"];
    this.__sort = saved && opts.columns.some(c => c.id === saved.id) ? saved : opts.sort;
    const model = opts.table.getTableModel();
    const offset = opts.table.getUserData("offset");
    // Sıra sunucudan gelir: karşılaştırıcı hep "eşit" (dizi sıralaması kararlı), başlıktaki ok yine görünür.
    opts.columns.forEach((c, i) => model.setSortMethods(i + offset, () => 0));
    this.__showSort();
    model.addListener("metaDataChanged", () => {
      const column = opts.columns[model.getSortColumnIndex() - offset];
      const asc = model.isSortAscending();
      if (this.__applyingSort || !column || (column.id === this.__sort.id && asc === this.__sort.asc)) {
        return;
      }
      this.__sort = { id: column.id, asc };
      ankamon.page.Base.savePref(user, key + ".sort", this.__sort);
      this.reset();
    });

    opts.table.setUserData("ankamon.gridExport.all", async () => {
      const data = await ankamon.io.Api.get(this.__url({ all: 1 }));
      return data.rows.map(opts.cells);
    });
    this.pager = this.__createPager();
    opts.owner.addListener("appear", () => this.schedule());
  },

  statics: {
    PAGE_SIZES: [50, 100, 200, 500, 1000],
    DEFAULT_SIZE: 100
  },

  members: {
    pager: null,
    __opts: null,
    __user: null,
    __key: null,
    __fields: null,
    __sort: null,
    __applyingSort: false,
    __page: 0,
    __size: 100,
    __total: 0,
    __seq: 0,
    __timer: null,
    __size_box: null,
    __info: null,
    __pageLabel: null,
    __buttons: null,

    getFields() {
      return this.__fields;
    },

    getTotal() {
      return this.__total;
    },

    /** Kayıtlı tercihi değiştirmeden sıralamayı ayarlar (ör. tek oturumun hareketleri eskiden yeniye). null: kayıtlıya dön. */
    setSort(sort) {
      const saved = (this.__user.ui_prefs || {})[this.__key + ".sort"];
      this.__sort = sort || saved || this.__opts.sort;
      this.__showSort();
    },

    __showSort() {
      const offset = this.__opts.table.getUserData("offset");
      const index = this.__opts.columns.findIndex(c => c.id === this.__sort.id);
      this.__applyingSort = true;
      this.__opts.table.getTableModel().sortByColumn(index + offset, this.__sort.asc);
      this.__applyingSort = false;
    },

    /** Süzgeçler {sütun: metin} (boşlar atılır). */
    filters() {
      const out = {};
      this.__opts.columns.forEach(c => {
        const text = (this.__fields[c.id].getValue() || "").trim();
        if (text) {
          out[c.id] = text;
        }
      });
      return out;
    },

    __url(extra) {
      const q = Object.assign({
        size: this.__size, page: this.__page, sort: this.__sort.id, dir: this.__sort.asc ? "asc" : "desc",
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone
      }, this.__opts.params ? this.__opts.params() : {}, extra || {});
      const filters = this.filters();
      if (Object.keys(filters).length) {
        q.f = JSON.stringify(filters);
      }
      return this.__opts.url + "?" + new URLSearchParams(q).toString();
    },

    /** Süzgece uyan bütün satır kimlikleri. */
    async ids() {
      return (await ankamon.io.Api.get(this.__url({ ids: 1 }))).ids;
    },

    /** Süzgeç / sıralama / kapsam değişti: ilk sayfadan. */
    reset() {
      this.__page = 0;
      this.schedule();
    },

    /** Aynı turdaki istekler tek yüklemeye iner; görünmeyen sekme yüklenmez (açılınca yüklenir). */
    schedule() {
      if (this.__timer) {
        return;
      }
      this.__timer = qx.event.Timer.once(() => {
        this.__timer = null;
        if (this.__opts.owner.isSeeable()) {
          this.load();
        }
      }, this, 30);
    },

    async load() {
      const seq = ++this.__seq;
      let data;
      try {
        data = await ankamon.io.Api.get(this.__url());
      } catch (e) {
        if (e.status !== 401 && seq === this.__seq) {
          ankamon.ui.Dialog.error(e);
        }
        return;
      }
      if (seq !== this.__seq || this.__opts.table.isDisposed()) {
        return;
      }
      this.__total = data.total;
      this.__page = data.page;
      this.__opts.table.getTableModel().setData(data.rows.map(this.__opts.cells), false);
      this.__updatePager(data.rows.length);
      if (this.__opts.onData) {
        this.__opts.onData(data, data.rows);
      }
    },

    __createPager() {
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      this.__info = new qx.ui.basic.Label("").set({ textColor: "app-muted" });
      row.add(this.__info);
      row.add(new qx.ui.core.Spacer(), { flex: 1 });
      row.add(new qx.ui.basic.Label("Sayfa başına:").set({ textColor: "app-muted" }));
      const size = new qx.ui.form.SelectBox().set({ width: 80 });
      ankamon.ui.table.ServerGrid.PAGE_SIZES.forEach(n => {
        const item = new qx.ui.form.ListItem(String(n), null, n);
        size.add(item);
        if (n === this.__size) {
          size.setSelection([item]);
        }
      });
      size.addListener("changeSelection", () => {
        // Görünen ilk kaydın yeri korunur: yeni boyutta onu içeren sayfaya geçilir.
        const first = this.__page * this.__size;
        this.__size = size.getSelection()[0].getModel();
        this.__page = Math.floor(first / this.__size);
        ankamon.page.Base.savePref(this.__user, this.__key + ".pageSize", this.__size);
        this.schedule();
      });
      row.add(size);
      const button = (label, tip, target) => {
        const b = new qx.ui.form.Button(label).set({ toolTipText: tip });
        b.addListener("execute", () => {
          this.__page = Math.max(0, Math.min(target(), this.__pages() - 1));
          this.load();
        });
        return b;
      };
      this.__pageLabel = new qx.ui.basic.Label("").set({ minWidth: 100, textAlign: "center" });
      this.__buttons = {
        first: button("«", "İlk sayfa", () => 0),
        prev: button("‹ Önceki", "Önceki sayfa", () => this.__page - 1),
        next: button("Sonraki ›", "Sonraki sayfa", () => this.__page + 1),
        last: button("»", "Son sayfa", () => this.__pages() - 1)
      };
      [this.__buttons.first, this.__buttons.prev, this.__pageLabel, this.__buttons.next, this.__buttons.last].forEach(w => row.add(w));
      return row;
    },

    __pages() {
      return Math.max(1, Math.ceil(this.__total / this.__size));
    },

    __updatePager(count) {
      const n = v => Number(v).toLocaleString("tr-TR");
      const from = this.__page * this.__size;
      this.__info.setValue(count ? `${n(from + 1)}–${n(from + count)} / ${n(this.__total)} ${this.__opts.noun}` : `0 ${this.__opts.noun}`);
      this.__pageLabel.setValue(`Sayfa ${n(this.__page + 1)} / ${n(this.__pages())}`);
      this.__buttons.first.setEnabled(this.__page > 0);
      this.__buttons.prev.setEnabled(this.__page > 0);
      this.__buttons.next.setEnabled(this.__page + 1 < this.__pages());
      this.__buttons.last.setEnabled(this.__page + 1 < this.__pages());
    }
  }
});
