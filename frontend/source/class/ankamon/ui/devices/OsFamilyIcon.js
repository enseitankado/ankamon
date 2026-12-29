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
 * İşletim sistemi ailesinin küçük simgesi (satır içi SVG) — kullanıcı isteği 2026-12-29: Komut çalıştır penceresindeki hedef
 * kutularının solunda cihazın sistemi görünsün. Çizimler bu proje için yapıldı (dış simge kümesi yok). Renkler durum değil sistemin
 * tanınan rengidir, bu yüzden temadan alınmaz; koyu temada da seçilsin diye penguen açık bir kenar çizgisi taşır. Tek renkli olan
 * macOS ve tanınmayan sistem bulunduğu yazının rengini (currentColor) alır.
 */
qx.Class.define("ankamon.ui.devices.OsFamilyIcon", {
  type: "static",

  statics: {
    /** Aile (platforms/catalog.json) → 24×24'lük çizim. */
    SHAPES: {
      linux:
        '<path d="M12 1.4c-3 0-4.7 2.2-4.7 5.1 0 2.7-.4 3.9-1.7 6C4.3 14.6 3.6 16.4 3.6 18.3c0 2.9 3.6 4.3 8.4 4.3s8.4-1.4 8.4-4.3' +
        'c0-1.9-.7-3.7-2-5.8-1.3-2.1-1.7-3.3-1.7-6 0-2.9-1.7-5.1-4.7-5.1Z" fill="#2b2f36" stroke="#c9ced6" stroke-width="1"/>' +
        '<path d="M12 9.6c-2.4 0-3.4 1.7-4.1 3.7-.5 1.5-1 2.8-1 4.3 0 2.5 2.2 3.5 5.1 3.5s5.1-1 5.1-3.5c0-1.5-.5-2.8-1-4.3-.7-2-1.7-3.7-4.1-3.7Z" fill="#fff"/>' +
        '<circle cx="10.2" cy="5.9" r="1.25" fill="#fff"/><circle cx="13.8" cy="5.9" r="1.25" fill="#fff"/>' +
        '<circle cx="10.4" cy="6.1" r=".55" fill="#111"/><circle cx="13.6" cy="6.1" r=".55" fill="#111"/>' +
        '<path d="M9.5 8.1 12 7.2l2.5.9L12 10Z" fill="#f5a623"/>' +
        '<path d="M3.4 20.3c1.2-1 2-2.3 3.3-1.9 1.3.4 2.8 2.7 2.4 3.9-.4 1.1-2.3.9-3.8.5-1.4-.4-2.9-1.6-1.9-2.5ZM20.6 20.3c-1.2-1-2-2.3-3.3-1.9' +
        '-1.3.4-2.8 2.7-2.4 3.9.4 1.1 2.3.9 3.8.5 1.4-.4 2.9-1.6 1.9-2.5Z" fill="#f5a623"/>',
      windows:
        '<path d="M2 5.2 10.7 4v7.4H2ZM11.9 3.8 22 2.4v9H11.9ZM2 12.6h8.7V20L2 18.8ZM11.9 12.6H22v9l-10.1-1.4Z" fill="#0f7fd9"/>',
      macos:
        '<path d="M16.3 1.5c.2 1.3-.4 2.6-1.2 3.5-.8 1-2.1 1.7-3.3 1.6-.2-1.3.4-2.6 1.2-3.4.8-1 2.2-1.6 3.3-1.7ZM20.2 17.1c-.6 1.3-.9 1.9-1.6 3' +
        '-1 1.6-2.5 3.5-4.2 3.5-1.6 0-2-1-4.1-1s-2.6 1-4.2 1c-1.7 0-3-1.7-4-3.3C-.7 15.9-1 10.7.7 8c1.2-2 3.2-3.1 5-3.1 1.9 0 3 1 4.6 1' +
        ' 1.5 0 2.4-1 4.6-1 1.7 0 3.4.9 4.6 2.5-4.1 2.2-3.4 8 .7 9.7Z" transform="translate(2.3 0) scale(.93)" fill="currentColor"/>'
    },

    /**
     * @param family {String} linux | windows | macos | other (Platforms.familyOf)
     * @param size {Number?} kenar, px
     * @return {String} satır içi SVG (süs: adı yanındaki yazı ve ipucu söyler)
     */
    svg(family, size = 16) {
      const shape = this.SHAPES[family];
      return shape
        ? `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" focusable="false" style="flex:none;display:block">${shape}</svg>`
        : ankamon.ui.IconSet.svg("computer", size, "flex:none;display:block");
    }
  }
});
