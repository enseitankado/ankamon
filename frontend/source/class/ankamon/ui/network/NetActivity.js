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
 * Hız testi ▸ Ölçüm sekmesinin «Ağ etkinliği» grafiği (kullanıcı isteği 2026-12-15): Varlıklar tablosundaki «Ağ etkinliği» değeri
 * (0–100, en hareketli cihaz = 100; kaynak worker netscan/flows.py — sunucunun ~30 sn'lik pasif dinlemede cihazdan gördüğü trafik).
 *
 * Sürekli değil: yalnız hız testi sürerken toplanır. Ölçüm süresince (başlangıçtan önceki son gözlem penceresi dahil) gelen her
 * gözlem (cihaz + gözlem zamanı) bir kez sayılır; çubuk cihazın bu gözlemlerinin ortalamasının en yüksek ortalamaya oranıdır.
 * Ölçüm bitince sonuç donar (snapshot) ve geçmiş kaydına eklenir; pencere yeniden açılınca son ölçümünkü gösterilir.
 * Satırlar yerinde güncellenir; içerik alandan uzunsa yalnız bu alan kayar.
 */
qx.Class.define("ankamon.ui.network.NetActivity", {
  extend: qx.ui.embed.Html,

  construct() {
    this.base(arguments, ankamon.ui.network.NetActivity.skeleton());
    this.__samples = new Map();
    this.__names = new Map();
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
    FLOW_WINDOW: 30,   // sn; netscan gözlem penceresi (NETSCAN_FLOW_WINDOW) — başlangıçla örtüşen son gözlem de sayılır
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
    __since: null,
    __samples: null,
    __names: null,
    __rowEls: null,
    __rows: null,
    __empty: "Ağ etkinliği hız testi sırasında ölçülür: «Testi başlat» ile ölçüm süresince ortalaması burada görünür.",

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

    /** Hız testi başladı (sunucu saatiyle başlangıç): toplama sıfırlanır. */
    begin(started) {
      this.__since = started - ankamon.ui.network.NetActivity.FLOW_WINDOW;
      this.__samples = new Map();
      this.__rows = [];
      this.__empty = "Ölçülüyor — ilk gözlem bekleniyor (netscan yaklaşık 35 sn'de bir gözler)…";
      this.__draw();
    },

    /** Ölçüm sürerken GET /network/devices yanıtı: ölçüm süresine düşen her yeni gözlem bir kez eklenir. */
    add(devices) {
      if (this.__since === null) {
        return;
      }
      (devices || []).forEach(d => {
        if (!d.flow_at || d.flow_at < this.__since || d.flow_kbps === null || d.flow_kbps === undefined) {
          return;
        }
        const map = this.__samples.get(d.id) || new Map();
        map.set(d.flow_at, d.flow_kbps);
        this.__samples.set(d.id, map);
        this.__names.set(d.id, ankamon.ui.network.Ops.deviceName(d) || d.ip || `#${d.id}`);
      });
      const avg = [...this.__samples].map(([id, map]) => ({ id, name: this.__names.get(id), kbps: [...map.values()].reduce((a, b) => a + b, 0) / map.size }));
      const max = Math.max(0, ...avg.map(r => r.kbps));
      this.__rows = avg.map(r => ({ id: r.id, name: r.name, score: max > 0 ? Math.round(100 * r.kbps / max) : 0 }))
        .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "tr"));
      if (!this.__rows.length) {
        this.__empty = "Ölçülüyor — ilk gözlem bekleniyor (netscan yaklaşık 35 sn'de bir gözler)…";
      }
      this.__draw();
    },

    /** Ölçüm bitti: toplama durur. @return {Array} [{id, name, score}] — geçmişe kaydedilecek sonuç */
    finish() {
      this.__since = null;
      if (!this.__rows.length) {
        this.__empty = "Ölçüm süresince ağda gözlem yapılamadı.";
        this.__draw();
      }
      return this.__rows.slice();
    },

    /** Kayıtlı (geçmişteki) sonuç: [{id, name, score}] */
    setSnapshot(rows) {
      if (this.__since !== null) {
        return;   // ölçüm sürüyor: canlı toplama öncelikli
      }
      this.__rows = (rows || []).slice().sort((a, b) => b.score - a.score);
      this.__empty = rows ? "Son ölçümde ağda gözlem yapılamadı." : this.__empty;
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
