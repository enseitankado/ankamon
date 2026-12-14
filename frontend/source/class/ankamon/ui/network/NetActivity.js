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
 * Hız testi penceresinin «Ağ etkinliği» bölümü (kullanıcı isteği 2026-12-15): Varlıklar tablosundaki «Ağ etkinliği» hücresiyle
 * AYNI değere göre sıralı, karşılaştırmalı çubuk grafik. Değer (bkz. page.Network, worker netscan/flows.py): sunucunun ~30 sn'lik
 * pasif dinlemede her cihazdan gördüğü trafik (kbit/sn; yayın/çoklu yayın ve sunucuyla konuşma) — en yoğun cihaz = 100 olacak
 * şekilde göreli 0–100. 10 dk'dan eski gözlem yok sayılır (hücre boş). Çevrim içi olup gözlemi olmayanlar sonda «veri yok».
 *
 * Satırlar yerinde güncellenir (çubuklar akıcı uzar/kısalır, sıra değişince yer değiştirir); cihaz başına küçük geçmiş çizgisi
 * gözlem zamanı değiştikçe büyür. İçerik pencereden uzunsa yalnız bu alan kayar.
 */
qx.Class.define("ankamon.ui.network.NetActivity", {
  extend: qx.ui.embed.Html,

  construct() {
    this.base(arguments, ankamon.ui.network.NetActivity.skeleton());
    this.__devices = [];
    this.__history = new Map();
    this.__rowEls = new Map();
    this.set({ overflowX: "hidden", overflowY: "auto", minHeight: 120, textColor: "text-primary-on-surface" });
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
    ROW_H: 30,
    HISTORY: 30,
    FRESH_S: 600,   // page.Network ile aynı: daha eski gözlem yok sayılır
    COLOR: "#2f80ed",

    /** Varlıklar ▸ Ağ etkinliği hücresinin kaynağı: taze gözlenen akış (kbit/sn) ya da null. */
    kbps(d) {
      const fresh = d.flow_at && (Date.now() / 1000 - d.flow_at) < ankamon.ui.network.NetActivity.FRESH_S;
      return fresh && d.flow_kbps !== null && d.flow_kbps !== undefined ? d.flow_kbps : null;
    },

    skeleton() {
      const N = ankamon.ui.network.NetActivity;
      return `<style>
.ank-na{font-size:12.5px;line-height:1.2;position:relative}
.ank-na *{box-sizing:border-box}
.ank-na-list{position:relative}
.ank-na-row{position:absolute;left:0;right:0;height:${N.ROW_H - 3}px;display:flex;align-items:center;gap:8px;
 border-bottom:1px solid rgba(128,128,128,.16);padding:0 6px;transition:top .5s cubic-bezier(.2,.8,.2,1),opacity .4s}
.ank-na-rank{width:18px;flex:none;text-align:right;opacity:.55;font-variant-numeric:tabular-nums}
.ank-na-name{width:190px;flex:none;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.ank-na-name small{opacity:.6;font-size:11px;margin-left:5px}
.ank-na-track{flex:1;min-width:60px;height:10px;border-radius:5px;background:rgba(128,128,128,.18);overflow:hidden}
.ank-na-track i{display:block;height:100%;width:0;border-radius:5px;background:${N.COLOR};transition:width .6s cubic-bezier(.2,.8,.2,1)}
.ank-na-score{width:30px;flex:none;text-align:right;font-weight:600;font-variant-numeric:tabular-nums}
.ank-na-detail{width:150px;flex:none;opacity:.7;font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
.ank-na-spark{width:60px;height:16px;flex:none}
.ank-na-spark polyline{fill:none;stroke:currentColor;stroke-width:1.3;opacity:.55;stroke-linejoin:round}
.ank-na-empty{padding:14px 8px;text-align:center;opacity:.7}
</style><div class="ank-na"><div class="ank-na-list" data-role="list"></div></div>`;
    }
  },

  members: {
    __root: null,
    __limit: 10,
    __devices: null,
    __history: null,
    __rowEls: null,
    __error: "",

    getLimit() {
      return this.__limit;
    },

    setLimit(limit) {
      this.__limit = Math.max(10, limit);
      this.__draw();
    },

    total() {
      return this.__all().length;
    },

    /** Taze gözlemi olan cihaz sayısı. */
    measured() {
      return this.__all().filter(r => r.kbps !== null).length;
    },

    /** GET /network/devices → devices. Geçmiş, gözlem zamanı (flow_at) değişince eklenir. */
    setDevices(devices) {
      this.__error = "";
      this.__devices = devices || [];
      const N = ankamon.ui.network.NetActivity;
      this.__devices.forEach(d => {
        const v = N.kbps(d);
        if (v === null) {
          return;
        }
        const list = this.__history.get(d.id) || [];
        if (!list.length || list[list.length - 1].t !== d.flow_at) {
          list.push({ t: d.flow_at, v });
          if (list.length > N.HISTORY) {
            list.shift();
          }
          this.__history.set(d.id, list);
        }
      });
      this.__draw();
    },

    setError(message) {
      this.__error = message;
      this.__draw();
    },

    /** Varlıklar'daki sıralamayla aynı: gözlenen akışa göre büyükten küçüğe; gözlemi olmayan çevrim içi cihazlar sonda. */
    __all() {
      const N = ankamon.ui.network.NetActivity, Ops = ankamon.ui.network.Ops;
      const rows = this.__devices.map(d => ({ id: d.id, d, kbps: N.kbps(d), name: Ops.deviceName(d) || d.ip || `#${d.id}` }))
        .filter(r => r.kbps !== null || r.d.online);
      const max = Math.max(0, ...rows.map(r => r.kbps || 0));
      rows.forEach(r => {
        r.score = r.kbps === null ? null : (max > 0 ? Math.round(100 * r.kbps / max) : 0);
      });
      return rows.sort((a, b) => (b.kbps === null ? -1 : b.kbps) - (a.kbps === null ? -1 : a.kbps) || a.name.localeCompare(b.name, "tr"));
    },

    __draw() {
      const all = this.__all();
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
        empty.textContent = this.__error || "Gösterilecek varlık yok.";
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
          el.innerHTML = '<span class="ank-na-rank"></span><span class="ank-na-name"><span data-r="name"></span><small data-r="ip"></small></span>' +
            '<span class="ank-na-track"><i></i></span><span class="ank-na-score" data-r="score"></span><span class="ank-na-detail" data-r="detail"></span>' +
            '<svg class="ank-na-spark" viewBox="0 0 60 16" preserveAspectRatio="none"><polyline points=""/></svg>';
          el.style.top = i * N.ROW_H + "px";
          list.appendChild(el);
          this.__rowEls.set(r.id, el);
        }
        const set = (key, text) => {
          const node = el.querySelector(`[data-r="${key}"]`);
          if (node.textContent !== text) {
            node.textContent = text;
          }
        };
        const d = r.d;
        el.querySelector(".ank-na-rank").textContent = String(i + 1);
        set("name", r.name);
        set("ip", r.name === d.ip ? "" : d.ip || "");
        set("score", r.score === null ? "—" : String(r.score));
        const detail = r.kbps === null ? "veri yok" :
          (r.kbps >= 1 ? `${Math.round(r.kbps)} kbit/sn` : `${(d.flow_pps || 0).toFixed(1)} pkt/sn`) + (d.flow_proto ? " · " + d.flow_proto : "");
        set("detail", detail);
        el.style.top = i * N.ROW_H + "px";
        el.style.opacity = r.kbps === null ? "0.5" : "1";
        el.querySelector(".ank-na-track i").style.width = (r.score || 0) + "%";
        el.title = r.kbps === null ? `${r.name}: son 10 dakikada sunucu bu cihazdan trafik görmedi`
          : `${r.name}: ağ etkinliği ${r.score} (en yoğun cihaz = 100) · görülen trafik ${detail}`;
        const hist = this.__history.get(r.id) || [];
        const poly = el.querySelector("polyline");
        if (hist.length >= 2) {
          const hi = Math.max(...hist.map(h => h.v), 0.01);
          poly.setAttribute("points", hist.map((h, k) => `${(60 * k / (N.HISTORY - 1)).toFixed(1)},${(15 - 14 * h.v / hi).toFixed(1)}`).join(" "));
        } else {
          poly.setAttribute("points", "");
        }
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
