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
 * Ankamon logosu ("Ekrandan yükselen anka": ekrandan kanatlarını açıp yükselen alev renkli anka kuşu),
 * satır içi SVG — resim dosyası yok (derlenmiş build'deki resim URL sorunu).
 * svg(): yatay logo (simge + "ANKAMON" yazısı; giriş ekranı), icon(): yalnız simge (panel başlığı).
 * "MON" ve isteğe bağlı ekran çerçevesi currentColor'dan rengini alır (açık/koyu zeminde okunur).
 * Aynı sayfada birden çok çizimde degrade kimlikleri çakışmasın diye her çizim ön ek alır.
 */
qx.Class.define("ankamon.ui.Logo", {
  type: "static",

  statics: {
    FONT: "Inter, 'Segoe UI', Ubuntu, Cantarell, 'Helvetica Neue', Arial, sans-serif",
    /** Ekran çerçevesinin özgün rengi. */
    FRAME: "#2563eb",

    /** Alev degradesi (sarı → turuncu → kırmızı), yukarıdan aşağı. */
    __flame(id) {
      return `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0" stop-color="#fde047"/><stop offset=".5" stop-color="#f97316"/>` +
        `<stop offset="1" stop-color="#dc2626"/></linearGradient>`;
    },

    /** Önden, kanatları açık yükselen anka (64×64 alanda, ortası x=32). */
    __bird(fill, transform) {
      const mirror = d => d.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (m, x, y) => `${64 - Number(x)} ${y}`);
      const wing = "M30 27 C24 22 14 14 5 8 C8 14 10 17 14 20 C10 20 7 19 4 18 C8 23 12 25 17 26 " +
        "C14 27 11 27 8 27 C13 31 21 33 29 32 Z";
      const body = "M32 15 C35 15 36 19 35 24 C34 31 34 36 32 41 C30 36 30 31 29 24 C28 19 29 15 32 15 Z";
      const crest = "M32 11 C31 7 33 4 36 3 C35 6 36 8 34 11 Z";
      const tail = "M32 39 C29 45 26 50 23 57 C27 54 29 52 30.5 50 C30.5 55 31.5 59 32 63 C32.5 59 33.5 55 33.5 50 " +
        "C35 52 37 54 41 57 C38 50 35 45 32 39 Z";
      return `<g transform="${transform}">` +
        [wing, mirror(wing), body, crest, tail].map(d => `<path d="${d}" fill="${fill}"/>`).join("") +
        `<circle cx="32" cy="13" r="3.2" fill="${fill}"/></g>`;
    },

    /** Simgenin <defs> ve çizimi (64×64 alanda); frame: ekran çerçevesi rengi. */
    __parts(frame) {
      const S = ankamon.ui.Logo;
      const f = "lgf" + (S.__seq++);
      return {
        defs: S.__flame(f),
        body: `<rect x="6" y="30" width="52" height="26" rx="3" fill="none" stroke="${frame}" stroke-width="3"/>` +
          `<path d="M24 62h16M32 56v6" stroke="${frame}" stroke-width="3" stroke-linecap="round"/>` +
          S.__bird(`url(#${f})`, "translate(9.5 -1) scale(.7)")
      };
    },

    /** Yatay logo; height piksel yüksekliği, en/boy oranı korunur. */
    svg(height) {
      const S = ankamon.ui.Logo;
      const p = S.__parts(S.FRAME);
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 64" height="${height}" width="${Math.round(height * 250 / 64)}" role="img" aria-label="Ankamon">` +
        `<defs>${p.defs}</defs>${p.body}` +
        `<text x="76" y="43" font-family="${S.FONT}" font-size="27" font-weight="800" letter-spacing="2" fill="currentColor">` +
        `<tspan fill="#ea580c">ANKA</tspan><tspan fill="currentColor">MON</tspan></text></svg>`;
    },

    /**
     * Giriş ekranı için perde açılışıyla beliren yatay logo: turuncu dikey bir ışık çubuğu soldan sağa ilerler,
     * logo çubuğun arkasında açığa çıkar; çubuk sonunda söner (kullanıcı isteği 2026-12-15).
     * Hareketi azaltma tercihi olan kullanıcıya logo animasyonsuz gösterilir.
     */
    revealSvg(height) {
      const S = ankamon.ui.Logo;
      if (!S.__revealStyled) {
        S.__revealStyled = true;
        qx.bom.Stylesheet.createElement(S.REVEAL_CSS);
      }
      return `<span class="ankamon-logo-reveal"><span class="ankamon-logo-reveal-art">${S.svg(height)}</span>` +
        `<i class="ankamon-logo-reveal-bar"></i></span>`;
    },

    REVEAL_CSS: `
      .ankamon-logo-reveal{position:relative;display:inline-block;line-height:0}
      .ankamon-logo-reveal-art{display:inline-block;animation:ankamon-logo-wipe 1.5s cubic-bezier(.65,0,.35,1) .2s both}
      .ankamon-logo-reveal-bar{position:absolute;top:0;bottom:0;width:3px;border-radius:2px;background:#ea580c;
        box-shadow:0 0 12px rgba(234,88,12,.6);pointer-events:none;
        animation:ankamon-logo-bar 1.5s cubic-bezier(.65,0,.35,1) .2s both,ankamon-logo-barout .45s ease 1.7s forwards}
      @keyframes ankamon-logo-wipe{from{clip-path:inset(-20% 100% -20% 0)}to{clip-path:inset(-20% -2% -20% 0)}}
      @keyframes ankamon-logo-bar{from{left:0}to{left:100%}}
      @keyframes ankamon-logo-barout{to{opacity:0}}
      @media (prefers-reduced-motion:reduce){
        .ankamon-logo-reveal-art,.ankamon-logo-reveal-bar{animation:none}
        .ankamon-logo-reveal-bar{display:none}
      }
    `,

    /**
     * Yalnız simge (kare); frame verilmezse özgün mavi, "currentColor" ile zeminin yazı rengini alır.
     * shine: true ise logo animasyonları sayfasının 4 numaralı «Işık Süpürmesi» tasarımı bir kez oynar (kullanıcı isteği
     * 2026-12-15): simge yumuşakça belirir, ardından parlak bir ışık hüzmesi simgenin üzerinden bir kez geçer.
     */
    icon(size, frame, shine) {
      const S = ankamon.ui.Logo;
      const p = S.__parts(frame || S.FRAME);
      if (shine) {
        if (!S.__shineStyled) {
          S.__shineStyled = true;
          qx.bom.Stylesheet.createElement(S.SHINE_CSS);
        }
        const id = "lgs" + (S.__seq++);
        // Işık yalnız simgenin çizili kısımlarında görünür (maske: çerçeve, ayak ve anka).
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}" role="img" aria-label="Ankamon" ` +
          `class="ankamon-logo-shine-icon" style="display:block;overflow:visible">` +
          `<defs>${p.defs}<linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/>` +
          `<stop offset=".5" stop-color="#fff" stop-opacity=".85"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
          `<mask id="${id}m" maskUnits="userSpaceOnUse" x="-10" y="-10" width="84" height="84">` +
          `<rect x="6" y="30" width="52" height="26" rx="3" fill="none" stroke="#fff" stroke-width="3"/>` +
          `<path d="M24 62h16M32 56v6" stroke="#fff" stroke-width="3" stroke-linecap="round"/>` +
          S.__bird("#fff", "translate(9.5 -1) scale(.7)") + `</mask></defs>` +
          `<g class="ankamon-logo-shine-art">${p.body}</g>` +
          `<g mask="url(#${id}m)"><g transform="skewX(-18)"><rect class="ankamon-logo-shine-beam" x="-30" y="-10" width="20" height="90" fill="url(#${id}g)"/></g></g></svg>`;
      }
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}" role="img" aria-label="Ankamon" style="display:block">` +
        `<defs>${p.defs}</defs>${p.body}</svg>`;
    },

    SHINE_CSS: `
      .ankamon-logo-shine-art{animation:ankamon-logo-fade .7s ease both}
      .ankamon-logo-shine-beam{transform-box:fill-box;animation:ankamon-logo-sweep 1.3s cubic-bezier(.45,0,.25,1) .7s both}
      @keyframes ankamon-logo-fade{from{opacity:0}}
      @keyframes ankamon-logo-sweep{from{transform:translateX(0)}to{transform:translateX(110px)}}
      @media (prefers-reduced-motion:reduce){
        .ankamon-logo-shine-art,.ankamon-logo-shine-beam{animation:none}
        .ankamon-logo-shine-beam{display:none}
      }
    `,

    __seq: 0,
    __revealStyled: false,
    __shineStyled: false
  }
});
