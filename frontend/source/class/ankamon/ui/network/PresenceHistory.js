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
 * Cihaz ayrıntıları ▸ Açık/kapalı (kullanıcı isteği 2026-12-25): varlığın ağda görüldüğü (açık) aralıklar, yeniden eskiye. Kaynak
 * ağ tarayıcısıdır (göç 140 net_presence, GET /network/devices/{id}/presence); yalnız görünür (ARP duyumu) varlıklar dahil bütün
 * Varlıklar satırlarında aynıdır — cihaz kaydı ya da IP erişimi gerekmez.
 */
qx.Class.define("ankamon.ui.network.PresenceHistory", {
  extend: qx.ui.container.Composite,

  /** @param asset {Map} Varlıklar satırı (NetworkApi::devices) */
  construct(asset) {
    super(new qx.ui.layout.VBox(8));
    this.__asset = asset;
    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    bar.add(new qx.ui.basic.Label("Son"));
    const days = new qx.ui.form.SelectBox();
    ankamon.ui.network.PresenceHistory.DAYS.forEach(([n, label]) => days.add(new qx.ui.form.ListItem(label, null, n)));
    days.setSelection([days.getSelectables().find(i => i.getModel() === 30)]);
    days.addListener("changeSelection", e => this.__load(e.getData()[0].getModel()));
    bar.add(days);
    this.__summary = new qx.ui.basic.Label("").set({ rich: true, textColor: "app-muted" });
    bar.add(this.__summary, { flex: 1 });
    this.add(bar);
    this.__list = new qx.ui.basic.Label("Yükleniyor…").set({ rich: true, wrap: true, selectable: true, allowGrowX: true });
    this.add(new qx.ui.container.Scroll(this.__list), { flex: 1 });
    this.__load(30);
  },

  statics: {
    DAYS: [[1, "24 saat"], [7, "7 gün"], [30, "30 gün"], [90, "90 gün"], [366, "1 yıl"]],

    /**
     * Aralıkların özeti: pencere içinde toplam açık süre (sn) ve kapalıdan açığa geçiş sayısı.
     * @param up {Array} [[başlangıç, bitiş|null], …] @param from {Number} pencerenin başı @param now {Number}
     */
    totals(up, from, now, blind = []) {
      const seconds = up.reduce((sum, [a, b]) => sum + Math.max(0, (b === null ? now : b) - Math.max(a, from)), 0);
      const { startUnknown } = ankamon.ui.network.PresenceHistory;
      return { seconds, opened: up.filter(([a]) => a >= from && !startUnknown(a, blind)).length };
    },

    /** Açılış anı bilinmiyor: cihaz, taranmayan sürenin (Ankamon kapalıydı) ardından ilk taramada açık bulundu. */
    startUnknown(at, blind) {
      return blind.some(span => span[1] !== null && Math.abs(at - span[1]) <= 60);
    },

    /** Kapanış anı bilinmiyor: cihaz, tarama durmadan hemen önce açıktı. */
    endUnknown(at, blind) {
      return blind.some(([a]) => Math.abs(at - a) <= 60);
    }
  },

  members: {
    __asset: null,
    __list: null,
    __summary: null,
    __request: 0,

    async __load(days) {
      const request = ++this.__request;
      let res;
      try {
        res = await ankamon.io.Api.get(`/network/devices/${this.__asset.id}/presence`, { days });
      } catch (e) {
        if (!this.isDisposed() && request === this.__request) {
          this.__summary.setValue("");
          this.__list.setValue("Tarihçe okunamadı: " + qx.bom.String.escape(e.message || String(e)));
        }
        return;
      }
      if (this.isDisposed() || request !== this.__request) {
        return;
      }
      const F = ankamon.util.Format;
      const from = Math.max(res.now - days * 86400, res.since || 0);
      const { totals, startUnknown, endUnknown } = ankamon.ui.network.PresenceHistory;
      const blind = res.blind || [];
      const sum = totals(res.up, from, res.now, blind);
      this.__summary.setValue(res.up.length ? `Toplam <b>${F.span(sum.seconds)}</b> açık, ${sum.opened} kez açıldı.` : "");
      if (!res.up.length) {
        this.__list.setValue("Bu sürede açık görülmedi." + (res.since ? ` Kayıt başlangıcı: ${F.dateTime(res.since * 1000)}.` : ""));
        return;
      }
      const cell = "padding:4px 8px;border-bottom:1px solid rgba(128,128,128,.25);text-align:left";
      const row = (tag, cells) => "<tr>" + cells.map(c => `<${tag} style="${cell}">${c}</${tag}>`).join("") + "</tr>";
      this.__list.setValue('<table style="border-collapse:collapse;width:100%;font:inherit">' +
        row("th", ["Açıldı", "Kapandı", "Açık kaldığı süre"]) +
        res.up.map(([a, b]) => row("td", [
          startUnknown(a, blind) ? `bilinmiyor (${F.dateTime(a * 1000)}'de açıktı)` : F.dateTime(a * 1000),
          b === null ? "açık" : endUnknown(b, blind) ? `bilinmiyor (${F.dateTime(b * 1000)}'de açıktı)` : F.dateTime(b * 1000),
          F.span((b === null ? res.now : b) - a)])).join("") + "</table>" +
        (blind.length ? '<p style="opacity:.75">«Bilinmiyor»: Ankamon o sırada ağı taramıyordu (kapalıydı ya da tarama ertelenmişti).</p>' : "") +
        (res.since ? `<p style="opacity:.75">Kayıt başlangıcı: ${F.dateTime(res.since * 1000)}. Saatler ağ taramasının durum ` +
          "değişimini gördüğü andır.</p>" : ""));
    }
  }
});
