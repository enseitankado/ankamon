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
 * Hız testi penceresinin «Ağ etkinliği» bölümü (kullanıcı isteği 2026-12-15): varlıkların (cihazların) ağı şu an ne kadar kullandığı,
 * toplam (indirme + gönderme) trafiğe göre en yüksekten sıralı çubuk grafik. İlk 10 gösterilir; «Daha fazla» ile 10'ar artar.
 *
 * Veri, Varlıklar tablosunun D:Mbit/sn ve U:Mbit/sn sütunlarıyla aynıdır (GET /metrics/latest: cihazların node_exporter ağ sayaçlarının
 * son ölçüm aralığındaki artışı). Pencere açık kaldıkça kendiliğinden tazelenir (sekme arka plandayken yoklamaz). Satırlar yerinde
 * güncellenir: çubuklar akıcı uzar/kısalır, sıra değişince satır yer değiştirir; cihaz başına küçük bir geçmiş çizgisi (son örnekler)
 * eklenir. Ölçüm programı olmayan cihazlarda veri yoktur, listede görünmez.
 */
qx.Class.define("ankamon.ui.network.NetActivity", {
  extend: qx.ui.embed.Html,

  construct() {
    this.base(arguments, ankamon.ui.network.NetActivity.skeleton());
    this.__devices = new Map();
    this.__history = new Map();
    this.__rowEls = new Map();
    this.__latest = {};
    this.set({ overflowX: "hidden", overflowY: "hidden", textColor: "text-primary-on-surface" });
    this.__fit();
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
    ROW_H: 40,
    HISTORY: 36,
    COLORS: { rx: "#2f80ed", tx: "#8b5cf6" },

    /** Mbit/sn → "12,4" ; çok küçükler "0". */
    mbit(value) {
      if (!(value >= 0.005)) {
        return "0";
      }
      return value.toFixed(value >= 100 ? 0 : (value >= 10 ? 1 : 2)).replace(".", ",");
    },

    skeleton() {
      const C = ankamon.ui.network.NetActivity.COLORS;
      return `<style>
.ank-na{font-size:13px;line-height:1.3}
.ank-na *{box-sizing:border-box}
.ank-na-legend{display:flex;gap:16px;align-items:center;margin:0 0 6px;font-size:12px;opacity:.85}
.ank-na-legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:baseline}
.ank-na-live{margin-left:auto;display:flex;align-items:center;gap:6px}
.ank-na-dot{width:8px;height:8px;border-radius:50%;background:#16a34a;animation:ank-na-pulse 1.6s ease-in-out infinite}
@keyframes ank-na-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.35;transform:scale(.7)}}
.ank-na-list{position:relative}
.ank-na-row{position:absolute;left:0;right:0;height:${ankamon.ui.network.NetActivity.ROW_H - 4}px;display:flex;align-items:center;gap:10px;
 border:1px solid rgba(128,128,128,.22);border-radius:8px;padding:0 10px;background:rgba(128,128,128,.05);transition:top .5s cubic-bezier(.2,.8,.2,1),opacity .4s}
.ank-na-rank{width:20px;flex:none;text-align:right;opacity:.55;font-variant-numeric:tabular-nums}
.ank-na-name{width:210px;flex:none;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.ank-na-name small{display:block;opacity:.6;font-size:11px;overflow:hidden;text-overflow:ellipsis}
.ank-na-track{flex:1;min-width:60px;height:14px;border-radius:7px;background:rgba(128,128,128,.18);overflow:hidden;display:flex}
.ank-na-track i{display:block;height:100%;width:0;transition:width .6s cubic-bezier(.2,.8,.2,1)}
.ank-na-track i.rx{background:${C.rx}}
.ank-na-track i.tx{background:${C.tx}}
.ank-na-vals{width:178px;flex:none;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.ank-na-vals b{font-weight:600}
.ank-na-vals small{opacity:.62;font-size:11px}
.ank-na-spark{width:78px;height:22px;flex:none}
.ank-na-spark polyline{fill:none;stroke:currentColor;stroke-width:1.4;opacity:.6;stroke-linejoin:round}
.ank-na-empty{padding:18px 8px;text-align:center;opacity:.7}
.ank-na-help{margin-top:10px;border:1px solid rgba(128,128,128,.25);border-radius:8px;padding:9px 12px;background:rgba(47,128,237,.07);font-size:12.5px}
.ank-na-help b{font-weight:600}
.ank-na-help p{margin:0 0 4px}
.ank-na-help ul{margin:2px 0 0;padding-left:18px}
</style>
<div class="ank-na">
 <div class="ank-na-legend"><span><i style="background:${C.rx}"></i>İndirme (↓ cihazın aldığı)</span><span><i style="background:${C.tx}"></i>Gönderme (↑ cihazın gönderdiği)</span>
  <span class="ank-na-live"><span class="ank-na-dot"></span><span data-role="live">Canlı</span></span></div>
 <div class="ank-na-list" data-role="list"></div>
 <div class="ank-na-help" data-role="help">
  <p><b>Bu sıralama neyi gösteriyor?</b> Ağdaki cihazların (varlıkların) şu an ağı ne kadar kullandığını. Her cihaz kendi ağ kartından ne kadar veri
   <span style="color:${C.rx}">indirdiğini</span> ve ne kadar <span style="color:${C.tx}">gönderdiğini</span> bildirir; liste bu ikisinin toplamı en yüksek olandan başlar.
   Değerler Mbit/sn'dir ve son ölçüm aralığının (yaklaşık 1 dk) ortalamasıdır; anlık değil, birkaç on saniyelik bir özettir.</p>
  <p><b>Nasıl yorumlamalı?</b></p>
  <ul>
   <li>Çubuk ne kadar uzunsa o cihaz ağı o kadar çok kullanıyordur. Çubuklar listedeki en yüksek cihaza göre ölçeklenir; ağ sakinse hepsi kısa kalır.</li>
   <li>Üstteki internet hızıyla karşılaştırın: ilk birkaç cihazın toplamı internet hızına yaklaşıyorsa ağın yavaşlığının nedeni büyük olasılıkla bu cihazlardır.</li>
   <li>Yüksek değer tek başına arıza değildir (güncelleme, yedekleme, video olabilir). Sürekli en üstte duran beklenmedik bir cihaz ise incelenmelidir.</li>
   <li>Ölçüm programı (node_exporter) olmayan cihazlar listede görünmez; bu liste sunucunun yaptığı hız testini içermez.</li>
  </ul>
 </div>
</div>`;
    }
  },

  members: {
    __root: null,
    __limit: 10,
    __devices: null,
    __latest: null,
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

    /** Sıralanabilir (verisi olan) varlıkların sayısı. */
    total() {
      return this.__ranked().length;
    },

    /** Cihaz adları (kimlik → cihaz kaydı); seyrek tazelenir. */
    setDevices(devices) {
      this.__devices = new Map(devices.map(d => [d.id, d]));
      this.__draw();
    },

    /** Son ağ ölçümleri (GET /metrics/latest → latest). Cihaz başına geçmiş yalnızca örnek zamanı değişince eklenir. */
    setMetrics(latest) {
      this.__error = "";
      this.__latest = latest || {};
      const N = ankamon.ui.network.NetActivity;
      Object.keys(this.__latest).forEach(id => {
        const m = this.__latest[id];
        if (m.net_rx_mbit === null || m.net_rx_mbit === undefined) {
          return;
        }
        const list = this.__history.get(id) || [];
        if (!list.length || list[list.length - 1].t !== m.time) {
          list.push({ t: m.time, v: (m.net_rx_mbit || 0) + (m.net_tx_mbit || 0) });
          if (list.length > N.HISTORY) {
            list.shift();
          }
          this.__history.set(id, list);
        }
      });
      this.__draw();
    },

    setError(message) {
      this.__error = message;
      this.__draw();
    },

    __ranked() {
      return Object.keys(this.__latest)
        .filter(id => this.__latest[id].net_rx_mbit !== null && this.__latest[id].net_rx_mbit !== undefined)
        .map(id => {
          const m = this.__latest[id];
          return { id, rx: m.net_rx_mbit || 0, tx: m.net_tx_mbit || 0, total: (m.net_rx_mbit || 0) + (m.net_tx_mbit || 0), time: m.time,
            device: this.__devices.get(Number(id)) || this.__devices.get(id) };
        })
        .sort((a, b) => b.total - a.total);
    },

    /** Pencere yüksekliği: gösterilen satır sayısına göre (liste + açıklama sabit payı). */
    __fit() {
      const N = ankamon.ui.network.NetActivity;
      const rows = Math.max(1, Math.min(this.__limit, this.__ranked().length));
      const box = this.__root && this.__root.querySelector(".ank-na");
      // Görünürken gerçek içerik yüksekliği (açıklama metni genişliğe göre sarılır); önce kaba kestirim.
      this.setHeight(box && box.offsetHeight ? box.offsetHeight + 8 : 34 + rows * N.ROW_H + 8 + 190);
    },

    __draw() {
      this.__fit();
      this.fireDataEvent("changeCount", { shown: Math.min(this.__limit, this.__ranked().length), total: this.__ranked().length });
      if (!this.__root) {
        return;
      }
      const N = ankamon.ui.network.NetActivity, esc = qx.bom.String.escape;
      const list = this.__root.querySelector('[data-role="list"]');
      const ranked = this.__ranked();
      const shown = ranked.slice(0, this.__limit);
      list.style.height = Math.max(shown.length, 1) * N.ROW_H + "px";
      const scale = Math.max(shown.length ? shown[0].total : 0, 1); // 1 Mbit/sn altı: ağ sakin, çubuklar kısa kalsın

      const empty = list.querySelector(".ank-na-empty");
      if (!shown.length) {
        if (!empty) {
          list.insertAdjacentHTML("afterbegin", '<div class="ank-na-empty"></div>');
        }
        list.querySelector(".ank-na-empty").textContent = this.__error || "Henüz ağ trafiği ölçümü olan varlık yok (ölçüm programı kurulu cihazlar ilk taramadan sonra görünür).";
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
            '<span class="ank-na-track"><i class="rx"></i><i class="tx"></i></span><span class="ank-na-vals"><b data-r="total"></b> <small data-r="split"></small></span>' +
            '<svg class="ank-na-spark" viewBox="0 0 78 22" preserveAspectRatio="none"><polyline points=""/></svg>';
          el.style.top = i * N.ROW_H + "px";
          list.appendChild(el);
          this.__rowEls.set(r.id, el);
        }
        const d = r.device || {};
        const set = (key, text) => {
          const node = el.querySelector(`[data-r="${key}"]`);
          if (node.textContent !== text) {
            node.textContent = text;
          }
        };
        const name = d.label || d.hostname || d.ip || `Cihaz ${r.id}`;
        el.querySelector(".ank-na-rank").textContent = String(i + 1);
        set("name", name);
        set("ip", [d.hostname && d.hostname !== name ? d.hostname : "", d.ip || ""].filter(Boolean).join(" · "));
        set("total", `${N.mbit(r.total)} Mbit/sn`);
        set("split", `↓${N.mbit(r.rx)} ↑${N.mbit(r.tx)}`);
        el.style.top = i * N.ROW_H + "px";
        el.title = `${name}: indirme ${N.mbit(r.rx)} Mbit/sn, gönderme ${N.mbit(r.tx)} Mbit/sn (son ölçüm aralığı ortalaması)`;
        // Çubuk: yüzde, ölçeğe göre; toplam çok küçükse en az 0 genişlik (görünmez).
        el.querySelector(".rx").style.width = Math.min(100, 100 * r.rx / scale) + "%";
        el.querySelector(".tx").style.width = Math.min(100 - 100 * r.rx / scale, 100 * r.tx / scale) + "%";
        // Eski veri (5 dk'dan eski ölçüm) soluk gösterilir.
        const age = r.time ? (Date.now() - Date.parse(r.time)) / 1000 : 0;
        el.style.opacity = age > 300 ? "0.5" : "1";
        // Geçmiş çizgisi
        const hist = this.__history.get(r.id) || [];
        const poly = el.querySelector("polyline");
        if (hist.length >= 2) {
          const hi = Math.max(...hist.map(h => h.v), 0.01);
          poly.setAttribute("points", hist.map((h, k) => `${(78 * k / (N.HISTORY - 1)).toFixed(1)},${(20 - 18 * h.v / hi).toFixed(1)}`).join(" "));
        } else {
          poly.setAttribute("points", "");
        }
      });
      // Listeden çıkanlar
      this.__rowEls.forEach((el, id) => {
        if (!keep.has(id)) {
          el.remove();
          this.__rowEls.delete(id);
        }
      });

      // Üst bilgi: en yeni örneğin yaşı
      const newest = ranked.reduce((best, r) => r.time && (!best || Date.parse(r.time) > Date.parse(best)) ? r.time : best, null);
      const live = this.__root.querySelector('[data-role="live"]');
      const ageText = newest ? Math.max(0, Math.round((Date.now() - Date.parse(newest)) / 1000)) : null;
      this.__fit();
      live.textContent = ageText === null ? "Canlı" : `Canlı · en yeni örnek ${ageText < 90 ? ageText + " sn" : Math.round(ageText / 60) + " dk"} önce`;
    },

    /** Zamanla değişen etiketler (örnek yaşı) için dışarıdan çağrılır. */
    tick() {
      this.__draw();
    }
  }
});
