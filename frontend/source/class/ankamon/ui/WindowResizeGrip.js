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
 * Boyutlandırma tutamağı (kullanıcı isteği 2026-12-03): Ankamon'daki boyutlandırılabilir HER pencerenin (Dialog.window,
 * Window'dan türeyen sınıflar, eklentilerin pencereleri) sağ alt köşesinde pencerenin boyutlandırılabildiğini gösteren
 * çapraz çizgili küçük şekil.
 *
 * Uygulama açılışında bir kez kurulur (bkz. Application.main): kökün "windowAdded" olayıyla her pencereye tutamak
 * öğesi (DOM, bileşen değil — düzeni etkilemez) eklenir. Tutamak yalnız sağ ve alt kenarı boyutlandırılabilen
 * (qx MResizable resizableRight/Bottom), büyütülmemiş pencerede görünür; görünüm pencere göründükçe, büyütülünce
 * ve geri alınınca yenilenir. Tutamak fare olaylarını almaz (pointer-events: none): sürükleme qx'in kendi kenar
 * boyutlandırmasıdır. qx köşe bölgesini yalnız kenardan resizeSensitivity (5 px) içinde tanıdığından, işaretçi
 * tutamağın üstündeyken (köşeden GRIP_ZONE px içinde) o pencerenin duyarlılığı geçici olarak büyütülür — tutamağın
 * kendisi tutulup sürüklenebilir; köşe dışında olağan duyarlılık sürer (kaydırma çubuklarıyla çakışmasın).
 *
 * İçinde iframe olan pencereler (web terminal, uzak ekran, dosya yöneticisi…; kullanıcı bildirimi 2026-12-10: terminalin sağ
 * alt tutamağı çalışmıyordu, ekran penceresinin köşesi zor tutuluyordu): iframe'in üstündeki işaretçi olayları ana belgeye
 * hiç ulaşmaz — qx kenarı yalnız pencerenin 1 px'lik kenarlığında tanıyor, tutamağın kendisi iframe'in üstünde kaldığından
 * tutulamıyordu. Bu pencerelerde iframe'in dayandığı kenarlara IFRAME_STRIP px'lik saydam şeritler, sağ alt köşeye
 * GRIP_ZONE px'lik saydam kare konur (DOM, iframe'in üstünde): işaretçi oradayken olaylar qx'e gelir, kenar duyarlılığı
 * IFRAME_EDGE_SENSITIVITY'dir. Boyutlandırma başlayınca qx.ui.embed.Iframe kendi örtüsünü açar, sürükleme iframe'e
 * kaçmaz. Şeritler iframe'in kenara değdiği uzunlukta (başlık çubuğundaki düğmelerin üstüne taşmaz), büyütülmüş ya da
 * boyutlandırılamayan kenarda gizli; yerleşim pencere/iframe boyutu değiştikçe yenilenir.
 *
 * qx 7.9 hatası (bkz. __hideFreshIframeBlockers): qx.ui.embed.Iframe'in örtüsü yeni açılan iframe'in üstünde görünür kalıyordu —
 * pencere açılınca ilk basış (tıklama, sürükleme, kenardan boyutlandırma) iframe'e ve şeritlere ulaşmıyordu. Odak iframe'deyken
 * ilk boyutlandırma/taşıma girişimi de kesiliyordu (bkz. __leaveIframeFocusOnPress).
 *
 * Pencerenin ALTINDAKİ iframe'ler (Ekranlar, Mimari, web terminal…; kullanıcı bildirimi 2026-12-20: kaynak kullanımı penceresi
 * boyutlandırılırken takılıyordu): bkz. __shieldIframesWhilePressed.
 */
