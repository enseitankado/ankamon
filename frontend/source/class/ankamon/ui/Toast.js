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
 * Kendiliğinden kaybolan bildirim balonu (kullanıcı isteği 2026-12-23): «Ayarlar kaydedildi» gibi yalnız işin bittiğini söyleyen
 * iletiler pencere açıp Tamam istemez; sağ altta, alt çubuğun üstünde görünür ve söner. Örnek: Mimari eklentisinin bildirimi
 * (ankamonext/mimari/js/main.js toast). Okunması ya da karar verilmesi gereken iletiler (hata, uyarı, sonuç listesi) burada
 * değil ui.Dialog'dadır.
 *
 * Odak çalmaz, altındaki öğelere tıklamayı engellemez; üzerine gelince ya da düğmesi odaklanınca bekler, × ile hemen kapanır. Üst üste gelenler yığılır,
 * aynı ileti ikinci kez eklenmez (süresi baştan başlar). Renkler geçerli temadan.
 */
qx.Class.define("ankamon.ui.Toast", {
  type: "static",

  statics: {
    /** Ekranda kalma süresi: en az / en çok (ms) ve karakter başına eklenen (uzun ileti okunacak kadar kalsın). */
    MIN_MS: 5000,
    MAX_MS: 12000,
    CHAR_MS: 60,
    MAX_SHOWN: 4,

    /** Tür → [simge (ui.IconSet), renk rolü (theme.SemanticColor)]. */
    KINDS: { ok: ["ok", "ok"], info: ["infoCircle", "info"], warn: ["warning", "warn"] },

    CSS: [
      ".ank-toasts{position:fixed;right:18px;bottom:44px;z-index:1000000;display:flex;flex-direction:column;gap:8px;align-items:flex-end;pointer-events:none}",
      ".ank-toast{display:flex;align-items:flex-start;gap:10px;box-sizing:border-box;max-width:min(440px,calc(100vw - 36px));padding:11px 10px 11px 14px;",
      "border-radius:9px;border:1px solid var(--bd);border-left:4px solid var(--tone);background:var(--bg);color:var(--fg);",
      "box-shadow:0 8px 26px rgba(0,0,0,.26);font:14px/1.45 'Segoe UI',system-ui,'Helvetica Neue','Noto Sans',Arial,sans-serif;",
      "pointer-events:auto;animation:ank-toast-in .22s ease-out;transition:opacity .3s,transform .3s}",
      ".ank-toast.out{opacity:0;transform:translateY(8px)}",
      ".ank-toast>svg{flex:none;margin:0!important;color:var(--tone)}",
      ".ank-toast-text{min-width:0;overflow-wrap:anywhere}",
      ".ank-toast .x{flex:none;width:22px;height:22px;margin:-1px 0 0 4px;padding:0;border:0;border-radius:5px;background:none;color:inherit;opacity:.6;cursor:pointer}",
      ".ank-toast .x:hover,.ank-toast .x:focus-visible{opacity:1;background:color-mix(in srgb,currentColor 14%,transparent)}",
      ".ank-toast .x svg{margin:0!important;vertical-align:middle}",
      ".ank-toast .act{flex:none;margin:-3px 0;padding:3px 10px;border:1px solid var(--bd);border-radius:6px;background:none;color:inherit;font:inherit;font-size:13px;white-space:nowrap}",
      ".ank-toast .act:hover{background:color-mix(in srgb,currentColor 9%,transparent)}.ank-toast .act:active{background:color-mix(in srgb,currentColor 18%,transparent)}",
      ".ank-toast .act:focus-visible{outline:2px solid var(--tone);outline-offset:1px}",
      // Bir pencerenin ortasındaki balonlar (opts.over): yer __overLayer'da verilir.
      ".ank-toasts.over{right:auto;bottom:auto;transform:translate(-50%,-50%);align-items:center}",
      "@keyframes ank-toast-in{from{opacity:0;transform:translateY(10px)}}",
      "@media (prefers-reduced-motion:reduce){.ank-toast{animation:none;transition:none}}"
    ].join(""),

    __layer: null,
    /** Pencere ortası katmanı (opts.over). */
    __over: null,

    /**
     * @param message {String} düz metin (kaçışı burada yapılır); opts.html verilirse olduğu gibi HTML
     * @param opts {Map?} {kind: "ok" (varsayılan) | "info" | "warn", html: Boolean, ms: süre, action: {label, run: () → void},
     *   sticky: true → süren bir durumdur: kendiliğinden kaybolmaz, × yok; durum bitince çağıran hideToast(balon) ile kaldırır,
     *   over: {qx.ui.core.Widget} → sağ altta değil bu pencerenin ortasında (iletinin konusu ekrandaki pencereyse; kullanıcı isteği
     *   2026-12-25). Pencere görünmüyorsa olağan yerinde}
     * @return {Element} balon
     */
    show(message, opts = {}) {
      const T = ankamon.ui.Toast;
      const [icon, role] = T.KINDS[opts.kind] || T.KINDS.ok;
      const html = opts.html ? String(message) : qx.bom.String.escape(String(message));
      const layer = T.__overLayer(opts.over) || T.__ensureLayer();
      const same = [...layer.children].find(el => el.__html === html && !el.classList.contains("out"));
      if (same) {
        same.__arm();
        return same;
      }
      const el = document.createElement("div");
      el.className = "ank-toast";
      el.__html = html;
      el.setAttribute("role", "status");
      T.__paint(el, role);
      el.innerHTML = `${ankamon.ui.IconSet.svg(icon, 19)}<div class="ank-toast-text">${html}</div>` +
        (opts.action ? `<button type="button" class="act">${qx.bom.String.escape(opts.action.label)}</button>` : "") +
        (opts.sticky ? "" : `<button type="button" class="x" aria-label="Bildirimi kapat" title="Kapat">${ankamon.ui.IconSet.svg("x", 13)}</button>`);
      const ms = opts.ms || Math.max(T.MIN_MS, Math.min(T.MAX_MS, el.textContent.length * T.CHAR_MS));
      let timer = null;
      const close = () => {
        clearTimeout(timer);
        if (!el.classList.contains("out")) {
          el.classList.add("out");
          setTimeout(() => el.remove(), 320);
        }
      };
      el.__close = close;
      el.__arm = () => {
        clearTimeout(timer);
        if (!opts.sticky && !el.matches(":hover") && !el.contains(document.activeElement)) {
          timer = setTimeout(close, ms);
        }
      };
      ["pointerenter", "focusin"].forEach(type => el.addEventListener(type, () => clearTimeout(timer)));
      ["pointerleave", "focusout"].forEach(type => el.addEventListener(type, () => setTimeout(el.__arm, 0)));
      if (opts.action) {
        el.querySelector(".act").addEventListener("click", () => opts.action.run());
      }
      if (!opts.sticky) {
        el.querySelector(".x").addEventListener("click", close);
      }
      // Düğmesine tıklamak yazılan alanın odağını almaz.
      el.addEventListener("mousedown", e => e.target.closest("button") && e.preventDefault());
      layer.appendChild(el);
      [...layer.children].filter(x => x.querySelector(".x") && !x.classList.contains("out")).slice(0, -T.MAX_SHOWN).forEach(x => x.__close());
      el.__arm();
      return el;
    },

    /** Kalıcı (sticky) balonu kaldırır. */
    hideToast(el) {
      if (el) {
        el.__close();
      }
    },

    /** «… kaydedildi» iletisi. */
    saved(message) {
      return ankamon.ui.Toast.show(message || "Kaydedildi.");
    },

    __ensureLayer() {
      const T = ankamon.ui.Toast;
      if (!T.__layer || !T.__layer.isConnected) {
        const style = document.createElement("style");
        style.textContent = T.CSS;
        document.head.appendChild(style);
        T.__layer = document.createElement("div");
        T.__layer.className = "ank-toasts";
        T.__layer.setAttribute("aria-live", "polite");
        document.body.appendChild(T.__layer);
      }
      return T.__layer;
    },

    /** Pencerenin ortasına konmuş katman (balonlar oradan yığılır); pencere yoksa ya da görünmüyorsa null. */
    __overLayer(widget) {
      const el = widget && !widget.isDisposed() && widget.isSeeable() && widget.getContentElement().getDomElement();
      if (!el) {
        return null;
      }
      const T = ankamon.ui.Toast;
      T.__ensureLayer(); // biçem sayfası
      if (!T.__over || !T.__over.isConnected) {
        T.__over = document.createElement("div");
        T.__over.className = "ank-toasts over";
        T.__over.setAttribute("aria-live", "polite");
        document.body.appendChild(T.__over);
      }
      const box = el.getBoundingClientRect();
      T.__over.style.left = `${Math.round(box.left + box.width / 2)}px`;
      T.__over.style.top = `${Math.round(box.top + box.height / 2)}px`;
      return T.__over;
    },

    /** Balonun renkleri: temanın yüzeyi ve ona okunur yazı (bazı temalarda yazı rengi zeminle aynı koyulukta tanımlı). */
    __paint(el, role) {
      const S = ankamon.theme.SemanticColor;
      const bg = S.resolve("surface", "#ffffff");
      let dark = false;
      try {
        const [r, g, b] = qx.util.ColorUtil.stringToRgb(bg);
        dark = (r * 299 + g * 587 + b * 114) / 1000 < 128;
      } catch (e) {
        // çözülemeyen renk: açık zemin
      }
      const vars = { bg, fg: dark ? "#f2f2f2" : "#1f1f23", bd: S.resolve("border", "#cccccc"), tone: S.resolve(role) };
      Object.keys(vars).forEach(k => el.style.setProperty("--" + k, vars[k]));
    }
  }
});
