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
 * Hazır / serbest komut pencerelerinin «Hedefler» bölümü (kullanıcı isteği 2026-12-29): komutun gideceği cihazlar çerçeveli bir alanda
 * yan yana minik kutularda durur, her kutunun solunda işletim sisteminin simgesi (ui.devices.OsFamilyIcon), yanında adı; IP, sistem ve
 * çevrim durumu ipucunda. Pencere uzamasın diye alan en çok MAX_ROWS satır yüksekliğindedir, fazlası dikey kaydırılır.
 *
 * Kutular tek HTML parçasında çizilir: yüzlerce cihaz seçiliyken cihaz başına qx bileşeni kurmak pencerenin açılışını geciktirir.
 * Kullananlar: DeviceOps.run (Komut çalıştır) ve DeviceOps.runReadyAction (sabitlenmiş / menüden açılan hazır komut penceresi).
 */
qx.Class.define("ankamon.ui.devices.CommandTargetBed", {
  extend: qx.ui.container.Composite,

  /**
   * @param devices {Array} hedef cihazlar ({label, hostname, ip, os_family, os_name, online})
   * @param width {Number} açılıştaki genişlik, px (pencerenin iç genişliği) — satır sayısı pencere görünmeden bununla ölçülür
   */
  construct(devices, width) {
    super(new qx.ui.layout.VBox(4));
    const P = ankamon.ui.devices.Platforms;
    const esc = qx.bom.String.escape;
    this.add(new qx.ui.basic.Label(`<b>Hedefler:</b> ${esc(P.summary(devices))}`).set({ rich: true,
      toolTipText: "Cihazların işletim sistemi ailesi: komutlar ve hazır işlemler her cihaza kendi sistemine göre gönderilir." }));
    const bed = this.__bed = new qx.ui.embed.Html(this.__html(devices)).set({ overflowY: "auto", allowGrowY: false, focusable: false });
    // Kaydırma alanı ekran okuyucuya liste, klavyeye odak durağı (yalnız taşınca — bkz. __fit).
    const el = bed.getContentElement();
    el.setAttribute("aria-label", `Hedef cihazlar (${devices.length})`);
    el.setAttribute("role", "group");
    el.setStyles({ "scrollbar-width": "thin", "border-radius": "6px", "box-sizing": "border-box",
      border: `1px solid ${ankamon.theme.SemanticColor.tint("text-primary-on-surface", 0.16)}`,
      background: ankamon.theme.SemanticColor.tint("text-primary-on-surface", 0.04) });
    this.__fit(this.__measure(width));
    // Pencere elle genişletilince satır sayısı değişir.
    bed.addListener("resize", e => this.__fit(this.__measure(e.getData().width)));
    this.add(bed);
  },

  statics: {
    /** Kaydırma çubuğu çıkmadan görünen satır (kullanıcı isteği: «3 satırdan sonra»). */
    MAX_ROWS: 3,
    /** Kutu yüksekliği, kutular arası boşluk, alanın iç boşluğu (px). */
    CHIP: 24,
    GAP: 5,
    PAD: 6
  },

  members: {
    __bed: null,
    __content: null,

    __html(devices) {
      const S = ankamon.ui.devices.CommandTargetBed;
      const P = ankamon.ui.devices.Platforms;
      const Color = ankamon.theme.SemanticColor;
      const esc = qx.bom.String.escape;
      const attr = text => esc(text).replace(/"/g, "&quot;");
      const box = `display:inline-flex;align-items:center;gap:5px;box-sizing:border-box;height:${S.CHIP}px;max-width:190px;padding:0 8px 0 5px;` +
        `border:1px solid ${Color.tint("text-primary-on-surface", 0.2)};border-radius:6px;background:${Color.resolve("surface", "#ffffff")};` +
        `color:${Color.readableOn(Color.resolve("surface", "#ffffff"))};font-size:12px;line-height:1`;
      const chips = devices.map(b => {
        const name = b.label || b.name || b.hostname || b.ip || `#${b.id}`;
        const tip = [name, b.ip && b.ip !== name ? b.ip : null, P.describe(b), b.online === false ? "Çevrimdışı" : null].filter(Boolean).join("\n");
        return `<span role="listitem" style="${box}" title="${attr(tip)}">${ankamon.ui.devices.OsFamilyIcon.svg(P.familyOf(b), 15)}` +
          `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:3px 0">${esc(name)}</span></span>`;
      }).join("");
      this.__content = `<div role="list" style="display:flex;flex-wrap:wrap;gap:${S.GAP}px;padding:${S.PAD}px;cursor:default">${chips}</div>`;
      return this.__content;
    },

    /** Kutuların verilen genişlikte kapladığı yükseklik; pencere henüz çizilmemişken de bilinsin diye görünmez bir kopyada ölçülür. */
    __measure(width) {
      const probe = document.createElement("div");
      probe.style.cssText = `position:absolute;visibility:hidden;left:-9999px;top:0;width:${Math.max(120, width - 2)}px`;
      // Yazı tipi bileşeninkiyle aynı olmalı: kutu genişliği yazıdan gelir.
      const font = qx.theme.manager.Font.getInstance().resolve("default");
      if (font && font.getFamily) {
        probe.style.fontFamily = font.getFamily().join(",");
      }
      probe.innerHTML = this.__content;
      document.body.appendChild(probe);
      const height = probe.firstChild.offsetHeight;
      probe.remove();
      return height;
    },

    __fit(content) {
      const S = ankamon.ui.devices.CommandTargetBed;
      const limit = S.MAX_ROWS * S.CHIP + (S.MAX_ROWS - 1) * S.GAP + 2 * S.PAD;
      const height = Math.min(content, limit) + 2;   // + kenar çizgileri
      if (this.__bed.getHeight() !== height) {
        this.__bed.setHeight(height);
      }
      this.__bed.getContentElement().setAttribute("tabindex", content > limit ? "0" : null);
    }
  }
});
