/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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
 * İpuçları süreyle kapanmaz, fare hareket edince kapanır (kullanıcı isteği) — Ankamon'daki TÜM ipuçları için:
 * qx ipuçları (setToolTipText'in ortak ipucu, zengin ToolTip nesneleri: araç çubuğu, sağ menü, Gösterge kartları,
 * alt çubuk; çekirdek ve eklentiler) ve HTML "title" ipuçları (tablo hücreleri — ui.table.HintRenderer —, alt
 * çubuk, giriş ekranı, Sorun tespiti raporu, Görev yöneticisi, Dosyalar …).
 *
 * qx.ui.tooltip.Manager ipucunu gösterirken ToolTip.hideTimeout (varsayılan 4 sn) süreli bir zamanlayıcı kurar;
 * tarayıcının "title" ipucu da birkaç saniyede kendiliğinden kapanır — uzun açıklamalar okunamıyordu. Burada:
 *  1) Manager bir ipucunu "current" yaptığında (gösterilmeden önce) hideTimeout en büyük değere çekilir.
 *  2) İpucu görünürken fare, ipucunun açıldığı noktadan MOVE_PX'ten fazla uzaklaşırsa ipucu gizlenir.
 *     "current" bırakılmaz: aynı bileşenin içinde dolaşan fare ipucunu yeniden açmaz; bileşenden çıkıp
 *     yeniden girince (ya da başka bileşene geçince) Manager her zamanki gibi yeniden gösterir.
 *  3) qx, bileşenin İÇİNDEKİ DOM öğeleri arasındaki geçişte de (ör. araç çubuğu düğmesinde simge → yazı)
 *     "pointerout" ile ipucunu sıfırlıyordu (birkaç piksellik kıpırtı kapatıyordu): ipucu görünürken fare
 *     sahibinin içinde kalıyorsa bu olay qx'e ulaşmaz.
 *  4) "title" taşıyan öğenin üzerine gelince title, data-ankamon-title'a taşınır (tarayıcının kendi ipucu
 *     çıkmaz) ve metin aynı kurallarla (SHOW_MS gecikme, süresiz, fare kayınca kapanır) bir qx ipucunda gösterilir.
 *     Tablo tazelenip hücre aynı metinle yeniden çizilince ipucu kapanmaz.
 *  5) qx menü maddelerinin ipucu engeli (blockToolTip), ipucu tanımlı maddelerde kaldırılır: sağ menü ipuçları görünür.
 *  6) Görünür ipucu, sahibi tazelemede yeniden kurulduğu için atılırsa (ör. Genel bakış kartları) fare yerindeyse
 *     yeni bileşenin ipucu hemen aynı yerde açılır — ipucu fare kımıldamadan kapanmaz.
 *  7) Çok satıra yayma (kullanıcı isteği 2026-11-26): her ToolTip'in metni (toolTipText'in ortak ipucu, zengin
 *     ToolTip nesneleri, "title" ipuçları — çekirdek ve eklentiler) gösterilmeden önce wrapHtml ile LINE_CHARS
 *     karakteri aşan satırlarında kelime sınırında, tercihen cümle/noktalama (". ", "; ", ": ", " — ", ", ")
 *     sınırında <br> ile bölünür; mevcut \n ve <br> korunur, düz metindeki \n satır sonu olur. Bölünen ipucuna
 *     MAX_W genişlik sınırı verilir (bölünemeyen uzun sözcük de taşmasın). Tablo/<pre>/nowrap içeren ipuçlarına
 *     dokunulmaz. ToolTip'in label/rich özelliği değişmez; yalnız içteki atom'a biçimlenmiş metin verilir.
 * Devre dışı bileşenler qx'te ipucu göstermez (showToolTipWhenDisabled): bu kasıtlı davranış değiştirilmez.
 */
