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
 * Tablolarda değişmeyen satır yeniden çizilmez (kullanıcı isteği 2026-12-23) — Ankamon'daki TÜM qx tabloları için.
 *
 * qx.ui.table.pane.Pane her setData'da bütün görünen satırların HTML'ini baştan yazar. Listeler birkaç saniyede bir
 * tazelendiğinden, hiçbir şey değişmemişken bile satırlar DOM'dan silinip yeniden kuruluyordu: fare altındaki satırın vurgusu ve
 * ipucu kayboluyor, seçili metin bozuluyor, zayıf istemcide her turda gözle görülür duraklama oluyordu. Burada yeni HTML, son
 * yazılanla satır satır karşılaştırılır ve yalnız farklı satırların düğümü değiştirilir. HTML yine üretilir (çiziciler hücre
 * dışındaki bilgiye de bakabilir), kazanç DOM'da ve yerleşimdedir.
 *
 * Yalnız ipucu değişen satırın düğümü de yerinde kalır, ipucu metni yerinde güncellenir (__syncHints): ölçüm hücrelerinin ipucu
 * «Ölçüldü: 3 dk. 17 sn. önce» diye başladığından (page.Devices.timedHint) metin her saniye başkadır.
 *
 * Satırlara dokunan öteki yollar (seçim/odak biçemi, tek satır güncellemesi, kısa kaydırma) son yazılanı geçersiz kılar:
 * ardından gelen ilk tazelemede bütün satırlar yazılır.
 */
qx.Class.define("ankamon.ui.table.RowDiffPatch", {
  type: "static",

  statics: {
    __installed: false,

    /**
     * Modelde bu alan doğruyken gövde çizilmez: sıralı listeye veri konurken önce sırasız hâli yayılır, hemen ardından sıralanıp
     * bir daha yayılır (page.Base.keepSortOnReload) — aradaki sırasız hâli yazmak bütün satırları iki kez değiştirirdi.
     */
    HOLD: "$$ankamonResorting",

    /**
     * Satırın yeni HTML'i eskisinden yalnız ipuçlarıyla ayrılıyorsa bunları var olan düğüme yazar. Fare altındaki hücrenin ipucu
     * title'da değil data-ankamon-title'dadır (ui.ToolTipPolicy).
     * @return {Boolean} düğüm güncel; false: satır değiştirilmeli
     */
    __syncHints(node, before, after) {
      const hint = / title="[^"]*"/g;
      if (before.replace(hint, "") !== after.replace(hint, "")) {
        return false;
      }
      const box = document.createElement("div");
      box.innerHTML = after;
      const fresh = box.firstChild;
      const from = fresh.querySelectorAll("[title]");
      const to = node.querySelectorAll("[title],[data-ankamon-title]");
      if (from.length !== to.length) {
        return false;
      }
      from.forEach((el, i) => {
        const text = el.getAttribute("title");
        const name = to[i].hasAttribute("title") ? "title" : "data-ankamon-title";
        if (name !== "title") {
          el.removeAttribute("title");
          el.setAttribute(name, text);
        }
        if (to[i].getAttribute(name) !== text) {
          to[i].setAttribute(name, text);
        }
      });
      return node.isEqualNode(fresh);
    },

    /** Uygulama açılışında bir kez çağrılır (bkz. Application.main). */
    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const hold = this.HOLD;
      const syncHints = this.__syncHints;
      const proto = qx.ui.table.pane.Pane.prototype;
      const draw = proto._updateAllRows;
      const forget = name => {
        const own = proto[name];
        proto[name] = function(...args) {
          if (this.$$ankamonRows) {
            this.$$ankamonRows.html = null;
          }
          return own.apply(this, args);
        };
      };
      ["_updateRowStyles", "_updateSingleRow", "_scrollContent"].forEach(forget);

      // Yeni veriye göre sütunlar tek tek genişletilir ve her biri gövdeyi baştan çizdirirdi (grup değişince dört kez, Pi'de
      // 4 × 60 ms). Çizim o anki iş bitince, ekran boyanmadan bir kez yapılır; başlık genişlikleri beklemez.
      proto.setColumnWidth = function() {
        if (!this.$$ankamonWidths) {
          this.$$ankamonWidths = true;
          Promise.resolve().then(() => {
            this.$$ankamonWidths = false;
            if (!this.isDisposed() && !this.getTable().isDisposed()) {
              this.updateContent(true);
            }
          });
        }
      };

      proto._updateAllRows = function() {
        const table = this.getTable();
        const model = table.getTableModel();
        if (model[hold]) {
          return;
        }
        // Pencere sürüklenirken gövde bekler, bırakınca son hâliyle bir kez çizilir (kullanıcı isteği 2026-12-30).
        if (this.$$ankamonRows && ankamon.ui.DragUpdateHold.isActive()) {
          ankamon.ui.DragUpdateHold.run(() => !this.isDisposed() && !table.isDisposed() && this.updateContent(true), this);
          return;
        }
        const el = this.getContentElement().getDomElement();
        const first = this.getFirstVisibleRow();
        const count = Math.max(0, Math.min(this.getVisibleRowCount(), model.getRowCount() - first));
        if (!el || !count) {
          this.$$ankamonRows = null;
          draw.call(this);
          return;
        }
        const paneModel = this.getPaneScroller().getTablePaneModel();
        const shape = [paneModel.getColumnCount(), count, table.getRowHeight(), table.getForceLineHeight()].join();
        const html = [];
        for (let row = first; row < first + count; row++) {
          html.push(this._getRowsHtml(row, 1));
        }
        const last = this.$$ankamonRows;
        const body = el.firstChild;
        if (!last || last.body !== body || last.shape !== shape || body.childNodes.length !== count) {
          draw.call(this);
          this.$$ankamonRows = { body: el.firstChild, shape, html };
          return;
        }
        const before = last.html;
        last.html = html;
        const changed = before && [...html.keys()].filter(i => html[i] !== before[i] && !syncHints(body.childNodes[i], before[i], html[i]));
        if (!changed || changed.length > count / 2) {
          body.innerHTML = html.join("");
        } else if (changed.length) {
          const box = document.createElement("div");
          box.innerHTML = changed.map(i => html[i]).join("");
          const fresh = [...box.childNodes];
          const old = changed.map(i => body.childNodes[i]);
          old.forEach((node, k) => body.replaceChild(fresh[k], node));
        }
        this.setWidth(paneModel.getTotalWidth());
        this.fireEvent("paneUpdated");
      };
    }
  }
});
