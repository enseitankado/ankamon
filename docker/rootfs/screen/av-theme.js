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

/*
 * Mikrofon (mic.html) ve kamera (cam.html) pencerelerinin Ankamon temasına uyması (kullanıcı isteği 2026-12-22).
 * Pencereler ayrı iframe belgeleridir; qooxdoo'nun geçerli tema renkleri DeviceOps.avWindow tarafından spec.theme ile
 * gönderilir (arka plan, panel, yazı, soluk yazı, kenar, vurgu, vurgu üstü yazı). Burada bunlardan tutarlı bir palet türetilip
 * CSS değişkenlerine yazılır; kareler (dalga biçimi, düzey ölçeri, tayf) bu değişkenleri okur. Sinyal renkleri (dalga, kayıt
 * kırmızısı, düzey yeşil→kırmızı, işaret sarısı) her iki kipte de anlamlı olduğundan sabittir; yalnız zeminler temaya uyar.
 * Tema gelmezse (ya da bozuksa) :root'taki koyu varsayılanlar kalır.
 */
(function (root) {
  "use strict";
  function rgb(c) {
    c = String(c || "").trim();
    let m = /^#([0-9a-f]{3})$/i.exec(c);
    if (m) return [0, 1, 2].map(i => parseInt(m[1][i] + m[1][i], 16));
    m = /^#([0-9a-f]{6})$/i.exec(c);
    if (m) return [0, 2, 4].map(i => parseInt(m[1].substr(i, 2), 16));
    m = /^rgba?\(([^)]+)\)/i.exec(c);
    if (m) return m[1].split(",").slice(0, 3).map(v => parseFloat(v));
    return null;
  }
  const hex = a => "#" + a.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const lum = a => (0.2126 * a[0] + 0.7152 * a[1] + 0.587 * a[2]) / 255;   // kaba parlaklık

  function apply(theme) {
    const d = document.documentElement;
    const bg = rgb(theme && theme.bg);
    if (!bg) return;                                   // tema yok/bozuk: :root koyu varsayılanları kalsın
    const panel = rgb(theme.panel) || mix(bg, [255, 255, 255], 0.06);
    const text = rgb(theme.text) || (lum(bg) < 0.5 ? [233, 236, 240] : [26, 30, 36]);
    const muted = rgb(theme.muted) || mix(text, bg, 0.45);
    const line = rgb(theme.border) || mix(panel, text, 0.25);
    const acc = rgb(theme.primary) || [74, 158, 255];
    const dark = lum(bg) < 0.45;
    const end = dark ? [0, 0, 0] : [255, 255, 255];    // zeminleri koyuda karartır, açıkta açar
    const accText = rgb(theme.primaryText) || (lum(acc) < 0.6 ? [255, 255, 255] : [8, 19, 31]);
    const play = [70, 167, 88];
    const set = (k, v) => d.style.setProperty(k, v);
    set("--bg", hex(bg));
    set("--panel", hex(panel));
    set("--text", hex(text));
    set("--muted", hex(muted));
    set("--line", hex(line));
    set("--acc", hex(acc));
    set("--acc-text", hex(accText));
    set("--field", hex(mix(bg, end, 0.35)));           // tuval/giriş zemini
    set("--field2", hex(mix(bg, end, 0.6)));           // saat, ölçer, tayf zemini (en koyu/en açık)
    set("--btn", hex(mix(panel, text, 0.10)));
    set("--btn-hover", hex(mix(panel, text, 0.20)));
    set("--grid", hex(mix(panel, text, 0.18)));
    set("--sel", dark ? "rgba(255,255,255,.16)" : "rgba(0,0,0,.14)");
    set("--note-bg", (dark ? "rgba(0,0,0," : "rgba(255,255,255,") + (dark ? ".66)" : ".82)"));
    set("--play-bg", hex(mix(bg, play, dark ? 0.32 : 0.55)));
    set("--play-text", hex(mix(play, dark ? [255, 255, 255] : [0, 0, 0], 0.55)));
    d.style.colorScheme = dark ? "dark" : "light";
  }
  root.AvTheme = { apply };
})(typeof self !== "undefined" ? self : globalThis);