qx.Class.define("ankamon.ui.ToolTipPolicy", {
  type: "static",

  statics: {
    /** İpucunu kapatan en küçük fare hareketi (piksel). Elin titremesi kapatmasın. */
    MOVE_PX: 6,
    /** setTimeout'un kabul ettiği en büyük süre (~24,8 gün) — "süreyle kapanma yok". */
    NEVER_MS: 2147483647,
    /** "title" ipucunun açılma gecikmesi (qx ToolTip showTimeout varsayılanı ile aynı). */
    SHOW_MS: 700,
    /** Bir ipucu satırının en çok karakter sayısı; aşan satır bölünür (kullanıcı isteği 2026-11-26). */
    LINE_CHARS: 70,
    /** Bölünen ipucunun en büyük genişliği (piksel) — LINE_CHARS'lık satır sığar, bölünemeyen sözcük sarılır. */
    MAX_W: 480,
    __installed: false,

    /**
     * Düz metni HTML'e kaçışlar: yalnız &, <, >, " (qx.bom.String.escape Türkçe harfleri ve "—"yu varlığa
     * çevirir; noktalama sınırı aranırken düz karakter gerekir).
     */
    escapeText(text) {
      return String(text == null ? "" : text)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    },

    /**
     * İpucu HTML'ini çok satıra yayar: görünür metni LINE_CHARS'ı aşan her satır, satırın en az yarısı dolduktan
     * sonraki en iyi kırılma noktasından (öncelik: cümle sonu > "; : —" > virgül > boşluk; eşitte en sondaki)
     * <br> ile bölünür. Etiketler 0, HTML varlıkları 1 karakter sayılır; <br>, </div>, </p>, </li>, </tr>, <hr>
     * satırı sıfırlar. Tablo, <pre> ya da nowrap içeren HTML olduğu gibi döner (bilerek geniş çizilmiş).
     * @param html {String} ipucu HTML'i
     * @param limit {Integer?} satır başına karakter (varsayılan LINE_CHARS)
     * @return {String} bölünmüş HTML (bölünecek satır yoksa aynı metin)
     */
    wrapHtml(html, limit) {
      html = String(html == null ? "" : html);
      limit = limit || this.LINE_CHARS;
      if (html.length <= limit || /<(table|pre)\b|nowrap/i.test(html)) {
        return html;
      }
      const units = []; // { out, len, ch, space, brk }
      const re = /(<[^>]*>)|(&#?[a-z0-9]+;)|([\s\S])/gi;
      let m;
      while ((m = re.exec(html))) {
        if (m[1]) {
          const brk = /^<\s*(br|hr|\/div|\/p|\/li|\/tr|\/h[1-6]|div|p|li|h[1-6])\b/i.test(m[1]);
          units.push({ out: m[1], len: 0, brk });
        } else if (m[2]) {
          units.push({ out: m[2], len: 1, ch: m[2] === "&mdash;" ? "—" : m[2] === "&ndash;" ? "–" : "x" });
        } else {
          const ch = /\s/.test(m[3]) && m[3] !== " " ? " " : m[3];
          units.push({ out: m[3], len: 1, ch, space: ch === " " });
        }
      }
      // Kırılma önceliği, boşluğun önündeki/ardındaki görünür karaktere göre.
      const visible = (i, step) => {
        for (let j = i + step; j >= 0 && j < units.length; j += step) {
          if (units[j].brk) {
            return "";
          }
          if (units[j].len) {
            return units[j].ch;
          }
        }
        return "";
      };
      const prioOf = i => {
        const before = visible(i, -1);
        const after = visible(i, 1);
        if (/[.!?…]/.test(before)) {
          return 3;
        }
        if (/[;:—–]/.test(before) || after === "—" || after === "–") {
          return 2;
        }
        return before === "," ? 1 : 0;
      };
      let changed = false;
      let col = 0; // satırdaki görünür karakter sayısı
      let cands = []; // bu satırdaki boşluklar: { i, col }
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (u.brk) {
          col = 0;
          cands = [];
          continue;
        }
        if (u.space && col > 0) {
          cands.push({ i, col });
        }
        col += u.len;
        if (col > limit && cands.length) {
          let best = null;
          for (const c of cands) {
            const p = c.col >= limit * 0.5 ? prioOf(c.i) : -1;
            if (!best || p >= best.p) {
              best = { c, p };
            }
          }
          const cut = best.c;
          units[cut.i].out = "<br>";
          units[cut.i].len = 0;
          changed = true;
          col -= cut.col + 1;
          cands = cands.filter(c => c.i > cut.i).map(c => ({ i: c.i, col: c.col - cut.col - 1 }));
        }
      }
      return changed ? units.map(u => u.out).join("") : html;
    },

    /**
     * Bir ipucu metnini gösterime hazırlar (madde 7): düz metin kaçışlanır ve \n → <br>; zengin metinde
     * blok etiketi/<br> yoksa \n → <br>; sonra wrapHtml. Kısa tek satırlık düz metin olduğu gibi kalır.
     * @return {Map} { html, rich: atom zengin kipte mi çizilmeli, wrapped: çok satırlı mı (genişlik sınırı) }
     */
    formatTip(label, rich) {
      const text = String(label == null ? "" : label);
      let html = text;
      if (!rich) {
        if (text.length <= this.LINE_CHARS && text.indexOf("\n") < 0) {
          // Kısa düz metin de kaçışlanıp rich verilir: qx Label kipi ilk çizimden sonra değişemez; paylaşılan
          // "title" ipucunda kısa → uzun geçişi "The label mode cannot be modified after initial creation"
          // atıyordu (kullanıcı isteği 2026-11-27).
          return { html: this.escapeText(text), rich: true, wrapped: false };
        }
        html = this.escapeText(text).replace(/\r?\n/g, "<br>");
      } else if (text.indexOf("\n") >= 0 && !/<(br|div|p|li|tr|table|pre)\b/i.test(text)) {
        html = text.replace(/\r?\n/g, "<br>");
      }
      const out = this.wrapHtml(html);
      return { html: out, rich: true, wrapped: out !== html || (!rich && html !== text) };
    },

    /**
     * Uzun düz metin için sarmalanan ipucu: qx'in toolTipText ipucu tek satır çizer (uzun metin ekranı boydan boya
     * geçiyordu — Parola ayarla, kullanıcı bildirimi 2026-11-13). Metin kaçışlanır, satır sonları korunur.
     * @return {qx.ui.tooltip.ToolTip} widget.setToolTip(...) ile verilir
     */
    wrapped(text, maxWidth = 420) {
      return new qx.ui.tooltip.ToolTip(qx.bom.String.escape(String(text || "")).replace(/\n/g, "<br>"))
        .set({ rich: true, maxWidth });
    },

    /** Uygulama açılışında bir kez çağrılır (bkz. Application.main). */
    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const Policy = this;
      const proto = qx.ui.tooltip.Manager.prototype;
      const applyCurrent = proto._applyCurrent;
      proto._applyCurrent = function (value, old) {
        if (value && !value.isDisposed()) {
          value.setHideTimeout(Policy.NEVER_MS);
          value.$$ankamonTipAnchor = null;
        }
        return applyCurrent.call(this, value, old);
      };

      // 7) Çok satıra yayma: label ya da rich değiştikçe (sıra fark etmez) atom'a biçimlenmiş metin verilir.
      const tProto = qx.ui.tooltip.ToolTip.prototype;
      const syncTip = tip => {
        const label = tip.getLabel();
        if (label == null || tip.isDisposed()) {
          return;
        }
        const atom = tip.getChildControl("atom");
        const f = Policy.formatTip(label, tip.getRich());
        atom.setRich(f.rich);
        atom.setLabel(f.html);
        if (f.wrapped && tip.getMaxWidth() == null) {
          tip.setMaxWidth(Policy.MAX_W);
          tip.$$ankamonAutoMaxW = true;
        } else if (!f.wrapped && tip.$$ankamonAutoMaxW) {
          tip.resetMaxWidth();
          tip.$$ankamonAutoMaxW = false;
        }
      };
      const applyLabel = tProto._applyLabel;
      tProto._applyLabel = function (value) {
        const r = applyLabel.apply(this, arguments);
        if (value != null) {
          syncTip(this);
        }
        return r;
      };
      const applyRich = tProto._applyRich;
      tProto._applyRich = function () {
        const r = applyRich.apply(this, arguments);
        syncTip(this);
        return r;
      };

      const manager = qx.ui.tooltip.Manager.getInstance();
      const Widget = qx.ui.core.Widget;
      const moved = (pos, anchor) =>
        Math.abs(pos.x - anchor.x) > Policy.MOVE_PX || Math.abs(pos.y - anchor.y) > Policy.MOVE_PX;
      let last = null;
      let lastDown = 0;
      let dismissed = null;
      let dismissedOpener = null;
      const show = qx.ui.tooltip.ToolTip.prototype.show;
      qx.ui.tooltip.ToolTip.prototype.show = function () {
        if (this === dismissed && this.getOpener() === dismissedOpener) {
          return undefined; // fare kayınca kapatıldı, fare hâlâ sahibinin üstünde: yeniden açılmaz
        }
        return show.apply(this, arguments);
      };

      // Sahibi yenilemede yeniden kurulan bileşenler (ör. Genel bakış kartları her tazelemede atılır, ipucu da
      // onunla atılır): görünür ipucu fare kımıldamadan kapanıyordu. Görünür ipucu atılınca — fare yerinde ve
      // az önce tıklanmamışsa (sayfa değişimi değil) — farenin altındaki yeni bileşenin ipucu hemen aynı yerde açılır.
      const retarget = anchor => {
        if (!last || (anchor && moved(last, anchor))) {
          return;
        }
        qx.ui.core.queue.Manager.flush();
        const w = Widget.getWidgetByElement(document.elementFromPoint(last.x, last.y));
        if (!w || w.isDisposed()) {
          return;
        }
        manager.showToolTip(w);
        const tip = manager.getCurrent();
        if (tip && !tip.isDisposed() && !tip.isVisible()) {
          tip.placeToPoint({ left: last.x, top: last.y });
          tip.show();
          tip.$$ankamonTipAnchor = anchor || last;
        }
      };
      const tipProto = qx.ui.tooltip.ToolTip.prototype;
      const dispose = tipProto.dispose;
      tipProto.dispose = function () {
        const shown = !this.isDisposed() && manager.getCurrent() === this && this.isVisible();
        const anchor = this.$$ankamonTipAnchor || last;
        const result = dispose.apply(this, arguments);
        if (shown && Date.now() - lastDown > 1000) {
          setTimeout(() => retarget(anchor), 0); // yeni bileşen aynı tazelemede eklenir: sonra bakılır
        }
        return result;
      };

      // "title" ipuçları için tek bir qx ipucu.
      let titleTip = null;
      let titleEl = null;
      let titleAnchor = null;
      let titleTimer = null;
      const hideTitle = () => {
        clearTimeout(titleTimer);
        titleTimer = null;
        if (titleTip && titleTip.isVisible()) {
          titleTip.exclude();
        }
      };
      const showTitle = (el, pos) => {
        const text = el.getAttribute("data-ankamon-title") || "";
        if (!text.trim() || !el.isConnected) {
          return;
        }
        if (!titleTip) {
          // Düz metin: kaçışlama, \n → <br> ve uzun satırın bölünmesi syncTip'te (madde 7, 2026-11-26).
          titleTip = new qx.ui.tooltip.ToolTip();
        }
        titleTip.setLabel(text);
        titleTip.placeToPoint({ left: pos.x, top: pos.y });
        titleTip.show();
        titleAnchor = null;
      };

      // Yerel dinleyiciler (pencere, yakalama evresi): qx olay zincirinden önce çalışır.
      window.addEventListener("pointermove", e => {
        const pos = { x: e.clientX, y: e.clientY };
        // Fare kayınca kapatılan ipucu, fare sahibinden tamamen çıkana (ya da ipucu başka sahibe geçene) dek
        // yeniden açılmaz: qx, sahibin iç öğeleri arasında gezinen fareye aynı ipucunu yeniden gösterebiliyordu.
        if (dismissed) {
          const opener = dismissed.isDisposed() ? null : dismissed.getOpener();
          const el = dismissedOpener && !dismissedOpener.isDisposed() && dismissedOpener.getContentElement().getDomElement();
          const r = el && el.getBoundingClientRect();
          if (opener !== dismissedOpener || !r || pos.x < r.left || pos.x > r.right || pos.y < r.top || pos.y > r.bottom) {
            dismissed = dismissedOpener = null;
          }
        }
        const tip = manager.getCurrent();
        if (tip && !tip.isDisposed() && tip.isVisible()) {
          // İpucu fare dururken açılır: açıldığı nokta, görünür olduktan sonraki ilk hareketten ÖNCEKİ konumdur.
          const anchor = tip.$$ankamonTipAnchor || (tip.$$ankamonTipAnchor = last || pos);
          if (moved(pos, anchor)) {
            tip.exclude();
            tip.$$ankamonTipAnchor = null;
            dismissed = tip;
            dismissedOpener = tip.getOpener();
          }
        } else if (tip) {
          tip.$$ankamonTipAnchor = null;
        }
        if (titleTip && titleTip.isVisible()) {
          titleAnchor = titleAnchor || last || pos;
          if (moved(pos, titleAnchor)) {
            hideTitle(); // titleEl kalır: aynı öğede dolaşan fare yeniden açmaz
          }
        }
        last = pos;
      }, { capture: true, passive: true });

      window.addEventListener("pointerout", e => {
        const tip = manager.getCurrent();
        if (!tip || tip.isDisposed() || !tip.isVisible() || !e.relatedTarget) {
          return;
        }
        const opener = tip.getOpener();
        const to = Widget.getWidgetByElement(e.relatedTarget);
        if (opener && to && (to === opener || Widget.contains(opener, to))) {
          e.stopPropagation(); // sahibinin içinde kalan geçiş: qx ipucunu sıfırlamasın
        }
      }, { capture: true });

      window.addEventListener("pointerover", e => {
        const t = e.target;
        // qx menü maddeleri ipucunu varsayılan olarak engeller (menu.AbstractButton blockToolTip: true): sağ menüde
        // tanımlı ipuçları (ör. Ahenk ▸ ETAP kontrol, Etap adlarını senkronize et) hiç görünmüyordu. İpucu tanımlı
        // maddede engel, qx olayı işlemeden önce kaldırılır; ipucu aynı kurallarla (fare kayınca) kapanır.
        for (let w = Widget.getWidgetByElement(t); w; w = w.getLayoutParent()) {
          if (w instanceof qx.ui.menu.AbstractButton) {
            if (w.isBlockToolTip() && (w.getToolTip() || w.getToolTipText())) {
              w.setBlockToolTip(false);
            }
            break;
          }
          if (w instanceof qx.ui.menu.Menu) {
            break;
          }
        }
        const el = t && t.closest ? t.closest("[title],[data-ankamon-title]") : null;
        if (el && el.hasAttribute("title")) {
          el.setAttribute("data-ankamon-title", el.getAttribute("title"));
          el.removeAttribute("title");
        }
        if (el === titleEl) {
          return;
        }
        // Tablo tazelenince (ör. Ahenk 15 sn'de bir) fare kımıldamasa da hücre DOM'u yenilenir: önceki öğe
        // DOM'dan düşmüş ve yenisi aynı metni taşıyorsa bu aynı ipucunun devamıdır — kapatılıp yeniden açılmaz.
        if (el && titleEl && !titleEl.isConnected &&
            el.getAttribute("data-ankamon-title") === titleEl.getAttribute("data-ankamon-title")) {
          titleEl = el;
          return;
        }
        hideTitle();
        titleEl = el;
        if (el) {
          const pos = { x: e.clientX, y: e.clientY };
          const token = titleTimer = setTimeout(() => {
            if (titleTimer === token && titleEl) {
              showTitle(titleEl, last || pos);
            }
          }, Policy.SHOW_MS);
        }
      }, { capture: true, passive: true });

      window.addEventListener("pointerdown", () => {
        lastDown = Date.now();
        hideTitle();
      }, { capture: true, passive: true });
    }
  }
});