qx.Class.define("ankamon.ui.WindowResizeGrip", {
  type: "static",

  statics: {
    /** Tutamak kenar uzunluğu ve köşeden uzaklığı (px). */
    SIZE: 12,
    INSET: 2,
    /** İşaretçi köşeden bu kadar px içindeyken köşe boyutlandırması tutar. */
    GRIP_ZONE: 14,
    /** qx'in varsayılan kenar duyarlılığı (MResizable resizeSensitivity). */
    EDGE_SENSITIVITY: 5,
    /** İframe'li pencerede kenar şeridinin kalınlığı (px, kenarlığın içinden) ve o pencerenin kenar duyarlılığı. */
    IFRAME_STRIP: 6,
    IFRAME_EDGE_SENSITIVITY: 8,
    /** İframe pencerenin iç kenarına bu kadar px'ten yakınsa o kenara şerit konur. */
    IFRAME_TOUCH: 2,
    /** Açık ve koyu temada okunur, nötr gri üç çapraz çizgi. */
    SVG: "<svg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'>" +
      "<g stroke='rgba(128,128,128,.85)' stroke-width='1.3' stroke-linecap='round'>" +
      "<line x1='11' y1='2' x2='2' y2='11'/><line x1='11' y1='6' x2='6' y2='11'/><line x1='11' y1='10' x2='10' y2='11'/></g></svg>",

    __installed: false,

    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const root = qx.core.Init.getApplication().getRoot();
      root.getWindows().forEach(win => this.__attach(win));
      root.addListener("windowAdded", e => this.__attach(e.getData()));
      // Köşe duyarlılığı: kökte capture — pencerenin kendi (MResizable) pointermove dinleyicisinden ÖNCE çalışır.
      root.addListener("pointermove", e => this.__onPointerMove(e), this, true);
      this.__hideFreshIframeBlockers();
      window.addEventListener("pointerdown", () => this.__leaveIframeFocusOnPress(), true);
      this.__shieldIframesWhilePressed();
    },

    /**
     * Ana belgede düğme basılıyken (pencere boyutlandırma/taşıma, bölücü, sütun sürükleme) sayfadaki HİÇBİR iframe fare olayı
     * almaz. qx'in kendi örtüsü yalnız qx.ui.embed.Iframe'leri kapsar; ham <iframe> (Ekranlar sayfasının ekranları gibi) kapsam
     * dışıydı: sürüklenen kenar onun üstüne gelince olaylar iframe'e gidiyor, çerçeve olduğu yerde donuyor, bırakma da
     * görülmediğinden pencere "resize" durumunda kalıyordu (sınamada yeniden üretildi, 2026-12-20). Kural bütün pencerelere ve
     * eklentilere kendiliğinden uygulanır. Bırakma yine de kaçarsa (düğme tarayıcının dışında bırakıldı) düğmesiz ilk
     * harekette ve yakalama kaybolunca yarım kalan boyutlandırma temizlenir (bkz. __dropStaleResize).
     */
    __shieldIframesWhilePressed() {
      const style = document.createElement("style");
      style.textContent = "html.ankamon-pressed iframe { pointer-events: none !important; }";
      document.head.appendChild(style);
      const root = document.documentElement;
      const release = () => root.classList.remove("ankamon-pressed");
      window.addEventListener("pointerdown", () => root.classList.add("ankamon-pressed"), true);
      ["pointerup", "pointercancel", "dragend"].forEach(type => window.addEventListener(type, release, true));
      // Yakalama değil: odaktaki kutunun basışta gelen "blur"u da pencereye uğrar, kural daha sürükleme başlarken kalkıyordu (2026-12-30).
      window.addEventListener("blur", release);
      window.addEventListener("pointermove", e => {
        if (!e.buttons && root.classList.contains("ankamon-pressed")) {
          release();
          qx.core.Init.getApplication().getRoot().getWindows().forEach(win => this.__dropStaleResize(win));
        }
      }, true);
    },

    /** Bırakma olayı kaçmış boyutlandırmayı bitirir: pencere son ölçüsünde kalır, çerçeve kalkar, sonraki deneme temiz başlar. */
    __dropStaleResize(win) {
      if (!win.isDisposed() && win.hasState("resize")) {
        win.removeState("resize");
        win._getResizeFrame().exclude();
        win.releaseCapture();
        win.resetCursor();
        win.getApplicationRoot().resetGlobalCursor();
      }
    },

    /**
     * Odak bir iframe'deyken (terminalde yazarken, uzak ekranda tıkladıktan sonra) ana belgede basılınca tarayıcı odağı ana
     * belgeye basıştan SONRA taşır; ana pencerenin "focus" olayında qx (qx.event.dispatch.MouseCapture) yakalamayı bırakır.
     * Kenardan boyutlandırma, başlıktan taşıma, bölücü sürükleme basışta yakalamayla başladığından ilk deneme hemen
     * kesiliyordu; pencere "resize" durumunda kalıp sonraki basışta eski kenarla boyutlanıyordu (sınamada yeniden üretildi,
     * 2026-12-10 — kullanıcının «terminalin köşesi çalışmıyor» bildiriminin bir nedeni). Odak, basış qx'e ulaşmadan (pencere
     * düzeyinde capture dinleyici) iframe'den alınır: "focus" olayı yakalama kurulmadan geçer. Tarayıcı odağı zaten ana
     * belgeye taşıyacağı için davranış değişmez, yalnız sırası öne alınır.
     */
    __leaveIframeFocusOnPress() {
      const active = document.activeElement;
      if (active && active.tagName === "IFRAME") {
        active.blur();
      }
    },

    /**
     * qx.ui.embed.Iframe, iframe'in üstüne yalnız işaretçi basılıyken açılan saydam bir örtü (z-index 20) koyar — sürükleme
     * ve boyutlandırma iframe'e kaçmasın diye; örtü "display: none" ile kurulur. qx 7.9'da qx.html.Element DOM öğesini
     * oluştururken görünür sayılan öğenin "display: none"unu siler (Element._copyData, "Copy visibility"): yeni açılan
     * her iframe, belgede ilk basış-bırakışa dek görünmez örtünün altında kalıyordu. İlk tıklama iframe'e (terminal,
     * uzak ekran) ulaşmıyor, ilk sürükleme pencereyi taşımıyor, kenar şeritleri de örtünün altında kalıyordu (sınamada
     * yeniden üretildi, 2026-12-10). Düzeltme: iframe ilk göründükten sonra örtü bir kez kapatılır; örtünün basılıyken
     * açılması değişmez. Yalnız release() yetmez: qx'in kayıtlı stil değeri zaten "none" olduğundan setStyle hiçbir şey
     * yapmaz — önce block() ile değer değiştirilir, aynı turda release() ile "none"a döner, DOM'a "none" yazılır.
     */
    __hideFreshIframeBlockers() {
      const proto = qx.ui.embed.Iframe.prototype;
      const setLayoutParent = proto.setLayoutParent;
      proto.setLayoutParent = function (parent) {
        setLayoutParent.call(this, parent);
        if (parent && !this.getUserData("ankamon.blockerHidden")) {
          this.setUserData("ankamon.blockerHidden", true);
          this.addListenerOnce("appear", () => qx.event.Timer.once(() => {
            if (!this.isDisposed()) {
              this.block();
              this.release();
            }
          }, this, 0));
        }
      };
    },

    __attach(win) {
      if (!(win instanceof qx.ui.window.Window) || win.getUserData("resizeGrip")) {
        return;
      }
      const grip = new qx.html.Element("div", {
        position: "absolute",
        right: this.INSET + "px",
        bottom: this.INSET + "px",
        width: this.SIZE + "px",
        height: this.SIZE + "px",
        pointerEvents: "none",
        zIndex: 10,
        backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(this.SVG)}")`,
        backgroundRepeat: "no-repeat",
        display: "none"
      });
      grip.setAttribute("data-ankamon", "resize-grip");
      win.getContentElement().add(grip);
      win.setUserData("resizeGrip", grip);
      const sync = () => this.__sync(win);
      ["appear", "maximize", "restore", "minimize"].forEach(type => win.addListener(type, sync));
      win.addListener("losecapture", () => this.__dropStaleResize(win));
      sync();
      // İframe kenar şeritleri: DOM yerleşimi oturduktan sonra (iframe'in yeri ancak o zaman ölçülür).
      const edges = () => qx.event.Timer.once(() => this.__syncIframeEdges(win), this, 0);
      ["appear", "maximize", "restore", "resize"].forEach(type => win.addListener(type, edges));
    },

    /**
     * İframe'li pencerenin kenar şeritleri ve köşe karesi (bkz. sınıf notu). İframe'i olmayan pencerede hiçbir şey eklenmez;
     * iframe'in boyutu değişince (ör. üst çubuk satır değiştirdi) ResizeObserver yeniden yerleştirir.
     */
    __syncIframeEdges(win) {
      if (win.isDisposed()) {
        return;
      }
      const el = win.getContentElement().getDomElement();
      const frames = el ? [...el.querySelectorAll("iframe")] : [];
      let strips = win.getUserData("resizeGrip.iframeEdges");
      if (!strips) {
        if (!frames.length) {
          return;
        }
        strips = this.__createIframeStrips(win);
      }
      if (typeof ResizeObserver === "function") {
        frames.filter(f => !strips.observed.has(f)).forEach(f => {
          strips.observed.add(f);
          strips.observer.observe(f);
        });
      }
      const box = el.getBoundingClientRect();
      const inner = { left: box.left + el.clientLeft, top: box.top + el.clientTop };
      inner.right = inner.left + el.clientWidth;
      inner.bottom = inner.top + el.clientHeight;
      // Kenar başına iframe'in o kenara değdiği aralık (pencere içi koordinat, px): [baş, son]
      const span = { left: null, right: null, top: null, bottom: null };
      const widen = (side, from, to) => {
        span[side] = span[side] ? [Math.min(span[side][0], from), Math.max(span[side][1], to)] : [from, to];
      };
      let near = false;
      let corner = false;
      frames.forEach(f => {
        const r = f.getBoundingClientRect();
        if (!r.width || !r.height) {
          return; // gizli (sekme dışı) iframe
        }
        const gap = { left: r.left - inner.left, right: inner.right - r.right, top: r.top - inner.top, bottom: inner.bottom - r.bottom };
        near = near || Math.min(gap.left, gap.right, gap.top, gap.bottom) < this.IFRAME_EDGE_SENSITIVITY;
        corner = corner || (gap.right < this.GRIP_ZONE && gap.bottom < this.GRIP_ZONE);
        if (gap.left <= this.IFRAME_TOUCH) {
          widen("left", r.top - inner.top, r.bottom - inner.top);
        }
        if (gap.right <= this.IFRAME_TOUCH) {
          widen("right", r.top - inner.top, r.bottom - inner.top);
        }
        if (gap.top <= this.IFRAME_TOUCH) {
          widen("top", r.left - inner.left, r.right - inner.left);
        }
        if (gap.bottom <= this.IFRAME_TOUCH) {
          widen("bottom", r.left - inner.left, r.right - inner.left);
        }
      });
      const open = !win.isMaximized() && win.isVisible();
      const S = this.IFRAME_STRIP + "px";
      // Görünürlük qx'in show()/hide()'ıyla: "display" stiliyle yapılınca qx 7.9 DOM'u oluştururken "none"u siliyordu
      // (bkz. __hideFreshIframeBlockers) ve aynı değer yeniden verilince setStyle hiçbir şey yazmıyordu.
      const place = (strip, on, styles) => {
        if (on) {
          strip.setStyles(Object.assign({ left: null, right: null, top: null, bottom: null }, styles));
          strip.show();
        } else {
          strip.hide();
        }
      };
      const along = s => ({ from: Math.max(0, Math.round(s[0])) + "px", size: Math.max(0, Math.round(s[1] - s[0])) + "px" });
      const v = side => span[side] && along(span[side]);
      place(strips.left, open && win.getResizableLeft() && v("left"), v("left") && { left: "0px", top: v("left").from, width: S, height: v("left").size });
      place(strips.right, open && win.getResizableRight() && v("right"), v("right") && { right: "0px", top: v("right").from, width: S, height: v("right").size });
      place(strips.top, open && win.getResizableTop() && v("top"), v("top") && { top: "0px", left: v("top").from, height: S, width: v("top").size });
      place(strips.bottom, open && win.getResizableBottom() && v("bottom"), v("bottom") && { bottom: "0px", left: v("bottom").from, height: S, width: v("bottom").size });
      place(strips.corner, open && corner && this.__resizableCorner(win), { right: "0px", bottom: "0px", width: this.GRIP_ZONE + "px", height: this.GRIP_ZONE + "px" });
      win.setUserData("resizeGrip.edge", near ? this.IFRAME_EDGE_SENSITIVITY : null);
    },

    /** Saydam şerit öğeleri (bileşen değil; olaylar kabarcıklanarak pencereye — MResizable'a — ulaşır). */
    __createIframeStrips(win) {
      const strips = { observed: new Set(), observer: null };
      ["left", "right", "top", "bottom", "corner"].forEach(side => {
        const strip = new qx.html.Element("div", { position: "absolute", zIndex: 11, background: "transparent" });
        strip.hide();
        strip.setAttribute("data-ankamon", "resize-edge-" + side);
        win.getContentElement().add(strip);
        strips[side] = strip;
      });
      if (typeof ResizeObserver === "function") {
        strips.observer = new ResizeObserver(() => qx.event.Timer.once(() => this.__syncIframeEdges(win), this, 0));
        // Kapanınca gözlem biter; yeniden açılan pencerede "appear" iframe'leri yeniden gözlemler.
        win.addListener("close", () => {
          strips.observer.disconnect();
          strips.observed.clear();
        });
      }
      win.setUserData("resizeGrip.iframeEdges", strips);
      return strips;
    },

    /** Tutamak yalnız sağ+alt kenarı boyutlandırılabilen, büyütülmemiş pencerede görünür. */
    __sync(win) {
      const grip = win.getUserData("resizeGrip");
      if (!grip || win.isDisposed()) {
        return;
      }
      grip.setStyle("display", this.__resizableCorner(win) ? "block" : "none");
    },

    __resizableCorner(win) {
      return !!(win.getResizableRight && win.getResizableRight() && win.getResizableBottom() && !win.isMaximized());
    },

    __onPointerMove(e) {
      let win = e.getTarget();
      while (win && !(win instanceof qx.ui.window.Window)) {
        win = win.getLayoutParent ? win.getLayoutParent() : null;
      }
      if (!win || !win.getUserData("resizeGrip") || !this.__resizableCorner(win)) {
        return;
      }
      // Düğme basılıyken (boyutlandırma/taşıma sürüyor) duyarlılık değiştirilmez: işlem zaten başladı, her harekette iş yapmak
      // yalnız yavaşlatır. Pencere ölçüsü DOM'dan değil qx yerleşiminden okunur (getBoundingClientRect zorunlu yeniden yerleşim
      // tetikler; canlı veri akan geniş pencerelerde — ör. Wi-Fi Monitör — her işaretçi hareketinde takılma yapıyordu).
      const native = e.getNativeEvent && e.getNativeEvent();
      if (native && native.buttons) {
        return;
      }
      const bounds = win.getBounds();
      if (!bounds) {
        return;
      }
      const right = bounds.left + bounds.width - e.getDocumentLeft();
      const bottom = bounds.top + bounds.height - e.getDocumentTop();
      const inCorner = right < this.GRIP_ZONE && bottom < this.GRIP_ZONE && right >= 0 && bottom >= 0;
      const wanted = inCorner ? this.GRIP_ZONE : win.getUserData("resizeGrip.edge") || this.EDGE_SENSITIVITY;
      if (win.getResizeSensitivity() !== wanted) {
        win.setResizeSensitivity(wanted);
      }
    }
  }
});
