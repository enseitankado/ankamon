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
 * Hız testi ▸ Ölçüm sekmesinin «Ağ etkinliği» grafiği (kullanıcı isteği 2026-12-15): hız testiyle PARALEL ölçülen ağ etkinliği
 * (worker speedtest.activity_loop — sunucunun 5 sn'lik pasif yakalama pencerelerinde her cihazdan gördüğü trafiğin ölçüm süresince
 * ortalaması; en hareketli cihaz = 100). Varlıklar tablosundan alınmaz. Ölçüm sürerken her pencerede güncellenir, bitince donar
 * ve geçmiş kaydına girer. Satırlar yerinde güncellenir; içerik alandan uzunsa yalnız bu alan kayar.
 */
qx.Class.define("ankamon.ui.network.NetActivity", {
  extend: qx.ui.embed.Html,

  construct() {
    this.base(arguments, ankamon.ui.network.NetActivity.skeleton());
    this.__rowEls = new Map();
    this.__rows = [];
    this.set({ overflowX: "hidden", overflowY: "auto", minHeight: 90, textColor: "text-primary-on-surface" });
    this.addListenerOnce("appear", () => {
      this.__root = this.getContentElement().getDomElement();
      this.__draw();
    });
  },

  events: {
    /** Gösterilen/toplam sayısı değişti: {shown, total} */
    changeCount: "qx.event.type.Data"
  },

  statics: {
    ROW_H: 26,
    COLOR: "#2f80ed",

    skeleton() {
      const N = ankamon.ui.network.NetActivity;
      return `<style>
.ank-na{font-size:12.5px;line-height:1.2}
.ank-na *{box-sizing:border-box}
.ank-na-list{position:relative}
.ank-na-row{position:absolute;left:0;right:0;height:${N.ROW_H - 2}px;display:flex;align-items:center;gap:8px;
 border-bottom:1px solid rgba(128,128,128,.14);padding:0 6px;transition:top .5s cubic-bezier(.2,.8,.2,1)}
.ank-na-rank{width:18px;flex:none;text-align:right;opacity:.55;font-variant-numeric:tabular-nums}
.ank-na-name{width:200px;flex:none;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.ank-na-track{flex:1;min-width:60px;height:10px;border-radius:5px;background:rgba(128,128,128,.18);overflow:hidden}
.ank-na-track i{display:block;height:100%;width:0;border-radius:5px;background:${N.COLOR};transition:width .6s cubic-bezier(.2,.8,.2,1)}
.ank-na-score{width:30px;flex:none;text-align:right;font-weight:600;font-variant-numeric:tabular-nums}
.ank-na-empty{padding:14px 8px;text-align:center;opacity:.7}
</style><div class="ank-na"><div class="ank-na-list" data-role="list"></div></div>`;
    }
  },

  members: {
    __root: null,
    __limit: 10,
    __rowEls: null,
    __rows: null,
    __empty: "",

    getLimit() {
      return this.__limit;
    },

    setLimit(limit) {
      this.__limit = Math.max(10, limit);
      this.__draw();
    },

    total() {
      return this.__rows.length;
    },

    /** @param rows {Array} [{id, name, score}] (score 0–100) @param emptyText {String} liste boşken yazılacak */
    setRows(rows, emptyText) {
      this.__rows = (rows || []).slice().sort((a, b) => b.score - a.score || String(a.name).localeCompare(String(b.name), "tr"));
      this.__empty = emptyText || "";
      this.__draw();
    },

    __draw() {
      const all = this.__rows;
      this.fireDataEvent("changeCount", { shown: Math.min(this.__limit, all.length), total: all.length });
      if (!this.__root) {
        return;
      }
      const N = ankamon.ui.network.NetActivity;
      const list = this.__root.querySelector('[data-role="list"]');
      const shown = all.slice(0, this.__limit);
      list.style.height = Math.max(shown.length, 1) * N.ROW_H + "px";

      let empty = list.querySelector(".ank-na-empty");
      if (!shown.length) {
        if (!empty) {
          list.insertAdjacentHTML("afterbegin", '<div class="ank-na-empty"></div>');
          empty = list.querySelector(".ank-na-empty");
        }
        empty.textContent = this.__empty;
      } else if (empty) {
        empty.remove();
      }

      const keep = new Set();
      shown.forEach((r, i) => {
        keep.add(r.id);
        let el = this.__rowEls.get(r.id);
        if (!el) {
          el = document.createElement("div");
          el.className = "ank-na-row";
          el.innerHTML = '<span class="ank-na-rank"></span><span class="ank-na-name"></span><span class="ank-na-track"><i></i></span>' +
            '<span class="ank-na-score"></span>';
          el.style.top = i * N.ROW_H + "px";
          list.appendChild(el);
          this.__rowEls.set(r.id, el);
        }
        el.querySelector(".ank-na-rank").textContent = String(i + 1);
        el.querySelector(".ank-na-name").textContent = r.name;
        el.querySelector(".ank-na-score").textContent = String(r.score);
        el.querySelector(".ank-na-track i").style.width = r.score + "%";
        el.style.top = i * N.ROW_H + "px";
        el.title = `${r.name}: ağ etkinliği ${r.score} (en hareketli cihaz = 100)`;
      });
      this.__rowEls.forEach((el, id) => {
        if (!keep.has(id)) {
          el.remove();
          this.__rowEls.delete(id);
        }
      });
    }
  }
});
